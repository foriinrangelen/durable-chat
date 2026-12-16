/**
 * 로그인 화면과 가입 모달.
 * - LoginPage: 로그인하지 않았을 때 index.tsx가 보여 주는 첫 화면. "계정 만들기"를 누르면 가입 모달을 띄운다.
 * - CredentialsForm: 로그인/가입이 같이 쓰는 폼 (POST /api/login, /api/signup).
 *   성공하면 서버가 세션 쿠키(HttpOnly)를 심고, onLogin으로 본인 정보(Me)를 넘긴다.
 * - Field: 라벨 + 아이콘 + 입력칸 + 오류 문구 묶음. account.tsx, rooms.tsx에서도 가져다 쓴다.
 *
 * 아이디 규칙(USERNAME_PATTERN)과 비밀번호 최소 길이(PASSWORD_MIN)는 서버와 같은 값을 shared.ts에서 가져온다.
 * 브라우저 검사는 빠른 안내용이고, 진짜 검사는 서버(src/server/auth.ts)가 한다.
 */
import React, { useState } from "react";

import { PASSWORD_MIN, USERNAME_PATTERN } from "../shared";
import { api, type Me } from "./api";
import { Icon, Modal } from "./ui";

type Mode = "login" | "signup";
/** 폼 입력값. code(가입 코드)는 가입할 때만 쓴다 */
type Values = { username: string; password: string; code: string };
/** 칸별 오류 문구 */
type Errors = Partial<Record<keyof Values, string>>;

/**
 * 보내기 전에 브라우저에서 입력값을 검사한다.
 * 로그인일 때는 비어 있는지만 본다. 아이디 모양·비밀번호 길이 검사는 가입 때만 한다.
 * @returns 칸별 오류. 비어 있으면 통과
 */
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

/**
 * 입력칸 하나의 틀: 위에 라벨, 왼쪽에 아이콘, 아래에 오류 문구.
 * - id: 안에 넣는 <input>의 id와 같게 준다. 라벨이 그 칸을 가리키고, 오류 문구는 "<id>-error"가 된다
 *   (입력칸의 aria-describedby를 이 값으로 맞추면 화면 읽기 프로그램이 오류를 읽는다)
 * - error: 있으면 빨간 테두리와 문구를 보여 준다
 * - children: 실제 입력칸 (필요하면 비밀번호 보기 버튼 같은 것도 함께)
 */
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

/**
 * 아이디/비밀번호(+가입 코드) 폼. 로그인 화면과 가입 모달이 같이 쓴다
 * - mode: "login"이면 /api/login, "signup"이면 가입 코드 칸을 더 보여 주고 /api/signup
 * - onLogin: 성공하면 서버가 돌려준 본인 정보로 불린다
 * 서버 오류(비밀번호 틀림, 남은 횟수, 잠김 등)는 서버가 준 문구를 그대로 보여 준다.
 */
function CredentialsForm({ mode, onLogin }: { mode: Mode; onLogin: (me: Me) => void }) {
	const [values, setValues] = useState<Values>({ username: "", password: "", code: "" });
	const [errors, setErrors] = useState<Errors>({});
	const [serverError, setServerError] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [busy, setBusy] = useState(false);
	const isSignup = mode === "signup";
	// 로그인 폼과 가입 폼이 한 화면에 같이 있을 수 있어서 id 앞에 mode를 붙여 겹치지 않게 한다
	const p = (name: string) => `${mode}-${name}`;

	/** 칸 하나의 onChange. 고치기 시작하면 그 칸의 오류와 서버 오류를 지운다 */
	const change =(key: keyof Values) => (e: React.ChangeEvent<HTMLInputElement>) => {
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
		// 로그인 때 code는 빈 문자열로 가지만 서버가 쓰지 않는다
		const r = await api<Me>(isSignup ? "/api/signup" : "/api/login", {
			username: values.username.trim(),
			password: values.password,
			code: values.code.trim(),
		});
		setBusy(false);
		if (r.ok && r.username) onLogin({ username: r.username, admin: !!r.admin });
		else setServerError(r.error ?? "잠시 후 다시 시도하세요.");
	};

	/** 오류가 있을 때만 Field가 그린 오류 문구 id를 돌려준다 (aria-describedby용) */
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
					// 가입 모달에서는 Modal이 첫 입력칸에 포커스를 준다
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

/**
 * 로그인 화면. 로고·설명 없이 로그인 카드만 보여 준다 (로고는 방마다 따로 있다).
 * - onLogin: 로그인 또는 가입에 성공하면 불린다
 * - notice: 위에 띄울 안내. 서버가 연결을 끊은 이유(세션 만료, 계정 삭제 등)를 index.tsx가 넘긴다
 */
export function LoginPage({ onLogin, notice }: { onLogin: (me: Me) => void; notice?: string }) {
	const [signupOpen, setSignupOpen] = useState(false);

	return (
		<div className="auth">
			<section className="auth-card card">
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
