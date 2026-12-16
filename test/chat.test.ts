/**
 * 채팅방 웹소켓 테스트 (src/server/chat.ts의 Chat Durable Object, partyserver).
 * 대부분 기본 방 "main"에서 helpers.connect()로 웹소켓을 열고 주고받는다.
 * - 채팅방 연결: 로그인 필요, 첫 "all" 메시지, 보낸 사람 이름은 서버가 정한다
 * - 메시지 삭제·수정·고정: 본인/관리자 권한, 수정 시각, 고정 목록 방송
 * - 검색과 이전 대화: LIKE의 %·_ 그대로 찾기, 처음 100개 + 위로 올리면 50개씩
 * - 최근 메시지 목록: 많이 지워도 그 앞의 메시지로 채워서 보낸다
 * - 사진: 업로드 형식 검사(R2), 로그인한 사람만 보기, 남의 사진 쓰기 금지, 메시지 지우면 사진도 삭제
 * - 연결 끊기: 로그아웃(4001), 계정 삭제(4003), 세션 만료(4002) 때 서버가 끊는 코드
 * 같은 파일의 테스트끼리 "main" 방의 메시지가 쌓이므로, 개수는 범위로 확인하는 곳이 있다.
 */
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { CLOSE } from "../src/shared";
import { account, call, connect, post, signup } from "./helpers";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let seq = 0;
/** 겹치지 않는 메시지 id (메시지 id는 보내는 쪽이 정한다) */
const id = () => `t${Date.now().toString(36)}${seq++}`;

/** 1x1 PNG (서버가 파일 앞부분으로 진짜 PNG인지 검사하므로 실제 PNG 데이터가 필요하다) */
const PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	),
	(c) => c.charCodeAt(0),
);

describe("채팅방 연결", () => {
	it("로그인하지 않으면 들어올 수 없다", async () => {
		const res = await call("/parties/chat/main", { headers: { Upgrade: "websocket" } });
		expect(res.status).toBe(401);
	});

	it("들어오면 최근 메시지·고정과 내 정보를 받는다", async () => {
		const a = await connect(await signup("room_a"));
		const all = await a.next("all");
		expect(all.me).toEqual({ name: "room_a", admin: false, manager: false });
		expect(Array.isArray(all.messages)).toBe(true);
		a.close();
	});

	it("보낸 메시지는 모두에게 전달되고, 이름은 서버가 붙인다", async () => {
		const a = await connect(await signup("send_a"));
		const b = await connect(await signup("send_b"));
		const mid = id();
		// user를 속여 보내도 서버가 연결한 사람 이름으로 바꾼다
		a.send({ type: "add", id: mid, content: "  안녕하세요  ", user: "someone_else" });
		const got = await b.next("add", (m) => m.message.id === mid);
		expect(got.message.user).toBe("send_a");
		expect(got.message.content).toBe("안녕하세요");
		a.close();
		b.close();
	});
});

describe("메시지 삭제·수정·고정", () => {
	it("남의 메시지는 지울 수 없지만 관리자는 지울 수 있다", async () => {
		const admin = await connect(await account("admin"));
		const a = await connect(await signup("del_a"));
		const b = await connect(await signup("del_b"));
		const mid = id();
		a.send({ type: "add", id: mid, content: "지울 메시지" });
		await b.next("add", (m) => m.message.id === mid);

		b.send({ type: "delete", id: mid });
		// 거절은 보낸 사람에게만 "error"로 온다
		const err = await b.next("error", undefined, { fromNow: true });
		expect(err.error).toContain("본인이 보낸 메시지만");

		admin.send({ type: "delete", id: mid });
		await a.next("delete", (m) => m.id === mid);
		[admin, a, b].forEach((c) => c.close());
	});

	it("본인 메시지만 고칠 수 있고 수정 시각이 붙는다", async () => {
		const a = await connect(await signup("edit_a"));
		const b = await connect(await signup("edit_b"));
		const mid = id();
		a.send({ type: "add", id: mid, content: "처음 내용" });
		await b.next("add", (m) => m.message.id === mid);

		b.send({ type: "edit", id: mid, content: "남이 고침" });
		expect((await b.next("error", undefined, { fromNow: true })).error).toContain("본인이 보낸");

		a.send({ type: "edit", id: mid, content: "고친 내용" });
		const upd = await b.next("update", (m) => m.message.id === mid);
		expect(upd.message.content).toBe("고친 내용");
		expect(upd.message.editedAt).toBeTypeOf("number");
		a.close();
		b.close();
	});

	it("고정하면 고정 목록이 모두에게 간다", async () => {
		const a = await connect(await signup("pin_a"));
		const mid = id();
		a.send({ type: "add", id: mid, content: "공지" });
		await a.next("add", (m) => m.message.id === mid);
		a.send({ type: "pin", id: mid, pinned: true });
		const pinned = await a.next("pinned", (m) => m.pinned.some((p) => p.id === mid));
		expect(pinned.pinned.find((p) => p.id === mid)?.pinnedBy).toBe("pin_a");
		a.close();
	});
});

describe("검색과 이전 대화", () => {
	// SQL LIKE에서 %와 _는 "아무 글자"라는 뜻이라, 이스케이프하지 않으면 엉뚱한 메시지까지 찾힌다
	it("검색어의 %와 _는 글자 그대로 찾는다", async () => {
		const a = await connect(await signup("search_a"));
		for (const content of ["진행률 100% 완료", "진행률 100 완료", "file_name 확인"]) {
			const mid = id();
			a.send({ type: "add", id: mid, content });
			await a.next("add", (m) => m.message.id === mid);
		}
		a.send({ type: "search", query: "100%" });
		const r1 = await a.next("search", (m) => m.query === "100%");
		expect(r1.results.map((m) => m.content)).toEqual(["진행률 100% 완료"]);

		a.send({ type: "search", query: "e_n" });
		const r2 = await a.next("search", (m) => m.query === "e_n");
		expect(r2.results.map((m) => m.content)).toEqual(["file_name 확인"]);

		// 보낸 사람 아이디로도 찾는다
		a.send({ type: "search", query: "search_a" });
		expect((await a.next("search", (m) => m.query === "search_a")).results.length).toBeGreaterThanOrEqual(3);
		a.close();
	});

	it("처음엔 최근 100개만 받고, 위로 올리면 50개씩 더 받는다", async () => {
		const cookie = await signup("history_a");
		const a = await connect(cookie);
		let last = "";
		for (let i = 0; i < 130; i++) {
			last = id();
			a.send({ type: "add", id: last, content: `메시지 ${i}` });
		}
		// 마지막 메시지가 돌아오면 앞의 것도 다 저장된 것이다 (순서대로 처리)
		await a.next("add", (m) => m.message.id === last, { timeout: 10_000 });
		a.close();

		// 새로 접속해서 처음 받는 목록을 본다
		const b = await connect(cookie);
		const all = await b.next("all");
		expect(all.messages.length).toBe(100);
		expect(all.hasMore).toBe(true);

		b.send({ type: "history", before: all.messages[0].createdAt });
		const page = await b.next("history");
		// 앞선 테스트의 메시지도 같은 방에 있으므로 "30개 이상, 한 쪽(50개) 이하"로 본다
		expect(page.messages.length).toBeGreaterThanOrEqual(30);
		expect(page.messages.length).toBeLessThanOrEqual(50);
		expect(page.messages.some((m) => m.content === "메시지 0")).toBe(true);
		expect(page.hasMore).toBe(false);
		expect(page.messages.at(-1)!.createdAt).toBeLessThanOrEqual(all.messages[0].createdAt);
		b.close();
	});
});

describe("최근 메시지 목록", () => {
	// 서버는 최근 100개를 메모리에도 들고 있다. 지운 뒤 저장소(SQLite)에서 앞의 메시지로 다시 채우는지 본다.
	// 다른 테스트의 메시지와 섞이지 않게 새 방을 만들어 쓴다
	it("최근 메시지를 많이 지워도 새로 들어온 사람은 그 앞의 메시지를 받는다", async () => {
		const cookie = await signup("refill_a");
		const res = await post("/api/rooms", { title: "지우기 테스트", logo: null }, { cookie });
		const roomId = (await res.json<{ room: { id: string } }>()).room.id;
		const a = await connect(cookie, roomId);
		const ids: string[] = [];
		for (let i = 0; i < 105; i++) {
			ids.push(id());
			a.send({ type: "add", id: ids[i], content: `메시지 ${i}` });
		}
		await a.next("add", (m) => m.message.id === ids.at(-1), { timeout: 10_000 });
		// 최근 100개를 전부 지운다
		for (const mid of ids.slice(5)) a.send({ type: "delete", id: mid });
		await a.next("delete", (m) => m.id === ids.at(-1), { timeout: 10_000 });
		a.close();

		const b = await connect(cookie, roomId);
		const all = await b.next("all");
		// 사람이 보낸 메시지(role: "user")만 비교한다. 남은 앞의 5개가 순서대로 와야 한다
		expect(all.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual(
			[0, 1, 2, 3, 4].map((i) => `메시지 ${i}`),
		);
		b.close();
	});
});

describe("사진", () => {
	it("이미지가 아닌 파일은 거절하고, 사진은 로그인한 사람만 본다", async () => {
		const cookie = await signup("photo_a");
		// Content-Type만 image/png이고 내용은 HTML → 파일 내용 검사로 거절(415)
		const fake = await call("/api/upload", {
			method: "POST",
			headers: { "Content-Type": "image/png" },
			body: "<html>not an image</html>",
			cookie,
		});
		expect(fake.status).toBe(415);

		const up = await call("/api/upload", {
			method: "POST",
			headers: { "Content-Type": "image/png" },
			body: PNG,
			cookie,
		});
		expect(up.status).toBe(200);
		const { image } = await up.json<{ image: string }>();
		expect(image).toMatch(/^img\/[0-9a-f-]{36}\.png$/);

		// 쿠키 없이는 사진을 못 본다. 브라우저 공용 캐시에도 남지 않게 private
		expect((await call(`/${image}`)).status).toBe(401);
		const view = await call(`/${image}`, { cookie });
		expect(view.status).toBe(200);
		expect(view.headers.get("Content-Type")).toBe("image/png");
		expect(view.headers.get("Cache-Control")).toContain("private");
		// 본문을 다 읽어 R2 스트림을 닫는다
		await view.arrayBuffer();
	});

	it("남이 올린 사진으로는 보낼 수 없고, 메시지를 지우면 사진도 지운다", async () => {
		const ownerCookie = await signup("photo_owner");
		const thiefCookie = await signup("photo_thief");
		const up = await call("/api/upload", {
			method: "POST",
			headers: { "Content-Type": "image/png" },
			body: PNG,
			cookie: ownerCookie,
		});
		const { image } = await up.json<{ image: string }>();

		const thief = await connect(thiefCookie);
		thief.send({ type: "add", id: id(), content: "", image });
		expect((await thief.next("error", undefined, { fromNow: true })).error).toContain("사진을 찾을 수 없");

		const owner = await connect(ownerCookie);
		const mid = id();
		owner.send({ type: "add", id: mid, content: "현장 사진", image, imageSize: [1, 1] });
		const added = await owner.next("add", (m) => m.message.id === mid);
		expect(added.message.image).toBe(image);

		owner.send({ type: "delete", id: mid });
		await owner.next("delete", (m) => m.id === mid);
		// R2 사진 삭제는 응답을 기다리지 않고 뒤에서(waitUntil) 하므로 잠깐 기다린다
		await sleep(100);
		expect(await env.IMAGES.head(image)).toBeNull();
		thief.close();
		owner.close();
	});
});

// 서버가 끊을 때 쓰는 닫힘 코드(CLOSE.*)로 화면이 이유를 알고 로그인 화면에 안내한다
describe("연결 끊기", () => {
	it("로그아웃하면 그 세션의 연결이 4001로 끊긴다", async () => {
		const cookie = await signup("kick_logout");
		const a = await connect(cookie);
		await post("/api/logout", {}, { cookie });
		expect((await a.closed()).code).toBe(CLOSE.loggedOut);
	});

	it("관리자가 계정을 지우면 4003으로 끊긴다", async () => {
		const admin = await account("admin");
		const a = await connect(await signup("kick_deleted"));
		await post("/api/admin/delete", { username: "kick_deleted" }, { cookie: admin });
		expect((await a.closed()).code).toBe(CLOSE.deleted);
	});

	it("로그인 시간이 지나면 4002로 끊긴다", async () => {
		const cookie = await signup("kick_expired");
		// 이 세션이 1.5초 뒤에 끝나도록 저장소 값을 바꾼다
		// (계정·세션은 이름이 "main"인 Auth Durable Object 하나에 모두 들어 있다)
		const auth = env.Auth.get(env.Auth.idFromName("main"));
		await runInDurableObject(auth, async (_instance, state) => {
			state.storage.sql.exec(
				`UPDATE sessions SET expires_at = ? WHERE username = 'kick_expired'`,
				Date.now() + 1500,
			);
		});
		const a = await connect(cookie);
		await sleep(1700);
		// 알람이 아직 안 돌았으면 지금 돌린다
		// (Chat 방은 세션 만료 시각에 맞춰 알람을 걸어 두고, 알람에서 만료된 연결을 끊는다)
		await runDurableObjectAlarm(env.Chat.get(env.Chat.idFromName("main")));
		expect((await a.closed()).code).toBe(CLOSE.expired);
		expect((await call("/api/me", { cookie })).status).toBe(401);
	});
});
