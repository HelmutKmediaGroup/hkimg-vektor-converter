/* HKIMG Vektor-Converter – Methode „Angrenzend“ (wie Illustrator-Bildnachzeichner)
   Jede Farbe wird nur als ihre eigene, sichtbare Fläche ausgegeben – keine Farbe liegt unter einer anderen.
   Damit zwischen zwei Farben keine Lücke entsteht, wird jede gemeinsame Kante nur EINMAL berechnet
   und von beiden Flächen verwendet (eine Fläche vorwärts, die Nachbarfläche rückwärts).

   1. Farbkarte säubern (Krümel der Nachbarfarbe zuschlagen)
   2. Kanten zwischen Pixeln verschiedener Farbe sammeln, an Knotenpunkten (≥ 3 Farben) auftrennen
   3. Jedes Kantenstück subpixelgenau legen (Mischanteil aus den Originalfarben) und als Kurven anpassen
   4. Je Farbe die Kantenstücke zu geschlossenen Umrissen verketten
   Koordinaten: Pixelkanten-Raum der Arbeitsauflösung (Pixel x liegt zwischen x und x+1). */
import { fitLoopBez, fitOpenBez, emitBez, fitOptions, strokeWidthMap, thinOpts, pctl } from "./tracer.js";

const OUT = 255;

// Krümel (kleiner als minArea) der Nachbarfarbe mit der längsten gemeinsamen Grenze zuschlagen
function cleanLabels(L, W, H, minArea) {
  if (minArea < 2) return;
  const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N), part = [];
  for (let pass = 0; pass < 2; pass++) {
    seen.fill(0);
    for (let s = 0; s < N; s++) {
      if (seen[s]) continue;
      const v = L[s]; let sp = 0, border = false; part.length = 0; st[sp++] = s; seen[s] = 1;
      while (sp) {
        const i = st[--sp], x = i % W, y = (i - x) / W; part.push(i);
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border = true;
        if (x > 0 && !seen[i - 1] && L[i - 1] === v) { seen[i - 1] = 1; st[sp++] = i - 1; }
        if (x < W - 1 && !seen[i + 1] && L[i + 1] === v) { seen[i + 1] = 1; st[sp++] = i + 1; }
        if (y > 0 && !seen[i - W] && L[i - W] === v) { seen[i - W] = 1; st[sp++] = i - W; }
        if (y < H - 1 && !seen[i + W] && L[i + W] === v) { seen[i + W] = 1; st[sp++] = i + W; }
      }
      if (part.length >= minArea || (v === OUT && border)) continue;
      const cnt = new Map();
      for (const i of part) {
        const x = i % W;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i >= W ? i - W : -1, i < N - W ? i + W : -1]) {
          if (j < 0) continue; const u = L[j]; if (u !== v) cnt.set(u, (cnt.get(u) || 0) + 1);
        }
      }
      let best = -1, bc = 0; for (const [u, c] of cnt) if (c > bc) { bc = c; best = u; }
      if (best >= 0) for (const i of part) L[i] = best;
    }
  }
}

/* Dünne Säume auflösen: schmale Teilflächen einer Farbe, deren Originalfarbe eigentlich eine Mischung
   der Nachbarn ist (Kantenglättung zwischen Schwarz und Weiß wird sonst z. B. zur grünen Haarlinie).
   Im gestapelten Modus lagen solche Säume unsichtbar unter der oberen Farbe – beim Aussparen nicht mehr. */
export function dissolveSlivers(L, W, H, maxThick, pal, rgbAt, outRgb) {
  const N = W * H, seen = new Uint8Array(N), st = new Int32Array(N), part = [];
  const pc = v => v === OUT ? outRgb : pal[v];
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  let changed = 0;
  for (let s = 0; s < N; s++) {
    if (seen[s] || L[s] === OUT) continue;
    const v = L[s]; let sp = 0, perim = 0; part.length = 0; st[sp++] = s; seen[s] = 1;
    const nb = new Set(); let mr = 0, mg = 0, mb = 0;
    while (sp) {
      const i = st[--sp], x = i % W, y = (i - x) / W; part.push(i);
      const c = rgbAt(i); mr += c[0]; mg += c[1]; mb += c[2];
      let edge = false;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
        if (j < 0) { edge = true; continue; }
        const u = L[j];
        if (u === v) { if (!seen[j]) { seen[j] = 1; st[sp++] = j; } }
        else { edge = true; nb.add(u); }
      }
      if (edge) perim++;
    }
    if (part.length > 4 && part.length / perim > maxThick) continue;     // nicht dünn
    if (nb.size < 1) continue;
    const n = part.length, m = [mr / n, mg / n, mb / n];
    // liegt die mittlere Originalfarbe näher an einer Mischung zweier Nachbarn als an der eigenen Farbe?
    const own = d2(m, pc(v));
    const ends = [...nb].filter(u => u !== OUT || outRgb).map(pc);
    // Transparente Seite ohne bekannte Farbe: Kantenglättung lief meist gegen Weiß oder Schwarz
    if (!outRgb && nb.has(OUT)) ends.push([255, 255, 255], [0, 0, 0]);
    let blend = Infinity;
    for (let a = 0; a < ends.length; a++) for (let b = a; b < ends.length; b++) {
      const A = ends[a], B = ends[b], D = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], dd = D[0] ** 2 + D[1] ** 2 + D[2] ** 2;
      let t = dd ? ((m[0] - A[0]) * D[0] + (m[1] - A[1]) * D[1] + (m[2] - A[2]) * D[2]) / dd : 0; t = Math.max(0, Math.min(1, t));
      blend = Math.min(blend, d2(m, [A[0] + t * D[0], A[1] + t * D[1], A[2] + t * D[2]]));
    }
    // Krümel am transparenten Rand: dort gibt es keine Gegenfarbe, also reicht „klein und dünn“
    const crumb = !outRgb && nb.has(OUT) && nb.size > 1 && n < (5 * maxThick) ** 2;
    if (!crumb && !(blend + 150 < own)) continue;
    // von außen nach innen der passendsten Nachbarfarbe zuschlagen
    const inPart = new Set(part); let left = part.slice(), guard = 0;
    while (left.length && guard++ < 64) {
      const next = [], set = [];
      for (const i of left) {
        const x = i % W, y = (i - x) / W, c = rgbAt(i); let best = -1, bd = Infinity;
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
          if (j < 0 || inPart.has(j)) continue; const u = L[j]; if (u === OUT && !outRgb) continue;
          const dd = d2(c, pc(u)); if (dd < bd) { bd = dd; best = u; }
        }
        if (best === -1) next.push(i); else set.push([i, best]);
      }
      for (const [i, u] of set) { L[i] = u; inPart.delete(i); }
      if (!set.length) break;
      left = next;
    }
    changed++;
  }
  return changed;
}

/* frac(j, A, B): Anteil der Farbe A im Pixel j an der Grenze A|B (0…1), aus den Originalfarben */
export function planarTrace(labels, W, H, nColors, opts, frac, search, sliver, fieldFor) {
  const L = labels;   // Werte 0…nColors-1 oder 255
  if (sliver) for (let p = 0; p < 2; p++) if (!dissolveSlivers(L, W, H, sliver.maxThick, sliver.pal, sliver.rgbAt, sliver.outRgb)) break;
  cleanLabels(L, W, H, opts.speck);
  const lab = (x, y) => x < 0 || y < 0 || x >= W || y >= H ? OUT : L[y * W + x];

  // Mittlere Strichstärke je Farbe (begrenzt die Glättung, sonst werden Strichenden spitz)
  const area = new Float64Array(nColors), bd = new Float64Array(nColors);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = L[y * W + x]; if (v === OUT) continue; area[v]++;
    if (lab(x - 1, y) !== v || lab(x + 1, y) !== v || lab(x, y - 1) !== v || lab(x, y + 1) !== v) bd[v]++;
  }
  const thick = v => v === OUT || !bd[v] ? 1e9 : 2 * area[v] / bd[v];

  // Kanten zwischen Pixeln: waagerecht h(cx,cy) von Ecke (cx,cy) nach (cx+1,cy) trennt Pixel (cx,cy-1) oben und (cx,cy) unten;
  // senkrecht v(cx,cy) von (cx,cy) nach (cx,cy+1) trennt (cx-1,cy) links und (cx,cy) rechts.
  const CW = W + 1, CH = H + 1;
  const hE = new Uint8Array(CW * CH), vE = new Uint8Array(CW * CH);
  for (let cy = 0; cy <= H; cy++) for (let cx = 0; cx < W; cx++) if (lab(cx, cy - 1) !== lab(cx, cy)) hE[cy * CW + cx] = 1;
  for (let cy = 0; cy < H; cy++) for (let cx = 0; cx <= W; cx++) if (lab(cx - 1, cy) !== lab(cx, cy)) vE[cy * CW + cx] = 1;
  // Grad je Ecke; Knoten = 3 oder 4 Kanten
  const deg = c => { const cx = c % CW, cy = (c - cx) / CW; return (hE[c] ? 1 : 0) + (cx > 0 && hE[c - 1] ? 1 : 0) + (vE[c] ? 1 : 0) + (cy > 0 && vE[c - CW] ? 1 : 0); };
  const isNode = c => deg(c) > 2;

  // Kante aus Ecke c in Richtung d (0 rechts, 1 runter, 2 links, 3 hoch) vorhanden?
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const has = (c, d) => { const cx = c % CW, cy = (c - cx) / CW; if (d === 0) return cx < W && hE[c]; if (d === 2) return cx > 0 && hE[c - 1]; if (d === 1) return cy < H && vE[c]; return cy > 0 && vE[c - CW]; };
  const eid = (c, d) => d === 0 ? c * 2 : d === 2 ? (c - 1) * 2 : d === 1 ? c * 2 + 1 : (c - CW) * 2 + 1;
  const used = new Uint8Array(CW * CH * 2);
  // Seite A eines Kantenschritts in Richtung d (Bildschirmkoordinaten, y nach unten): Pixel „links“ in Laufrichtung
  const sidePix = (c, d) => {
    const cx = c % CW, cy = (c - cx) / CW;
    if (d === 0) return [cx, cy - 1, cx, cy];          // nach rechts: A oben, B unten
    if (d === 2) return [cx - 1, cy, cx - 1, cy - 1];  // nach links: A unten, B oben
    if (d === 1) return [cx, cy, cx - 1, cy];          // nach unten: A rechts, B links
    return [cx - 1, cy - 1, cx, cy - 1];               // nach oben: A links, B rechts
  };

  // Kantenstücke (Ketten) sammeln
  const chains = [];
  const walk = (c0, d0) => {
    // folgt der Grenze ab Ecke c0 in Richtung d0, bis Knoten oder Rückkehr
    const cr = [], [ax, ay, bx, by] = sidePix(c0, d0), A = lab(ax, ay), B = lab(bx, by);
    let c = c0, d = d0;
    for (;;) {
      used[eid(c, d)] = 1; cr.push(c, d);
      const n = c + DX[d] + DY[d] * CW;
      if (n === c0) return { cr, A, B, closed: true, end: n };
      if (isNode(n)) return { cr, A, B, closed: false, end: n };
      // einzige weitere Kante an dieser Ecke (Grad 2)
      let nd = -1;
      for (let q = 0; q < 4; q++) { if (q === ((d + 2) & 3)) continue; if (has(n, q)) { nd = q; break; } }
      if (nd < 0 || used[eid(n, nd)]) return { cr, A, B, closed: false, end: n };
      c = n; d = nd;
    }
  };
  // zuerst alle Ketten, die an Knoten beginnen
  for (let c = 0; c < CW * CH; c++) {
    if (!isNode(c)) continue;
    for (let d = 0; d < 4; d++) if (has(c, d) && !used[eid(c, d)]) chains.push(walk(c, d));
  }
  // übrig: geschlossene Ringe ohne Knoten
  for (let c = 0; c < CW * CH; c++) for (const d of [0, 1]) if (has(c, d) && !used[eid(c, d)]) chains.push(walk(c, d));

  // Subpixel-Lage je Kantenschritt: entlang der Normalen den 50-%-Übergang suchen
  const R = Math.max(1, search | 0);
  const pointOf = (c, d, A, B) => {
    const cx = c % CW, cy = (c - cx) / CW, mx = cx + DX[d] * 0.5, my = cy + DY[d] * 0.5;
    const [ax, ay, bx, by] = sidePix(c, d), nx = ax - bx, ny = ay - by;        // Normale von B nach A
    const val = s => { // s: Pixelschritte, +k = A-Seite (k=0 ist Pixel A), −k−1 = B-Seite
      const px = s >= 0 ? ax + nx * s : bx + nx * (s + 1), py = s >= 0 ? ay + ny * s : by + ny * (s + 1);
      if (px < 0 || py < 0 || px >= W || py >= H) return A === OUT ? 1 : B === OUT ? 0 : null;
      // entlang der Kante 1-2-1 mitteln: dämpft JPEG-Rauschen, ohne die Kante zu verschieben
      let v = 2 * frac(py * W + px, A, B), w = 2;
      for (const k of [-1, 1]) {
        const qx = px - ny * k, qy = py + nx * k;
        if (qx >= 0 && qy >= 0 && qx < W && qy < H) { v += frac(qy * W + qx, A, B); w++; }
      }
      return v / w;
    };
    let lo = -1, hi = 0, vlo = val(-1), vhi = val(0);
    if (vlo === null || vhi === null) return [mx, my];
    let steps = 0;
    while (!(vlo <= 0.5 && vhi >= 0.5) && steps < R) {
      steps++;
      if (vlo > 0.5 && vhi > 0.5) { hi = lo; vhi = vlo; lo--; vlo = val(lo); }
      else if (vlo < 0.5 && vhi < 0.5) { lo = hi; vlo = vhi; hi++; vhi = val(hi); }
      else break;
      if (vlo === null || vhi === null) return [mx, my];
    }
    if (!(vlo <= 0.5 && vhi >= 0.5) || vhi - vlo < 1e-6) return [mx, my];
    // Pixelmitten liegen bei s+0.5 (Abstand zur Kante); lineare Interpolation
    const t = (0.5 - vlo) / (vhi - vlo), s = lo + 0.5 + t;
    return [mx + nx * s, my + ny * s];
  };

  // Lage je Kantenschritt. Mit fieldFor: aus dem weichgezeichneten Kantenfeld der höheren Farbe
  // (dieselbe Lage wie beim bewährten Einzelnachzeichnen), sonst aus den Mischanteilen (frac).
  const P = chains.map(ch => new Float64Array(ch.cr.length));
  if (fieldFor) {
    const hiOf = ch => (ch.A === OUT ? -1 : ch.A) > (ch.B === OUT ? -1 : ch.B) ? ch.A : ch.B;
    const byHi = new Map();
    chains.forEach((ch, k) => { const h = hiOf(ch); if (!byHi.has(h)) byHi.set(h, []); byHi.get(h).push(k); });
    for (const [h, list] of byHi) {
      const smp = fieldFor(h);     // smp(x, y) → 0…1, 1 = innen (Farbe h und höher); x/y Pixelindizes
      for (const k of list) {
        const ch = chains[k], hA = ch.A === h, out = P[k];
        for (let i = 0; i < ch.cr.length; i += 2) {
          const c = ch.cr[i], d = ch.cr[i + 1], cx = c % CW, cy = (c - cx) / CW, mx = cx + DX[d] * 0.5, my = cy + DY[d] * 0.5;
          const [ax, ay, bx, by] = sidePix(c, d), nx = ax - bx, ny = ay - by;
          const val = s => {
            const px = s >= 0 ? ax + nx * s : bx + nx * (s + 1), py = s >= 0 ? ay + ny * s : by + ny * (s + 1);
            const v = smp(px, py); return hA ? v : 1 - v;
          };
          let lo = -1, hi = 0, vlo = val(-1), vhi = val(0), steps = 0;
          while (!(vlo <= 0.5 && vhi >= 0.5) && steps++ < R) {
            if (vlo > 0.5 && vhi > 0.5) { hi = lo; vhi = vlo; lo--; vlo = val(lo); }
            else if (vlo < 0.5 && vhi < 0.5) { lo = hi; vlo = vhi; hi++; vhi = val(hi); }
            else break;
          }
          let px = mx, py = my;
          if (vlo <= 0.5 && vhi >= 0.5 && vhi - vlo > 1e-6) { const s = lo + 0.5 + (0.5 - vlo) / (vhi - vlo); px = mx + nx * s; py = my + ny * s; }
          out[i] = px; out[i + 1] = py;
        }
      }
    }
  } else {
    chains.forEach((ch, k) => { for (let i = 0; i < ch.cr.length; i += 2) { const p = pointOf(ch.cr[i], ch.cr[i + 1], ch.A, ch.B); P[k][i] = p[0]; P[k][i + 1] = p[1]; } });
  }

  // Ketten in Kurven umwandeln (eine Anpassung je Kante, von beiden Flächen genutzt)
  const SW = opts.precise && opts.thinR ? strokeWidthMap(L, W, H, opts.thinR) : null;
  chains.forEach((ch, k) => {
    let o = fitOptions(opts, Math.min(thick(ch.A), thick(ch.B)));
    if (SW) {
      const ws = [];
      for (let i = 0; i < ch.cr.length; i += 2) {
        const [ax, ay, bx, by] = sidePix(ch.cr[i], ch.cr[i + 1]);
        const wa = ax >= 0 && ay >= 0 && ax < W && ay < H && L[ay * W + ax] !== OUT ? SW[ay * W + ax] : 1e9;
        const wb = bx >= 0 && by >= 0 && bx < W && by < H && L[by * W + bx] !== OUT ? SW[by * W + bx] : 1e9;
        ws.push(Math.min(wa, wb));
      }
      o = thinOpts(o, pctl(ws, 0.3));
    }
    const pts = [];
    const c0 = ch.cr[0];
    if (!ch.closed) pts.push(c0 % CW, (c0 - c0 % CW) / CW);
    for (let i = 0; i < ch.cr.length; i += 2) pts.push(P[k][i], P[k][i + 1]);
    if (!ch.closed) { const e = ch.end; pts.push(e % CW, (e - e % CW) / CW); }
    ch.start = c0;
    ch.bez = ch.closed ? fitLoopBez(pts, o) : fitOpenBez(pts, o);
    if (ch.closed && ch.bez.length) { ch.start = ch.end = -1; }
    ch.d0 = ch.cr[1]; ch.d1 = ch.cr[ch.cr.length - 1];
  });

  // Je Farbe Umrisse verketten: Seite A = vorwärts, Seite B = rückwärts
  const revBez = bs => bs.slice().reverse().map(b => Object.assign([b[3], b[2], b[1], b[0]], { line: b.line }));
  const out = [];
  const oEmit = fitOptions(opts, 1e9);
  for (let v = 0; v < nColors; v++) {
    const ops = [], pts = [];
    const halves = [];
    chains.forEach((ch, i) => {
      if (!ch.bez || !ch.bez.length) return;
      if (ch.A === v) halves.push({ i, fwd: true, from: ch.start, to: ch.end, dIn: ch.d0, dOut: ch.d1 });
      else if (ch.B === v) halves.push({ i, fwd: false, from: ch.end, to: ch.start, dIn: (ch.d1 + 2) & 3, dOut: (ch.d0 + 2) & 3 });
    });
    const byStart = new Map();
    for (const h of halves) { if (h.from < 0) continue; if (!byStart.has(h.from)) byStart.set(h.from, []); byStart.get(h.from).push(h); }
    const done = new Set();
    for (const h0 of halves) {
      if (done.has(h0)) continue;
      const seq = []; let h = h0, guard = 0;
      while (h && !done.has(h) && guard++ < 1e6) {
        done.add(h); seq.push(h);
        if (h.to < 0 || h.to === h0.from) break;
        const cand = (byStart.get(h.to) || []).filter(x => !done.has(x) || x === h0);
        if (!cand.length) break;
        // an Doppelpunkten derselben Farbe: zuerst zur Flächenseite abbiegen, dann geradeaus, dann weg
        const pref = [(h.dOut + 3) & 3, h.dOut, (h.dOut + 1) & 3];
        cand.sort((a, b) => pref.indexOf(a.dIn) - pref.indexOf(b.dIn));
        h = cand[0] === h0 ? null : cand[0];
      }
      let first = true;
      for (const s of seq) {
        const bs = s.fwd ? chains[s.i].bez : revBez(chains[s.i].bez);
        emitBez(bs, oEmit, ops, pts, false, first); first = false;
      }
      if (seq.length) ops.push(3);
    }
    out.push({ ops, pts });
  }
  return out;
}
