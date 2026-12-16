import { DurableObject } from "cloudflare:workers";

import {
	type AdminUser,
	DEFAULT_ROOM,
	MAX_ROOMS,
	PASSWORD_MIN,
	type Room,
	USERNAME_PATTERN,
} from "../shared";

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 7 * DAY_MS; // 7일
const PBKDF2_ITERATIONS = 100_000; // Workers 최대치

// 로그인 시도 제한: 15분 안에 정해진 횟수만큼 틀리면 15분 동안 잠근다
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
export const LIMITS = {
	/** 아이디 하나당 비밀번호 실패 */
	user: 5,
	/** 접속 주소(IP) 하나당 로그인 실패 (여러 아이디를 돌려 가며 시도하는 경우).
	 * 회사 건물은 여러 명이 같은 공인 IP를 쓰므로 넉넉하게 */
	ip: 30,
	/** 접속 주소 하나당 가입 코드 실패 */
	signup: 10,
} as const;

export type AuthResult =
	| { ok: true; token: string; username: string }
	| { ok: false; error: string; /** 잠겼을 때 다시 시도할 수 있기까지 남은 초 */ retryAfter?: number };

/** 없는 아이디로 로그인할 때 해시 계산에 쓰는 소금 (시간을 똑같이 맞추려고) */
const DUMMY_SALT = new Uint8Array(16);

export function lockedMessage(retryAfterSec: number) {
	const min = Math.max(1, Math.ceil(retryAfterSec / 60));
	return `시도가 너무 많아 잠시 막혔습니다. ${min}분 후 다시 시도하세요.`;
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer | Uint8Array) {
	return [...new Uint8Array(buf)]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

function fromHex(hex: string) {
	return new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
}

async function hashPassword(password: string, salt: Uint8Array) {
	const key = await crypto.subtle.importKey(
		"raw",
		enc.encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	return crypto.subtle.deriveBits(
		{ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS },
		key,
		256,
	);
}

export async function sha256(text: string) {
	return toHex(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

/** 헷갈리는 글자(0/O, 1/l/I)를 뺀 임시 비밀번호 */
function tempPassword(length = 10) {
	const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
	const out: string[] = [];
	while (out.length < length) {
		for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
			// 나머지 연산으로 생기는 치우침을 없애려고 남는 값은 버린다
			if (b < 256 - (256 % chars.length) && out.length < length) out.push(chars[b % chars.length]);
		}
	}
	return out.join("");
}

export type Session = { username: string; sessionId: string; expiresAt: number };
export type SimpleResult = { ok: true } | { ok: false; error: string; retryAfter?: number };

/**
 * 계정과 로그인 세션을 저장하는 Durable Object (인스턴스 하나: "main").
 * Worker에서 RPC로 호출한다.
 */
export class Auth extends DurableObject<Env> {
	sql: SqlStorage;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.sql = ctx.storage.sql;
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS users (
				username TEXT PRIMARY KEY,
				salt TEXT NOT NULL,
				hash TEXT NOT NULL,
				created_at INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS sessions (
				token_hash TEXT PRIMARY KEY,
				username TEXT NOT NULL,
				expires_at INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS attempts (
				key TEXT PRIMARY KEY,
				fails INTEGER NOT NULL,
				first_at INTEGER NOT NULL,
				locked_until INTEGER NOT NULL DEFAULT 0
			);
		`);
		// 이전 버전 테이블에 마지막 로그인 시각 추가
		const columns = this.sql
			.exec<{ name: string }>(`PRAGMA table_info(users)`)
			.toArray()
			.map((c) => c.name);
		if (!columns.includes("last_login_at")) {
			this.sql.exec(`ALTER TABLE users ADD COLUMN last_login_at INTEGER`);
		}

		// 방 목록. 처음 만들 때만 원래 있던 방(main)을 넣는다
		const hadRooms = this.sql
			.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rooms'`)
			.toArray().length;
		this.sql.exec(`
			CREATE TABLE IF NOT EXISTS rooms (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				logo TEXT,
				owner TEXT,
				created_at INTEGER NOT NULL
			);
		`);
		if (!hadRooms) {
			this.sql.exec(
				`INSERT INTO rooms (id, title, logo, owner, created_at) VALUES (?, ?, ?, NULL, ?)`,
				DEFAULT_ROOM,
				"건설부문 평택AX강의",
				"logo.webp",
				Date.now(),
			);
		}
	}

	// ---------- 방 ----------

	listRooms(): Room[] {
		return this.sql
			.exec<Room>(
				`SELECT id, title, logo, owner, created_at AS createdAt FROM rooms ORDER BY created_at`,
			)
			.toArray();
	}

	getRoom(id: string): Room | null {
		return (
			this.sql
				.exec<Room>(
					`SELECT id, title, logo, owner, created_at AS createdAt FROM rooms WHERE id = ?`,
					String(id),
				)
				.toArray()[0] ?? null
		);
	}

	createRoom(owner: string, title: string, logo: string | null): Room | { error: string } {
		const count = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM rooms`).one().n;
		if (count >= MAX_ROOMS) return { error: `방은 ${MAX_ROOMS}개까지 만들 수 있습니다.` };
		let id = "";
		do id = roomId();
		while (this.getRoom(id));
		const room: Room = { id, title, logo, owner, createdAt: Date.now() };
		this.sql.exec(
			`INSERT INTO rooms (id, title, logo, owner, created_at) VALUES (?, ?, ?, ?, ?)`,
			room.id,
			room.title,
			room.logo,
			room.owner,
			room.createdAt,
		);
		return room;
	}

	updateRoom(id: string, title: string, logo: string | null): Room | null {
		this.sql.exec(`UPDATE rooms SET title = ?, logo = ? WHERE id = ?`, title, logo, String(id));
		return this.getRoom(id);
	}

	deleteRoom(id: string): Room | null {
		const room = this.getRoom(id);
		if (room) this.sql.exec(`DELETE FROM rooms WHERE id = ?`, room.id);
		return room;
	}

	private findUser(username: string) {
		return this.sql
			.exec<{ username: string; salt: string; hash: string }>(
				`SELECT username, salt, hash FROM users WHERE username = ? COLLATE NOCASE`,
				String(username ?? "").trim(),
			)
			.toArray()[0];
	}

	private async setPassword(username: string, password: string) {
		const salt = crypto.getRandomValues(new Uint8Array(16));
		const hash = await hashPassword(password, salt);
		this.sql.exec(
			`UPDATE users SET salt = ?, hash = ? WHERE username = ?`,
			toHex(salt),
			toHex(hash),
			username,
		);
	}

	// ---------- 시도 제한 ----------

	/** 잠긴 키가 있으면 남은 초, 없으면 0 */
	throttleWait(keys: string[]): number {
		const now = Date.now();
		let wait = 0;
		for (const key of keys) {
			const row = this.sql
				.exec<{ locked_until: number }>(`SELECT locked_until FROM attempts WHERE key = ?`, key)
				.toArray()[0];
			if (row && row.locked_until > now) wait = Math.max(wait, row.locked_until - now);
		}
		return Math.ceil(wait / 1000);
	}

	/** 실패를 하나 기록하고, 잠기기까지 남은 횟수를 돌려준다 (방금 잠겼으면 0) */
	throttleFail(key: string, max: number): number {
		const now = Date.now();
		const row = this.sql
			.exec<{ fails: number; first_at: number }>(
				`SELECT fails, first_at FROM attempts WHERE key = ?`,
				key,
			)
			.toArray()[0];
		const fresh = !row || now - row.first_at > ATTEMPT_WINDOW_MS;
		const fails = fresh ? 1 : row.fails + 1;
		const firstAt = fresh ? now : row.first_at;
		if (fails >= max) {
			this.sql.exec(
				`INSERT OR REPLACE INTO attempts (key, fails, first_at, locked_until) VALUES (?, 0, ?, ?)`,
				key,
				now,
				now + LOCK_MS,
			);
			return 0;
		}
		this.sql.exec(
			`INSERT OR REPLACE INTO attempts (key, fails, first_at, locked_until) VALUES (?, ?, ?, 0)`,
			key,
			fails,
			firstAt,
		);
		return max - fails;
	}

	throttleClear(key: string) {
		this.sql.exec(`DELETE FROM attempts WHERE key = ?`, key);
	}

	async signup(rawUsername: string, password: string): Promise<AuthResult> {
		const username = String(rawUsername ?? "").trim();
		if (!USERNAME_PATTERN.test(username)) {
			return {
				ok: false,
				error: "아이디는 영문/숫자/밑줄 3~20자로 입력하세요.",
			};
		}
		if (typeof password !== "string" || password.length < PASSWORD_MIN) {
			return {
				ok: false,
				error: `비밀번호는 ${PASSWORD_MIN}자 이상 입력하세요.`,
			};
		}
		const taken = () =>
			this.sql.exec(`SELECT 1 FROM users WHERE username = ? COLLATE NOCASE`, username).toArray().length > 0;
		if (taken()) return { ok: false, error: "이미 사용 중인 아이디입니다." };

		const salt = crypto.getRandomValues(new Uint8Array(16));
		const hash = await hashPassword(password, salt);
		// 해시를 계산하는 동안 같은 아이디(대소문자만 다른 것 포함)로 먼저 가입했을 수 있다
		if (taken()) return { ok: false, error: "이미 사용 중인 아이디입니다." };
		this.sql.exec(
			`INSERT INTO users (username, salt, hash, created_at) VALUES (?, ?, ?, ?)`,
			username,
			toHex(salt),
			toHex(hash),
			Date.now(),
		);
		return this.createSession(username);
	}

	async login(rawUsername: string, password: string, ip = "unknown"): Promise<AuthResult> {
		const name = String(rawUsername ?? "").trim();
		// 없는 아이디도 똑같이 센다 (아이디가 있는지 알아낼 수 없게)
		const userKey = `user:${name.toLowerCase()}`;
		const ipKey = `ip:${ip}`;

		// 아이디가 잠겼으면 비밀번호를 보지 않는다
		const userWait = this.throttleWait([userKey]);
		if (userWait) return { ok: false, error: lockedMessage(userWait), retryAfter: userWait };
		// IP 잠금은 비밀번호가 틀릴 때만 적용한다.
		// 회사는 여러 명이 같은 IP를 쓰므로, 누가 많이 틀려도 비밀번호가 맞는 사람은 들어갈 수 있어야 한다
		const ipWait = this.throttleWait([ipKey]);

		const row = this.findUser(name);
		// 없는 아이디도 해시를 계산해서 걸리는 시간으로 아이디가 있는지 알 수 없게
		const hash = await hashPassword(String(password ?? ""), row ? fromHex(row.salt) : DUMMY_SALT);
		const same = !!row && typeof password === "string" && crypto.subtle.timingSafeEqual(hash, fromHex(row.hash));
		if (!same) {
			const left = this.throttleFail(userKey, LIMITS.user);
			if (ipWait) return { ok: false, error: lockedMessage(ipWait), retryAfter: ipWait };
			const ipLeft = this.throttleFail(ipKey, LIMITS.ip);
			if (left === 0 || ipLeft === 0) {
				return { ok: false, error: lockedMessage(LOCK_MS / 1000), retryAfter: LOCK_MS / 1000 };
			}
			const hint = left <= 3 ? ` (${left}번 더 틀리면 15분 동안 잠깁니다)` : "";
			return { ok: false, error: `아이디 또는 비밀번호가 올바르지 않습니다.${hint}` };
		}
		this.throttleClear(userKey);
		return this.createSession(row!.username);
	}

	async getUser(token: string): Promise<string | null> {
		return (await this.getSession(token))?.username ?? null;
	}

	/** 쿠키의 토큰으로 세션 조회. sessionId는 토큰 해시(채팅방에서 특정 세션만 끊을 때 씀) */
	async getSession(token: string): Promise<Session | null> {
		if (!token) return null;
		const sessionId = await sha256(token);
		const row = this.sql
			.exec<{ username: string; expires_at: number }>(
				`SELECT username, expires_at FROM sessions WHERE token_hash = ?`,
				sessionId,
			)
			.toArray()[0];
		if (!row || row.expires_at < Date.now()) return null;
		return { username: row.username, sessionId, expiresAt: row.expires_at };
	}

	/** 본인 비밀번호 변경. 지금 쓰는 세션만 남기고 다른 기기는 로그아웃 */
	async changePassword(
		username: string,
		current: string,
		next: string,
		keepSessionId: string,
	): Promise<SimpleResult> {
		const userKey = `user:${username.toLowerCase()}`;
		const wait = this.throttleWait([userKey]);
		if (wait) return { ok: false, error: lockedMessage(wait), retryAfter: wait };

		const row = this.findUser(username);
		if (!row) return { ok: false, error: "계정을 찾을 수 없습니다." };
		const hash = await hashPassword(String(current ?? ""), fromHex(row.salt));
		if (!crypto.subtle.timingSafeEqual(hash, fromHex(row.hash))) {
			const left = this.throttleFail(userKey, LIMITS.user);
			if (left === 0) return { ok: false, error: lockedMessage(LOCK_MS / 1000), retryAfter: LOCK_MS / 1000 };
			return { ok: false, error: "지금 비밀번호가 올바르지 않습니다." };
		}
		if (typeof next !== "string" || next.length < PASSWORD_MIN) {
			return { ok: false, error: `새 비밀번호는 ${PASSWORD_MIN}자 이상 입력하세요.` };
		}
		await this.setPassword(row.username, next);
		this.sql.exec(
			`DELETE FROM sessions WHERE username = ? AND token_hash != ?`,
			row.username,
			keepSessionId,
		);
		this.throttleClear(userKey);
		return { ok: true };
	}

	/** 멘션 자동완성용 아이디 목록 */
	listUsernames(): string[] {
		return this.sql
			.exec<{ username: string }>(`SELECT username FROM users ORDER BY username COLLATE NOCASE`)
			.toArray()
			.map((r) => r.username);
	}

	// ---------- 관리자 ----------

	listUsers(): Omit<AdminUser, "admin" | "online">[] {
		const now = Date.now();
		return this.sql
			.exec<Omit<AdminUser, "admin" | "online">>(
				`SELECT u.username,
					u.created_at AS createdAt,
					u.last_login_at AS lastLoginAt,
					(SELECT COUNT(*) FROM sessions s
					 WHERE s.username = u.username AND s.expires_at > ?) AS sessions,
					(SELECT a.locked_until FROM attempts a
					 WHERE a.key = 'user:' || lower(u.username) AND a.locked_until > ?) AS lockedUntil
				 FROM users u ORDER BY u.created_at`,
				now,
				now,
			)
			.toArray();
	}

	/** 계정과 그 계정의 세션을 지운다. 지운 계정의 정확한 아이디를 돌려준다 */
	deleteUser(username: string): string | null {
		const row = this.findUser(username);
		if (!row) return null;
		this.sql.exec(`DELETE FROM sessions WHERE username = ?`, row.username);
		this.sql.exec(`DELETE FROM users WHERE username = ?`, row.username);
		// 같은 아이디로 다시 가입한 사람이 방을 넘겨받지 않도록, 그 사람의 방은 관리자만 고칠 수 있게
		this.sql.exec(`UPDATE rooms SET owner = NULL WHERE owner = ? COLLATE NOCASE`, row.username);
		this.throttleClear(`user:${row.username.toLowerCase()}`);
		return row.username;
	}

	/** 임시 비밀번호로 바꾸고 모든 기기에서 로그아웃 */
	async resetPassword(username: string): Promise<{ username: string; password: string } | null> {
		const row = this.findUser(username);
		if (!row) return null;
		const password = tempPassword();
		await this.setPassword(row.username, password);
		this.sql.exec(`DELETE FROM sessions WHERE username = ?`, row.username);
		this.throttleClear(`user:${row.username.toLowerCase()}`);
		return { username: row.username, password };
	}

	unlockUser(username: string) {
		this.throttleClear(`user:${String(username ?? "").trim().toLowerCase()}`);
	}

	async logout(token: string) {
		if (!token) return;
		this.sql.exec(
			`DELETE FROM sessions WHERE token_hash = ?`,
			await sha256(token),
		);
	}

	// ---------- 정리 ----------

	/** 만료된 세션과 오래된 시도 기록을 지운다 (하루에 한 번 알람으로) */
	cleanup() {
		const now = Date.now();
		const sessions = this.sql.exec(`DELETE FROM sessions WHERE expires_at < ?`, now).rowsWritten;
		const attempts = this.sql.exec(
			`DELETE FROM attempts WHERE locked_until < ? AND first_at < ?`,
			now,
			now - ATTEMPT_WINDOW_MS,
		).rowsWritten;
		return { sessions, attempts };
	}

	async alarm() {
		this.cleanup();
		await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
	}

	private async ensureCleanupAlarm() {
		if ((await this.ctx.storage.getAlarm()) === null) {
			await this.ctx.storage.setAlarm(Date.now() + DAY_MS);
		}
	}

	private async createSession(username: string): Promise<AuthResult> {
		await this.ensureCleanupAlarm();
		this.sql.exec(`DELETE FROM sessions WHERE expires_at < ?`, Date.now());
		this.sql.exec(`UPDATE users SET last_login_at = ? WHERE username = ?`, Date.now(), username);
		const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
		this.sql.exec(
			`INSERT INTO sessions (token_hash, username, expires_at) VALUES (?, ?, ?)`,
			await sha256(token),
			username,
			Date.now() + SESSION_TTL_MS,
		);
		return { ok: true, token, username };
	}
}

export const SESSION_MAX_AGE_SEC = SESSION_TTL_MS / 1000;

/** 방 id: 소문자+숫자 10자 */
function roomId() {
	const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
	const bytes = crypto.getRandomValues(new Uint8Array(10));
	return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
