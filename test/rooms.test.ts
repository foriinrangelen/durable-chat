import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { CLOSE, type Room, type RoomSummary } from "../src/shared";
import { account, call, connect, post, signup } from "./helpers";

/** 1x1 PNG */
const PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	),
	(c) => c.charCodeAt(0),
);

async function upload(cookie: string) {
	const res = await call("/api/upload", {
		method: "POST",
		headers: { "Content-Type": "image/png" },
		body: PNG,
		cookie,
	});
	return (await res.json<{ image: string }>()).image;
}

async function createRoom(cookie: string, title: string, logo: string | null = null) {
	const res = await post("/api/rooms", { title, logo }, { cookie });
	expect(res.status).toBe(200);
	return (await res.json<{ room: Room }>()).room;
}

async function listRooms(cookie: string) {
	return (await (await call("/api/rooms", { cookie })).json<{ rooms: RoomSummary[] }>()).rooms;
}

describe("방 목록", () => {
	it("로그인해야 볼 수 있고, 처음부터 있던 방(main)이 있다", async () => {
		expect((await call("/api/rooms")).status).toBe(401);
		const cookie = await signup("list_a");
		const rooms = await listRooms(cookie);
		const main = rooms.find((r) => r.id === "main")!;
		expect(main.title).toBe("건설부문 평택AX강의");
		expect(main.logo).toBe("logo.webp");
		expect(main.owner).toBeNull();
		expect(main.canEdit).toBe(false); // 관리자가 아니면 기본 방은 못 고친다
	});

	it("방을 만들면 목록에 나오고, 만든 사람만 고칠 수 있다", async () => {
		const owner = await signup("room_owner");
		const other = await signup("room_other");
		const logo = await upload(owner);
		const room = await createRoom(owner, "  1차   교육  ", logo);
		expect(room.title).toBe("1차 교육"); // 앞뒤·중복 공백 정리
		expect(room.owner).toBe("room_owner");
		expect(room.logo).toBe(logo);

		expect((await listRooms(owner)).find((r) => r.id === room.id)?.canEdit).toBe(true);
		expect((await listRooms(other)).find((r) => r.id === room.id)?.canEdit).toBe(false);

		const denied = await post(`/api/rooms/${room.id}`, { title: "바꿈", logo }, { cookie: other });
		expect(denied.status).toBe(403);
		const delDenied = await post(`/api/rooms/${room.id}/delete`, {}, { cookie: other });
		expect(delDenied.status).toBe(403);
	});

	it("이름이 비면 거절하고, 남이 올린 사진은 로고로 쓸 수 없다", async () => {
		const a = await signup("logo_a");
		const b = await signup("logo_b");
		expect((await post("/api/rooms", { title: "   " }, { cookie: a })).status).toBe(400);
		const bLogo = await upload(b);
		const res = await post("/api/rooms", { title: "남의 로고", logo: bLogo }, { cookie: a });
		expect(res.status).toBe(400);
		expect((await post("/api/rooms", { title: "없는 로고", logo: "logo.webp" }, { cookie: a })).status).toBe(400);
	});

	it("관리자는 기본 방도 고칠 수 있다", async () => {
		const admin = await account("admin");
		const res = await post("/api/rooms/main", { title: "평택AX강의 운영", logo: "logo.webp" }, { cookie: admin });
		expect(res.status).toBe(200);
		expect((await res.json<{ room: Room }>()).room.title).toBe("평택AX강의 운영");
	});
});

describe("방 안", () => {
	it("방마다 메시지가 따로 저장된다", async () => {
		const cookie = await signup("split_a");
		const room = await createRoom(cookie, "분리 확인");
		const inRoom = await connect(cookie, room.id);
		inRoom.send({ type: "add", id: "only-here", content: "이 방에만" });
		await inRoom.next("add", (m) => m.message.id === "only-here");

		const inMain = await connect(cookie, "main");
		expect((await inMain.next("all")).messages.some((m) => m.id === "only-here")).toBe(false);
		inRoom.close();
		inMain.close();
	});

	it("없는 방에는 연결할 수 없다", async () => {
		const cookie = await signup("nowhere_a");
		const res = await call("/parties/chat/nosuchroom", { headers: { Upgrade: "websocket" }, cookie });
		expect(res.status).toBe(404);
		expect((await call("/api/rooms/nosuchroom", { cookie })).status).toBe(404);
	});

	it("이름·로고를 바꾸면 방에 있는 사람에게 바로 알린다", async () => {
		const owner = await signup("rename_owner");
		const room = await createRoom(owner, "옛 이름");
		const watcher = await connect(await signup("rename_watch"), room.id);
		await post(`/api/rooms/${room.id}`, { title: "새 이름", logo: null }, { cookie: owner });
		const msg = await watcher.next("room");
		expect(msg.room.title).toBe("새 이름");
		watcher.close();
	});

	it("방을 지우면 들어와 있던 사람은 4005로 나가고, 메시지 사진과 로고도 지워진다", async () => {
		const owner = await signup("del_owner");
		const logo = await upload(owner);
		const room = await createRoom(owner, "지울 방", logo);
		const member = await connect(await signup("del_member"), room.id);
		const ownerConn = await connect(owner, room.id);
		const photo = await upload(owner);
		ownerConn.send({ type: "add", id: "photo-msg", content: "", image: photo });
		await ownerConn.next("add", (m) => m.message.id === "photo-msg");

		const res = await post(`/api/rooms/${room.id}/delete`, {}, { cookie: owner });
		expect(res.status).toBe(200);
		expect((await member.closed()).code).toBe(CLOSE.roomDeleted);
		expect(await env.IMAGES.head(photo)).toBeNull();
		expect(await env.IMAGES.head(logo)).toBeNull();
		expect((await listRooms(owner)).some((r) => r.id === room.id)).toBe(false);
	});

	it("로그아웃하면 어느 방에 있든 연결이 끊긴다", async () => {
		const cookie = await signup("multi_logout");
		const room = await createRoom(cookie, "다른 방");
		const a = await connect(cookie, room.id);
		const b = await connect(cookie, "main");
		await post("/api/logout", {}, { cookie });
		expect((await a.closed()).code).toBe(CLOSE.loggedOut);
		expect((await b.closed()).code).toBe(CLOSE.loggedOut);
	});

	it("계정을 지우면 그 사람의 방은 관리자만 고칠 수 있게 된다", async () => {
		const admin = await account("admin");
		const owner = await signup("gone_owner");
		const room = await createRoom(owner, "주인 없는 방");
		await post("/api/admin/delete", { username: "gone_owner" }, { cookie: admin });
		const again = await signup("gone_owner"); // 같은 아이디로 다시 가입해도
		expect((await listRooms(again)).find((r) => r.id === room.id)?.canEdit).toBe(false);
		expect((await listRooms(admin)).find((r) => r.id === room.id)?.owner).toBeNull();
	});
});

describe("방 관리자와 전체 관리자", () => {
	it("방을 만든 사람은 그 방에서만 남의 메시지를 지울 수 있다", async () => {
		const owner = await signup("mod_owner");
		const staff = await signup("mod_staff");
		const room = await createRoom(owner, "관리자 확인");

		const staffConn = await connect(staff, room.id);
		staffConn.send({ type: "add", id: "staff-msg", content: "지워질 메시지" });
		await staffConn.next("add", (m) => m.message.id === "staff-msg");

		const ownerConn = await connect(owner, room.id);
		expect((await ownerConn.next("all")).me).toEqual({ name: "mod_owner", admin: false, manager: true });
		ownerConn.send({ type: "delete", id: "staff-msg" });
		expect((await staffConn.next("delete")).id).toBe("staff-msg");

		// 기본 방(main)에서는 방 관리자가 아니라서 남의 메시지를 못 지운다
		const mainStaff = await connect(staff, "main");
		mainStaff.send({ type: "add", id: "main-staff-msg", content: "기본 방 메시지" });
		await mainStaff.next("add", (m) => m.message.id === "main-staff-msg");
		const mainOwner = await connect(owner, "main");
		expect((await mainOwner.next("all")).me.manager).toBe(false);
		mainOwner.send({ type: "delete", id: "main-staff-msg" });
		expect((await mainOwner.next("error")).error).toContain("본인이 보낸 메시지만");

		// 다른 사람도 이 방에서 남의 메시지는 못 지운다
		ownerConn.send({ type: "add", id: "owner-msg", content: "주인 메시지" });
		await staffConn.next("add", (m) => m.message.id === "owner-msg");
		staffConn.send({ type: "delete", id: "owner-msg" });
		expect((await staffConn.next("error")).error).toContain("본인이 보낸 메시지만");
		for (const c of [staffConn, ownerConn, mainStaff, mainOwner]) c.close();
	});

	it("방 관리 화면은 만든 사람과 전체 관리자만 볼 수 있다", async () => {
		const owner = await signup("manage_owner");
		const other = await signup("manage_other");
		const admin = await account("admin");
		const room = await createRoom(owner, "관리 화면");
		const conn = await connect(owner, room.id);
		conn.send({ type: "add", id: "count-me", content: "하나" });
		await conn.next("add", (m) => m.message.id === "count-me");

		const res = await call(`/api/rooms/${room.id}/manage`, { cookie: owner });
		expect(res.status).toBe(200);
		const { stats } = await res.json<{ stats: { messages: number; online: string[] } }>();
		expect(stats.messages).toBe(1);
		expect(stats.online).toEqual(["manage_owner"]);

		expect((await call(`/api/rooms/${room.id}/manage`, { cookie: other })).status).toBe(403);
		expect((await call(`/api/rooms/${room.id}/manage`, { cookie: admin })).status).toBe(200);
		conn.close();
	});

	it("전체 관리자 페이지의 방 목록은 관리자만", async () => {
		const staff = await signup("rooms_staff");
		const admin = await account("admin");
		expect((await call("/api/admin/rooms", { cookie: staff })).status).toBe(403);
		const res = await call("/api/admin/rooms", { cookie: admin });
		expect(res.status).toBe(200);
		const { rooms } = await res.json<{ rooms: { id: string; messages: number }[] }>();
		expect(rooms.some((r) => r.id === "main")).toBe(true);
		expect(rooms.every((r) => typeof r.messages === "number")).toBe(true);
	});
});

describe("대시보드", () => {
	it("관리자만 보고, 오늘 보낸 메시지가 마지막 날에 잡힌다", async () => {
		const staff = await signup("dash_staff");
		const admin = await account("admin");
		expect((await call("/api/admin/dashboard?tz=-540", { cookie: staff })).status).toBe(403);

		const before = await (await call("/api/admin/dashboard?tz=-540", { cookie: admin })).json<{
			daily: { day: number; count: number }[];
		}>();
		expect(before.daily).toHaveLength(14);

		const conn = await connect(staff, "main");
		conn.send({ type: "add", id: "dash-msg", content: "오늘 메시지" });
		await conn.next("add", (m) => m.message.id === "dash-msg");

		const res = await call("/api/admin/dashboard?tz=-540", { cookie: admin });
		const after = await res.json<{
			users: { username: string; online: boolean }[];
			rooms: { id: string }[];
			daily: { day: number; count: number }[];
		}>();
		expect(after.daily.at(-1)!.count).toBe(before.daily.at(-1)!.count + 1);
		expect(after.users.find((u) => u.username === "dash_staff")?.online).toBe(true);
		expect(after.rooms.some((r) => r.id === "main")).toBe(true);
		conn.close();
	});
});
