/**
 * 서버(Worker·Durable Object)와 클라이언트(React)가 함께 쓰는 타입과 상수.
 *
 * - 서버 쪽: src/server/index.ts(Worker 라우트), auth.ts(Auth DO), chat.ts(Chat DO)가 가져다 쓴다.
 * - 클라이언트 쪽: src/client/*가 같은 파일을 esbuild로 묶어 쓴다.
 *   그래서 이 파일에는 브라우저와 Workers 양쪽에서 돌아가는 코드만 둔다 (Node/Workers 전용 API 금지).
 *
 * 크게 세 묶음이다.
 * 1. 데이터 모양: ChatMessage, Room, RoomSummary, AdminUser 등 (REST 응답과 WebSocket 메시지에 그대로 실린다)
 * 2. WebSocket 프로토콜: ClientMessage(클라이언트 → Chat DO), Message(Chat DO → 클라이언트)
 * 3. 제한값과 검증 규칙: 길이·개수·정규식. 서버가 최종 검증하고, 클라이언트는 같은 값으로 미리 막는다.
 *
 * 서버가 WebSocket을 끊을 때 쓰는 코드(4001~4005)는 맨 아래 CLOSE에 있다.
 * 값을 바꾸면 이미 열려 있는 탭(옛 번들)과 어긋날 수 있으니 숫자는 그대로 두는 게 좋다.
 */

/**
 * 채팅 메시지 한 개. Chat DO의 messages 테이블 한 줄과 같은 모양이다.
 * role이 "system"이면 입장/퇴장 알림이며 DB에 저장하지 않는다 (user는 빈 문자열).
 */
export type ChatMessage = {
	/** 클라이언트가 만든 id (재전송 때 중복 저장을 막는 데 쓴다. 서버가 32자로 자른다) */
	id: string;
	content: string;
	/** 보낸 사람 아이디 (가입할 때의 대소문자 그대로) */
	user: string;
	role: "user" | "system";
	/** 서버가 받은 시각(ms). 정렬과 이전 메시지 불러오기의 기준이다 */
	createdAt: number;
	/** 고정한 시각. 고정되지 않았으면 null */
	pinnedAt?: number | null;
	/** 고정한 사람 아이디 */
	pinnedBy?: string | null;
	/** 첨부 사진 (R2 키, 예: img/uuid.webp). 주소는 "/" + image */
	image?: string | null;
	/** 사진 크기. 불러오기 전에 자리를 잡아 두려고 */
	imageW?: number | null;
	imageH?: number | null;
	/** 마지막으로 고친 시각 */
	editedAt?: number | null;
};

/** 채팅방. 방마다 맨 위 바의 제목과 로고가 다르다. Auth DO의 rooms 테이블에 저장된다 */
export type Room = {
	/** 방 id. ROOM_ID_RE 모양이며 Chat DO 인스턴스 이름으로도 쓴다 */
	id: string;
	title: string;
	/** 로고 주소 ("/" 앞에 붙여 씀): 올린 사진(img/…) 또는 기본 로고(logo.webp). 없으면 null */
	logo: string | null;
	/** 만든 사람. 처음부터 있던 방은 null (관리자만 고칠 수 있음) */
	owner: string | null;
	createdAt: number;
};

/** 방 목록 한 줄 (GET /api/rooms 응답) */
export type RoomSummary = Room & {
	/** 지금 들어와 있는 사람 수 */
	online: number;
	/** 내가 고치거나 지울 수 있는지 (만든 사람 또는 관리자) */
	canEdit: boolean;
};

/** 방 관리 화면에 보여 주는 숫자. Chat DO의 stats()가 만든다 */
export type RoomStats = { messages: number; images: number; pinned: number; online: string[] };

/** 전체 관리자 페이지의 방 목록 */
export type AdminRoom = Room & RoomStats;

/** 대시보드의 날짜별 메시지 수. day는 그날 0시(보는 사람 시간대) */
export type DailyCount = { day: number; count: number };

/** 대시보드에서 날짜별 메시지 수를 보여 주는 기간(일). 오늘 포함 */
export const DASHBOARD_DAYS = 14;

/** 전체 관리자 대시보드 (GET /api/admin/dashboard 응답) */
export type AdminDashboard = { users: AdminUser[]; rooms: AdminRoom[]; daily: DailyCount[] };

/**
 * 클라이언트 → 채팅방 (WebSocket으로 보내는 JSON).
 * Chat DO의 onMessage가 type으로 나눠 처리한다. 권한 확인은 모두 서버에서 한다.
 */
export type ClientMessage =
	| {
			/** 새 메시지. image는 먼저 POST /api/upload로 올리고 받은 키 */
			type: "add";
			id: string;
			content: string;
			image?: string;
			/** [가로, 세로] 픽셀. 서버가 범위를 확인하고 이상하면 버린다 */
			imageSize?: [number, number];
	  }
	/** 삭제: 본인 메시지, 또는 방 관리자·전체 관리자는 아무 메시지나 */
	| { type: "delete"; id: string }
	/** 고치기: 본인 메시지만, 보낸 뒤 EDIT_WINDOW_MS 안에서만 */
	| { type: "edit"; id: string; content: string }
	/** 고정/고정 해제 */
	| { type: "pin"; id: string; pinned: boolean }
	/** 대화 검색 (내용 또는 보낸 사람) */
	| { type: "search"; query: string }
	/** before보다 오래된 메시지. untilId가 있으면 그 메시지까지 한 번에 */
	| { type: "history"; before: number; untilId?: string };

/**
 * 채팅방 → 클라이언트 (WebSocket으로 받는 JSON).
 * "all"은 접속 직후 한 번, 나머지는 바뀔 때마다 방 전체(broadcast) 또는 요청한 사람에게만 온다.
 */
export type Message =
	/** 새 메시지 (시스템 알림 포함) */
	| { type: "add"; message: ChatMessage }
	| {
			/** 접속 직후의 첫 화면: 최근 메시지와 고정 목록 */
			type: "all";
			messages: ChatMessage[];
			pinned: ChatMessage[];
			/** 더 오래된 메시지가 있는지 */
			hasMore: boolean;
			/**
			 * 접속한 본인 정보.
			 * admin: 전체 관리자(ADMIN_USERS)인지.
			 * manager: 이 방의 방 관리자(방을 만든 사람)이거나 전체 관리자. 모든 메시지를 지울 수 있다
			 */
			me: { name: string; admin: boolean; manager: boolean };
	  }
	| {
			/** history 요청의 답 (요청한 사람에게만) */
			type: "history";
			messages: ChatMessage[];
			hasMore: boolean;
			/** 요청한 untilId (못 찾았으면 notFound) */
			untilId?: string;
			notFound?: boolean;
	  }
	/** 메시지가 고쳐지거나 고정 상태가 바뀜 */
	| { type: "update"; message: ChatMessage }
	| { type: "delete"; id: string }
	/** 고정 목록 전체 (바뀔 때마다 통째로 보낸다) */
	| { type: "pinned"; pinned: ChatMessage[] }
	/** 방 제목·로고가 바뀜 */
	| { type: "room"; room: Room }
	/** search 요청의 답. more면 SEARCH_LIMIT보다 더 있다 */
	| { type: "search"; query: string; results: ChatMessage[]; more: boolean }
	/** 지금 접속해 있는 사람 목록 (중복 없음) */
	| { type: "presence"; users: string[] }
	/** failed: "send"이면 방금 보낸 메시지가 거절됨 (입력창에 글을 되살린다) */
	| { type: "error"; error: string; failed?: "send" };

/** 처음부터 있던 방 */
export const DEFAULT_ROOM = "main";

/** 아이디 규칙: 영문·숫자·밑줄 3~20자. 비교는 대소문자를 구분하지 않는다 (DB에서 COLLATE NOCASE) */
export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;
/** 비밀번호 최소 길이 */
export const PASSWORD_MIN = 4;
/** 메시지 최대 글자 수. 넘으면 서버가 잘라서 저장한다 */
export const MAX_MESSAGE_LENGTH = 500;
/** 방 이름 최대 글자 수 */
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
/**
 * 업로드한 사진의 R2 키 모양.
 * 보안: 메시지·로고에 넣을 키와 /img/ 주소는 반드시 이 정규식으로 확인한다.
 * 기본 로고(logo.webp) 같은 정적 파일은 여기에 맞지 않으므로 R2에서 지워지지 않는다.
 */
export const IMAGE_KEY_RE = /^img\/[0-9a-f-]{36}\.(jpg|png|webp|gif)$/;
/** 받을 수 있는 사진 형식 → R2 키에 붙일 확장자 */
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
	/** ADMIN_USERS에 들어 있는지 (Worker가 채운다) */
	admin: boolean;
	/** 지금 어느 방에든 접속해 있는지 (Worker가 채운다) */
	online: boolean;
};

/**
 * 서버가 채팅 연결을 끊을 때 쓰는 코드.
 * 화면은 이 코드로 로그인 화면에 이유를 보여 준다.
 * 4000번대는 WebSocket 표준에서 앱이 자유롭게 쓰는 범위다.
 * - 4001 loggedOut: 같은 세션으로 로그아웃 (다른 탭도 함께)
 * - 4002 expired: 세션 만료 (Chat DO의 알람이 끊는다)
 * - 4003 deleted: 관리자가 계정 삭제
 * - 4004 passwordChanged: 비밀번호 변경·초기화 (변경한 본인 세션은 남긴다)
 * - 4005 roomDeleted: 방 삭제
 */
export const CLOSE = {
	loggedOut: 4001,
	expired: 4002,
	deleted: 4003,
	passwordChanged: 4004,
	/** 방이 삭제됨: 로그아웃하지 않고 방 목록으로 돌아간다 */
	roomDeleted: 4005,
} as const;

/**
 * 끊긴 코드별로 로그인 화면에 보여 줄 문구.
 * roomDeleted는 로그아웃이 아니라서 일부러 넣지 않았다 (클라이언트가 따로 처리한다).
 */
export const CLOSE_REASON: Record<number, string> = {
	[CLOSE.loggedOut]: "로그아웃되었습니다.",
	[CLOSE.expired]: "로그인 시간이 지났습니다. 다시 로그인하세요.",
	[CLOSE.deleted]: "관리자가 계정을 삭제했습니다.",
	[CLOSE.passwordChanged]: "비밀번호가 바뀌어 다시 로그인해야 합니다.",
};
