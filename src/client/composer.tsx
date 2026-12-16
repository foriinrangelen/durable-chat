/**
 * 채팅방 아래쪽의 메시지 입력창.
 * - 글 입력과 보내기 (Enter 또는 보내기 버튼)
 * - "@" 다음 글자로 사람 이름 자동완성 (접속 중인 사람이 위로, @all은 맨 위)
 * - 사진 첨부: 버튼·붙여넣기로 고르면 image.ts로 줄여서 바로 /api/upload에 올려 두고,
 *   보낼 때 메시지에 그 사진 키(img/...)만 붙인다. 끌어 놓기는 room.tsx가 받아 ref.addFile로 넘긴다.
 *
 * room.tsx가 이 컴포넌트를 그리고, onSend로 받은 메시지를 웹소켓으로 서버에 보낸다.
 * room.tsx는 ref(ComposerHandle)로 사진 추가와 거절된 글 되살리기를 부른다.
 */
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";

import { MAX_MESSAGE_LENGTH } from "../shared";
import { prepareImage, uploadImage } from "./image";
import { MENTION_ALL } from "./mention";
import { Icon } from "./ui";

/** 열린 멘션 자동완성: start는 입력값에서 "@"의 위치, query는 "@" 뒤에 친 글자 */
type Suggest = { start: number; query: string };

/**
 * 보낼 사진: 고르면 바로 올려 두고, 보내기를 누르면 메시지에 붙인다
 * - previewUrl: 미리보기용 blob: 주소 (원본 파일)
 * - status: 올리는 중 / 준비됨 / 실패
 * - key: 올리기에 성공하면 서버가 준 사진 키 (예: "img/<uuid>.webp")
 * - size: 줄인 뒤의 [가로, 세로]. 메시지에 같이 보내 받는 쪽이 자리를 미리 잡게 한다
 */
type Attachment = {
	previewUrl: string;
	status: "uploading" | "ready" | "error";
	error?: string;
	key?: string;
	size?: [number, number];
};

/** onSend로 넘기는 보낼 메시지. 사진이 있으면 image(키)와 imageSize가 붙는다 */
export type OutgoingMessage = { content: string; image?: string; imageSize?: [number, number] };
/** room.tsx가 ref로 부르는 함수들 */
export type ComposerHandle = {
	/** 끌어 놓은 사진을 첨부한다 */
	addFile: (file: File) => void;
	/** 서버가 방금 보낸 메시지를 거절했을 때 글을 입력창에 되살린다 */
	restoreDraft: () => void;
};

/**
 * 입력창에서 커서 앞이 "@글자"이면 자동완성을 연다
 * "@"는 맨 앞이거나 공백 뒤여야 한다 (이메일 주소 중간의 @는 무시). "@"만 쳐도 열린다.
 * @param value 입력창 전체 글
 * @param caret 커서 위치
 * @returns 자동완성 정보, 해당 없으면 null
 */
function findMentionToken(value: string, caret: number): Suggest | null {
	const m = value.slice(0, caret).match(/(^|\s)@([A-Za-z0-9_]{0,20})$/);
	if (!m) return null;
	return { start: caret - m[2].length - 1, query: m[2] };
}

/**
 * 메시지 입력창: @멘션 자동완성, 사진 첨부
 * - ref: ComposerHandle (React 19는 ref를 일반 prop으로 받는다)
 * - user: 나 (자동완성 목록에서 뺀다)
 * - connected: 웹소켓이 연결돼 있을 때만 보낼 수 있다
 * - onSend: 보내기를 누르면 다듬은 글과 사진 정보로 불린다
 */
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
	// 자동완성 목록에서 키보드로 고른 줄
	const [active, setActive] = useState(0);
	const [attachment, setAttachment] = useState<Attachment | null>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	// 화면에 보이지 않는 파일 선택 input (사진 버튼이 대신 누른다)
	const fileRef = useRef<HTMLInputElement>(null);
	// 올리기 순번. 올리는 도중에 다른 사진을 고르거나 빼면 늘려서, 늦게 끝난 앞의 결과를 버린다
	const uploadSeq = useRef(0);

	// 미리보기 주소 정리: 사진이 바뀌거나 빠지거나 화면이 사라지면 앞의 blob: 주소를 놓아 메모리를 돌려준다
	const previewUrl = attachment?.previewUrl;
	useEffect(() => {
		return () => {
			if (previewUrl) URL.revokeObjectURL(previewUrl);
		};
	}, [previewUrl]);

	/**
	 * 사진을 첨부한다: 미리보기를 먼저 보여 주고, 줄여서(prepareImage) 서버에 올린다(uploadImage).
	 * 실패하면 미리보기에 오류 문구를 띄운다. 끝나면 입력창으로 포커스를 돌린다.
	 */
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

	// 마지막으로 보낸 글. 서버가 거절(오류)하면 restoreDraft로 되살린다
	const lastSent = useRef("");
	// 부모(room.tsx)가 ref로 부를 함수를 내보낸다
	useImperativeHandle(ref, () => ({
		addFile,
		restoreDraft: () => {
			const text = lastSent.current;
			// 그사이 새로 쓰기 시작했으면 덮어쓰지 않는다
			if (text) setDraft((d) => (d.trim() ? d : text));
		},
	}));

	/** 첨부를 뺀다. 올리는 중이었다면 순번을 올려 그 결과를 무시한다 (이미 올라간 파일은 서버에 남는다) */
	const clearAttachment = () => {
		uploadSeq.current++;
		setAttachment(null);
	};

	/**
	 * 자동완성 후보: 친 글자로 시작하는 아이디(대소문자 무시, 나는 뺌).
	 * 접속 중인 사람을 위로, 그다음 가나다순으로 최대 6명. "all"이 맞으면 맨 위에 @all을 더한다
	 */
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

	// 자동완성 목록을 보여 줄지 (맞는 후보가 하나도 없으면 닫는다)
	const open = !!suggest && candidates.length > 0;

	/** 지금 커서 위치를 보고 자동완성을 열거나 닫는다. 친 글자가 바뀌면 고른 줄을 맨 위로 되돌린다 */
	const refreshSuggest = () => {
		const el = inputRef.current;
		if (!el) return;
		const next = findMentionToken(el.value, el.selectionStart ?? el.value.length);
		setSuggest(next);
		if (!next || next.query !== suggest?.query) setActive(0);
	};

	/** 후보를 고르면 "@친글자"를 "@아이디 "로 바꾸고 커서를 그 뒤로 옮긴다 */
	const choose = (name: string) => {
		const el = inputRef.current!;
		if (!suggest) return;
		const caret = el.selectionStart ?? draft.length;
		const insert = `@${name} `;
		const next = draft.slice(0, suggest.start) + insert + draft.slice(caret);
		// 바꿔 넣어서 길어져도 최대 글자 수를 넘지 않게
		setDraft(next.slice(0, MAX_MESSAGE_LENGTH));
		setSuggest(null);
		const pos = suggest.start + insert.length;
		// 새 글이 입력창에 그려진 다음에 커서를 옮겨야 한다
		requestAnimationFrame(() => {
			el.focus();
			el.setSelectionRange(pos, pos);
		});
	};

	/**
	 * 자동완성이 열려 있을 때의 키: 위/아래로 고르기(끝에서 반대쪽으로 돈다), Enter/Tab으로 넣기, Esc로 닫기.
	 * 닫혀 있으면 아무것도 막지 않아서 Enter는 폼 제출(보내기)이 된다
	 */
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
	// 보낼 수 있는 때: 연결돼 있고, 사진을 올리는 중이 아니고, 글이나 준비된 사진이 있을 때.
	// 사진 올리기에 실패한 상태면 사진 없이 글만 보낸다
	const canSend =
		connected && attachment?.status !== "uploading" && (!!draft.trim() || ready);

	/** 보내기: 앞뒤 공백을 다듬어 onSend로 넘기고 입력창과 첨부를 비운다 */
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

	/** 사진을 붙여 넣으면 첨부한다. 글만 붙여 넣으면 평소처럼 입력된다 */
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
						// 바뀐 글과 커서 위치가 입력창에 반영된 뒤에 자동완성을 다시 본다
						requestAnimationFrame(refreshSuggest);
					}}
					onKeyDown={onKeyDown}
					// 글은 그대로이고 커서만 움직인 경우에도 자동완성을 다시 본다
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
					// 자동완성 목록과 이어서 화면 읽기 프로그램이 고른 후보를 읽게 한다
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
