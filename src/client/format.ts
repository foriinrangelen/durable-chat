/**
 * 시각을 한국어로 보여 주는 도우미. 모두 보는 사람 브라우저의 시간대를 따른다.
 * - formatTime: 메시지 옆 짧은 시각 (room.tsx, admin.tsx)
 * - formatDateTime: 날짜까지 다 쓴 시각 (search.tsx 검색 결과, rooms.tsx, admin.tsx)
 */

/**
 * 오늘이면 "오후 4:10", 아니면 "12. 14. 오후 4:10"
 * @param ts 밀리초 단위 시각 (Date.now() 값, 서버 메시지의 createdAt 등)
 */
export function formatTime(ts: number) {
	const d = new Date(ts);
	const time = d.toLocaleTimeString("ko-KR", {
		hour: "numeric",
		minute: "2-digit",
	});
	if (d.toDateString() === new Date().toDateString()) return time;
	return `${d.getMonth() + 1}. ${d.getDate()}. ${time}`;
}

/** "2026. 12. 15. 오후 4:10" (ts는 밀리초 단위 시각) */
export function formatDateTime(ts: number) {
	return new Date(ts).toLocaleString("ko-KR", {
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "2-digit",
	});
}
