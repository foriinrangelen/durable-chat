import React, { useState } from "react";

import { PASSWORD_MIN } from "../shared";
import { api } from "./api";
import { Field } from "./auth";
import { Icon, Modal, useToast } from "./ui";

type Values = { current: string; next: string; confirm: string };
type Errors = Partial<Record<keyof Values, string>>;

/** 본인 비밀번호 변경. 바꾸면 다른 기기에서는 로그아웃된다 */
export function PasswordModal({ onClose }: { onClose: () => void }) {
	const toast = useToast();
	const [values, setValues] = useState<Values>({ current: "", next: "", confirm: "" });
	const [errors, setErrors] = useState<Errors>({});
	const [serverError, setServerError] = useState("");
	const [busy, setBusy] = useState(false);

	const change = (key: keyof Values) => (e: React.ChangeEvent<HTMLInputElement>) => {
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
