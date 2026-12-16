/**
 * 사진 처리 도우미.
 * - prepareImage: 올리기 전에 브라우저에서 사진을 줄이고 WebP/JPEG로 다시 저장한다 (전송량·저장 공간 절약)
 * - uploadImage: 줄인 사진을 POST /api/upload로 올리고 서버가 준 키(img/<uuid>.<확장자>)를 돌려준다
 * - previewText: 사진 메시지를 한 줄 글로 바꾼다 (검색 결과, 알림, 고정 목록 등)
 *
 * composer.tsx(채팅 사진)와 rooms.tsx(방 로고)가 prepareImage/uploadImage를 쓴다.
 * 서버는 파일 앞부분을 보고 진짜 이미지인지 다시 검사하므로, 여기서의 검사는 빠른 안내용이다.
 */
import { MAX_IMAGE_BYTES } from "../shared";

const MAX_SIDE = 1600; // 긴 변 기준 최대 픽셀 (채팅 사진)

/** 줄인 결과: 올릴 데이터와 줄인 뒤의 가로·세로 픽셀 */
export type PreparedImage = { blob: Blob; width: number; height: number };

/** canvas.toBlob을 Promise로 감싼다. 만들지 못하면 null */
function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
	return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * 파일을 그릴 수 있는 이미지로 푼다.
 * imageOrientation: "from-image"로 휴대폰 사진의 회전 정보(EXIF)를 반영해 눕지 않게 한다.
 * 실패하면 <img>로 한 번 더 시도하고, 그것도 안 되면 예외를 던진다.
 */
async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
	try {
		return await createImageBitmap(file, { imageOrientation: "from-image" });
	} catch {
		// 일부 브라우저는 createImageBitmap이 없거나 형식을 모른다
		const url = URL.createObjectURL(file);
		try {
			const img = new Image();
			img.src = url;
			await img.decode();
			return img;
		} finally {
			URL.revokeObjectURL(url);
		}
	}
}

/**
 * 올리기 전에 사진을 줄인다 (긴 변 1600px, WebP 또는 JPEG).
 * GIF는 움직임이 사라지지 않게 그대로 올린다.
 * 다시 저장하면서 사진 속 위치 정보 같은 메타데이터(EXIF)도 빠진다.
 * @param file 사용자가 고른 파일
 * @param maxSide 긴 변 최대 픽셀 (rooms.tsx의 로고처럼 더 작게 줄일 때 넘긴다)
 * @throws 사진이 아니거나, 열 수 없거나, 줄여도 MAX_IMAGE_BYTES(5MB)를 넘으면 사람이 읽을 문구로
 */
export async function prepareImage(file: File, maxSide = MAX_SIDE): Promise<PreparedImage> {
	if (!file.type.startsWith("image/")) throw new Error("사진 파일만 올릴 수 있어요.");

	let source: ImageBitmap | HTMLImageElement;
	try {
		source = await decode(file);
	} catch {
		throw new Error("이 사진 형식은 열 수 없어요. JPG나 PNG로 올려 주세요.");
	}
	const width = "naturalWidth" in source ? source.naturalWidth : source.width;
	const height = "naturalHeight" in source ? source.naturalHeight : source.height;

	if (file.type === "image/gif") {
		if (file.size > MAX_IMAGE_BYTES) throw new Error("GIF가 너무 큽니다. 5MB 이하로 올려 주세요.");
		return { blob: file, width, height };
	}

	// 작은 사진은 키우지 않는다 (scale 최대 1)
	const scale = Math.min(1, maxSide / Math.max(width, height));
	const w = Math.max(1, Math.round(width * scale));
	const h = Math.max(1, Math.round(height * scale));
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	canvas.getContext("2d")!.drawImage(source, 0, 0, w, h);
	// ImageBitmap은 다 쓰면 바로 메모리를 놓는다 (<img>에는 close가 없다)
	if ("close" in source) source.close();

	// 품질을 조금씩 낮춰 가며 용량 제한 안에 들어오는 첫 결과를 쓴다
	for (const quality of [0.85, 0.7, 0.55]) {
		let blob = await toBlob(canvas, "image/webp", quality);
		// WebP로 못 만드는 브라우저(예전 사파리)는 JPEG
		if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", quality);
		if (blob && blob.size <= MAX_IMAGE_BYTES) return { blob, width: w, height: h };
	}
	throw new Error("사진이 너무 큽니다.");
}

/**
 * 사진을 서버(사진 저장소)에 올린다. 본문은 JSON이 아니라 사진 데이터 그대로이고, 형식은 Content-Type으로 알린다.
 * 서버는 올린 사람을 기록해 두고, 다른 사람이 그 키로 메시지·로고를 만들지 못하게 막는다.
 * @returns 사진 키 (예: "img/<uuid>.webp"). 화면 주소는 "/" + 키
 * @throws 연결 실패나 서버 거절 시 사람이 읽을 문구로
 */
export async function uploadImage(blob: Blob): Promise<string> {
	let res: Response;
	try {
		res = await fetch("/api/upload", {
			method: "POST",
			headers: { "Content-Type": blob.type },
			body: blob,
		});
	} catch {
		throw new Error("서버에 연결할 수 없습니다.");
	}
	const data = (await res.json().catch(() => ({}))) as { image?: string; error?: string };
	if (!res.ok || !data.image) throw new Error(data.error ?? "사진을 올리지 못했습니다.");
	return data.image;
}

/** 목록·알림에 쓰는 한 줄 요약. 사진 메시지는 앞에 "[사진]"을 붙인다 */
export function previewText(m: { content: string; image?: string | null }) {
	if (!m.image) return m.content;
	return m.content ? `[사진] ${m.content}` : "[사진]";
}
