/**
 * 사진 저장소 (첨부 사진, 방 로고). **지금은 임시로 Workers KV**를 쓴다.
 *
 * - 원래는 R2 버킷(durable-chat-images)이었는데, 배포할 Cloudflare 계정에 R2가 켜져 있지 않아서
 *   (R2는 대시보드에서 약관 동의가 필요) KV로 바꿨다. 사진을 넣고 꺼내는 곳은 이 파일뿐이라
 *   R2로 돌아갈 때는 이 파일과 wrangler.json의 바인딩(kv_namespaces → r2_buckets)만 바꾸면 된다.
 * - 키: img/<uuid>.<확장자> (shared.ts IMAGE_KEY_RE). 값: 사진 바이트.
 *   메타데이터(최대 1024바이트): contentType, uploader(올린 사람. 메시지·로고에 붙일 때 본인 사진인지 확인).
 *
 * KV를 쓸 때 알아 둘 것
 * - 값은 25MiB까지 (사진은 MAX_IMAGE_BYTES 5MB라 충분).
 * - 무료 플랜 한도: 쓰기·삭제 하루 1,000번, 읽기 하루 100,000번. 사진을 많이 올리는 날엔 부족할 수 있다.
 * - 새로 만든 키는 바로 읽힌다(처음 읽는 위치는 중앙 저장소에서 가져온다).
 *   지운 키는 다른 지역에 캐시가 남아 최대 60초쯤 더 보일 수 있다.
 * - R2의 head()가 없어서, 올린 사람만 알고 싶을 때도 값을 스트림으로 열었다가 바로 닫는다.
 */

/** 사진과 함께 저장하는 정보 */
export type ImageMeta = { contentType: string; uploader: string };

/** 사진 저장 (POST /api/upload) */
export async function putImage(env: Env, key: string, bytes: Uint8Array, meta: ImageMeta) {
	await env.IMAGES.put(key, bytes, { metadata: meta });
}

/** 사진 꺼내기 (GET /img/…). 없으면 null */
export async function getImage(env: Env, key: string) {
	const { value, metadata } = await env.IMAGES.getWithMetadata<ImageMeta>(key, "arrayBuffer");
	if (!value) return null;
	return { bytes: value, contentType: metadata?.contentType ?? "application/octet-stream" };
}

/**
 * 사진을 올린 사람. 사진이 없으면 null.
 * 메시지에 사진을 붙일 때(chat.ts)와 방 로고를 바꿀 때(index.ts) 남의 사진을 쓰지 못하게 확인한다.
 */
export async function imageUploader(env: Env, key: string): Promise<string | null> {
	const { value, metadata } = await env.IMAGES.getWithMetadata<ImageMeta>(key, "stream");
	if (!value) return null;
	await value.cancel(); // 내용은 필요 없으니 읽지 않고 닫는다
	return metadata?.uploader ?? null;
}

/** 한 번에 동시에 지우는 개수 (Worker 한 번 실행에서 동시에 열 수 있는 요청 수를 넘지 않게) */
const DELETE_BATCH = 50;

/** 사진 지우기. KV는 한 번에 하나씩만 지울 수 있어 묶음으로 나눠 동시에 지운다 */
export async function deleteImages(env: Env, keys: string[]) {
	for (let i = 0; i < keys.length; i += DELETE_BATCH) {
		await Promise.all(keys.slice(i, i + DELETE_BATCH).map((k) => env.IMAGES.delete(k)));
	}
}
