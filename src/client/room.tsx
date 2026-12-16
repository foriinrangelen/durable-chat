import { usePartySocket } from "partysocket/react";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { nanoid } from "nanoid";

import {
	type ChatMessage,
	CLOSE,
	CLOSE_REASON,
	type ClientMessage,
	EDIT_WINDOW_MS,
	type Message,
	type Room,
} from "../shared";
import { api } from "./api";
import { Composer, type ComposerHandle, type OutgoingMessage } from "./composer";
import { formatTime } from "./format";
import { previewText } from "./image";
import { EditModal, type SearchResult, SearchModal } from "./search";
import { mentionsMe, renderWithMentions } from "./mention";
import { loadNotifySettings, playChime, setUnreadTitle, showNotification, unlockSound } from "./notify";
import { Empty, Icon, Modal, useConfirm, useMediaQuery, useToast } from "./ui";

// 마우스가 없는 터치 화면에서는 말풍선을 누르면 동작 시트를 연다
const isTouch = () => window.matchMedia("(hover: none)").matches;

export function ChatRoom({
	roomId,
	user,
	admin,
	visible,
	onLogout,
	onRoomChange,
	onRoomGone,
}: {
	roomId: string;
	/** 관리자 페이지를 보는 동안에는 숨겨 둔다 (연결은 유지) */
	visible: boolean;
	user: string;
	admin: boolean;
	onLogout: (reason?: string) => void;
	/** 방 이름·로고가 바뀜 */
	onRoomChange: (room: Room) => void;
	/** 방이 삭제됨 */
	onRoomGone: () => void;
}) {
	const toast = useToast();
	const confirm = useConfirm();
	const wide = useMediaQuery("(min-width: 992px)"); // 넓으면 고정 목록을 왼쪽에, 좁으면 시트로
	const extraCol = useMediaQuery("(min-width: 1200px)"); // 아주 넓으면 오른쪽에 새 기능 자리

	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [pinned, setPinned] = useState<ChatMessage[]>([]);
	const [users, setUsers] = useState<string[]>([]);
	const [connected, setConnected] = useState(false);
	// 남의 메시지도 지울 수 있는지 (방 관리자 또는 전체 관리자)
	const [canManage, setCanManage] = useState(admin);
	const [loaded, setLoaded] = useState(false); // 서버에서 처음 목록을 받았는지
	const [allUsers, setAllUsers] = useState<string[]>([]); // 멘션 자동완성용
	const [sheet, setSheet] = useState<"pinned" | null>(null);
	const [actionFor, setActionFor] = useState<ChatMessage | null>(null);
	const [photo, setPhoto] = useState<ChatMessage | null>(null); // 크게 보는 사진
	const [editing, setEditing] = useState<ChatMessage | null>(null);
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
	const [dragging, setDragging] = useState(false);
	const composerRef = useRef<ComposerHandle>(null);
	const [hasMore, setHasMore] = useState(false); // 더 오래된 메시지가 있는지
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [online, setOnline] = useState(navigator.onLine);
	const listRef = useRef<HTMLDivElement>(null);
	const stickToBottom = useRef(true);
	const everConnected = useRef(false); // 한 번이라도 연결됐었는지 (끊김 안내용)
	const keepScroll = useRef<number | null>(null); // 위에 메시지를 붙일 때 보던 위치 유지
	const pendingJump = useRef<string | null>(null); // 불러온 뒤 이동할 메시지
	// 소켓 이벤트 안에서 최신 값을 읽으려고
	const messagesRef = useRef(messages);
	messagesRef.current = messages;
	const hasMoreRef = useRef(hasMore);
	hasMoreRef.current = hasMore;
	const loadingOlderRef = useRef(false);
	const unread = useRef({ count: 0, mentioned: false });

	const loadUsers = () =>
		api<{ users: string[] }>("/api/users").then((r) => r.ok && r.users && setAllUsers(r.users));

	useEffect(() => {
		loadUsers();
		// 브라우저는 사용자가 한 번 누른 뒤에야 소리를 허락한다
		const unlock = () => unlockSound();
		document.addEventListener("pointerdown", unlock, { once: true });
		document.addEventListener("keydown", unlock, { once: true });
		// 이 탭으로 돌아오면 안 읽은 개수 초기화
		const reset = () => {
			if (!isAway()) {
				unread.current = { count: 0, mentioned: false };
				setUnreadTitle(0, false);
			}
		};
		document.addEventListener("visibilitychange", reset);
		window.addEventListener("focus", reset);
		return () => {
			document.removeEventListener("visibilitychange", reset);
			window.removeEventListener("focus", reset);
			setUnreadTitle(0, false);
		};
	}, []);

	/** 채팅을 안 보고 있는지 (다른 탭, 최소화, 관리자 페이지) */
	const isAway = () => document.visibilityState !== "visible" || listRef.current?.offsetParent === null;

	/** 다른 사람이 보낸 새 메시지 */
	const onIncoming = (m: ChatMessage) => {
		const mentioned = mentionsMe(m.content, user);
		if (!isAway()) return;
		unread.current = {
			count: unread.current.count + 1,
			mentioned: unread.current.mentioned || mentioned,
		};
		setUnreadTitle(unread.current.count, unread.current.mentioned);
		const { mode, sound } = loadNotifySettings(); // 맨 위 메뉴에서 바꾼 값을 바로 쓰려고 매번 읽는다
		if (mode === "all" || (mode === "mention" && mentioned)) {
			if (sound) playChime(mentioned);
			showNotification(
				mentioned ? `${m.user}님이 부름` : `${m.user}님의 메시지`,
				previewText(m).slice(0, 120),
				"chat-message",
			);
		}
	};

	useEffect(() => {
		const on = () => setOnline(true);
		const off = () => setOnline(false);
		window.addEventListener("online", on);
		window.addEventListener("offline", off);
		return () => {
			window.removeEventListener("online", on);
			window.removeEventListener("offline", off);
		};
	}, []);

	const socket = usePartySocket({
		party: "chat",
		room: roomId,
		onOpen: () => {
			if (everConnected.current) toast({ text: "다시 연결됐어요.", icon: <Icon.check size={16} /> });
			everConnected.current = true;
			setConnected(true);
		},
		onClose: async (evt) => {
			setConnected(false);
			if (evt.code === CLOSE.roomDeleted) {
				socket.close();
				onRoomGone();
				return;
			}
			// 서버가 일부러 끊은 경우: 로그아웃, 만료, 계정 삭제, 비밀번호 변경
			const reason = CLOSE_REASON[evt.code];
			if (reason) {
				socket.close();
				onLogout(reason);
				return;
			}
			// 세션이 만료됐으면 로그인 화면으로 (서버가 꺼졌거나 잠깐 오류인 경우는 그대로 재연결 대기)
			const me = await api("/api/me");
			if (me.status === 401) {
				socket.close();
				onLogout(CLOSE_REASON[4002]);
				return;
			}
			// 끊긴 사이(노트북이 잠든 동안 등) 방이 지워졌으면 다시 붙지 못하니 방 목록으로
			if (me.ok) {
				const r = await api(`/api/rooms/${roomId}`);
				if (r.status === 404) {
					socket.close();
					onRoomGone();
				}
			}
		},
		onMessage(evt) {
			const msg = JSON.parse(evt.data as string) as Message;
			switch (msg.type) {
				case "all": {
					// 다시 연결됐을 때: 위로 스크롤해 불러온 이전 메시지는 남긴다.
					// 단, 끊긴 사이 메시지가 많이 와서 새로 받은 목록과 겹치는 게 없으면
					// 중간이 비므로 버리고 처음부터 다시 불러오게 한다
					const first = msg.messages[0]?.createdAt;
					const ids = new Set(msg.messages.map((m) => m.id));
					const overlaps = messagesRef.current.some((m) => ids.has(m.id));
					const older =
						first === undefined || !overlaps
							? []
							: messagesRef.current.filter((m) => m.role === "user" && m.createdAt < first);
					setMessages([...older, ...msg.messages]);
					setHasMore(older.length ? hasMoreRef.current : msg.hasMore);
					setPinned(msg.pinned);
					setCanManage(msg.me.manager);
					setLoaded(true);
					break;
				}
				case "history": {
					loadingOlderRef.current = false;
					setLoadingOlder(false);
					if (msg.notFound) {
						pendingJump.current = null;
						toast({ text: "메시지를 찾을 수 없습니다. 삭제됐을 수 있어요.", tone: "error" });
						break;
					}
					const el = listRef.current;
					if (el) keepScroll.current = el.scrollHeight - el.scrollTop;
					setMessages((prev) => {
						const ids = new Set(prev.map((m) => m.id));
						return [...msg.messages.filter((m) => !ids.has(m.id)), ...prev];
					});
					setHasMore(msg.hasMore);
					// 스크롤로 불러오는 중에 오래된 메시지로 이동을 눌렀으면, 이 응답에 없으니 이어서 요청
					const want = pendingJump.current;
					if (
						want &&
						!msg.messages.some((m) => m.id === want) &&
						!messagesRef.current.some((m) => m.id === want)
					) {
						if (msg.hasMore) requestOlder(want, msg.messages.find((m) => m.role === "user")?.createdAt);
						else {
							pendingJump.current = null;
							toast({ text: "메시지를 찾을 수 없습니다. 삭제됐을 수 있어요.", tone: "error" });
						}
					}
					break;
				}
				case "add":
					if (messagesRef.current.some((m) => m.id === msg.message.id)) break;
					setMessages((prev) =>
						prev.some((m) => m.id === msg.message.id) ? prev : [...prev, msg.message],
					);
					if (msg.message.role === "user" && msg.message.user !== user) onIncoming(msg.message);
					break;
				case "update":
					setMessages((prev) => prev.map((m) => (m.id === msg.message.id ? msg.message : m)));
					// 검색 결과에 있던 메시지도 맞춰 바꾼다
					setSearchResult((r) =>
						r && {
							...r,
							results: r.results.map((m) => (m.id === msg.message.id ? msg.message : m)),
						},
					);
					break;
				case "search":
					setSearchResult({ query: msg.query, results: msg.results, more: msg.more });
					break;
				case "delete":
					setMessages((prev) => prev.filter((m) => m.id !== msg.id));
					break;
				case "pinned":
					setPinned(msg.pinned);
					break;
				case "room":
					onRoomChange(msg.room);
					break;
				case "presence":
					setUsers(msg.users);
					// 새로 가입한 사람이 들어오면 멘션 목록 갱신
					if (msg.users.some((n) => !knownRef.current.has(n.toLowerCase()))) loadUsers();
					break;
				case "error":
					if (msg.failed === "send") composerRef.current?.restoreDraft();
					toast({ text: msg.error, tone: "error" });
					break;
			}
		},
	});

	const send = (msg: ClientMessage) => socket.send(JSON.stringify(msg));

	useLayoutEffect(() => {
		const el = listRef.current;
		if (!el) return;
		if (keepScroll.current !== null) {
			// 위에 이전 메시지를 붙였으면 보던 자리 그대로
			el.scrollTop = el.scrollHeight - keepScroll.current;
			keepScroll.current = null;
		} else if (stickToBottom.current) {
			// 맨 아래를 보고 있을 때만 새 메시지에 맞춰 내려간다 (위로 올려 읽는 중이면 그대로)
			el.scrollTop = el.scrollHeight;
		}
		const target = pendingJump.current;
		if (target && document.getElementById(`msg-${target}`)) {
			pendingJump.current = null;
			highlight(target);
		}
	}, [messages]);

	/** 이전 메시지 불러오기. untilId가 있으면 그 메시지까지 */
	const requestOlder = (untilId?: string, before?: number) => {
		if (loadingOlderRef.current) return;
		const oldest = messagesRef.current.find((m) => m.role === "user");
		loadingOlderRef.current = true;
		setLoadingOlder(true);
		send({ type: "history", before: before ?? oldest?.createdAt ?? Date.now(), untilId });
	};

	// 관리자 페이지에서 돌아오면: 숨어 있는 동안 온 메시지가 보이게 맨 아래로, 안 읽은 개수 초기화
	useEffect(() => {
		if (!visible) return;
		const el = listRef.current;
		if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
		if (document.visibilityState === "visible") {
			unread.current = { count: 0, mentioned: false };
			setUnreadTitle(0, false);
		}
	}, [visible]);

	const onScroll = () => {
		const el = listRef.current!;
		stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
		if (el.scrollTop < 80 && hasMoreRef.current) requestOlder();
	};

	const highlight = (id: string) => {
		const el = document.getElementById(`msg-${id}`);
		if (!el) return;
		el.scrollIntoView({ block: "center", behavior: "smooth" });
		el.classList.remove("flash");
		void el.offsetWidth; // 애니메이션 다시 시작
		el.classList.add("flash");
	};

	const jumpTo = (id: string) => {
		setSheet(null);
		setSearchOpen(false);
		if (document.getElementById(`msg-${id}`)) {
			highlight(id);
			return;
		}
		if (!hasMoreRef.current) {
			toast({ text: "메시지를 찾을 수 없습니다. 삭제됐을 수 있어요.", tone: "error" });
			return;
		}
		// 채팅창에 아직 없는 오래된 메시지: 그 메시지까지 불러온 뒤 이동
		// (이미 불러오는 중이면 그 응답이 온 뒤 이어서 요청한다)
		pendingJump.current = id;
		stickToBottom.current = false;
		requestOlder(id);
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
						<span>{previewText(m)}</span>
					</blockquote>
					{m.user !== user &&
						`다른 사람의 메시지를 ${admin ? "전체 관리자" : "방 관리자"} 권한으로 삭제합니다. `}
					모든 사람에게서 사라지고 되돌릴 수 없습니다.
				</>
			),
		});
		if (ok) send({ type: "delete", id: m.id });
	};

	const sendMessage = (m: OutgoingMessage) => {
		stickToBottom.current = true;
		send({ type: "add", id: nanoid(12), ...m });
	};

	/** 사진이 다 불러와지면 맨 아래에 붙어 있던 경우 다시 맨 아래로 */
	const onImageLoad = () => {
		const el = listRef.current;
		if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
	};

	// 채팅창에 사진을 끌어다 놓기
	const dropProps = {
		onDragOver: (e: React.DragEvent) => {
			if (!Array.from(e.dataTransfer.types).includes("Files")) return;
			e.preventDefault();
			setDragging(true);
		},
		onDragLeave: (e: React.DragEvent) => {
			if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
		},
		onDrop: (e: React.DragEvent) => {
			const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
			setDragging(false);
			if (!file) return;
			e.preventDefault();
			composerRef.current?.addFile(file);
		},
	};

	// 멘션으로 강조할 아이디 (가입한 사람 + 메시지를 보낸 적 있는 사람)
	const known = useMemo(() => {
		const set = new Set(allUsers.map((n) => n.toLowerCase()));
		for (const m of messages) if (m.user) set.add(m.user.toLowerCase());
		return set;
	}, [allUsers, messages]);
	const knownRef = useRef(known);
	knownRef.current = known;

	const canEdit = (m: ChatMessage) =>
		m.role === "user" && m.user === user && Date.now() - m.createdAt < EDIT_WINDOW_MS;

	// Ctrl+K (맥은 ⌘K)로 검색
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
				if (listRef.current?.offsetParent === null) return; // 관리자 페이지
				e.preventDefault();
				setSearchOpen(true);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);


	const pinnedList = <PinnedList pinned={pinned} loaded={loaded} onJump={jumpTo} onUnpin={togglePin} />;
	return (
		<div className={wide ? (extraCol ? "room-grid wide three" : "room-grid wide") : "room-grid"}>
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
					<button
						type="button"
						className="icon-btn search-btn"
						aria-label="대화 검색"
						title="대화 검색 (Ctrl+K)"
						onClick={() => setSearchOpen(true)}
					>
						<Icon.search size={18} />
					</button>
					{!wide && (
						<button
							type="button"
							className="btn secondary sm pill pinned-btn"
							onClick={() => setSheet("pinned")}
						>
							<Icon.pin size={15} />
							고정 <span className="count-badge amber">{pinned.length}</span>
						</button>
					)}
					</div>
				</div>

				<section className={dragging ? "chat-card card dragging" : "chat-card card"} aria-label="채팅" {...dropProps}>
					{dragging && (
						<div className="drop-hint" aria-hidden="true">
							<Icon.image size={22} />
							여기에 놓으면 사진을 첨부해요
						</div>
					)}
					{!connected && everConnected.current && (
						<div className="conn-banner" role="status">
							{online ? <span className="spinner small" /> : <Icon.wifiOff size={16} />}
							{online
								? "연결이 끊겼어요. 다시 연결하는 중..."
								: "인터넷 연결이 끊겼어요. 연결되면 자동으로 이어집니다."}
						</div>
					)}
					<div className="messages" ref={listRef} onScroll={onScroll}>
						{loaded && messages.some((m) => m.role === "user") && (
							<div className="history-edge">
								{hasMore ? (
									<button
										type="button"
										className="btn secondary sm pill"
										disabled={loadingOlder}
										onClick={() => requestOlder()}
									>
										{loadingOlder ? "불러오는 중..." : "이전 대화 더 보기"}
									</button>
								) : (
									<span>대화의 처음입니다</span>
								)}
							</div>
						)}
						{loaded && messages.length === 0 && (
							<Empty icon={<Icon.message size={20} />}>첫 메시지를 보내 보세요.</Empty>
						)}
						{messages.map((m, i) => (
							<MessageItem
								key={m.id}
								m={m}
								prev={messages[i - 1]}
								mine={m.user === user}
								me={user}
								known={known}
								canDelete={m.user === user || canManage}
								canEdit={canEdit(m)}
								onEdit={() => setEditing(m)}
								onPin={() => togglePin(m)}
								onDelete={() => askDelete(m)}
								onOpenActions={() => setActionFor(m)}
								onOpenPhoto={() => setPhoto(m)}
								onImageLoad={onImageLoad}
							/>
						))}
					</div>
					<Composer
						ref={composerRef}
						user={user}
						users={allUsers}
						online={users}
						connected={connected}
						onSend={sendMessage}
					/>
				</section>
			</div>

			{/* 예전 메모 자리. 새 기능이 정해지면 여기에 넣는다 */}
			{wide && extraCol && (
				<section className="panel card" aria-labelledby="extra-title">
					<div className="panel-head">
						<h2 className="panel-title" id="extra-title">
							<span className="title-icon extra">
								<Icon.plus size={15} />
							</span>
							추가 기능
							<span className="soon-tag">준비 중</span>
						</h2>
					</div>
					<div className="panel-body">
						<div className="slot-placeholder">새 기능이 들어갈 자리예요.</div>
					</div>
				</section>
			)}

			{!wide && sheet === "pinned" && (
				<Modal title="고정된 메시지" variant="left" onClose={() => setSheet(null)}>
					{pinnedList}
				</Modal>
			)}
			{actionFor && (
				<Modal title="메시지" size="sm" onClose={() => setActionFor(null)}>
					<blockquote className="quote">{previewText(actionFor)}</blockquote>
					<div className="action-list">
						{actionFor.image && (
							<button
								type="button"
								className="btn secondary block"
								onClick={() => {
									setPhoto(actionFor);
									setActionFor(null);
								}}
							>
								<Icon.image size={16} />
								사진 크게 보기
							</button>
						)}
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
						{canEdit(actionFor) && (
							<button
								type="button"
								className="btn secondary block"
								onClick={() => {
									setEditing(actionFor);
									setActionFor(null);
								}}
							>
								<Icon.edit size={16} />
								고치기
							</button>
						)}
						{(actionFor.user === user || canManage) && (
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

			{photo?.image && (
				<Modal title={`${photo.user}님의 사진`} size="lg" onClose={() => setPhoto(null)}>
					<div className="photo-view">
						<img src={`/${photo.image}`} alt={photo.content || `${photo.user}님이 보낸 사진`} />
						{photo.content && <p className="photo-caption">{photo.content}</p>}
						<a className="link-btn" href={`/${photo.image}`} target="_blank" rel="noopener">
							새 탭에서 원본 열기
						</a>
					</div>
				</Modal>
			)}

			{editing && (
				<EditModal
					message={editing}
					onSave={(content) => send({ type: "edit", id: editing.id, content })}
					onClose={() => setEditing(null)}
				/>
			)}

			{searchOpen && (
				<SearchModal
					result={searchResult}
					onSearch={(query) => send({ type: "search", query })}
					onPick={(m) => jumpTo(m.id)}
					onClose={() => setSearchOpen(false)}
				/>
			)}

		</div>
	);
}

function MessageItem({
	m,
	prev,
	mine,
	me,
	known,
	canDelete,
	onPin,
	onDelete,
	onOpenActions,
	onOpenPhoto,
	onImageLoad,
	canEdit,
	onEdit,
}: {
	m: ChatMessage;
	prev?: ChatMessage;
	mine: boolean;
	me: string;
	known: Set<string>;
	canDelete: boolean;
	canEdit: boolean;
	onEdit: () => void;
	onPin: () => void;
	onDelete: () => void;
	onOpenActions: () => void;
	onOpenPhoto: () => void;
	onImageLoad: () => void;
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
	const mentioned = !mine && mentionsMe(m.content, me);

	return (
		<div
			id={`msg-${m.id}`}
			className={["msg", mine && "mine", isPinned && "pinned", mentioned && "mentioned"]
				.filter(Boolean)
				.join(" ")}
		>
			{showName && <div className="name">{m.user}</div>}
			{isPinned && (
				<span className="tag pin small">
					<Icon.pin size={12} />
					{m.pinnedBy}님이 고정
				</span>
			)}
			<div className="line">
				<div className="stack">
					{m.image && (
						<button
							type="button"
							className="msg-photo"
							aria-label="사진 크게 보기"
							onClick={() => (isTouch() ? onOpenActions() : onOpenPhoto())}
						>
							<img
								src={`/${m.image}`}
								alt={m.content || `${m.user}님이 보낸 사진`}
								width={m.imageW ?? undefined}
								height={m.imageH ?? undefined}
								loading="lazy"
								onLoad={onImageLoad}
							/>
						</button>
					)}
					{m.content && (
						<div className="bubble" onClick={() => isTouch() && onOpenActions()}>
							{renderWithMentions(m.content, me, known)}
						</div>
					)}
				</div>
				<span className="time">
					{m.editedAt && (
						<span
							className="edited"
							title={`${new Date(m.editedAt).toLocaleString("ko-KR")}에 수정`}
						>
							수정됨
						</span>
					)}
					<time title={new Date(m.createdAt).toLocaleString("ko-KR")}>{formatTime(m.createdAt)}</time>
				</span>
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
					{canEdit && (
						<button type="button" className="tool" aria-label="고치기" title="고치기" onClick={onEdit}>
							<Icon.edit size={14} />
						</button>
					)}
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
						<span className="item-text clamp-3">{previewText(m)}</span>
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
