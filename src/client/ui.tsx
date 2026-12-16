/**
 * 화면 공통 부품: 아이콘, 모달/시트, 확인창, 알림(토스트), 메뉴, 탭, 빈 상태.
 * 외부 UI 라이브러리 없이 직접 만든다. 모양은 public/styles.css에 있다.
 *
 * 들어 있는 것
 * - Icon: SVG 선 아이콘 모음. <Icon.send size={16} /> 처럼 쓴다.
 * - useMediaQuery: 화면 너비 같은 CSS 미디어 쿼리 결과를 상태로 돌려준다 (room.tsx가 좁은 화면 판단에 씀).
 * - Modal: 네이티브 <dialog> 기반 모달/옆 시트. Esc·바깥 클릭으로 닫힌다.
 * - ConfirmProvider + useConfirm: `const ok = await confirm({...})` 형태의 확인창.
 * - ToastProvider + useToast: 화면 아래에 잠깐 뜨는 알림.
 * - Menu: 버튼을 누르면 펼쳐지는 메뉴 (바깥 클릭·Esc로 닫힘).
 * - Segmented: 여러 값 중 하나를 고르는 탭 버튼 묶음.
 * - Empty: 목록이 비었을 때의 안내.
 *
 * index.tsx가 앱 전체를 ToastProvider/ConfirmProvider로 감싸고,
 * account.tsx, auth.tsx, admin.tsx, room.tsx, rooms.tsx, search.tsx, composer.tsx가 이 부품들을 가져다 쓴다.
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

/** 아이콘 공통 props. size는 가로세로 픽셀(기본 18), 색은 글자색(currentColor)을 따른다 */
type IconProps = { size?: number; className?: string };

/**
 * SVG 도형(path 등)을 받아 아이콘 컴포넌트를 만든다.
 * 24x24 좌표계, 선 굵기 2로 통일하고, 화면 읽기 프로그램에는 숨긴다(aria-hidden).
 * 아이콘에 의미가 있으면 감싸는 버튼에 aria-label을 붙여야 한다.
 */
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

/** 앱에서 쓰는 아이콘 전부. 새 아이콘은 여기에 makeIcon(...)으로 추가한다 */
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

/**
 * CSS 미디어 쿼리(예: "(max-width: 760px)")가 지금 맞는지 알려 주고, 창 크기가 바뀌면 다시 그린다.
 * @param query window.matchMedia에 넘길 문자열
 * @returns 맞으면 true
 */
export function useMediaQuery(query: string) {
	const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
	useEffect(() => {
		const mq = window.matchMedia(query);
		const update = () => setMatches(mq.matches);
		mq.addEventListener("change", update);
		// query가 바뀐 경우 처음 값과 다를 수 있으니 한 번 맞춰 둔다
		update();
		return () => mq.removeEventListener("change", update);
	}, [query]);
	return matches;
}

// ---------- 모달 / 시트 ----------

/**
 * 네이티브 <dialog>로 만든 모달. 열려 있을 때만 그린다(닫으면 내용이 초기화됨).
 * 부모가 `{open && <Modal .../>}`처럼 조건부로 그리고, 닫기는 onClose에서 그 상태를 끄는 방식이다.
 * showModal()을 쓰므로 포커스 가두기와 뒤 화면 막기는 브라우저가 해 준다.
 *
 * - title: 머리글 제목
 * - onClose: Esc, 바깥(배경) 클릭, 닫기(X) 버튼에서 불린다
 * - footer: 아래 버튼 줄 (없으면 안 그림)
 * - extra: 머리글 오른쪽, 닫기 버튼 앞에 놓을 추가 버튼
 * - variant: center(가운데), left/right(옆에서 나오는 시트)
 * - size: sm/md/lg 너비 (styles.css의 .modal.sm 등)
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
	// 마우스를 누른 곳이 배경이었는지. 뗄 때(click)와 함께 봐서 진짜 바깥 클릭만 닫는다
	const pressedOutside = useRef(false);

	// 처음 그릴 때 한 번만 연다. 닫을 때는 부모가 이 컴포넌트를 없애므로 close()를 따로 부르지 않는다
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
				// Esc를 눌렀을 때. 브라우저가 직접 닫지 못하게 막고, 닫기는 부모 상태(onClose)에 맡긴다
				e.preventDefault();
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

/** 확인창 내용. okText 기본은 "확인", danger면 확인 버튼이 빨간색 */
type ConfirmOptions = {
	title: string;
	body?: React.ReactNode;
	okText?: string;
	danger?: boolean;
};

// Provider 밖에서 부르면 아무것도 띄우지 않고 "취소"(false)로 끝난다
const ConfirmContext = createContext<(o: ConfirmOptions) => Promise<boolean>>(
	async () => false,
);

/**
 * 확인창을 띄우는 함수를 돌려준다.
 * 예: `const confirm = useConfirm(); if (await confirm({ title: "지울까요?", danger: true })) ...`
 * 확인을 누르면 true, 취소·Esc·바깥 클릭이면 false.
 */
export const useConfirm = () => useContext(ConfirmContext);

/**
 * useConfirm이 동작하도록 앱을 감싸는 Provider (index.tsx에서 사용).
 * 한 번에 확인창 하나만 띄우며, 열린 상태와 Promise의 resolve를 함께 들고 있다.
 */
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

	/** 기다리던 쪽에 답을 넘기고 창을 닫는다 */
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

/**
 * 토스트 한 개의 내용.
 * - tone: "error"면 빨간 모양에 경고 아이콘이 기본으로 붙는다
 * - icon: 앞에 붙일 아이콘 (없으면 tone에 따라)
 * - action: "되돌리기" 같은 버튼. 누르면 onClick 후 토스트가 사라진다
 * - duration: 보여 줄 시간(ms). 없으면 3.5초, action이 있으면 8초
 */
type ToastInput = {
	text: React.ReactNode;
	tone?: "default" | "error";
	icon?: React.ReactNode;
	action?: { label: string; onClick: () => void };
	duration?: number;
};
type ToastItem = ToastInput & { id: number };

const ToastContext = createContext<(t: ToastInput) => void>(() => {});

/** 토스트를 띄우는 함수를 돌려준다. 예: `toast({ text: "저장했어요" })` */
export const useToast = () => useContext(ToastContext);

// 토스트 id (React key와 타이머 구분용). 앱 전체에서 하나씩 늘어난다
let toastSeq = 0;

/**
 * useToast가 동작하도록 앱을 감싸는 Provider (index.tsx에서 사용).
 * 화면 아래 .toasts 영역에 최대 3개까지 쌓아 보여 주고, 시간이 지나면 스스로 지운다.
 * role="status" + aria-live로 화면 읽기 프로그램에도 읽힌다.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
	const [toasts, setToasts] = useState<ToastItem[]>([]);
	// 토스트 id → setTimeout 번호. 마우스를 올리면 멈추고 내리면 다시 건다
	const timers = useRef(new Map<number, number>());

	/** 토스트 하나를 타이머와 함께 지운다 */
	const remove = useCallback((id: number) => {
		window.clearTimeout(timers.current.get(id));
		timers.current.delete(id);
		setToasts((list) => list.filter((t) => t.id !== id));
	}, []);

	/** ms 뒤에 지우도록 타이머를 (다시) 건다. 이전 타이머는 취소한다 */
	const schedule = useCallback(
		(id: number, ms: number) => {
			window.clearTimeout(timers.current.get(id));
			timers.current.set(id, window.setTimeout(() => remove(id), ms));
		},
		[remove],
	);

	/** 새 토스트를 띄운다 (useToast가 돌려주는 함수) */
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

/**
 * 버튼을 누르면 아래로 펼쳐지는 메뉴. 메뉴 바깥을 누르거나 Esc를 누르면 닫힌다.
 * - label: 버튼 안에 그릴 내용
 * - buttonClass / ariaLabel: 버튼의 class와 화면 읽기용 이름
 * - children: close 함수를 받아 메뉴 항목들을 그리는 함수. 항목을 누른 뒤 close()로 닫는다
 * 지금은 account.tsx의 UserMenu(오른쪽 위 내 아이디 메뉴)에서 쓴다.
 */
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

	// 열려 있는 동안만 문서 전체의 누르기·키 입력을 듣는다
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

/**
 * 여러 값 중 하나를 고르는 탭 버튼 묶음 (예: 알림 설정의 "모든 메시지/나를 부를 때/끄기").
 * - value / onChange: 지금 고른 값과 바꿀 때 부를 함수 (부모가 상태를 들고 있다)
 * - options: 고를 수 있는 값과 버튼에 보일 내용
 * - label: 화면 읽기 프로그램용 묶음 이름
 */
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

/** 목록이나 검색 결과가 비었을 때 가운데에 보여 주는 안내. icon은 선택 */
export function Empty({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
	return (
		<div className="empty">
			{icon && <div className="empty-icon">{icon}</div>}
			<div>{children}</div>
		</div>
	);
}
