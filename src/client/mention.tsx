/**
 * @멘션 규칙 한곳 모음.
 * - mentionsIn / mentionsMe: 메시지가 나를(또는 @all로 모두를) 불렀는지 판단 → room.tsx가 알림·강조에 쓴다
 * - renderWithMentions: 메시지 본문의 @아이디를 강조해서 그린다 → room.tsx의 메시지 목록
 * - MENTION_ALL: composer.tsx 자동완성에서 @all 후보로 쓴다
 * 아이디 모양(영문/숫자/밑줄 3~20자)은 shared.ts의 USERNAME_PATTERN과 맞춰 둔다.
 */
import React from "react";

/** 모두에게 알리는 멘션 */
export const MENTION_ALL = "all";

// 맨 앞이나 공백 뒤의 @아이디 (이메일 주소의 @는 잡지 않는다)
// m[1]은 앞의 공백(또는 빈 문자열), m[2]는 아이디. 뒤에 아이디 글자가 더 이어지면(21자 이상) 잡지 않는다.
// g 플래그라 matchAll로만 쓴다 (test/exec로 쓰면 lastIndex가 남는다)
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

/**
 * 메시지 본문에서 @아이디를 강조해서 그린다. 실제로 있는 아이디(또는 @all)만
 * @param text 메시지 본문
 * @param me 내 아이디. 나를 부른 멘션(과 @all)은 "mention me"로 더 눈에 띄게
 * @param known 가입한 아이디(소문자) 모음
 * @returns 멘션이 없으면 text 그대로, 있으면 글자와 <span>이 섞인 배열
 */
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
		last = start + name.length + 1; // "@" 한 글자 + 아이디
	}
	// 강조할 멘션이 하나도 없었으면 배열을 만들지 않고 글 그대로
	if (last === 0) return text;
	if (last < text.length) parts.push(text.slice(last));
	return parts;
}
