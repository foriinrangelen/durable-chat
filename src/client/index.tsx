import { createRoot } from "react-dom/client";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { BarButton, UserMenu } from "./account";
import { AdminPage } from "./admin";
import { api, type Me } from "./api";
import { LoginPage } from "./auth";
import { setBaseTitle } from "./notify";
import { ChatRoom } from "./room";
import { BackButton, PageTitle, RoomBrand, RoomListPage, RoomManageModal, TopBar } from "./rooms";
import type { Room } from "../shared";
import { ConfirmProvider, Icon, ToastProvider, useToast } from "./ui";

const APP_TITLE = "강의 스태프 채팅";
const ROOM_PATH = /^\/r\/([a-z0-9]{1,24})\/?$/;

/**
 * 주소창 경로.
 * "/" 방 목록, "/r/<방 id>" 채팅방, "/admin" 전체 관리자 페이지. 방 관리는 창(모달)으로 연다
 */
function usePath() {
	const [path, setPath] = useState(location.pathname);
	useEffect(() => {
		const onPop = () => setPath(location.pathname);
		window.addEventListener("popstate", onPop);
		return () => window.removeEventListener("popstate", onPop);
	}, []);
	const navigate = useCallback((to: string, replace = false) => {
		if (to === location.pathname) return;
		if (replace) history.replaceState(null, "", to);
		else history.pushState(null, "", to);
		setPath(to);
	}, []);
	return [path, navigate] as const;
}

function App() {
	const toast = useToast();
	// undefined: 확인 중, null: 로그아웃 상태, "offline": 서버에 연결할 수 없음
	const [me, setMe] = useState<Me | null | undefined | "offline">(undefined);
	// 서버가 연결을 끊어 로그아웃됐을 때 로그인 화면에 보여 줄 이유
	const [notice, setNotice] = useState("");
	const [path, navigate] = usePath();

	const roomMatch = path.match(ROOM_PATH);
	const pathRoom = roomMatch?.[1] ?? null;
	const onAdminPage = path === "/admin";
	// 지금 들어가 있는 방. 관리 화면을 보는 동안에도 채팅 연결을 유지하려고 따로 기억한다
	const [activeRoom, setActiveRoom] = useState<string | null>(pathRoom);
	// 열려 있는 방 관리 창의 방 id
	const [managing, setManaging] = useState<string | null>(null);
	// 방 관리 창에서 바꾸거나 지우면 늘려서 방 목록·관리자 페이지를 새로 불러오게
	const [roomsVersion, setRoomsVersion] = useState(0);
	const [room, setRoom] = useState<Room | null>(null);
	const [canEdit, setCanEdit] = useState(false);

	useEffect(() => {
		if (pathRoom) setActiveRoom(pathRoom);
		else if (!onAdminPage) setActiveRoom(null);
	}, [pathRoom, onAdminPage]);

	const checkMe = useCallback(() => {
		api<Me>("/api/me").then((r) => {
			if (r.ok && r.username) setMe({ username: r.username, admin: !!r.admin });
			// 로그인이 정말 끝났을 때(401)만 로그인 화면으로
			else if (r.status === 401) setMe(null);
			// 서버에 닿지 않거나 서버가 잠깐 오류를 낼 때(배포 중 등)는 로그인이 살아 있을 수 있다:
			// 처음이면 "연결할 수 없음", 이미 들어와 있으면 그대로 둔다
			else setMe((prev) => (prev === undefined || prev === "offline" ? "offline" : prev));
		});
	}, []);

	useEffect(checkMe, [checkMe]);

	// 연결할 수 없는 동안 5초마다, 그리고 네트워크가 돌아오면 바로 다시 확인
	useEffect(() => {
		if (me !== "offline") return;
		const timer = setInterval(checkMe, 5000);
		window.addEventListener("online", checkMe);
		return () => {
			clearInterval(timer);
			window.removeEventListener("online", checkMe);
		};
	}, [me, checkMe]);

	const signedIn = me && me !== "offline" ? me : null;

	// 전체 관리자가 아니면 관리자 주소로 들어와도 방 목록으로. 모르는 주소도 방 목록으로
	useEffect(() => {
		if (!signedIn) return;
		if (onAdminPage && !signedIn.admin) navigate("/", true);
		else if (!onAdminPage && !pathRoom && path !== "/") navigate("/", true);
	}, [signedIn, onAdminPage, pathRoom, path, navigate]);

	// 방 정보(맨 위 바의 이름·로고, 관리 권한) 불러오기
	useEffect(() => {
		setCanEdit(false);
		if (!signedIn || !activeRoom) {
			setRoom(null);
			return;
		}
		let alive = true;
		api<{ room: Room; canEdit: boolean }>(`/api/rooms/${activeRoom}`).then((r) => {
			if (!alive) return;
			if (r.ok && r.room) {
				setRoom(r.room);
				setCanEdit(!!r.canEdit);
			} else if (r.status === 404) {
				toast({ text: "방을 찾을 수 없어요. 삭제됐을 수 있어요.", tone: "error" });
				setActiveRoom(null);
				navigate("/", true);
			}
		});
		return () => {
			alive = false;
		};
	}, [signedIn?.username, activeRoom]);

	// 탭 제목: 방 안에서는 방 이름
	useEffect(() => {
		setBaseTitle(room && pathRoom ? `${room.title} · ${APP_TITLE}` : APP_TITLE);
	}, [room, pathRoom]);

	const login = (m: Me) => {
		setNotice("");
		setMe(m);
	};
	const logout = useCallback(
		(reason?: string) => {
			setNotice(reason ?? "");
			setMe(null);
			setActiveRoom(null);
			setManaging(null);
			navigate("/", true);
		},
		[navigate],
	);

	/** 방이 사라졌을 때: 그 방을 보고 있었으면 방 목록으로 */
	const leaveRoom = useCallback(
		(id: string, message?: string) => {
			setActiveRoom((cur) => (cur === id ? null : cur));
			const m = location.pathname.match(ROOM_PATH);
			if (m && m[1] === id) {
				if (message) toast({ text: message, icon: <Icon.trash size={16} /> });
				navigate("/", true);
			}
		},
		[navigate, toast],
	);
	// 내가 방 관리 화면에서 지웠을 때는 "방이 삭제됐어요" 알림을 한 번만
	const deletedByMe = useRef<string | null>(null);

	const enterRoom = (r: Room) => {
		setRoom(r);
		navigate(`/r/${r.id}`);
	};
	const openAdmin = () => navigate("/admin");

	const inRoom = !!signedIn && !!activeRoom;
	const showChat = inRoom && !!pathRoom;

	const userMenu = signedIn && (
		<UserMenu
			user={signedIn.username}
			admin={signedIn.admin}
			onLogout={() => logout()}
			onOpenAdmin={openAdmin}
		/>
	);

	// 맨 위 흰 바는 모든 화면에. 방 이름·로고는 방 안에서만
	// 로그인 전(로그인 화면, 확인 중, 연결 안 됨)에는 맨 위 바가 없다
	let bar: React.ReactNode = null;
	let page: React.ReactNode;
	if (me === undefined) {
		page = (
			<div className="center">
				<span className="spinner dark" aria-label="불러오는 중" />
			</div>
		);
	} else if (me === "offline") {
		page = (
			<div className="auth-card card offline-card" role="status">
				<span className="offline-icon">
					<Icon.wifiOff size={24} />
				</span>
				<h1 className="auth-title">서버에 연결할 수 없어요</h1>
				<p className="field-help">인터넷 연결을 확인해 주세요. 연결되면 자동으로 다시 들어갑니다.</p>
				<button type="button" className="btn primary block" onClick={checkMe}>
					<Icon.refresh size={16} />
					다시 시도
				</button>
			</div>
		);
	} else if (me === null) {
		page = <LoginPage onLogin={login} notice={notice} />;
	} else {
		if (onAdminPage) {
			bar = (
				<TopBar
					left={
						<>
							<BackButton
								label="돌아가기"
								onClick={() => navigate(activeRoom ? `/r/${activeRoom}` : "/")}
							/>
							<PageTitle icon={<Icon.shield size={16} />}>전체 관리자 페이지</PageTitle>
						</>
					}
					right={userMenu}
				/>
			);
		} else if (pathRoom) {
			bar = (
				<TopBar
					left={
						<>
							<BackButton label="방 목록" onClick={() => navigate("/")} />
							<RoomBrand room={room} />
						</>
					}
					right={
						<>
							{canEdit && (
								<BarButton
									icon={<Icon.settings size={15} />}
									label="방 관리"
									onClick={() => setManaging(pathRoom)}
								/>
							)}
							{userMenu}
						</>
					}
				/>
			);
		} else {
			bar = (
				<TopBar
					left={<PageTitle icon={<Icon.grid size={16} />}>채팅방</PageTitle>}
					right={
						<>
							{me.admin && (
								<BarButton icon={<Icon.shield size={15} />} label="전체 관리자 페이지" onClick={openAdmin} />
							)}
							{userMenu}
						</>
					}
				/>
			);
		}

		page = (
			<>
				{/* 관리 화면을 보는 동안에도 채팅 연결은 유지한다 (퇴장 알림이 뜨지 않게) */}
				{inRoom && (
					<div className="view" hidden={!showChat}>
						<ChatRoom
							key={activeRoom}
							roomId={activeRoom}
							user={me.username}
							admin={me.admin}
							visible={showChat}
							onLogout={logout}
							onRoomChange={setRoom}
							onRoomGone={() => {
								const mine = deletedByMe.current === activeRoom;
								deletedByMe.current = null;
								leaveRoom(activeRoom, mine ? undefined : "방이 삭제되어 방 목록으로 돌아왔어요.");
							}}
						/>
					</div>
				)}
				{onAdminPage && me.admin && (
					<div className="view scroll">
						<AdminPage
							me={me.username}
							onEnterRoom={enterRoom}
							onManageRoom={(r) => setManaging(r.id)}
							reloadKey={roomsVersion}
							onRoomDeleting={(id) => {
								deletedByMe.current = id;
							}}
							onRoomDeleted={(id) => {
								setActiveRoom((cur) => (cur === id ? null : cur));
							}}
						/>
					</div>
				)}
				{!pathRoom && !onAdminPage && (
					<div className="view scroll">
						<RoomListPage
							me={me}
							onEnter={enterRoom}
							onManage={(r) => setManaging(r.id)}
							onLogout={logout}
							reloadKey={roomsVersion}
						/>
					</div>
				)}
				{managing && (
					<RoomManageModal
						key={managing}
						roomId={managing}
						onClose={() => setManaging(null)}
						onRoomChange={(r) => {
							if (r.id === activeRoom) setRoom(r);
							setRoomsVersion((n) => n + 1);
						}}
						onGone={(message, missing) => {
							toast({ text: message, tone: "error" });
							setManaging(null);
							if (missing) leaveRoom(managing);
							setRoomsVersion((n) => n + 1);
						}}
						onDeleting={(id) => {
							deletedByMe.current = id;
						}}
						onDeleted={(r) => {
							setManaging(null);
							toast({ text: `‘${r.title}’ 방을 삭제했어요.`, icon: <Icon.trash size={16} /> });
							leaveRoom(r.id);
							setRoomsVersion((n) => n + 1);
						}}
					/>
				)}
			</>
		);
	}

	const centered = !signedIn; // 로그인 화면, 확인 중, 연결 안 됨
	return (
		<div className="shell">
			{bar}
			<main className={centered ? "stage stage-auth" : "stage"}>
				{/* 위쪽 보라색 오로라 배경 */}
				<div className="aurora" aria-hidden="true">
					<span />
					<span />
					<span />
				</div>
				<div className="stage-inner">{page}</div>
			</main>
		</div>
	);
}

// 홈 화면 추가(PWA)와 알림용. http 주소(내부망 IP)에서는 브라우저가 막으므로 조용히 건너뛴다.
if ("serviceWorker" in navigator && window.isSecureContext) {
	window.addEventListener("load", () => {
		navigator.serviceWorker.register("/sw.js").catch(() => {});
	});
}

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
createRoot(document.getElementById("root")!).render(
	<ToastProvider>
		<ConfirmProvider>
			<App />
		</ConfirmProvider>
	</ToastProvider>,
);
