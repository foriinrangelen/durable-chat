// 홈 화면에 추가했을 때 쓰는 서비스 워커.
// - 화면(HTML, JS, CSS, 아이콘)은 네트워크를 먼저 쓰고, 끊겼을 때만 저장해 둔 것을 쓴다.
//   (배포하면 바로 새 버전이 보이도록 캐시를 먼저 쓰지 않는다)
// - 로그인·채팅(/api, /parties)과 사진(/img)은 건드리지 않는다.
// - 알림을 누르면 열려 있는 채팅 창으로 간다.
//
// 등록: src/client/index.tsx가 https(또는 localhost)일 때만 navigator.serviceWorker.register("/sw.js")를 부른다.
// 휴대폰 크롬은 서비스 워커를 통해서만 알림을 띄울 수 있어서, notify.ts의 showNotification이 이 워커를 쓴다.
// 홈 화면 앱 설정(이름, 아이콘)은 public/manifest.webmanifest에 있다.
// 이 파일은 번들되지 않고 그대로 배포된다 (브라우저용 일반 JS).

// 캐시 이름. 저장해 두는 파일 목록(SHELL)을 바꾸면 숫자를 올린다 → activate 때 옛 캐시가 지워진다
const CACHE = "chat-shell-v2";
// 오프라인일 때 화면을 띄우는 데 필요한 최소 파일. 하나라도 없으면(404) 설치가 실패하니 주의
const SHELL = ["/", "/styles.css", "/dist/index.js", "/logo.webp", "/icon-192.png"];

// 설치: 화면 파일을 미리 받아 두고, 기다리지 않고 바로 새 워커로 바꾼다
self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(SHELL))
			.then(() => self.skipWaiting()),
	);
});

// 활성화: 이름이 다른 옛 캐시를 지우고, 이미 열린 탭도 바로 이 워커가 맡는다(clients.claim)
self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => self.clients.claim()),
	);
});

// 요청 가로채기: 네트워크 먼저, 실패하면 캐시
self.addEventListener("fetch", (event) => {
	const req = event.request;
	// 여기서 return하면 브라우저가 평소대로 처리한다 (서비스 워커가 끼지 않음)
	if (req.method !== "GET") return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	// 로그인 상태에 따라 답이 다른 API·웹소켓, 로그인한 사람만 보는 사진은 캐시하면 안 된다
	if (/^\/(api|parties|img)\//.test(url.pathname) || url.pathname === "/sw.js") return;

	// 주소창으로 들어오는 페이지(/, /admin, /r/<방>)는 모두 같은 index.html이라 "/" 하나로 저장한다
	const key = req.mode === "navigate" ? "/" : url.pathname;
	event.respondWith(
		fetch(req)
			.then((res) => {
				// 정상 응답(같은 주소, 200번대)만 최신 사본으로 저장해 둔다
				if (res.ok && res.type === "basic") {
					const copy = res.clone();
					caches.open(CACHE).then((cache) => cache.put(key, copy));
				}
				return res;
			})
			.catch(() =>
				caches.match(key).then((hit) => hit ?? new Response("오프라인입니다.", { status: 503 })),
			),
	);
});

// 알림을 누르면: 이 사이트 창이 열려 있으면 그 창을 앞으로, 없으면 새 창으로 방 목록("/")을 연다
self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	event.waitUntil(
		self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
			const open = list.find((c) => new URL(c.url).origin === self.location.origin);
			if (open) return open.focus();
			return self.clients.openWindow("/");
		}),
	);
});
