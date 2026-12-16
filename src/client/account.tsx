/**
 * 로그인한 뒤의 "내 계정" 관련 화면.
 * - UserMenu: 맨 위 바 오른쪽의 내 아이디 메뉴 (관리자 페이지 이동, 알림 설정, 비밀번호 변경, 로그아웃)
 * - BarButton: 맨 위 바 오른쪽에 놓는 작은 버튼
 * - PasswordModal: 본인 비밀번호 변경 (POST /api/password)
 * - NotifyModal: 알림 설정 (notify.ts에 저장, 브라우저 알림 권한 요청)
 *
 * index.tsx가 UserMenu와 BarButton을 맨 위 바에 놓는다.
 * 입력칸 모양은 auth.tsx의 Field를, 모달·메뉴·토스트는 ui.tsx를 쓴다.
 */
import React, { useState } from "react";

import { PASSWORD_MIN } from "../shared";
import { api } from "./api";
import { Field } from "./auth";
import {
	loadNotifySettings,
	type NotifyMode,
	type NotifySettings,
	notificationSupport,
	playChime,
	saveNotifySettings,
	unlockSound,
} from "./notify";
import { Icon, Menu, Modal, Segmented, useToast } from "./ui";

/**
 * 오른쪽 위 내 아이디 메뉴: (전체 관리자 페이지), 알림 설정, 비밀번호 변경, 로그아웃
 * - user / admin: 로그인한 본인 아이디와 전체 관리자 여부
 * - onLogout: 서버 로그아웃 요청이 끝난 뒤 불린다 (index.tsx가 로그인 화면으로 돌린다)
 * - onOpenAdmin: 전체 관리자 페이지로 이동
 * 알림 설정·비밀번호 변경 모달도 이 컴포넌트가 직접 띄운다.
 */
export function UserMenu({
	user,
	admin,
	onLogout,
	onOpenAdmin,
}: {
	user: string;
	admin: boolean;
	onLogout: () => void;
	/** 전체 관리자에게만 메뉴 항목이 보인다 */
	onOpenAdmin?: () => void;
}) {
	// 지금 열린 모달 (메뉴에서 고른 것)
	const [open, setOpen] = useState<"notify" | "password" | null>(null);
	// 알림 설정은 localStorage에서 읽어 오고, 바꿀 때마다 저장한다
	const [notify, setNotify] = useState<NotifySettings>(loadNotifySettings);

	/** 서버 세션을 지우고(쿠키 만료) 로그인 화면으로 */
	const logout = async () => {
		// 실패(오프라인 등)해도 화면은 로그아웃 상태로 넘어간다
		await api("/api/logout", {});
		onLogout();
	};

	/** 메뉴 항목 하나. 누르면 메뉴를 먼저 닫고 동작한다 */
	const item = (icon: React.ReactNode, label: string, onClick: () => void, close: () => void) => (
		<button
			type="button"
			role="menuitem"
			className="menu-item"
			onClick={() => {
				close();
				onClick();
			}}
		>
			{icon}
			{label}
		</button>
	);

	return (
		<>
			<Menu
				buttonClass="user-chip"
				ariaLabel={`${user} 메뉴`}
				label={
					<>
						<Icon.user size={16} />
						<span className="user-name">{user}</span>
						{admin && <span className="tag admin">관리자</span>}
						<Icon.chevronDown size={15} />
					</>
				}
			>
				{(close) => (
					<>
						<div className="menu-head">
							<b>{user}</b>
							{admin ? "관리자" : "스태프"}
						</div>
						{admin && onOpenAdmin && item(<Icon.shield size={16} />, "전체 관리자 페이지", onOpenAdmin, close)}
						{item(<Icon.bell size={16} />, "알림 설정", () => setOpen("notify"), close)}
						{item(<Icon.key size={16} />, "비밀번호 변경", () => setOpen("password"), close)}
						{item(<Icon.logout size={16} />, "로그아웃", logout, close)}
					</>
				)}
			</Menu>
			{open === "password" && <PasswordModal onClose={() => setOpen(null)} />}
			{open === "notify" && (
				<NotifyModal
					settings={notify}
					onChange={(n) => {
						saveNotifySettings(n);
						setNotify(n);
					}}
					onClose={() => setOpen(null)}
				/>
			)}
		</>
	);
}

/** 맨 위 바 오른쪽 버튼 (좁은 화면에서는 아이콘만). label은 마우스를 올리면 뜨는 설명(title)으로도 쓴다 */
export function BarButton({
	icon,
	label,
	onClick,
}: {
	icon: React.ReactNode;
	label: string;
	onClick: () => void;
}) {
	return (
		<button type="button" className="btn secondary sm pill bar-btn" onClick={onClick} title={label}>
			{icon}
			<span className="bar-btn-label">{label}</span>
		</button>
	);
}

/** 비밀번호 변경 폼의 입력값: 지금 비밀번호, 새 비밀번호, 새 비밀번호 확인 */
type Values = { current: string; next: string; confirm: string };
/** 칸별 오류 문구 (없으면 그 칸은 정상) */
type Errors = Partial<Record<keyof Values, string>>;

/**
 * 본인 비밀번호 변경. 바꾸면 다른 기기에서는 로그아웃된다
 * (서버가 지금 세션만 남기고 나머지 세션을 지운다).
 * 브라우저에서 먼저 길이·확인값을 검사하고, 지금 비밀번호가 맞는지는 서버가 본다.
 * 성공하면 토스트를 띄우고 onClose를 부른다.
 */
export function PasswordModal({ onClose }: { onClose: () => void }) {
	const toast = useToast();
	const [values, setValues] = useState<Values>({ current: "", next: "", confirm: "" });
	const [errors, setErrors] = useState<Errors>({});
	// 서버가 돌려준 오류 (예: 지금 비밀번호가 틀림)
	const [serverError, setServerError] = useState("");
	const [busy, setBusy] = useState(false);

	/** 칸 하나의 onChange. 고치기 시작하면 그 칸의 오류와 서버 오류를 지운다 */
	const change =(key: keyof Values) => (e: React.ChangeEvent<HTMLInputElement>) => {
		setValues((v) => ({ ...v, [key]: e.target.value }));
		if (errors[key]) setErrors((er) => ({ ...er, [key]: undefined }));
		if (serverError) setServerError("");
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const found: Errors = {};
		if (!values.current) found.current = "지금 비밀번호를 입력하세요.";
		if (values.next.length < PASSWORD_MIN) found.next = `${PASSWORD_MIN}자 이상 입력하세요.`;
		if (values.confirm !== values.next) found.confirm = "새 비밀번호와 같게 입력하세요.";
		setErrors(found);
		if (Object.keys(found).length) return;

		setBusy(true);
		const r = await api("/api/password", { current: values.current, next: values.next });
		setBusy(false);
		if (!r.ok) {
			setServerError(r.error ?? "잠시 후 다시 시도하세요.");
			return;
		}
		toast({ text: "비밀번호를 바꿨어요. 다른 기기에서는 로그아웃됩니다.", icon: <Icon.check size={16} /> });
		onClose();
	};

	/**
	 * 비밀번호 입력칸. id는 Field의 label과 이어지도록 "pw-<칸 이름>"이고,
	 * 오류가 있으면 aria-describedby로 오류 문구(Field가 그린 "pw-<칸 이름>-error")를 가리킨다.
	 * autoComplete는 비밀번호 관리자가 지금/새 비밀번호를 구분하도록 넘긴다.
	 */
	const input = (key: keyof Values, autoComplete: string, placeholder: string) => (
		<input
			id={`pw-${key}`}
			className="input"
			type="password"
			value={values[key]}
			onChange={change(key)}
			autoComplete={autoComplete}
			placeholder={placeholder}
			aria-invalid={!!errors[key]}
			aria-describedby={errors[key] ? `pw-${key}-error` : undefined}
		/>
	);

	return (
		<Modal
			title="비밀번호 변경"
			size="sm"
			onClose={onClose}
			footer={
				<>
					<button type="button" className="btn secondary" onClick={onClose}>
						취소
					</button>
					<button type="submit" form="password-form" className="btn primary" disabled={busy}>
						{busy ? "바꾸는 중..." : "바꾸기"}
					</button>
				</>
			}
		>
			{/* 제출 버튼은 모달 footer에 있어서 form="password-form"으로 이 폼과 잇는다 */}
			<form id="password-form" className="form" onSubmit={submit} noValidate>
				<Field id="pw-current" label="지금 비밀번호" icon={<Icon.lock size={17} />} error={errors.current}>
					{input("current", "current-password", "지금 쓰는 비밀번호")}
				</Field>
				<Field id="pw-next" label="새 비밀번호" icon={<Icon.key size={17} />} error={errors.next}>
					{input("next", "new-password", `${PASSWORD_MIN}자 이상`)}
				</Field>
				<Field id="pw-confirm" label="새 비밀번호 확인" icon={<Icon.key size={17} />} error={errors.confirm}>
					{input("confirm", "new-password", "한 번 더 입력")}
				</Field>
				<p className="notice">
					<Icon.alert size={16} />
					바꾸면 이 기기를 뺀 다른 기기에서는 로그아웃됩니다.
				</p>
				{serverError && (
					<p className="notice error" role="alert">
						<Icon.alert size={16} />
						{serverError}
					</p>
				)}
			</form>
		</Modal>
	);
}

/**
 * 알림 설정: 어떤 메시지에 알릴지, 소리, 브라우저 알림 권한
 * - settings / onChange: 지금 설정과, 바꿀 때 부를 함수 (UserMenu가 저장까지 한다). 바꾸면 바로 적용된다
 * - onClose: 닫기
 * 브라우저 알림 권한은 사용자가 버튼을 눌렀을 때만 요청한다 (브라우저가 그때만 허락 창을 띄운다).
 */
export function NotifyModal({
	settings,
	onChange,
	onClose,
}: {
	settings: NotifySettings;
	onChange: (s: NotifySettings) => void;
	onClose: () => void;
}) {
	const support = notificationSupport();
	// 알림을 못 쓰는 환경이면 Notification 객체가 없을 수 있으므로 "none"으로 둔다
	const [permission, setPermission] = useState<NotificationPermission | "none">(
		support === "ok" ? Notification.permission : "none",
	);

	/** 브라우저 알림 허락 창을 띄우고 결과를 화면에 반영한다 */
	const ask = async () => {
		if (support !== "ok") return;
		setPermission(await Notification.requestPermission());
	};

	return (
		<Modal
			title="알림 설정"
			size="sm"
			onClose={onClose}
			footer={
				<button type="button" className="btn primary" data-autofocus onClick={onClose}>
					확인
				</button>
			}
		>
			<div className="form">
				<div>
					<span className="field-label">다른 탭을 보고 있을 때 알릴 메시지</span>
					<Segmented<NotifyMode>
						label="알릴 메시지"
						value={settings.mode}
						onChange={(mode) => onChange({ ...settings, mode })}
						options={[
							{ value: "all", label: "모든 메시지" },
							{ value: "mention", label: "나를 부를 때" },
							{ value: "off", label: "끄기" },
						]}
					/>
					<p className="field-help">
						"나를 부를 때"는 <b>@내아이디</b> 또는 <b>@all</b>이 들어간 메시지입니다. 탭 제목에는 항상 안 읽은
						개수가 표시돼요.
					</p>
				</div>

				<label className="check-row">
					<input
						type="checkbox"
						checked={settings.sound}
						onChange={(e) => onChange({ ...settings, sound: e.target.checked })}
					/>
					<span>알림 소리</span>
					<button
						type="button"
						className="btn secondary sm push-right"
						onClick={() => {
							// 이 클릭이 "사용자 동작"이라 여기서 소리를 준비하면 바로 들린다
							unlockSound();
							playChime(true);
						}}
					>
						들어 보기
					</button>
				</label>

				<div className="permission-box">
					<span className="field-label">브라우저 알림 (화면 구석에 뜨는 알림)</span>
					{support === "insecure" ? (
						<p className="notice">
							<Icon.alert size={16} />
							지금 주소(http)에서는 브라우저가 알림을 막습니다. 배포한 주소(https)에서 쓸 수 있어요. 탭 제목 개수와
							소리는 그대로 동작합니다.
						</p>
					) : support === "unsupported" ? (
						<p className="notice">
							<Icon.alert size={16} />이 브라우저는 알림을 지원하지 않습니다.
						</p>
					) : permission === "granted" ? (
						<p className="notice ok">
							<Icon.check size={16} />
							브라우저 알림이 켜져 있습니다.
						</p>
					) : permission === "denied" ? (
						<p className="notice error">
							<Icon.alert size={16} />
							브라우저에서 이 사이트의 알림이 차단돼 있습니다. 주소창 왼쪽 자물쇠 아이콘에서 허용으로 바꾸세요.
						</p>
					) : (
						<button type="button" className="btn secondary block" onClick={ask}>
							<Icon.bell size={16} />
							브라우저 알림 허용하기
						</button>
					)}
				</div>
			</div>
		</Modal>
	);
}
