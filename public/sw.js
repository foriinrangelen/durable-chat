// 홈 화면에 추가했을 때 쓰는 서비스 워커.
// - 화면(HTML, JS, CSS, 아이콘)은 네트워크를 먼저 쓰고, 끊겼을 때만 저장해 둔 것을 쓴다.
//   (배포하면 바로 새 버전이 보이도록 캐시를 먼저 쓰지 않는다)
// - 로그인·채팅(/api, /parties)과 사진(/img)은 건드리지 않는다.
// - 알림을 누르면 열려 있는 채팅 창으로 간다.

const CACHE = "chat-shell-v2";
const SHELL = ["/", "/styles.css", "/dist/index.js", "/logo.webp", "/icon-192.png"];

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(SHELL))
			.then(() => self.skipWaiting()),
	);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("fetch", (event) => {
	const req = event.request;
	if (req.method !== "GET") return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (/^\/(api|parties|img)\//.test(url.pathname) || url.pathname === "/sw.js") return;

	// 주소창으로 들어오는 페이지(/, /admin)는 모두 같은 index.html
	const key = req.mode === "navigate" ? "/" : url.pathname;
	event.respondWith(
		fetch(req)
			.then((res) => {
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
