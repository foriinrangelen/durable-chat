/**
 * Worker 진입점: 모든 HTTP 요청이 여기로 들어온다 (wrangler.json의 main).
 *
 * 라우트
 * - /api/*           REST API (handleApi). 로그인·가입·로그아웃, 방, 사진 업로드, 비밀번호, 관리자
 * - /img/<키>        R2 사진 보기 (serveImage). 로그인한 사람만
 * - /parties/chat/<방 id>  채팅 WebSocket. 세션을 확인한 뒤 partyserver(routePartykitRequest)로 Chat DO에 넘긴다
 * - 나머지           정적 파일(public/, env.ASSETS). 없는 경로는 index.html (SPA)
 *
 * 연결 구조
 * - Auth DO 하나("main"): 계정, 세션, 로그인 시도 제한, 방 목록(rooms 테이블). authStub()으로 부른다.
 * - Chat DO 방마다 하나(이름 = 방 id): 메시지, 접속자. chatRoom()으로 부른다.
 * - R2(env.IMAGES): 업로드한 사진과 방 로고. 키는 img/<uuid>.<확장자>, 메타데이터 uploader에 올린 사람.
 * - WebSocket을 열 때 Worker가 확인한 값을 헤더로 Chat DO에 넘긴다:
 *   x-chat-user(아이디), x-chat-session(세션 id = 토큰 해시), x-chat-expires(만료 ms),
 *   x-chat-manager("1"이면 이 방을 고칠 수 있는 사람). 클라이언트가 보낸 같은 헤더는 덮어쓴다.
 * - 로그아웃·계정 삭제·비밀번호 변경 때는 kickEverywhere()로 모든 방의 해당 연결을 끊는다
 *   (끊는 코드는 shared.ts의 CLOSE, 4001~4005).
 *
 * 보안 요약
 * - 세션 쿠키: HttpOnly + SameSite=Strict (+ https면 Secure). 토큰 원문은 쿠키에만, DB에는 해시만.
 * - CSRF: POST는 Content-Type이 application/json(업로드는 image/*)일 때만 받는다 (handleApi 맨 앞).
 * - 시도 제한: 로그인(아이디·IP별)은 Auth DO에서, 가입 코드(IP별)는 여기서 Auth DO의 throttle을 써서.
 * - 관리자: wrangler.json의 ADMIN_USERS로만 정한다 (admin.ts). /api/admin/*은 handleApi에서 막는다.
 *
 * 놀랄 만한 점
 * - 방 수정 권한(canEditRoom)은 WebSocket을 여는 순간 계산해 x-chat-manager로 넘기므로,
 *   연결 중에 권한이 바뀌면 다시 연결할 때 반영된다.
 */
import { getServerByName, routePartykitRequest } from "partyserver";

import {
	type AdminDashboard,
	type AdminRoom,
	type AdminUser,
	DASHBOARD_DAYS,
	CLOSE,
	IMAGE_KEY_RE,
	IMAGE_TYPES,
	MAX_IMAGE_BYTES,
	MAX_ROOM_TITLE,
	type Room,
	ROOM_ID_RE,
	type RoomSummary,
} from "../shared";
import { isAdmin } from "./admin";
import { type AuthResult, LIMITS, lockedMessage, type Session, SESSION_MAX_AGE_SEC } from "./auth";
import { EXPIRES_HEADER, type KickOptions, MANAGER_HEADER, SESSION_HEADER, USER_HEADER } from "./chat";

// Durable Object 클래스는 Worker 모듈에서 export해야 wrangler가 바인딩할 수 있다
export { Auth } from "./auth";
export { Chat } from "./chat";

/** 로그인 세션 토큰을 담는 쿠키 이름 */
const SESSION_COOKIE = "chat_session";

// ---------- 공통 ----------

/** Auth DO (인스턴스는 "main" 하나뿐) */
function authStub(env: Env) {
	return env.Auth.get(env.Auth.idFromName("main"));
}

/** 채팅방 DO. RPC로 부르기 전에 onStart()가 끝나도록 getServerByName을 쓴다 */
function chatRoom(env: Env, roomId: string) {
	return getServerByName(env.Chat, roomId);
}

/** 모든 방에서 조건에 맞는 연결을 끊는다 (로그아웃, 계정 삭제, 비밀번호 변경) */
async function kickEverywhere(env: Env, options: KickOptions) {
	const rooms = await authStub(env).listRooms();
	await Promise.all(rooms.map(async (r) => (await chatRoom(env, r.id)).kick(options)));
}

/** 방마다 지금 들어와 있는 사람 */
async function onlineByRoom(env: Env, rooms: Room[]) {
	return Promise.all(rooms.map(async (r) => (await chatRoom(env, r.id)).onlineUsers()));
}

/** Cookie 헤더에서 세션 토큰을 꺼낸다. 없으면 빈 문자열 */
function readToken(request: Request) {
	const cookie = request.headers.get("Cookie") ?? "";
	const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
	return match?.[1] ?? "";
}

/** 쿠키의 토큰으로 Auth DO에서 세션을 찾는다. 없거나 만료됐으면 null */
function readSession(request: Request, env: Env): Promise<Session | null> {
	return authStub(env).getSession(readToken(request));
}

/**
 * 세션 쿠키 Set-Cookie 값. maxAge 0과 빈 토큰이면 쿠키를 지운다 (로그아웃).
 * 보안: HttpOnly(스크립트에서 못 읽음), SameSite=Strict(다른 사이트에서 온 요청·WebSocket에는 안 실림).
 * Secure는 https일 때만 붙인다 (로컬 개발 서버 http://localhost에서도 로그인되게).
 */
function sessionCookie(request: Request, token: string, maxAge: number) {
	const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
	return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/** 접속한 사람의 주소. 로컬 개발 서버에서는 없을 수 있다 */
function clientIp(request: Request) {
	return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

/**
 * 길이와 내용이 새지 않도록 해시끼리 비교.
 * 보안: 가입 코드 비교에 쓴다. timingSafeEqual은 길이가 같아야 해서, 먼저 SHA-256으로 길이를 맞춘다.
 */
async function sameText(a: string, b: string) {
	const enc = new TextEncoder();
	const [ha, hb] = await Promise.all([
		crypto.subtle.digest("SHA-256", enc.encode(a)),
		crypto.subtle.digest("SHA-256", enc.encode(b)),
	]);
	return crypto.subtle.timingSafeEqual(ha, hb);
}

/** JSON 응답. API 응답은 캐시하지 않는다 (no-store) */
function json(body: unknown, status = 200, headers: HeadersInit = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			...headers,
		},
	});
}

/** 오류 응답 { error }. 화면은 error 문구를 그대로 보여 준다 */
const error = (message: string, status = 400) => json({ error: message }, status);

/** 시도 제한에 걸렸을 때 429 + Retry-After(초) */
function tooMany(retryAfter: number) {
	return json({ error: lockedMessage(retryAfter) }, 429, { "Retry-After": String(retryAfter) });
}

/** 요청 본문 JSON. 깨졌으면 null (모양은 확인하지 않으므로 값마다 String() 등으로 다시 확인한다) */
async function readBody<T>(request: Request): Promise<T | null> {
	try {
		return (await request.json()) as T;
	} catch {
		return null;
	}
}

// ---------- 로그인/가입 ----------

/**
 * POST /api/login, POST /api/signup.
 * 가입은 env.SIGNUP_CODE(비밀 값, .dev.vars 또는 wrangler secret)를 알아야 한다.
 * 보안: 가입 코드는 IP별로 시도 제한(LIMITS.signup)하고, 비교는 sameText로 시간 차이 없이 한다.
 * 성공하면 세션 쿠키를 심고 { username, admin }을 돌려준다.
 */
async function loginOrSignup(request: Request, env: Env, signup: boolean) {
	const body = await readBody<{ username?: string; password?: string; code?: string }>(request);
	if (!body) return error("잘못된 요청입니다.");
	const auth = authStub(env);
	const username = String(body.username ?? "");
	const password = String(body.password ?? "");

	if (signup) {
		// 가입 코드가 없으면 아무나 가입하게 두지 않고 가입 자체를 막는다
		if (!env.SIGNUP_CODE) {
			return error("가입 코드가 설정되지 않아 가입할 수 없습니다. 관리자에게 문의하세요.", 403);
		}
		const signupKey = `signup:${clientIp(request)}`;
		const wait = await auth.throttleWait([signupKey]);
		if (wait) return tooMany(wait);
		if (!(await sameText(String(body.code ?? "").trim(), env.SIGNUP_CODE))) {
			const left = await auth.throttleFail(signupKey, LIMITS.signup);
			if (left === 0) return tooMany(15 * 60);
			return error("가입 코드가 올바르지 않습니다.", 403);
		}
	}
	const result: AuthResult = signup
		? await auth.signup(username, password)
		: await auth.login(username, password, clientIp(request));

	if (!result.ok) {
		if (result.retryAfter) return tooMany(result.retryAfter);
		return error(result.error);
	}
	return json({ username: result.username, admin: isAdmin(env, result.username) }, 200, {
		"Set-Cookie": sessionCookie(request, result.token, SESSION_MAX_AGE_SEC),
	});
}

// ---------- 관리자 ----------

/**
 * /api/admin/<action>. 관리자 확인은 부르는 쪽(handleApi)에서 이미 했다.
 * GET  users      계정 목록 + 접속 여부
 * GET  dashboard  계정, 방(통계 포함), 최근 DASHBOARD_DAYS일 날짜별 메시지 수 (?tz=분)
 * GET  rooms      방 목록 + 방마다 통계
 * POST delete     계정 삭제 → 모든 방에서 4003으로 끊음
 * POST reset      임시 비밀번호 발급 → 모든 방에서 4004로 끊음
 * POST unlock     아이디 로그인 잠금 풀기
 * 본인 계정과 다른 관리자 계정은 삭제·초기화할 수 없다.
 */
async function handleAdmin(request: Request, env: Env, session: Session, action: string) {
	const auth = authStub(env);
	const me = session.username;

	if (action === "users" && request.method === "GET") {
		const [users, online] = await Promise.all([
			auth.listUsers(),
			auth.listRooms().then((rooms) => onlineByRoom(env, rooms)),
		]);
		const onlineSet = new Set(online.flat().map((n) => n.toLowerCase()));
		const list: AdminUser[] = users.map((u) => ({
			...u,
			admin: isAdmin(env, u.username),
			online: onlineSet.has(u.username.toLowerCase()),
		}));
		return json({ users: list });
	}

	// 대시보드: 계정, 방, 최근 며칠 날짜별 메시지 수 (tz = 브라우저의 getTimezoneOffset)
	if (action.startsWith("dashboard") && request.method === "GET") {
		// getTimezoneOffset은 UTC보다 빠르면 음수(한국 -540)라 부호를 뒤집는다. ±14시간을 넘으면 무시
		const tz = Number(new URL(request.url).searchParams.get("tz"));
		const offsetMs = Number.isFinite(tz) && Math.abs(tz) <= 840 ? -tz * 60_000 : 0;
		// 날짜 번호 = (UTC ms + 시차) / 하루. Chat DO의 dailyCounts와 같은 계산이어야 맞는다
		const today = Math.floor((Date.now() + offsetMs) / DAY_MS);
		const firstDay = today - DASHBOARD_DAYS + 1;
		const since = firstDay * DAY_MS - offsetMs;

		const [users, rooms] = await Promise.all([auth.listUsers(), auth.listRooms()]);
		const perRoom = await Promise.all(
			rooms.map(async (r) => {
				const chat = await chatRoom(env, r.id);
				const [stats, daily] = await Promise.all([chat.stats(), chat.dailyCounts(since, offsetMs)]);
				return { stats, daily };
			}),
		);
		const onlineSet = new Set(perRoom.flatMap((p) => p.stats.online).map((n) => n.toLowerCase()));
		const dashboard: AdminDashboard = {
			users: users.map((u) => ({
				...u,
				admin: isAdmin(env, u.username),
				online: onlineSet.has(u.username.toLowerCase()),
			})),
			rooms: rooms.map((r, i) => ({ ...r, ...perRoom[i].stats })),
			// 메시지가 없는 날도 0으로 채워 DASHBOARD_DAYS개를 맞춘다
			daily: Array.from({ length: DASHBOARD_DAYS }, (_, i) => {
				const day = firstDay + i;
				return {
					day: day * DAY_MS - offsetMs,
					count: perRoom.reduce((n, p) => n + (p.daily[day] ?? 0), 0),
				};
			}),
		};
		return json(dashboard);
	}

	// 모든 방과 방마다 메시지·접속 수
	if (action === "rooms" && request.method === "GET") {
		const rooms = await auth.listRooms();
		const stats = await Promise.all(rooms.map(async (r) => (await chatRoom(env, r.id)).stats()));
		const list: AdminRoom[] = rooms.map((r, i) => ({ ...r, ...stats[i] }));
		return json({ rooms: list });
	}

	// 여기부터는 계정 하나를 고르는 POST 동작
	if (request.method !== "POST") return error("Not found", 404);
	const body = await readBody<{ username?: string }>(request);
	const target = String(body?.username ?? "").trim();
	if (!target) return error("계정을 고르세요.");
	const self = target.toLowerCase() === me.toLowerCase();

	if (action === "delete") {
		if (self) return error("본인 계정은 삭제할 수 없습니다.");
		if (isAdmin(env, target)) {
			return error("관리자 계정은 삭제할 수 없습니다. wrangler.json의 ADMIN_USERS에서 먼저 빼세요.");
		}
		const deleted = await auth.deleteUser(target);
		if (!deleted) return error("계정을 찾을 수 없습니다.", 404);
		await kickEverywhere(env, { user: deleted, code: CLOSE.deleted });
		return json({ ok: true });
	}

	if (action === "reset") {
		if (self) return error("본인 비밀번호는 '비밀번호 변경'에서 바꾸세요.");
		// 임시 비밀번호를 보게 되니, 다른 관리자 계정을 가져갈 수 있다
		if (isAdmin(env, target)) {
			return error("관리자 계정의 비밀번호는 초기화할 수 없습니다. 그 관리자가 직접 바꿔야 해요.");
		}
		const result = await auth.resetPassword(target);
		if (!result) return error("계정을 찾을 수 없습니다.", 404);
		await kickEverywhere(env, { user: result.username, code: CLOSE.passwordChanged });
		// 임시 비밀번호는 이 응답에서 한 번만 보여 준다 (DB에는 해시만 남음)
		return json({ ok: true, username: result.username, password: result.password });
	}

	if (action === "unlock") {
		await auth.unlockUser(target);
		return json({ ok: true });
	}

	return error("Not found", 404);
}

// ---------- 사진 ----------

/** 파일 앞부분으로 실제 이미지 형식을 확인 (Content-Type만 믿지 않는다) */
function sniffImage(bytes: Uint8Array): string | null {
	// i번째 바이트부터 sig와 같은지
	const at = (i: number, ...sig: number[]) => sig.every((b, j) => bytes[i + j] === b);
	if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
	if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
	if (at(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
	if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
	return null;
}

/**
 * POST /api/upload: 본문이 사진 바이트 그대로 (Content-Type: image/*).
 * 크기(MAX_IMAGE_BYTES)와 실제 형식(sniffImage)을 확인하고 R2에 새 키로 저장한다.
 * 메타데이터 uploader에 올린 사람을 적어 두어, 메시지·로고에 붙일 때 본인 사진인지 확인한다.
 * @returns { image: R2 키 }. 메시지에 붙이거나 방 로고로 쓴다
 */
async function uploadImage(request: Request, env: Env, session: Session) {
	// Content-Length로 먼저 거르고, 실제 길이로 한 번 더 (헤더는 없거나 틀릴 수 있다)
	const declared = Number(request.headers.get("Content-Length") ?? 0);
	if (declared > MAX_IMAGE_BYTES) return error("사진이 너무 큽니다. 5MB 이하로 올려 주세요.", 413);
	const bytes = new Uint8Array(await request.arrayBuffer());
	if (bytes.byteLength > MAX_IMAGE_BYTES) return error("사진이 너무 큽니다. 5MB 이하로 올려 주세요.", 413);
	if (bytes.byteLength === 0) return error("빈 파일입니다.");
	const type = sniffImage(bytes);
	if (!type) return error("JPG, PNG, WebP, GIF 사진만 올릴 수 있습니다.", 415);

	// 키는 서버가 정한다 (클라이언트가 고른 이름·경로는 쓰지 않음)
	const key = `img/${crypto.randomUUID()}.${IMAGE_TYPES[type]}`;
	await env.IMAGES.put(key, bytes, {
		httpMetadata: { contentType: type },
		customMetadata: { uploader: session.username },
	});
	return json({ image: key });
}

/**
 * GET /img/<키>: R2 사진을 내려준다.
 * 보안: 로그인 확인, 키 모양 확인(IMAGE_KEY_RE, 다른 R2 객체는 못 읽게),
 * nosniff + CSP default-src 'none'(사진 주소를 직접 열어도 스크립트가 돌지 않게).
 */
async function serveImage(request: Request, env: Env, key: string) {
	// 사진도 로그인한 스태프만 볼 수 있다
	const session = await readSession(request, env);
	if (!session) return new Response("Unauthorized", { status: 401 });
	if (!IMAGE_KEY_RE.test(key)) return new Response("Not found", { status: 404 });

	const object = await env.IMAGES.get(key);
	if (!object) return new Response("Not found", { status: 404 });
	return new Response(object.body, {
		headers: {
			"Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
			"Content-Length": String(object.size),
			// 같은 주소의 사진은 바뀌지 않으므로 브라우저에 오래 저장 (공용 캐시에는 저장 안 함)
			"Cache-Control": "private, max-age=31536000, immutable",
			"X-Content-Type-Options": "nosniff",
			"Content-Security-Policy": "default-src 'none'",
		},
	});
}

// ---------- 방 ----------

/** 하루(ms). 대시보드 날짜 계산용 (handleAdmin은 요청 때 실행되므로 여기서 선언해도 된다) */
const DAY_MS = 86_400_000;

/** 방을 고치거나 지울 수 있는지: 전체 관리자, 또는 방을 만든 사람 (owner가 null인 방은 관리자만) */
const canEditRoom = (env: Env, room: Room, user: string) =>
	isAdmin(env, user) || (!!room.owner && room.owner.toLowerCase() === user.toLowerCase());

/** 방 제목과 로고 확인. 로고는 이 사람이 방금 올린 사진이거나, 원래 쓰던 로고 그대로여야 한다 */
async function readRoomInput(
	request: Request,
	env: Env,
	user: string,
	current: Room | null,
): Promise<{ title: string; logo: string | null } | Response> {
	const body = await readBody<{ title?: string; logo?: string | null }>(request);
	if (!body) return error("잘못된 요청입니다.");
	// 공백을 한 칸으로 줄이고 MAX_ROOM_TITLE로 자른다
	const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_ROOM_TITLE);
	if (!title) return error("방 이름을 입력하세요.");

	const logo = body.logo ? String(body.logo) : null;
	// 보안: 새 로고는 키 모양과 uploader를 확인한다 (남의 사진이나 임의의 정적 파일을 로고로 못 쓰게)
	if (logo && logo !== current?.logo) {
		const head = IMAGE_KEY_RE.test(logo) ? await env.IMAGES.head(logo) : null;
		if (!head || head.customMetadata?.uploader !== user) {
			return error("로고 사진을 찾을 수 없습니다. 다시 올려 주세요.");
		}
	}
	return { title, logo };
}

/** R2는 한 번에 1000개까지만 지울 수 있다 */
const R2_DELETE_MAX = 1000;

/** 올린 사진(img/…)만 지운다. 기본 로고(logo.webp)는 그대로 */
async function deleteUploaded(env: Env, keys: (string | null | undefined)[]) {
	const uploaded = keys.filter((k): k is string => !!k && IMAGE_KEY_RE.test(k));
	for (let i = 0; i < uploaded.length; i += R2_DELETE_MAX) {
		await env.IMAGES.delete(uploaded.slice(i, i + R2_DELETE_MAX));
	}
}

/**
 * /api/rooms[/<id>[/<action>]]. rest는 "/api/rooms/" 뒤의 부분.
 * GET  ""             방 목록 (누구나)
 * POST ""             방 만들기 (누구나, 만든 사람이 owner)
 * GET  <id>           방 하나 + canEdit (누구나)
 * GET  <id>/manage    방 관리 화면 통계          ┐
 * POST <id>           제목·로고 고치기          ├ canEditRoom(만든 사람·관리자)만
 * POST <id>/delete    방 삭제 (메시지·사진까지) ┘
 */
async function handleRooms(request: Request, env: Env, session: Session, rest: string) {
	const auth = authStub(env);
	const user = session.username;

	// 목록
	if (rest === "" && request.method === "GET") {
		const rooms = await auth.listRooms();
		const online = await onlineByRoom(env, rooms);
		const list: RoomSummary[] = rooms.map((r, i) => ({
			...r,
			online: online[i].length,
			canEdit: canEditRoom(env, r, user),
		}));
		return json({ rooms: list });
	}

	// 만들기
	if (rest === "" && request.method === "POST") {
		const input = await readRoomInput(request, env, user, null);
		if (input instanceof Response) return input;
		const created = await auth.createRoom(user, input.title, input.logo);
		if ("error" in created) return error(created.error);
		return json({ room: created });
	}

	const [id, action] = rest.split("/");
	if (!ROOM_ID_RE.test(id ?? "")) return error("Not found", 404);
	const room = await auth.getRoom(id);
	if (!room) return error("방을 찾을 수 없습니다. 삭제됐을 수 있어요.", 404);

	if (!action && request.method === "GET") {
		return json({ room, canEdit: canEditRoom(env, room, user) });
	}
	// 권한: 여기부터는 방을 만든 사람과 전체 관리자만
	if (!canEditRoom(env, room, user)) {
		return error("방을 만든 사람과 관리자만 바꿀 수 있습니다.", 403);
	}

	// 방 관리 화면
	if (action === "manage" && request.method === "GET") {
		return json({ room, stats: await (await chatRoom(env, room.id)).stats() });
	}

	// 고치기
	if (!action && request.method === "POST") {
		const input = await readRoomInput(request, env, user, room);
		if (input instanceof Response) return input;
		const updated = await auth.updateRoom(room.id, input.title, input.logo);
		// 로고를 확인하는 사이 다른 사람이 방을 지웠을 수 있다
		if (!updated) return error("방을 찾을 수 없습니다.", 404);
		// 로고를 바꿨거나 뺐으면 예전에 올린 로고 사진은 R2에서 지운다
		if (room.logo !== updated.logo) await deleteUploaded(env, [room.logo]);
		// 들어와 있는 사람들의 맨 위 바도 바로 바뀌게
		await (await chatRoom(env, room.id)).roomChanged(updated);
		return json({ room: updated });
	}

	// 삭제: 들어와 있던 사람은 방 목록으로 돌아가고, 메시지와 사진은 모두 지운다
	if (action === "delete" && request.method === "POST") {
		// 목록에서 먼저 지워야 그사이 새 WebSocket 연결이 들어오지 못한다 (fetch의 /parties/ 확인)
		await auth.deleteRoom(room.id);
		const images = await (await chatRoom(env, room.id)).destroy();
		// 방은 이미 지워졌으니 사진 정리가 실패해도 "삭제 실패"로 알리지 않는다
		await deleteUploaded(env, [...images, room.logo]).catch((e) =>
			console.error(`room ${room.id}: 사진 정리 실패`, e),
		);
		return json({ ok: true });
	}

	return error("Not found", 404);
}

// ---------- API ----------

/**
 * /api/* 라우터. 로그인·가입 외에는 모두 세션이 있어야 한다.
 * /api/admin/*은 여기서 isAdmin으로 막은 뒤 handleAdmin으로 넘긴다.
 */
async function handleApi(request: Request, env: Env, pathname: string) {
	// 다른 사이트의 폼 전송을 막는다 (쿠키는 SameSite=Strict라 한 번 더 막는 셈).
	// 사진 업로드는 image/* 형식만 받는데, 이 형식은 다른 사이트의 폼으로는 보낼 수 없다.
	// 보안(CSRF): HTML 폼은 application/json이나 image/*를 보낼 수 없고,
	// 다른 출처의 fetch가 이 형식을 쓰려면 CORS 사전 요청(preflight)이 필요한데 이 Worker는 CORS를 허락하지 않는다.
	// 주의: JSON 쪽은 includes()라서 "text/plain; application/json" 같은 값도 통과한다 (SameSite=Strict가 주 방어선).
	const contentType = request.headers.get("Content-Type") ?? "";
	const isUpload = pathname === "/api/upload";
	if (
		request.method === "POST" &&
		!(isUpload ? contentType.startsWith("image/") : contentType.includes("application/json"))
	) {
		return error("잘못된 요청입니다.", 415);
	}

	if (pathname === "/api/login" && request.method === "POST") {
		return loginOrSignup(request, env, false);
	}
	if (pathname === "/api/signup" && request.method === "POST") {
		return loginOrSignup(request, env, true);
	}

	// 여기부터는 로그인한 사람만
	const session = await readSession(request, env);

	// 로그아웃은 세션이 이미 없어도 쿠키를 지우고 성공으로 답한다
	if (pathname === "/api/logout" && request.method === "POST") {
		if (session) {
			await authStub(env).logout(readToken(request));
			// 같은 세션으로 열어 둔 다른 탭도 로그인 화면으로
			await kickEverywhere(env, { sessions: [session.sessionId], code: CLOSE.loggedOut });
		}
		return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, "", 0) });
	}

	if (!session) return error("로그인이 필요합니다.", 401);

	// 화면을 열 때 로그인돼 있는지 확인
	if (pathname === "/api/me" && request.method === "GET") {
		return json({ username: session.username, admin: isAdmin(env, session.username) });
	}

	if (isUpload && request.method === "POST") return uploadImage(request, env, session);

	// 멘션(@아이디) 자동완성용
	if (pathname === "/api/users" && request.method === "GET") {
		return json({ users: await authStub(env).listUsernames() });
	}

	// 본인 비밀번호 변경: 성공하면 지금 세션만 남기고 다른 기기의 채팅 연결을 4004로 끊는다
	if (pathname === "/api/password" && request.method === "POST") {
		const body = await readBody<{ current?: string; next?: string }>(request);
		if (!body) return error("잘못된 요청입니다.");
		const result = await authStub(env).changePassword(
			session.username,
			String(body.current ?? ""),
			String(body.next ?? ""),
			session.sessionId,
		);
		if (!result.ok) {
			if (result.retryAfter) return tooMany(result.retryAfter);
			return error(result.error);
		}
		await kickEverywhere(env, {
			user: session.username,
			exceptSession: session.sessionId,
			code: CLOSE.passwordChanged,
		});
		return json({ ok: true });
	}

	if (pathname === "/api/rooms" || pathname.startsWith("/api/rooms/")) {
		return handleRooms(request, env, session, pathname.slice("/api/rooms".length).replace(/^\//, ""));
	}

	// 권한: 관리자 API는 전부 여기서 한 번에 막는다
	if (pathname.startsWith("/api/admin/")) {
		if (!isAdmin(env, session.username)) return error("관리자만 쓸 수 있습니다.", 403);
		return handleAdmin(request, env, session, pathname.slice("/api/admin/".length));
	}

	return error("Not found", 404);
}

/** Worker fetch 핸들러: 경로 앞부분으로 API, 사진, 채팅 WebSocket, 정적 파일을 나눈다 */
export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);

		if (pathname.startsWith("/api/")) return handleApi(request, env, pathname);
		if (pathname.startsWith("/img/")) return serveImage(request, env, pathname.slice(1));

		// 채팅 WebSocket: 보안상 세션·방을 여기서 확인한 뒤에만 Chat DO로 넘긴다
		if (pathname.startsWith("/parties/")) {
			const session = await readSession(request, env);
			if (!session) return new Response("Unauthorized", { status: 401 });
			// 방 목록에 있는 방만 연결
			const roomId = pathname.match(/^\/parties\/chat\/([^/]+)$/)?.[1] ?? "";
			const room = ROOM_ID_RE.test(roomId) ? await authStub(env).getRoom(roomId) : null;
			if (!room) return new Response("Not found", { status: 404 });

			// 클라이언트가 보낸 헤더는 무시하고 서버가 확인한 값으로 덮어쓴다
			const authed = new Request(request);
			authed.headers.set(USER_HEADER, session.username);
			authed.headers.set(SESSION_HEADER, session.sessionId);
			authed.headers.set(EXPIRES_HEADER, String(session.expiresAt));
			authed.headers.set(MANAGER_HEADER, canEditRoom(env, room, session.username) ? "1" : "0");
			return (
				(await routePartykitRequest(authed, { ...env })) ??
				new Response("Not found", { status: 404 })
			);
		}

		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;
