/* HKIMG Vektor-Converter – eigener Nachzeichner (ohne Fremdlizenz).
   1. Maske säubern (Krümel und kleine Löcher entfernen)
   2. Maske weichzeichnen und bei 50 % schneiden (Marching Squares) → Kontur mit Subpixel-Genauigkeit
   3. Ecken erkennen und schärfen
   4. Zwischen den Ecken Bézierkurven nach der Methode der kleinsten Quadrate anpassen
   Ergebnis: ops (0=M 1=L 2=C 3=Z) und pts in Maskenkoordinaten (Pixel, y nach unten). */

/* ---------- 1. Maske säubern ---------- */
function cleanMask(m, W, H, minArea) {
  if (minArea < 2) return;
  const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N), part = [];
  for (const val of [1, 0]) {
    seen.fill(0);
    for (let s = 0; s < N; s++) {
      if (seen[s] || m[s] !== val) continue;
      let sp = 0, border = false; part.length = 0; st[sp++] = s; seen[s] = 1;
      while (sp) {
        const i = st[--sp], x = i % W, y = (i - x) / W; part.push(i);
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border = true;
        if (x > 0 && !seen[i - 1] && m[i - 1] === val) { seen[i - 1] = 1; st[sp++] = i - 1; }
        if (x < W - 1 && !seen[i + 1] && m[i + 1] === val) { seen[i + 1] = 1; st[sp++] = i + 1; }
        if (y > 0 && !seen[i - W] && m[i - W] === val) { seen[i - W] = 1; st[sp++] = i - W; }
        if (y < H - 1 && !seen[i + W] && m[i + W] === val) { seen[i + W] = 1; st[sp++] = i + W; }
        if (part.length > minArea && val === 1) { /* groß genug: Rest nur noch markieren */ }
      }
      if (part.length < minArea && (val === 1 || !border)) for (const i of part) m[i] = 1 - val;
    }
  }
}

/* ---------- 2. Weichzeichnen (echter Gauß, getrennt) ---------- */
export function gaussField(src, W, H, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3)), k = new Float32Array(2 * r + 1);
  let s = 0; for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let j = -r; j <= r; j++) { const xx = x + j; if (xx >= 0 && xx < W) a += k[j + r] * src[row + xx]; }
      tmp[row + x] = a;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let j = -r; j <= r; j++) { const yy = y + j; if (yy >= 0 && yy < H) a += k[j + r] * tmp[yy * W + x]; }
      out[y * W + x] = a;
    }
  }
  return out;
}

/* ---------- Marching Squares ---------- */
// Kantennummer: waagerecht (x,y)-(x+1,y) = 2*(y*W+x); senkrecht (x,y)-(x,y+1) = 2*(y*W+x)+1
const SEG = [[], [["L", "B"]], [["B", "R"]], [["L", "R"]], [["T", "R"]], null, [["T", "B"]], [["T", "L"]],
  [["T", "L"]], [["T", "B"]], null, [["T", "R"]], [["L", "R"]], [["B", "R"]], [["L", "B"]], []];
export function contours(F, W, H) {
  const e2s = new Map(); // Kante → [Segment, Segment]
  const segs = [];
  const id = (x, y, side) => side === "T" ? 2 * (y * W + x) : side === "B" ? 2 * ((y + 1) * W + x) : side === "L" ? 2 * (y * W + x) + 1 : 2 * (y * W + x + 1) + 1;
  const add = (a, b) => {
    const s = segs.length >> 1; segs.push(a, b);
    let l = e2s.get(a); if (!l) e2s.set(a, [s]); else l.push(s);
    l = e2s.get(b); if (!l) e2s.set(b, [s]); else l.push(s);
  };
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      const tl = F[i] > 0.5, tr = F[i + 1] > 0.5, br = F[i + W + 1] > 0.5, bl = F[i + W] > 0.5;
      const c = (tl ? 8 : 0) | (tr ? 4 : 0) | (br ? 2 : 0) | (bl ? 1 : 0);
      if (c === 0 || c === 15) continue;
      let list = SEG[c];
      if (!list) {
        const mid = (F[i] + F[i + 1] + F[i + W + 1] + F[i + W]) / 4 > 0.5;
        if (c === 5) list = mid ? [["T", "L"], ["B", "R"]] : [["T", "R"], ["L", "B"]];
        else list = mid ? [["T", "R"], ["L", "B"]] : [["T", "L"], ["B", "R"]];
      }
      for (const [a, b] of list) add(id(x, y, a), id(x, y, b));
    }
  }
  const pt = e => {
    const v = e & 1, k = e >> 1, x = k % W, y = (k - x) / W;
    if (!v) { const a = F[k], b = F[k + 1]; return [x + (0.5 - a) / (b - a), y]; }
    const a = F[k], b = F[k + W]; return [x, y + (0.5 - a) / (b - a)];
  };
  const used = new Uint8Array(segs.length / 2), loops = [];
  for (let s0 = 0; s0 < used.length; s0++) {
    if (used[s0]) continue;
    const loop = []; let s = s0, from = segs[2 * s];
    const start = from;
    for (let guard = 0; guard < 1e7; guard++) {
      used[s] = 1;
      const to = segs[2 * s] === from ? segs[2 * s + 1] : segs[2 * s];
      const p = pt(from); loop.push(p[0], p[1]);
      if (to === start) break;
      const l = e2s.get(to); const nx = l[0] === s ? l[1] : l[0];
      if (nx === undefined || used[nx]) break;
      from = to; s = nx;
    }
    if (loop.length >= 6) loops.push(Float64Array.from(loop));
  }
  return loops;
}

/* ---------- 3./4. Ecken und Bézier-Anpassung ---------- */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const addv = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, s) => [a[0] * s, a[1] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = a => Math.hypot(a[0], a[1]);
const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const bez = (b, t) => { const s = 1 - t; return [s * s * s * b[0][0] + 3 * s * s * t * b[1][0] + 3 * s * t * t * b[2][0] + t * t * t * b[3][0], s * s * s * b[0][1] + 3 * s * s * t * b[1][1] + 3 * s * t * t * b[2][1] + t * t * t * b[3][1]]; };

function chordParam(P) {
  const u = [0]; for (let i = 1; i < P.length; i++) u.push(u[i - 1] + len(sub(P[i], P[i - 1])));
  const L = u[u.length - 1] || 1; return u.map(v => v / L);
}
function genBezier(P, u, t1, t2) {
  const p0 = P[0], p3 = P[P.length - 1];
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < P.length; i++) {
    const t = u[i], s = 1 - t, b1 = 3 * t * s * s, b2 = 3 * t * t * s, b0 = s * s * s, b3 = t * t * t;
    const A1 = mul(t1, b1), A2 = mul(t2, b2);
    c00 += dot(A1, A1); c01 += dot(A1, A2); c11 += dot(A2, A2);
    const tmp = sub(P[i], addv(mul(p0, b0 + b1), mul(p3, b2 + b3)));
    x0 += dot(A1, tmp); x1 += dot(A2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let a1 = det ? (x0 * c11 - x1 * c01) / det : 0, a2 = det ? (c00 * x1 - c01 * x0) / det : 0;
  const seg = len(sub(p3, p0)), eps = 1e-6 * seg;
  if (a1 < eps || a2 < eps || a1 > seg * 2 || a2 > seg * 2) { a1 = a2 = seg / 3; }
  return [p0, addv(p0, mul(t1, a1)), addv(p3, mul(t2, a2)), p3];
}
function maxErr(P, b, u) {
  let m = 0, split = P.length >> 1;
  for (let i = 1; i < P.length - 1; i++) { const d = sub(bez(b, u[i]), P[i]); const e = dot(d, d); if (e >= m) { m = e; split = i; } }
  return [m, split];
}
function reparam(P, b, u) {
  const d1 = [mul(sub(b[1], b[0]), 3), mul(sub(b[2], b[1]), 3), mul(sub(b[3], b[2]), 3)];
  const d2 = [mul(sub(d1[1], d1[0]), 2), mul(sub(d1[2], d1[1]), 2)];
  return u.map((t, i) => {
    const s = 1 - t, q = bez(b, t);
    const q1 = [s * s * d1[0][0] + 2 * s * t * d1[1][0] + t * t * d1[2][0], s * s * d1[0][1] + 2 * s * t * d1[1][1] + t * t * d1[2][1]];
    const q2 = [s * d2[0][0] + t * d2[1][0], s * d2[0][1] + t * d2[1][1]];
    const diff = sub(q, P[i]), num = dot(diff, q1), den = dot(q1, q1) + dot(diff, q2);
    const n = den ? t - num / den : t; return Math.min(1, Math.max(0, n));
  });
}
function fitCubic(P, t1, t2, err2, out, depth = 0) {
  if (P.length === 2) { const d = len(sub(P[1], P[0])) / 3; out.push([P[0], addv(P[0], mul(t1, d)), addv(P[1], mul(t2, d)), P[1]]); return; }
  let u = chordParam(P), b = genBezier(P, u, t1, t2), [e, split] = maxErr(P, b, u);
  if (e < err2) { out.push(b); return; }
  if (e < err2 * 9) {
    for (let it = 0; it < 6; it++) { u = reparam(P, b, u); b = genBezier(P, u, t1, t2); [e, split] = maxErr(P, b, u); if (e < err2) { out.push(b); return; } }
  }
  if (depth > 40 || P.length < 4) { out.push(b); return; }
  split = Math.max(1, Math.min(P.length - 2, split));
  const tc = norm(sub(P[Math.max(0, split - 2)], P[Math.min(P.length - 1, split + 2)]));
  fitCubic(P.slice(0, split + 1), t1, tc, err2, out, depth + 1);
  fitCubic(P.slice(split), mul(tc, -1), t2, err2, out, depth + 1);
}

function lineFit(P) { // Gerade durch Punkte: [Punkt, Richtung]
  let mx = 0, my = 0; for (const p of P) { mx += p[0]; my += p[1]; } mx /= P.length; my /= P.length;
  let sxx = 0, sxy = 0, syy = 0; for (const p of P) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); return [[mx, my], [Math.cos(ang), Math.sin(ang)]];
}
function intersect(a, b) {
  const [p, r] = a, [q, s] = b, den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-3) return null;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den; return [p[0] + t * r[0], p[1] + t * r[1]];
}

function resample(arr, step) {
  const n = arr.length / 2, out = [];
  let carry = 0;
  for (let i = 0; i < n; i++) {
    const ax = arr[2 * i], ay = arr[2 * i + 1], j = (i + 1) % n, bx = arr[2 * j], by = arr[2 * j + 1];
    const L = Math.hypot(bx - ax, by - ay); let t = carry;
    while (t < L) { out.push([ax + (bx - ax) * t / L, ay + (by - ay) * t / L]); t += step; }
    carry = t - L;
  }
  return out;
}
// Gauß-Glättung entlang der Kontur; offene Stücke behalten ihre Endpunkte
function smoothRun(P, sigma, closed) {
  const n = P.length; if (sigma < 0.3 || n < 5) return P;
  const r = Math.ceil(sigma * 2.5), w = []; for (let j = -r; j <= r; j++) w.push(Math.exp(-(j * j) / (2 * sigma * sigma)));
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { out[i] = P[i]; continue; }
    let sx = 0, sy = 0, sw = 0;
    const rr = closed ? r : Math.min(r, i, n - 1 - i);
    for (let j = -rr; j <= rr; j++) { const q = P[closed ? ((i + j) % n + n) % n : i + j], ww = w[j + r]; sx += q[0] * ww; sy += q[1] * ww; sw += ww; }
    out[i] = [sx / sw, sy / sw];
  }
  return out;
}


/* ---------- Geometrische Grundformen: Kreisbogen und Ellipse ---------- */
// Bogen (Mittelpunkt c, Radius R) von Winkel a0 um sweep als Bézierkurven (je max. 90°)
function arcBez(c, R, a0, sweep) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-6)), da = sweep / n, kk = 4 / 3 * Math.tan(da / 4), out = [];
  for (let i = 0; i < n; i++) {
    const t0 = a0 + i * da, t1 = t0 + da, c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
    out.push([[c[0] + R * c0, c[1] + R * s0], [c[0] + R * (c0 - kk * s0), c[1] + R * (s0 + kk * c0)], [c[0] + R * (c1 + kk * s1), c[1] + R * (s1 - kk * c1)], [c[0] + R * c1, c[1] + R * s1]]);
  }
  return out;
}
// Kreisbogen durch beide Endpunkte A, B: Mittelpunkt liegt auf der Mittelsenkrechten (1 Unbekannte)
function fitArc(Q, maxDev) {
  const A = Q[0], B = Q[Q.length - 1], m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], ch = sub(B, A), L = len(ch);
  if (L < 1e-6 || Q.length < 6) return null;
  const nrm = [-ch[1] / L, ch[0] / L];
  let num = 0, den = 0;
  for (let i = 1; i < Q.length - 1; i++) {
    const p = Q[i], d = sub(A, p), g = 2 * dot(d, nrm), h = dot(A, A) - dot(p, p) - 2 * dot(d, m);
    num += g * h; den += g * g;
  }
  if (den < 1e-9) return null;
  const sc = num / den, c = [m[0] + sc * nrm[0], m[1] + sc * nrm[1]], R = len(sub(A, c));
  if (R > 40 * L) return null;     // fast gerade → Linie/Kurve übernimmt
  let dev = 0; for (const p of Q) dev = Math.max(dev, Math.abs(len(sub(p, c)) - R));
  if (dev > maxDev) return null;
  const a0 = Math.atan2(A[1] - c[1], A[0] - c[0]), a1 = Math.atan2(B[1] - c[1], B[0] - c[0]);
  const M = Q[Q.length >> 1], am = Math.atan2(M[1] - c[1], M[0] - c[0]);
  // Drehrichtung aus dem Mittelpunkt der Punktfolge
  const norm2 = a => { while (a <= -Math.PI) a += 2 * Math.PI; while (a > Math.PI) a -= 2 * Math.PI; return a; };
  let sw = norm2(a1 - a0); const smid = norm2(am - a0);
  if (sw > 0 && !(smid > 0 && smid < sw)) sw -= 2 * Math.PI; else if (sw < 0 && !(smid < 0 && smid > sw)) sw += 2 * Math.PI;
  if (Math.abs(sw) < 0.35) return null; // unter 20° bringt ein Bogen nichts
  // Bogenlänge muss zur Länge der Kontur passen (sonst falsche Drehrichtung oder kein Bogen)
  let pl = 0; for (let i = 1; i < Q.length; i++) pl += len(sub(Q[i], Q[i - 1]));
  if (Math.abs(R * Math.abs(sw) - pl) > 0.12 * pl + 1) return null;
  return arcBez(c, R, a0, sw);
}
// Ellipse (Fitzgibbon, direkte Methode) für geschlossene Konturen ohne Ecken
function fitEllipse(P, maxDevFrac, maxDevAbs) {
  const n = P.length; if (n < 12) return null;
  let mx = 0, my = 0; for (const p of P) { mx += p[0]; my += p[1]; } mx /= n; my /= n;
  let sc = 0; for (const p of P) sc += Math.hypot(p[0] - mx, p[1] - my); sc = sc / n || 1;
  const S = Array.from({ length: 6 }, () => new Float64Array(6));
  for (const p of P) {
    const x = (p[0] - mx) / sc, y = (p[1] - my) / sc, d = [x * x, x * y, y * y, x, y, 1];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) S[i][j] += d[i] * d[j];
  }
  const S1 = [0, 1, 2].map(i => [0, 1, 2].map(j => S[i][j])), S2 = [0, 1, 2].map(i => [3, 4, 5].map(j => S[i][j])), S3 = [3, 4, 5].map(i => [3, 4, 5].map(j => S[i][j]));
  const inv3 = m => { const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, k] = m[2]; const A = e * k - f * h, B = -(d * k - f * g), C = d * h - e * g, det = a * A + b * B + c * C; if (Math.abs(det) < 1e-12) return null;
    return [[A / det, -(b * k - c * h) / det, (b * f - c * e) / det], [B / det, (a * k - c * g) / det, -(a * f - c * d) / det], [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]]; };
  const mm = (a, b) => a.map((r, i) => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
  const tr = a => [0, 1, 2].map(i => [0, 1, 2].map(j => a[j][i]));
  const S3i = inv3(S3); if (!S3i) return null;
  const T = mm(S3i, tr(S2)).map(r => r.map(v => -v));
  const Mx = S1.map((r, i) => r.map((v, j) => v + (S2[i][0] * T[0][j] + S2[i][1] * T[1][j] + S2[i][2] * T[2][j])));
  const M = [[Mx[2][0] / 2, Mx[2][1] / 2, Mx[2][2] / 2], [-Mx[1][0], -Mx[1][1], -Mx[1][2]], [Mx[0][0] / 2, Mx[0][1] / 2, Mx[0][2] / 2]];
  // Eigenvektoren per inverser Iteration mit verschiedenen Verschiebungen; Bedingung 4ac − b² > 0
  let best = null;
  for (const shift of [0, 1e-3, -1e-3, 1, -1, 10, -10, 100, -100, 1e4]) {
    const Ms = M.map((r, i) => r.map((v, j) => v - (i === j ? shift : 0))), Mi = inv3(Ms); if (!Mi) continue;
    let v = [1, 0.3, 0.7];
    for (let it = 0; it < 60; it++) { const w = [0, 1, 2].map(i => Mi[i][0] * v[0] + Mi[i][1] * v[1] + Mi[i][2] * v[2]); const l = Math.hypot(...w) || 1; v = w.map(x => x / l); }
    if (4 * v[0] * v[2] - v[1] * v[1] > 0) { best = v; break; }
  }
  if (!best) return null;
  const [a, b, c] = best, [d, e, f] = [0, 1, 2].map(i => T[i][0] * a + T[i][1] * b + T[i][2] * c);
  // Mittelpunkt, Achsen, Drehung
  const den = b * b - 4 * a * c; if (Math.abs(den) < 1e-12) return null;
  const x0 = (2 * c * d - b * e) / den, y0 = (2 * a * e - b * d) / den;
  const F0 = a * x0 * x0 + b * x0 * y0 + c * y0 * y0 + d * x0 + e * y0 + f;
  const th = 0.5 * Math.atan2(b, a - c), ct = Math.cos(th), st = Math.sin(th);
  const ap = a * ct * ct + b * ct * st + c * st * st, cp = a * st * st - b * ct * st + c * ct * ct;
  if (-F0 / ap <= 0 || -F0 / cp <= 0) return null;
  const ra = Math.sqrt(-F0 / ap) * sc, rb = Math.sqrt(-F0 / cp) * sc, cx = x0 * sc + mx, cy = y0 * sc + my;
  if (Math.max(ra, rb) > 6 * Math.min(ra, rb)) return null;
  // Abweichung der Kontur von der Ellipse
  let dev = 0;
  for (const p of P) {
    const dx = p[0] - cx, dy = p[1] - cy, u = (dx * ct + dy * st) / ra, w = (-dx * st + dy * ct) / rb, rho = Math.hypot(u, w);
    dev = Math.max(dev, Math.abs(rho - 1) * Math.min(ra, rb));
  }
  if (dev > Math.max(maxDevAbs, maxDevFrac * Math.min(ra, rb))) return null;
  // Ellipse als Einheitskreis, gestreckt und gedreht; Startpunkt nahe dem ersten Konturpunkt, Umlaufsinn wie die Kontur
  let area = 0; for (let i = 0; i < n; i++) { const p = P[i], q = P[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const p0 = P[0], u0 = Math.atan2((-(p0[0] - cx) * st + (p0[1] - cy) * ct) / rb, ((p0[0] - cx) * ct + (p0[1] - cy) * st) / ra);
  const unit = arcBez([0, 0], 1, u0, area > 0 ? 2 * Math.PI : -2 * Math.PI);
  return unit.map(bz => bz.map(([u, w]) => [cx + ra * u * ct - rb * w * st, cy + ra * u * st + rb * w * ct]));
}

export function fitLoop(arr, o, ops, pts) { return emitBez(fitLoopBez(arr, o), o, ops, pts); }
export function fitLoopBez(arr, o) {
  let P = resample(arr, 1);
  const n = P.length; if (n < 4) return [];
  const at = i => P[((i % n) + n) % n];
  // Ecken auf leicht geglätteter Kontur suchen; Fenster k muss die Glättungsbreite überdecken
  const cs = o.precise ? Math.max(0.6, Math.min(o.smooth * 0.6, o.cornerSmooth || 1e9)) : 0;
  const k = Math.max(2, Math.min(Math.max(o.k, Math.ceil(2 * cs)), Math.floor(n / 6)));
  // Richtungswechsel über k und über 2k Punkte
  const PS = o.precise ? smoothRun(P, cs, true) : P;
  const as = i => PS[((i % n) + n) % n];
  const turn = (i, kk) => { const a = norm(sub(as(i), as(i - kk))), b = norm(sub(as(i + kk), as(i))); return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))); };
  const ang = new Float32Array(n);
  for (let i = 0; i < n; i++) ang[i] = turn(i, k);
  let corners = [];
  if (n >= 4 * k) {
    for (let i = 0; i < n; i++) {
      if (ang[i] < o.corner) continue;
      let isMax = true;
      for (let j = -k; j <= k && isMax; j++) { if (!j) continue; const q = ang[((i + j) % n + n) % n]; if (q > ang[i] || (q === ang[i] && j < 0)) isMax = false; }
      if (!isMax) continue;
      // Präzise: echte Ecke = Richtungswechsel auf kleinem Raum (beim Bogen wächst er mit dem Abstand)
      if (o.precise && n >= 8 * k && ang[i] < 1.3 && turn(i, 2 * k) > 1.8 * ang[i]) continue;
      corners.push(i);
    }
  }
  const err2 = o.tol * o.tol, out = [];
  const ell = !corners.length && o.precise ? fitEllipse(smoothRun(P, o.smooth, true), o.ellFrac, o.arcTol) : null;
  if (ell) { for (const b of ell) out.push(b); }
  else if (!corners.length) {
    // geschlossene glatte Kurve: am Punkt größter Krümmung beginnen
    let s = 0; for (let i = 1; i < n; i++) if (ang[i] > ang[s]) s = i;
    const S = smoothRun(P, o.smooth, true);
    const Q = []; for (let i = 0; i <= n; i++) Q.push(S[((s + i) % n + n) % n]);
    const t = norm(sub(Q[3], S[((s - 3) % n + n) % n]));
    fitCubic(Q, t, mul(t, -1), err2, out);
    for (const b of out) b.line = false;
  } else {
    // Ecke schärfen: Schnittpunkt der Geraden davor und danach
    // Zwei dicht aufeinanderfolgende Ecken mit gleicher Drehrichtung (verschmierte Innenecke bei kleiner Vorlage)
    // zu einer Ecke zusammenlegen: Schnitt der Schenkel davor und danach
    const cross2 = i => { const a = sub(as(i), as(i - k)), b = sub(as(i + k), as(i)); return a[0] * b[1] - a[1] * b[0]; };
    let cpFixed = new Map();
    if (o.precise && o.mergeLen && corners.length > 2) {
      for (let c = 0; c < corners.length; c++) {
        const i0 = corners[c], i1 = corners[(c + 1) % corners.length], gap = ((i1 - i0) % n + n) % n;
        // gleiche Drehrichtung: bis mergeLen; S-förmiger Haken (entgegengesetzt): nur sehr kurz
        if (gap < 2 || gap > (Math.sign(cross2(i0)) === Math.sign(cross2(i1)) ? o.mergeLen : o.mergeLen * 0.45)) continue;
        const A = [], B = []; for (let j = k; j <= 3 * k; j++) { A.push(at(i0 - j)); B.push(at(i1 + j)); }
        // Strichende (Umkehr um fast 180°) nie zu einer Spitze zusammenlegen
        const dA = norm(sub(at(i0 - k), at(i0 - 3 * k))), dB = norm(sub(at(i1 + 3 * k), at(i1 + k)));
        if (Math.acos(Math.max(-1, Math.min(1, dot(dA, dB)))) > 2.0) continue;
        const X = intersect(lineFit(A), lineFit(B));
        if (!X || len(sub(X, at(i0 + (gap >> 1)))) > 0.35 * o.mergeLen) continue;
        const mid = (i0 + (gap >> 1)) % n;
        corners.splice(c, 1, mid); corners.splice(corners.indexOf(i1), 1);
        // Punkte des Hakens gehören zu keinem der beiden Nachbarstücke
        cpFixed.set(mid, { X, before: gap >> 1, after: gap - (gap >> 1) }); corners.sort((a, b) => a - b); c = -1;
        if (corners.length <= 2) break;
      }
    }
    const nc0 = corners.length;
    const cp = corners.map((i, c) => {
      if (cpFixed.has(i)) return cpFixed.get(i).X;
      // Schenkel nicht über die Nachbarecke hinaus messen (sonst Spitzen an kurzen Strichenden)
      const gp = nc0 > 1 ? ((i - corners[(c - 1 + nc0) % nc0]) % n + n) % n || n : n, gn = nc0 > 1 ? ((corners[(c + 1) % nc0] - i) % n + n) % n || n : n;
      const ja = Math.max(2, Math.min(3 * k, Math.floor(gp / 2))), jb = Math.max(2, Math.min(3 * k, Math.floor(gn / 2)));
      const A = [], B = []; for (let j = Math.min(k, Math.ceil(ja / 3)); j <= ja; j++) A.push(at(i - j)); for (let j = Math.min(k, Math.ceil(jb / 3)); j <= jb; j++) B.push(at(i + j));
      const X = A.length > 1 && B.length > 1 ? intersect(lineFit(A), lineFit(B)) : null;
      return X && len(sub(X, at(i))) < Math.min(2.5 * k, 0.45 * Math.min(gp, gn)) ? X : at(i);
    });
    const segs = [];
    for (let c = 0; c < corners.length; c++) {
      const i0 = corners[c], i1 = c + 1 < corners.length ? corners[c + 1] : corners[0] + n;
      const sk0 = cpFixed.has(corners[c]) ? cpFixed.get(corners[c]).after + k : 0, sk1 = cpFixed.has(corners[(c + 1) % corners.length]) ? cpFixed.get(corners[(c + 1) % corners.length]).before + k : 0;
      let Q = [cp[c]]; for (let i = i0 + 1 + sk0; i < i1 - sk1; i++) Q.push(at(i)); Q.push(cp[(c + 1) % corners.length]);
      Q = smoothRun(Q, o.smooth, false);
      // Gerade? (alle Punkte nah an der Sehne)
      if (o.precise) {
        const a = Q[0], b = Q[Q.length - 1], ch = sub(b, a), L = len(ch) || 1, nx = -ch[1] / L, ny = ch[0] / L;
        let md = 0; for (const q of Q) md = Math.max(md, Math.abs((q[0] - a[0]) * nx + (q[1] - a[1]) * ny));
        if (L > 2 && md <= o.lineTol) { segs.push({ c, line: true }); continue; }
        // Kreisbogen zwischen den Ecken?
        const arc = fitArc(Q, o.arcTol);
        if (arc) { segs.push({ c, line: false, bs: arc }); continue; }
      }
      const m = Math.min(Q.length - 1, k);
      const t1 = norm(sub(Q[m], Q[0])), t2 = norm(sub(Q[Q.length - 1 - m], Q[Q.length - 1]));
      const bs = []; fitCubic(Q, t1, t2, err2, bs);
      segs.push({ c, line: false, bs });
    }
    // Waagerechte/senkrechte Geraden exakt einrasten (Ecken gemeinsam verschieben)
    if (o.precise) {
      const nc = cp.length, moved = cp.map(p => [p[0], p[1]]);
      for (const sg of segs) {
        if (!sg.line) continue;
        const a = cp[sg.c], b = cp[(sg.c + 1) % nc], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
        if (L < o.snapMin) continue;
        if (Math.abs(dy) / L < o.snapTan) { const y = (a[1] + b[1]) / 2; moved[sg.c][1] = y; moved[(sg.c + 1) % nc][1] = y; }
        else if (Math.abs(dx) / L < o.snapTan) { const x = (a[0] + b[0]) / 2; moved[sg.c][0] = x; moved[(sg.c + 1) % nc][0] = x; }
      }
      for (const sg of segs) {
        const A = moved[sg.c], B = moved[(sg.c + 1) % nc];
        if (sg.line) { out.push(Object.assign([A, A, B, B], { line: true })); continue; }
        const da = sub(A, cp[sg.c]), db = sub(B, cp[(sg.c + 1) % nc]);
        sg.bs[0][0] = addv(sg.bs[0][0], da); sg.bs[0][1] = addv(sg.bs[0][1], da);
        const z = sg.bs[sg.bs.length - 1]; z[2] = addv(z[2], db); z[3] = addv(z[3], db);
        for (const b of sg.bs) out.push(b);
      }
    } else for (const sg of segs) for (const b of sg.bs) out.push(b);
  }
  return out;
}
// Kurvenliste als Pfad ausgeben (M … Z); closed=false lässt den Pfad offen (für zusammengesetzte Flächen)
export function emitBez(out, o, ops, pts, closed = true, move = true) {
  if (!out.length) return 0;
  if (move) { ops.push(0); pts.push(out[0][0][0], out[0][0][1]); }
  let nodes = 0;
  for (const b of out) {
    // fast gerade → Linie
    const ch = sub(b[3], b[0]), L = len(ch) || 1, nx = -ch[1] / L, ny = ch[0] / L;
    const d1 = Math.abs((b[1][0] - b[0][0]) * nx + (b[1][1] - b[0][1]) * ny), d2 = Math.abs((b[2][0] - b[0][0]) * nx + (b[2][1] - b[0][1]) * ny);
    if (b.line || (d1 < o.tol * 0.35 && d2 < o.tol * 0.35)) { if (L > 1e-6) { ops.push(1); pts.push(b[3][0], b[3][1]); } }
    else { ops.push(2); pts.push(b[1][0], b[1][1], b[2][0], b[2][1], b[3][0], b[3][1]); }
    nodes++;
  }
  if (closed) ops.push(3);
  return nodes;
}

// Offenes Kantenstück mit festen Endpunkten (gemeinsame Kante zweier Farbflächen)
export function fitOpenBez(arr, o) {
  const P0 = []; for (let i = 0; i < arr.length; i += 2) P0.push([arr[i], arr[i + 1]]);
  if (P0.length < 2) return [];
  // gleichmäßig neu abtasten, Endpunkte exakt behalten
  const P = [P0[0]]; let carry = 0;
  for (let i = 0; i + 1 < P0.length; i++) {
    const a = P0[i], b = P0[i + 1], L = len(sub(b, a)); let t = 1 - carry;
    while (t < L) { P.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); t += 1; }
    carry = L - (t - 1);
  }
  const last = P0[P0.length - 1];
  if (len(sub(P[P.length - 1], last)) < 0.4 && P.length > 1) P[P.length - 1] = last; else P.push(last);
  const n = P.length;
  const lineSeg = (A, B) => Object.assign([A, A, B, B], { line: true });
  if (n < 4) return [lineSeg(P[0], P[n - 1])];
  const cs = o.precise ? Math.max(0.6, Math.min(o.smooth * 0.6, o.cornerSmooth || 1e9)) : 0;
  const k = Math.max(2, Math.min(Math.max(o.k, Math.ceil(2 * cs)), Math.floor(n / 4)));
  const PS = o.precise ? smoothRun(P, cs, false) : P;
  const turn = (i, kk) => { if (i - kk < 0 || i + kk > n - 1) return 0; const a = norm(sub(PS[i], PS[i - kk])), b = norm(sub(PS[i + kk], PS[i])); return Math.acos(Math.max(-1, Math.min(1, dot(a, b)))); };
  const ang = new Float32Array(n); for (let i = 0; i < n; i++) ang[i] = turn(i, k);
  const corners = [];
  for (let i = k; i <= n - 1 - k; i++) {
    if (ang[i] < o.corner) continue;
    let isMax = true;
    for (let j = -k; j <= k && isMax; j++) { if (!j) continue; const q = ang[i + j] || 0; if (q > ang[i] || (q === ang[i] && j < 0)) isMax = false; }
    if (!isMax) continue;
    if (o.precise && i - 2 * k >= 0 && i + 2 * k <= n - 1 && ang[i] < 1.3 && turn(i, 2 * k) > 1.8 * ang[i]) continue;
    corners.push(i);
  }
  const idx = [0, ...corners, n - 1];
  const cp = idx.map((i, c) => {
    if (c === 0 || c === idx.length - 1) return P[i];
    const gp = i - idx[c - 1], gn = idx[c + 1] - i;
    const ja = Math.max(2, Math.min(3 * k, Math.floor(gp / 2))), jb = Math.max(2, Math.min(3 * k, Math.floor(gn / 2)));
    const A = [], B = []; for (let j = Math.min(k, Math.ceil(ja / 3)); j <= ja; j++) A.push(P[i - j]); for (let j = Math.min(k, Math.ceil(jb / 3)); j <= jb; j++) B.push(P[i + j]);
    const X = A.length > 1 && B.length > 1 ? intersect(lineFit(A), lineFit(B)) : null;
    return X && len(sub(X, P[i])) < Math.min(2.5 * k, 0.45 * Math.min(gp, gn)) ? X : P[i];
  });
  const err2 = o.tol * o.tol, out = [];
  for (let c = 0; c + 1 < idx.length; c++) {
    let Q = [cp[c]]; for (let i = idx[c] + 1; i < idx[c + 1]; i++) Q.push(P[i]); Q.push(cp[c + 1]);
    Q = smoothRun(Q, o.smooth, false);
    const a = Q[0], b = Q[Q.length - 1], ch = sub(b, a), L = len(ch) || 1, nx = -ch[1] / L, ny = ch[0] / L;
    let md = 0; for (const q of Q) md = Math.max(md, Math.abs((q[0] - a[0]) * nx + (q[1] - a[1]) * ny));
    if (Q.length < 4 || (o.precise && md <= o.lineTol)) { out.push(lineSeg(a, b)); continue; }
    if (o.precise) { const arc = fitArc(Q, o.arcTol); if (arc) { arc[0][0] = a; arc[arc.length - 1][3] = b; for (const z of arc) out.push(z); continue; } }
    const m = Math.min(Q.length - 1, k);
    const t1 = norm(sub(Q[m], Q[0])), t2 = norm(sub(Q[Q.length - 1 - m], Q[Q.length - 1]));
    const bs = []; fitCubic(Q, t1, t2, err2, bs);
    for (const z of bs) out.push(z);
  }
  return out;
}
// Optionen wie traceMask (für die angrenzende Zerlegung)
export function fitOptions(opts, thick) {
  return { corner: opts.corner * Math.PI / 180, tol: opts.tol, k: opts.k || 3, smooth: opts.precise ? Math.min(opts.smoothPts ?? 2, Math.max(0.8, 0.2 * thick)) : (opts.smoothPts ?? 2), precise: !!opts.precise, cornerSmooth: opts.cornerSmooth, mergeLen: opts.mergeLen || 0, arcTol: opts.arcTol || 1, ellFrac: opts.ellFrac || 0.04, lineTol: opts.lineTol || 0.6, snapTan: opts.snapTan || 0.02, snapMin: opts.snapMin || 8 };
}

/* ---------- Haupteinstieg ---------- */
// mask: Uint8Array (1 = Fläche), opts: {speck, sigma, corner (Grad), tol (Pixel), k}
export function traceMask(mask, W, H, opts, field) {
  const before = field ? mask.slice() : null;
  cleanMask(mask, W, H, opts.speck);
  const pad = Math.ceil(opts.sigma * 3) + 2, PW = W + 2 * pad, PH = H + 2 * pad;
  const src = new Float32Array(PW * PH);
  for (let y = 0; y < H; y++) {
    const r = y * W, o = (y + pad) * PW + pad;
    // Kantenfeld aus den Originalfarben (Subpixel-Lage); wo die Säuberung umgeschaltet hat, gilt die Maske
    if (field) for (let x = 0; x < W; x++) src[o + x] = mask[r + x] !== before[r + x] ? mask[r + x] : field[r + x];
    else for (let x = 0; x < W; x++) src[o + x] = mask[r + x];
  }
  const F = opts.sigma > 0.05 ? gaussField(src, PW, PH, opts.sigma) : src;
  const loops = contours(F, PW, PH);
  // Glättung höchstens ein Fünftel der mittleren Strichstärke dieser Ebene (sonst werden Strichenden spitz)
  let ar = 0, bd = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!mask[i]) continue; ar++; if (!mask[i - 1] || !mask[i + 1] || !mask[i - W] || !mask[i + W]) bd++; }
  const thick = bd ? 2 * ar / bd : 1e9;
  const ops = [], pts = [], o = { corner: opts.corner * Math.PI / 180, tol: opts.tol, k: opts.k || 3, smooth: opts.precise ? Math.min(opts.smoothPts ?? 2, Math.max(0.8, 0.2 * thick)) : (opts.smoothPts ?? 2), precise: !!opts.precise, cornerSmooth: opts.cornerSmooth, mergeLen: opts.mergeLen || 0, arcTol: opts.arcTol || 1, ellFrac: opts.ellFrac || 0.04, lineTol: opts.lineTol || 0.6, snapTan: opts.snapTan || 0.02, snapMin: opts.snapMin || 8 };
  for (const L of loops) {
    // Fläche der Kontur (Krümel aus dem Weichzeichnen verwerfen)
    let a = 0; for (let i = 0, n = L.length / 2; i < n; i++) { const j = (i + 1) % n; a += L[2 * i] * L[2 * j + 1] - L[2 * j] * L[2 * i + 1]; }
    if (Math.abs(a / 2) < Math.max(1, opts.speck * 0.5)) continue;
    for (let i = 0; i < L.length; i++) L[i] -= pad - 0.5;
    fitLoop(L, o, ops, pts);
  }
  return { ops, pts };
}
