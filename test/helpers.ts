import { exports } from "cloudflare:workers";

import type { Message } from "../src/shared";

export const BASE = "https://chat.test";
export const SIGNUP_CODE = "test-signup-code";

let ipSeq = 0;
/** 테스트마다 다른 IP를 써서 IP 단위 시도 제한이 서로 엉키지 않게 */
export function freshIp() {
	ipSeq++;
	return `10.0.${Math.floor(ipSeq / 250)}.${ipSeq % 250}`;
}

export function call(path: string, init: RequestInit & { cookie?: string; ip?: string } = {}) {
	const headers = new Headers(init.headers);
	if (init.cookie) headers.set("Cookie", init.cookie);
	headers.set("CF-Connecting-IP", init.ip ?? "10.9.9.9");
	return exports.default.fetch(new Request(BASE + path, { ...init, headers }));
}

export function post(path: string, body: unknown, opts: { cookie?: string; ip?: string } = {}) {
	return call(path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
		...opts,
	});
}

/** Set-Cookie에서 세션 쿠키만 꺼낸다 */
export function cookieOf(res: Response) {
	const set = res.headers.get("Set-Cookie") ?? "";
	const m = set.match(/chat_session=[^;]+/);
	if (!m) throw new Error(`no session cookie (status ${res.status})`);
	return m[0];
}

export async function signup(username: string, password = "pass-1234") {
	const res = await post(
		"/api/signup",
		{ username, password, code: SIGNUP_CODE },
		{ ip: freshIp() },
	);
	if (!res.ok) throw new Error(`signup ${username}: ${res.status} ${await res.text()}`);
	return cookieOf(res);
}

/** 같은 파일 안에서는 저장소가 이어지므로, 이미 있으면 로그인 */
export async function account(username: string, password = "pass-1234") {
	const res = await post(
		"/api/signup",
		{ username, password, code: SIGNUP_CODE },
		{ ip: freshIp() },
	);
	if (res.ok) return cookieOf(res);
	await res.body?.cancel();
	return login(username, password);
}

export async function login(username: string, password = "pass-1234") {
	const res = await post("/api/login", { username, password }, { ip: freshIp() });
	if (!res.ok) throw new Error(`login ${username}: ${res.status} ${await res.text()}`);
	return cookieOf(res);
}

/** 채팅방 웹소켓. 받은 메시지를 쌓아 두고, 조건에 맞는 메시지를 기다릴 수 있다 */
export async function connect(cookie: string, roomId = "main") {
	const res = await call(`/parties/chat/${roomId}`, {
		headers: { Upgrade: "websocket" },
		cookie,
	});
	const ws = res.webSocket;
	if (!ws) throw new Error(`no websocket (status ${res.status})`);
	ws.accept();

	const inbox: Message[] = [];
	let waiters: { test: (m: Message) => boolean; resolve: (m: Message) => void }[] = [];
	let closed: { code: number; reason: string } | null = null;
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
		/** 이미 받았거나 앞으로 받을 메시지 중 조건에 맞는 첫 메시지 */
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
		close: () => ws.close(1000, "done"),
	};
	await client.next("all");
	return client;
}
