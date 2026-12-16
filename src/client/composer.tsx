import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { MAX_MESSAGE_LENGTH } from "../shared";
import { prepareImage, uploadImage } from "./image";
import { MENTION_ALL } from "./mention";
import { Icon } from "./ui";

type Suggest = { start: number; query: string };

/** 보낼 사진: 고르면 바로 올려 두고, 보내기를 누르면 메시지에 붙인다 */
type Attachment = {
	previewUrl: string;
	status: "uploading" | "ready" | "error";
	error?: string;
	key?: string;
	size?: [number, number];
};

export type OutgoingMessage = { content: string; image?: string; imageSize?: [number, number] };
export type ComposerHandle = {
	addFile: (file: File) => void;
	/** 서버가 방금 보낸 메시지를 거절했을 때 글을 입력창에 되살린다 */
	restoreDraft: () => void;
};

/** 입력창에서 커서 앞이 "@글자"이면 자동완성을 연다 */
function findMentionToken(value: string, caret: number): Suggest | null {
	const m = value.slice(0, caret).match(/(^|\s)@([A-Za-z0-9_]{0,20})$/);
	if (!m) return null;
	return { start: caret - m[2].length - 1, query: m[2] };
}

/** 메시지 입력창: @멘션 자동완성 */
export function Composer({
	ref,
	user,
	users,
	online,
	connected,
	onSend,
}: {
	ref?: React.Ref<ComposerHandle>;
	user: string;
	/** 가입한 모든 아이디 */
	users: string[];
	/** 지금 접속한 아이디 (자동완성에서 위로) */
	online: string[];
	connected: boolean;
	onSend: (m: OutgoingMessage) => void;
}) {
	const [draft, setDraft] = useState("");
	const [suggest, setSuggest] = useState<Suggest | null>(null);
	const [active, setActive] = useState(0);
	const [attachment, setAttachment] = useState<Attachment | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const fileRef = useRef<HTMLInputElement>(null);
	const uploadSeq = useRef(0);

	// 미리보기 주소 정리
	const previewUrl = attachment?.previewUrl;
	useEffect(() => {
		return () => {
			if (previewUrl) URL.revokeObjectURL(previewUrl);
		};
	}, [previewUrl]);

	const addFile = async (file: File) => {
		const seq = ++uploadSeq.current;
		const previewUrl = URL.createObjectURL(file);
		setAttachment({ previewUrl, status: "uploading" });
		try {
			const prepared = await prepareImage(file);
			const key = await uploadImage(prepared.blob);
			if (seq !== uploadSeq.current) return; // 그 사이 다른 사진을 골랐거나 취소함
			setAttachment({
				previewUrl,
				status: "ready",
				key,
				size: [prepared.width, prepared.height],
			});
		} catch (e) {
			if (seq !== uploadSeq.current) return;
			setAttachment({ previewUrl, status: "error", error: (e as Error).message });
		}
		inputRef.current?.focus();
	};

	const lastSent = useRef("");
	useImperativeHandle(ref, () => ({
		addFile,
		restoreDraft: () => {
			const text = lastSent.current;
			// 그사이 새로 쓰기 시작했으면 덮어쓰지 않는다
			if (text) setDraft((d) => (d.trim() ? d : text));
		},
	}));

	const clearAttachment = () => {
		uploadSeq.current++;
		setAttachment(null);
	};

	const candidates = useMemo(() => {
		if (!suggest) return [];
		const q = suggest.query.toLowerCase();
		const onlineSet = new Set(online.map((n) => n.toLowerCase()));
		const names = users
			.filter((n) => n.toLowerCase() !== user.toLowerCase() && n.toLowerCase().startsWith(q))
			.sort((a, b) => {
				const diff = Number(onlineSet.has(b.toLowerCase())) - Number(onlineSet.has(a.toLowerCase()));
				return diff || a.localeCompare(b);
			})
			.slice(0, 6)
			.map((name) => ({ name, online: onlineSet.has(name.toLowerCase()), all: false }));
		if (MENTION_ALL.startsWith(q)) names.unshift({ name: MENTION_ALL, online: false, all: true });
		return names;
	}, [suggest, users, online, user]);

	const open = !!suggest && candidates.length > 0;

	const refreshSuggest = () => {
		const el = inputRef.current;
		if (!el) return;
		const next = findMentionToken(el.value, el.selectionStart ?? el.value.length);
		setSuggest(next);
		if (!next || next.query !== suggest?.query) setActive(0);
	};

	const choose = (name: string) => {
		const el = inputRef.current!;
		if (!suggest) return;
		const caret = el.selectionStart ?? draft.length;
		const insert = `@${name} `;
		const next = draft.slice(0, suggest.start) + insert + draft.slice(caret);
		setDraft(next.slice(0, MAX_MESSAGE_LENGTH));
		setSuggest(null);
		const pos = suggest.start + insert.length;
		requestAnimationFrame(() => {
			el.focus();
			el.setSelectionRange(pos, pos);
		});
	};

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (!open) return;
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			const step = e.key === "ArrowDown" ? 1 : -1;
			setActive((i) => (i + step + candidates.length) % candidates.length);
		} else if (e.key === "Enter" || e.key === "Tab") {
			e.preventDefault();
			choose(candidates[active].name);
		} else if (e.key === "Escape") {
			e.preventDefault();
			setSuggest(null);
		}
	};

	const ready = attachment?.status === "ready";
	const canSend =
		connected && attachment?.status !== "uploading" && (!!draft.trim() || ready);

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		const content = draft.trim();
		if (!canSend) return;
		onSend(
			ready
				? { content, image: attachment!.key, imageSize: attachment!.size }
				: { content },
		);
		lastSent.current = draft;
		setDraft("");
		setSuggest(null);
		if (attachment) clearAttachment();
	};

	const onPaste = (e: React.ClipboardEvent) => {
		const file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
		if (file) {
			e.preventDefault();
			addFile(file);
		}
	};

	return (
		<form className="composer" onSubmit={submit}>
			{open && (
				<ul className="mention-pop" role="listbox" id="mention-list" aria-label="멘션할 사람">
					{candidates.map((c, i) => (
						<li
							key={c.name}
							id={`mention-${c.name}`}
							role="option"
							aria-selected={i === active}
							className={i === active ? "mention-option active" : "mention-option"}
							// 입력창 포커스를 빼앗지 않게 mousedown에서 처리
							onMouseDown={(e) => {
								e.preventDefault();
								choose(c.name);
							}}
							onMouseEnter={() => setActive(i)}
						>
							{c.all ? (
								<Icon.users size={15} />
							) : (
								<span className={c.online ? "online-dot on" : "online-dot"} />
							)}
							<b>@{c.name}</b>
							<span className="mention-hint">
								{c.all ? "모두에게 알림" : c.online ? "접속 중" : ""}
							</span>
						</li>
					))}
				</ul>
			)}
			{attachment && (
				<div className={`attach-preview ${attachment.status}`}>
					<img src={attachment.previewUrl} alt="보낼 사진" />
					<span className="attach-status">
						{attachment.status === "uploading" && (
							<>
								<span className="spinner small violet" /> 사진 올리는 중...
							</>
						)}
						{attachment.status === "ready" && "사진이 준비됐어요. 설명을 적거나 바로 보내세요."}
						{attachment.status === "error" && (
							<>
								<Icon.alert size={15} /> {attachment.error}
							</>
						)}
					</span>
					<button type="button" className="icon-btn" aria-label="사진 빼기" onClick={clearAttachment}>
						<Icon.x size={16} />
					</button>
				</div>
			)}
			<div className="composer-box">
				<button
					type="button"
					className="icon-btn attach-btn"
					aria-label="사진 첨부"
					title="사진 첨부 (붙여넣기·끌어 놓기도 돼요)"
					onClick={() => fileRef.current?.click()}
				>
					<Icon.image size={19} />
				</button>
				<input
					ref={fileRef}
					type="file"
					accept="image/*"
					hidden
					onChange={(e) => {
						const file = e.target.files?.[0];
						if (file) addFile(file);
						e.target.value = ""; // 같은 파일을 다시 고를 수 있게
					}}
				/>
				<input
					ref={inputRef}
					onPaste={onPaste}
					className="composer-input"
					value={draft}
					onChange={(e) => {
						setDraft(e.target.value);
						requestAnimationFrame(refreshSuggest);
					}}
					onKeyDown={onKeyDown}
					onKeyUp={(e) => {
						if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
							refreshSuggest();
						}
					}}
					onClick={refreshSuggest}
					onBlur={() => setSuggest(null)}
					maxLength={MAX_MESSAGE_LENGTH}
					placeholder={`${user}님, 메시지를 입력하세요... (@로 사람 부르기)`}
					autoComplete="off"
					aria-label="메시지 입력"
					role="combobox"
					aria-autocomplete="list"
					aria-expanded={open}
					aria-controls={open ? "mention-list" : undefined}
					aria-activedescendant={open ? `mention-${candidates[active]?.name}` : undefined}
				/>
				<button type="submit" className="btn primary pill send-btn" disabled={!canSend}>
					<Icon.send size={16} />
					<span className="send-label">보내기</span>
				</button>
			</div>
		</form>
	);
}
