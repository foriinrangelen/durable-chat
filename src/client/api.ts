/**
 * 서버 HTTP API(/api/...)를 부르는 얇은 도우미.
 * 화면 코드(index.tsx, auth.tsx, account.tsx, rooms.tsx, admin.tsx, room.tsx)가 fetch 대신 이걸 쓴다.
 * 로그인은 HttpOnly 세션 쿠키로 하므로 따로 토큰을 붙이지 않는다 (같은 주소라 브라우저가 쿠키를 보낸다).
 * 사진 올리기만 JSON이 아니어서 image.ts의 uploadImage가 따로 fetch한다.
 * 채팅 메시지는 HTTP가 아니라 웹소켓(room.tsx)으로 주고받는다.
 */

/**
 * api()의 결과. ok/status는 항상 있고, 서버가 보낸 JSON 필드가 그대로 섞여 들어온다.
 * 서버 응답 모양을 믿을 수 없으므로 T의 필드는 모두 있을 수도 없을 수도 있다(Partial).
 * 실패하면 서버가 준 사람이 읽을 오류 문구가 error에 담긴다.
 */
export type ApiResult<T = {}> = {
	ok: boolean;
	status: number;
	/** 서버가 꺼져 있거나 네트워크가 끊김 */
	offline?: boolean;
	error?: string;
} & Partial<T>;

/**
 * 서버가 꺼져 있거나 네트워크가 끊기면 예외 대신 offline: true를 돌려준다
 * @param path 예: "/api/me"
 * @param body 없으면 GET, 있으면 JSON으로 POST. 내용 없는 POST는 `{}`를 넘긴다
 *   (서버는 다른 사이트의 폼 전송을 막으려고 JSON이 아닌 POST를 415로 거절한다)
 * @returns 절대 예외를 던지지 않는다. HTTP 오류(4xx/5xx)도 ok: false로 돌아온다
 */
export async function api<T = {}>(path: string, body?: unknown): Promise<ApiResult<T>> {
	let res: Response;
	try {
		res = await fetch(path, {
			method: body === undefined ? "GET" : "POST",
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	} catch {
		return {
			ok: false,
			status: 0,
			offline: true,
			error: "서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.",
		} as ApiResult<T>;
	}
	// 본문이 JSON이 아니면(예: 프록시 오류 페이지) 빈 객체로 본다
	const data = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
	return { ok: res.ok, status: res.status, ...data } as ApiResult<T>;
}

/** 로그인한 본인 (/api/me, /api/login, /api/signup의 응답). admin은 전체 관리자(ADMIN_USERS에 든 아이디) 여부 */
export type Me = { username: string; admin: boolean };
