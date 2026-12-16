/**
 * 새 메시지 알림: 탭 제목의 안 읽은 개수, 소리, 브라우저 알림.
 * 설정은 이 브라우저에만 저장한다.
 *
 * - 설정 읽기/저장: loadNotifySettings / saveNotifySettings (localStorage "chat:notify")
 *   → account.tsx의 알림 설정 모달에서 바꾸고, room.tsx가 새 메시지가 올 때마다 읽는다
 * - 탭 제목: setBaseTitle(index.tsx가 방 이름으로), setUnreadTitle(room.tsx가 안 읽은 개수로)
 * - 소리: unlockSound(첫 클릭 때 준비) / playChime
 * - 브라우저 알림: showNotification. 서비스 워커(public/sw.js)가 있으면 그쪽으로 띄운다
 * 실제로 "언제 알릴지"(다른 탭을 보고 있는지, 나를 불렀는지)는 room.tsx가 판단한다.
 */

/** all: 모든 새 메시지, mention: 나(@아이디)나 @all을 부를 때만, off: 끄기 */
export type NotifyMode = "all" | "mention" | "off";
/** 알림 설정. sound가 false면 소리 없이 */
export type NotifySettings = { mode: NotifyMode; sound: boolean };

const KEY = "chat:notify";
// 안 읽은 개수를 뺀 원래 탭 제목. 처음에는 index.html의 <title>
let baseTitle = document.title;

/** 탭 제목 바꾸기 (방에 들어가면 방 이름). 안 읽은 개수는 그 앞에 붙는다 */
export function setBaseTitle(title: string) {
	baseTitle = title;
	document.title = title;
}

/**
 * 저장해 둔 알림 설정을 읽는다. 없거나 망가졌으면 기본값(나를 부를 때만, 소리 켬)
 * 저장소를 쓸 수 없는 환경(사생활 보호 모드 등)에서도 예외 없이 기본값을 돌려준다.
 */
export function loadNotifySettings(): NotifySettings {
	try {
		const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
		if (saved && ["all", "mention", "off"].includes(saved.mode)) {
			return { mode: saved.mode, sound: saved.sound !== false };
		}
	} catch {}
	return { mode: "mention", sound: true };
}

/** 알림 설정을 이 브라우저에 저장한다 (다른 기기와는 공유되지 않는다) */
export function saveNotifySettings(s: NotifySettings) {
	localStorage.setItem(KEY, JSON.stringify(s));
}

/** 브라우저 알림을 쓸 수 있는 환경인지. http 주소(같은 와이파이 접속)에서는 브라우저가 막는다 */
export function notificationSupport(): "ok" | "insecure" | "unsupported" {
	if (!("Notification" in window)) return "unsupported";
	if (!window.isSecureContext) return "insecure";
	return "ok";
}

/**
 * 탭 제목 앞에 안 읽은 개수를 붙인다. 예: "(3) 방 이름", 나를 부른 메시지가 있으면 "(3 @) 방 이름"
 * count가 0이면 원래 제목으로 돌린다.
 */
export function setUnreadTitle(count: number, mentioned: boolean) {
	document.title = count > 0 ? `(${count}${mentioned ? " @" : ""}) ${baseTitle}` : baseTitle;
}

// 소리를 내는 Web Audio 장치. 파일 없이 코드로 음을 만든다. 처음 클릭 전에는 null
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

/**
 * 짧은 "띵동"
 * @param strong true면 더 높은 음 (나를 부른 메시지, 알림 설정의 "들어 보기")
 * 아직 unlockSound 전이면 조용히 넘어간다.
 */
export function playChime(strong = false) {
	if (!audio) return;
	// 탭이 오래 쉬면 브라우저가 소리 장치를 멈춰 두므로 깨운다
	if (audio.state === "suspended") audio.resume();
	const now = audio.currentTime;
	// 두 음(Hz)을 0.14초 간격으로. 각 음은 빠르게 커졌다가 0.3초 동안 사라진다(딸깍 소리 없게)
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

/**
 * 브라우저 알림(화면 구석 알림)을 띄운다. 권한이 없거나 못 쓰는 환경이면 아무것도 하지 않는다.
 * @param title 알림 제목 (room.tsx는 "OOO님이 부름" / "OOO님의 메시지")
 * @param body 내용 한 줄
 * @param tag 같은 tag의 알림은 새것으로 바뀐다 (알림이 여러 개 쌓이지 않게)
 * 알림을 누르면 서비스 워커(sw.js의 notificationclick)나 아래 onclick이 채팅 창을 앞으로 가져온다.
 */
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
