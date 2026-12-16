import { createRoot } from "react-dom/client";
import React, { useCallback, useEffect, useState } from "react";

import { AdminPage } from "./admin";
import { api, type Me } from "./api";
import { LoginPage } from "./auth";
import { setBaseTitle } from "./notify";
import { ChatRoom } from "./room";
import { RoomBar, RoomListPage } from "./rooms";
import type { Room } from "../shared";
import { ConfirmProvider, Icon, ToastProvider, useToast } from "./ui";

const APP_TITLE = "강의 스태프 채팅";

/**
 * 주소창 경로.
 * "/" 방 목록, "/r/<방 id>" 채팅방, "/admin" 관리자 페이지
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

	const pathRoom = path.match(/^\/r\/([a-z0-9]{1,24})\/?$/)?.[1] ?? null;
	const onAdminPage = path === "/admin";
	// 지금 들어가 있는 방. 관리자 페이지를 보는 동안에도 연결을 유지하려고 따로 기억한다
	const [activeRoom, setActiveRoom] = useState<string | null>(pathRoom);
	const [room, setRoom] = useState<Room | null>(null);

	useEffect(() => {
		if (pathRoom) setActiveRoom(pathRoom);
		else if (!onAdminPage) setActiveRoom(null);
	}, [pathRoom, onAdminPage]);

	const checkMe = useCallback(() => {
		api<Me>("/api/me").then((r) => {
			// 서버에 닿지 않을 때는 로그인 화면 대신 "연결할 수 없음"을 보여 준다 (로그인은 살아 있을 수 있다)
			if (r.offline) setMe((prev) => (prev === undefined || prev === "offline" ? "offline" : prev));
			else setMe(r.ok && r.username ? { username: r.username, admin: !!r.admin } : null);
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

	// 관리자가 아니면 관리자 주소로 들어와도 방 목록으로. 모르는 주소도 방 목록으로
	useEffect(() => {
		if (!signedIn) return;
		if (onAdminPage && !signedIn.admin) navigate("/", true);
		else if (!onAdminPage && !pathRoom && path !== "/") navigate("/", true);
	}, [signedIn, onAdminPage, pathRoom, path, navigate]);

	// 방 정보(맨 위 바의 이름·로고) 불러오기
	useEffect(() => {
		if (!signedIn || !activeRoom) {
			setRoom(null);
			return;
		}
		let alive = true;
		api<{ room: Room }>(`/api/rooms/${activeRoom}`).then((r) => {
			if (!alive) return;
			if (r.ok && r.room) setRoom(r.room);
			else if (r.status === 404) {
				toast({ text: "방을 찾을 수 없어요. 삭제됐을 수 있어요.", tone: "error" });
				navigate("/", true);
			}
		});
		return () => {
			alive = false;
		};
	}, [signedIn?.username, activeRoom]);

	// 탭 제목: 방 안에서는 방 이름
	useEffect(() => {
		setBaseTitle(room && activeRoom && !onAdminPage ? `${room.title} · ${APP_TITLE}` : APP_TITLE);
	}, [room, activeRoom, onAdminPage]);

	const login = (m: Me) => {
		setNotice("");
		setMe(m);
	};
	const logout = useCallback(
		(reason?: string) => {
			setNotice(reason ?? "");
			setMe(null);
			setActiveRoom(null);
			navigate("/", true);
		},
		[navigate],
	);

	const enterRoom = (r: Room) => {
		setRoom(r);
		navigate(`/r/${r.id}`);
	};
	const backToList = () => navigate("/");
	const openAdmin = () => navigate("/admin");
	const closeAdmin = () => navigate(activeRoom ? `/r/${activeRoom}` : "/");

	const inRoom = !!signedIn && !!activeRoom;
	const showRoom = inRoom && !onAdminPage;

	let page: React.ReactNode;
	if (me === undefined) {
		page = (
			<div className="center">
				<span className="spinner" aria-label="불러오는 중" />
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
		page = (
			<>
				{/* 관리자 페이지를 보는 동안에도 채팅 연결은 유지한다 (퇴장 알림이 뜨지 않게) */}
				{inRoom && (
					<div className="view" hidden={!showRoom}>
						<ChatRoom
							key={activeRoom}
							roomId={activeRoom}
							user={me.username}
							admin={me.admin}
							onLogout={logout}
							onRoomChange={setRoom}
							onRoomGone={() => {
								toast({ text: "방이 삭제되어 방 목록으로 돌아왔어요.", icon: <Icon.trash size={16} /> });
								setActiveRoom(null);
								navigate("/", true);
							}}
						/>
					</div>
				)}
				{onAdminPage && me.admin && (
					<div className="view">
						<AdminPage me={me.username} onBack={closeAdmin} />
					</div>
				)}
				{!inRoom && !onAdminPage && (
					<div className="view scroll">
						<RoomListPage me={me} onEnter={enterRoom} onOpenAdmin={openAdmin} onLogout={logout} />
					</div>
				)}
			</>
		);
	}

	// 맨 위 바는 방 안에서만 (로그인·방 목록·관리자 페이지에서는 숨김)
	const centered = !signedIn; // 로그인 화면, 확인 중, 연결 안 됨
	return (
		<div className="shell">
			{showRoom && signedIn && (
				<RoomBar
					room={room}
					me={signedIn}
					onBack={backToList}
					onOpenAdmin={openAdmin}
					onLogout={() => logout()}
				/>
			)}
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
