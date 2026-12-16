// sw.js — Đoàn Voice AI: cài ra màn hình chính + mở nhanh.
// Chỉ lưu phản hồi thành công (r.ok); đổi CACHE mỗi lần sửa giao diện.
const CACHE = "dva-20261217-1";
const SHELL = [
  "/", "/index.html", "/login.html", "/app.html",
  "/logo.png",
  "/manifest.webmanifest", "/install.js", "/auth.js", "/config.js",
  "/vendor/supabase.min.js",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // API luôn lấy thật từ máy chủ
  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
          return r;
        })
        .catch(() => caches.match(e.request).then((m) => m || caches.match("/index.html")))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then((m) => {
      const net = fetch(e.request).then((r) => {
        if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
        return r;
      }).catch(() => m);
      return m || net;
    })
  );
});
