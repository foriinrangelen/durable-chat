/**
 * 화면 공통 부품: 아이콘, 모달/시트, 확인창, 알림(토스트), 메뉴, 탭, 빈 상태.
 * 외부 UI 라이브러리 없이 직접 만든다. 모양은 public/styles.css에 있다.
 */
import React, {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";

// ---------- 아이콘 (lucide 아이콘 모양을 참고한 단순 선 아이콘) ----------

type IconProps = { size?: number; className?: string };

function makeIcon(paths: React.ReactNode) {
	return function SvgIcon({ size = 18, className }: IconProps) {
		return (
			<svg
				width={size}
				height={size}
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth={2}
				strokeLinecap="round"
				strokeLinejoin="round"
				className={className}
				aria-hidden="true"
			>
				{paths}
			</svg>
		);
	};
}

export const Icon = {
	pin: makeIcon(
		<>
			<path d="M12 17v5" />
			<path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
		</>,
	),
	trash: makeIcon(
		<>
			<path d="M3 6h18" />
			<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
			<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
		</>,
	),
	plus: makeIcon(
		<>
			<path d="M12 5v14" />
			<path d="M5 12h14" />
		</>,
	),
	send: makeIcon(
		<>
			<path d="m22 2-7 20-4-9-9-4Z" />
			<path d="M22 2 11 13" />
		</>,
	),
	x: makeIcon(
		<>
			<path d="M18 6 6 18" />
			<path d="m6 6 12 12" />
		</>,
	),
	users: makeIcon(
		<>
			<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
			<circle cx="9" cy="7" r="4" />
			<path d="M22 21v-2a4 4 0 0 0-3-3.87" />
			<path d="M16 3.13a4 4 0 0 1 0 7.75" />
		</>,
	),
	user: makeIcon(
		<>
			<circle cx="12" cy="8" r="4" />
			<path d="M20 21a8 8 0 0 0-16 0" />
		</>,
	),
	logout: makeIcon(
		<>
			<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
			<path d="m16 17 5-5-5-5" />
			<path d="M21 12H9" />
		</>,
	),
	note: makeIcon(
		<>
			<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
			<path d="M14 2v6h6" />
			<path d="M16 13H8" />
			<path d="M16 17H8" />
		</>,
	),
	chevronDown: makeIcon(<path d="m6 9 6 6 6-6" />),
	chevronRight: makeIcon(<path d="m9 18 6-6-6-6" />),
	settings: makeIcon(
		<>
			<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
			<circle cx="16" cy="6" r="2" />
			<circle cx="10" cy="12" r="2" />
			<circle cx="18" cy="18" r="2" />
		</>,
	),
	eye: makeIcon(
		<>
			<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
			<circle cx="12" cy="12" r="3" />
		</>,
	),
	eyeOff: makeIcon(
		<>
			<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
			<path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
			<path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
			<path d="m2 2 20 20" />
		</>,
	),
	check: makeIcon(<path d="M20 6 9 17l-5-5" />),
	alert: makeIcon(
		<>
			<circle cx="12" cy="12" r="10" />
			<path d="M12 8v4" />
			<path d="M12 16h.01" />
		</>,
	),
	lock: makeIcon(
		<>
			<rect x="3" y="11" width="18" height="11" rx="2" />
			<path d="M7 11V7a5 5 0 0 1 10 0v4" />
		</>,
	),
	key: makeIcon(
		<>
			<circle cx="7.5" cy="15.5" r="5.5" />
			<path d="m21 2-9.6 9.6" />
			<path d="m15.5 7.5 3 3L22 7l-3-3" />
		</>,
	),
	message: makeIcon(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />),
	shield: makeIcon(
		<>
			<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
			<path d="m9 12 2 2 4-4" />
		</>,
	),
	copy: makeIcon(
		<>
			<rect x="8" y="8" width="14" height="14" rx="2" />
			<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
		</>,
	),
	search: makeIcon(
		<>
			<circle cx="11" cy="11" r="8" />
			<path d="m21 21-4.3-4.3" />
		</>,
	),
	image: makeIcon(
		<>
			<rect x="3" y="3" width="18" height="18" rx="2" />
			<circle cx="9" cy="9" r="2" />
			<path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
		</>,
	),
	edit: makeIcon(
		<>
			<path d="M12 20h9" />
			<path d="M16.38 3.62a1 1 0 0 1 3 3L7.37 18.64a2 2 0 0 1-.86.5l-2.87.84a.5.5 0 0 1-.62-.62l.84-2.87a2 2 0 0 1 .5-.86z" />
		</>,
	),
	bell: makeIcon(
		<>
			<path d="M10.27 21a2 2 0 0 0 3.46 0" />
			<path d="M3.26 15.33A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.67C19.41 13.96 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.41 5.96-2.74 7.33" />
		</>,
	),
	download: makeIcon(
		<>
			<path d="M12 15V3" />
			<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
			<path d="m7 10 5 5 5-5" />
		</>,
	),
	arrowLeft: makeIcon(
		<>
			<path d="m12 19-7-7 7-7" />
			<path d="M19 12H5" />
		</>,
	),
	mapPin: makeIcon(
		<>
			<path d="M20 10c0 4.99-5.54 10.19-7.4 11.8a1 1 0 0 1-1.2 0C9.54 20.19 4 14.99 4 10a8 8 0 0 1 16 0" />
			<circle cx="12" cy="10" r="3" />
		</>,
	),
	refresh: makeIcon(
		<>
			<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
			<path d="M21 3v5h-5" />
			<path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
			<path d="M8 16H3v5" />
		</>,
	),
	unlock: makeIcon(
		<>
			<rect x="3" y="11" width="18" height="11" rx="2" />
			<path d="M7 11V7a5 5 0 0 1 9.9-1" />
		</>,
	),
	more: makeIcon(
		<>
			<circle cx="5" cy="12" r="1.4" />
			<circle cx="12" cy="12" r="1.4" />
			<circle cx="19" cy="12" r="1.4" />
		</>,
	),
	grid: makeIcon(
		<>
			<rect x="3" y="3" width="7" height="7" rx="1.5" />
			<rect x="14" y="3" width="7" height="7" rx="1.5" />
			<rect x="3" y="14" width="7" height="7" rx="1.5" />
			<rect x="14" y="14" width="7" height="7" rx="1.5" />
		</>,
	),
	wifiOff: makeIcon(
		<>
			<path d="M12 20h.01" />
			<path d="M8.5 16.43a5 5 0 0 1 7 0" />
			<path d="M2 8.82a15 15 0 0 1 4.18-2.65" />
			<path d="M19 12.86a10 10 0 0 0-2.12-1.47" />
			<path d="M22 8.82a15 15 0 0 0-11.29-3.76" />
			<path d="M5 12.86a10 10 0 0 1 5.17-2.69" />
			<path d="m2 2 20 20" />
		</>,
	),
};

// ---------- 화면 너비 ----------

export function useMediaQuery(query: string) {
	const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
	useEffect(() => {
		const mq = window.matchMedia(query);
		const update = () => setMatches(mq.matches);
		mq.addEventListener("change", update);
		update();
		return () => mq.removeEventListener("change", update);
	}, [query]);
	return matches;
}

// ---------- 모달 / 시트 ----------

/**
 * 네이티브 <dialog>로 만든 모달. 열려 있을 때만 그린다(닫으면 내용이 초기화됨).
 * variant: center(가운데), left/right(옆에서 나오는 시트)
 */
export function Modal({
	title,
	onClose,
	children,
	footer,
	extra,
	variant = "center",
	size = "md",
}: {
	title: React.ReactNode;
	onClose: () => void;
	children: React.ReactNode;
	footer?: React.ReactNode;
	extra?: React.ReactNode;
	variant?: "center" | "left" | "right";
	size?: "sm" | "md" | "lg";
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const pressedOutside = useRef(false);

	useEffect(() => {
		const dialog = ref.current!;
		dialog.showModal();
		// 첫 입력칸(또는 지정한 요소)에 포커스. 닫기 버튼에 먼저 가지 않게
		const target =
			dialog.querySelector<HTMLElement>("[data-autofocus]") ??
			dialog.querySelector<HTMLElement>(".modal-body input, .modal-body textarea") ??
			dialog.querySelector<HTMLElement>(".modal-foot button");
		target?.focus();
	}, []);

	return (
		<dialog
			ref={ref}
			className={`modal place-${variant} ${size}`}
			onCancel={(e) => {
				e.preventDefault(); // Esc
				onClose();
			}}
			onMouseDown={(e) => {
				pressedOutside.current = e.target === e.currentTarget;
			}}
			onClick={(e) => {
				// 바깥(배경)을 눌렀다 뗐을 때만 닫는다. 안에서 글자를 드래그하다 바깥에서 떼면 그대로
				if (e.target === e.currentTarget && pressedOutside.current) onClose();
				pressedOutside.current = false;
			}}
		>
			<div className="modal-head">
				<h2 className="modal-title">{title}</h2>
				<div className="modal-extra">
					{extra}
					<button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>
						<Icon.x />
					</button>
				</div>
			</div>
			<div className="modal-body">{children}</div>
			{footer && <div className="modal-foot">{footer}</div>}
		</dialog>
	);
}

// ---------- 확인창: const ok = await confirm({...}) ----------

type ConfirmOptions = {
	title: string;
	body?: React.ReactNode;
	okText?: string;
	danger?: boolean;
};

const ConfirmContext = createContext<(o: ConfirmOptions) => Promise<boolean>>(
	async () => false,
);

export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
	const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(
		null,
	);

	const confirm = useCallback(
		(o: ConfirmOptions) =>
			new Promise<boolean>((resolve) =>
				setState((prev) => {
					// 앞의 확인창이 아직 열려 있으면 "취소"로 끝내고 새 것을 띄운다 (앞의 기다림이 멈추지 않게)
					prev?.resolve(false);
					return { ...o, resolve };
				}),
			),
		[],
	);

	const finish = (value: boolean) => {
		state?.resolve(value);
		setState(null);
	};

	return (
		<ConfirmContext.Provider value={confirm}>
			{children}
			{state && (
				<Modal
					title={state.title}
					size="sm"
					onClose={() => finish(false)}
					footer={
						<>
							<button type="button" className="btn secondary" data-autofocus onClick={() => finish(false)}>
								취소
							</button>
							<button
								type="button"
								className={state.danger ? "btn danger" : "btn primary"}
								onClick={() => finish(true)}
							>
								{state.okText ?? "확인"}
							</button>
						</>
					}
				>
					<div className="confirm-body">{state.body}</div>
				</Modal>
			)}
		</ConfirmContext.Provider>
	);
}

// ---------- 알림(토스트) ----------

type ToastInput = {
	text: React.ReactNode;
	tone?: "default" | "error";
	icon?: React.ReactNode;
	action?: { label: string; onClick: () => void };
	duration?: number;
};
type ToastItem = ToastInput & { id: number };

const ToastContext = createContext<(t: ToastInput) => void>(() => {});

export const useToast = () => useContext(ToastContext);

let toastSeq = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
	const [toasts, setToasts] = useState<ToastItem[]>([]);
	const timers = useRef(new Map<number, number>());

	const remove = useCallback((id: number) => {
		window.clearTimeout(timers.current.get(id));
		timers.current.delete(id);
		setToasts((list) => list.filter((t) => t.id !== id));
	}, []);

	const schedule = useCallback(
		(id: number, ms: number) => {
			window.clearTimeout(timers.current.get(id));
			timers.current.set(id, window.setTimeout(() => remove(id), ms));
		},
		[remove],
	);

	const show = useCallback(
		(t: ToastInput) => {
			const id = ++toastSeq;
			// 최대 3개까지만 쌓는다
			setToasts((list) => [...list.slice(-2), { ...t, id }]);
			// 되돌리기 버튼이 있으면 누를 시간을 넉넉히
			schedule(id, t.duration ?? (t.action ? 8000 : 3500));
		},
		[schedule],
	);

	return (
		<ToastContext.Provider value={show}>
			{children}
			<div className="toasts" role="status" aria-live="polite">
				{toasts.map((t) => (
					<div
						key={t.id}
						className={`toast ${t.tone ?? "default"}`}
						// 마우스를 올려 두면 사라지지 않게
						onMouseEnter={() => window.clearTimeout(timers.current.get(t.id))}
						onMouseLeave={() => schedule(t.id, 2500)}
					>
						{t.icon ?? (t.tone === "error" ? <Icon.alert size={16} /> : null)}
						<span className="toast-text">{t.text}</span>
						{t.action && (
							<button
								type="button"
								className="toast-action"
								onClick={() => {
									t.action!.onClick();
									remove(t.id);
								}}
							>
								{t.action.label}
							</button>
						)}
					</div>
				))}
			</div>
		</ToastContext.Provider>
	);
}

// ---------- 펼침 메뉴 ----------

export function Menu({
	label,
	buttonClass,
	ariaLabel,
	children,
}: {
	label: React.ReactNode;
	buttonClass?: string;
	ariaLabel?: string;
	children: (close: () => void) => React.ReactNode;
}) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		const onDown = (e: PointerEvent) => {
			if (!ref.current?.contains(e.target as Node)) setOpen(false);
		};
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
		document.addEventListener("pointerdown", onDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", onDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	return (
		<div className="menu" ref={ref}>
			<button
				type="button"
				className={buttonClass}
				aria-label={ariaLabel}
				aria-haspopup="menu"
				aria-expanded={open}
				onClick={() => setOpen((o) => !o)}
			>
				{label}
			</button>
			{open && (
				<div className="menu-pop" role="menu">
					{children(() => setOpen(false))}
				</div>
			)}
		</div>
	);
}

// ---------- 탭(구간 선택) ----------

export function Segmented<T extends string>({
	value,
	onChange,
	options,
	label,
}: {
	value: T;
	onChange: (v: T) => void;
	options: { value: T; label: React.ReactNode }[];
	label: string;
}) {
	return (
		<div className="seg" role="tablist" aria-label={label}>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="tab"
					aria-selected={value === o.value}
					onClick={() => onChange(o.value)}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}

// ---------- 빈 상태 ----------

export function Empty({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
	return (
		<div className="empty">
			{icon && <div className="empty-icon">{icon}</div>}
			<div>{children}</div>
		</div>
	);
}
