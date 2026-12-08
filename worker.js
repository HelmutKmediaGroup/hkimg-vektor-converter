/* HKIMG Vektor-Converter – Rechenkern (läuft im Hintergrund-Thread).
   Ablauf: Datei lesen → Arbeitsauflösung → Hintergrund freistellen → glätten →
   Farben reduzieren → Störpixel entfernen → je Farbebene mit dem eigenen Nachzeichner (tracer.js) in Bézierkurven umsetzen. */
import { traceMask, gaussField } from "./tracer.js";
import { dissolveSlivers, planarTrace } from "./planar.js";
import { findText, matchText, glyphPath } from "./fonttext.js";
import { getLib, getFont, fontData, describeFont } from "./fontlib.js";
import { CHARS } from "./fontmatch.js";
import { aiMask } from "./ki.js";
import { decodeImage } from "./decoders.js";
import { PRESETS } from "./presets.js";

let JOB = 0;

onmessage = async (e) => {
  const m = e.data;
  const id = m.id;
  const prog = (t, p) => postMessage({ id, type: "progress", text: t, p });
  if (m.type === "fontData") { fontData(m.key, m.buf); return; }
  try {
    if (m.type === "describeFont") { postMessage({ id, type: "described", styles: describeFont(m.buf, m.name) }); return; }
    if (m.type === "decode") {
      // Nur lesen (für KI-Freistellung im Hauptthread)
      prog("Datei wird gelesen", 0.05);
      const img = await decodeImage(m.blob, m.name);
      const lim = m.maxSide || 4096;
      const f = Math.min(1, lim / Math.max(img.w, img.h));
      const blob = await toPng(img, f);
      postMessage({ id, type: "decoded", blob, w: img.w, h: img.h });
      return;
    }
    if (m.type === "trace") {
      prog("Datei wird gelesen", 0.02);
      const img = await decodeImage(m.blob, m.name);
      const preview = await toPng(img, Math.min(1, 1600 / Math.max(img.w, img.h)));
      postMessage({ id, type: "preview", blob: preview, w: img.w, h: img.h });
      const res = await vectorize(img, m.settings, prog, m.aiMask, mask => postMessage({ id, type: "aimask", mask }));
      const transfer = [];
      for (const L of res.layers) transfer.push(L.ops.buffer, L.pts.buffer);
      postMessage({ id, type: "done", result: res }, transfer);
    }
  } catch (err) {
    postMessage({ id, type: "error", message: (err && err.message) || String(err) });
  }
};

async function toPng(img, f) {
  const c = new OffscreenCanvas(img.w, img.h);
  c.getContext("2d").putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  if (f >= 1) return c.convertToBlob({ type: "image/png" });
  const w = Math.max(1, Math.round(img.w * f)), h = Math.max(1, Math.round(img.h * f));
  const d = new OffscreenCanvas(w, h), g = d.getContext("2d");
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.drawImage(c, 0, 0, w, h);
  return d.convertToBlob({ type: "image/png" });
}

/* ---------- Bildaufbereitung ---------- */

function resample(img, W, H) {
  if (W === img.w && H === img.h) return img;
  const c = new OffscreenCanvas(img.w, img.h);
  c.getContext("2d").putImageData(new ImageData(img.data, img.w, img.h), 0, 0);
  // In Stufen verkleinern bzw. vergrößern für saubere Kanten
  let src = c, sw = img.w, sh = img.h;
  while (sw / W > 2.2 || sh / H > 2.2) {
    const nw = Math.max(W, Math.round(sw / 2)), nh = Math.max(H, Math.round(sh / 2));
    const t = new OffscreenCanvas(nw, nh), g = t.getContext("2d");
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, nw, nh); src = t; sw = nw; sh = nh;
  }
  const d = new OffscreenCanvas(W, H), g = d.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, W, H);
  return { w: W, h: H, data: g.getImageData(0, 0, W, H).data };
}

// Gauß-Annäherung durch drei Boxfilter, auf einer Ebene (Uint8)
function boxSizes(sigma) {
  const n = 3, wIdeal = Math.sqrt((12 * sigma * sigma / n) + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2, m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const s = []; for (let i = 0; i < n; i++) s.push(((i < m ? wl : wu) - 1) / 2);
  return s;
}
function boxH(src, dst, W, H, r) {
  const iarr = 1 / (r + r + 1);
  for (let y = 0; y < H; y++) {
    const row = y * W; let acc = 0;
    for (let x = -r - 1; x < r; x++) acc += src[row + Math.min(W - 1, Math.max(0, x))];
    for (let x = 0; x < W; x++) {
      acc += src[row + Math.min(W - 1, x + r)] - src[row + Math.max(0, x - r - 1)];
      dst[row + x] = acc * iarr + 0.5;
    }
  }
}
function boxV(src, dst, W, H, r) {
  const iarr = 1 / (r + r + 1);
  for (let x = 0; x < W; x++) {
    let acc = 0;
    for (let y = -r - 1; y < r; y++) acc += src[Math.min(H - 1, Math.max(0, y)) * W + x];
    for (let y = 0; y < H; y++) {
      acc += src[Math.min(H - 1, y + r) * W + x] - src[Math.max(0, y - r - 1) * W + x];
      dst[y * W + x] = acc * iarr + 0.5;
    }
  }
}
function blurPlane(p, W, H, sigma, tmp) {
  if (sigma < 0.35) return p;
  for (const r0 of boxSizes(sigma)) {
    const r = Math.max(0, Math.round(r0)); if (!r) continue;
    boxH(p, tmp, W, H, r); boxV(tmp, p, W, H, r);
  }
  return p;
}

const SRGB2LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; SRGB2LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function oklab(r, g, b, out, o) {
  const R = SRGB2LIN[r], G = SRGB2LIN[g], B = SRGB2LIN[b];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  out[o] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  out[o + 1] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  out[o + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
}
function lin2srgb(v) { v = Math.max(0, Math.min(1, v)); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)); }
// Gruppen zusammenlegen bis nur noch n übrig sind (Ward: kleinste Zunahme der Streuung zuerst)
function mergeToN(samp, ns, C, k, n, ends = []) {
  const cnt = new Float64Array(k), sum = new Float64Array(k * 3);
  for (let i = 0; i < ns; i++) {
    let b = 0, bd = Infinity; for (let q = 0; q < k; q++) { const d = (samp[i * 3] - C[q * 3]) ** 2 + (samp[i * 3 + 1] - C[q * 3 + 1]) ** 2 + (samp[i * 3 + 2] - C[q * 3 + 2]) ** 2; if (d < bd) { bd = d; b = q; } }
    cnt[b]++; sum[b * 3] += samp[i * 3]; sum[b * 3 + 1] += samp[i * 3 + 1]; sum[b * 3 + 2] += samp[i * 3 + 2];
  }
  const alive = []; for (let q = 0; q < k; q++) if (cnt[q] > 0) alive.push(q);
  const cen = q => [sum[q * 3] / cnt[q], sum[q * 3 + 1] / cnt[q], sum[q * 3 + 2] / cnt[q]];
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const into = (q, p) => { cnt[p] += cnt[q]; for (let j = 0; j < 3; j++) sum[p * 3 + j] += sum[q * 3 + j]; alive.splice(alive.indexOf(q), 1); };
  // 1. Mischfarben aus der Kantenglättung (liegen zwischen zwei größeren Farben oder Farbe und Hintergrund) auflösen,
  //    damit „3 Farben“ bei einem zweifarbigen Logo nicht einen Kantensaum als dritte Farbe behält
  for (let changed = true; changed && alive.length > 1;) {
    changed = false;
    const order = alive.slice().sort((a, b) => cnt[a] - cnt[b]);
    for (const c of order) {
      const pc = cen(c), others = alive.filter(q => q !== c).map(q => ({ p: cen(q), w: cnt[q], q }));
      const E = others.concat(ends.map(e => ({ p: e, w: Infinity, q: -1 })));
      let blend = false;
      for (let a = 0; a < E.length && !blend; a++) for (let b = a + 1; b < E.length && !blend; b++)
        if (cnt[c] < 0.5 * Math.min(E[a].w, E[b].w) && (E[a].q >= 0 || E[b].q >= 0) && isBlend(pc, E[a].p, E[b].p, 0.025)) blend = true;
      if (!blend) continue;
      let t = others[0].q, td = Infinity; for (const o of others) { const d = d2(pc, o.p); if (d < td) { td = d; t = o.q; } }
      into(c, t); changed = true; break;
    }
  }
  // 2. Auf die gewünschte Anzahl zusammenlegen
  while (alive.length > n) {
    let best = null, bc = Infinity;
    for (let a = 0; a < alive.length; a++) for (let b = a + 1; b < alive.length; b++) {
      const p = alive[a], q = alive[b], cp = cen(p), cq = cen(q);
      const cost = cnt[p] * cnt[q] / (cnt[p] + cnt[q]) * ((cp[0] - cq[0]) ** 2 + (cp[1] - cq[1]) ** 2 + (cp[2] - cq[2]) ** 2);
      if (cost < bc) { bc = cost; best = [a, b]; }
    }
    into(alive[best[1]], alive[best[0]]);
  }
  const C2 = new Float32Array(alive.length * 3); alive.forEach((q, j) => C2.set(cen(q), j * 3));
  return { C: C2, k: alive.length };
}

// CIELAB (D65) für Farbabstände in ΔE
function cielab(r, g, b) {
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function oklab2rgb(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [lin2srgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
          lin2srgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
          lin2srgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
}

function otsu(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; t = i; }
  }
  return t;
}

/* ---------- Hintergrund ---------- */

function detectBackground(R, G, B, A, W, H) {
  const idx = [];
  for (let x = 0; x < W; x++) { idx.push(x, (H - 1) * W + x); }
  for (let y = 1; y < H - 1; y++) { idx.push(y * W, y * W + W - 1); }
  const bins = new Map(); let opaque = 0;
  for (const i of idx) {
    if (A[i] < 128) continue; opaque++;
    const k = ((R[i] >> 3) << 10) | ((G[i] >> 3) << 5) | (B[i] >> 3);
    bins.set(k, (bins.get(k) || 0) + 1);
  }
  if (opaque < idx.length * 0.5) return null; // Rand ist schon überwiegend transparent
  let bk = 0, bc = -1; for (const [k, c] of bins) if (c > bc) { bc = c; bk = k; }
  const cr = ((bk >> 10) << 3) + 4, cg = (((bk >> 5) & 31) << 3) + 4, cb = ((bk & 31) << 3) + 4;
  let n = 0, sr = 0, sg = 0, sb = 0;
  for (const i of idx) {
    if (A[i] < 128) continue;
    const d = (R[i] - cr) ** 2 + (G[i] - cg) ** 2 + (B[i] - cb) ** 2;
    if (d < 32 * 32) { n++; sr += R[i]; sg += G[i]; sb += B[i]; }
  }
  if (n < opaque * 0.5) return null; // kein einheitlicher Hintergrund
  return [sr / n, sg / n, sb / n];
}

function removeBackground(R, G, B, A, W, H, bg, mode, tol, leak = 0) {
  const N = W * H, T2 = tol * tol;
  const dist2 = i => (R[i] - bg[0]) ** 2 + (G[i] - bg[1]) ** 2 + (B[i] - bg[2]) ** 2;
  const gone = new Uint8Array(N);
  if (mode === "all") {
    for (let i = 0; i < N; i++) if (A[i] > 0 && dist2(i) < T2) gone[i] = 1;
  } else {
    const st = new Int32Array(N); let sp = 0;
    const push = i => { if (!gone[i] && A[i] > 0 && dist2(i) < T2) { gone[i] = 1; st[sp++] = i; } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
    while (sp) {
      const i = st[--sp], x = i % W;
      if (x > 0) push(i - 1); if (x < W - 1) push(i + 1);
      if (i >= W) push(i - W); if (i < N - W) push(i + W);
    }
    // Zweiter Lauf: durch schmale, verrauschte Brücken (JPEG-Artefakte in engen Zwischenräumen)
    // hindurch weitere Hintergrundflächen erreichen. Echte Innenflächen (Buchstabeninnenräume) liegen
    // hinter einer durchgehenden Motivlinie und bleiben erhalten.
    if (leak > 0) {
      const L2 = (tol * 1.8) ** 2, used = new Uint8Array(N).fill(255), q = new Int32Array(N * 2); let qh = 0, qt = 0;
      for (let i = 0; i < N; i++) if (gone[i]) { used[i] = 0; q[qt++] = i; }
      while (qh < qt) {
        const i = q[qh++ % (N * 2)], x = i % W, u = used[i];
        const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1];
        for (const j of nb) {
          if (j < 0 || A[j] === 0) continue;
          const d = dist2(j); let nu;
          if (d < T2) nu = 0; else if (d < L2) nu = u + 1; else continue;
          if (nu > leak || nu >= used[j]) continue;
          used[j] = nu; if (nu === 0) gone[j] = 1;
          q[qt++ % (N * 2)] = j;
        }
      }
    }
  }
  // Weiche Kante: Übergangspixel am Rand der entfernten Fläche anteilig transparent
  const band = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!gone[i]) continue;
    for (let dy = -2; dy <= 2; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue;
      for (let dx = -2; dx <= 2; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; const j = yy * W + xx; if (!gone[j]) band[j] = 1; } }
  }
  const soft = tol * 1.6;
  for (let i = 0; i < N; i++) {
    if (gone[i]) { A[i] = 0; continue; }
    if (band[i]) {
      const d = Math.sqrt(dist2(i));
      if (d < soft) {
        const a = Math.max(0, Math.min(1, (d - tol) / (soft - tol)));
        // Farbe von der Hintergrundfarbe „entmischen“ (kein heller Saum)
        if (a > 0.05) { R[i] = clamp8((R[i] - (1 - a) * bg[0]) / a); G[i] = clamp8((G[i] - (1 - a) * bg[1]) / a); B[i] = clamp8((B[i] - (1 - a) * bg[2]) / a); }
        A[i] = Math.round(A[i] * a);
      }
    }
  }
  return band;
}
const clamp8 = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);

/* ---------- Farbreduktion ---------- */

function kmeans(samples, n, k, iters, grayOnly) {
  // samples: Float32Array (n*3, Oklab). k-means++ Start
  const C = new Float32Array(k * 3), d2 = new Float32Array(n).fill(Infinity);
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let first = Math.floor(rnd() * n); C[0] = samples[first * 3]; C[1] = samples[first * 3 + 1]; C[2] = samples[first * 3 + 2];
  let have = 1;
  for (; have < k; have++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 3, c = (have - 1) * 3;
      const d = (samples[o] - C[c]) ** 2 + (samples[o + 1] - C[c + 1]) ** 2 + (samples[o + 2] - C[c + 2]) ** 2;
      if (d < d2[i]) d2[i] = d; sum += d2[i];
    }
    if (sum <= 1e-9) break;
    let r = rnd() * sum, pick = n - 1;
    for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { pick = i; break; } }
    C[have * 3] = samples[pick * 3]; C[have * 3 + 1] = samples[pick * 3 + 1]; C[have * 3 + 2] = samples[pick * 3 + 2];
  }
  k = have;
  const asg = new Uint16Array(n), acc = new Float64Array(k * 4);
  for (let it = 0; it < iters; it++) {
    acc.fill(0);
    for (let i = 0; i < n; i++) {
      const o = i * 3; let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { const q = c * 3; const d = (samples[o] - C[q]) ** 2 + (samples[o + 1] - C[q + 1]) ** 2 + (samples[o + 2] - C[q + 2]) ** 2; if (d < bd) { bd = d; best = c; } }
      asg[i] = best; const a = best * 4; acc[a] += samples[o]; acc[a + 1] += samples[o + 1]; acc[a + 2] += samples[o + 2]; acc[a + 3]++;
    }
    let moved = 0;
    for (let c = 0; c < k; c++) {
      const a = c * 4; if (!acc[a + 3]) continue;
      const nl = acc[a] / acc[a + 3], na = grayOnly ? 0 : acc[a + 1] / acc[a + 3], nb = grayOnly ? 0 : acc[a + 2] / acc[a + 3];
      moved += Math.abs(nl - C[c * 3]) + Math.abs(na - C[c * 3 + 1]) + Math.abs(nb - C[c * 3 + 2]);
      C[c * 3] = nl; C[c * 3 + 1] = na; C[c * 3 + 2] = nb;
    }
    if (moved < 1e-5) break;
  }
  return { C, k };
}

/* ---------- Hauptfunktion ---------- */

// Vergrößerte Pixelgrafik erkennen (jeder Bildpunkt als b×b-Block, z. B. „pixelig“ hochgezogen):
// innerhalb der Blöcke kaum Helligkeitssprünge, an den Blockgrenzen viele.
function detectBlocks(src) {
  const { w, h, data } = src;
  if (w < 48 || h < 48) return null;
  const lum = i => 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
  const profile = (horiz) => {
    const n = horiz ? w : h, m = horiz ? h : w, D = new Float64Array(n - 1), step = Math.max(1, Math.floor(m / 400));
    for (let a = 0; a < m; a += step) for (let x = 0; x < n - 1; x++) {
      const i = horiz ? (a * w + x) * 4 : (x * w + a) * 4, j = horiz ? i + 4 : i + w * 4;
      D[x] += Math.abs(lum(i) - lum(j));
    }
    return D;
  };
  const best = D => {
    let tot = 0; for (const v of D) tot += v; if (tot <= 0) return null;
    // Anteil der Sprünge, der genau auf Blockgrenzen liegt; größte Blockgröße mit fast allen Sprüngen gewinnt
    let res = null;
    for (let b = 2; b <= 24; b++) {
      let bp = null;
      for (let p = 0; p < b; p++) {
        let sb = 0; for (let x = (p + b - 1) % b; x < D.length; x += b) sb += D[x];
        const fr = sb / tot; if (!bp || fr > bp.fr) bp = { b, p, fr };
      }
      if (bp.fr > 0.82) res = bp;
    }
    return res;
  };
  const bx = best(profile(true)), by = best(profile(false));
  if (!bx || !by || bx.b !== by.b) return null;
  return { b: bx.b, px: bx.p, py: by.p };
}
function unblock(src, blk) {
  const { b, px, py } = blk, w2 = Math.floor((src.w - px) / b), h2 = Math.floor((src.h - py) / b);
  const out = new Uint8ClampedArray(w2 * h2 * 4), d = src.data;
  // Blockmitte nehmen (Kanten des Blocks sind durch JPEG verschmiert)
  const lo = Math.floor(b / 4), hi = Math.max(lo + 1, b - Math.floor(b / 4)), cnt = (hi - lo) * (hi - lo);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    let r = 0, g = 0, bl = 0, a = 0;
    for (let yy = lo; yy < hi; yy++) for (let xx = lo; xx < hi; xx++) {
      const i = ((py + y * b + yy) * src.w + px + x * b + xx) * 4; r += d[i]; g += d[i + 1]; bl += d[i + 2]; a += d[i + 3];
    }
    const o = (y * w2 + x) * 4; out[o] = r / cnt; out[o + 1] = g / cnt; out[o + 2] = bl / cnt; out[o + 3] = a / cnt;
  }
  return { w: w2, h: h2, data: out };
}

async function vectorize(src0, S, prog, cachedMask, onMask) {
  const job = ++JOB;
  refinePalette.noise = 0;
  // Blockig vergrößerte Vorlagen auf ihre echte Auflösung zurückführen, sonst entstehen Treppenstufen
  const blk = S.motiv === "foto" ? null : detectBlocks(src0);
  const src = blk ? unblock(src0, blk) : src0;
  if (blk) prog("Pixelraster " + blk.b + " × " + blk.b + " erkannt", 0.04);
  const P = PRESETS[S.preset] || PRESETS.hoch;
  const motiv = S.motiv || "logo";
  const detail = (S.detail ?? 60) / 100;      // 0..1
  const smoothK = 0.35 + 1.3 * ((S.smooth ?? 50) / 100);
  const L0 = Math.max(src.w, src.h);

  // Arbeitsauflösung: kleine Bilder hochrechnen (glatte Kurven), große begrenzen
  const isColor = P.kind === "color" || P.kind === "gray";
  const nCol = Math.max(2, Math.min(64, S.colors || 8));
  let maxW = Math.round((S.limit || 3600) * (0.62 + 0.38 * detail));
  if (isColor && nCol > 24) maxW = Math.min(maxW, Math.round(2400 + 1200 * detail));
  const minW = Math.min(maxW, 1400 + Math.round(1000 * detail));
  let f = 1;
  if (L0 < minW) f = Math.min(6, minW / L0);
  else if (L0 > maxW) f = maxW / L0;
  const W = Math.max(1, Math.round(src.w * f)), H = Math.max(1, Math.round(src.h * f));
  f = W / src.w;
  prog("Arbeitsauflösung " + W + " × " + H + " px", 0.06);
  const img = resample(src, W, H);
  const N = W * H, d = img.data;
  const R = new Uint8Array(N), G = new Uint8Array(N), B = new Uint8Array(N), A = new Uint8Array(N);
  for (let i = 0, o = 0; i < N; i++, o += 4) { R[i] = d[o]; G[i] = d[o + 1]; B[i] = d[o + 2]; A[i] = d[o + 3]; }

  // KI-Freistellung im Gerät
  if (S.bg === "ai") {
    let m = cachedMask;
    if (!m) { m = await aiMask(src, prog); onMask && onMask({ w: m.w, h: m.h, data: m.data.slice() }); }
    const g = new Uint8ClampedArray(m.w * m.h * 4);
    for (let i = 0; i < m.w * m.h; i++) { g[i * 4] = g[i * 4 + 1] = g[i * 4 + 2] = m.data[i]; g[i * 4 + 3] = 255; }
    const c = new OffscreenCanvas(m.w, m.h); c.getContext("2d").putImageData(new ImageData(g, m.w, m.h), 0, 0);
    const d2 = new OffscreenCanvas(W, H), g2 = d2.getContext("2d", { willReadFrequently: true });
    g2.imageSmoothingEnabled = true; g2.imageSmoothingQuality = "high"; g2.drawImage(c, 0, 0, W, H);
    const al = g2.getImageData(0, 0, W, H).data;
    for (let i = 0; i < N; i++) if (al[i * 4] < A[i]) A[i] = al[i * 4];
  }

  // Farben vor der Hintergrundentfernung (für die Kantenlage zum Hintergrund)
  const Rp = R.slice(), Gp = G.slice(), Bp = B.slice(), Ap = A.slice();
  // Hintergrund
  let band = null, bgInfo = null;
  if (S.bg === "auto" || S.bg === "all") {
    const bg = detectBackground(R, G, B, A, W, H);
    if (bg) {
      const tol = motiv === "foto" ? 28 : 40;
      band = removeBackground(R, G, B, A, W, H, bg, S.bg, tol, motiv === "foto" ? 0 : Math.max(1, Math.round(f * 0.8)));
      bgInfo = bg.map(Math.round);
    }
  }
  if (job !== JOB) throw new Error("abgebrochen");
  prog("Glätten", 0.12);
  // Unveränderte Farben für Flächenfarbe und Kantenlage aufheben
  const R0 = R.slice(), G0 = G.slice(), B0 = B.slice(), A0 = A.slice();
  const precise = motiv !== "foto";

  // Kanten glätten: vormultipliziert weichzeichnen (kein dunkler Rand an transparenten Stellen)
  const sigma = P.smooth * smoothK * f;
  const tmp = new Uint8Array(N);
  const hasAlpha = A.some(v => v < 250);
  const pr = new Uint8Array(N), pg = new Uint8Array(N), pb = new Uint8Array(N), pa = new Uint8Array(A);
  for (let i = 0; i < N; i++) { const a = A[i] / 255; pr[i] = R[i] * a + 0.5; pg[i] = G[i] * a + 0.5; pb[i] = B[i] * a + 0.5; }
  blurPlane(pr, W, H, sigma, tmp); blurPlane(pg, W, H, sigma, tmp); blurPlane(pb, W, H, sigma, tmp);
  // Alphakante: leicht stärker glätten, dann bei 50 % schneiden → glatte Außenkontur
  blurPlane(pa, W, H, Math.max(sigma, 0.6 * f), tmp);
  const opaque = new Uint8Array(N); let nOpaque = 0;
  for (let i = 0; i < N; i++) {
    if (pa[i] >= 128) { opaque[i] = 1; nOpaque++; const k = 255 / pa[i]; R[i] = clamp8(pr[i] * k); G[i] = clamp8(pg[i] * k); B[i] = clamp8(pb[i] * k); }
  }
  if (!nOpaque) throw new Error("Nach dem Freistellen ist nichts mehr übrig. Hintergrund-Option auf „Beibehalten“ stellen.");
  if (job !== JOB) throw new Error("abgebrochen");

  const labels = new Uint8Array(N).fill(255);
  let bwThr = null;
  let palette = []; // [r,g,b]
  const speck = Math.max(1, Math.round(P.speck * (1.6 - 1.2 * detail) * f * f));

  if (P.kind === "color" || P.kind === "gray") {
    prog("Farben werden ermittelt", 0.18);
    const gray = P.kind === "gray";
    // Stichprobe (ohne Übergangssaum zum Hintergrund)
    const target = 90000, step = Math.max(1, Math.floor(nOpaque / target));
    const samp = new Float32Array(Math.ceil(nOpaque / step) * 3 + 3), lab = new Float32Array(3);
    let n = 0, cnt = 0;
    for (let i = 0; i < N; i++) {
      if (!opaque[i]) continue;
      if ((cnt++ % step) !== 0) continue;
      if (band && band[i]) continue;
      oklab(R[i], G[i], B[i], samp, n * 3);
      if (gray) { samp[n * 3 + 1] = 0; samp[n * 3 + 2] = 0; }
      n++;
    }
    if (!n) { for (let i = 0; i < N; i++) if (opaque[i]) { oklab(R[i], G[i], B[i], samp, 0); n = 1; break; } }
    // Feste Farbanzahl (2, 3, 4 … Farben): erst feiner aufteilen, dann die „billigsten“ Gruppen zusammenlegen.
    // Mischfarben aus der Kantenglättung liegen zwischen echten Farben und verschwinden so zuerst.
    const fixedN = typeof P.colors === "number" && P.kind === "color";
    let { C, k } = kmeans(samp, n, Math.min(fixedN ? Math.min(24, nCol * 3 + 2) : nCol, n), 24, gray);
    if (fixedN && k > 1) {
      const lb = rgb => { const t = new Float32Array(3); oklab(rgb[0], rgb[1], rgb[2], t, 0); return t; };
      const ends = bgInfo ? [lb(bgInfo)] : hasAlpha ? [lb([255, 255, 255]), lb([0, 0, 0])] : [];
      ({ C, k } = mergeToN(samp, n, C, k, nCol, ends));
    }
    // Kleine, aber deutlich andere Farben (z. B. farbiges Logo auf großer Fläche) nicht verlieren:
    // Stichproben weit weg von allen Zentren getrennt clustern und als eigene Farben aufnehmen
    const distinct = new Set();
    if (!gray && !fixedN && n > 50) {
      const far = [];
      for (let i = 0; i < n; i++) {
        let bd = Infinity; for (let q = 0; q < k; q++) { const dd = (samp[i * 3] - C[q * 3]) ** 2 + (samp[i * 3 + 1] - C[q * 3 + 1]) ** 2 + (samp[i * 3 + 2] - C[q * 3 + 2]) ** 2; if (dd < bd) bd = dd; }
        if (bd > 0.085 * 0.085) far.push(i);
      }
      const minFar = Math.max(12, n * 0.0006);
      if (far.length >= minFar) {
        const fs = new Float32Array(far.length * 3); far.forEach((i, j) => fs.set(samp.subarray(i * 3, i * 3 + 3), j * 3));
        const r = kmeans(fs, far.length, Math.min(6, Math.floor(far.length / minFar)), 16, false);
        const cntF = new Float64Array(r.k);
        for (let j = 0; j < far.length; j++) { let b = 0, bd = Infinity; for (let q = 0; q < r.k; q++) { const dd = (fs[j * 3] - r.C[q * 3]) ** 2 + (fs[j * 3 + 1] - r.C[q * 3 + 1]) ** 2 + (fs[j * 3 + 2] - r.C[q * 3 + 2]) ** 2; if (dd < bd) { bd = dd; b = q; } } cntF[b]++; }
        const add = []; for (let q = 0; q < r.k; q++) if (cntF[q] >= minFar) add.push(q);
        if (add.length) {
          const C2 = new Float32Array((k + add.length) * 3); C2.set(C.subarray(0, k * 3));
          add.forEach((q, j) => { C2.set(r.C.subarray(q * 3, q * 3 + 3), (k + j) * 3); distinct.add(k + j); });
          C = C2; k += add.length;
        }
      }
    }

    // Zuordnung über Farbtabelle (6 Bit je Kanal)
    const assignAll = () => {
      const lut = new Int16Array(262144).fill(-1);
      const cnts = new Float64Array(k);
      for (let i = 0; i < N; i++) {
        if (!opaque[i]) { labels[i] = 255; continue; }
        const key = ((R[i] >> 2) << 12) | ((G[i] >> 2) << 6) | (B[i] >> 2);
        let c = lut[key];
        if (c < 0) {
          oklab(((R[i] >> 2) << 2) + 2, ((G[i] >> 2) << 2) + 2, ((B[i] >> 2) << 2) + 2, lab, 0);
          if (gray) { lab[1] = 0; lab[2] = 0; }
          let bd = Infinity; c = 0;
          for (let q = 0; q < k; q++) { const dd = (lab[0] - C[q * 3]) ** 2 + (lab[1] - C[q * 3 + 1]) ** 2 + (lab[2] - C[q * 3 + 2]) ** 2; if (dd < bd) { bd = dd; c = q; } }
          lut[key] = c;
        }
        labels[i] = c; cnts[c]++;
      }
      return cnts;
    };
    let cnts = assignAll();

    // Kleine Zwischenfarben (Kantenglättung des Originals) auflösen, sehr ähnliche Farben zusammenlegen
    const pruneP = typeof P.prune === "number" ? P.prune : (P.prune ? P.prune[motiv] : 0.0005);
    const minPix = Math.max(speck, nOpaque * pruneP * (1.25 - 0.5 * detail));
    const mergeD = gray ? 0.025 : 0.028 * (1.2 - 0.6 * detail);
    let keep = [];
    const big = []; for (let c = 0; c < k; c++) if (cnts[c] >= minPix) big.push(c);
    const farFromBig = c => { let m = Infinity; for (const q of big) m = Math.min(m, Math.hypot(C[c * 3] - C[q * 3], C[c * 3 + 1] - C[q * 3 + 1], C[c * 3 + 2] - C[q * 3 + 2])); return m; };
    const W3 = [1, 0, 0]; // Oklab Weiß (Saum zu weißem/transparentem Grund)
    const blendOfBig = c => { const p = C.subarray(c * 3, c * 3 + 3), ends = big.map(q => C.subarray(q * 3, q * 3 + 3)).concat([W3]);
      for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) if (isBlend(p, ends[a], ends[b], 0.03)) return true; return false; };
    // Mittlere Dicke je Farbe (Fläche/Rand): Kantensäume sind 1–2 Pixel dünn, echte Flächen dicker
    const perim = new Float64Array(k);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x, c = labels[i]; if (c === 255) continue; if (labels[i - 1] !== c || labels[i + 1] !== c || labels[i - W] !== c || labels[i + W] !== c) perim[c]++; }
    const thick = c => perim[c] ? 2 * cnts[c] / perim[c] : 99;
    // Kleine Farben behalten, wenn sie sich deutlich von allen großen Flächenfarben unterscheiden (kleines farbiges Logo, Schrift)
    const minSmall = Math.max(speck * 6, nOpaque * 0.00015);
    for (let c = 0; c < k; c++) if (cnts[c] >= minPix || (cnts[c] >= minSmall && (distinct.has(c) || (farFromBig(c) >= 0.06 && (!blendOfBig(c) || thick(c) >= 2.2 * f + 1))))) keep.push(c);
    if (!keep.length) { let b = 0; for (let c = 1; c < k; c++) if (cnts[c] > cnts[b]) b = c; keep = [b]; }
    keep.sort((a, b) => cnts[b] - cnts[a]);
    const final = [];
    for (const c of keep) {
      let dup = false;
      for (const q of final) { const dd = Math.sqrt((C[c * 3] - C[q * 3]) ** 2 + (C[c * 3 + 1] - C[q * 3 + 1]) ** 2 + (C[c * 3 + 2] - C[q * 3 + 2]) ** 2); if (dd < mergeD) { dup = true; break; } }
      if (!dup) final.push(c);
    }
    if (final.length < k) {
      const C2 = new Float32Array(final.length * 3);
      final.forEach((c, j) => { C2[j * 3] = C[c * 3]; C2[j * 3 + 1] = C[c * 3 + 1]; C2[j * 3 + 2] = C[c * 3 + 2]; });
      C = C2; k = final.length;
      // Zentren mit den verbleibenden Farben noch einmal nachziehen
      const r2 = kmeansRefine(samp, n, C, k, gray, 8); C = r2;
      cnts = assignAll();
    }
    for (let c = 0; c < k; c++) {
      const rgb = oklab2rgb(C[c * 3], C[c * 3 + 1], C[c * 3 + 2]);
      if (gray) { const v = Math.round((rgb[0] + rgb[1] + rgb[2]) / 3); palette.push([v, v, v]); } else palette.push(rgb);
    }
    if (job !== JOB) throw new Error("abgebrochen");

    // Kantensäume (Zwischenfarben aus der Kantenglättung bzw. JPEG-Artefakte) auflösen
    if (motiv !== "foto" && k > 1) {
      prog("Kantensäume werden aufgelöst", 0.24);
      const maxWidth = f * (1.2 + 1.2 * (1 - detail));
      const lab0 = rgb => { const t = new Float32Array(3); oklab(rgb[0], rgb[1], rgb[2], t, 0); if (gray) { t[1] = 0; t[2] = 0; } return t; };
      // Mögliche Farbe hinter transparenten Stellen: entfernter Hintergrund, sonst Weiß/Schwarz (Freistell-Saum)
      const transLab = bgInfo ? [lab0(bgInfo)] : (hasAlpha ? [lab0([255, 255, 255]), lab0([0, 0, 0])] : null);
      let all = [...Array(k).keys()];
      const kept = sliverColors(labels, W, H, k, maxWidth, C, transLab);
      if (kept) {
        inkParts(labels, W, H);
        regrow(labels, W, H, R, G, B, C, gray, transLab, kept);
        const C2 = new Float32Array(kept.length * 3), pal2 = [], remap = new Uint8Array(256).fill(255);
        kept.forEach((c, j) => { remap[c] = j; C2.set(C.subarray(c * 3, c * 3 + 3), j * 3); pal2.push(palette[c]); });
        for (let i = 0; i < N; i++) if (labels[i] !== 255) labels[i] = remap[labels[i]];
        C = C2; k = kept.length; palette = pal2; all = [...Array(k).keys()];
      }
      for (let pass = 0; pass < 3; pass++) { if (!sliverParts(labels, W, H, maxWidth, nOpaque * 0.01, C, transLab, R, G, B)) break; regrow(labels, W, H, R, G, B, C, gray, transLab, all); }
    }

    // Störpixel: Mehrheitsfilter auf der Farbkarte
    prog("Störpixel werden entfernt", 0.26);
    modeFilter(labels, W, H, k, motiv === "foto" ? 1 : 2);
    // Flächenfarbe aus der ruhigen Flächenmitte (Median der Originalpixel), nahe Weiß/Schwarz/Grau einrasten
    prog("Farben werden genau bestimmt", 0.28);
    palette = refinePalette(labels, W, H, palette, R0, G0, B0, gray, motiv !== "foto");
    // Fast gleiche Farben (JPEG-Rauschen, z. B. #000000 und #0A0A0A) zu einer zusammenführen
    if (motiv !== "foto") {
      const cnt = new Float64Array(palette.length); for (let i = 0; i < N; i++) if (labels[i] < palette.length) cnt[labels[i]]++;
      const ok = palette.map(p => cielab(p[0], p[1], p[2]));
      // Bei verrauschten Vorlagen (starkes JPEG) liegen Töne einer Fläche weiter auseinander
      const nz = refinePalette.noise || 0, mergeDE = 5 + Math.min(12, Math.max(0, nz - 2) * 2);
      const to = palette.map((_, c) => c);
      const idx = palette.map((_, c) => c).sort((a, b) => cnt[b] - cnt[a]);
      for (let a = 0; a < idx.length; a++) for (let b = a + 1; b < idx.length; b++) {
        const A = idx[a], B = idx[b]; if (to[A] !== A || to[B] !== B || !cnt[B]) continue;
        if (Math.hypot(ok[A][0] - ok[B][0], ok[A][1] - ok[B][1], ok[A][2] - ok[B][2]) < mergeDE) to[B] = A;
      }
      for (let i = 0; i < N; i++) if (labels[i] < palette.length) labels[i] = to[labels[i]];
      if (to.some((t, c) => t !== c)) palette = refinePalette(labels, W, H, palette, R0, G0, B0, gray, true);
    }
  } else {
    // Schwarz-Weiß-Vorgaben
    prog("Schwelle wird berechnet", 0.2);
    const lum = new Uint8Array(N), hist = new Float64Array(256); let tot = 0;
    for (let i = 0; i < N; i++) {
      if (!opaque[i]) { lum[i] = 255; continue; }
      const v = Math.round(0.2126 * R[i] + 0.7152 * G[i] + 0.0722 * B[i]); lum[i] = v; hist[v]++; tot++;
    }
    let t = otsu(hist, tot) + Math.round((S.threshold || 0) * 1.6);
    const ink = new Uint8Array(N);
    if (P.kind === "silhouette") {
      // Mit transparentem Hintergrund: alles Sichtbare ist Silhouette
      const transparentShare = 1 - nOpaque / N;
      if (transparentShare > 0.03 || hasAlpha) { for (let i = 0; i < N; i++) ink[i] = opaque[i]; }
      else for (let i = 0; i < N; i++) ink[i] = opaque[i] && lum[i] < t ? 1 : 0;
    } else if (P.thr === "adaptive") {
      // Skizze: lokale Schwelle (Bleistift, Papierstruktur)
      const mean = new Uint8Array(lum); blurPlane(mean, W, H, 12 * f, tmp);
      const off = 10 - (S.threshold || 0) * 0.3;
      for (let i = 0; i < N; i++) ink[i] = opaque[i] && (lum[i] < mean[i] - off || lum[i] < Math.min(t, 90)) ? 1 : 0;
    } else if (P.thr === "lines") {
      t = Math.round(t * 0.82 + (S.threshold || 0) * 0.6);
      for (let i = 0; i < N; i++) ink[i] = opaque[i] && lum[i] < t ? 1 : 0;
    } else {
      for (let i = 0; i < N; i++) ink[i] = opaque[i] && lum[i] < t ? 1 : 0;
    }
    for (let i = 0; i < N; i++) labels[i] = ink[i] ? 0 : 255;
    palette = [[0, 0, 0]];
    modeFilter(labels, W, H, 1, 1);
    // Kantenlage aus der Helligkeit (Schwelle = 50 %), nicht bei lokaler Schwelle
    if (P.thr !== "adaptive" && !(P.kind === "silhouette" && (hasAlpha || 1 - nOpaque / N > 0.03))) {
      const hi = new Float64Array(256), hp = new Float64Array(256); let ni = 0, np = 0;
      for (let i = 0; i < N; i++) { if (!opaque[i]) continue; if (ink[i]) { hi[lum[i]]++; ni++; } else { hp[lum[i]]++; np++; } }
      const med = (h, n) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]; if (s * 2 >= n) return v; } return 255; };
      if (ni && np) bwThr = { t, ink: Math.min(t - 8, med(hi, ni)), paper: Math.max(t + 8, med(hp, np)) };
    }
  }

  // Feine Striche zurückholen, die das Glätten aufgehellt hat (z. B. 1-Pixel-Querbalken): von jeder Fläche aus
  // in Nachbarpixel weiterfüllen, deren Originalfarbe deutlich näher an dieser Fläche liegt. Isoliertes Rauschen bleibt außen vor.
  if (precise && palette.length > 1) reclaimThin(labels, W, H, R0, G0, B0, A0, palette);

  // Ebenen: größte Fläche unten. Jede Ebene enthält alle darüberliegenden Farben
  // → keine Blitzer zwischen Flächen, Löcher bleiben echte Aussparungen.
  const k = palette.length, area = new Float64Array(k);
  for (let i = 0; i < N; i++) if (labels[i] !== 255) area[labels[i]]++;
  const order = [...Array(k).keys()].filter(c => area[c] > 0).sort((a, b) => area[b] - area[a]);
  const rank = new Uint8Array(256).fill(255); order.forEach((c, r) => rank[c] = r);
  const rankMap = new Uint8Array(N);
  for (let i = 0; i < N; i++) rankMap[i] = labels[i] === 255 ? 255 : rank[labels[i]];

  const sm01 = (S.smooth ?? 50) / 100;
  // Verrauschte Vorlagen (JPEG) stärker glätten, saubere (PNG) fast gar nicht
  const noisy = Math.max(0, Math.min(1, ((refinePalette.noise || 0) - 0.4) / 1.2)) * Math.min(1, L0 / 600);
  const topts = precise ? {
    speck, precise: true,
    sigma: (S.fsig ?? (0.3 + 0.25 * noisy)) * f,
    corner: 30 + 25 * (P.alphamax - 0.45) + 20 * sm01 + 5 * noisy,
    tol: Math.max(0.35, f * (S.ftol ?? (0.12 + P.opttol * 0.8 + 0.12 * noisy))) * (0.7 + 0.6 * sm01),
    lineTol: Math.max(0.5, f * 0.3),
    snapTan: 0.026, snapMin: 6 * f,
    smoothPts: (S.fsm ?? (0.5 + 3 * noisy)) * (0.4 + 1.2 * sm01) * f + 0.6,
    k: Math.max(3, Math.round(1.6 * Math.sqrt(f)), Math.ceil(1.8 * f)),
    cornerSmooth: 0.3 * f, mergeLen: f >= 1.8 ? Math.round(7 * f) : 0, thinR: S.fine === "off" ? 0 : Math.ceil(5 * f) + 2, f,
    arcTol: Math.max(0.8, f * (0.35 + 0.35 * noisy)), ellFrac: 0.035 + 0.025 * noisy
  } : {
    speck,
    sigma: (0.75 + 0.6 * sm01) * (P.alphamax < 0.6 ? 0.8 : 1) * (P.kind === "bw" ? 0.6 + 0.4 * (1 - detail) : 1),
    corner: 25 + 40 * P.alphamax,
    tol: Math.max(0.55, f * (0.22 + P.opttol * 1.5)) * (0.6 + 0.8 * sm01),
    smoothPts: (P.alphamax < 0.6 ? 1.2 : 2.2) * (0.5 + sm01) * Math.max(1, Math.sqrt(f)),
    k: Math.max(3, Math.round(2 * Math.sqrt(f)))
  };
  const layers = [];
  let subpaths = 0, nodes = 0, fontInfo = null;
  const fx = blk ? f / blk.b : f, ox = blk ? blk.px : 0, oy = blk ? blk.py : 0;
  // Methode „Angrenzend“: jede Farbe bekommt alle darüberliegenden Farben ausgestanzt (keine Farbe darunter).
  // Vorher dünne Mischsäume der Kantenglättung auflösen – gestapelt lagen sie unsichtbar unter der oberen Farbe.
  const abut = (S.method || "abut") === "abut" && (P.kind === "color" || P.kind === "gray" || P.kind === "bw") && order.length >= 1;
  if (abut && motiv !== "foto") {
    const palR = order.map(c => palette[c]);
    for (let p = 0; p < 2; p++) if (!dissolveSlivers(rankMap, W, H, 0.6 * f + 1.2, palR, j => [R0[j], G0[j], B0[j]], bgInfo || null)) break;
  }
  if (abut) {
    prog("Flächen werden nachgezeichnet", 0.35);
    const palR = order.map(c => palette[c]), BG = bgInfo && { rgb: bgInfo, R: Rp, G: Gp, B: Bp, A: Ap };
    const rm = rankMap, rad = Math.ceil(1.3 * f) + 1;
    // Feld je Farbe wie beim Einzelnachzeichnen: Kantenfeld der Maske „≥ h“, gaußgeglättet.
    // Daraus entsteht auch die Zuordnung: Pixel gehört zur höchsten Farbe, deren Feld ≥ 0,5 ist –
    // so folgen die gemeinsamen Kanten den geglätteten Konturen statt den verrauschten Pixelgrenzen.
    const NL = new Uint8Array(W * H).fill(255), FS = [];
    const sg = topts.sigma || 0, pad = Math.ceil(sg * 3) + 2;
    for (let h = 0; h < order.length; h++) {
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) { const row = y * W; for (let x = 0; x < W; x++) { const v = rm[row + x]; if (v !== 255 && v >= h) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } } }
      if (x1 < 0) { FS.push(null); continue; }
      x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(W - 1, x1 + 3); y1 = Math.min(H - 1, y1 + 3);
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      const fld = !precise ? null : bwThr ? bwField(rm, x0, y0, cw, ch, W, R0, G0, B0, A0, bwThr) : edgeField(rm, h, x0, y0, cw, ch, W, H, R0, G0, B0, A0, palR, BG, rad);
      const PW = cw + 2 * pad, PH = ch + 2 * pad, src = new Float32Array(PW * PH);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const j = (y + y0) * W + x + x0; src[(y + pad) * PW + x + pad] = fld ? fld[y * cw + x] : (rm[j] !== 255 && rm[j] >= h ? 1 : 0); }
      const F = sg > 0.05 ? gaussField(src, PW, PH, sg) : src;
      const Q = new Uint8Array(PW * PH);
      for (let i = 0; i < Q.length; i++) { const v = F[i]; Q[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255); }
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (F[(y + pad) * PW + x + pad] >= 0.5) NL[(y + y0) * W + x + x0] = h;
      FS.push({ Q, x0, y0, PW, PH });
    }
    const fieldFor = h => {
      const g = FS[h]; if (!g) return () => 0;
      return (x, y) => { const xx = x - g.x0 + pad, yy = y - g.y0 + pad; return xx < 0 || yy < 0 || xx >= g.PW || yy >= g.PH ? 0 : g.Q[yy * g.PW + xx] / 255; };
    };
    // Nach der Zuordnung aus den Feldern noch einmal Säume und Krümel auflösen
    if (motiv !== "foto") for (let p = 0; p < 2; p++) if (!dissolveSlivers(NL, W, H, 0.6 * f + 1.2, palR, j => [R0[j], G0[j], B0[j]], bgInfo || null)) break;
    // Schrift erkennen: erkannte Zeichen aus der Fläche nehmen und später als echte Schriftumrisse einsetzen
    const glyphLayers = new Map(), holes = new Map();
    if (S.fontReplace !== false && motiv !== "foto") {
      prog("Schrift wird erkannt", 0.4);
      try { fontInfo = await replaceText(NL, W, H, FS, pad, palR, S, glyphLayers, holes, f); } catch (e) { fontInfo = { error: String(e && e.message || e) }; }
    }
    prog("Flächen werden nachgezeichnet", 0.55);
    const res = planarTrace(NL, W, H, order.length, topts, null, rad, null, fieldFor);
    for (const [r, h] of holes) if (res[r]) { for (const o of h.ops) res[r].ops.push(o); for (const p of h.pts) res[r].pts.push(p); }
    const toLayer = (t, rgb, extra) => {
      if (!t.ops.length) return;
      const pts = new Float32Array(t.pts.length);
      for (let i = 0; i < t.pts.length; i += 2) { pts[i] = t.pts[i] / fx + ox; pts[i + 1] = t.pts[i + 1] / fx + oy; }
      for (const o of t.ops) { if (o === 0) subpaths++; else if (o !== 3) nodes++; }
      layers.push(Object.assign({ rgb, ops: Uint8Array.from(t.ops), pts }, extra || {}));
    };
    res.forEach((t, r) => toLayer(t, palR[r]));
    for (const [r, g] of glyphLayers) toLayer(g, palR[r], { rule: "nonzero", font: g.font });
    order.length = 0;   // gestapelte Schleife überspringen
  }
  for (let r = 0; r < order.length; r++) {
    prog("Nachzeichnen: Farbe " + (r + 1) + " von " + order.length, 0.3 + 0.68 * (r / order.length));
    // Begrenzungsrahmen der Maske
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) { const row = y * W; for (let x = 0; x < W; x++) { const v = rankMap[row + x]; if (v !== 255 && v >= r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } } }
    if (x1 < 0) continue;
    x0 = Math.max(0, x0 - 3); y0 = Math.max(0, y0 - 3); x1 = Math.min(W - 1, x1 + 3); y1 = Math.min(H - 1, y1 + 3);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const mk = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const row = (y + y0) * W + x0, orow = y * cw;
      for (let x = 0; x < cw; x++) { const v = rankMap[row + x]; mk[orow + x] = v !== 255 && v >= r ? 1 : 0; }
    }
    const field = !precise ? null : bwThr ? bwField(rankMap, x0, y0, cw, ch, W, R0, G0, B0, A0, bwThr) : P.kind === "bw" || P.kind === "silhouette" ? null : edgeField(rankMap, r, x0, y0, cw, ch, W, H, R0, G0, B0, A0, order.map(c => palette[c]), bgInfo && { rgb: bgInfo, R: Rp, G: Gp, B: Bp, A: Ap }, Math.ceil(1.3 * f) + 1);
    const t = traceMask(mk, cw, ch, topts, field);
    if (!t.ops.length) continue;
    const pts = new Float32Array(t.pts.length);
    for (let i = 0; i < t.pts.length; i += 2) { pts[i] = (t.pts[i] + x0) / fx + ox; pts[i + 1] = (t.pts[i + 1] + y0) / fx + oy; }
    for (const o of t.ops) { if (o === 0) subpaths++; else if (o !== 3) nodes++; }
    layers.push({ rgb: palette[order[r]], ops: Uint8Array.from(t.ops), pts });
  }
  prog("Fertig", 1);
  return { w: src0.w, h: src0.h, work: [W, H], layers, stats: { pixelBlock: blk ? blk.b : 0, photoLike: (refinePalette.noise || 0) > 2 && layers.length >= 10, noise: +(refinePalette.noise || 0).toFixed(2), colors: layers.filter(L => !L.font).length, subpaths, nodes, bg: bgInfo, fonts: fontInfo } };
}

// Flächenfarbe je Farbe: Median der Originalpixel, deren 5×5-Umgebung dieselbe Farbe hat
function refinePalette(lab, W, H, pal, R0, G0, B0, gray, snap) {
  const k = pal.length, hr = [], hg = [], hb = [], inner = new Uint32Array(k);
  for (let c = 0; c < k; c++) { hr.push(new Uint32Array(256)); hg.push(new Uint32Array(256)); hb.push(new Uint32Array(256)); }
  const all = hr.map(() => [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]), cntAll = new Uint32Array(k);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, c = lab[i]; if (c === 255) continue;
    all[c][0][R0[i]]++; all[c][1][G0[i]]++; all[c][2][B0[i]]++; cntAll[c]++;
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
    let ok = true;
    for (let dy = -2; dy <= 2 && ok; dy++) { const row = i + dy * W; for (let dx = -2; dx <= 2; dx++) if (lab[row + dx] !== c) { ok = false; break; } }
    if (!ok) continue;
    hr[c][R0[i]]++; hg[c][G0[i]]++; hb[c][B0[i]]++; inner[c]++;
  }
  const med = (h, n) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]; if (s * 2 >= n) return v; } return 255; };
  // Rauschen: mittlere Abweichung der Flächenpixel vom Median (JPEG-Artefakte, Körnung)
  let nsum = 0, ncnt = 0;
  for (let c = 0; c < k; c++) {
    if (inner[c] < 30) continue;
    const m = [med(hr[c], inner[c]), med(hg[c], inner[c]), med(hb[c], inner[c])];
    for (const [h, mm] of [[hr[c], m[0]], [hg[c], m[1]], [hb[c], m[2]]]) for (let v = 0; v < 256; v++) if (h[v]) { nsum += h[v] * Math.abs(v - mm); ncnt += h[v]; }
  }
  refinePalette.noise = ncnt ? nsum / ncnt : 0;
  return pal.map((p, c) => {
    let rgb;
    if (inner[c] >= 30) rgb = [med(hr[c], inner[c]), med(hg[c], inner[c]), med(hb[c], inner[c])];
    else if (cntAll[c] >= 30) rgb = [med(all[c][0], cntAll[c]), med(all[c][1], cntAll[c]), med(all[c][2], cntAll[c])];
    else return p;
    if (gray) { const v = Math.round((rgb[0] + rgb[1] + rgb[2]) / 3); rgb = [v, v, v]; }
    if (snap) {
      const mx = Math.max(...rgb), mn = Math.min(...rgb);
      if (mn >= 247) rgb = [255, 255, 255];
      else if (mx <= 8) rgb = [0, 0, 0];
      else if (mx - mn <= 4) { const v = Math.round((rgb[0] + rgb[1] + rgb[2]) / 3); rgb = [v, v, v]; }
    }
    return rgb;
  });
}

// Schwarz-Weiß: Feld aus der Helligkeit, Schwelle liegt bei 0,5
function bwField(rankMap, x0, y0, cw, ch, W, R0, G0, B0, A0, T) {
  const F = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const j = (y + y0) * W + x + x0, l = 0.2126 * R0[j] + 0.7152 * G0[j] + 0.0722 * B0[j];
    let v = l < T.t ? 0.5 + 0.5 * Math.min(1, (T.t - l) / (T.t - T.ink)) : 0.5 - 0.5 * Math.min(1, (l - T.t) / (T.paper - T.t));
    if (A0[j] < 250) v *= A0[j] / 255;
    // Topologie bleibt bei der bereinigten Maske (Störpixel sind schon entfernt)
    const m = rankMap[j] !== 255;
    if (m !== v > 0.5) v = m ? 0.55 : 0.45;
    F[y * cw + x] = v;
  }
  return F;
}

// Kantenfeld für eine Ebene: 1 innen, 0 außen; an Kanten der Mischanteil zwischen Innen- und Außenfarbe
// (aus den Originalpixeln) → Kontur liegt genau dort, wo das Original die Kante hat.
function edgeField(rankMap, r, x0, y0, cw, ch, W, H, R0, G0, B0, A0, palR, BG, rad) {
  const F = new Float32Array(cw * ch);
  const isIn = j => { const v = rankMap[j]; return v !== 255 && v >= r; };
  // Suchradius wächst mit der Hochrechnung: der Farbübergang ist dann mehrere Arbeitspixel breit
  const R2 = Math.max(2, rad | 0);
  const offs = []; for (let dy = -R2; dy <= R2; dy++) for (let dx = -R2; dx <= R2; dx++) if ((dx || dy) && dx * dx + dy * dy <= R2 * R2 + 1) offs.push([dx, dy, dx * dx + dy * dy]);
  offs.sort((p, q) => p[2] - q[2]);
  // Nur Pixel nahe einer Ebenengrenze untersuchen (Integralbild der Grenzpixel)
  const IW = cw + 1, I = new Uint32Array(IW * (ch + 1));
  for (let y = 0; y < ch; y++) {
    let row = 0; const gy = y + y0;
    for (let x = 0; x < cw; x++) {
      const gx = x + x0, j = gy * W + gx, o = isIn(j);
      const bnd = (gx > 0 && isIn(j - 1) !== o) || (gx < W - 1 && isIn(j + 1) !== o) || (gy > 0 && isIn(j - W) !== o) || (gy < H - 1 && isIn(j + W) !== o);
      row += bnd ? 1 : 0; I[(y + 1) * IW + x + 1] = I[y * IW + x + 1] + row;
    }
  }
  const near = (x, y) => { const xa = Math.max(0, x - R2), xb = Math.min(cw, x + R2 + 1), ya = Math.max(0, y - R2), yb = Math.min(ch, y + R2 + 1); return I[yb * IW + xb] - I[ya * IW + xb] - I[yb * IW + xa] + I[ya * IW + xa] > 0; };
  for (let y = 0; y < ch; y++) {
    const gy = y + y0;
    for (let x = 0; x < cw; x++) {
      const gx = x + x0, j = gy * W + gx, own = isIn(j);
      if (!near(x, y)) { F[y * cw + x] = own ? 1 : 0; continue; }
      let best = -1, bestRes = Infinity, found = 0;
      const cr = R0[j], cg = G0[j], cb = B0[j], a = A0[j] / 255;
      for (const [dx, dy] of offs) {
        const xx = gx + dx, yy = gy + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        {
          const q = yy * W + xx; if (isIn(q) === own) continue;
          if (++found > 8) break;
          // Gegenseite gefunden: Mischanteil bestimmen
          const inL = own ? rankMap[j] : rankMap[q], outL = own ? rankMap[q] : rankMap[j];
          let t, res;
          if (outL === 255) {
            // Entfernter Hintergrund: Lage aus der Mischung zwischen Motivfarbe und ursprünglicher Hintergrundfarbe
            if (BG && BG.A[j] > 250) {
              const ci = palR[inL], co = BG.rgb, d0 = ci[0] - co[0], d1 = ci[1] - co[1], d2 = ci[2] - co[2], dd = d0 * d0 + d1 * d1 + d2 * d2;
              if (dd >= 400) { const e0 = BG.R[j] - co[0], e1 = BG.G[j] - co[1], e2 = BG.B[j] - co[2]; t = (e0 * d0 + e1 * d1 + e2 * d2) / dd; const f0 = e0 - t * d0, f1 = e1 - t * d1, f2 = e2 - t * d2; res = f0 * f0 + f1 * f1 + f2 * f2; }
              else { t = a; res = 0; }
            } else { t = a; res = 0; }
          } else {
            const ci = palR[inL], co = palR[outL];
            const d0 = ci[0] - co[0], d1 = ci[1] - co[1], d2 = ci[2] - co[2], dd = d0 * d0 + d1 * d1 + d2 * d2;
            if (dd < 400) { t = own ? 0.75 : 0.25; res = 1e6; }
            else {
              const e0 = cr - co[0], e1 = cg - co[1], e2 = cb - co[2];
              t = (e0 * d0 + e1 * d1 + e2 * d2) / dd;
              const f0 = e0 - t * d0, f1 = e1 - t * d1, f2 = e2 - t * d2;
              res = f0 * f0 + f1 * f1 + f2 * f2;
              if (a < 0.98) t *= a;
            }
          }
          if (res < bestRes) { bestRes = res; best = t; }
        }
      }
      let v;
      if (best < 0 && bestRes === Infinity) v = own ? 1 : 0;
      else if (bestRes > 1600) v = own ? 0.75 : 0.25;   // passt nicht in die Mischung (Rauschen, dritte Farbe)
      else v = best < 0 ? 0 : best > 1 ? 1 : best;
      F[y * cw + x] = v;
    }
  }
  return F;
}

// Liegt Farbe p (Oklab) auf der Verbindung zwischen zwei anderen Farben? → Mischfarbe aus der Kantenglättung
function isBlend(p, a, b, tol = 0.035) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L2 = dx * dx + dy * dy + dz * dz;
  if (L2 < 1e-6) return Math.hypot(p[0] - a[0], p[1] - a[1], p[2] - a[2]) < tol + 0.005;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / L2;
  if (t < 0.06 || t > 0.94) return false;
  const d = Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1], a[2] + t * dz - p[2]);
  return d < tol + 0.02 * Math.sqrt(L2);
}

// Schmale Farbbänder (Breite unter maxWidth Arbeitspixeln) als Kantensaum erkennen.
// Stufe 1: ganze Farben, die nur als Saum vorkommen. Stufe 2: einzelne schmale Flächen,
// die zwischen zwei verschiedenen Nachbarn liegen (Saum zwischen Fläche A und B bzw. Hintergrund).
function sliverColors(lab, W, H, k, maxWidth, C, transLab) {
  const N = W * H, area = new Float64Array(k), edge = new Float64Array(k);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = lab[i]; if (v >= 254) continue; area[v]++;
    if ((x > 0 && lab[i - 1] !== v) || (x < W - 1 && lab[i + 1] !== v) || (y > 0 && lab[i - W] !== v) || (y < H - 1 && lab[i + W] !== v)) edge[v]++;
  }
  let total = 0; for (let c = 0; c < k; c++) total += area[c];
  const kill = new Uint8Array(k); let nk = 0;
  for (let c = 0; c < k; c++) {
    const width = area[c] / Math.max(1, edge[c] / 2);
    if (!(area[c] > 0 && width < maxWidth && area[c] < total * 0.6)) continue;
    // Nur echte Mischfarben auflösen – dünne Linien in eigener Farbe bleiben erhalten
    const p = C.subarray(c * 3, c * 3 + 3), ends = [];
    for (let q = 0; q < k; q++) if (q !== c && area[q] > area[c]) ends.push(C.subarray(q * 3, q * 3 + 3));
    if (transLab) for (const t of transLab) ends.push(t);
    let blend = false;
    for (let i = 0; i < ends.length && !blend; i++) for (let j = i; j < ends.length && !blend; j++) if (isBlend(p, ends[i], ends[j])) blend = true;
    if (blend) { kill[c] = 1; nk++; }
  }
  if (!nk || nk >= k) return null;
  for (let i = 0; i < N; i++) if (lab[i] < 254 && kill[lab[i]]) lab[i] = 254;
  const kept = []; for (let c = 0; c < k; c++) if (!kill[c]) kept.push(c);
  return kept;
}

function sliverParts(lab, W, H, maxWidth, maxArea, C, transLab, R, G, B) {
  const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N), part = [];
  let any = 0;
  for (let s0 = 0; s0 < N; s0++) {
    const v = lab[s0]; if (v >= 254 || seen[s0]) continue;
    let sp = 0, n = 0, area = 0, edge = 0, nb1 = -1, nb2 = -1, c1 = 0, c2 = 0;
    st[sp++] = s0; seen[s0] = 1; part.length = 0;
    while (sp) {
      const i = st[--sp], x = i % W; part.push(i); area++;
      let isEdge = false;
      const look = (q) => {
        const u = lab[q];
        if (u === v) { if (!seen[q]) { seen[q] = 1; st[sp++] = q; } return; }
        isEdge = true;
        const w2 = u === 254 ? 255 : u;
        if (nb1 < 0) nb1 = w2; else if (w2 !== nb1 && nb2 < 0) nb2 = w2;
        if (w2 === nb1) c1++; else if (w2 === nb2) c2++;
      };
      if (x > 0) look(i - 1); else { isEdge = true; }
      if (x < W - 1) look(i + 1); else { isEdge = true; }
      if (i >= W) look(i - W); else { isEdge = true; }
      if (i < N - W) look(i + W); else { isEdge = true; }
      if (isEdge) edge++;
      n++;
    }
    const width = area / Math.max(1, edge / 2);
    if (nb2 >= 0 && width < maxWidth && area < maxArea) {
      const col = c => c === 255 ? (transLab || []) : [C.subarray(c * 3, c * 3 + 3)];
      const A = col(nb1), B2 = col(nb2);
      // tatsächliche Durchschnittsfarbe der Fläche (nicht die zugeordnete Palettenfarbe)
      let sr = 0, sg = 0, sb = 0; for (const i of part) { sr += R[i]; sg += G[i]; sb += B[i]; }
      const p = new Float32Array(3); oklab(Math.round(sr / part.length), Math.round(sg / part.length), Math.round(sb / part.length), p, 0);
      // Saum zwischen zwei Flächen: nur wenn die eigene Farbe eine Mischung der beiden ist
      let blend = false; for (const a of A) for (const b of B2) if (!blend && isBlend(p, a, b, 0.07)) blend = true;
      // Saum liegt der Länge nach zwischen beiden Flächen. Berührt er eine Farbe nur an den Enden, ist es ein
      // feiner Strich mit Teildeckung (z. B. 1-Pixel-Linie in Grau): der gehört zur Strichfarbe, nicht zur Umgebung.
      const lo = Math.min(c1, c2), hi = Math.max(c1, c2);
      if (blend && lo < 0.2 * hi) { const ink = c1 < c2 ? nb1 : nb2; if (ink !== 255) { for (const i of part) lab[i] = ink; any++; } }
      else if (blend) { for (const i of part) lab[i] = 253; any++; }
    }
  }
  for (let i = 0; i < N; i++) if (lab[i] === 253) lab[i] = 254;
  return any;
}

// Markierte Pixel (254) wellenförmig der farblich nächsten Nachbarfläche zuschlagen
// → die Kante liegt genau zwischen den echten Farben. transLab: Farbe des entfernten Hintergrunds.
function regrow(lab, W, H, R, G, B, C, gray, transLab, kept) {
  const N = W * H, lab3 = new Float32Array(3);
  const pick = (i, cands) => {
    oklab(R[i], G[i], B[i], lab3, 0); if (gray) { lab3[1] = 0; lab3[2] = 0; }
    let best = cands[0], bd = Infinity;
    for (const c of cands) {
      const q = c === 255 ? transLab[0] : C.subarray(c * 3, c * 3 + 3);
      const d = (lab3[0] - q[0]) ** 2 + (lab3[1] - q[1]) ** 2 + (lab3[2] - q[2]) ** 2; if (d < bd) { bd = d; best = c; }
    }
    return best;
  };
  const ok = u => u < 254 || (u === 255 && transLab);
  let cur = [];
  for (let i = 0; i < N; i++) {
    if (lab[i] !== 254) continue; const x = i % W;
    if ((x > 0 && ok(lab[i - 1])) || (x < W - 1 && ok(lab[i + 1])) || (i >= W && ok(lab[i - W])) || (i < N - W && ok(lab[i + W]))) cur.push(i);
  }
  const mark = new Uint8Array(N);
  while (cur.length) {
    const assign = [];
    for (const i of cur) {
      const x = i % W, cands = [];
      const add = q => { const u = lab[q]; if (ok(u) && !cands.includes(u)) cands.push(u); };
      if (x > 0) add(i - 1); if (x < W - 1) add(i + 1); if (i >= W) add(i - W); if (i < N - W) add(i + W);
      if (cands.length) assign.push(i, pick(i, cands));
    }
    for (let j = 0; j < assign.length; j += 2) lab[assign[j]] = assign[j + 1];
    const next = [];
    for (let j = 0; j < assign.length; j += 2) {
      const i = assign[j], x = i % W;
      const nb = [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1];
      for (const q of nb) if (q >= 0 && lab[q] === 254 && !mark[q]) { mark[q] = 1; next.push(q); }
    }
    for (const q of next) mark[q] = 0;
    cur = next;
  }
  // Unerreichbare Reste: nächste Farbe global
  for (let i = 0; i < N; i++) if (lab[i] === 254) lab[i] = pick(i, kept);
}

function kmeansRefine(samples, n, C, k, gray, iters) {
  const acc = new Float64Array(k * 4);
  for (let it = 0; it < iters; it++) {
    acc.fill(0);
    for (let i = 0; i < n; i++) {
      const o = i * 3; let best = 0, bd = Infinity;
      for (let c = 0; c < k; c++) { const q = c * 3; const dd = (samples[o] - C[q]) ** 2 + (samples[o + 1] - C[q + 1]) ** 2 + (samples[o + 2] - C[q + 2]) ** 2; if (dd < bd) { bd = dd; best = c; } }
      const a = best * 4; acc[a] += samples[o]; acc[a + 1] += samples[o + 1]; acc[a + 2] += samples[o + 2]; acc[a + 3]++;
    }
    for (let c = 0; c < k; c++) { const a = c * 4; if (!acc[a + 3]) continue; C[c * 3] = acc[a] / acc[a + 3]; if (!gray) { C[c * 3 + 1] = acc[a + 1] / acc[a + 3]; C[c * 3 + 2] = acc[a + 2] / acc[a + 3]; } }
  }
  return C;
}

// Mehrheitsfilter 3×3: entfernt einzelne Ausreißerpixel und gezackte Säume
function modeFilter(lab, W, H, k, passes) {
  const cnt = new Uint16Array(257);
  let src = lab, dst = new Uint8Array(lab.length);
  for (let p = 0; p < passes; p++) {
    dst.set(src);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x, me = src[i];
        if (me === 255) continue;
        let n0 = 0;
        const nb = [src[i - W - 1], src[i - W], src[i - W + 1], src[i - 1], src[i + 1], src[i + W - 1], src[i + W], src[i + W + 1]];
        for (const v of nb) if (v === me) n0++;
        if (n0 >= 3) continue;
        let best = me, bc = n0;
        for (const v of nb) { if (v === 255) continue; const c = ++cnt[v]; if (c > bc) { bc = c; best = v; } }
        for (const v of nb) cnt[v] = 0;
        if (best !== me && bc >= 5) dst[i] = best;
      }
    }
    const t = src; src = dst; dst = t;
  }
  if (src !== lab) lab.set(src);
}

/* Schrift erkennen und ersetzen (nur Modus „Angrenzend“). NL wird verändert: ersetzte Zeichen gehören danach zur Umgebungsfarbe. */
async function replaceText(NL, W, H, FS, pad, palR, S, glyphLayers, holes, f) {
  const t0 = performance.now();
  // Für die Suche auch schwache Kantenpixel (≥ 25 % Deckung) mitnehmen: feine Haarstriche halten Buchstaben zusammen
  const nLab = palR.length, NLd = NL.slice();
  if (nLab <= 12) {
    for (let h = 0; h < nLab; h++) {
      const g = FS[h]; if (!g) continue;
      for (let yy = 0; yy < g.PH; yy++) { const y = yy - pad + g.y0; if (y < 0 || y >= H) continue;
        for (let xx = 0; xx < g.PW; xx++) { const x = xx - pad + g.x0; if (x < 0 || x >= W) continue;
          const j = y * W + x; if (NL[j] === OUT_LAB && g.Q[yy * g.PW + xx] >= 64) NLd[j] = h; } }
    }
  }
  const found = findText(NLd, W, H, NL);
  const tFind = performance.now() - t0;
  if (!found.lines.length) return { lines: [], tFind };
  const lib = await getLib(S.fontsExtra || []);
  const tLib = performance.now() - t0 - tFind;
  if (!lib.styles.length) return { lines: [], error: "Schriftbibliothek nicht verfügbar" };
  const fieldF = lab => { const g = FS[lab]; if (!g) return null; return (x, y) => { const xx = x - g.x0 + pad, yy = y - g.y0 + pad; return xx < 0 || yy < 0 || xx >= g.PW || yy >= g.PH ? 0 : g.Q[yy * g.PW + xx] / 255; }; };
  const results = await matchText(found, W, H, fieldF, lib, getFont, { force: S.fontForce || null, dbg: S.fontDbg || null, NL });
  const info = { lines: [], T: Object.assign(results.T, { find: tFind, lib: tLib }) };
  const N = W * H;
  for (const { line, best, alts } of results) {
    // sicher: hohe Übereinstimmung, oder deutlich besser als jede andere Schriftfamilie (kleine, dünne Schrift)
    // Randabweichung in Original-Pixeln: echte Schrift ≤ 0,3 px, ähnliche Schrift oder gezeichnetes Lettering deutlich mehr
    const devs = best.det.filter(d => d.dev > 0).map(d => d.dev / f).sort((a, b) => a - b), devMed = devs.length ? devs[devs.length >> 1] : 9;
    const ok = S.fontMin != null ? best.score >= S.fontMin : S.fontForce ? best.score >= 0.7 : (devMed <= 0.6 && (best.score >= 0.86 || (best.score >= 0.78 && best.margin >= 0.08)));
    const gThr = Math.max(0.65, Math.min(0.8, best.score - 0.15));
    const nChars = best.det.reduce((a, d) => a + (d.merged ? 0 : d.parts ? d.parts.length : 1), 0);
    const entry = { name: best.style.name, key: best.style.key, src: best.style.src, score: Math.round(best.score * 100), margin: Math.round(best.margin * 100), alts, v: best.det.map(d => Math.round(d.v * 100)), dev: +devMed.toFixed(3), lettering: devMed > 1.2, sc: +best.s.toFixed(4), text: "", replaced: 0, total: nChars };
    info.lines.push(entry);
    if (!ok) { entry.text = best.det.map((d, gi) => d.merged ? "" : (gi > 0 && isSpace(line, gi) ? " " : "") + (d.ci >= 0 ? String.fromCodePoint(CHARS[d.ci]) : "?")).join(""); continue; }
    const spaces = fontSpaces(best, line);
    const lab = line.lab;
    if (!glyphLayers.has(lab)) glyphLayers.set(lab, { ops: [], pts: [], font: best.style.name });
    const GL = glyphLayers.get(lab);
    best.det.forEach((d, gi) => {
      if (d.merged) return;
      const g = line.groups[gi];
      // Wortabstand: deutliche Lücke zum vorigen Zeichen
      if (gi > 0 && entry.text && spaces[gi]) entry.text += " ";
      if (!(d.v >= (d.wasMerged ? Math.min(gThr, 0.72) : gThr)) || (!S.fontForce && d.dev / f > 1.2)) { (entry.skip ||= []).push([gi, 'wert', d.v]); entry.text += d.ci >= 0 ? String.fromCodePoint(CHARS[d.ci]) : "?"; return; }
      // Pixel des Zeichens und Umgebungsfarbe
      const set = new Set(g.comps), px = [], cnt = new Map();
      for (let y = Math.max(0, g.y0 - 1); y < Math.min(H, g.y1 + 1); y++) for (let x = Math.max(0, g.x0 - 1); x < Math.min(W, g.x1 + 1); x++) {
        const j = y * W + x; if (!set.has(found.cid[j])) continue; px.push(j);
        for (const k of [x > 0 ? j - 1 : -1, x < W - 1 ? j + 1 : -1, y > 0 ? j - W : -1, y < H - 1 ? j + W : -1]) { if (k < 0 || set.has(found.cid[k])) continue; const v = NL[k]; if (v !== lab) cnt.set(v, (cnt.get(v) || 0) + 1); }
      }
      let surr = OUT_LAB, sc = 0, tot = 0; for (const [v, c] of cnt) { tot += c; if (c > sc) { sc = c; surr = v; } }
      if (tot && sc < 0.9 * tot && !(surr === OUT_LAB && sc >= 0.5 * tot)) { (entry.skip ||= []).push([gi, 'umgebung', [...cnt.entries()]]); entry.text += String.fromCodePoint(CHARS[d.ci]); return; }   // mehrfarbige Umgebung: nicht ersetzen
      for (const j of px) if (NL[j] === lab) NL[j] = surr;
      const o0 = GL.ops.length, p0 = GL.pts.length;
      const parts = d.parts || [{ ci: d.ci, tx: d.tx, ty: d.ty }];
      for (const q of parts) glyphPath(best.font, CHARS[q.ci], best.s, q.tx, q.ty, GL.ops, GL.pts);
      if (surr !== OUT_LAB) { if (!holes.has(surr)) holes.set(surr, { ops: [], pts: [] }); const h = holes.get(surr); for (let i = o0; i < GL.ops.length; i++) h.ops.push(GL.ops[i]); for (let i = p0; i < GL.pts.length; i++) h.pts.push(GL.pts[i]); }
      entry.text += parts.map(q => String.fromCodePoint(CHARS[q.ci])).join(""); entry.replaced += parts.length;
    });
  }
  return info;
}
const OUT_LAB = 255;

/* Entfernte Mischfarbe je zusammenhängender Fläche entscheiden: berührt sie eine Farbe nur an den Enden
   (feiner Strich mit Teildeckung, z. B. 1-Pixel-Querbalken im „e“), gehört sie zu dieser Strichfarbe. */
function inkParts(lab, W, H) {
  const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N), part = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (lab[s0] !== 254 || seen[s0]) continue;
    let sp = 0; part.length = 0; st[sp++] = s0; seen[s0] = 1;
    const cnt = new Map();
    while (sp) {
      const i = st[--sp], x = i % W; part.push(i);
      for (const q of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1]) {
        if (q < 0) continue; const u = lab[q];
        if (u === 254) { if (!seen[q]) { seen[q] = 1; st[sp++] = q; } }
        else cnt.set(u, (cnt.get(u) || 0) + 1);
      }
    }
    if (cnt.size < 2) continue;
    const e = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
    const [hiL, hi] = e[0], [loL, lo] = e[1];
    if (lo < 0.2 * hi && loL < 254 && hiL !== loL && part.length > 3) for (const i of part) lab[i] = loL;
  }
}

function reclaimThin(lab, W, H, R0, G0, B0, A0, pal) {
  const N = W * H, d2 = (i, c) => { const p = pal[c]; return (R0[i] - p[0]) ** 2 + (G0[i] - p[1]) ** 2 + (B0[i] - p[2]) ** 2; };
  let cur = [];
  const want = (i, q) => { const u = lab[i]; if (u === q || u === 255 || A0[i] < 128) return false; const pu = pal[u], pq = pal[q]; if ((pu[0] - pq[0]) ** 2 + (pu[1] - pq[1]) ** 2 + (pu[2] - pq[2]) ** 2 < 1600) return false; return d2(i, q) < 0.6 * d2(i, u); };
  for (let i = 0; i < N; i++) { const x = i % W, q = lab[i]; if (q === 255) continue;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1]) if (j >= 0 && want(j, q)) cur.push(j, q); }
  let guard = 0, changed = 0;
  while (cur.length && guard++ < 4 * Math.max(W, H)) {
    const next = [];
    for (let k = 0; k < cur.length; k += 2) {
      const i = cur[k], q = cur[k + 1]; if (!want(i, q)) continue;
      lab[i] = q; changed++;
      const x = i % W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1]) if (j >= 0 && want(j, q)) next.push(j, q);
    }
    cur = next;
  }
  return changed;
}

// Wortabstand: Lücke deutlich größer als der übliche Buchstabenabstand der Zeile
function isSpace(line, gi) {
  if (!line.gapMed) { const gs = []; for (let i = 1; i < line.groups.length; i++) gs.push(Math.max(0, line.groups[i].x0 - line.groups[i - 1].x1)); gs.sort((a, b) => a - b); line.gapMed = gs.length ? gs[gs.length >> 1] : 0; }
  const gap = line.groups[gi].x0 - line.groups[gi - 1].x1;
  return gap > Math.max(2.2 * line.gapMed, 0.18 * line.cap) + 0.12 * line.cap;
}

// Leerzeichen aus den Schriftmetriken: beobachtete Lücke minus vorgesehene Lücke (bereinigt um Sperrung) > halber Wortabstand
function fontSpaces(best, line) {
  const F = best.font, s = best.s, G = line.groups, det = best.det, out = new Array(G.length).fill(false);
  const gl = i => { const d = det[i]; if (!d || d.merged || d.ci < 0) return null; const q = d.parts ? d.parts[d.parts.length - 1] : d; return F.glyphForCodePoint(CHARS[q.ci]); };
  const glF = i => { const d = det[i]; if (!d || d.merged || d.ci < 0) return null; return F.glyphForCodePoint(CHARS[(d.parts ? d.parts[0] : d).ci]); };
  const ex = [];
  for (let i = 1; i < G.length; i++) {
    const a = gl(i - 1), b = glF(i); if (!a || !b) { ex.push(null); continue; }
    const pred = (a.advanceWidth - a.bbox.maxX + b.bbox.minX) * s;
    ex.push(G[i].x0 - G[i - 1].x1 - pred);
  }
  const v = ex.filter(x => x != null).sort((a, b) => a - b), track = v.length ? v[v.length >> 1] : 0;
  const sp = F.glyphForCodePoint(32), spW = (sp && sp.advanceWidth ? sp.advanceWidth : F.unitsPerEm * 0.25) * s;
  ex.forEach((e, k) => { if (e != null && e - track > 0.5 * spW) out[k + 1] = true; });
  return out;
}
