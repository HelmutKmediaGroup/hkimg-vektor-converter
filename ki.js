/* HKIMG Vektor-Converter – KI-Freistellung direkt im Gerät.
   Modell: U²-Net (Apache-2.0), Laufzeit: ONNX Runtime Web (MIT). Kein externer Dienst.
   Das Modell liegt im eigenen App-Ordner (ki/u2net.onnx) und wird nach dem ersten Laden offline gespeichert. */

const SIZE = 320;          // Eingabegröße des Modells
const REFINE = 1600;       // Kantenverfeinerung bis zu dieser Kantenlänge
let sessP = null, ortMod = null;

async function session(prog) {
  if (sessP) return sessP;
  sessP = (async () => {
    ortMod = await import("./vendor/ort/ort.wasm.min.mjs");
    const ort = ortMod;
    ort.env.wasm.wasmPaths = new URL("./vendor/ort/", import.meta.url).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    const res = await fetch(new URL("./ki/u2net.onnx", import.meta.url));
    if (!res.ok) throw new Error("KI-Modell fehlt (ki/u2net.onnx). Bitte den Ordner „ki“ mit hochladen.");
    const total = +res.headers.get("content-length") || 88e6;
    const reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length; prog && prog("KI-Modell wird geladen " + Math.min(100, Math.round(got / total * 100)) + " %", 0.03 + 0.05 * got / total);
    }
    const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    return ort.InferenceSession.create(buf, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  })();
  sessP.catch(() => { sessP = null; });
  return sessP;
}

function toCanvas(img) {
  const c = new OffscreenCanvas(img.w, img.h);
  c.getContext("2d").putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  return c;
}
function scaled(src, w, h) {
  const c = new OffscreenCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

// Mittelwertfilter über Integralbild (Radius r)
function boxMean(a, W, H, r) {
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) { s += a[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + s; } }
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
      out[y * W + x] = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

// Ergebnis: {w, h, data: Uint8Array} Alphamaske (0 = Hintergrund, 255 = Motiv), max. 1600 px Kantenlänge
export async function aiMask(img, prog) {
  const sess = await session(prog);
  prog && prog("KI erkennt das Motiv", 0.09);
  const src = toCanvas(img);
  // Modell-Eingabe: 320×320, normiert wie beim Training
  const px = scaled(src, SIZE, SIZE), n = SIZE * SIZE, x = new Float32Array(3 * n);
  let mx = 1; for (let i = 0; i < n; i++) mx = Math.max(mx, px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = (px[i * 4 + c] / mx - mean[c]) / std[c];
  const out = await sess.run({ [sess.inputNames[0]]: new ortMod.Tensor("float32", x, [1, 3, SIZE, SIZE]) });
  const y = out[sess.outputNames[0]].data;
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
  const m8 = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const v = (y[i] - lo) / (hi - lo || 1) * 255; m8[i * 4] = m8[i * 4 + 1] = m8[i * 4 + 2] = v; m8[i * 4 + 3] = 255; }

  // Maske auf Verfeinerungsgröße bringen und Kanten am Originalbild ausrichten (Guided Filter)
  prog && prog("KI-Kanten werden verfeinert", 0.11);
  const s = Math.min(1, REFINE / Math.max(img.w, img.h)), W = Math.max(1, Math.round(img.w * s)), H = Math.max(1, Math.round(img.h * s));
  const mc = new OffscreenCanvas(SIZE, SIZE); mc.getContext("2d").putImageData(new ImageData(m8, SIZE, SIZE), 0, 0);
  const pm = scaled(mc, W, H), gi = scaled(src, W, H), N = W * H;
  const I = new Float32Array(N), p = new Float32Array(N);
  for (let i = 0; i < N; i++) { I[i] = (0.299 * gi[i * 4] + 0.587 * gi[i * 4 + 1] + 0.114 * gi[i * 4 + 2]) / 255; p[i] = pm[i * 4] / 255; }
  const r = Math.max(2, Math.round(Math.max(W, H) / SIZE * 1.5)), eps = 2e-3;
  const II = new Float32Array(N), Ip = new Float32Array(N);
  for (let i = 0; i < N; i++) { II[i] = I[i] * I[i]; Ip[i] = I[i] * p[i]; }
  const mI = boxMean(I, W, H, r), mp = boxMean(p, W, H, r), mII = boxMean(II, W, H, r), mIp = boxMean(Ip, W, H, r);
  const a = new Float32Array(N), b = new Float32Array(N);
  for (let i = 0; i < N; i++) { const v = mII[i] - mI[i] * mI[i], cv = mIp[i] - mI[i] * mp[i]; a[i] = cv / (v + eps); b[i] = mp[i] - a[i] * mI[i]; }
  const ma = boxMean(a, W, H, r), mb = boxMean(b, W, H, r);
  const data = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    // geführtes Ergebnis, an den sicheren Stellen der Rohmaske verankert
    let q = ma[i] * I[i] + mb[i];
    if (p[i] > 0.97) q = Math.max(q, p[i]); else if (p[i] < 0.03) q = Math.min(q, p[i]);
    data[i] = Math.max(0, Math.min(255, Math.round(q * 255)));
  }
  return { w: W, h: H, data };
}
