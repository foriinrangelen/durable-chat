import { createRoot } from "react-dom/client";
import React, { useCallback, useEffect, useState } from "react";

import { AdminPage } from "./admin";
import { api, type Me } from "./api";
import { LoginPage } from "./auth";
import { ChatRoom } from "./room";
import { ConfirmProvider, ToastProvider } from "./ui";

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
	// undefined: 확인 중, null: 로그아웃 상태
	const [me, setMe] = useState<Me | null | undefined>(undefined);
	// 서버가 연결을 끊어 로그아웃됐을 때 로그인 화면에 보여 줄 이유
	const [notice, setNotice] = useState("");
	const [path, navigate] = usePath();

	useEffect(() => {
		api<Me>("/api/me").then((r) =>
			setMe(r.ok && r.username ? { username: r.username, admin: !!r.admin } : null),
		);
	}, []);

	const onAdminPage = path === "/admin";

	// 관리자가 아니면 관리자 주소로 들어와도 채팅으로
	useEffect(() => {
		if (me && !me.admin && onAdminPage) navigate("/", true);
	}, [me, onAdminPage, navigate]);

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
			<main className={me ? "stage" : "stage stage-auth"}>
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

// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
createRoot(document.getElementById("root")!).render(
	<ToastProvider>
		<ConfirmProvider>
			<App />
		</ConfirmProvider>
	</ToastProvider>,
);
