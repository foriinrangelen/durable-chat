import { usePartySocket } from "partysocket/react";
import React, { useEffect, useRef, useState } from "react";
import { nanoid } from "nanoid";

import {
	type ChatMessage,
	CLOSE_REASON,
	type ClientMessage,
	MAX_MESSAGE_LENGTH,
	type Memo,
	type Message,
	ROOM,
} from "../shared";
import { PasswordModal } from "./account";
import { api } from "./api";
import { formatTime } from "./format";
import { MemoBoard, type MemoFilter, MemoModal } from "./memo";
import { Empty, Icon, Menu, Modal, useConfirm, useMediaQuery, useToast } from "./ui";

const FILTER_KEY = "chat:memo-filter";

// 마우스가 없는 터치 화면에서는 말풍선을 누르면 동작 시트를 연다
const isTouch = () => window.matchMedia("(hover: none)").matches;

export function ChatRoom({
	user,
	admin,
	onLogout,
	onOpenAdmin,
}: {
	user: string;
	admin: boolean;
	onLogout: (reason?: string) => void;
	onOpenAdmin: () => void;
}) {
	const toast = useToast();
	const confirm = useConfirm();
	const wide = useMediaQuery("(min-width: 992px)"); // 넓으면 3단, 좁으면 양쪽 패널을 시트로

	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [pinned, setPinned] = useState<ChatMessage[]>([]);
	const [memos, setMemos] = useState<Memo[]>([]);
	const [users, setUsers] = useState<string[]>([]);
	const [connected, setConnected] = useState(false);
	const [isAdmin, setIsAdmin] = useState(admin);
	const [passwordOpen, setPasswordOpen] = useState(false);
	const [loaded, setLoaded] = useState(false); // 서버에서 처음 목록을 받았는지
	const [draft, setDraft] = useState("");
	const [sheet, setSheet] = useState<"pinned" | "memo" | null>(null);
	const [memoModal, setMemoModal] = useState<{ memo: Memo | null } | null>(null);
	const [actionFor, setActionFor] = useState<ChatMessage | null>(null);
	const [memoFilter, setMemoFilterState] = useState<MemoFilter>(
		() => (localStorage.getItem(FILTER_KEY) as MemoFilter) || "all",
	);
	const listRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);

	const setMemoFilter = (f: MemoFilter) => {
		localStorage.setItem(FILTER_KEY, f);
		setMemoFilterState(f);
	};

	const socket = usePartySocket({
		party: "chat",
		room: ROOM,
		onOpen: () => setConnected(true),
		onClose: async (evt) => {
			setConnected(false);
			// 서버가 일부러 끊은 경우: 로그아웃, 만료, 계정 삭제, 비밀번호 변경
			const reason = CLOSE_REASON[evt.code];
			if (reason) {
				socket.close();
				onLogout(reason);
				return;
			}
			// 세션이 만료됐으면 로그인 화면으로 (서버가 꺼진 경우는 그대로 재연결 대기)
			const me = await api("/api/me");
			if (!me.ok && !me.offline) {
				socket.close();
				onLogout(CLOSE_REASON[4002]);
			}
		},
		onMessage(evt) {
			const msg = JSON.parse(evt.data as string) as Message;
			switch (msg.type) {
				case "all":
					setMessages(msg.messages);
					setPinned(msg.pinned);
					setMemos(msg.memos);
					setIsAdmin(msg.me.admin);
					setLoaded(true);
					break;
				case "add":
					setMessages((prev) =>
						prev.some((m) => m.id === msg.message.id) ? prev : [...prev, msg.message],
					);
					break;
				case "update":
					setMessages((prev) => prev.map((m) => (m.id === msg.message.id ? msg.message : m)));
					break;
				case "delete":
					setMessages((prev) => prev.filter((m) => m.id !== msg.id));
					break;
				case "pinned":
					setPinned(msg.pinned);
					break;
				case "memos":
					setMemos(msg.memos);
					break;
				case "presence":
					setUsers(msg.users);
					break;
				case "error":
					toast({ text: msg.error, tone: "error" });
					break;
			}
		},
	});

	const send = (msg: ClientMessage) => socket.send(JSON.stringify(msg));

	// 맨 아래를 보고 있을 때만 새 메시지에 맞춰 내려간다 (위로 올려 읽는 중이면 그대로)
	useEffect(() => {
		const el = listRef.current;
		if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
	}, [messages]);

	const onScroll = () => {
		const el = listRef.current!;
		stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
	};

	const jumpTo = (id: string) => {
		setSheet(null);
		const el = document.getElementById(`msg-${id}`);
		if (!el) {
			toast({ text: "오래된 메시지라 채팅창에는 표시되지 않습니다." });
			return;
		}
		el.scrollIntoView({ block: "center", behavior: "smooth" });
		el.classList.remove("flash");
		void el.offsetWidth; // 애니메이션 다시 시작
		el.classList.add("flash");
	};

	/** 고정/해제 + "되돌리기" 알림 */
	const togglePin = (m: ChatMessage) => {
		const pinning = !m.pinnedAt;
		send({ type: "pin", id: m.id, pinned: pinning });
		toast({
			text: pinning ? "메시지를 고정했어요." : "고정을 해제했어요.",
			icon: <Icon.pin size={16} />,
			action: {
				label: "되돌리기",
				onClick: () => send({ type: "pin", id: m.id, pinned: !pinning }),
			},
		});
	};

	const askDelete = async (m: ChatMessage) => {
		const ok = await confirm({
			title: "메시지를 삭제할까요?",
			okText: "삭제",
			danger: true,
			body: (
				<>
					<blockquote className="quote">
						{m.user !== user && <b>{m.user}</b>}
						<span>{m.content}</span>
					</blockquote>
					{m.user !== user && "다른 사람의 메시지를 관리자 권한으로 삭제합니다. "}
					모든 사람에게서 사라지고 되돌릴 수 없습니다.
				</>
			),
		});
		if (ok) send({ type: "delete", id: m.id });
	};

	const logout = async () => {
		socket.close();
		await api("/api/logout", {});
		onLogout();
	};

	const submit = (e: React.FormEvent) => {
		e.preventDefault();
		const content = draft.trim();
		if (!content) return;
		stickToBottom.current = true;
		send({ type: "add", id: nanoid(12), content });
		setDraft("");
	};

	const openMemo = (memo: Memo | null) => setMemoModal({ memo });
	const openCount = memos.filter((m) => m.status === "open").length;

	const pinnedList = <PinnedList pinned={pinned} loaded={loaded} onJump={jumpTo} onUnpin={togglePin} />;
	const memoBoard = (
		<MemoBoard memos={memos} filter={memoFilter} onFilter={setMemoFilter} onOpen={openMemo} />
	);
	const newMemoButton = (
		<button type="button" className="btn primary sm pill" onClick={() => openMemo(null)}>
			<Icon.plus size={15} />새 메모
		</button>
	);

	return (
		<div className={wide ? "room-grid wide" : "room-grid"}>
			{wide && (
				<section className="panel card" aria-labelledby="pinned-title">
					<div className="panel-head">
						<h2 className="panel-title" id="pinned-title">
							<span className="title-icon pin">
								<Icon.pin size={15} />
							</span>
							고정된 메시지
							<span className="count-text">{pinned.length}</span>
						</h2>
					</div>
					<div className="panel-body">{pinnedList}</div>
				</section>
			)}

			<div className="chat-col">
				<div className="room-toolbar">
					<div className="toolbar-left">
						<span className={connected ? "status on" : "status"}>
							<span className="status-dot" />
							{connected ? "연결됨" : "연결 중..."}
						</span>
						<span className="presence" title={users.join(", ")}>
							<Icon.users size={16} />
							{users.length}명 접속
						</span>
					</div>
					<div className="toolbar-right">
					{isAdmin && (
						<button
							type="button"
							className="btn secondary sm pill admin-btn"
							onClick={onOpenAdmin}
							title="관리자 페이지"
						>
							<Icon.shield size={15} />
							<span className="admin-btn-label">관리자 페이지</span>
						</button>
					)}
					<Menu
						buttonClass="user-chip"
						label={
							<>
								<Icon.user size={16} />
								<span className="user-name">{user}</span>
								{isAdmin && <span className="tag admin">관리자</span>}
								<Icon.chevronDown size={15} />
							</>
						}
					>
						{(close) => (
							<>
								<button
									type="button"
									role="menuitem"
									className="menu-item"
									onClick={() => {
										close();
										setPasswordOpen(true);
									}}
								>
									<Icon.key size={16} />
									비밀번호 변경
								</button>
								<button
									type="button"
									role="menuitem"
									className="menu-item"
									onClick={() => {
										close();
										logout();
									}}
								>
									<Icon.logout size={16} />
									로그아웃
								</button>
							</>
						)}
					</Menu>
					</div>
				</div>

				{!wide && (
					<div className="panel-switch">
						<button type="button" className="btn secondary block" onClick={() => setSheet("pinned")}>
							<Icon.pin size={16} />
							고정 <span className="count-badge amber">{pinned.length}</span>
						</button>
						<button type="button" className="btn secondary block" onClick={() => setSheet("memo")}>
							<Icon.note size={16} />
							메모{" "}
							<span
								className={openCount ? "count-badge red" : "count-badge"}
								title={`미해결 ${openCount}개`}
							>
								{openCount}
							</span>
						</button>
					</div>
				)}

				<section className="chat-card card" aria-label="채팅">
					<div className="messages" ref={listRef} onScroll={onScroll}>
						{messages.length === 0 && (
							<Empty icon={<Icon.message size={20} />}>첫 메시지를 보내 보세요.</Empty>
						)}
						{messages.map((m, i) => (
							<MessageItem
								key={m.id}
								m={m}
								prev={messages[i - 1]}
								mine={m.user === user}
								canDelete={m.user === user || isAdmin}
								onPin={() => togglePin(m)}
								onDelete={() => askDelete(m)}
								onOpenActions={() => setActionFor(m)}
							/>
						))}
					</div>
					<form className="composer" onSubmit={submit}>
						<div className="composer-box">
							<input
								className="composer-input"
								value={draft}
								onChange={(e) => setDraft(e.target.value)}
								maxLength={MAX_MESSAGE_LENGTH}
								placeholder={`${user}님, 메시지를 입력하세요...`}
								autoComplete="off"
								aria-label="메시지 입력"
							/>
							<button
								type="submit"
								className="btn primary pill send-btn"
								disabled={!connected || !draft.trim()}
							>
								<Icon.send size={16} />
								<span className="send-label">보내기</span>
							</button>
						</div>
					</form>
				</section>
			</div>

			{wide && (
				<section className="panel card" aria-labelledby="memo-title">
					<div className="panel-head">
						<h2 className="panel-title" id="memo-title">
							<span className="title-icon note">
								<Icon.note size={15} />
							</span>
							메모
						</h2>
						{newMemoButton}
					</div>
					<div className="panel-body">{memoBoard}</div>
				</section>
			)}

			{!wide && sheet === "pinned" && (
				<Modal title="고정된 메시지" variant="left" onClose={() => setSheet(null)}>
					{pinnedList}
				</Modal>
			)}
			{!wide && sheet === "memo" && (
				<Modal title="메모" variant="right" onClose={() => setSheet(null)} extra={newMemoButton}>
					{memoBoard}
				</Modal>
			)}

			{actionFor && (
				<Modal title="메시지" size="sm" onClose={() => setActionFor(null)}>
					<blockquote className="quote">{actionFor.content}</blockquote>
					<div className="action-list">
						<button
							type="button"
							className="btn secondary block"
							onClick={() => {
								togglePin(actionFor);
								setActionFor(null);
							}}
						>
							<Icon.pin size={16} />
							{actionFor.pinnedAt ? "고정 해제" : "고정하기"}
						</button>
						{(actionFor.user === user || isAdmin) && (
							<button
								type="button"
								className="btn danger-outline block"
								onClick={() => {
									const m = actionFor;
									setActionFor(null);
									askDelete(m);
								}}
							>
								<Icon.trash size={16} />
								삭제
							</button>
						)}
					</div>
				</Modal>
			)}

			{passwordOpen && <PasswordModal onClose={() => setPasswordOpen(false)} />}

			{memoModal && (
				<MemoModal
					memo={memoModal.memo}
					user={user}
					isAdmin={isAdmin}
					onSave={(data) => send({ type: "memo-save", ...data })}
					onDelete={(id) => send({ type: "memo-delete", id })}
					onClose={() => setMemoModal(null)}
				/>
			)}
		</div>
	);
}

function MessageItem({
	m,
	prev,
	mine,
	canDelete,
	onPin,
	onDelete,
	onOpenActions,
}: {
	m: ChatMessage;
	prev?: ChatMessage;
	mine: boolean;
	canDelete: boolean;
	onPin: () => void;
	onDelete: () => void;
	onOpenActions: () => void;
}) {
	if (m.role === "system") {
		return (
			<div className="msg system">
				<span>{m.content}</span>
			</div>
		);
	}
	// 같은 사람이 이어서 보낸 메시지는 이름을 한 번만 보여 준다
	const showName = !mine && (!prev || prev.role === "system" || prev.user !== m.user);
	const isPinned = !!m.pinnedAt;

	return (
		<div
			id={`msg-${m.id}`}
			className={["msg", mine && "mine", isPinned && "pinned"].filter(Boolean).join(" ")}
		>
			{showName && <div className="name">{m.user}</div>}
			{isPinned && (
				<span className="tag pin small">
					<Icon.pin size={12} />
					{m.pinnedBy}님이 고정
				</span>
			)}
			<div className="line">
				<div className="bubble" onClick={() => isTouch() && onOpenActions()}>
					{m.content}
				</div>
				<time className="time" title={new Date(m.createdAt).toLocaleString("ko-KR")}>
					{formatTime(m.createdAt)}
				</time>
				{/* 마우스를 올리면 말풍선 위 모서리에 나타나는 버튼 */}
				<div className="tools" role="group" aria-label="메시지 동작">
					<button
						type="button"
						className={isPinned ? "tool on" : "tool"}
						aria-pressed={isPinned}
						onClick={onPin}
					>
						<Icon.pin size={14} />
						{isPinned ? "고정 해제" : "고정"}
					</button>
					{canDelete && (
						<button type="button" className="tool danger" aria-label="삭제" title="삭제" onClick={onDelete}>
							<Icon.trash size={14} />
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

function PinnedList({
	pinned,
	loaded,
	onJump,
	onUnpin,
}: {
	pinned: ChatMessage[];
	loaded: boolean;
	onJump: (id: string) => void;
	onUnpin: (m: ChatMessage) => void;
}) {
	// 새로 고정된 항목을 잠깐 강조.
	// 서버에서 첫 목록을 받기 전(빈 목록)은 기준으로 삼지 않는다.
	// 그러지 않으면 입장할 때 이미 고정돼 있던 것까지 전부 "새로 고정"으로 보인다.
	const seen = useRef<Set<string> | null>(null);
	const [fresh, setFresh] = useState<Set<string>>(new Set());
	useEffect(() => {
		if (!loaded) return;
		const ids = new Set(pinned.map((m) => m.id));
		if (seen.current) {
			const added = [...ids].filter((id) => !seen.current!.has(id));
			if (added.length) {
				setFresh(new Set(added));
				const t = window.setTimeout(() => setFresh(new Set()), 1800);
				seen.current = ids;
				return () => window.clearTimeout(t);
			}
		}
		seen.current = ids;
	}, [pinned, loaded]);

	if (pinned.length === 0) {
		return (
			<Empty icon={<Icon.pin size={20} />}>
				고정된 메시지가 없습니다.
				<br />
				메시지에 마우스를 올리고 <b>고정</b>을 누르세요.
				<br />
				<span className="muted">(휴대폰은 메시지를 눌러서)</span>
			</Empty>
		);
	}

	return (
		<ul className="card-list">
			{pinned.map((m) => (
				<li key={m.id} className="pin-item">
					<button
						type="button"
						className={fresh.has(m.id) ? "item-card pin fresh" : "item-card pin"}
						onClick={() => onJump(m.id)}
					>
						<span className="item-name">{m.user}</span>
						<span className="item-text clamp-3">{m.content}</span>
						<span className="item-meta">
							{formatTime(m.createdAt)} · {m.pinnedBy}님이 고정
						</span>
					</button>
					<button
						type="button"
						className="icon-btn unpin"
						aria-label="고정 해제"
						title="고정 해제"
						onClick={() => onUnpin(m)}
					>
						<Icon.x size={16} />
					</button>
				</li>
			))}
		</ul>
	);
}
