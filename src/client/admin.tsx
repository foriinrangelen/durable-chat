import React, { useCallback, useEffect, useMemo, useState } from "react";

import type { AdminRoom, AdminUser, Room } from "../shared";
import { api } from "./api";
import { formatDateTime } from "./format";
import { RoomLogo } from "./rooms";
import { Empty, Icon, Modal, Segmented, useConfirm, useToast } from "./ui";

type AdminPageProps = {
	me: string;
	onEnterRoom: (room: Room) => void;
	onManageRoom: (room: Room) => void;
	onRoomDeleted: (id: string) => void;
};

/** 전체 관리자 페이지 (ADMIN_USERS에 적힌 사람만): 계정 관리와 모든 방 관리 */
export function AdminPage(props: AdminPageProps) {
	const [tab, setTab] = useState<"users" | "rooms">("users");
	const [reload, setReload] = useState(0);
	return (
		<section className="admin-page card" aria-label="전체 관리자 페이지">
			<div className="admin-head">
				<Segmented
					label="관리할 것"
					value={tab}
					onChange={setTab}
					options={[
						{ value: "users", label: "계정" },
						{ value: "rooms", label: "방" },
					]}
				/>
				<button
					type="button"
					className="icon-btn"
					aria-label="새로고침"
					title="새로고침"
					onClick={() => setReload((n) => n + 1)}
				>
					<Icon.refresh size={17} />
				</button>
			</div>
			{tab === "users" ? <UsersTab me={props.me} reload={reload} /> : <RoomsTab {...props} reload={reload} />}
		</section>
	);
}

/** 계정 목록, 비밀번호 초기화, 잠금 해제, 계정 삭제 */
function UsersTab({ me, reload }: { me: string; reload: number }) {
	const toast = useToast();
	const confirm = useConfirm();
	const [users, setUsers] = useState<AdminUser[] | null>(null);
	const [loadError, setLoadError] = useState("");
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState<string | null>(null); // 작업 중인 아이디
	const [issued, setIssued] = useState<{ username: string; password: string } | null>(null);

	const load = useCallback(async () => {
		const r = await api<{ users: AdminUser[] }>("/api/admin/users");
		if (r.ok && r.users) {
			setUsers(r.users);
			setLoadError("");
		} else {
			setLoadError(r.error ?? "목록을 불러오지 못했습니다.");
		}
	}, []);

	useEffect(() => {
		load();
	}, [load, reload]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (users ?? []).filter((u) => !q || u.username.toLowerCase().includes(q));
	}, [users, query]);

	const stats = useMemo(() => {
		const list = users ?? [];
		return {
			total: list.length,
			online: list.filter((u) => u.online).length,
			locked: list.filter((u) => u.lockedUntil).length,
		};
	}, [users]);

	const run = async (u: AdminUser, action: "reset" | "delete" | "unlock") => {
		setBusy(u.username);
		const r = await api<{ username: string; password: string }>(`/api/admin/${action}`, {
			username: u.username,
		});
		setBusy(null);
		if (!r.ok) {
			toast({ text: r.error ?? "처리하지 못했습니다.", tone: "error" });
			return;
		}
		if (action === "reset" && r.password) setIssued({ username: u.username, password: r.password });
		if (action === "delete") toast({ text: `${u.username} 계정을 삭제했어요.` });
		if (action === "unlock") toast({ text: `${u.username} 계정의 잠금을 풀었어요.` });
		load();
	};

	const askReset = async (u: AdminUser) => {
		const ok = await confirm({
			title: `${u.username}님의 비밀번호를 초기화할까요?`,
			okText: "초기화",
			body: (
				<>
					임시 비밀번호를 새로 만들고, 이 계정은 <b>모든 기기에서 로그아웃</b>됩니다. 임시 비밀번호는
					다음 화면에서 한 번만 보여 드려요.
				</>
			),
		});
		if (ok) run(u, "reset");
	};

	const askDelete = async (u: AdminUser) => {
		const ok = await confirm({
			title: `${u.username} 계정을 삭제할까요?`,
			okText: "삭제",
			danger: true,
			body: (
				<>
					바로 로그아웃되고 다시 로그인할 수 없습니다. 이 사람이 쓴 메시지는 남아 있고, 이 사람이 만든 방은 관리자만 고칠 수 있게 됩니다.
					되돌릴 수 없어요.
				</>
			),
		});
		if (ok) run(u, "delete");
	};

	return (
		<>
			<div className="admin-body">
				<div className="stats">
					<div className="stat">
						<span className="stat-label">전체 계정</span>
						<span className="stat-value">{stats.total}</span>
					</div>
					<div className="stat">
						<span className="stat-label">지금 접속</span>
						<span className="stat-value green">{stats.online}</span>
					</div>
					<div className="stat">
						<span className="stat-label">잠긴 계정</span>
						<span className={stats.locked ? "stat-value red" : "stat-value"}>{stats.locked}</span>
					</div>
				</div>

				<div className="admin-toolbar">
					<h2 className="panel-title">계정</h2>
					<div className="search-box">
						<Icon.search size={16} />
						<input
							className="search-input"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="아이디 검색"
							aria-label="아이디 검색"
						/>
					</div>
				</div>

				{loadError && (
					<p className="notice error" role="alert">
						<Icon.alert size={16} />
						{loadError}
					</p>
				)}

				{users === null && !loadError ? (
					<div className="center pad">
						<span className="spinner dark" aria-label="불러오는 중" />
					</div>
				) : filtered.length === 0 ? (
					<Empty icon={<Icon.users size={20} />}>
						{query ? "검색한 아이디가 없습니다." : "가입한 계정이 없습니다."}
					</Empty>
				) : (
					<div className="user-table" role="table" aria-label="계정 목록">
						<div className="user-row head" role="row">
							<span role="columnheader">아이디</span>
							<span role="columnheader">가입</span>
							<span role="columnheader">마지막 로그인</span>
							<span role="columnheader">로그인 기기</span>
							<span role="columnheader" className="actions-col">
								관리
							</span>
						</div>
						{filtered.map((u) => {
							const self = u.username.toLowerCase() === me.toLowerCase();
							const working = busy === u.username;
							return (
								<div className="user-row" role="row" key={u.username}>
									<span role="cell" className="user-cell">
										<span
											className={u.online ? "online-dot on" : "online-dot"}
											title={u.online ? "접속 중" : "접속 안 함"}
										/>
										<b className="user-id">{u.username}</b>
										{self && <span className="tag me">나</span>}
										{u.admin && <span className="tag admin">관리자</span>}
										{u.lockedUntil && (
											<span className="tag open" title={`${formatDateTime(u.lockedUntil)}에 풀림`}>
												<Icon.lock size={12} />
												잠김
											</span>
										)}
									</span>
									<span role="cell" className="cell" data-label="가입">
										{formatDateTime(u.createdAt)}
									</span>
									<span role="cell" className="cell" data-label="마지막 로그인">
										{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "기록 없음"}
									</span>
									<span role="cell" className="cell" data-label="로그인 기기">
										{u.sessions}대
									</span>
									<span role="cell" className="actions-col row-actions">
										{u.lockedUntil && (
											<button
												type="button"
												className="btn secondary sm"
												disabled={working}
												onClick={() => run(u, "unlock")}
											>
												<Icon.unlock size={14} />
												잠금 해제
											</button>
										)}
										{!self && (
											<button
												type="button"
												className="btn secondary sm"
												disabled={working}
												onClick={() => askReset(u)}
											>
												<Icon.key size={14} />
												비밀번호 초기화
											</button>
										)}
										{!self && !u.admin && (
											<button
												type="button"
												className="btn danger-outline sm"
												disabled={working}
												onClick={() => askDelete(u)}
											>
												<Icon.trash size={14} />
												삭제
											</button>
										)}
									</span>
								</div>
							);
						})}
					</div>
				)}
				<p className="admin-foot">
					관리자는 <code>wrangler.json</code>의 <code>ADMIN_USERS</code>에 적힌 아이디입니다. 관리자 계정은
					여기서 삭제할 수 없습니다.
				</p>
			</div>

			{issued && <IssuedPassword {...issued} onClose={() => setIssued(null)} />}
		</>
	);
}

/** 모든 방: 들어가기, 방 관리, 삭제 */
function RoomsTab({ onEnterRoom, onManageRoom, onRoomDeleted, reload }: AdminPageProps & { reload: number }) {
	const toast = useToast();
	const confirm = useConfirm();
	const [rooms, setRooms] = useState<AdminRoom[] | null>(null);
	const [loadError, setLoadError] = useState("");
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState<string | null>(null);

	const load = useCallback(async () => {
		const r = await api<{ rooms: AdminRoom[] }>("/api/admin/rooms");
		if (r.ok && r.rooms) {
			setRooms(r.rooms);
			setLoadError("");
		} else setLoadError(r.error ?? "방 목록을 불러오지 못했습니다.");
	}, []);

	useEffect(() => {
		load();
	}, [load, reload]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (rooms ?? []).filter(
			(r) => !q || r.title.toLowerCase().includes(q) || (r.owner ?? "").toLowerCase().includes(q),
		);
	}, [rooms, query]);

	const stats = useMemo(() => {
		const list = rooms ?? [];
		return {
			total: list.length,
			online: new Set(list.flatMap((r) => r.online.map((n) => n.toLowerCase()))).size,
			messages: list.reduce((n, r) => n + r.messages, 0),
		};
	}, [rooms]);

	const remove = async (room: AdminRoom) => {
		const ok = await confirm({
			title: `‘${room.title}’ 방을 삭제할까요?`,
			body: `메시지 ${room.messages}개와 사진이 모두 지워지고 되돌릴 수 없습니다. 지금 방에 있는 사람은 방 목록으로 돌아갑니다.`,
			okText: "삭제",
			danger: true,
		});
		if (!ok) return;
		setBusy(room.id);
		const r = await api(`/api/rooms/${room.id}/delete`, {});
		setBusy(null);
		if (!r.ok) return toast({ text: r.error ?? "삭제하지 못했습니다.", tone: "error" });
		onRoomDeleted(room.id);
		toast({ text: `‘${room.title}’ 방을 삭제했어요.`, icon: <Icon.trash size={16} /> });
		load();
	};

	return (
		<div className="admin-body">
			<div className="stats">
				<div className="stat">
					<span className="stat-label">전체 방</span>
					<span className="stat-value">{stats.total}</span>
				</div>
				<div className="stat">
					<span className="stat-label">지금 접속 (중복 제외)</span>
					<span className="stat-value green">{stats.online}</span>
				</div>
				<div className="stat">
					<span className="stat-label">전체 메시지</span>
					<span className="stat-value">{stats.messages}</span>
				</div>
			</div>

			<div className="admin-toolbar">
				<h2 className="panel-title">방</h2>
				<div className="search-box">
					<Icon.search size={16} />
					<input
						className="search-input"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="방 이름, 만든 사람 검색"
						aria-label="방 검색"
					/>
				</div>
			</div>

			{loadError && (
				<p className="notice error" role="alert">
					<Icon.alert size={16} />
					{loadError}
				</p>
			)}

			{rooms === null && !loadError ? (
				<div className="center pad">
					<span className="spinner dark" aria-label="불러오는 중" />
				</div>
			) : filtered.length === 0 ? (
				<Empty icon={<Icon.grid size={20} />}>{query ? "검색한 방이 없습니다." : "방이 없습니다."}</Empty>
			) : (
				<div className="user-table" role="table" aria-label="방 목록">
					<div className="user-row room-admin-row head" role="row">
						<span role="columnheader">방</span>
						<span role="columnheader">만든 사람</span>
						<span role="columnheader">메시지</span>
						<span role="columnheader">접속</span>
						<span role="columnheader" className="actions-col">
							관리
						</span>
					</div>
					{filtered.map((r) => (
						<div className="user-row room-admin-row" role="row" key={r.id}>
							<span role="cell" className="user-cell">
								<RoomLogo room={r} />
								<span className="room-info">
									<b className="room-name">{r.title}</b>
									<span className="room-meta">{formatDateTime(r.createdAt)}</span>
								</span>
							</span>
							<span role="cell" className="cell" data-label="만든 사람">
								{r.owner ?? "기본 방"}
							</span>
							<span role="cell" className="cell" data-label="메시지">
								{r.messages}개 · 사진 {r.images}
							</span>
							<span role="cell" className="cell" data-label="접속" title={r.online.join(", ")}>
								<span className="online-count">
									<span className={r.online.length ? "online-dot on" : "online-dot"} />
									{r.online.length}명
								</span>
							</span>
							<span role="cell" className="actions-col row-actions">
								<button type="button" className="btn secondary sm" onClick={() => onEnterRoom(r)}>
									<Icon.message size={14} />
									들어가기
								</button>
								<button type="button" className="btn secondary sm" onClick={() => onManageRoom(r)}>
									<Icon.settings size={14} />
									방 관리
								</button>
								<button
									type="button"
									className="btn danger-outline sm"
									disabled={busy === r.id}
									onClick={() => remove(r)}
								>
									<Icon.trash size={14} />
									삭제
								</button>
							</span>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

/** 초기화한 임시 비밀번호를 한 번만 보여 준다 */
function IssuedPassword({
	username,
	password,
	onClose,
}: {
	username: string;
	password: string;
	onClose: () => void;
}) {
	const toast = useToast();
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(password);
			toast({ text: "임시 비밀번호를 복사했어요.", icon: <Icon.check size={16} /> });
		} catch {
			// http 주소에서는 클립보드를 못 쓸 수 있다
			toast({ text: "복사하지 못했어요. 비밀번호를 직접 선택해 복사하세요.", tone: "error" });
		}
	};
	return (
		<Modal
			title="임시 비밀번호"
			size="sm"
			onClose={onClose}
			footer={
				<button type="button" className="btn primary" data-autofocus onClick={onClose}>
					확인
				</button>
			}
		>
			<p className="confirm-body">
				<b>{username}</b>님의 새 임시 비밀번호입니다. 이 창을 닫으면 다시 볼 수 없어요.
			</p>
			<div className="secret-box">
				<code className="secret">{password}</code>
				<button type="button" className="btn secondary sm" onClick={copy}>
					<Icon.copy size={14} />
					복사
				</button>
			</div>
			<p className="notice">
				<Icon.alert size={16} />
				본인에게 직접 전달하고, 로그인한 뒤 메뉴의 '비밀번호 변경'에서 바꾸게 하세요.
			</p>
		</Modal>
	);
}
