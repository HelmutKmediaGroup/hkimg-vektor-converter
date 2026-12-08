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

/* Strichenden feiner Schrift begradigen: Umkehr um ~180° auf Strichbreite w = abgerundetes Ende eines geraden Strichs.
   Schenkel als Geraden verlängern, Abschluss als gerade Kante (waagerecht/senkrecht, wenn nahe dran, sonst quer zum Strich). */
function squareCaps(P, w, closed = true) {
  const n = P.length, h = Math.max(2, Math.round(0.8 * w)), s = Math.max(3, Math.round(0.9 * w)), g = h + 2;
  if (n < 2 * (g + s) + 4) return P;
  const at = i => P[((i % n) + n) % n];
  const okI = i => closed || (i - g - s >= 0 && i + g + s <= n - 1);
  const score = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!okI(i)) { score[i] = 1; continue; }
    const a = norm(sub(at(i - h), at(i - h - s))), b = norm(sub(at(i + h + s), at(i + h)));
    const wd = len(sub(at(i - h), at(i + h)));
    score[i] = wd > 0.25 * w && wd < 1.9 * w ? dot(a, b) : 1;
  }
  const caps = [];
  for (let i = 0; i < n; i++) {
    if (score[i] > -0.55) continue;
    let mn = true; for (let j = -h; j <= h && mn; j++) if (j && (score[((i + j) % n + n) % n] < score[i] || (score[((i + j) % n + n) % n] === score[i] && j < 0))) mn = false;
    if (!mn) continue;
    const A = [], B = []; for (let j = 0; j <= s; j++) { A.push(at(i - g - j)); B.push(at(i + g + j)); }
    const LA = lineFit(A), LB = lineFit(B);
    // Schenkel müssen gerade sein (Abweichung klein), sonst ist es kein Strichende
    const dev = (L, Q) => { let m = 0; for (const q of Q) { const d = Math.abs((q[0] - L[0][0]) * L[1][1] - (q[1] - L[0][1]) * L[1][0]); if (d > m) m = d; } return m; };
    if (dev(LA, A) > 0.2 * w + 0.5 || dev(LB, B) > 0.2 * w + 0.5) continue;
    const dA = norm(sub(at(i - g), at(i - g - s))), dB = norm(sub(at(i + g + s), at(i + g)));
    const u = norm(sub(dA, dB));
    // Schrift: gleich breiter Strich mit parallelen Kanten. Spitz zulaufende Striche (Schraffur, Pinsel) bleiben, wie sie sind.
    if (score[i] <= -0.8) {
      const wNear = len(sub(at(i - g), at(i + g))), wFar = len(sub(at(i - g - s), at(i + g + s)));
      if (wFar > 1.3 * wNear + 0.5 || Math.abs(LA[1][0] * LB[1][1] - LA[1][1] * LB[1][0]) > 0.17) continue;
    }
    // Richtung der Schnittkante aus der Vorlage: durch die Stellen, an denen sich die Kontur von den Schenkeln löst
    const dl = (L, q) => Math.abs((q[0] - L[0][0]) * L[1][1] - (q[1] - L[0][1]) * L[1][0]);
    let ja = i - g, jb = i + g;
    for (let j = i - g; j < i; j++) if (dl(LA, at(j)) > 0.6) { ja = j; break; }
    for (let j = i + g; j > i; j--) if (dl(LB, at(j)) > 0.6) { jb = j; break; }
    let c = jb - ja >= 2 ? norm(sub(at(jb), at(ja))) : [-u[1], u[0]];
    if (Math.abs(dot(c, [-u[1], u[0]])) < 0.5) c = [-u[1], u[0]];          // unplausibel: quer zum Strich
    const c8 = Math.cos(20 * Math.PI / 180);
    if (Math.abs(c[0]) > c8) c = [1, 0]; else if (Math.abs(c[1]) > c8) c = [0, 1];
    let nr = [-c[1], c[0]]; if (dot(nr, u) < 0) nr = [-nr[0], -nr[1]];
    let tip = at(i), tv = -1e9; for (let j = -g; j <= g; j++) { const v = dot(at(i + j), nr); if (v > tv) { tv = v; tip = at(i + j); } }
    // Schenkel nur auf dem letzten Stück verlängern (örtliche Richtung): gebogene Striche wie beim C bleiben rund
    const qa = at(ja - 1), qb = at(jb + 1);
    const TA = [qa, norm(sub(qa, at(ja - 1 - Math.max(3, h))))], TB = [qb, norm(sub(at(jb + 1 + Math.max(3, h)), qb))];
    const strA = dev(LA, A) <= 0.12 * w + 0.4, strB = dev(LB, B) <= 0.12 * w + 0.4;
    const X1 = intersect(strA ? LA : TA, [tip, c]), X2 = intersect(strB ? LB : TB, [tip, c]);
    if (!X1 || !X2) continue;
    const cw = len(sub(X1, X2));
    // Strichende (Schenkel parallel): Kante ≈ Strichbreite; spitze Schenkel (A-Spitze, V-Fuß): kurze Abflachung
    const spitz = score[i] > -0.8;
    if (cw < (spitz ? 0.12 : 0.4) * w || cw > (spitz ? 1.2 : 2.3) * w || len(sub(X1, at(i - g))) > 2.5 * w || len(sub(X2, at(i + g))) > 2.5 * w) continue;
    caps.push({ i0: i - g, i1: i + g, X1, X2 });
  }
  if (!caps.length) return P;
  // überlappende verwerfen, dann neu zusammensetzen: Innenpunkte des Endes durch die zwei Ecken ersetzen
  caps.sort((a, b) => a.i0 - b.i0);
  const inner = new Uint8Array(n), startAt = new Map();
  for (const c of caps) {
    let clash = false; for (let j = c.i0; j <= c.i1; j++) if (inner[((j % n) + n) % n] || startAt.has(((j % n) + n) % n)) { clash = true; break; }
    if (clash) continue;
    for (let j = c.i0 + 1; j < c.i1; j++) inner[((j % n) + n) % n] = 1;
    startAt.set(((c.i0 % n) + n) % n, c);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    if (inner[i]) continue;
    out.push(P[i]);
    const c = startAt.get(i); if (c) out.push(c.X1, c.X2);
  }
  return out;
}

/* Zusätzliche Ecken für feine Striche: zwei gerade Schenkel, die sich um ≥ 43° drehen – egal wie verschmiert die
   Stelle dazwischen ist (A-Spitze, V-Fuß, Innenecken). Bögen fallen raus, weil ihre Schenkel nicht gerade sind. */
function thinExtraCorners(at, n, f, closed, corners) {
  const kL = Math.max(3, Math.round(2.5 * f)), s = Math.max(8, Math.round(6 * f)), tolD = 0.3;
  const dev = (L, Q) => { let m = 0; for (const q of Q) { const d = Math.abs((q[0] - L[0][0]) * L[1][1] - (q[1] - L[0][1]) * L[1][0]); if (d > m) m = d; } return m; };
  const T = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i - kL - s < 0 || i + kL + s > n - 1)) continue;
    const A = [], B = []; for (let j = 0; j <= s; j++) { A.push(at(i - kL - j)); B.push(at(i + kL + j)); }
    const LA = lineFit(A), LB = lineFit(B);
    if (dev(LA, A) > tolD || dev(LB, B) > tolD) continue;
    const dA = norm(sub(at(i - kL), at(i - kL - s))), dB = norm(sub(at(i + kL + s), at(i + kL)));
    T[i] = Math.acos(Math.max(-1, Math.min(1, dot(dA, dB))));
  }
  const add = [];
  for (let i = 0; i < n; i++) {
    if (T[i] < 0.75) continue;
    let mx = true; for (let j = -kL; j <= kL && mx; j++) { if (!j) continue; const q = closed ? T[((i + j) % n + n) % n] : (T[i + j] || 0); if (q > T[i] || (q === T[i] && j < 0)) mx = false; }
    if (!mx) continue;
    let near = false; for (const c of corners) { const d = Math.abs(c - i); if (Math.min(d, closed ? n - d : d) <= 2 * kL) { near = true; break; } }
    if (!near) add.push(i);
  }
  return add;
}

/* Feine Schrift: Punkte der verschmierten Eckrundung nahe einer rekonstruierten Ecke nicht mitfitten */
function dropNearCorners(Q, r) {
  if (Q.length < 6) return Q;
  const a = Q[0], b = Q[Q.length - 1], keep = [a];
  for (let i = 1; i < Q.length - 1; i++) if (len(sub(Q[i], a)) >= r && len(sub(Q[i], b)) >= r) keep.push(Q[i]);
  keep.push(b);
  return keep.length >= 5 ? keep : Q;
}

export function fitLoop(arr, o, ops, pts) { return emitBez(fitLoopBez(arr, o), o, ops, pts); }
export function fitLoopBez(arr, o) {
  let P = resample(arr, 1);
  if (o.capW) { const Q = squareCaps(P, o.capW); if (Q !== P) { const f = []; for (const q of Q) f.push(q[0], q[1]); P = resample(f, 1); } }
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
      if (o.thin) { if (ang[i] < 0.96 && turn(i, 2 * k) > 1.45 * ang[i]) continue; }
      else if (o.precise && n >= 8 * k && ang[i] < 1.3 && turn(i, 2 * k) > 1.8 * ang[i]) continue;
      corners.push(i);
    }
  }
  if (o.thin && o.f && n >= 16 * o.f) { for (const c of thinExtraCorners(at, n, o.f, true, corners)) corners.push(c); corners.sort((a, b) => a - b); }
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
        // Ausnahme feine Schrift: Schenkel laufen spitz zusammen (A-Spitze, V-Fuß) statt parallel wie beim Strichende
        if (Math.acos(Math.max(-1, Math.min(1, dot(dA, dB)))) > 2.0 && !(o.thin && Math.abs(dA[0] * dB[1] - dA[1] * dB[0]) > 0.26)) continue;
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
      const th = o.thin && o.f, km = th ? 6 * k : 3 * k;
      const ja = Math.max(2, Math.min(km, Math.floor(gp / 2))), jb = Math.max(2, Math.min(km, Math.floor(gn / 2)));
      const j0a = th ? Math.min(Math.round(2 * o.f), Math.ceil(ja / 2)) : Math.min(k, Math.ceil(ja / 3)), j0b = th ? Math.min(Math.round(2 * o.f), Math.ceil(jb / 2)) : Math.min(k, Math.ceil(jb / 3));
      const A = [], B = []; for (let j = j0a; j <= ja; j++) A.push(at(i - j)); for (let j = j0b; j <= jb; j++) B.push(at(i + j));
      const X = A.length > 1 && B.length > 1 ? intersect(lineFit(A), lineFit(B)) : null;
      return X && len(sub(X, at(i))) < Math.min(th ? 2.2 * o.f : 2.5 * k, 0.45 * Math.min(gp, gn)) ? X : at(i);
    });
    const segs = [];
    for (let c = 0; c < corners.length; c++) {
      const i0 = corners[c], i1 = c + 1 < corners.length ? corners[c + 1] : corners[0] + n;
      const sk0 = cpFixed.has(corners[c]) ? cpFixed.get(corners[c]).after + k : 0, sk1 = cpFixed.has(corners[(c + 1) % corners.length]) ? cpFixed.get(corners[(c + 1) % corners.length]).before + k : 0;
      let Q = [cp[c]]; for (let i = i0 + 1 + sk0; i < i1 - sk1; i++) Q.push(at(i)); Q.push(cp[(c + 1) % corners.length]);
      if (o.thin && o.f) Q = dropNearCorners(Q, 2.2 * o.f);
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
  if (o.capW) { const Q = squareCaps(P, o.capW, false); if (Q !== P) { P.length = 0; P.push(Q[0]); for (let i = 1; i < Q.length; i++) { const a = Q[i - 1], b = Q[i], L = len(sub(b, a)); for (let t = 1; t < L; t += 1) P.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); P.push(b); } } }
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
    if (o.thin) { if (i - 2 * k >= 0 && i + 2 * k <= n - 1 && ang[i] < 0.96 && turn(i, 2 * k) > 1.45 * ang[i]) continue; }
    else if (o.precise && i - 2 * k >= 0 && i + 2 * k <= n - 1 && ang[i] < 1.3 && turn(i, 2 * k) > 1.8 * ang[i]) continue;
    corners.push(i);
  }
  if (o.thin && o.f) { for (const c of thinExtraCorners(i => P[Math.max(0, Math.min(n - 1, i))], n, o.f, false, corners)) corners.push(c); corners.sort((a, b) => a - b); }
  const idx = [0, ...corners, n - 1];
  const cp = idx.map((i, c) => {
    if (c === 0 || c === idx.length - 1) return P[i];
    const gp = i - idx[c - 1], gn = idx[c + 1] - i;
    const th = o.thin && o.f, km = th ? 6 * k : 3 * k;
    const ja = Math.max(2, Math.min(km, Math.floor(gp / 2))), jb = Math.max(2, Math.min(km, Math.floor(gn / 2)));
    const j0a = th ? Math.min(Math.round(2 * o.f), Math.ceil(ja / 2)) : Math.min(k, Math.ceil(ja / 3)), j0b = th ? Math.min(Math.round(2 * o.f), Math.ceil(jb / 2)) : Math.min(k, Math.ceil(jb / 3));
    const A = [], B = []; for (let j = j0a; j <= ja; j++) A.push(P[i - j]); for (let j = j0b; j <= jb; j++) B.push(P[i + j]);
    const X = A.length > 1 && B.length > 1 ? intersect(lineFit(A), lineFit(B)) : null;
    return X && len(sub(X, P[i])) < Math.min(th ? 2.2 * o.f : 2.5 * k, 0.45 * Math.min(gp, gn)) ? X : P[i];
  });
  const err2 = o.tol * o.tol, out = [];
  for (let c = 0; c + 1 < idx.length; c++) {
    let Q = [cp[c]]; for (let i = idx[c] + 1; i < idx[c + 1]; i++) Q.push(P[i]); Q.push(cp[c + 1]);
    if (o.thin && o.f) Q = dropNearCorners(Q, 2.2 * o.f);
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
/* Örtliche Strichstärke: Abstand zur nächsten fremden Fläche (Chamfer 3-4), dann Maximum im Umkreis R.
   Ergebnis ≈ Strichbreite an jedem Pixel (dünne Schrift klein, große Flächen ≥ 2R). lab: Uint8Array */
export function strokeWidthMap(lab, W, H, R) {
  const N = W * H, D = new Uint16Array(N), BIG = 65000;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = lab[i];
    D[i] = (x > 0 && lab[i - 1] !== v) || (x < W - 1 && lab[i + 1] !== v) || (y > 0 && lab[i - W] !== v) || (y < H - 1 && lab[i + W] !== v) ? 3 : BIG;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; let d = D[i];
    if (x > 0) d = Math.min(d, D[i - 1] + 3);
    if (y > 0) { d = Math.min(d, D[i - W] + 3); if (x > 0) d = Math.min(d, D[i - W - 1] + 4); if (x < W - 1) d = Math.min(d, D[i - W + 1] + 4); }
    D[i] = d;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; let d = D[i];
    if (x < W - 1) d = Math.min(d, D[i + 1] + 3);
    if (y < H - 1) { d = Math.min(d, D[i + W] + 3); if (x < W - 1) d = Math.min(d, D[i + W + 1] + 4); if (x > 0) d = Math.min(d, D[i + W - 1] + 4); }
    D[i] = d;
  }
  // Maximum je Fläche im Quadrat ±R (zeilen-, dann spaltenweise), nur innerhalb derselben Farbe
  const A = new Float32Array(N), B = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = lab[i]; let m = D[i];
    for (let d = 1; d <= R; d++) { if (x - d >= 0 && lab[i - d] === v && D[i - d] > m) m = D[i - d]; if (x + d < W && lab[i + d] === v && D[i + d] > m) m = D[i + d]; }
    A[i] = m;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = lab[i]; let m = A[i];
    for (let d = 1; d <= R; d++) { if (y - d >= 0 && lab[i - d * W] === v && A[i - d * W] > m) m = A[i - d * W]; if (y + d < H && lab[i + d * W] === v && A[i + d * W] > m) m = A[i + d * W]; }
    B[i] = 2 * m / 3 - 1;   // Chamfer-Einheiten → Pixel, Randpixel zählt halb
  }
  return B;
}
/* Optionen für feine Striche (Breite w in Arbeitspixeln): Eckenfenster und Glättung an die Strichbreite binden,
   sonst verschmelzen die zwei Ecken eines Strichendes zu einer Rundung oder Spitze */
export function thinOpts(o, w) {
  if (!(w > 0) || w >= 4 * o.k) return o;
  return Object.assign({}, o, {
    k: Math.max(2, Math.min(o.k, o.f ? Math.round(1.3 * o.f) : Math.round(0.33 * w))),
    cornerSmooth: Math.min(o.cornerSmooth || 1e9, 0.1 * w),
    smooth: Math.min(o.smooth, Math.max(0.5, 0.12 * w)),
    mergeLen: Math.min(o.mergeLen || 0, Math.round(1.5 * w)),
    corner: Math.min(o.corner, 50 * Math.PI / 180), thin: true, capW: o.precise && w >= 2.5 ? w : 0
  });
}
export function pctl(arr, p) { if (!arr.length) return 0; const a = Float32Array.from(arr).sort(); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; }

export function fitOptions(opts, thick) {
  return { corner: opts.corner * Math.PI / 180, tol: opts.tol, k: opts.k || 3, smooth: opts.precise ? Math.min(opts.smoothPts ?? 2, Math.max(0.8, 0.2 * thick)) : (opts.smoothPts ?? 2), precise: !!opts.precise, cornerSmooth: opts.cornerSmooth, mergeLen: opts.mergeLen || 0, arcTol: opts.arcTol || 1, ellFrac: opts.ellFrac || 0.04, lineTol: opts.lineTol || 0.6, snapTan: opts.snapTan || 0.02, snapMin: opts.snapMin || 8, f: opts.f || 0 };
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
  const SW = opts.precise && opts.thinR ? strokeWidthMap(mask, W, H, opts.thinR) : null;
  for (const L of loops) {
    // Fläche der Kontur (Krümel aus dem Weichzeichnen verwerfen)
    let a = 0; for (let i = 0, n = L.length / 2; i < n; i++) { const j = (i + 1) % n; a += L[2 * i] * L[2 * j + 1] - L[2 * j] * L[2 * i + 1]; }
    if (Math.abs(a / 2) < Math.max(1, opts.speck * 0.5)) continue;
    for (let i = 0; i < L.length; i++) L[i] -= pad - 0.5;
    let oL = o;
    if (SW) { const ws = []; for (let i = 0; i < L.length; i += 2) { const x = Math.min(W - 1, Math.max(0, L[i] | 0)), y = Math.min(H - 1, Math.max(0, L[i + 1] | 0)); let m = 1e9; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && SW[yy * W + xx] < m) m = SW[yy * W + xx]; } ws.push(m); } oL = thinOpts(o, pctl(ws, 0.3)); }
    fitLoop(L, oL, ops, pts);
  }
  return { ops, pts };
}
