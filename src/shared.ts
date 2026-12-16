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

/** 채팅방. 방마다 맨 위 바의 제목과 로고가 다르다 */
export type Room = {
	id: string;
	title: string;
	/** 로고 주소 ("/" 앞에 붙여 씀): 올린 사진(img/…) 또는 기본 로고(logo.webp). 없으면 null */
	logo: string | null;
	/** 만든 사람. 처음부터 있던 방은 null (관리자만 고칠 수 있음) */
	owner: string | null;
	createdAt: number;
};

/** 방 목록 한 줄 */
export type RoomSummary = Room & {
	/** 지금 들어와 있는 사람 수 */
	online: number;
	/** 내가 고치거나 지울 수 있는지 (만든 사람 또는 관리자) */
	canEdit: boolean;
};

/** 방 관리 화면에 보여 주는 숫자 */
export type RoomStats = { messages: number; images: number; pinned: number; online: string[] };

/** 전체 관리자 페이지의 방 목록 */
export type AdminRoom = Room & RoomStats;

/** 대시보드의 날짜별 메시지 수. day는 그날 0시(보는 사람 시간대) */
export type DailyCount = { day: number; count: number };

export const DASHBOARD_DAYS = 14;

/** 전체 관리자 대시보드 */
export type AdminDashboard = { users: AdminUser[]; rooms: AdminRoom[]; daily: DailyCount[] };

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
	| { type: "history"; before: number; untilId?: string };

/** 채팅방 → 클라이언트 */
export type Message =
	| { type: "add"; message: ChatMessage }
	| {
			type: "all";
			messages: ChatMessage[];
			pinned: ChatMessage[];
			/** 더 오래된 메시지가 있는지 */
			hasMore: boolean;
			/** 접속한 본인 정보. admin이면 모든 메시지를 삭제할 수 있다 */
			/** manager: 이 방의 방 관리자(방을 만든 사람)이거나 전체 관리자. 모든 메시지를 지울 수 있다 */
			me: { name: string; admin: boolean; manager: boolean };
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
	/** 방 제목·로고가 바뀜 */
	| { type: "room"; room: Room }
	| { type: "search"; query: string; results: ChatMessage[]; more: boolean }
	| { type: "presence"; users: string[] }
	/** failed: "send"이면 방금 보낸 메시지가 거절됨 (입력창에 글을 되살린다) */
	| { type: "error"; error: string; failed?: "send" };

/** 처음부터 있던 방 */
export const DEFAULT_ROOM = "main";

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
export const PASSWORD_MIN = 4;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_ROOM_TITLE = 40;
/** 만들 수 있는 방 수 */
export const MAX_ROOMS = 100;
/** 방 id 모양 (처음부터 있던 방은 "main") */
export const ROOM_ID_RE = /^[a-z0-9]{1,24}$/;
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
	/** 방이 삭제됨: 로그아웃하지 않고 방 목록으로 돌아간다 */
	roomDeleted: 4005,
} as const;

export const CLOSE_REASON: Record<number, string> = {
	[CLOSE.loggedOut]: "로그아웃되었습니다.",
	[CLOSE.expired]: "로그인 시간이 지났습니다. 다시 로그인하세요.",
	[CLOSE.deleted]: "관리자가 계정을 삭제했습니다.",
	[CLOSE.passwordChanged]: "비밀번호가 바뀌어 다시 로그인해야 합니다.",
};
