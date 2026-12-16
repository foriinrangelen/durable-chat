export type ApiResult<T = {}> = {
	ok: boolean;
	status: number;
	/** 서버가 꺼져 있거나 네트워크가 끊김 */
	offline?: boolean;
	error?: string;
} & Partial<T>;

/** 서버가 꺼져 있거나 네트워크가 끊기면 예외 대신 offline: true를 돌려준다 */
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
	const data = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
	return { ok: res.ok, status: res.status, ...data } as ApiResult<T>;
}

/** 로그인한 본인 */
export type Me = { username: string; admin: boolean };
