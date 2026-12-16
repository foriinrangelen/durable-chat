/**
 * 채팅방 하나를 맡는 Chat Durable Object (partyserver의 Server를 상속).
 *
 * - 방마다 인스턴스가 하나다. 인스턴스 이름 = 방 id (Auth DO의 rooms 테이블에 있는 id).
 *   브라우저는 /parties/chat/<방 id>로 WebSocket을 열고, partyserver가 이 DO로 보낸다.
 * - 인증은 여기서 하지 않는다. Worker(index.ts)가 쿠키로 세션을 확인한 뒤
 *   x-chat-user / x-chat-session / x-chat-expires / x-chat-manager 헤더를 덮어써서 넘긴다.
 *   이 DO는 그 헤더를 믿고 연결 상태(ConnState)에 저장해 둔다.
 *   (보안: 클라이언트가 같은 이름의 헤더를 보내도 Worker가 덮어쓰므로 흉내 낼 수 없다.
 *    이 DO로 가는 길은 Worker의 /parties/ 라우트뿐이라 그 확인을 건너뛸 수 없다)
 * - 메시지는 이 DO의 SQLite messages 테이블에 저장한다. 최근 HISTORY_LIMIT개는 메모리(this.messages)에도
 *   들고 있다가 새로 들어온 사람에게 바로 보낸다.
 * - hibernate: true라서 아무도 말하지 않으면 DO가 잠들 수 있다. 그래서 연결별 정보는
 *   메모리 변수가 아니라 connection.setState()로 저장한다 (잠들었다 깨어나도 남는다).
 * - 알람: 연결 중 가장 먼저 만료되는 세션 시각에 맞춰 두고, 시간이 되면 그 연결을 4002로 끊는다.
 * - Worker가 RPC로 부르는 메서드: kick, roomChanged, destroy, stats, dailyCounts, onlineUsers.
 * - 사진 원본은 사진 저장소(images.ts, 지금은 KV)에 있고, 메시지에는 키만 저장한다. 메시지를 지우면 사진도 지운다.
 * - 끊는 코드(4001~4005)는 shared.ts의 CLOSE 참고.
 */
import {
	type Connection,
	type ConnectionContext,
	Server,
	type WSMessage,
} from "partyserver";

import {
	type ChatMessage,
	CLOSE,
	type ClientMessage,
	HISTORY_PAGE,
	IMAGE_KEY_RE,
	EDIT_WINDOW_MS,
	MAX_MESSAGE_LENGTH,
	type Message,
	type Room,
	type RoomStats,
	SEARCH_LIMIT,
} from "../shared";
import { isAdmin } from "./admin";
import { deleteImages, imageUploader } from "./images";

/** 메모리에 들고 있다가 접속 직후("all") 보내는 최근 메시지 수 */
const HISTORY_LIMIT = 100;
/** Worker가 확인한 로그인 아이디를 채팅방 DO에 넘기는 헤더 */
export const USER_HEADER = "x-chat-user";
/** 로그인 세션 id(토큰 해시)와 만료 시각. 로그아웃·만료 때 그 연결만 끊으려고 넘긴다 */
export const SESSION_HEADER = "x-chat-session";
export const EXPIRES_HEADER = "x-chat-expires";
/** "1"이면 이 방의 방 관리자(만든 사람)나 전체 관리자 */
export const MANAGER_HEADER = "x-chat-manager";

/**
 * 연결마다 저장해 두는 정보 (connection.setState). 잠들었다 깨어나도 남는다.
 * name: 아이디, session: 세션 id(토큰 해시), exp: 세션 만료 시각(ms),
 * manager: 연결한 순간의 방 관리자 여부 (연결 중에 권한이 바뀌어도 다시 연결할 때까지 그대로)
 */
type ConnState = { name: string; session: string; exp: number; manager: boolean };

/**
 * kick()으로 끊을 연결 고르기. user와 sessions 중 하나에 맞으면 끊는다.
 * Worker의 kickEverywhere가 모든 방에 같은 값으로 보낸다.
 */
export type KickOptions = {
	/** 이 사람의 연결을 모두 */
	user?: string;
	/** 이 세션들의 연결을 */
	sessions?: string[];
	/** user와 함께 쓸 때, 이 세션은 남긴다 */
	exceptSession?: string;
	/** 끊을 때 쓸 코드 (shared.ts의 CLOSE) */
	code: number;
};

/** messages 테이블 한 줄 (MESSAGE_COLUMNS로 읽은 모양). ChatMessage와 같은 필드 */
type MessageRow = {
	id: string;
	user: string;
	role: "user" | "system";
	content: string;
	createdAt: number;
	pinnedAt: number | null;
	pinnedBy: string | null;
	image: string | null;
	imageW: number | null;
	imageH: number | null;
	editedAt: number | null;
};

/** SELECT에 쓰는 컬럼 목록. snake_case 컬럼을 ChatMessage의 camelCase 이름으로 바꿔 읽는다 */
const MESSAGE_COLUMNS = `id, user, role, content, created_at AS createdAt,
	pinned_at AS pinnedAt, pinned_by AS pinnedBy,
	image, image_w AS imageW, image_h AS imageH, edited_at AS editedAt`;


/**
 * 채팅방 Durable Object. 방 하나에 인스턴스 하나 (이름 = 방 id).
 * 메시지와 고정 메시지를 이 방의 SQLite에 저장한다.
 * 방 목록(제목·로고·만든 사람)은 Auth DO가 가지고 있다.
 */
export class Chat extends Server<Env> {
	/** 연결이 조용할 때 DO가 잠들 수 있게 (WebSocket Hibernation) */
	static options = { hibernate: true };

	/** 최근 메시지 HISTORY_LIMIT개 (오래된 것부터). 접속 직후 보내는 용도 */
	messages: ChatMessage[] = [];
	/** 방이 지워져 저장소가 비었음 (같은 인스턴스에 늦게 온 요청이 빈 테이블을 읽지 않게) */
	destroyed = false;

	/**
	 * DO가 깨어날 때 partyserver가 한 번 부른다.
	 * 테이블을 만들고 옛 버전이면 컬럼을 더한 뒤(여러 번 실행해도 괜찮음), 최근 메시지를 읽어 둔다.
	 * Worker는 getServerByName으로 RPC를 부르므로 이 함수가 끝난 뒤에 RPC가 실행된다.
	 */
	onStart() {
		const sql = this.ctx.storage.sql;
		sql.exec(
			`CREATE TABLE IF NOT EXISTS messages (
				id TEXT PRIMARY KEY,
				user TEXT,
				role TEXT,
				content TEXT,
				created_at INTEGER
			)`,
		);
		// 이전 버전 테이블에 고정용 컬럼 추가
		const columns = sql
			.exec<{ name: string }>(`PRAGMA table_info(messages)`)
			.toArray()
			.map((c) => c.name);
		if (!columns.includes("pinned_at")) {
			sql.exec(`ALTER TABLE messages ADD COLUMN pinned_at INTEGER`);
		}
		if (!columns.includes("pinned_by")) {
			sql.exec(`ALTER TABLE messages ADD COLUMN pinned_by TEXT`);
		}
		// 사진 첨부
		if (!columns.includes("image")) {
			sql.exec(`ALTER TABLE messages ADD COLUMN image TEXT`);
			sql.exec(`ALTER TABLE messages ADD COLUMN image_w INTEGER`);
			sql.exec(`ALTER TABLE messages ADD COLUMN image_h INTEGER`);
		}
		if (!columns.includes("edited_at")) {
			sql.exec(`ALTER TABLE messages ADD COLUMN edited_at INTEGER`);
		}

		// 예전 버전의 memos 테이블은 더 쓰지 않는다 (데이터는 남겨 둠)

		this.loadRecent();
	}

	/** 새로 들어온 사람에게 바로 보낼 최근 메시지를 DB에서 다시 읽는다 */
	loadRecent() {
		this.messages = this.ctx.storage.sql
			.exec<MessageRow>(
				`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY created_at DESC LIMIT ?`,
				HISTORY_LIMIT,
			)
			.toArray()
			.reverse();
	}

	// ---------- 연결 ----------

	/**
	 * WebSocket이 열렸을 때. Worker가 넣은 헤더로 누구인지 정하고 연결 상태에 저장한다.
	 * 본인에게 "all"(최근 메시지·고정 목록·내 권한)을 보내고, 방 전체에 입장 알림과 접속자 목록을 보낸다.
	 * 마지막으로 세션 만료 알람을 맞춘다.
	 */
	async onConnect(connection: Connection<ConnState>, ctx: ConnectionContext) {
		const name = ctx.request.headers.get(USER_HEADER);
		// Worker를 거치지 않은 연결은 있을 수 없지만, 혹시 모르니 막는다
		if (!name) {
			connection.close(1008, "unauthorized");
			return;
		}
		connection.setState({
			name,
			session: ctx.request.headers.get(SESSION_HEADER) ?? "",
			// 만료 헤더가 없으면 하루 뒤로 (Worker는 항상 넣는다)
			exp: Number(ctx.request.headers.get(EXPIRES_HEADER)) || Date.now() + 86_400_000,
			manager: ctx.request.headers.get(MANAGER_HEADER) === "1",
		});

		this.send(connection, {
			type: "all",
			messages: this.messages,
			pinned: this.pinnedList(),
			hasMore: this.hasOlderThan(this.messages[0]?.createdAt),
			me: { name, admin: this.isAdmin(name), manager: connection.state!.manager },
		});
		// 같은 사람이 탭을 여러 개 열었으면 처음 한 번만 알린다
		if (this.connectionCount(name, connection.id) === 0) {
			this.announce(`${name}님이 입장했습니다.`);
		}
		this.syncPresence();
		await this.scheduleExpiry();
	}

	// ---------- 로그인 만료 ----------

	/** 가장 먼저 만료되는 연결 시각에 알람을 맞춘다 */
	async scheduleExpiry() {
		const now = Date.now();
		const next = Math.min(
			...this.openConnections()
				.map((c) => c.state?.exp ?? Infinity)
				.filter((exp) => exp > now),
		);
		// 연결이 없거나 모두 이미 만료됐으면 맞출 알람이 없다 (Math.min() = Infinity)
		if (!Number.isFinite(next)) return;
		const current = await this.ctx.storage.getAlarm();
		// 이미 더 이른 알람이 있으면 그대로 둔다. 지난 시각의 알람은 새로 맞춘다
		if (current === null || current > next || current < now) await this.ctx.storage.setAlarm(next);
	}

	/** 로그인 시간이 지난 연결을 끊는다 (화면은 로그인 화면으로 돌아간다) */
	expireConnections() {
		const now = Date.now();
		let count = 0;
		for (const c of this.openConnections()) {
			if (c.state && c.state.exp <= now) {
				c.close(CLOSE.expired, "session expired");
				count++;
			}
		}
		if (count) this.syncPresence();
		return count;
	}

	/** DO 알람 (partyserver가 alarm()을 onAlarm으로 넘긴다): 만료된 연결을 끊고 다음 알람을 맞춘다 */
	async onAlarm() {
		this.expireConnections();
		await this.scheduleExpiry();
	}

	/** 연결이 닫혔을 때: 퇴장 알림과 접속자 목록 갱신 */
	onClose(connection: Connection<ConnState>) {
		const name = connection.state?.name;
		// 마지막 탭까지 닫혔을 때만 퇴장 알림
		if (name && this.connectionCount(name, connection.id) === 0) {
			this.announce(`${name}님이 나갔습니다.`);
		}
		this.syncPresence(connection.id);
	}

	/** excludeId 연결을 빼고, 이 사람이 열어 둔 연결 수 */
	connectionCount(name: string, excludeId: string) {
		return this.openConnections().filter((c) => c.id !== excludeId && c.state?.name === name)
			.length;
	}

	/** 서버가 막 끊은 연결은 빼고 */
	openConnections() {
		return [...this.getConnections<ConnState>()].filter(
			(c) => c.readyState === WebSocket.OPEN,
		);
	}

	/** 전체 관리자인지 (ADMIN_USERS) */
	isAdmin(name: string) {
		return isAdmin(this.env, name);
	}

	// ---------- Worker에서 부르는 기능 (RPC) ----------

	/** 계정 삭제, 비밀번호 변경, 로그아웃 때 해당 연결을 끊는다. 끊은 연결 수를 돌려준다 */
	kick({ user, sessions, exceptSession, code }: KickOptions) {
		let count = 0;
		for (const c of this.getConnections<ConnState>()) {
			const s = c.state;
			if (!s) continue;
			const byUser = user && s.name.toLowerCase() === user.toLowerCase() && s.session !== exceptSession;
			const bySession = sessions?.includes(s.session);
			if (byUser || bySession) {
				c.close(code, "session ended");
				count++;
			}
		}
		if (count) this.syncPresence();
		return count;
	}

	/** 방 제목·로고가 바뀌었을 때 들어와 있는 사람들에게 알린다 */
	roomChanged(room: Room) {
		this.broadcastJson({ type: "room", room });
	}

	/**
	 * 방 삭제: 모두 내보내고 저장한 것을 전부 지운다. 지워야 할 사진 키를 돌려준다.
	 * Worker가 Auth DO에서 방을 먼저 지운 뒤 부르고, 돌려받은 키로 사진을 지운다.
	 * deleteAll()은 SQLite 테이블까지 지우므로, 이후에는 destroyed로 빈 값을 돌려준다.
	 */
	async destroy(): Promise<string[]> {
		const images = this.ctx.storage.sql
			.exec<{ image: string }>(`SELECT image FROM messages WHERE image IS NOT NULL`)
			.toArray()
			.map((r) => r.image);
		for (const c of this.getConnections()) c.close(CLOSE.roomDeleted, "room deleted");
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
		this.messages = [];
		this.destroyed = true;
		return images;
	}

	/** 방 관리 화면의 숫자 */
	stats(): RoomStats {
		if (this.destroyed) return { messages: 0, images: 0, pinned: 0, online: [] };
		const one = (q: string) => this.ctx.storage.sql.exec<{ n: number }>(q).one().n;
		return {
			messages: one(`SELECT COUNT(*) AS n FROM messages`),
			images: one(`SELECT COUNT(*) AS n FROM messages WHERE image IS NOT NULL`),
			pinned: one(`SELECT COUNT(*) AS n FROM messages WHERE pinned_at IS NOT NULL`),
			online: this.onlineUsers(),
		};
	}

	/**
	 * since 이후 날짜별 메시지 수. offsetMs만큼 밀어서 보는 사람 시간대의 하루로 나눈다.
	 * @returns { 날짜 번호(1970-01-01부터 센 날, 보는 사람 시간대): 개수 }. 대시보드용 (Worker가 방마다 더한다)
	 */
	dailyCounts(since: number, offsetMs: number): Record<number, number> {
		if (this.destroyed) return {};
		const rows = this.ctx.storage.sql
			.exec<{ day: number; n: number }>(
				`SELECT CAST((created_at + ?) / 86400000 AS INTEGER) AS day, COUNT(*) AS n
				 FROM messages WHERE created_at >= ? GROUP BY day`,
				offsetMs,
				since,
			)
			.toArray();
		return Object.fromEntries(rows.map((r) => [r.day, r.n]));
	}

	/** 지금 접속해 있는 사람 */
	onlineUsers() {
		return [
			...new Set(this.openConnections().map((c) => c.state?.name).filter(Boolean)),
		] as string[];
	}

	/** 연결 오류: 그 연결을 뺀 접속자 목록을 다시 보낸다 */
	onError(connection: Connection<ConnState>) {
		this.syncPresence(connection.id);
	}

	/**
	 * 클라이언트가 보낸 메시지(ClientMessage)를 종류별로 나눈다.
	 * 처리 전에 세션 만료를 한 번 더 확인한다 (알람이 늦어도 만료된 세션으로는 말할 수 없게).
	 * 형식이 잘못된 JSON은 조용히 버린다.
	 */
	onMessage(connection: Connection<ConnState>, raw: WSMessage) {
		const user = connection.state?.name;
		if (!user) return;
		if (connection.state!.exp <= Date.now()) {
			connection.close(CLOSE.expired, "session expired");
			this.syncPresence();
			return;
		}

		let msg: ClientMessage;
		try {
			msg = JSON.parse(raw as string);
		} catch {
			return;
		}

		switch (msg.type) {
			case "add":
				return this.addMessage(connection, user, msg);
			case "delete":
				return this.deleteMessage(connection, user, msg.id);
			case "edit":
				return this.editMessage(connection, user, msg.id, msg.content);
			case "search":
				return this.search(connection, msg.query);
			case "pin":
				return this.pinMessage(user, msg.id, msg.pinned);
			case "history":
				return this.sendHistory(connection, msg.before, msg.untilId);
		}
	}

	// ---------- 메시지 ----------

	/**
	 * 새 메시지 저장 후 방 전체에 "add"를 보낸다.
	 * 내용은 앞뒤 공백을 빼고 MAX_MESSAGE_LENGTH로 자른다. 내용도 사진도 없으면 무시한다.
	 * 보안: 사진은 키 모양(IMAGE_KEY_RE)과 사진 저장소 메타데이터의 uploader가 보낸 사람과 같은지 확인한다
	 * (남이 올린 사진 키를 가져다 붙이지 못하게). 실패하면 보낸 사람에게만 error(failed: "send").
	 */
	async addMessage(
		connection: Connection,
		user: string,
		msg: Extract<ClientMessage, { type: "add" }>,
	) {
		const content = typeof msg.content === "string" ? msg.content.trim().slice(0, MAX_MESSAGE_LENGTH) : "";

		// 사진: 이 사람이 방금 올린 사진인지 확인
		let image: string | null = null;
		let imageW: number | null = null;
		let imageH: number | null = null;
		if (msg.image) {
			const key = String(msg.image);
			const uploader = IMAGE_KEY_RE.test(key) ? await imageUploader(this.env, key) : null;
			if (uploader !== user) {
				return this.send(connection, {
					type: "error",
					error: "사진을 찾을 수 없습니다. 다시 올려 주세요.",
					failed: "send",
				});
			}
			image = key;
			// 크기는 화면 자리 잡기용이라 이상한 값이면 저장하지 않을 뿐 메시지는 보낸다
			const [w, h] = Array.isArray(msg.imageSize) ? msg.imageSize.map(Number) : [];
			if (w > 0 && h > 0 && w <= 10000 && h <= 10000) {
				imageW = Math.round(w);
				imageH = Math.round(h);
			}
		}
		if (!content && !image) return;

		const message: ChatMessage = {
			id: String(msg.id).slice(0, 32),
			content,
			user,
			role: "user",
			createdAt: Date.now(),
			pinnedAt: null,
			pinnedBy: null,
			image,
			imageW,
			imageH,
			editedAt: null,
		};

		// 같은 id로 두 번 오면(재전송) 무시
		if (this.findMessage(message.id)) return;
		this.messages.push(message);
		if (this.messages.length > HISTORY_LIMIT) this.messages.shift();
		this.ctx.storage.sql.exec(
			`INSERT OR IGNORE INTO messages (id, user, role, content, created_at, image, image_w, image_h)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			message.id,
			message.user,
			message.role,
			message.content,
			message.createdAt,
			image,
			imageW,
			imageH,
		);
		this.broadcastJson({ type: "add", message });
	}

	/** createdAt보다 오래된 메시지가 DB에 남아 있는지 ("더 불러오기"를 보여 줄지) */
	hasOlderThan(createdAt: number | undefined) {
		if (createdAt === undefined) return false;
		return (
			this.ctx.storage.sql
				.exec(`SELECT 1 FROM messages WHERE created_at < ? LIMIT 1`, createdAt)
				.toArray().length > 0
		);
	}

	/** 위로 스크롤했을 때 이전 메시지. untilId가 있으면 그 메시지까지(고정 목록에서 오래된 메시지로 이동) */
	sendHistory(connection: Connection, rawBefore: unknown, untilId?: string) {
		const before = Number(rawBefore);
		if (!Number.isFinite(before)) return;
		const sql = this.ctx.storage.sql;
		let rows: MessageRow[];

		if (untilId) {
			const target = this.findMessage(untilId);
			if (!target) {
				return this.send(connection, {
					type: "history",
					messages: [],
					hasMore: this.hasOlderThan(before),
					untilId,
					notFound: true,
				});
			}
			// 목표 메시지 앞쪽 몇 개도 함께 (앞뒤 맥락을 보이게)
			// OFFSET 10: 목표 포함 11번째로 오래된 메시지의 시각. 그보다 적으면 0(처음부터)
			const from = sql
				.exec<{ createdAt: number }>(
					`SELECT created_at AS createdAt FROM messages
					 WHERE created_at <= ? ORDER BY created_at DESC LIMIT 1 OFFSET 10`,
					target.createdAt,
				)
				.toArray()[0]?.createdAt ?? 0;
			// 한 번에 너무 많이 보내지 않게 2000개로 자른다
			rows = sql
				.exec<MessageRow>(
					`SELECT ${MESSAGE_COLUMNS} FROM messages
					 WHERE created_at >= ? AND created_at < ? ORDER BY created_at LIMIT 2000`,
					from,
					before,
				)
				.toArray();
		} else {
			rows = sql
				.exec<MessageRow>(
					`SELECT ${MESSAGE_COLUMNS} FROM messages
					 WHERE created_at < ? ORDER BY created_at DESC LIMIT ?`,
					before,
					HISTORY_PAGE,
				)
				.toArray()
				.reverse();
		}
		this.send(connection, {
			type: "history",
			messages: rows,
			hasMore: this.hasOlderThan(rows[0]?.createdAt ?? before),
			untilId,
		});
	}

	/** id로 메시지 한 개 (없으면 undefined) */
	findMessage(id: string) {
		return this.ctx.storage.sql
			.exec<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`, String(id))
			.toArray()[0];
	}

	/**
	 * 메시지 삭제. 권한: 본인 메시지, 또는 방 관리자·전체 관리자(ConnState.manager).
	 * DB에서 지우고 첨부 사진도 저장소에서 지운 뒤, 방 전체에 "delete"(고정돼 있었으면 "pinned"도)를 보낸다.
	 */
	deleteMessage(connection: Connection<ConnState>, user: string, id: string) {
		const row = this.findMessage(id);
		if (!row) return;
		// 남의 메시지는 방 관리자와 전체 관리자만
		if (row.user !== user && !connection.state?.manager) {
			return this.send(connection, {
				type: "error",
				error: "본인이 보낸 메시지만 삭제할 수 있습니다.",
			});
		}
		this.ctx.storage.sql.exec(`DELETE FROM messages WHERE id = ?`, row.id);
		// 최근 목록에서 빠진 만큼 그 앞의 메시지로 채운다
		// (최근 메시지를 전부 지우면 새로 들어온 사람에게 이전 대화가 안 보이던 문제)
		this.loadRecent();
		// 사진 삭제는 응답을 기다리지 않고 뒤에서 (waitUntil로 끝날 때까지 DO가 살아 있게)
		if (row.image) this.ctx.waitUntil(deleteImages(this.env, [row.image]));
		this.broadcastJson({ type: "delete", id: row.id });
		if (row.pinnedAt) this.broadcastJson({ type: "pinned", pinned: this.pinnedList() });
	}

	/**
	 * 메시지 고치기. 권한: 본인 메시지만, 보낸 뒤 EDIT_WINDOW_MS(24시간) 안에서만.
	 * 사진이 있는 메시지는 글을 비워도 된다. 바뀐 게 없으면 아무것도 하지 않는다.
	 * 방 전체에 "update"(고정돼 있었으면 "pinned"도)를 보낸다.
	 */
	editMessage(connection: Connection, user: string, id: string, rawContent: unknown) {
		const row = this.findMessage(id);
		if (!row || row.role !== "user") return;
		// 관리자도 남의 메시지는 고칠 수 없다 (지우기만 가능)
		if (row.user !== user) {
			return this.send(connection, { type: "error", error: "본인이 보낸 메시지만 고칠 수 있습니다." });
		}
		if (Date.now() - row.createdAt > EDIT_WINDOW_MS) {
			return this.send(connection, {
				type: "error",
				error: "보낸 지 24시간이 지난 메시지는 고칠 수 없습니다.",
			});
		}
		const content =
			typeof rawContent === "string" ? rawContent.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
		if (!content && !row.image) {
			return this.send(connection, { type: "error", error: "내용을 입력하세요." });
		}
		if (content === row.content) return;

		const editedAt = Date.now();
		this.ctx.storage.sql.exec(
			`UPDATE messages SET content = ?, edited_at = ? WHERE id = ?`,
			content,
			editedAt,
			row.id,
		);
		const updated: ChatMessage = { ...row, content, editedAt };
		this.messages = this.messages.map((m) => (m.id === row.id ? updated : m));
		this.broadcastJson({ type: "update", message: updated });
		if (row.pinnedAt) this.broadcastJson({ type: "pinned", pinned: this.pinnedList() });
	}

	/** 대화 검색: 내용이나 보낸 사람 (최근 것부터) */
	search(connection: Connection, rawQuery: unknown) {
		const query = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 50) : "";
		if (!query) return this.send(connection, { type: "search", query, results: [], more: false });
		// LIKE의 %, _ 를 글자 그대로 찾게
		const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		// 하나 더 읽어서 결과가 더 있는지(more) 안다
		const rows = this.ctx.storage.sql
			.exec<MessageRow>(
				`SELECT ${MESSAGE_COLUMNS} FROM messages
				 WHERE role = 'user' AND (content LIKE ? ESCAPE '\\' OR user LIKE ? ESCAPE '\\')
				 ORDER BY created_at DESC LIMIT ?`,
				pattern,
				pattern,
				SEARCH_LIMIT + 1,
			)
			.toArray();
		this.send(connection, {
			type: "search",
			query,
			results: rows.slice(0, SEARCH_LIMIT),
			more: rows.length > SEARCH_LIMIT,
		});
	}

	/**
	 * 메시지 고정/해제. 방 전체에 "update"와 새 "pinned" 목록을 보낸다.
	 * 권한 확인이 없다: 방에 들어온 누구나 아무 메시지나 고정·해제할 수 있다.
	 */
	pinMessage(user: string, id: string, pinned: boolean) {
		const row = this.findMessage(id);
		if (!row || row.role !== "user") return;

		const pinnedAt = pinned ? Date.now() : null;
		const pinnedBy = pinned ? user : null;
		this.ctx.storage.sql.exec(
			`UPDATE messages SET pinned_at = ?, pinned_by = ? WHERE id = ?`,
			pinnedAt,
			pinnedBy,
			row.id,
		);
		const updated: ChatMessage = { ...row, pinnedAt, pinnedBy };
		this.messages = this.messages.map((m) => (m.id === row.id ? updated : m));

		this.broadcastJson({ type: "update", message: updated });
		this.broadcastJson({ type: "pinned", pinned: this.pinnedList() });
	}

	/** 고정된 메시지 전체 (최근에 고정한 것부터) */
	pinnedList(): ChatMessage[] {
		return this.ctx.storage.sql
			.exec<MessageRow>(
				`SELECT ${MESSAGE_COLUMNS} FROM messages
				 WHERE pinned_at IS NOT NULL ORDER BY pinned_at DESC`,
			)
			.toArray();
	}

	// ---------- 공통 ----------

	/** 한 연결에만 JSON으로 보낸다 */
	send(connection: Connection, message: Message) {
		connection.send(JSON.stringify(message));
	}

	/** 방 전체에 JSON으로 보낸다. exclude에 든 연결 id는 뺀다 */
	broadcastJson(message: Message, exclude?: string[]) {
		this.broadcast(JSON.stringify(message), exclude);
	}

	/** 입장/퇴장 같은 시스템 메시지 (저장하지 않음) */
	announce(content: string) {
		this.broadcastJson({
			type: "add",
			message: {
				id: crypto.randomUUID(),
				content,
				user: "",
				role: "system",
				createdAt: Date.now(),
			},
		});
	}

	/**
	 * 지금 접속자 목록("presence")을 방 전체에 보낸다.
	 * excludeId: 막 닫히는 연결. 목록에서 빼고, 그 연결에는 보내지도 않는다.
	 */
	syncPresence(excludeId?: string) {
		// 탭을 여러 개 연 사람도 한 번만
		const users = [
			...new Set(
				this.openConnections()
					.filter((c) => c.id !== excludeId && c.state?.name)
					.map((c) => c.state!.name),
			),
		];
		this.broadcastJson(
			{ type: "presence", users },
			excludeId ? [excludeId] : undefined,
		);
	}
}
