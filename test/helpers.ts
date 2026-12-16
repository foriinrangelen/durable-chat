/**
 * 테스트 공통 도우미. auth.test.ts, chat.test.ts, rooms.test.ts가 같이 쓴다.
 *
 * 진짜 HTTP 서버를 띄우지 않고, Workers 런타임 안에서 이 프로젝트의 Worker(src/server/index.ts)의
 * fetch를 직접 부른다 (cloudflare:workers의 exports.default).
 * - IP 흉내: Cloudflare가 붙여 주는 CF-Connecting-IP 헤더를 직접 넣는다. 서버의 시도 제한이 이 값으로 IP를 센다.
 * - 쿠키 흉내: 브라우저가 없으므로 응답의 Set-Cookie에서 세션 쿠키를 꺼내(cookieOf) 다음 요청의 Cookie 헤더로 넣는다.
 * - 웹소켓 흉내: Upgrade: websocket 요청을 보내 받은 res.webSocket을 accept()해서 쓴다 (connect).
 *
 * 저장소(Durable Object, R2)는 테스트 파일마다 새로 시작하지만, 같은 파일 안의 테스트끼리는 이어진다.
 * 그래서 테스트마다 다른 아이디를 쓰고, "admin"처럼 여러 번 쓰는 계정은 account()로 만든다.
 */
import { exports } from "cloudflare:workers";

import type { Message } from "../src/shared";

// 요청 주소의 앞부분. 실제로 이 주소로 나가지는 않는다 (Worker를 직접 부른다)
export const BASE = "https://chat.test";
// vitest.config.mts의 miniflare.bindings.SIGNUP_CODE와 같아야 한다
export const SIGNUP_CODE = "test-signup-code";

let ipSeq = 0;
/** 테스트마다 다른 IP를 써서 IP 단위 시도 제한이 서로 엉키지 않게 (10.0.x.y를 차례로 돌려준다) */
export function freshIp() {
	ipSeq++;
	return `10.0.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`;
}

/**
 * Worker에 요청 하나를 보낸다.
 * @param path 예: "/api/me"
 * @param init fetch 옵션 + cookie(세션 쿠키 "chat_session=..."), ip(보낸 쪽 IP 흉내, 없으면 고정 10.9.9.9)
 */
export function call(path: string, init: RequestInit & { cookie?: string; ip?: string } = {}) {
	const headers = new Headers(init.headers);
	if (init.cookie) headers.set("Cookie", init.cookie);
	headers.set("CF-Connecting-IP", init.ip ?? "10.9.9.9");
	return exports.default.fetch(new Request(BASE + path, { ...init, headers }));
}

/** JSON 본문으로 POST (서버는 JSON이 아닌 POST를 받지 않는다) */
export function post(path: string, body: unknown, opts: { cookie?: string; ip?: string } = {}) {
	return call(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		...opts,
	});
}

/** Set-Cookie에서 세션 쿠키만 꺼낸다 ("chat_session=값", 다음 요청의 cookie 옵션에 그대로 넣는다). 없으면 예외 */
export function cookieOf(res: Response) {
	const set = res.headers.get("Set-Cookie") ?? "";
	const m = set.match(/chat_session=[^;]+/);
	if (!m) throw new Error(`no session cookie (status ${res.status})`);
	return m[0];
}

/**
 * 새 계정을 만들고 세션 쿠키를 돌려준다. 이미 있는 아이디면 예외 (같은 파일에서 아이디를 겹치지 않게).
 * 가입 코드 시도 제한에 걸리지 않게 매번 새 IP를 쓴다.
 */
export async function signup(username: string, password = "pass-1234") {
	const res = await post(
		"/api/signup",
		{ username, password, code: SIGNUP_CODE },
		{ ip: freshIp() },
	);
	if (!res.ok) throw new Error(`signup ${username}: ${res.status} ${await res.text()}`);
	return cookieOf(res);
}

/**
 * 같은 파일 안에서는 저장소가 이어지므로, 이미 있으면 로그인
 * 여러 테스트가 같이 쓰는 계정(전체 관리자 "admin" 등)에 쓴다. 세션 쿠키를 돌려준다.
 */
export async function account(username: string, password = "pass-1234") {
	const res = await post(
		"/api/signup",
		{ username, password, code: SIGNUP_CODE },
		{ ip: freshIp() },
	);
	if (res.ok) return cookieOf(res);
	// 가입 실패 응답의 본문은 읽지 않으므로 열린 채로 남지 않게 버린다
	await res.body?.cancel();
	return login(username, password);
}

/** 로그인하고 새 세션 쿠키를 돌려준다 (다른 기기에서 로그인한 것처럼 세션이 하나 더 생긴다). 실패하면 예외 */
export async function login(username: string, password = "pass-1234") {
	const res = await post("/api/login", { username, password }, { ip: freshIp() });
	if (!res.ok) throw new Error(`login ${username}: ${res.status} ${await res.text()}`);
	return cookieOf(res);
}

/**
 * 채팅방 웹소켓. 받은 메시지를 쌓아 두고, 조건에 맞는 메시지를 기다릴 수 있다
 * 브라우저의 room.tsx처럼 /parties/chat/<방 id>로 접속한다 (partyserver 주소 규칙).
 * 서버가 처음 보내는 "all"(최근 메시지·고정·내 정보)을 받은 뒤에 돌려주므로, 바로 send해도 된다.
 * @returns ws, inbox(받은 메시지 전부), send, next(기다리기), closed(끊길 때까지 기다리기), close
 */
export async function connect(cookie: string, roomId = "main") {
	const res = await call(`/parties/chat/${roomId}`, {
		headers: { Upgrade: "websocket" },
		cookie,
	});
	const ws = res.webSocket;
	if (!ws) throw new Error(`no websocket (status ${res.status})`);
	// Workers 런타임에서는 응답으로 받은 웹소켓을 accept()해야 메시지가 오가기 시작한다
	ws.accept();

	const inbox: Message[] = [];
	// next()로 기다리는 중인 조건들. 맞는 메시지가 오면 풀어 주고 목록에서 뺀다
	let waiters: { test: (m: Message) => boolean; resolve: (m: Message) => void }[] = [];
	let closed: { code: number; reason: string } | null = null;
	// closed()로 기다리는 쪽 (한 번에 하나만)
	let onClosed: ((c: { code: number; reason: string }) => void) | null = null;

	ws.addEventListener("message", (e) => {
		const msg = JSON.parse(e.data as string) as Message;
		inbox.push(msg);
		waiters = waiters.filter((w) => {
			if (!w.test(msg)) return true;
			w.resolve(msg);
			return false;
		});
	});
	ws.addEventListener("close", (e) => {
		closed = { code: e.code, reason: e.reason };
		onClosed?.(closed);
	});

	const client = {
		ws,
		inbox,
		send: (msg: unknown) => ws.send(JSON.stringify(msg)),
		/**
		 * 이미 받았거나 앞으로 받을 메시지 중 조건에 맞는 첫 메시지
		 * - type: 메시지 종류 ("add", "error" 등). 돌려받는 값의 타입도 이것으로 좁혀진다
		 * - where: 추가 조건 (예: 내가 보낸 id인지)
		 * - fromNow: true면 이미 받은 것은 보지 않고 지금부터 오는 것만 (앞의 "error"와 헷갈리지 않게)
		 * - timeout: 이 시간(ms) 안에 안 오면 실패
		 */
		next<T extends Message["type"]>(
			type: T,
			where: (m: Extract<Message, { type: T }>) => boolean = () => true,
			{ fromNow = false, timeout = 3000 } = {},
		): Promise<Extract<Message, { type: T }>> {
			const test = (m: Message) => m.type === type && where(m as Extract<Message, { type: T }>);
			if (!fromNow) {
				const hit = inbox.find(test);
				if (hit) return Promise.resolve(hit as Extract<Message, { type: T }>);
			}
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeout);
				waiters.push({
					test,
					resolve: (m) => {
						clearTimeout(timer);
						resolve(m as Extract<Message, { type: T }>);
					},
				});
			});
		},
		/** 서버가 연결을 끊을 때까지 기다려 닫힘 코드(CLOSE.*)와 이유를 돌려준다. 이미 끊겼으면 바로 */
		closed(timeout = 3000): Promise<{ code: number; reason: string }> {
			if (closed) return Promise.resolve(closed);
			return new Promise((resolve, reject) => {
				const timer = setTimeout(() => reject(new Error("socket did not close")), timeout);
				onClosed = (c) => {
					clearTimeout(timer);
					resolve(c);
				};
			});
		},
		/** 정상 종료(1000)로 닫는다 */
		close: () => ws.close(1000, "done"),
	};
	// 서버가 첫 상태("all")를 보낼 때까지 기다린다 = 방에 다 들어온 것
	await client.next("all");
	return client;
}
