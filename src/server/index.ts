import { getServerByName, routePartykitRequest } from "partyserver";

import { type AdminUser, CLOSE, ROOM } from "../shared";
import { isAdmin } from "./admin";
import { type AuthResult, LIMITS, lockedMessage, type Session, SESSION_MAX_AGE_SEC } from "./auth";
import { EXPIRES_HEADER, SESSION_HEADER, USER_HEADER } from "./chat";

export { Auth } from "./auth";
export { Chat } from "./chat";

const SESSION_COOKIE = "chat_session";

// ---------- 공통 ----------

function authStub(env: Env) {
	return env.Auth.get(env.Auth.idFromName("main"));
}

/** 채팅방 DO. RPC로 부르기 전에 onStart()가 끝나도록 getServerByName을 쓴다 */
function chatRoom(env: Env) {
	return getServerByName(env.Chat, ROOM);
}

function readToken(request: Request) {
	const cookie = request.headers.get("Cookie") ?? "";
	const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
	return match?.[1] ?? "";
}

function readSession(request: Request, env: Env): Promise<Session | null> {
	return authStub(env).getSession(readToken(request));
}

function sessionCookie(request: Request, token: string, maxAge: number) {
	const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
	return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/** 접속한 사람의 주소. 로컬 개발 서버에서는 없을 수 있다 */
function clientIp(request: Request) {
	return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

/** 길이와 내용이 새지 않도록 해시끼리 비교 */
async function sameText(a: string, b: string) {
	const enc = new TextEncoder();
	const [ha, hb] = await Promise.all([
		crypto.subtle.digest("SHA-256", enc.encode(a)),
		crypto.subtle.digest("SHA-256", enc.encode(b)),
	]);
	return crypto.subtle.timingSafeEqual(ha, hb);
}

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

const error = (message: string, status = 400) => json({ error: message }, status);

function tooMany(retryAfter: number) {
	return json({ error: lockedMessage(retryAfter) }, 429, { "Retry-After": String(retryAfter) });
}

async function readBody<T>(request: Request): Promise<T | null> {
	try {
		return (await request.json()) as T;
	} catch {
		return null;
	}
}

// ---------- 로그인/가입 ----------

async function loginOrSignup(request: Request, env: Env, signup: boolean) {
	const body = await readBody<{ username?: string; password?: string; code?: string }>(request);
	if (!body) return error("잘못된 요청입니다.");
	const auth = authStub(env);
	const username = String(body.username ?? "");
	const password = String(body.password ?? "");

	if (signup) {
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

async function handleAdmin(request: Request, env: Env, session: Session, action: string) {
	const auth = authStub(env);
	const me = session.username;

	if (action === "users" && request.method === "GET") {
		const [users, online] = await Promise.all([
			auth.listUsers(),
			(await chatRoom(env)).onlineUsers(),
		]);
		const onlineSet = new Set(online.map((n) => n.toLowerCase()));
		const list: AdminUser[] = users.map((u) => ({
			...u,
			admin: isAdmin(env, u.username),
			online: onlineSet.has(u.username.toLowerCase()),
		}));
		return json({ users: list });
	}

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
		await (await chatRoom(env)).kick({ user: deleted, code: CLOSE.deleted });
		return json({ ok: true });
	}

	if (action === "reset") {
		if (self) return error("본인 비밀번호는 '비밀번호 변경'에서 바꾸세요.");
		const result = await auth.resetPassword(target);
		if (!result) return error("계정을 찾을 수 없습니다.", 404);
		await (await chatRoom(env)).kick({ user: result.username, code: CLOSE.passwordChanged });
		return json({ ok: true, username: result.username, password: result.password });
	}

	if (action === "unlock") {
		await auth.unlockUser(target);
		return json({ ok: true });
	}

	return error("Not found", 404);
}

// ---------- API ----------

async function handleApi(request: Request, env: Env, pathname: string) {
	// 다른 사이트의 폼 전송을 막는다 (쿠키는 SameSite=Strict라 한 번 더 막는 셈)
	if (
		request.method === "POST" &&
		!request.headers.get("Content-Type")?.includes("application/json")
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

	if (pathname === "/api/logout" && request.method === "POST") {
		if (session) {
			await authStub(env).logout(readToken(request));
			// 같은 세션으로 열어 둔 다른 탭도 로그인 화면으로
			await (await chatRoom(env)).kick({ sessions: [session.sessionId], code: CLOSE.loggedOut });
		}
		return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, "", 0) });
	}

	if (!session) return error("로그인이 필요합니다.", 401);

	if (pathname === "/api/me" && request.method === "GET") {
		return json({ username: session.username, admin: isAdmin(env, session.username) });
	}

	if (pathname === "/api/users" && request.method === "GET") {
		return json({ users: await authStub(env).listUsernames() });
	}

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
		await (await chatRoom(env)).kick({
			user: session.username,
			exceptSession: session.sessionId,
			code: CLOSE.passwordChanged,
		});
		return json({ ok: true });
	}

	if (pathname.startsWith("/api/admin/")) {
		if (!isAdmin(env, session.username)) return error("관리자만 쓸 수 있습니다.", 403);
		return handleAdmin(request, env, session, pathname.slice("/api/admin/".length));
	}

	return error("Not found", 404);
}

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);

		if (pathname.startsWith("/api/")) return handleApi(request, env, pathname);

		if (pathname.startsWith("/parties/")) {
			// 방은 하나만 허용
			if (pathname !== `/parties/chat/${ROOM}`) {
				return new Response("Not found", { status: 404 });
			}
			const session = await readSession(request, env);
			if (!session) return new Response("Unauthorized", { status: 401 });

			// 클라이언트가 보낸 헤더는 무시하고 서버가 확인한 값으로 덮어쓴다
			const authed = new Request(request);
			authed.headers.set(USER_HEADER, session.username);
			authed.headers.set(SESSION_HEADER, session.sessionId);
			authed.headers.set(EXPIRES_HEADER, String(session.expiresAt));
			return (
				(await routePartykitRequest(authed, { ...env })) ??
				new Response("Not found", { status: 404 })
			);
		}

		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;
