/** 오늘이면 "오후 4:10", 아니면 "12. 14. 오후 4:10" */
export function formatTime(ts: number) {
	const d = new Date(ts);
	const time = d.toLocaleTimeString("ko-KR", {
		hour: "numeric",
		minute: "2-digit",
	});
	if (d.toDateString() === new Date().toDateString()) return time;
	return `${d.getMonth() + 1}. ${d.getDate()}. ${time}`;
}
