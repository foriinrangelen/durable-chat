import { createRoot } from "react-dom/client";
import React, { useCallback, useEffect, useState } from "react";

import { AdminPage } from "./admin";
import { api, type Me } from "./api";
import { LoginPage } from "./auth";
import { ChatRoom } from "./room";
import { ConfirmProvider, Icon, ToastProvider } from "./ui";

function Brand() {
	return (
		<header className="topbar">
			<div className="topbar-inner">
				<img src="/logo.webp" alt="삼성물산" className="brand-logo" />
				<span className="brand-divider" aria-hidden="true" />
				<span className="brand-text">건설부문 평택AX강의</span>
			</div>
		</header>
	);
}

/** 주소창 경로. "/"는 채팅, "/admin"은 관리자 페이지 */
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
	// undefined: 확인 중, null: 로그아웃 상태, "offline": 서버에 연결할 수 없음
	const [me, setMe] = useState<Me | null | undefined | "offline">(undefined);
	// 서버가 연결을 끊어 로그아웃됐을 때 로그인 화면에 보여 줄 이유
	const [notice, setNotice] = useState("");
	const [path, navigate] = usePath();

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

	const onAdminPage = path === "/admin";

	// 관리자가 아니면 관리자 주소로 들어와도 채팅으로
	useEffect(() => {
		if (me && me !== "offline" && !me.admin && onAdminPage) navigate("/", true);
	}, [me, onAdminPage, navigate]);
	const signedIn = me && me !== "offline" ? me : null;

	const login = (m: Me) => {
		setNotice("");
		setMe(m);
	};
	const logout = (reason?: string) => {
		setNotice(reason ?? "");
		setMe(null);
	};

	return (
		<div className="shell">
			<Brand />
			<main className={signedIn ? "stage" : "stage stage-auth"}>
				{/* 위쪽 보라색 오로라 배경 */}
				<div className="aurora" aria-hidden="true">
					<span />
					<span />
					<span />
				</div>
				<div className="stage-inner">
					{me === undefined ? (
						<div className="center">
							<span className="spinner" aria-label="불러오는 중" />
						</div>
					) : me === "offline" ? (
						<div className="auth-card card offline-card" role="status">
							<span className="offline-icon">
								<Icon.wifiOff size={24} />
							</span>
							<h1 className="auth-title">서버에 연결할 수 없어요</h1>
							<p className="field-help">
								인터넷 연결을 확인해 주세요. 연결되면 자동으로 다시 들어갑니다.
							</p>
							<button type="button" className="btn primary block" onClick={checkMe}>
								<Icon.refresh size={16} />
								다시 시도
							</button>
						</div>
					) : me === null ? (
						<LoginPage onLogin={login} notice={notice} />
					) : (
						<>
							{/* 관리자 페이지를 보는 동안에도 채팅 연결은 유지한다 (퇴장 알림이 뜨지 않게) */}
							<div className="view" hidden={onAdminPage}>
								<ChatRoom
									user={me.username}
									admin={me.admin}
									onLogout={logout}
									onOpenAdmin={() => navigate("/admin")}
								/>
							</div>
							{onAdminPage && me.admin && (
								<div className="view">
									<AdminPage me={me.username} onBack={() => navigate("/")} />
								</div>
							)}
						</>
					)}
				</div>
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
