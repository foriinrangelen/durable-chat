type ApiResult = { ok: boolean; offline?: boolean; username?: string; error?: string };

/** 서버가 꺼져 있거나 네트워크가 끊기면 예외 대신 offline: true를 돌려준다 */
export async function api(path: string, body?: unknown): Promise<ApiResult> {
	let res: Response;
	try {
		res = await fetch(path, {
			method: body === undefined ? "GET" : "POST",
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	} catch {
		return { ok: false, offline: true, error: "서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요." };
	}
	const data = (await res.json().catch(() => ({}))) as Omit<ApiResult, "ok">;
	return { ok: res.ok, ...data };
}
