import React, { useState } from "react";

import { PASSWORD_MIN, USERNAME_PATTERN } from "../shared";
import { api, type Me } from "./api";
import { Icon, Modal } from "./ui";

type Mode = "login" | "signup";
type Values = { username: string; password: string; code: string };
type Errors = Partial<Record<keyof Values, string>>;

function validate(v: Values, mode: Mode): Errors {
	const e: Errors = {};
	if (!v.username.trim()) e.username = "아이디를 입력하세요.";
	else if (mode === "signup" && !USERNAME_PATTERN.test(v.username.trim()))
		e.username = "영문/숫자/밑줄 3~20자로 입력하세요.";
	if (!v.password) e.password = "비밀번호를 입력하세요.";
	else if (mode === "signup" && v.password.length < PASSWORD_MIN)
		e.password = `${PASSWORD_MIN}자 이상 입력하세요.`;
	if (mode === "signup" && !v.code.trim()) e.code = "가입 코드를 입력하세요.";
	return e;
}

export function Field({
	id,
	label,
	icon,
	error,
	children,
}: {
	id: string;
	label: string;
	icon: React.ReactNode;
	error?: string;
	children: React.ReactNode;
}) {
	return (
		<div className="field">
			<label htmlFor={id} className="field-label">
				{label}
			</label>
			<div className={error ? "input-wrap invalid" : "input-wrap"}>
				<span className="input-icon">{icon}</span>
				{children}
			</div>
			{error && (
				<p className="field-error" id={`${id}-error`}>
					{error}
				</p>
			)}
		</div>
	);
}

/** 아이디/비밀번호(+가입 코드) 폼. 로그인 화면과 가입 모달이 같이 쓴다 */
function CredentialsForm({ mode, onLogin }: { mode: Mode; onLogin: (me: Me) => void }) {
	const [values, setValues] = useState<Values>({ username: "", password: "", code: "" });
	const [errors, setErrors] = useState<Errors>({});
	const [serverError, setServerError] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [busy, setBusy] = useState(false);
	const isSignup = mode === "signup";
	const p = (name: string) => `${mode}-${name}`;

	const change = (key: keyof Values) => (e: React.ChangeEvent<HTMLInputElement>) => {
		setValues((v) => ({ ...v, [key]: e.target.value }));
		if (errors[key]) setErrors((er) => ({ ...er, [key]: undefined }));
		if (serverError) setServerError("");
	};

	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		const found = validate(values, mode);
		setErrors(found);
		if (Object.keys(found).length) return;

		setBusy(true);
		const r = await api<Me>(isSignup ? "/api/signup" : "/api/login", {
			username: values.username.trim(),
			password: values.password,
			code: values.code.trim(),
		});
		setBusy(false);
		if (r.ok && r.username) onLogin({ username: r.username, admin: !!r.admin });
		else setServerError(r.error ?? "잠시 후 다시 시도하세요.");
	};

	const describe = (key: keyof Values) => (errors[key] ? `${p(key)}-error` : undefined);

	return (
		<form className="form" onSubmit={submit} noValidate>
			<Field id={p("username")} label="아이디" icon={<Icon.user size={17} />} error={errors.username}>
				<input
					id={p("username")}
					className="input"
					value={values.username}
					onChange={change("username")}
					placeholder="영문/숫자/밑줄 3~20자"
					autoComplete="username"
					autoFocus={!isSignup}
					aria-invalid={!!errors.username}
					aria-describedby={describe("username")}
				/>
			</Field>
			<Field id={p("password")} label="비밀번호" icon={<Icon.lock size={17} />} error={errors.password}>
				<input
					id={p("password")}
					className="input"
					type={showPassword ? "text" : "password"}
					value={values.password}
					onChange={change("password")}
					placeholder={`${PASSWORD_MIN}자 이상`}
					autoComplete={isSignup ? "new-password" : "current-password"}
					aria-invalid={!!errors.password}
					aria-describedby={describe("password")}
				/>
				<button
					type="button"
					className="input-suffix"
					aria-label={showPassword ? "비밀번호 숨기기" : "비밀번호 보기"}
					onClick={() => setShowPassword((s) => !s)}
				>
					{showPassword ? <Icon.eyeOff size={17} /> : <Icon.eye size={17} />}
				</button>
			</Field>
			{isSignup && (
				<>
					<Field id={p("code")} label="가입 코드" icon={<Icon.key size={17} />} error={errors.code}>
						<input
							id={p("code")}
							className="input"
							value={values.code}
							onChange={change("code")}
							placeholder="운영자에게 받은 가입 코드"
							autoComplete="off"
							aria-invalid={!!errors.code}
							aria-describedby={describe("code")}
						/>
					</Field>
					<p className="notice">
						<Icon.alert size={16} />
						이 채팅방 전용 계정입니다. 회사 계정 비밀번호는 쓰지 마세요.
					</p>
				</>
			)}
			{serverError && (
				<p className="notice error" role="alert">
					<Icon.alert size={16} />
					{serverError}
				</p>
			)}
			<button type="submit" className="btn primary lg block" disabled={busy}>
				{busy ? "확인 중..." : isSignup ? "가입하고 입장" : "로그인"}
			</button>
		</form>
	);
}

export function LoginPage({ onLogin, notice }: { onLogin: (me: Me) => void; notice?: string }) {
	const [signupOpen, setSignupOpen] = useState(false);

	return (
		<div className="auth">
			<section className="auth-card card">
				{/* 맨 위 바가 없는 화면이라 로고는 카드 안에 */}
				<div className="auth-brand">
					<img src="/logo.webp" alt="삼성물산" className="auth-logo" />
					<span className="auth-brand-text">건설부문 평택AX강의</span>
				</div>
				<h1 className="auth-title">로그인</h1>
				{notice && (
					<p className="notice auth-notice" role="status">
						<Icon.alert size={16} />
						{notice}
					</p>
				)}
				<CredentialsForm mode="login" onLogin={onLogin} />
				<p className="auth-switch">
					계정이 없나요?
					<button type="button" className="link-btn" onClick={() => setSignupOpen(true)}>
						계정 만들기
					</button>
				</p>
			</section>
			{signupOpen && (
				<Modal title="계정 만들기" size="sm" onClose={() => setSignupOpen(false)}>
					<CredentialsForm mode="signup" onLogin={onLogin} />
				</Modal>
			)}
		</div>
	);
}
