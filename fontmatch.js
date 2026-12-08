// HKIMG Vektor-Converter – Schrift erkennen und ersetzen
// Gemeinsamer Kern für App (Worker) und Bibliotheksbau (Node): Rasterizer, Fingerabdruck, Vergleich.

// Zeichen, die erkannt werden (Latein, Deutsch, gängige Satzzeichen)
export const CHARS = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÄÖÜäöüß&@€%?!/()+#-.,").map(c => c.codePointAt(0));
// Raster des Fingerabdrucks: Zeilen über 1,72 Versalhöhen (Oberlänge bis Unterlänge), Spalten über 1,5 Versalhöhen
export const GR = 16, GC = 12, CELLS = GR * GC;
const TOP = 1.3, BOT = 0.42, WID = 1.5;

// Pfad aus fontkit-Befehlen in einfache Liste: [x0,y0,x1,y1,...] je Kontur (Bézier abgeflacht), Schriftkoordinaten
export function flatten(commands, tolUnits = 4) {
  const polys = []; let cur = null, cx = 0, cy = 0, sx = 0, sy = 0;
  const seg = (n, f) => { for (let i = 1; i <= n; i++) { const [x, y] = f(i / n); cur.push(x, y); } };
  for (const { command: c, args: a } of commands) {
    if (c === "moveTo") { if (cur && cur.length > 4) polys.push(cur); cur = [a[0], a[1]]; cx = sx = a[0]; cy = sy = a[1]; }
    else if (c === "lineTo") { cur.push(a[0], a[1]); cx = a[0]; cy = a[1]; }
    else if (c === "quadraticCurveTo") {
      const x0 = cx, y0 = cy, n = Math.max(2, Math.min(24, Math.ceil(Math.hypot(a[2] - x0, a[3] - y0) / (tolUnits * 6))));
      seg(n, t => { const u = 1 - t; return [u * u * x0 + 2 * u * t * a[0] + t * t * a[2], u * u * y0 + 2 * u * t * a[1] + t * t * a[3]]; });
      cx = a[2]; cy = a[3];
    } else if (c === "bezierCurveTo") {
      const x0 = cx, y0 = cy, n = Math.max(2, Math.min(32, Math.ceil(Math.hypot(a[4] - x0, a[5] - y0) / (tolUnits * 5))));
      seg(n, t => { const u = 1 - t; return [u * u * u * x0 + 3 * u * u * t * a[0] + 3 * u * t * t * a[2] + t * t * t * a[4], u * u * u * y0 + 3 * u * u * t * a[1] + 3 * u * t * t * a[3] + t * t * t * a[5]]; });
      cx = a[4]; cy = a[5];
    } else if (c === "closePath") { if (cur) { if (cur.length > 4) polys.push(cur); cur = null; } cx = sx; cy = sy; }
  }
  if (cur && cur.length > 4) polys.push(cur);
  return polys;
}

// Abdeckung 0…1 je Pixel (Nicht-Null-Regel, 4 Teilzeilen, Kanten anteilig). Abbildung: X = x*s + tx, Y = ty - y*s
export function rasterize(polys, s, tx, ty, W, H, out) {
  const cov = out || new Float32Array(W * H);
  const E = [];
  for (const p of polys) {
    const n = p.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const x0 = p[2 * i] * s + tx, y0 = ty - p[2 * i + 1] * s, x1 = p[2 * j] * s + tx, y1 = ty - p[2 * j + 1] * s;
      if (y0 === y1) continue;
      E.push(y0 < y1 ? [x0, y0, x1, y1, 1] : [x1, y1, x0, y0, -1]);
    }
  }
  if (!E.length) return cov;
  let ymin = Infinity, ymax = -Infinity; for (const e of E) { if (e[1] < ymin) ymin = e[1]; if (e[3] > ymax) ymax = e[3]; }
  const SS = 4, r0 = Math.max(0, Math.floor(ymin)), r1 = Math.min(H - 1, Math.ceil(ymax));
  const xs = [];
  E.sort((a, b) => a[1] - b[1]);
  let act = [], ei = 0;
  for (let r = r0; r <= r1; r++) {
    for (let k = 0; k < SS; k++) {
      const y = r + (k + 0.5) / SS; xs.length = 0;
      while (ei < E.length && E[ei][1] <= y) act.push(E[ei++]);
      if (act.length) act = act.filter(e => e[3] > y);
      for (const e of act) if (y >= e[1]) xs.push([e[0] + (y - e[1]) * (e[2] - e[0]) / (e[3] - e[1]), e[4]]);
      if (xs.length < 2) continue;
      xs.sort((a, b) => a[0] - b[0]);
      let w = 0;
      for (let i = 0; i < xs.length - 1; i++) {
        w += xs[i][1];
        if (!w) continue;
        let a = Math.max(0, xs[i][0]), b = Math.min(W, xs[i + 1][0]); if (b <= a) continue;
        const row = r * W, ia = Math.floor(a), ib = Math.floor(b), q = 1 / SS;
        if (ia === ib) { cov[row + ia] += (b - a) * q; continue; }
        cov[row + ia] += (ia + 1 - a) * q;
        for (let x = ia + 1; x < ib; x++) cov[row + x] += q;
        if (ib < W) cov[row + ib] += (b - ib) * q;
      }
    }
  }
  return cov;
}

// Tintenrahmen (Abdeckung > 0,5)
export function inkBox(cov, W, H) {
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (cov[y * W + x] > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0, x1: x1 + 1, y0, y1: y1 + 1 };
}

// Fingerabdruck: Abdeckung im Rahmen um die Grundlinie (base = Pixelzeile der Grundlinie, cap = Versalhöhe in Pixeln, cx = Tintenmitte)
export function descriptor(cov, W, H, base, cap, cx) {
  const d = new Uint8Array(CELLS);
  const top = base - TOP * cap, ch = (TOP + BOT) * cap / GR, cw = WID * cap / GC, left = cx - WID * cap / 2;
  for (let r = 0; r < GR; r++) for (let c = 0; c < GC; c++) {
    let s = 0;
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const x = Math.floor(left + (c + (b + 0.5) / 4) * cw), y = Math.floor(top + (r + (a + 0.5) / 4) * ch);
      if (x >= 0 && y >= 0 && x < W && y < H) s += Math.min(1, cov[y * W + x]);
    }
    d[r * GC + c] = Math.round(s / 16 * 15);
  }
  return d;
}

export function dist(a, ao, b, bo) {
  let s = 0; for (let i = 0; i < CELLS; i++) { const v = a[ao + i] - b[bo + i]; s += v < 0 ? -v : v; } return s;
}

// Versalhöhe einer Schrift (Einheiten): OS/2-Wert oder Höhe von „H“
export function capOf(font) {
  const h = font.glyphForCodePoint(72);
  const m = h && h.id ? h.bbox.maxY : 0;
  return m > 0 ? m : (font.capHeight > 0 ? font.capHeight : font.unitsPerEm * 0.7);
}

// Fingerabdrücke aller Zeichen einer Schrift (Uint8Array nChars*CELLS, fehlende Zeichen = 255) bei Versalhöhe capPx
export function fontDescriptors(font, capPx = 48) {
  const cap = capOf(font), s = capPx / cap, out = new Uint8Array(CHARS.length * CELLS).fill(255);
  const W = Math.ceil(capPx * 2.6), H = Math.ceil(capPx * 2.2), base = Math.round(capPx * 1.5);
  const cov = new Float32Array(W * H);
  CHARS.forEach((cp, i) => {
    if (!font.hasGlyphForCodePoint(cp)) return;
    const g = font.glyphForCodePoint(cp); if (!g || !g.id) return;
    const bb = g.bbox; if (!(bb.maxX > bb.minX)) return;
    cov.fill(0);
    const tx = W / 2 - (bb.minX + bb.maxX) / 2 * s;
    rasterize(flatten(g.path.commands, cap / 200), s, tx, base, W, H, cov);
    const ib = inkBox(cov, W, H); if (!ib) return;
    out.set(descriptor(cov, W, H, base, capPx, (ib.x0 + ib.x1) / 2), i * CELLS);
  });
  return out;
}

// 4-Bit packen / entpacken
export function pack4(u8) { const o = new Uint8Array(Math.ceil(u8.length / 2)); for (let i = 0; i < u8.length; i += 2) o[i >> 1] = (u8[i] === 255 ? 15 : u8[i]) << 4 | (u8[i + 1] === 255 ? 15 : (u8[i + 1] ?? 0)); return o; }
export function unpack4(p, n) { const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = i & 1 ? p[i >> 1] & 15 : p[i >> 1] >> 4; return o; }
