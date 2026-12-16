import React, { useState } from "react";

import {
	MAX_LOCATION_LENGTH,
	MAX_PROBLEM_LENGTH,
	MAX_SOLUTION_LENGTH,
	type Memo,
	type MemoStatus,
} from "../shared";
import { formatDateTime, formatTime } from "./format";
import { Empty, Icon, Modal, Segmented, useConfirm } from "./ui";

export type MemoFilter = "all" | "open" | "resolved";

const STATUS_LABEL: Record<MemoStatus, string> = { open: "미해결", resolved: "해결됨" };

const EMPTY_TEXT: Record<MemoFilter, string> = {
	all: "아직 메모가 없습니다. 문제가 생기면 기록해 두세요.",
	open: "미해결 메모가 없습니다. 👍",
	resolved: "해결된 메모가 아직 없습니다.",
};

/** 엑셀에서 열 수 있는 CSV로 내려받기 */
export function downloadMemosCsv(memos: Memo[]) {
	const cell = (v: string) => {
		// 엑셀이 수식으로 읽지 않게 (=, +, -, @로 시작하면 앞에 ' )
		const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
		return `"${safe.replace(/"/g, '""')}"`;
	};
	const header = ["상태", "문제", "해결 방법", "장소", "담당", "작성자", "작성 시각", "마지막 수정", "수정 시각"];
	const rows = memos.map((m) => [
		STATUS_LABEL[m.status],
		m.problem,
		m.solution,
		m.location,
		m.assignee ?? "",
		m.author,
		formatDateTime(m.createdAt),
		m.updatedBy,
		formatDateTime(m.updatedAt),
	]);
	const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
	// 앞의 BOM이 있어야 엑셀이 한글을 깨뜨리지 않는다
	const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	const d = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	a.href = url;
	a.download = `메모_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.csv`;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 필터 + 메모 카드 목록 */
export function MemoBoard({
	memos,
	user,
	filter,
	onFilter,
	onOpen,
}: {
	memos: Memo[];
	user: string;
	filter: MemoFilter;
	onFilter: (f: MemoFilter) => void;
	onOpen: (memo: Memo) => void;
}) {
	const [query, setQuery] = useState("");
	const [mineOnly, setMineOnly] = useState(false);
	const q = query.trim().toLowerCase();
	const matches = (m: Memo) =>
		(!mineOnly || m.assignee === user) &&
		(!q ||
			[m.problem, m.solution, m.location, m.assignee ?? "", m.author].some((t) =>
				t.toLowerCase().includes(q),
			));
	const searched = memos.filter(matches);
	const count = (f: MemoFilter) =>
		f === "all" ? searched.length : searched.filter((m) => m.status === f).length;
	const shown = filter === "all" ? searched : searched.filter((m) => m.status === filter);
	const narrowed = !!q || mineOnly;

	return (
		<div className="memo-board">
			<Segmented<MemoFilter>
				label="메모 상태"
				value={filter}
				onChange={onFilter}
				options={(["all", "open", "resolved"] as const).map((f) => ({
					value: f,
					label: (
						<>
							{f === "all" ? "전체" : STATUS_LABEL[f]}
							<span className={`seg-count ${f}`}>{count(f)}</span>
						</>
					),
				}))}
			/>
			<div className="memo-tools">
				<div className="search-box sm">
					<Icon.search size={16} />
					<input
						className="search-input"
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="메모 검색 (내용·장소·담당)"
						aria-label="메모 검색"
					/>
				</div>
				<button
					type="button"
					className={mineOnly ? "chip on" : "chip"}
					aria-pressed={mineOnly}
					onClick={() => setMineOnly((v) => !v)}
					title="내가 담당인 메모만"
				>
					내 담당
				</button>
				<button
					type="button"
					className="icon-btn"
					aria-label="CSV로 내려받기"
					title="CSV로 내려받기 (엑셀)"
					disabled={memos.length === 0}
					onClick={() => downloadMemosCsv(shown.length ? shown : memos)}
				>
					<Icon.download size={17} />
				</button>
			</div>
			{shown.length === 0 ? (
				<Empty icon={<Icon.note size={20} />}>
					{narrowed && memos.length ? "조건에 맞는 메모가 없습니다." : EMPTY_TEXT[filter]}
				</Empty>
			) : (
				<ul className="card-list">
					{shown.map((m) => (
						<li key={m.id}>
							<button type="button" className={`item-card memo ${m.status}`} onClick={() => onOpen(m)}>
								<span className={`tag ${m.status}`}>
									{m.status === "resolved" ? <Icon.check size={13} /> : <Icon.alert size={13} />}
									{STATUS_LABEL[m.status]}
								</span>
								<span className="item-title clamp-3">{m.problem}</span>
								{m.solution ? (
									<span className="item-text clamp-3">
										<b className="solution-label">해결</b> {m.solution}
									</span>
								) : (
									<span className="item-text muted">해결 방법 미작성</span>
								)}
								{(m.location || m.assignee) && (
									<span className="memo-chips">
										{m.location && (
											<span className="memo-chip">
												<Icon.mapPin size={12} />
												{m.location}
											</span>
										)}
										{m.assignee && (
											<span className={m.assignee === user ? "memo-chip me" : "memo-chip"}>
												<Icon.user size={12} />
												{m.assignee === user ? "내 담당" : m.assignee}
											</span>
										)}
									</span>
								)}
								<span className="item-meta">
									{m.updatedBy} · {formatTime(m.updatedAt)}
								</span>
							</button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

/** 메모 쓰기 / 고치기 모달. memo가 없으면 새 메모 */
export function MemoModal({
	memo,
	user,
	users,
	isAdmin,
	onSave,
	onDelete,
	onClose,
}: {
	memo: Memo | null;
	user: string;
	/** 담당자로 고를 수 있는 아이디 */
	users: string[];
	isAdmin: boolean;
	onSave: (data: {
		id?: string;
		problem: string;
		solution: string;
		status: MemoStatus;
		assignee: string | null;
		location: string;
	}) => void;
	onDelete: (id: string) => void;
	onClose: () => void;
}) {
	const confirm = useConfirm();
	const [problem, setProblem] = useState(memo?.problem ?? "");
	const [solution, setSolution] = useState(memo?.solution ?? "");
	const [status, setStatus] = useState<MemoStatus>(memo?.status ?? "open");
	const [location, setLocation] = useState(memo?.location ?? "");
	const [assignee, setAssignee] = useState(memo?.assignee ?? "");
	// 목록에 없는(탈퇴한) 담당자도 그대로 보이게
	const assigneeOptions = [...new Set([...users, ...(memo?.assignee ? [memo.assignee] : [])])].sort(
		(a, b) => a.localeCompare(b),
	);
	const [error, setError] = useState("");
	const canDelete = !!memo && (memo.author === user || isAdmin);

	const save = (e?: React.FormEvent) => {
		e?.preventDefault();
		if (!problem.trim()) {
			setError("문제 내용을 입력하세요.");
			return;
		}
		onSave({
			id: memo?.id,
			problem: problem.trim(),
			solution: solution.trim(),
			status,
			assignee: assignee || null,
			location: location.trim(),
		});
		onClose();
	};

	const remove = async () => {
		const ok = await confirm({
			title: "이 메모를 삭제할까요?",
			body:
				memo && memo.author !== user
					? `${memo.author}님이 쓴 메모를 관리자 권한으로 삭제합니다. 되돌릴 수 없습니다.`
					: "모든 사람에게서 사라지고 되돌릴 수 없습니다.",
			okText: "삭제",
			danger: true,
		});
		if (ok) {
			onDelete(memo!.id);
			onClose();
		}
	};

	return (
		<Modal
			title={memo ? "메모 고치기" : "새 메모"}
			size="lg"
			onClose={onClose}
			footer={
				<>
					{canDelete && (
						<button type="button" className="btn danger-outline push-left" onClick={remove}>
							<Icon.trash size={16} />
							삭제
						</button>
					)}
					<button type="button" className="btn secondary" onClick={onClose}>
						취소
					</button>
					<button type="button" className="btn primary" onClick={() => save()}>
						저장
					</button>
				</>
			}
		>
			<form className="form" onSubmit={save} noValidate>
				<div className="field">
					<label htmlFor="memo-problem" className="field-label">
						어떤 문제가 있었나요?
					</label>
					<textarea
						id="memo-problem"
						className={error ? "input textarea invalid" : "input textarea"}
						rows={3}
						maxLength={MAX_PROBLEM_LENGTH}
						value={problem}
						onChange={(e) => {
							setProblem(e.target.value);
							if (error) setError("");
						}}
						placeholder="예: 2강의실 프로젝터 화면이 안 나옴"
						aria-invalid={!!error}
						aria-describedby={error ? "memo-problem-error" : undefined}
					/>
					<div className="field-foot">
						{error ? (
							<p className="field-error" id="memo-problem-error">
								{error}
							</p>
						) : (
							<span />
						)}
						<span className="char-count">
							{problem.length} / {MAX_PROBLEM_LENGTH}
						</span>
					</div>
				</div>
				<div className="field">
					<label htmlFor="memo-solution" className="field-label">
						어떻게 해결했나요?
					</label>
					<textarea
						id="memo-solution"
						className="input textarea"
						rows={4}
						maxLength={MAX_SOLUTION_LENGTH}
						value={solution}
						onChange={(e) => setSolution(e.target.value)}
						placeholder="예: HDMI 케이블 교체 후 입력 소스를 HDMI2로 변경 (아직 모르면 비워 두세요)"
					/>
					<div className="field-foot">
						<span />
						<span className="char-count">
							{solution.length} / {MAX_SOLUTION_LENGTH}
						</span>
					</div>
				</div>
				<div className="field-row">
					<div className="field">
						<label htmlFor="memo-location" className="field-label">
							장소
						</label>
						<input
							id="memo-location"
							className="input"
							maxLength={MAX_LOCATION_LENGTH}
							value={location}
							onChange={(e) => setLocation(e.target.value)}
							placeholder="예: 2강의실"
						/>
					</div>
					<div className="field">
						<label htmlFor="memo-assignee" className="field-label">
							담당
						</label>
						<select
							id="memo-assignee"
							className="input select"
							value={assignee}
							onChange={(e) => setAssignee(e.target.value)}
						>
							<option value="">정하지 않음</option>
							{assigneeOptions.map((n) => (
								<option key={n} value={n}>
									{n === user ? `${n} (나)` : n}
								</option>
							))}
						</select>
					</div>
				</div>
				<div className="field">
					<span className="field-label" id="memo-status-label">
						상태
					</span>
					<div className="status-pick" role="radiogroup" aria-labelledby="memo-status-label">
						{(["open", "resolved"] as const).map((s) => (
							<button
								key={s}
								type="button"
								role="radio"
								aria-checked={status === s}
								className={`status-option ${s}`}
								onClick={() => setStatus(s)}
							>
								{s === "resolved" ? <Icon.check size={15} /> : <Icon.alert size={15} />}
								{STATUS_LABEL[s]}
							</button>
						))}
					</div>
				</div>
				{memo && (
					<p className="item-meta">
						{memo.author}님이 {formatTime(memo.createdAt)}에 작성
						{memo.updatedAt !== memo.createdAt &&
							` · 마지막 수정 ${memo.updatedBy} ${formatTime(memo.updatedAt)}`}
					</p>
				)}
			</form>
		</Modal>
	);
}
