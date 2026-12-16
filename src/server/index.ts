import { routePartykitRequest } from "partyserver";

import { ROOM } from "../shared";
import { type AuthResult, LIMITS, lockedMessage, SESSION_MAX_AGE_SEC } from "./auth";
import { USER_HEADER } from "./chat";

export { Auth } from "./auth";
export { Chat } from "./chat";

const SESSION_COOKIE = "chat_session";

// ---------- 로그인 처리 ----------

function authStub(env: Env) {
	return env.Auth.get(env.Auth.idFromName("main"));
}

function readSession(request: Request) {
	const cookie = request.headers.get("Cookie") ?? "";
	const match = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
	return match?.[1] ?? "";
}

function sessionCookie(request: Request, token: string, maxAge: number) {
	const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
	return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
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

/** 접속한 사람의 주소. 로컬 개발 서버에서는 없을 수 있다 */
function clientIp(request: Request) {
	return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

function tooMany(retryAfter: number) {
	return json({ error: lockedMessage(retryAfter) }, 429, { "Retry-After": String(retryAfter) });
}

function json(body: unknown, status = 200, headers: HeadersInit = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
	});
}

async function handleApi(request: Request, env: Env, pathname: string) {
	const auth = authStub(env);

	if (pathname === "/api/me" && request.method === "GET") {
		const username = await auth.getUser(readSession(request));
		return username ? json({ username }) : json({ error: "로그인이 필요합니다." }, 401);
	}

	if (request.method !== "POST") return json({ error: "Not found" }, 404);

	if (pathname === "/api/logout") {
		await auth.logout(readSession(request));
		return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(request, "", 0) });
	}

	if (pathname === "/api/login" || pathname === "/api/signup") {
		let body: { username?: string; password?: string; code?: string };
		try {
			body = await request.json();
		} catch {
			return json({ error: "잘못된 요청입니다." }, 400);
		}
		const username = String(body.username ?? "");
		const password = String(body.password ?? "");

		if (pathname === "/api/signup") {
			if (!env.SIGNUP_CODE) {
				return json({ error: "가입 코드가 설정되지 않아 가입할 수 없습니다. 관리자에게 문의하세요." }, 403);
			}
			const signupKey = `signup:${clientIp(request)}`;
			const wait = await auth.throttleWait([signupKey]);
			if (wait) return tooMany(wait);
			if (!(await sameText(String(body.code ?? "").trim(), env.SIGNUP_CODE))) {
				const left = await auth.throttleFail(signupKey, LIMITS.signup);
				if (left === 0) return tooMany(15 * 60);
				return json({ error: "가입 코드가 올바르지 않습니다." }, 403);
			}
		}
		const result: AuthResult =
			pathname === "/api/signup"
				? await auth.signup(username, password)
				: await auth.login(username, password, clientIp(request));

		if (!result.ok) {
			if (result.retryAfter) return tooMany(result.retryAfter);
			return json({ error: result.error }, 400);
		}
		return json({ username: result.username }, 200, {
			"Set-Cookie": sessionCookie(request, result.token, SESSION_MAX_AGE_SEC),
		});
	}

	return json({ error: "Not found" }, 404);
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
			const username = await authStub(env).getUser(readSession(request));
			if (!username) return new Response("Unauthorized", { status: 401 });

			// 클라이언트가 보낸 헤더는 무시하고 서버가 확인한 아이디로 덮어쓴다
			const authed = new Request(request);
			authed.headers.set(USER_HEADER, username);
			return (
				(await routePartykitRequest(authed, { ...env })) ??
				new Response("Not found", { status: 404 })
			);
		}

		return env.ASSETS.fetch(request);
	},
} satisfies ExportedHandler<Env>;
