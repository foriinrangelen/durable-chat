/**
 * 새 메시지 알림: 탭 제목의 안 읽은 개수, 소리, 브라우저 알림.
 * 설정은 이 브라우저에만 저장한다.
 */

export type NotifyMode = "all" | "mention" | "off";
export type NotifySettings = { mode: NotifyMode; sound: boolean };

const KEY = "chat:notify";
let baseTitle = document.title;

/** 탭 제목 바꾸기 (방에 들어가면 방 이름). 안 읽은 개수는 그 앞에 붙는다 */
export function setBaseTitle(title: string) {
	baseTitle = title;
	document.title = title;
}

export function loadNotifySettings(): NotifySettings {
	try {
		const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
		if (saved && ["all", "mention", "off"].includes(saved.mode)) {
			return { mode: saved.mode, sound: saved.sound !== false };
		}
	} catch {}
	return { mode: "mention", sound: true };
}

export function saveNotifySettings(s: NotifySettings) {
	localStorage.setItem(KEY, JSON.stringify(s));
}

/** 브라우저 알림을 쓸 수 있는 환경인지. http 주소(같은 와이파이 접속)에서는 브라우저가 막는다 */
export function notificationSupport(): "ok" | "insecure" | "unsupported" {
	if (!("Notification" in window)) return "unsupported";
	if (!window.isSecureContext) return "insecure";
	return "ok";
}

export function setUnreadTitle(count: number, mentioned: boolean) {
	document.title = count > 0 ? `(${count}${mentioned ? " @" : ""}) ${baseTitle}` : baseTitle;
}

let audio: AudioContext | null = null;

/** 브라우저는 사용자가 한 번 누른 뒤에야 소리를 허락한다. 첫 클릭 때 준비해 둔다 */
export function unlockSound() {
	if (audio) return;
	try {
		audio = new AudioContext();
	} catch {
		audio = null;
	}
}

/** 짧은 "띵동" */
export function playChime(strong = false) {
	if (!audio) return;
	if (audio.state === "suspended") audio.resume();
	const now = audio.currentTime;
	const notes = strong ? [880, 1175] : [784, 1046];
	notes.forEach((freq, i) => {
		const osc = audio!.createOscillator();
		const gain = audio!.createGain();
		osc.type = "sine";
		osc.frequency.value = freq;
		const t = now + i * 0.14;
		gain.gain.setValueAtTime(0.0001, t);
		gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
		gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
		osc.connect(gain).connect(audio!.destination);
		osc.start(t);
		osc.stop(t + 0.32);
	});
}

export async function showNotification(title: string, body: string, tag: string) {
	if (notificationSupport() !== "ok" || Notification.permission !== "granted") return;
	const options = { body, tag, icon: "/icon-192.png", badge: "/icon-192.png" };
	try {
		// 휴대폰 크롬은 서비스 워커를 거쳐야만 알림을 띄울 수 있다
		const reg = await navigator.serviceWorker?.getRegistration();
		if (reg) {
			await reg.showNotification(title, options);
			return;
		}
		const n = new Notification(title, options);
		n.onclick = () => {
			window.focus();
			n.close();
		};
	} catch {
		// 알림을 못 띄워도 채팅에는 영향 없음
	}
}
