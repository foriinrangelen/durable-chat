import { MAX_IMAGE_BYTES } from "../shared";

const MAX_SIDE = 1600; // 긴 변 기준 최대 픽셀 (채팅 사진)

export type PreparedImage = { blob: Blob; width: number; height: number };

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
	return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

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

	const scale = Math.min(1, maxSide / Math.max(width, height));
	const w = Math.max(1, Math.round(width * scale));
	const h = Math.max(1, Math.round(height * scale));
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	canvas.getContext("2d")!.drawImage(source, 0, 0, w, h);
	if ("close" in source) source.close();

	for (const quality of [0.85, 0.7, 0.55]) {
		let blob = await toBlob(canvas, "image/webp", quality);
		// WebP로 못 만드는 브라우저(예전 사파리)는 JPEG
		if (!blob || blob.type !== "image/webp") blob = await toBlob(canvas, "image/jpeg", quality);
		if (blob && blob.size <= MAX_IMAGE_BYTES) return { blob, width: w, height: h };
	}
	throw new Error("사진이 너무 큽니다.");
}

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

/** 목록·알림에 쓰는 한 줄 요약 */
export function previewText(m: { content: string; image?: string | null }) {
	if (!m.image) return m.content;
	return m.content ? `[사진] ${m.content}` : "[사진]";
}
