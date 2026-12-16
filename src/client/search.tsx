/**
 * 채팅방 안에서 여는 두 모달.
 * - SearchModal: 대화 검색. 검색 요청은 room.tsx가 웹소켓으로 보내고({type:"search"}),
 *   서버 답(SearchResult)을 result prop으로 다시 넘겨준다. 결과를 누르면 room.tsx가 그 메시지 위치로 이동한다.
 * - EditModal: 내 메시지 고치기. 저장하면 room.tsx가 {type:"edit"}를 보낸다.
 *   본인 확인과 24시간 제한은 서버(src/server/chat.ts)가 다시 검사한다.
 */
import React, { useEffect, useRef, useState } from "react";

import { type ChatMessage, MAX_MESSAGE_LENGTH, SEARCH_LIMIT } from "../shared";
import { formatDateTime } from "./format";
import { previewText } from "./image";
import { Empty, Icon, Modal } from "./ui";

/**
 * 서버가 보낸 검색 결과. query는 어떤 검색어에 대한 답인지 맞춰 보는 데 쓴다.
 * more가 true면 결과가 SEARCH_LIMIT개에서 잘렸다는 뜻이다 (최근 것부터)
 */
export type SearchResult = { query: string; results: ChatMessage[]; more: boolean };

/**
 * 검색어 부분을 굵게 (<mark>로 감싼다). 대소문자는 구분하지 않고, 나오는 곳마다 모두 표시한다.
 * 글자를 그대로 잘라 붙이므로 HTML로 해석되지 않는다
 */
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

/**
 * 대화 검색: 입력을 멈추면 서버에 물어본다
 * - result: 가장 최근에 받은 검색 결과 (모달을 다시 열면 이전 검색어와 결과가 그대로 보인다)
 * - onSearch: 다듬은 검색어로 서버에 검색을 보낸다 (입력 후 0.25초 쉬면)
 * - onPick: 결과 하나를 눌렀을 때
 * - onClose: 닫기
 */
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

	// 글자를 칠 때마다 보내지 않도록 0.25초 기다렸다가 보낸다 (debounce).
	// onSearch는 렌더마다 새로 만들어질 수 있어 일부러 의존성에서 뺐다
	useEffect(() => {
		clearTimeout(timer.current);
		if (trimmed) timer.current = setTimeout(() => onSearch(trimmed), 250);
		return () => clearTimeout(timer.current);
	}, [trimmed]);

	// 지금 입력한 검색어에 대한 결과만 보여 준다 (앞의 검색어에 대한 답이 늦게 와도 섞이지 않게)
	const current = result && result.query === trimmed ? result : null;
	// 검색어는 있는데 그 답이 아직 없으면 "찾는 중"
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

/**
 * 내 메시지 고치기
 * - message: 고칠 메시지 (사진이 있으면 사진은 그대로 두고 설명만 고친다)
 * - onSave: 내용이 실제로 바뀌었을 때만 다듬은 글로 불린다
 * - onClose: 닫기 (저장한 뒤에도 불린다)
 * 사진 없는 메시지를 비우면 저장하지 않고 오류를 보여 준다. Ctrl/⌘+Enter로도 저장된다.
 */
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

	/** 저장 버튼, 폼 제출, Ctrl/⌘+Enter가 같이 쓴다 (버튼에서 부를 때는 이벤트가 없다) */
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
				{/* message.image는 "img/<uuid>.webp" 같은 키라서 앞에 /를 붙이면 서버의 사진 주소가 된다 */}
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
