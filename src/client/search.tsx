import React, { useEffect, useRef, useState } from "react";

import { type ChatMessage, MAX_MESSAGE_LENGTH, SEARCH_LIMIT } from "../shared";
import { formatDateTime } from "./format";
import { previewText } from "./image";
import { Empty, Icon, Modal } from "./ui";

export type SearchResult = { query: string; results: ChatMessage[]; more: boolean };

/** 검색어 부분을 굵게 */
function Highlight({ text, query }: { text: string; query: string }) {
	if (!query) return <>{text}</>;
	const lower = text.toLowerCase();
	const q = query.toLowerCase();
	const parts: React.ReactNode[] = [];
	let at = 0;
	for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, at)) {
		if (i > at) parts.push(text.slice(at, i));
		parts.push(<mark key={i}>{text.slice(i, i + q.length)}</mark>);
		at = i + q.length;
	}
	parts.push(text.slice(at));
	return <>{parts}</>;
}

/** 대화 검색: 입력을 멈추면 서버에 물어본다 */
export function SearchModal({
	result,
	onSearch,
	onPick,
	onClose,
}: {
	result: SearchResult | null;
	onSearch: (query: string) => void;
	onPick: (m: ChatMessage) => void;
	onClose: () => void;
}) {
	const [query, setQuery] = useState(result?.query ?? "");
	const trimmed = query.trim();
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => {
		clearTimeout(timer.current);
		if (trimmed) timer.current = setTimeout(() => onSearch(trimmed), 250);
		return () => clearTimeout(timer.current);
	}, [trimmed]);

	// 지금 입력한 검색어에 대한 결과만 보여 준다
	const current = result && result.query === trimmed ? result : null;
	const searching = !!trimmed && !current;

	return (
		<Modal title="대화 검색" size="lg" onClose={onClose}>
			<div className="search-box">
				<Icon.search size={18} />
				<input
					className="search-input"
					type="search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder="내용이나 보낸 사람 아이디로 찾기"
					aria-label="검색어"
					maxLength={50}
					autoFocus
				/>
				{searching && <span className="spinner small violet" aria-label="찾는 중" />}
			</div>

			{!trimmed ? (
				<p className="field-help">메시지를 누르면 채팅에서 그 위치로 이동해요.</p>
			) : current && current.results.length === 0 ? (
				<Empty icon={<Icon.search size={20} />}>“{trimmed}”이(가) 들어간 메시지가 없습니다.</Empty>
			) : current ? (
				<>
					<p className="search-count">
						{current.more ? `최근 ${SEARCH_LIMIT}개` : `${current.results.length}개`} 찾음
					</p>
					<ul className="search-results">
						{current.results.map((m) => (
							<li key={m.id}>
								<button type="button" className="search-item" onClick={() => onPick(m)}>
									<span className="search-meta">
										<b>
											<Highlight text={m.user} query={trimmed} />
										</b>
										{formatDateTime(m.createdAt)}
										{m.image && <Icon.image size={13} />}
									</span>
									<span className="search-text clamp-3">
										<Highlight text={previewText(m)} query={trimmed} />
									</span>
								</button>
							</li>
						))}
					</ul>
				</>
			) : null}
		</Modal>
	);
}

/** 내 메시지 고치기 */
export function EditModal({
	message,
	onSave,
	onClose,
}: {
	message: ChatMessage;
	onSave: (content: string) => void;
	onClose: () => void;
}) {
	const [content, setContent] = useState(message.content);
	const [error, setError] = useState("");

	const save = (e?: React.FormEvent) => {
		e?.preventDefault();
		const next = content.trim();
		if (!next && !message.image) {
			setError("내용을 입력하세요. 지우려면 메시지 삭제를 쓰세요.");
			return;
		}
		if (next !== message.content) onSave(next);
		onClose();
	};

	return (
		<Modal
			title="메시지 고치기"
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn secondary" onClick={onClose}>
						취소
					</button>
					<button type="button" className="btn primary" onClick={() => save()}>
						저장
					</button>
				</>
			}
		>
			<form className="form" onSubmit={save} noValidate>
				{message.image && (
					<img className="edit-photo" src={`/${message.image}`} alt="첨부한 사진" />
				)}
				<div className="field">
					<label htmlFor="edit-content" className="field-label">
						{message.image ? "사진 설명" : "내용"}
					</label>
					<textarea
						id="edit-content"
						className={error ? "input textarea invalid" : "input textarea"}
						rows={4}
						maxLength={MAX_MESSAGE_LENGTH}
						value={content}
						autoFocus
						// 열면 커서를 글 끝에 (이어서 고치기 쉽게)
						onFocus={(e) => {
							const end = e.currentTarget.value.length;
							e.currentTarget.setSelectionRange(end, end);
						}}
						onChange={(e) => {
							setContent(e.target.value);
							if (error) setError("");
						}}
						onKeyDown={(e) => {
							// Ctrl/⌘ + Enter로 저장
							if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
						}}
						aria-invalid={!!error}
					/>
					<div className="field-foot">
						{error ? <p className="field-error">{error}</p> : <span />}
						<span className="char-count">
							{content.length} / {MAX_MESSAGE_LENGTH}
						</span>
					</div>
				</div>
				<p className="field-help">고친 메시지에는 “수정됨”이 표시됩니다. 보낸 뒤 24시간까지 고칠 수 있어요.</p>
			</form>
		</Modal>
	);
}
