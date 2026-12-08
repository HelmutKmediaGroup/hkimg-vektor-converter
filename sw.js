/* HKIMG Vektor-Converter – Offline-Cache. Version 2026-12-08g */
const CACHE = "hkimg-vektor-20261208g";
const KI_CACHE = "hkimg-vektor-ki";
const FONT_CACHE = "hkimg-vektor-fonts-1";
const FILES = ["index.html", "app.js", "worker.js", "tracer.js", "ki.js", "decoders.js", "export.js", "presets.js", "house.js", "planar.js", "fontmatch.js", "fonttext.js", "fontlib.js", "cmyk-lut.js", "fonts.css", "manifest.webmanifest",
  "vendor/utif.mjs", "vendor/fontkit.mjs", "vendor/jpx.mjs", "vendor/jxl.mjs", "vendor/jxl_dec.wasm", "vendor/jszip.min.js",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png", "favicon-64.png"];

self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  // nur eigene alte Versionen löschen (andere HKIMG-Apps auf derselben Domain bleiben unberührt)
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("hkimg-vektor-") && k !== CACHE && k !== KI_CACHE && k !== FONT_CACHE && k !== "hkimg-vektor-share").map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const r = e.request, url = new URL(r.url);
  // Teilen-Menü (Android): Dateien zwischenspeichern und die App öffnen
  if (r.method === "POST" && url.pathname.endsWith("/index.html")) {
    e.respondWith((async () => {
      const fd = await r.formData(); const c = await caches.open("hkimg-vektor-share");
      let i = 0;
      for (const f of fd.getAll("files")) {
        if (!(f instanceof File)) continue;
        await c.put(`share/${Date.now()}-${i++}`, new Response(f, { headers: { "x-name": encodeURIComponent(f.name), "content-type": f.type || "application/octet-stream" } }));
      }
      return Response.redirect("./index.html?share=1", 303);
    })());
    return;
  }
  if (r.method !== "GET") return;
  // KI-Modell und KI-Laufzeit: beim ersten Einsatz vom eigenen Server, danach offline
  if (url.origin === location.origin && (url.pathname.includes("/ki/") || url.pathname.includes("/vendor/ort/"))) {
    e.respondWith(caches.open(KI_CACHE).then(async c => {
      const hit = await c.match(r); if (hit) return hit;
      const res = await fetch(r); if (res.ok) c.put(r, res.clone()); return res;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // Schriftbibliothek: Index und einzelne Schriften beim ersten Gebrauch speichern, danach offline
  if (url.pathname.includes("/fonts/index.") || url.pathname.includes("/fonts/lib/")) {
    e.respondWith(caches.open(FONT_CACHE).then(async c => {
      const hit = await c.match(r, { ignoreSearch: true }); if (hit) return hit;
      const res = await fetch(r); if (res.ok) c.put(r, res.clone()); return res;
    }));
    return;
  }
  // Seite und Manifest: erst Netz (für Updates), sonst Cache. Übrige Dateien: erst Cache.
  if (url.pathname.endsWith("/manifest.webmanifest")) {
    e.respondWith(fetch(r).then(res => { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); return res; }).catch(() => caches.match(r)));
    return;
  }
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).then(res => { const cp = res.clone(); caches.open(CACHE).then(c => c.put("index.html", cp)); return res; }).catch(() => caches.match("index.html")));
    return;
  }
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => hit || fetch(r)));
});
