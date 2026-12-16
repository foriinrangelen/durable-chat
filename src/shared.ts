export type ChatMessage = {
	id: string;
	content: string;
	user: string;
	role: "user" | "system";
	createdAt: number;
	/** 고정한 시각. 고정되지 않았으면 null */
	pinnedAt?: number | null;
	pinnedBy?: string | null;
	/** 첨부 사진 (R2 키, 예: img/uuid.webp). 주소는 "/" + image */
	image?: string | null;
	/** 사진 크기. 불러오기 전에 자리를 잡아 두려고 */
	imageW?: number | null;
	imageH?: number | null;
	/** 마지막으로 고친 시각 */
	editedAt?: number | null;
};

export type MemoStatus = "open" | "resolved";

/** 오른쪽 메모: 문제와 해결 방법 기록 */
export type Memo = {
	id: string;
	problem: string;
	solution: string;
	status: MemoStatus;
	/** 맡은 사람 (아이디) */
	assignee: string | null;
	/** 장소 (예: 2강의실) */
	location: string;
	author: string;
	createdAt: number;
	updatedAt: number;
	updatedBy: string;
};

/** 클라이언트 → 채팅방 */
export type ClientMessage =
	| {
			type: "add";
			id: string;
			content: string;
			image?: string;
			imageSize?: [number, number];
	  }
	| { type: "delete"; id: string }
	| { type: "edit"; id: string; content: string }
	| { type: "pin"; id: string; pinned: boolean }
	| { type: "search"; query: string }
	/** before보다 오래된 메시지. untilId가 있으면 그 메시지까지 한 번에 */
	| { type: "history"; before: number; untilId?: string }
	| {
			type: "memo-save";
			id?: string;
			problem: string;
			solution: string;
			status: MemoStatus;
			assignee?: string | null;
			location?: string;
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
			/** 더 오래된 메시지가 있는지 */
			hasMore: boolean;
			/** 접속한 본인 정보. admin이면 모든 메시지/메모를 삭제할 수 있다 */
			me: { name: string; admin: boolean };
	  }
	| {
			type: "history";
			messages: ChatMessage[];
			hasMore: boolean;
			/** 요청한 untilId (못 찾았으면 notFound) */
			untilId?: string;
			notFound?: boolean;
	  }
	| { type: "update"; message: ChatMessage }
	| { type: "delete"; id: string }
	| { type: "pinned"; pinned: ChatMessage[] }
	| { type: "memos"; memos: Memo[] }
	| { type: "search"; query: string; results: ChatMessage[]; more: boolean }
	| { type: "presence"; users: string[] }
	| { type: "error"; error: string };

/** 채팅방은 하나만 쓴다 */
export const ROOM = "main";

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 4;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_PROBLEM_LENGTH = 1000;
export const MAX_SOLUTION_LENGTH = 2000;
export const MAX_LOCATION_LENGTH = 40;
/** 대화 검색 결과 최대 개수 */
export const SEARCH_LIMIT = 50;
/** 메시지를 고칠 수 있는 시간 (보낸 뒤 24시간) */
export const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** 사진 한 장 최대 크기 (브라우저에서 줄인 뒤 기준) */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** 업로드한 사진의 R2 키 모양 */
export const IMAGE_KEY_RE = /^img\/[0-9a-f-]{36}\.(jpg|png|webp|gif)$/;
export const IMAGE_TYPES: Record<string, string> = {
	"image/jpeg": "jpg",
	"image/png": "png",
	"image/webp": "webp",
	"image/gif": "gif",
};

/** 위로 스크롤할 때 한 번에 불러오는 이전 메시지 수 */
export const HISTORY_PAGE = 50;

/** 관리자 페이지의 계정 한 줄 */
export type AdminUser = {
	username: string;
	createdAt: number;
	lastLoginAt: number | null;
	/** 로그인된 기기(세션) 수 */
	sessions: number;
	/** 로그인 시도 제한으로 잠겼으면 풀리는 시각 */
	lockedUntil: number | null;
	admin: boolean;
	online: boolean;
};

/**
 * 서버가 채팅 연결을 끊을 때 쓰는 코드.
 * 화면은 이 코드로 로그인 화면에 이유를 보여 준다.
 */
export const CLOSE = {
	loggedOut: 4001,
	expired: 4002,
	deleted: 4003,
	passwordChanged: 4004,
} as const;

export const CLOSE_REASON: Record<number, string> = {
	[CLOSE.loggedOut]: "로그아웃되었습니다.",
	[CLOSE.expired]: "로그인 시간이 지났습니다. 다시 로그인하세요.",
	[CLOSE.deleted]: "관리자가 계정을 삭제했습니다.",
	[CLOSE.passwordChanged]: "비밀번호가 바뀌어 다시 로그인해야 합니다.",
};
