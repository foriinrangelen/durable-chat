import React, { useCallback, useEffect, useRef, useState } from "react";

import { MAX_ROOM_TITLE, type Room, type RoomStats, type RoomSummary } from "../shared";
import { api, type Me } from "./api";
import { Field } from "./auth";
import { formatDateTime } from "./format";
import { prepareImage, uploadImage } from "./image";
import { Empty, Icon, Modal, useConfirm, useToast } from "./ui";

/** 방 로고. 없으면 방 이름 첫 글자 */
export function RoomLogo({ room }: { room: Pick<Room, "title" | "logo"> }) {
	if (room.logo) {
		return (
			<span className="room-logo">
				<img src={`/${room.logo}`} alt="" />
			</span>
		);
	}
	return (
		<span className="room-logo placeholder" aria-hidden="true">
			{room.title.trim().charAt(0) || "#"}
		</span>
	);
}

/** 모든 화면 맨 위의 흰 바. 왼쪽·오른쪽 내용은 화면마다 다르다 */
export function TopBar({ left, right }: { left?: React.ReactNode; right?: React.ReactNode }) {
	return (
		<header className="topbar">
			<div className="topbar-inner">
				<div className="topbar-left">{left}</div>
				<div className="topbar-right">{right}</div>
			</div>
		</header>
	);
}

/** 맨 위 바 왼쪽: 뒤로 가기 버튼 */
export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<button type="button" className="icon-btn back-btn" onClick={onClick} aria-label={label} title={label}>
			<Icon.arrowLeft size={19} />
		</button>
	);
}

/** 맨 위 바 왼쪽: 방 로고와 이름 (방 안에서만) */
export function RoomBrand({ room }: { room: Room | null }) {
	if (!room) return null;
	return (
		<div className="room-brand">
			{room.logo && <img src={`/${room.logo}`} alt="" className="brand-logo" />}
			{room.logo && <span className="brand-divider" aria-hidden="true" />}
			<h1 className="brand-text">{room.title}</h1>
		</div>
	);
}

/** 맨 위 바 왼쪽: 화면 제목 (방 목록, 관리 화면) */
export function PageTitle({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
	return (
		<h1 className="page-title">
			<span className="title-icon">{icon}</span>
			<span className="page-title-text">{children}</span>
		</h1>
	);
}

/** 로그인 다음 화면: 방 목록. 여기서 방을 만든다 */
export function RoomListPage({
	onEnter,
	onManage,
	onLogout,
	reloadKey,
}: {
	me: Me;
	onEnter: (room: Room) => void;
	onManage: (room: Room) => void;
	onLogout: () => void;
	/** 방 관리 창에서 바꾸거나 지우면 늘어난다 */
	reloadKey: number;
}) {
	const toast = useToast();
	const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
	const [error, setError] = useState("");
	const [creating, setCreating] = useState(false);

	const load = useCallback(async () => {
		const r = await api<{ rooms: RoomSummary[] }>("/api/rooms");
		if (r.status === 401) return onLogout();
		if (r.ok && r.rooms) {
			setRooms(r.rooms);
			setError("");
		} else setError(r.error ?? "방 목록을 불러오지 못했습니다.");
	}, [onLogout]);

	// 접속 인원이 바뀌니 가끔 새로 고친다
	useEffect(() => {
		load();
		const timer = setInterval(load, 15_000);
		window.addEventListener("focus", load);
		return () => {
			clearInterval(timer);
			window.removeEventListener("focus", load);
		};
	}, [load, reloadKey]);

	return (
		<div className="rooms-page card">
			<div className="rooms-toolbar">
				<p className="field-help">
					들어갈 방을 고르세요. 내가 만든 방은 <b>관리</b>에서 이름·로고를 바꾸거나 지울 수 있어요.
				</p>
				<button type="button" className="btn primary" onClick={() => setCreating(true)}>
					<Icon.plus size={16} />방 만들기
				</button>
			</div>

			{error && <p className="notice error">{error}</p>}
			{rooms === null ? (
				<div className="center pad">
					<span className="spinner dark" aria-label="불러오는 중" />
				</div>
			) : rooms.length === 0 ? (
				<Empty icon={<Icon.message size={20} />}>아직 방이 없습니다. 첫 방을 만들어 보세요.</Empty>
			) : (
				<ul className="room-rows">
					{rooms.map((room) => (
						<li key={room.id} className="room-row">
							<button type="button" className="room-row-main" onClick={() => onEnter(room)}>
								<RoomLogo room={room} />
								<span className="room-info">
									<span className="room-name">{room.title}</span>
									<span className="room-meta">
										{room.owner ? `${room.owner}님이 만듦` : "기본 방"}
										{/* 기본 방의 날짜는 방 목록 기능을 넣은 시각이라 보여 주지 않는다 */}
										{room.owner && <span aria-hidden="true">·</span>}
										{room.owner && formatDateTime(room.createdAt)}
									</span>
								</span>
								<span className={room.online ? "room-online on" : "room-online"}>
									<span className="status-dot" />
									{room.online}명 접속
								</span>
								<span className="room-enter" aria-hidden="true">
									<Icon.chevronRight size={18} />
								</span>
							</button>
							{room.canEdit && (
								<button
									type="button"
									className="btn secondary sm room-manage-btn"
									onClick={() => onManage(room)}
									aria-label={`${room.title} 방 관리`}
									title="방 관리"
								>
									<Icon.settings size={15} />
									<span className="room-manage-label">관리</span>
								</button>
							)}
						</li>
					))}
				</ul>
			)}

			{creating && (
				<RoomModal
					onClose={() => setCreating(false)}
					onSaved={(room) => {
						setCreating(false);
						toast({ text: `‘${room.title}’ 방을 만들었어요.`, icon: <Icon.check size={16} /> });
						onEnter(room);
					}}
				/>
			)}
		</div>
	);
}

/** 방 관리 창 (방을 만든 사람과 전체 관리자): 이름·로고, 숫자, 접속자, 방 삭제 */
export function RoomManageModal({
	roomId,
	onClose,
	onRoomChange,
	onDeleting,
	onDeleted,
	onGone,
}: {
	roomId: string;
	onClose: () => void;
	onRoomChange: (room: Room) => void;
	/** 삭제 요청 직전(id)과 실패했을 때(null). 내가 지운 방인지 미리 알아야 알림이 두 번 뜨지 않는다 */
	onDeleting: (id: string | null) => void;
	onDeleted: (room: Room) => void;
	/** 방이 없거나(missing) 관리 권한이 없을 때 */
	onGone: (message: string, missing: boolean) => void;
}) {
	const toast = useToast();
	const confirm = useConfirm();
	const [data, setData] = useState<{ room: Room; stats: RoomStats } | null>(null);
	const [error, setError] = useState("");
	const [deleting, setDeleting] = useState(false);
	const deletingRef = useRef(false);
	// 부모가 렌더할 때마다 새 함수를 넘겨도 다시 불러오지 않게
	const callbacks = useRef({ onGone });
	callbacks.current = { onGone };

	const load = useCallback(async () => {
		if (deletingRef.current) return;
		const r = await api<{ room: Room; stats: RoomStats }>(`/api/rooms/${roomId}/manage`);
		if (deletingRef.current) return;
		if (r.status === 404 || r.status === 403) {
			return callbacks.current.onGone(r.error ?? "방을 관리할 수 없습니다.", r.status === 404);
		}
		if (r.ok && r.room && r.stats) {
			// 고치는 중인 이름·로고는 그대로 두고 숫자만 새로
			setData((prev) => ({ room: prev?.room ?? r.room!, stats: r.stats! }));
			setError("");
		} else setError(r.error ?? "방 정보를 불러오지 못했습니다.");
	}, [roomId]);

	useEffect(() => {
		load();
		const timer = setInterval(load, 15_000);
		return () => clearInterval(timer);
	}, [load]);

	const remove = async () => {
		if (!data) return;
		const { room } = data;
		const ok = await confirm({
			title: `‘${room.title}’ 방을 삭제할까요?`,
			body: "방의 모든 메시지와 사진이 지워지고 되돌릴 수 없습니다. 지금 방에 있는 사람은 방 목록으로 돌아갑니다.",
			okText: "삭제",
			danger: true,
		});
		if (!ok) return;
		setDeleting(true);
		deletingRef.current = true;
		onDeleting(room.id);
		const r = await api(`/api/rooms/${room.id}/delete`, {});
		setDeleting(false);
		if (!r.ok) {
			deletingRef.current = false;
			onDeleting(null);
			return toast({ text: r.error ?? "삭제하지 못했습니다.", tone: "error" });
		}
		onDeleted(room);
	};

	return (
		<Modal title="방 관리" size="lg" onClose={onClose}>
			{!data ? (
				error ? (
					<p className="notice error">{error}</p>
				) : (
					<div className="center pad">
						<span className="spinner dark" aria-label="불러오는 중" />
					</div>
				)
			) : (
				<ManageBody
					key={data.room.id}
					room={data.room}
					stats={data.stats}
					deleting={deleting}
					onRemove={remove}
					onSaved={(updated) => {
						setData((prev) => prev && { ...prev, room: updated });
						onRoomChange(updated);
						toast({ text: "방 정보를 바꿨어요.", icon: <Icon.check size={16} /> });
					}}
				/>
			)}
		</Modal>
	);
}

function ManageBody({
	room,
	stats,
	deleting,
	onRemove,
	onSaved,
}: {
	room: Room;
	stats: RoomStats;
	deleting: boolean;
	onRemove: () => void;
	onSaved: (room: Room) => void;
}) {
	const form = useRoomForm(room);
	return (
		<div className="manage-body">
			<section className="manage-section">
				<div className="manage-section-head">
					<h3 className="panel-title">이름·로고</h3>
					<span className="room-meta">
						{room.owner ? `${room.owner}님이 만듦` : "기본 방 (전체 관리자만 관리)"}
						{room.owner && <span aria-hidden="true">·</span>}
						{room.owner && formatDateTime(room.createdAt)}
					</span>
				</div>
				<form
					className="form"
					noValidate
					onSubmit={async (e) => {
						e.preventDefault();
						const saved = await form.save();
						if (saved) onSaved(saved);
					}}
				>
					{form.fields}
					<div className="manage-save">
						<button
							type="submit"
							className="btn primary sm"
							disabled={!form.dirty || form.saving || form.uploading}
						>
							{form.saving && <span className="spinner small" />}
							바꾼 내용 저장
						</button>
					</div>
				</form>
			</section>

			<div className="stats four">
				<div className="stat">
					<span className="stat-label">지금 접속</span>
					<span className="stat-value green">{stats.online.length}</span>
				</div>
				<div className="stat">
					<span className="stat-label">메시지</span>
					<span className="stat-value">{stats.messages}</span>
				</div>
				<div className="stat">
					<span className="stat-label">사진</span>
					<span className="stat-value">{stats.images}</span>
				</div>
				<div className="stat">
					<span className="stat-label">고정</span>
					<span className="stat-value">{stats.pinned}</span>
				</div>
			</div>

			<section className="manage-section">
				<h3 className="panel-title">지금 접속한 사람</h3>
				{stats.online.length === 0 ? (
					<p className="field-help">지금 이 방에 들어와 있는 사람이 없어요.</p>
				) : (
					<ul className="people">
						{stats.online.map((name) => (
							<li key={name} className="person">
								<span className="online-dot on" />
								{name}
							</li>
						))}
					</ul>
				)}
				<p className="field-help">
					방 관리자는 이 방에서 다른 사람이 보낸 메시지도 지울 수 있어요. 메시지에 마우스를 올리거나 길게 눌러
					삭제하세요.
				</p>
			</section>

			<section className="manage-section danger-zone">
				<div>
					<h3 className="panel-title">방 삭제</h3>
					<p className="field-help">모든 메시지와 사진이 지워지고 되돌릴 수 없습니다.</p>
				</div>
				<button type="button" className="btn danger-outline" disabled={deleting} onClick={onRemove}>
					{deleting ? <span className="spinner small" /> : <Icon.trash size={15} />}방 삭제
				</button>
			</section>
		</div>
	);
}

/** 방 이름·로고 입력칸과 저장. 방 만들기 창과 방 관리 창이 같이 쓴다 */
function useRoomForm(room: Room | null) {
	const [title, setTitle] = useState(room?.title ?? "");
	const [logo, setLogo] = useState<string | null>(room?.logo ?? null);
	const [preview, setPreview] = useState<string | null>(null); // 올리는 중인 로고
	const [uploading, setUploading] = useState(false);
	const [dragging, setDragging] = useState(false);
	const [titleError, setTitleError] = useState("");
	const [formError, setFormError] = useState("");
	const [saving, setSaving] = useState(false);
	const busyRef = useRef(false);
	const fileRef = useRef<HTMLInputElement>(null);

	useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

	const pick = async (file: File) => {
		setFormError("");
		setPreview(URL.createObjectURL(file));
		setUploading(true);
		try {
			const prepared = await prepareImage(file, 600); // 로고는 작게
			setLogo(await uploadImage(prepared.blob));
		} catch (e) {
			setFormError((e as Error).message);
			setPreview(null);
		} finally {
			setUploading(false);
		}
	};

	const save = async (): Promise<Room | null> => {
		// 버튼이 막혀 있어도 Enter로는 제출된다: 저장 중이거나 로고를 올리는 중이면 무시
		// (state는 Enter를 빠르게 두 번 누르면 아직 안 바뀌어 있을 수 있어 ref로 막는다)
		if (busyRef.current || uploading) return null;
		if (!title.trim()) {
			setTitleError("방 이름을 입력하세요.");
			return null;
		}
		busyRef.current = true;
		setSaving(true);
		setFormError("");
		const r = await api<{ room: Room }>(room ? `/api/rooms/${room.id}` : "/api/rooms", {
			title: title.trim(),
			logo,
		});
		busyRef.current = false;
		setSaving(false);
		if (!r.ok || !r.room) {
			setFormError(r.offline ? "서버에 연결할 수 없습니다." : (r.error ?? "저장하지 못했습니다."));
			return null;
		}
		return r.room;
	};

	const shownLogo = preview ?? (logo ? `/${logo}` : null);
	const dirty = !room || title.trim() !== room.title || logo !== room.logo;

	const fields = (
		<>
			<Field id="room-title" label="방 이름" icon={<Icon.message size={17} />} error={titleError}>
				<input
					id="room-title"
					className="input"
					value={title}
					onChange={(e) => {
						setTitle(e.target.value);
						if (titleError) setTitleError("");
					}}
					placeholder="예: 건설부문 평택AX강의"
					maxLength={MAX_ROOM_TITLE}
					autoFocus={!room}
					aria-invalid={!!titleError}
				/>
			</Field>
			<div className="field">
				<span className="field-label">로고 (선택)</span>
				{/* 상자를 누르거나 사진을 끌어다 놓으면 올라간다 */}
				<div className="logo-drop-wrap">
					<button
						type="button"
						className={[
							"logo-drop",
							shownLogo ? "has-logo" : "",
							uploading ? "uploading" : "",
							dragging ? "dragging" : "",
						]
							.filter(Boolean)
							.join(" ")}
						onClick={() => fileRef.current?.click()}
						onDragOver={(e) => {
							e.preventDefault();
							setDragging(true);
						}}
						onDragLeave={() => setDragging(false)}
						onDrop={(e) => {
							e.preventDefault();
							setDragging(false);
							const file = e.dataTransfer.files?.[0];
							if (file) pick(file);
						}}
						disabled={uploading}
						aria-label={shownLogo ? "로고 바꾸기" : "로고 올리기"}
					>
						{shownLogo ? (
							<>
								<img src={shownLogo} alt="" />
								<span className="logo-drop-hint">
									<Icon.image size={15} />
									눌러서 바꾸기
								</span>
							</>
						) : (
							<span className="logo-drop-empty">
								<Icon.image size={26} />
								<b>눌러서 로고 올리기</b>
								<span>또는 사진을 여기로 끌어다 놓으세요</span>
							</span>
						)}
						{uploading && <span className="spinner violet" />}
					</button>
					{logo && !uploading && (
						<button
							type="button"
							className="logo-remove"
							aria-label="로고 빼기"
							title="로고 빼기"
							onClick={() => {
								setLogo(null);
								setPreview(null);
							}}
						>
							<Icon.x size={15} />
						</button>
					)}
				</div>
				<input
					ref={fileRef}
					type="file"
					accept="image/*"
					hidden
					onChange={(e) => {
						const file = e.target.files?.[0];
						if (file) pick(file);
						e.target.value = "";
					}}
				/>
				<p className="field-help">방에 들어가면 맨 위 바에 로고와 방 이름이 보여요. 가로로 긴 로고가 잘 어울려요.</p>
			</div>
			{/* 맨 위 바 미리보기 */}
			<div className="topbar-preview" aria-hidden="true">
				{shownLogo && <img src={shownLogo} alt="" className="brand-logo" />}
				{shownLogo && <span className="brand-divider" />}
				<span className="brand-text">{title.trim() || "방 이름"}</span>
			</div>
			{formError && <p className="notice error">{formError}</p>}
		</>
	);

	return { fields, save, saving, uploading, dirty };
}

/** 방 만들기 창 */
export function RoomModal({ onClose, onSaved }: { onClose: () => void; onSaved: (room: Room) => void }) {
	const form = useRoomForm(null);
	const submit = async (e?: React.FormEvent) => {
		e?.preventDefault();
		const room = await form.save();
		if (room) onSaved(room);
	};
	return (
		<Modal
			title="방 만들기"
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn secondary" onClick={onClose}>
						취소
					</button>
					<button
						type="button"
						className="btn primary"
						disabled={form.saving || form.uploading}
						onClick={() => submit()}
					>
						{form.saving && <span className="spinner small" />}
						만들기
					</button>
				</>
			}
		>
			<form className="form" onSubmit={submit} noValidate>
				{form.fields}
			</form>
		</Modal>
	);
}
