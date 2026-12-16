import React from "react";

/** 모두에게 알리는 멘션 */
export const MENTION_ALL = "all";

// 맨 앞이나 공백 뒤의 @아이디 (이메일 주소의 @는 잡지 않는다)
const MENTION_RE = /(^|\s)@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])/g;

/** 메시지에 들어 있는 멘션 아이디(소문자) */
export function mentionsIn(text: string): Set<string> {
	const found = new Set<string>();
	for (const m of text.matchAll(MENTION_RE)) found.add(m[2].toLowerCase());
	return found;
}

/** 나를(또는 모두를) 부른 메시지인지 */
export function mentionsMe(text: string, me: string) {
	const found = mentionsIn(text);
	return found.has(me.toLowerCase()) || found.has(MENTION_ALL);
}

/** 메시지 본문에서 @아이디를 강조해서 그린다. 실제로 있는 아이디(또는 @all)만 */
export function renderWithMentions(text: string, me: string, known: Set<string>) {
	const parts: React.ReactNode[] = [];
	let last = 0;
	for (const m of text.matchAll(MENTION_RE)) {
		const name = m[2];
		const lower = name.toLowerCase();
		if (lower !== MENTION_ALL && !known.has(lower)) continue;
		const start = m.index! + m[1].length; // 앞의 공백은 그대로 둔다
		if (start > last) parts.push(text.slice(last, start));
		const self = lower === me.toLowerCase() || lower === MENTION_ALL;
		parts.push(
			<span key={start} className={self ? "mention me" : "mention"}>
				@{name}
			</span>,
		);
		last = start + name.length + 1;
	}
	if (last === 0) return text;
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}
