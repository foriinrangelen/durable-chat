export type ChatMessage = {
	id: string;
	content: string;
	user: string;
	role: "user" | "system";
	createdAt: number;
	/** 고정한 시각. 고정되지 않았으면 null */
	pinnedAt?: number | null;
	pinnedBy?: string | null;
};

export type MemoStatus = "open" | "resolved";

/** 오른쪽 메모: 문제와 해결 방법 기록 */
export type Memo = {
	id: string;
	problem: string;
	solution: string;
	status: MemoStatus;
	author: string;
	createdAt: number;
	updatedAt: number;
	updatedBy: string;
};

/** 클라이언트 → 채팅방 */
export type ClientMessage =
	| { type: "add"; id: string; content: string }
	| { type: "delete"; id: string }
	| { type: "pin"; id: string; pinned: boolean }
	| {
			type: "memo-save";
			id?: string;
			problem: string;
			solution: string;
			status: MemoStatus;
	  }
	| { type: "memo-delete"; id: string };

/** 채팅방 → 클라이언트 */
export type Message =
	| { type: "add"; message: ChatMessage }
	| {
			type: "all";
			messages: ChatMessage[];
			pinned: ChatMessage[];
			memos: Memo[];
			/** 접속한 본인 정보. admin이면 모든 메시지/메모를 삭제할 수 있다 */
			me: { name: string; admin: boolean };
	  }
	| { type: "update"; message: ChatMessage }
	| { type: "delete"; id: string }
	| { type: "pinned"; pinned: ChatMessage[] }
	| { type: "memos"; memos: Memo[] }
	| { type: "presence"; users: string[] }
	| { type: "error"; error: string };

/** 채팅방은 하나만 쓴다 */
export const ROOM = "main";

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 4;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_PROBLEM_LENGTH = 1000;
export const MAX_SOLUTION_LENGTH = 2000;
