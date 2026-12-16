/**
 * 클라이언트 진입점 (App).
 *
 * esbuild가 이 파일에서 시작해 public/dist/index.js 로 묶는다 (wrangler.json의 build.command).
 * React 19, UI 라이브러리 없음.
 *
 * 하는 일
 * - 로그인 확인: 처음 열 때 GET /api/me 로 로그인 상태를 묻는다.
 *   401이면 로그인 화면(auth.tsx), 서버에 닿지 않으면 "연결할 수 없음" 화면을 띄우고 5초마다 다시 묻는다.
 * - 화면 전환(라우팅): 라이브러리 없이 history API로 직접 한다 (usePath).
 *     "/"        방 목록 (rooms.tsx RoomListPage)
 *     "/r/:id"   채팅방 (room.tsx ChatRoom)
 *     "/admin"   전체 관리자 페이지 (admin.tsx AdminPage, 관리자만)
 *   그 밖의 주소는 "/" 로 돌린다.
 * - 맨 위 흰 바(TopBar): 화면마다 왼쪽·오른쪽 내용을 바꿔 끼운다.
 * - 방 관리 창(RoomManageModal): 방 목록·채팅방·관리자 페이지 어디서 열어도 같은 창이 뜨도록 App에서 그린다.
 *
 * 주요 state
 * - me: 로그인한 본인 (undefined 확인 중 / null 로그아웃 / "offline" 서버 연결 안 됨)
 * - activeRoom: 채팅 연결을 유지할 방. 관리자 페이지로 가도 지우지 않아서 ChatRoom이 숨겨진 채 남고
 *   소켓 연결(접속자 목록, 입장·퇴장 알림)이 유지된다.
 * - room / canEdit: 맨 위 바에 보일 방 이름·로고와 "방 관리" 버튼을 보일지 (GET /api/rooms/:id)
 * - managing: 열려 있는 방 관리 창의 방 id
 * - roomsVersion: 방 관리 창에서 방을 바꾸거나 지우면 늘린다. 방 목록·관리자 페이지가 이 값을 보고 다시 불러온다.
 *
 * 서버와의 연결
 * - REST: api.ts의 api() 로 /api/... 를 부른다 (이 파일에서는 /api/me, /api/rooms/:id).
 * - 실시간 채팅: room.tsx가 partysocket으로 /parties/chat/:방id 에 WebSocket을 연다.
 *
 * 다른 파일과의 관계
 * - account.tsx: 맨 위 바 오른쪽 사용자 메뉴(UserMenu)와 버튼(BarButton)
 * - rooms.tsx: 맨 위 바 조각들, 방 목록, 방 관리 창
 * - notify.ts: 탭 제목(setBaseTitle)
 * - ui.tsx: 알림(ToastProvider)·확인 창(ConfirmProvider)을 맨 바깥에서 감싼다
 */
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

/** 방 밖에서 쓰는 탭 제목. 방 안에서는 "방 이름 · 강의 스태프 채팅" */
const APP_TITLE = "강의 스태프 채팅";
/** 채팅방 주소 "/r/<방 id>". id 모양은 shared.ts의 ROOM_ID_RE와 같다 */
const ROOM_PATH = /^\/r\/([a-z0-9]{1,24})\/?$/;

/**
 * 주소창 경로.
 * "/" 방 목록, "/r/<방 id>" 채팅방, "/admin" 전체 관리자 페이지. 방 관리는 창(모달)으로 연다.
 *
 * 라우터 라이브러리 대신 history.pushState와 popstate(뒤로/앞으로 가기)만으로 경로를 state에 맞춘다.
 * 돌려주는 navigate(to, replace)는 replace가 true면 방문 기록을 남기지 않는다 (잘못된 주소를 고칠 때).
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

/**
 * 앱 전체. 로그인 상태와 주소에 따라 맨 위 바(bar)와 본문(page)을 골라 그린다.
 * 자세한 구조는 파일 맨 위 설명 참고.
 */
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
	// 맨 위 바에 보일 방 정보. 소켓의 "room" 메시지나 방 관리 창 저장으로도 바뀐다
	const [room, setRoom] = useState<Room | null>(null);
	// 이 방을 관리할 수 있는지 (방을 만든 사람 또는 전체 관리자). "방 관리" 버튼을 보일지
	const [canEdit, setCanEdit] = useState(false);

	// 주소가 바뀌면 연결할 방을 맞춘다. 관리자 페이지로 갈 때만은 그대로 둬서 채팅 연결을 유지한다
	useEffect(() => {
		if (pathRoom) setActiveRoom(pathRoom);
		else if (!onAdminPage) setActiveRoom(null);
	}, [pathRoom, onAdminPage]);

	/** 로그인 상태 확인 (GET /api/me). 처음 열 때와 연결이 안 되는 동안 다시 시도할 때 부른다 */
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

	// 로그인돼 있으면 Me, 아니면(확인 중·로그아웃·연결 안 됨) null
	const signedIn = me && me !== "offline" ? me : null;

	// 전체 관리자가 아니면 관리자 주소로 들어와도 방 목록으로. 모르는 주소도 방 목록으로
	useEffect(() => {
		if (!signedIn) return;
		if (onAdminPage && !signedIn.admin) navigate("/", true);
		else if (!onAdminPage && !pathRoom && path !== "/") navigate("/", true);
	}, [signedIn, onAdminPage, pathRoom, path, navigate]);

	// 방 정보(맨 위 바의 이름·로고, 관리 권한) 불러오기.
	// 아이디(username)와 방이 바뀔 때만 다시 부른다 (signedIn 객체는 렌더마다 같지 않을 수 있어 이름으로 비교).
	// alive: 응답이 오기 전에 다른 방으로 옮겼으면 늦게 온 응답을 버린다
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

	/** 로그인 화면에서 로그인·가입에 성공했을 때 */
	const login = (m: Me) => {
		setNotice("");
		setMe(m);
	};
	/**
	 * 로그아웃 상태로 바꾸고 방 목록 주소로 돌린다.
	 * reason: 서버가 연결을 끊은 이유(세션 만료, 계정 삭제 등). 로그인 화면에 보여 준다.
	 * 서버에 로그아웃 요청을 보내는 것은 account.tsx의 사용자 메뉴가 한다
	 */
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

	/**
	 * 방이 사라졌을 때: 그 방을 보고 있었으면 방 목록으로.
	 * 주소는 state(path)가 아니라 location에서 직접 읽는다. 소켓 이벤트처럼 오래된 렌더의 함수에서
	 * 불려도 지금 주소를 기준으로 판단하려고.
	 * message가 있으면 알림으로 보여 준다 (남이 지웠을 때만)
	 */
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
	// 내가 방 관리 화면에서 지웠을 때는 "방이 삭제됐어요" 알림을 한 번만.
	// 삭제 요청 직전에 방 id를 적어 두면, 서버가 채팅 연결을 끊을 때(onRoomGone) 내가 지운 방인지 알 수 있다.
	// 소켓 종료와 삭제 응답 중 어느 쪽이 먼저 올지 몰라 렌더와 상관없이 바로 읽히는 ref로 둔다
	const deletedByMe = useRef<string | null>(null);

	/** 방 목록·관리자 페이지에서 방 들어가기. 방 정보를 미리 넣어 맨 위 바가 바로 보이게 한다 */
	const enterRoom = (r: Room) => {
		setRoom(r);
		navigate(`/r/${r.id}`);
	};
	const openAdmin = () => navigate("/admin");

	// inRoom: 채팅방을 붙여 둘지(연결 유지), showChat: 지금 화면에 보일지 (관리자 페이지에서는 숨김)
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
		// 맨 위 바: 관리자 페이지 / 채팅방 / 방 목록 세 가지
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
				{/* key={activeRoom}: 방을 옮기면 ChatRoom을 새로 만들어 이전 방의 state와 소켓을 버린다 */}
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
				{/* 방 관리 창. 어느 화면에서 열어도 여기서 그린다. 저장·삭제 뒤 roomsVersion을 늘려 목록을 새로 */}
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

// index.html의 <div id="root">에 앱을 붙인다. 알림·확인 창 Provider가 맨 바깥이라 어느 화면에서나 쓸 수 있다
// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
createRoot(document.getElementById("root")!).render(
	<ToastProvider>
		<ConfirmProvider>
			<App />
		</ConfirmProvider>
	</ToastProvider>,
);
