import React, { useCallback, useEffect, useRef, useState } from "react";

import { MAX_ROOM_TITLE, type Room, type RoomSummary } from "../shared";
import { AdminButton, UserMenu } from "./account";
import { api, type Me } from "./api";
import { Field } from "./auth";
import { formatDateTime } from "./format";
import { prepareImage, uploadImage } from "./image";
import { Empty, Icon, Menu, Modal, useConfirm, useToast } from "./ui";

/** 방 로고. 없으면 방 이름 첫 글자 */
export function RoomLogo({ room, size = "md" }: { room: Pick<Room, "title" | "logo">; size?: "md" | "lg" }) {
	if (room.logo) {
		return <img className={`room-logo ${size}`} src={`/${room.logo}`} alt="" />;
	}
	return (
		<span className={`room-logo placeholder ${size}`} aria-hidden="true">
			{room.title.trim().charAt(0) || "#"}
		</span>
	);
}

/** 방 안에서만 보이는 맨 위 바: 방 목록으로, 방 로고·이름, 관리자 페이지, 내 메뉴 */
export function RoomBar({
	room,
	me,
	onBack,
	onOpenAdmin,
	onLogout,
}: {
	room: Room | null;
	me: Me;
	onBack: () => void;
	onOpenAdmin: () => void;
	onLogout: () => void;
}) {
	return (
		<header className="topbar">
			<div className="topbar-inner">
				<div className="topbar-left">
					<button type="button" className="icon-btn back-btn" onClick={onBack} aria-label="방 목록" title="방 목록">
						<Icon.arrowLeft size={19} />
					</button>
					{room && (
						<div className="room-brand">
							{room.logo && <img src={`/${room.logo}`} alt="" className="brand-logo" />}
							{room.logo && <span className="brand-divider" aria-hidden="true" />}
							<h1 className="brand-text">{room.title}</h1>
						</div>
					)}
				</div>
				<div className="topbar-right">
					{me.admin && <AdminButton onClick={onOpenAdmin} />}
					<UserMenu user={me.username} admin={me.admin} onLogout={onLogout} />
				</div>
			</div>
		</header>
	);
}

/** 로그인 다음 화면: 방 목록. 여기서 방을 만들고, 내가 만든 방은 고치거나 지운다 */
export function RoomListPage({
	me,
	onEnter,
	onOpenAdmin,
	onLogout,
}: {
	me: Me;
	onEnter: (room: Room) => void;
	onOpenAdmin: () => void;
	onLogout: () => void;
}) {
	const toast = useToast();
	const confirm = useConfirm();
	const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
	const [error, setError] = useState("");
	const [editing, setEditing] = useState<{ room: Room | null } | null>(null);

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
	}, [load]);

	const remove = async (room: RoomSummary) => {
		const ok = await confirm({
			title: `‘${room.title}’ 방을 삭제할까요?`,
			body: "방의 모든 메시지와 사진이 지워지고 되돌릴 수 없습니다. 지금 방에 있는 사람은 방 목록으로 돌아갑니다.",
			okText: "삭제",
			danger: true,
		});
		if (!ok) return;
		const r = await api(`/api/rooms/${room.id}/delete`, {});
		if (!r.ok) return toast({ text: r.error ?? "삭제하지 못했습니다.", tone: "error" });
		toast({ text: `‘${room.title}’ 방을 삭제했어요.`, icon: <Icon.trash size={16} /> });
		load();
	};

	return (
		<div className="rooms-page card">
			<div className="rooms-head">
				<h1 className="rooms-title">
					<span className="title-icon">
						<Icon.grid size={16} />
					</span>
					채팅방
				</h1>
				<div className="rooms-head-right">
					{me.admin && <AdminButton onClick={onOpenAdmin} />}
					<UserMenu user={me.username} admin={me.admin} onLogout={onLogout} />
				</div>
			</div>

			<div className="rooms-toolbar">
				<p className="field-help">들어갈 방을 고르세요. 내가 만든 방은 이름과 로고를 바꾸거나 지울 수 있어요.</p>
				<button type="button" className="btn primary" onClick={() => setEditing({ room: null })}>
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
				<ul className="room-list">
					{rooms.map((room) => (
						<li key={room.id} className="room-item">
							<button type="button" className="room-card" onClick={() => onEnter(room)}>
								<RoomLogo room={room} size="lg" />
								<span className="room-info">
									<span className="room-name">{room.title}</span>
									<span className="room-meta">
										<span className={room.online ? "room-online on" : "room-online"}>
											<span className="status-dot" />
											{room.online}명 접속
										</span>
										<span>{room.owner ? `${room.owner}님이 만듦` : "기본 방"}</span>
									</span>
								</span>
							</button>
							{room.canEdit && (
								<div className="room-actions">
									<Menu
										buttonClass="icon-btn"
										ariaLabel={`${room.title} 방 관리`}
										label={<Icon.more size={18} />}
									>
										{(close) => (
											<>
												<button
													type="button"
													role="menuitem"
													className="menu-item"
													onClick={() => {
														close();
														setEditing({ room });
													}}
												>
													<Icon.edit size={16} />
													이름·로고 바꾸기
												</button>
												<button
													type="button"
													role="menuitem"
													className="menu-item danger"
													onClick={() => {
														close();
														remove(room);
													}}
												>
													<Icon.trash size={16} />방 삭제
												</button>
											</>
										)}
									</Menu>
								</div>
							)}
						</li>
					))}
				</ul>
			)}

			{editing && (
				<RoomModal
					room={editing.room}
					onClose={() => setEditing(null)}
					onSaved={(room, created) => {
						setEditing(null);
						toast({
							text: created ? `‘${room.title}’ 방을 만들었어요.` : "방 정보를 바꿨어요.",
							icon: <Icon.check size={16} />,
						});
						if (created) onEnter(room);
						else load();
					}}
				/>
			)}
		</div>
	);
}

/** 방 만들기 / 고치기: 이름(맨 위 바 제목)과 로고 */
export function RoomModal({
	room,
	onClose,
	onSaved,
}: {
	room: Room | null;
	onClose: () => void;
	onSaved: (room: Room, created: boolean) => void;
}) {
	const [title, setTitle] = useState(room?.title ?? "");
	const [logo, setLogo] = useState<string | null>(room?.logo ?? null);
	const [preview, setPreview] = useState<string | null>(null); // 올리는 중인 로고
	const [uploading, setUploading] = useState(false);
	const [titleError, setTitleError] = useState("");
	const [formError, setFormError] = useState("");
	const [saving, setSaving] = useState(false);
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

	const save = async (e?: React.FormEvent) => {
		e?.preventDefault();
		if (!title.trim()) {
			setTitleError("방 이름을 입력하세요.");
			return;
		}
		setSaving(true);
		const r = await api<{ room: Room }>(room ? `/api/rooms/${room.id}` : "/api/rooms", {
			title: title.trim(),
			logo,
		});
		setSaving(false);
		if (!r.ok || !r.room) {
			setFormError(r.offline ? "서버에 연결할 수 없습니다." : (r.error ?? "저장하지 못했습니다."));
			return;
		}
		onSaved(r.room, !room);
	};

	const shownLogo = preview ?? (logo ? `/${logo}` : null);

	return (
		<Modal
			title={room ? "방 이름·로고 바꾸기" : "방 만들기"}
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn secondary" onClick={onClose}>
						취소
					</button>
					<button type="button" className="btn primary" disabled={saving || uploading} onClick={() => save()}>
						{saving && <span className="spinner small" />}
						{room ? "저장" : "만들기"}
					</button>
				</>
			}
		>
			<form className="form" onSubmit={save} noValidate>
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
						autoFocus
						aria-invalid={!!titleError}
					/>
				</Field>
				<div className="field">
					<span className="field-label">로고 (선택)</span>
					<div className="logo-pick">
						<div className={uploading ? "logo-preview uploading" : "logo-preview"}>
							{shownLogo ? <img src={shownLogo} alt="로고 미리보기" /> : <Icon.image size={22} />}
							{uploading && <span className="spinner small violet" />}
						</div>
						<div className="logo-buttons">
							<button type="button" className="btn secondary sm" onClick={() => fileRef.current?.click()}>
								<Icon.image size={15} />
								{logo ? "로고 바꾸기" : "로고 올리기"}
							</button>
							{logo && (
								<button
									type="button"
									className="btn danger-outline sm"
									onClick={() => {
										setLogo(null);
										setPreview(null);
									}}
								>
									로고 빼기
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
					</div>
					<p className="field-help">방에 들어가면 맨 위 바에 로고와 방 이름이 보여요. 가로로 긴 로고가 잘 어울려요.</p>
				</div>
				{/* 맨 위 바 미리보기 */}
				<div className="topbar-preview" aria-hidden="true">
					{shownLogo && <img src={shownLogo} alt="" className="brand-logo" />}
					{shownLogo && <span className="brand-divider" />}
					<span className="brand-text">{title.trim() || "방 이름"}</span>
				</div>
				{room && <p className="item-meta">{formatDateTime(room.createdAt)}에 만듦</p>}
				{formError && <p className="notice error">{formError}</p>}
			</form>
		</Modal>
	);
}
