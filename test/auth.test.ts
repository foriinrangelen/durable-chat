/**
 * 계정·로그인 HTTP API 테스트 (src/server/index.ts의 /api/*, 저장은 src/server/auth.ts의 Auth Durable Object).
 * - 가입: 가입 코드 검사, 아이디 모양·중복(대소문자 무시), 가입 코드 무차별 대입 시 IP 잠금
 * - 로그인: 아이디별 5회 잠금, 없는 아이디도 똑같이 응답, 공용 IP에서도 맞는 사람은 통과,
 *   로그아웃, JSON이 아닌 POST 거절(CSRF 방어), 세션 쿠키 속성
 * - 비밀번호 변경: 지금 비밀번호 확인, 다른 기기 세션 끊기
 * - 관리자: 관리자 API 권한, 계정 목록·비밀번호 초기화·삭제
 * IP는 helpers의 freshIp()로 테스트마다 바꿔서, 시도 제한이 다른 테스트에 번지지 않게 한다.
 */
import { describe, expect, it } from "vitest";

import { account, call, cookieOf, freshIp, login, post, SIGNUP_CODE, signup } from "./helpers";

describe("가입", () => {
	it("가입 코드가 틀리면 막는다", async () => {
		const res = await post(
			"/api/signup",
			{ username: "wrong_code", password: "pass-1234", code: "nope" },
			{ ip: freshIp() },
		);
		expect(res.status).toBe(403);
		expect((await res.json<{ error: string }>()).error).toContain("가입 코드");
	});

	it("가입 코드가 맞으면 가입되고 바로 로그인된다", async () => {
		const cookie = await signup("new_staff");
		const me = await call("/api/me", { cookie });
		expect(me.status).toBe(200);
		expect(await me.json()).toEqual({ username: "new_staff", admin: false });
	});

	it("아이디 모양과 중복을 검사한다", async () => {
		// 대문자만 다른 아이디도 같은 아이디로 본다
		await signup("dup_user");
		const dup = await post(
			"/api/signup",
			{ username: "DUP_USER", password: "pass-1234", code: SIGNUP_CODE },
			{ ip: freshIp() },
		);
		expect(dup.status).toBe(400);
		const bad = await post(
			"/api/signup",
			{ username: "한글아이디", password: "pass-1234", code: SIGNUP_CODE },
			{ ip: freshIp() },
		);
		expect(bad.status).toBe(400);
	});

	it("가입 코드를 10번 틀리면 그 IP는 잠긴다", async () => {
		const ip = freshIp();
		const statuses: number[] = [];
		for (let i = 0; i < 11; i++) {
			const res = await post("/api/signup", { username: `guess_${i}`, password: "pass-1234", code: `x${i}` }, { ip });
			statuses.push(res.status);
		}
		// 1~9번째는 "코드 틀림"(403), 10번째 틀린 시도에서 잠기며 429
		expect(statuses.slice(0, 9).every((s) => s === 403)).toBe(true);
		expect(statuses[9]).toBe(429);
		// 잠긴 뒤에는 맞는 코드도 막힌다
		const res = await post("/api/signup", { username: "late_user", password: "pass-1234", code: SIGNUP_CODE }, { ip });
		expect(res.status).toBe(429);
		expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
	});
});

describe("로그인", () => {
	it("비밀번호가 틀리면 남은 횟수를 알려 주고 5번째에 잠근다", async () => {
		await signup("lock_me");
		// IP를 매번 바꿔서 IP 제한이 아니라 아이디 단위 잠금을 확인한다
		const results: { status: number; error: string }[] = [];
		for (let i = 0; i < 5; i++) {
			const res = await post("/api/login", { username: "lock_me", password: "wrong" }, { ip: freshIp() });
			results.push({ status: res.status, error: (await res.json<{ error: string }>()).error });
		}
		expect(results.slice(0, 4).every((r) => r.status === 400)).toBe(true);
		expect(results[3].error).toContain("1번 더 틀리면");
		expect(results[4].status).toBe(429);

		// 잠긴 동안에는 맞는 비밀번호도 막힌다
		const ok = await post("/api/login", { username: "lock_me", password: "pass-1234" }, { ip: freshIp() });
		expect(ok.status).toBe(429);
	});

	it("없는 아이디도 똑같이 센다 (아이디가 있는지 알 수 없게)", async () => {
		const res = await post("/api/login", { username: "ghost_user", password: "x" }, { ip: freshIp() });
		expect(res.status).toBe(400);
		expect((await res.json<{ error: string }>()).error).toContain("아이디 또는 비밀번호");
	});

	it("같은 IP에서 많이 틀려도 비밀번호가 맞는 사람은 들어간다 (회사 공용 IP)", async () => {
		await signup("office_ok");
		const ip = freshIp();
		// 한 IP에서 여러 아이디로 틀려서 IP 제한에 걸리게 만든다
		for (let i = 0; i < 31; i++) {
			await post("/api/login", { username: `guess_${i}`, password: "wrong" }, { ip });
		}
		// 제한 중인 IP에서는 틀린 비밀번호는 바로 막히지만, 맞는 비밀번호는 통과한다
		const bad = await post("/api/login", { username: "office_ok", password: "wrong" }, { ip });
		expect(bad.status).toBe(429);
		const ok = await post("/api/login", { username: "office_ok", password: "pass-1234" }, { ip });
		expect(ok.status).toBe(200);
	});

	it("로그아웃하면 세션이 없어진다", async () => {
		await signup("bye_user");
		const cookie = await login("bye_user");
		expect((await call("/api/me", { cookie })).status).toBe(200);
		await post("/api/logout", {}, { cookie });
		expect((await call("/api/me", { cookie })).status).toBe(401);
	});

	it("JSON이 아닌 POST는 받지 않는다 (다른 사이트의 폼 전송 막기)", async () => {
		const res = await call("/api/login", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: "username=a&password=b",
		});
		expect(res.status).toBe(415);
	});

	it("세션 쿠키는 HttpOnly, SameSite=Strict", async () => {
		const res = await post(
			"/api/signup",
			{ username: "cookie_chk", password: "pass-1234", code: SIGNUP_CODE },
			{ ip: freshIp() },
		);
		const set = res.headers.get("Set-Cookie")!;
		expect(set).toContain("HttpOnly");
		expect(set).toContain("SameSite=Strict");
		expect(cookieOf(res)).toMatch(/^chat_session=/);
	});
});

describe("비밀번호 변경", () => {
	it("지금 비밀번호가 맞아야 바뀌고, 다른 기기의 세션은 끊긴다", async () => {
		// here: 비밀번호를 바꾸는 기기, other: 같은 계정으로 로그인한 다른 기기
		const here = await signup("pw_user");
		const other = await login("pw_user");

		const wrong = await post("/api/password", { current: "nope", next: "new-pass-1" }, { cookie: here });
		expect(wrong.status).toBe(400);

		const ok = await post("/api/password", { current: "pass-1234", next: "new-pass-1" }, { cookie: here });
		expect(ok.status).toBe(200);
		expect((await call("/api/me", { cookie: here })).status).toBe(200);
		expect((await call("/api/me", { cookie: other })).status).toBe(401);
		// 새 비밀번호로 로그인된다 (실패하면 login이 예외를 던진다)
		await login("pw_user", "new-pass-1");
	});
});

describe("관리자", () => {
	it("관리자가 아니면 관리자 API를 쓸 수 없다", async () => {
		const cookie = await signup("plain_staff");
		const res = await call("/api/admin/users", { cookie });
		expect(res.status).toBe(403);
	});

	it("관리자는 계정 목록을 보고, 초기화하고, 삭제할 수 있다", async () => {
		// "admin"은 vitest.config.mts의 ADMIN_USERS에 들어 있어 전체 관리자가 된다
		const admin = await account("admin");
		const victim = await signup("victim_1");

		const list = await call("/api/admin/users", { cookie: admin });
		expect(list.status).toBe(200);
		const { users } = await list.json<{ users: { username: string; admin: boolean }[] }>();
		expect(users.find((u) => u.username === "admin")?.admin).toBe(true);
		expect(users.some((u) => u.username === "victim_1")).toBe(true);

		// 비밀번호 초기화: 임시 비밀번호가 나오고 원래 세션은 끊긴다
		const reset = await post("/api/admin/reset", { username: "victim_1" }, { cookie: admin });
		const { password } = await reset.json<{ password: string }>();
		expect(password).toHaveLength(10);
		expect((await call("/api/me", { cookie: victim })).status).toBe(401);
		await login("victim_1", password);

		// 본인과 관리자 계정은 삭제 불가
		expect((await post("/api/admin/delete", { username: "admin" }, { cookie: admin })).status).toBe(400);

		const del = await post("/api/admin/delete", { username: "victim_1" }, { cookie: admin });
		expect(del.status).toBe(200);
		// 지운 계정으로는 로그인할 수 없다
		const again = await post("/api/login", { username: "victim_1", password }, { ip: freshIp() });
		expect(again.status).toBe(400);
	});
});
