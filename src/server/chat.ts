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
	MAX_LOCATION_LENGTH,
	MAX_MESSAGE_LENGTH,
	MAX_PROBLEM_LENGTH,
	SEARCH_LIMIT,
	USERNAME_PATTERN,
	MAX_SOLUTION_LENGTH,
	type Memo,
	type Message,
} from "../shared";
import { isAdmin } from "./admin";

const HISTORY_LIMIT = 100;
/** Worker가 확인한 로그인 아이디를 채팅방 DO에 넘기는 헤더 */
export const USER_HEADER = "x-chat-user";
/** 로그인 세션 id(토큰 해시)와 만료 시각. 로그아웃·만료 때 그 연결만 끊으려고 넘긴다 */
export const SESSION_HEADER = "x-chat-session";
export const EXPIRES_HEADER = "x-chat-expires";

type ConnState = { name: string; session: string; exp: number };

export type KickOptions = {
	/** 이 사람의 연결을 모두 */
	user?: string;
	/** 이 세션들의 연결을 */
	sessions?: string[];
	/** user와 함께 쓸 때, 이 세션은 남긴다 */
	exceptSession?: string;
	code: number;
};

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

const MESSAGE_COLUMNS = `id, user, role, content, created_at AS createdAt,
	pinned_at AS pinnedAt, pinned_by AS pinnedBy,
	image, image_w AS imageW, image_h AS imageH, edited_at AS editedAt`;

const MEMO_COLUMNS = `id, problem, solution, status, assignee, location, author,
	created_at AS createdAt, updated_at AS updatedAt, updated_by AS updatedBy`;

/**
 * 채팅방 Durable Object. 이 앱은 "main" 방 하나만 쓴다.
 * 메시지, 고정 메시지, 메모를 모두 이 방의 SQLite에 저장한다.
 */
export class Chat extends Server<Env> {
	static options = { hibernate: true };

	messages: ChatMessage[] = [];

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

		sql.exec(
			`CREATE TABLE IF NOT EXISTS memos (
				id TEXT PRIMARY KEY,
				problem TEXT NOT NULL,
				solution TEXT NOT NULL DEFAULT '',
				status TEXT NOT NULL DEFAULT 'open',
				author TEXT NOT NULL,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL,
				updated_by TEXT NOT NULL
			)`,
		);
		const memoColumns = sql
			.exec<{ name: string }>(`PRAGMA table_info(memos)`)
			.toArray()
			.map((c) => c.name);
		if (!memoColumns.includes("assignee")) {
			sql.exec(`ALTER TABLE memos ADD COLUMN assignee TEXT`);
		}
		if (!memoColumns.includes("location")) {
			sql.exec(`ALTER TABLE memos ADD COLUMN location TEXT NOT NULL DEFAULT ''`);
		}

		this.messages = sql
			.exec<MessageRow>(
				`SELECT ${MESSAGE_COLUMNS} FROM messages ORDER BY created_at DESC LIMIT ?`,
				HISTORY_LIMIT,
			)
			.toArray()
			.reverse();
	}

	// ---------- 연결 ----------

	async onConnect(connection: Connection<ConnState>, ctx: ConnectionContext) {
		const name = ctx.request.headers.get(USER_HEADER);
		if (!name) {
			connection.close(1008, "unauthorized");
			return;
		}
		connection.setState({
			name,
			session: ctx.request.headers.get(SESSION_HEADER) ?? "",
			exp: Number(ctx.request.headers.get(EXPIRES_HEADER)) || Date.now() + 86_400_000,
		});

		this.send(connection, {
			type: "all",
			messages: this.messages,
			pinned: this.pinnedList(),
			memos: this.memoList(),
			hasMore: this.hasOlderThan(this.messages[0]?.createdAt),
			me: { name, admin: this.isAdmin(name) },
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
		if (!Number.isFinite(next)) return;
		const current = await this.ctx.storage.getAlarm();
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

	async onAlarm() {
		this.expireConnections();
		await this.scheduleExpiry();
	}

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

	/** 지금 접속해 있는 사람 */
	onlineUsers() {
		return [
			...new Set(this.openConnections().map((c) => c.state?.name).filter(Boolean)),
		] as string[];
	}

	onError(connection: Connection<ConnState>) {
		this.syncPresence(connection.id);
	}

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
			case "memo-save":
				return this.saveMemo(connection, user, msg);
			case "memo-delete":
				return this.deleteMemo(connection, user, msg.id);
		}
	}

	// ---------- 메시지 ----------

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
			const head = IMAGE_KEY_RE.test(key) ? await this.env.IMAGES.head(key) : null;
			if (!head || head.customMetadata?.uploader !== user) {
				return this.send(connection, { type: "error", error: "사진을 찾을 수 없습니다. 다시 올려 주세요." });
			}
			image = key;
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
			const from = sql
				.exec<{ createdAt: number }>(
					`SELECT created_at AS createdAt FROM messages
					 WHERE created_at <= ? ORDER BY created_at DESC LIMIT 1 OFFSET 10`,
					target.createdAt,
				)
				.toArray()[0]?.createdAt ?? 0;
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

	findMessage(id: string) {
		return this.ctx.storage.sql
			.exec<MessageRow>(`SELECT ${MESSAGE_COLUMNS} FROM messages WHERE id = ?`, String(id))
			.toArray()[0];
	}

	deleteMessage(connection: Connection, user: string, id: string) {
		const row = this.findMessage(id);
		if (!row) return;
		if (row.user !== user && !this.isAdmin(user)) {
			return this.send(connection, {
				type: "error",
				error: "본인이 보낸 메시지만 삭제할 수 있습니다.",
			});
		}
		this.ctx.storage.sql.exec(`DELETE FROM messages WHERE id = ?`, row.id);
		this.messages = this.messages.filter((m) => m.id !== row.id);
		if (row.image) this.ctx.waitUntil(this.env.IMAGES.delete(row.image));
		this.broadcastJson({ type: "delete", id: row.id });
		if (row.pinnedAt) this.broadcastJson({ type: "pinned", pinned: this.pinnedList() });
	}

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

	pinnedList(): ChatMessage[] {
		return this.ctx.storage.sql
			.exec<MessageRow>(
				`SELECT ${MESSAGE_COLUMNS} FROM messages
				 WHERE pinned_at IS NOT NULL ORDER BY pinned_at DESC`,
			)
			.toArray();
	}

	// ---------- 메모 ----------

	saveMemo(
		connection: Connection,
		user: string,
		msg: Extract<ClientMessage, { type: "memo-save" }>,
	) {
		const problem = String(msg.problem ?? "").trim().slice(0, MAX_PROBLEM_LENGTH);
		const solution = String(msg.solution ?? "").trim().slice(0, MAX_SOLUTION_LENGTH);
		const status = msg.status === "resolved" ? "resolved" : "open";
		const assignee =
			typeof msg.assignee === "string" && USERNAME_PATTERN.test(msg.assignee) ? msg.assignee : null;
		const location = String(msg.location ?? "").trim().slice(0, MAX_LOCATION_LENGTH);
		if (!problem) {
			return this.send(connection, { type: "error", error: "문제 내용을 입력하세요." });
		}

		const now = Date.now();
		const sql = this.ctx.storage.sql;
		const exists =
			msg.id && sql.exec(`SELECT 1 FROM memos WHERE id = ?`, String(msg.id)).toArray().length;

		if (exists) {
			sql.exec(
				`UPDATE memos SET problem = ?, solution = ?, status = ?, assignee = ?, location = ?,
				 updated_at = ?, updated_by = ? WHERE id = ?`,
				problem,
				solution,
				status,
				assignee,
				location,
				now,
				user,
				String(msg.id),
			);
		} else {
			sql.exec(
				`INSERT INTO memos (id, problem, solution, status, assignee, location,
				 author, created_at, updated_at, updated_by)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				crypto.randomUUID(),
				problem,
				solution,
				status,
				assignee,
				location,
				user,
				now,
				now,
				user,
			);
		}
		this.broadcastJson({ type: "memos", memos: this.memoList() });
	}

	deleteMemo(connection: Connection, user: string, id: string) {
		const row = this.ctx.storage.sql
			.exec<{ author: string }>(`SELECT author FROM memos WHERE id = ?`, String(id))
			.toArray()[0];
		if (!row) return;
		if (row.author !== user && !this.isAdmin(user)) {
			return this.send(connection, {
				type: "error",
				error: "메모를 쓴 사람만 삭제할 수 있습니다.",
			});
		}
		this.ctx.storage.sql.exec(`DELETE FROM memos WHERE id = ?`, String(id));
		this.broadcastJson({ type: "memos", memos: this.memoList() });
	}

	memoList(): Memo[] {
		// 미해결을 위로, 그 안에서는 최근 수정 순
		return this.ctx.storage.sql
			.exec<Memo>(
				`SELECT ${MEMO_COLUMNS} FROM memos
				 ORDER BY status = 'resolved', updated_at DESC`,
			)
			.toArray();
	}

	// ---------- 공통 ----------

	send(connection: Connection, message: Message) {
		connection.send(JSON.stringify(message));
	}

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
