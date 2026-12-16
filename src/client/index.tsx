import { createRoot } from "react-dom/client";
import React, { useEffect, useState } from "react";

import { api } from "./api";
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

function App() {
	// undefined: 확인 중, null: 로그아웃 상태
	const [user, setUser] = useState<string | null | undefined>(undefined);

	useEffect(() => {
		api("/api/me").then((r) => setUser(r.ok ? r.username! : null));
	}, []);

	return (
		<div className="shell">
			<Brand />
			<main className={user ? "stage" : "stage stage-auth"}>
				{/* 위쪽 보라색 오로라 배경 */}
				<div className="aurora" aria-hidden="true">
					<span />
					<span />
					<span />
				</div>
				<div className="stage-inner">
					{user === undefined ? (
						<div className="center">
							<span className="spinner" aria-label="불러오는 중" />
						</div>
					) : user === null ? (
						<LoginPage onLogin={setUser} />
					) : (
						<ChatRoom user={user} onLogout={() => setUser(null)} />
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
