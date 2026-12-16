/**
 * 전체 관리자 페이지 ("/admin"). wrangler.json의 ADMIN_USERS에 적힌 아이디만 들어온다
 * (index.tsx가 화면을 막고, 서버도 /api/admin/* 마다 다시 확인한다).
 *
 * 화면: 왼쪽 메뉴 + 오른쪽 본문. 메뉴는 세 가지
 * - 대시보드(Dashboard): 숫자 카드(KPI), 최근 14일 메시지 막대그래프, 방별 메시지, 지금 접속 중, 최근 로그인·가입
 * - 계정(UsersTab): 계정 목록·검색, 잠금 해제, 비밀번호 초기화(임시 비밀번호를 한 번만 보여 줌), 계정 삭제
 * - 방(RoomsTab): 모든 방 목록·검색, 들어가기, 방 관리 창 열기, 삭제
 *
 * 서버 API (server/index.ts handleAdmin. 관리자 판정은 server/admin.ts isAdmin)
 * - GET  /api/admin/dashboard?tz=<분>  대시보드 데이터. tz는 getTimezoneOffset() 값으로, 날짜별 집계를 보는 사람 시간대의 0시로 끊는다
 * - GET  /api/admin/users              계정 목록
 * - GET  /api/admin/rooms              방 목록 (메시지·사진 수, 접속자 포함)
 * - POST /api/admin/reset | delete | unlock  { username }  비밀번호 초기화 / 계정 삭제 / 잠금 해제
 * - POST /api/rooms/:id/delete         방 삭제 (방 관리 창과 같은 API)
 *
 * 다른 파일과의 관계
 * - index.tsx(App)가 띄운다. 방 들어가기·방 관리 창 열기·방 삭제 알림은 props 콜백으로 App에 맡긴다.
 * - 방 관리 창은 rooms.tsx의 RoomManageModal을 App이 그린다. 거기서 바꾸면 reloadKey가 늘어 여기 목록도 새로 부른다.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";

import type { AdminDashboard, AdminRoom, AdminUser, DailyCount, Room } from "../shared";
import { api } from "./api";
import { formatDateTime, formatTime } from "./format";
import { RoomLogo } from "./rooms";
import { Empty, Icon, Modal, useConfirm, useToast } from "./ui";

/** App이 넘겨 주는 props. 대시보드·방 탭에도 그대로 넘긴다 */
type AdminPageProps = {
	/** 로그인한 본인 아이디 (계정 목록에서 "나" 표시, 자기 계정은 지울 수 없게) */
	me: string;
	/** 방 들어가기 */
	onEnterRoom: (room: Room) => void;
	/** 방 관리 창 열기 */
	onManageRoom: (room: Room) => void;
	/** 방 탭에서 방을 지웠음 (그 방에 연결돼 있었으면 App이 연결을 끊는다) */
	onRoomDeleted: (id: string) => void;
	/** 삭제 요청 직전(id)과 실패했을 때(null) */
	onRoomDeleting: (id: string | null) => void;
	/** 방 관리 창에서 바꾸거나 지우면 늘어난다 */
	reloadKey: number;
};

/** 왼쪽 메뉴에서 고른 화면 */
type View = "dashboard" | "users" | "rooms";

/** 왼쪽 메뉴 항목: 이름, 본문 위 설명, 아이콘 */
const VIEWS: { id: View; label: string; help: string; icon: React.ReactNode }[] = [
	{ id: "dashboard", label: "대시보드", help: "계정·방·메시지를 한눈에 봅니다.", icon: <Icon.grid size={17} /> },
	{
		id: "users",
		label: "계정",
		help: "잠금 해제, 비밀번호 초기화, 계정 삭제를 합니다.",
		icon: <Icon.users size={17} />,
	},
	{ id: "rooms", label: "방", help: "모든 방을 보고 관리하거나 지웁니다.", icon: <Icon.message size={17} /> },
];

/** 전체 관리자 페이지 (ADMIN_USERS에 적힌 사람만): 왼쪽 메뉴 + 대시보드 / 계정 / 방 */
export function AdminPage(props: AdminPageProps) {
	const [view, setView] = useState<View>("dashboard");
	const [reload, setReload] = useState(0); // 새로고침 버튼을 누를 때마다 늘린다
	const current = VIEWS.find((v) => v.id === view)!;
	// 새로고침 버튼과 App의 reloadKey(방 관리 창에서 바꿈) 둘 중 하나만 바뀌어도 값이 바뀌어 다시 불러온다
	const reloadAll = reload + props.reloadKey;

	return (
		<div className="admin-layout">
			<nav className="admin-nav card" aria-label="관리 메뉴">
				{VIEWS.map((v) => (
					<button
						key={v.id}
						type="button"
						className={v.id === view ? "admin-nav-item on" : "admin-nav-item"}
						aria-current={v.id === view ? "page" : undefined}
						onClick={() => setView(v.id)}
					>
						{v.icon}
						{v.label}
					</button>
				))}
			</nav>

			<section className="admin-page card" aria-labelledby="admin-view-title">
				<div className="admin-head">
					<div className="admin-head-text">
						<h2 className="admin-view-title" id="admin-view-title">
							{current.label}
						</h2>
						<p className="field-help">{current.help}</p>
					</div>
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
				{view === "dashboard" && <Dashboard {...props} reload={reloadAll} onGo={setView} />}
				{view === "users" && <UsersTab me={props.me} reload={reloadAll} />}
				{view === "rooms" && <RoomsTab {...props} reload={reloadAll} />}
			</section>
		</div>
	);
}

// ---------- 대시보드 ----------

const DAY_MS = 86_400_000;
/** "12/15" 모양의 짧은 날짜 (그래프 눈금용) */
const shortDate = (ts: number) => {
	const d = new Date(ts);
	return `${d.getMonth() + 1}/${d.getDate()}`;
};

/**
 * 대시보드. 30초마다 새로 불러온다.
 * props: onManageRoom(방별 막대를 누르면 방 관리 창), onGo(카드의 "모든 계정"·"모든 방"으로 다른 탭 열기),
 * reload(바뀌면 바로 다시 불러오기)
 */
function Dashboard({
	onManageRoom,
	onGo,
	reload,
}: AdminPageProps & { reload: number; onGo: (v: View) => void }) {
	const [data, setData] = useState<AdminDashboard | null>(null);
	const [error, setError] = useState("");

	/** 대시보드 데이터 불러오기. tz를 보내 "오늘"을 보는 사람 시간대로 맞춘다 */
	const load = useCallback(async () => {
		const r = await api<AdminDashboard>(`/api/admin/dashboard?tz=${new Date().getTimezoneOffset()}`);
		if (r.ok && r.users && r.rooms && r.daily) {
			setData({ users: r.users, rooms: r.rooms, daily: r.daily });
			setError("");
		} else setError(r.error ?? "대시보드를 불러오지 못했습니다.");
	}, []);

	// 30초마다 새로
	useEffect(() => {
		load();
		const timer = setInterval(load, 30_000);
		return () => clearInterval(timer);
	}, [load, reload]);

	// 숫자 카드에 쓸 값. "이번 주"는 지금부터 7일 전까지, 오늘·어제는 daily 배열의 마지막 두 칸(마지막이 오늘)
	const kpi = useMemo(() => {
		if (!data) return null;
		const weekAgo = Date.now() - 7 * DAY_MS;
		const today = data.daily[data.daily.length - 1]?.count ?? 0;
		const yesterday = data.daily[data.daily.length - 2]?.count ?? 0;
		return {
			users: data.users.length,
			newUsers: data.users.filter((u) => u.createdAt >= weekAgo).length,
			online: data.users.filter((u) => u.online).length,
			busyRooms: data.rooms.filter((r) => r.online.length > 0).length,
			rooms: data.rooms.length,
			newRooms: data.rooms.filter((r) => r.createdAt >= weekAgo).length,
			today,
			yesterday,
			locked: data.users.filter((u) => u.lockedUntil).length,
		};
	}, [data]);

	if (!data || !kpi) {
		return (
			<div className="admin-body">
				{error ? (
					<p className="notice error" role="alert">
						<Icon.alert size={16} />
						{error}
					</p>
				) : (
					<div className="center pad">
						<span className="spinner dark" aria-label="불러오는 중" />
					</div>
				)}
			</div>
		);
	}

	// 카드별 목록 (sort가 원래 배열을 바꾸지 않게 복사해서 정렬)
	const recentLogins = [...data.users]
		.filter((u) => u.lastLoginAt)
		.sort((a, b) => b.lastLoginAt! - a.lastLoginAt!)
		.slice(0, 5);
	const recentSignups = [...data.users].sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
	const roomsByMessages = [...data.rooms].sort((a, b) => b.messages - a.messages).slice(0, 6);
	const liveRooms = data.rooms.filter((r) => r.online.length > 0);
	const diff = kpi.today - kpi.yesterday;

	return (
		<div className="admin-body dashboard">
			<div className="kpis">
				<Kpi label="전체 계정" value={kpi.users} sub={`이번 주 새 가입 ${kpi.newUsers}명`} />
				<Kpi
					label="지금 접속"
					value={kpi.online}
					tone="green"
					sub={kpi.online ? `방 ${kpi.busyRooms}곳에서` : "접속한 사람 없음"}
				/>
				<Kpi label="방" value={kpi.rooms} sub={`이번 주 새 방 ${kpi.newRooms}개`} />
				<Kpi
					label="오늘 메시지"
					value={kpi.today}
					sub={diff === 0 ? "어제와 같음" : `어제보다 ${Math.abs(diff)}개 ${diff > 0 ? "많음" : "적음"}`}
				/>
				<Kpi
					label="잠긴 계정"
					value={kpi.locked}
					tone={kpi.locked ? "red" : undefined}
					sub={kpi.locked ? "계정 화면에서 풀 수 있어요" : "없음"}
					onClick={kpi.locked ? () => onGo("users") : undefined}
				/>
			</div>

			<div className="dash-grid">
				<div className="dash-card wide">
					<div className="dash-card-head">
						<h3 className="panel-title">최근 14일 메시지</h3>
						<span className="room-meta">
							합계 {data.daily.reduce((n, d) => n + d.count, 0)}개
						</span>
					</div>
					<DailyChart daily={data.daily} />
				</div>

				<div className="dash-card">
					<div className="dash-card-head">
						<h3 className="panel-title">방별 메시지</h3>
						<button type="button" className="link-btn" onClick={() => onGo("rooms")}>
							모든 방
						</button>
					</div>
					<RoomBars rooms={roomsByMessages} onManage={onManageRoom} />
				</div>

				<div className="dash-card">
					<div className="dash-card-head">
						<h3 className="panel-title">지금 접속 중</h3>
						<span className="room-meta">{kpi.online}명</span>
					</div>
					{liveRooms.length === 0 ? (
						<p className="dash-empty">지금 접속한 사람이 없어요.</p>
					) : (
						<ul className="live-rooms">
							{liveRooms.map((r) => (
								<li key={r.id}>
									<span className="live-room-name">{r.title}</span>
									<span className="people">
										{r.online.map((n) => (
											<span key={n} className="person sm">
												<span className="online-dot on" />
												{n}
											</span>
										))}
									</span>
								</li>
							))}
						</ul>
					)}
				</div>

				<div className="dash-card">
					<div className="dash-card-head">
						<h3 className="panel-title">최근 로그인</h3>
						<button type="button" className="link-btn" onClick={() => onGo("users")}>
							모든 계정
						</button>
					</div>
					<PeopleList
						users={recentLogins}
						when={(u) => formatTime(u.lastLoginAt!)}
						empty="아직 로그인 기록이 없어요."
					/>
				</div>

				<div className="dash-card">
					<div className="dash-card-head">
						<h3 className="panel-title">새로 가입</h3>
						<button type="button" className="link-btn" onClick={() => onGo("users")}>
							모든 계정
						</button>
					</div>
					<PeopleList users={recentSignups} when={(u) => formatTime(u.createdAt)} empty="가입한 계정이 없어요." />
				</div>
			</div>
		</div>
	);
}

/**
 * 숫자 카드 하나. label 제목, value 큰 숫자, sub 아래 설명, tone 숫자 색.
 * onClick이 있으면 눌러서 이동할 수 있는 버튼으로 그린다 (예: 잠긴 계정 → 계정 탭)
 */
function Kpi({
	label,
	value,
	sub,
	tone,
	onClick,
}: {
	label: string;
	value: number;
	sub: string;
	tone?: "green" | "red";
	onClick?: () => void;
}) {
	const body = (
		<>
			<span className="stat-label">{label}</span>
			<span className={tone ? `stat-value ${tone}` : "stat-value"}>{value.toLocaleString("ko-KR")}</span>
			<span className="kpi-sub">{sub}</span>
		</>
	);
	return onClick ? (
		<button type="button" className="stat kpi clickable" onClick={onClick}>
			{body}
		</button>
	) : (
		<div className="stat kpi">{body}</div>
	);
}

/** 날짜별 메시지 막대그래프. 막대에 마우스를 올리면 날짜와 개수 */
function DailyChart({ daily }: { daily: DailyCount[] }) {
	const max = Math.max(...daily.map((d) => d.count), 0);
	// 눈금: 0, 중간, 위 (보기 좋은 수로)
	// step은 max/2의 자릿수(1, 10, 100…). 위 눈금(top)은 max 이상인 step의 짝수 배라 중간 눈금도 딱 떨어진다.
	// 예: max 25 → step 10 → top 40, 중간 20. 메시지가 거의 없어도 최소 4까지는 그린다
	const step = max <= 4 ? 1 : Math.pow(10, Math.floor(Math.log10(max / 2)));
	const top = Math.max(Math.ceil(max / step / 2) * 2 * step, 4);
	const ticks = [top, top / 2, 0];
	const last = daily.length - 1; // 마지막 칸이 오늘
	return (
		<div className="chart">
			<div className="chart-plot">
				<div className="chart-grid" aria-hidden="true">
					{ticks.map((t) => (
						<span key={t} className="chart-gridline">
							<span className="chart-tick">{t.toLocaleString("ko-KR")}</span>
						</span>
					))}
				</div>
				<div className="chart-bars">
					{daily.map((d, i) => (
						<div key={d.day} className="chart-col" tabIndex={0} aria-label={`${shortDate(d.day)} 메시지 ${d.count}개`}>
							<span
								className={d.count ? "chart-bar" : "chart-bar zero"}
								style={{ height: `${(d.count / top) * 100}%` }}
							/>
							<span className="chart-tip" role="tooltip">
								<b>{i === last ? "오늘" : shortDate(d.day)}</b>
								{d.count.toLocaleString("ko-KR")}개
							</span>
						</div>
					))}
				</div>
			</div>
			{/* 아래 날짜는 오늘부터 거꾸로 하루 걸러 하나씩만 적는다 (14개를 다 적으면 좁은 화면에서 겹친다) */}
			<div className="chart-x" aria-hidden="true">
				{daily.map((d, i) => (
					<span key={d.day}>{i === last ? "오늘" : (last - i) % 2 === 0 ? shortDate(d.day) : ""}</span>
				))}
			</div>
			{/* 화면 읽기 프로그램용 표 */}
			<table className="sr-only">
				<caption>최근 14일 날짜별 메시지 수</caption>
				<tbody>
					{daily.map((d) => (
						<tr key={d.day}>
							<th scope="row">{shortDate(d.day)}</th>
							<td>{d.count}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

/** 방별 메시지 가로 막대 (누르면 방 관리) */
function RoomBars({ rooms, onManage }: { rooms: AdminRoom[]; onManage: (room: Room) => void }) {
	if (rooms.length === 0) return <p className="dash-empty">방이 없어요.</p>;
	// 가장 많은 방을 100%로. 메시지가 하나도 없을 때 0으로 나누지 않게 최소 1
	const max = Math.max(...rooms.map((r) => r.messages), 1);
	return (
		<ul className="hbars">
			{rooms.map((r) => (
				<li key={r.id}>
					<button type="button" className="hbar" onClick={() => onManage(r)} title={`${r.title} 방 관리`}>
						<span className="hbar-label">
							<span className="hbar-name">{r.title}</span>
							<span className="hbar-value">{r.messages.toLocaleString("ko-KR")}</span>
						</span>
						<span className="hbar-track">
							<span className="hbar-fill" style={{ width: `${(r.messages / max) * 100}%` }} />
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

/**
 * 대시보드 카드의 사람 목록 (최근 로그인, 새로 가입).
 * when(u): 오른쪽에 보일 시각 글자, empty: 목록이 비었을 때 문구
 */
function PeopleList({
	users,
	when,
	empty,
}: {
	users: AdminUser[];
	when: (u: AdminUser) => string;
	empty: string;
}) {
	if (users.length === 0) return <p className="dash-empty">{empty}</p>;
	return (
		<ul className="dash-list">
			{users.map((u) => (
				<li key={u.username}>
					<span className={u.online ? "online-dot on" : "online-dot"} />
					<b>{u.username}</b>
					{u.admin && <span className="tag admin">관리자</span>}
					<span className="dash-when">{when(u)}</span>
				</li>
			))}
		</ul>
	);
}

/**
 * 계정 목록, 비밀번호 초기화, 잠금 해제, 계정 삭제.
 * 본인과 다른 관리자 계정에는 초기화·삭제 버튼을 보이지 않는다 (서버도 막는다).
 * me: 본인 아이디, reload: 바뀌면 다시 불러오기
 */
function UsersTab({ me, reload }: { me: string; reload: number }) {
	const toast = useToast();
	const confirm = useConfirm();
	const [users, setUsers] = useState<AdminUser[] | null>(null);
	const [loadError, setLoadError] = useState("");
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState<string | null>(null); // 작업 중인 아이디
	// 방금 초기화한 계정의 임시 비밀번호. 창을 닫으면 지워져 다시 볼 수 없다
	const [issued, setIssued] = useState<{ username: string; password: string } | null>(null);

	/** 계정 목록 불러오기 (GET /api/admin/users) */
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

	// 아이디 검색 (대소문자 무시, 일부만 맞아도)
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (users ?? []).filter((u) => !q || u.username.toLowerCase().includes(q));
	}, [users, query]);


	/**
	 * 계정 작업 요청 (POST /api/admin/<action>). 끝나면 목록을 다시 부른다.
	 * reset은 서버가 임시 비밀번호를 돌려주므로 창으로 보여 준다
	 */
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

	/** 비밀번호 초기화 확인 창 */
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

	/** 계정 삭제 확인 창 */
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
						{/* div로 만든 표. 좁은 화면에서는 CSS가 한 줄을 카드처럼 쌓고 data-label을 칸 이름으로 보여 준다 */}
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
							// 아이디는 대소문자를 가리지 않는다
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
										{!self && !u.admin && (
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

/**
 * 모든 방: 들어가기, 방 관리, 삭제.
 * 삭제는 App에 알려(onRoomDeleting → onRoomDeleted) 그 방에 연결돼 있었으면 끊고 알림이 두 번 뜨지 않게 한다
 */
function RoomsTab({ onEnterRoom, onManageRoom, onRoomDeleted, onRoomDeleting, reload }: AdminPageProps & { reload: number }) {
	const toast = useToast();
	const confirm = useConfirm();
	const [rooms, setRooms] = useState<AdminRoom[] | null>(null);
	const [loadError, setLoadError] = useState("");
	const [query, setQuery] = useState("");
	const [busy, setBusy] = useState<string | null>(null); // 삭제 중인 방 id

	/** 방 목록 불러오기 (GET /api/admin/rooms) */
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

	// 방 이름이나 만든 사람으로 검색
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return (rooms ?? []).filter(
			(r) => !q || r.title.toLowerCase().includes(q) || (r.owner ?? "").toLowerCase().includes(q),
		);
	}, [rooms, query]);


	/** 확인 창을 띄우고 방 삭제 (POST /api/rooms/:id/delete). 실패하면 App에 null을 알려 표시를 지운다 */
	const remove = async (room: AdminRoom) => {
		const ok = await confirm({
			title: `‘${room.title}’ 방을 삭제할까요?`,
			body: `메시지 ${room.messages}개와 사진이 모두 지워지고 되돌릴 수 없습니다. 지금 방에 있는 사람은 방 목록으로 돌아갑니다.`,
			okText: "삭제",
			danger: true,
		});
		if (!ok) return;
		setBusy(room.id);
		onRoomDeleting(room.id);
		const r = await api(`/api/rooms/${room.id}/delete`, {});
		setBusy(null);
		if (!r.ok) {
			onRoomDeleting(null);
			return toast({ text: r.error ?? "삭제하지 못했습니다.", tone: "error" });
		}
		onRoomDeleted(room.id);
		toast({ text: `‘${room.title}’ 방을 삭제했어요.`, icon: <Icon.trash size={16} /> });
		load();
	};

	return (
		<div className="admin-body">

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
									{r.owner && <span className="room-meta">{formatDateTime(r.createdAt)}</span>}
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

/**
 * 초기화한 임시 비밀번호를 한 번만 보여 준다.
 * 서버는 임시 비밀번호를 해시로만 저장하므로 이 창을 닫으면 다시 알아낼 방법이 없다
 */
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
