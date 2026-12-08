// HKIMG Vektor-Converter – Text finden, Schrift bestimmen, Buchstaben als echte Schriftumrisse
import { CHARS, CELLS, GR, GC, flatten, rasterize, inkBox, descriptor, capOf } from "./fontmatch.js";

const OUT = 255;

/* ---------- 1. Text finden: Zusammenhangsflächen je Farbe → Zeilen → Zeichengruppen ---------- */
export function findText(NL, W, H, NS) {
  const N = W * H, cid = new Int32Array(N).fill(-1), comps = [], st = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (cid[s] >= 0 || NL[s] === OUT) continue;
    const lab = NL[s], id = comps.length; let sp = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, n = 0;
    st[sp++] = s; cid[s] = id;
    while (sp) {
      const i = st[--sp], x = i % W, y = (i - x) / W;
      // Rahmen nur aus kräftigen Pixeln (NS), schwache halten nur den Zusammenhang
      if (!NS || NS[i] === lab) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if ((!dx && !dy) || xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const j = yy * W + xx; if (cid[j] < 0 && NL[j] === lab) { cid[j] = id; st[sp++] = j; }
      }
    }
    if (!n) { x0 = y0 = 0; x1 = y1 = -1; }
    comps.push({ id, lab, x0, y0, x1: x1 + 1, y1: y1 + 1, n });
  }
  const glyphLike = c => { const h = c.y1 - c.y0, w = c.x1 - c.x0; return h >= 7 && h <= 0.5 * H && w <= 4 * h && c.n >= 12 && c.n / (w * h) > 0.06; };
  const cand = comps.filter(glyphLike).sort((a, b) => a.x0 - b.x0);
  if (cand.length > 4000) return { lines: [], cid, comps };
  // Zeilen: gleiche Farbe, senkrecht überlappend, ähnliche Höhe, nicht zu weit auseinander
  const par = cand.map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  let maxH = 0; for (const c of cand) maxH = Math.max(maxH, c.y1 - c.y0);
  for (let i = 0; i < cand.length; i++) {
    const a = cand[i], ha = a.y1 - a.y0;
    for (let j = i + 1; j < cand.length; j++) {
      const b = cand[j]; if (b.x0 - a.x1 > 1.7 * maxH) break;
      if (a.lab !== b.lab) continue;
      const hb = b.y1 - b.y0, ov = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (ov < 0.5 * Math.min(ha, hb) || Math.max(ha, hb) > 2.6 * Math.min(ha, hb)) continue;
      if (b.x0 - a.x1 > 1.6 * Math.max(ha, hb)) continue;
      par[find(i)] = find(j);
    }
  }
  const groupsOf = new Map(); cand.forEach((c, i) => { const r = find(i); if (!groupsOf.has(r)) groupsOf.set(r, []); groupsOf.get(r).push(c); });
  const lines = [];
  // Teile ohne Zeile (Punkte, Satzzeichen – auch große i-Punkte) für die Zuordnung sammeln
  const inLine = new Set(); for (const cs of groupsOf.values()) if (cs.length >= 3) for (const c of cs) inLine.add(c.id);
  const small = comps.filter(c => !inLine.has(c.id) && c.n >= 3 && (c.y1 - c.y0) < 0.5 * H);
  for (const cs of groupsOf.values()) {
    if (cs.length < 3) continue;
    cs.sort((a, b) => a.x0 - b.x0);
    // Gruppen: stark waagerecht überlappende Teile zusammen (gebrochene Zeichen)
    const groups = [];
    for (const c of cs) {
      const g = groups[groups.length - 1];
      if (g && Math.min(g.x1, c.x1) - Math.max(g.x0, c.x0) > 0.6 * Math.min(g.x1 - g.x0, c.x1 - c.x0)) { g.comps.push(c.id); g.x0 = Math.min(g.x0, c.x0); g.x1 = Math.max(g.x1, c.x1); g.y0 = Math.min(g.y0, c.y0); g.y1 = Math.max(g.y1, c.y1); }
      else groups.push({ comps: [c.id], x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1 });
    }
    // Grundlinie: Median der Unterkanten, dann Mittel der nahen
    const hs = groups.map(g => g.y1 - g.y0).sort((a, b) => a - b), medH = hs[hs.length >> 1];
    const bs = groups.map(g => g.y1).sort((a, b) => a - b); let base = bs[bs.length >> 1];
    const near = groups.filter(g => Math.abs(g.y1 - base) <= 0.12 * medH); if (near.length) base = near.reduce((s, g) => s + g.y1, 0) / near.length;
    const hts = groups.map(g => base - g.y0).sort((a, b) => a - b);
    const cap = hts[Math.min(hts.length - 1, Math.floor(hts.length * 0.75))];
    const uniform = hts[hts.length - 1] < 1.15 * hts[0];
    const lab = cs[0].lab, x0 = groups[0].x0, x1 = groups[groups.length - 1].x1;
    // Punkte (i, j, Umlaute) und Satzzeichen zuordnen
    for (const s of small) {
      if (s.lab !== lab || s.x1 < x0 - cap || s.x0 > x1 + cap) continue;
      if (s.y0 < base - 1.5 * cap || s.y1 > base + 0.5 * cap) continue;
      const mx = (s.x0 + s.x1) / 2;
      const host = groups.find(g => mx >= g.x0 - 0.1 * cap && mx <= g.x1 + 0.1 * cap && s.y1 <= g.y0 + 0.15 * cap);
      if (host) { host.comps.push(s.id); host.y0 = Math.min(host.y0, s.y0); host.x0 = Math.min(host.x0, s.x0); host.x1 = Math.max(host.x1, s.x1); s.used = true; }
    }
    // Satzzeichen (Bindestrich, Punkt, Komma) als eigene Zeichen
    for (const s of small) {
      if (s.used || s.lab !== lab || s.x1 < x0 || s.x0 > x1 || s.n < 4) continue;
      if (s.y0 < base - 0.8 * cap || s.y1 > base + 0.35 * cap || (s.y1 - s.y0) > 0.6 * cap) continue;
      if (groups.some(g => s.x0 < g.x1 && s.x1 > g.x0)) continue;
      groups.push({ comps: [s.id], x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, punct: true }); s.used = true;
    }
    groups.sort((a, b) => a.x0 - b.x0);
    lines.push({ lab, base, cap, uniform, groups, x0, x1 });
  }
  return { lines, cid, comps };
}

/* ---------- Bildausschnitt einer Gruppe (weiche Abdeckung aus dem Kantenfeld) ---------- */
function groupCanvas(g, line, cid, W, H, F, NL) {
  const m = Math.ceil(0.7 * line.cap) + 3;
  const ox = Math.max(0, Math.floor(g.x0 - m)), oy = Math.max(0, Math.floor(Math.min(g.y0, line.base - 1.35 * line.cap) - 3));
  const ex = Math.min(W, Math.ceil(g.x1 + m)), ey = Math.min(H, Math.ceil(Math.max(g.y1, line.base + 0.45 * line.cap) + 3));
  const w = ex - ox, h = ey - oy, cov = new Float32Array(w * h), own = new Uint8Array(w * h), set = new Set(g.comps);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const j = (y + oy) * W + x + ox; if (set.has(cid[j]) && (!NL || NL[j] === line.lab)) own[y * w + x] = 1; }
  // weich: Feldwert in den eigenen Pixeln und 1 Pixel darum
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let near = own[y * w + x];
    if (!near) for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h && own[yy * w + xx]) { near = 1; break; } }
    if (!near) continue;
    cov[y * w + x] = F ? F(x + ox, y + oy) : own[y * w + x];
  }
  return { ox, oy, w, h, cov, own, n: own.reduce((a, b) => a + b, 0) };
}

// Überdeckung der harten Konturen (50-%-Schwelle): der weiche Rand des Originals soll die Wertung nicht drücken
const PC = new WeakMap();
function polyOf(font, g, capU) { let m = PC.get(font); if (!m) PC.set(font, m = new Map()); let p = m.get(g.id); if (!p) m.set(g.id, p = flatten(g.path.commands, capU / 250)); return p; }
let buf = new Float32Array(1 << 16);
// mittlere Randabweichung in Pixeln: Fläche der Abweichung / Länge der Kontur im Bild
function devOf(a, b, w, h) {
  let diff = 0, per = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, A = a[i] > 0.5, B = b[i] > 0.5; if (A !== B) diff++;
    if (B && ((x > 0 && !(b[i - 1] > 0.5)) || (x < w - 1 && !(b[i + 1] > 0.5)) || (y > 0 && !(b[i - w] > 0.5)) || (y < h - 1 && !(b[i + w] > 0.5)))) per++;
  }
  return per ? diff / per : 9;
}
function iou(a, b, n) { let mi = 0, ma = 0; for (let i = 0; i < n; i++) { const x = a[i] > 0.5, y = b[i] > 0.5; if (x && y) mi++; if (x || y) ma++; } return ma ? mi / ma : 0; }

/* ---------- 2. Schrift bestimmen ---------- */
// lib: { styles:[{key,name,family,weight,italic,src}], desc: Uint8Array(nStyles*nChars*CELLS), present: Uint8Array(nStyles*nChars) }
// getFont(style) → Promise<fontkit-Font>
export async function matchText(found, W, H, fieldFor, lib, getFont, opts = {}) {
  const NC = CHARS.length, results = [];
  const lines = found.lines.slice(0, 16);
  // grobe Fingerabdrücke (2×2 Zellen) für die schnelle Vorauswahl
  const CG = (GR / 2) * (GC / 2);
  const coarse = (d, o, out, oo) => { for (let r = 0; r < GR / 2; r++) for (let c = 0; c < GC / 2; c++) { const a = o + 2 * r * GC + 2 * c; out[oo + r * (GC / 2) + c] = d[a] + d[a + 1] + d[a + GC] + d[a + GC + 1]; } };
  if (!lib.coarse) { lib.coarse = new Uint8Array(lib.styles.length * NC * CG); for (let s = 0; s < lib.styles.length * NC; s++) coarse(lib.desc, s * CELLS, lib.coarse, s * CG); }
  const T = { short: 0, verify: 0, load: 0 };
  let maxC = 0; for (const l of lines) for (const g of l.groups) maxC = Math.max(maxC, (g.x1 - g.x0 + 2 * l.cap + 8) * (g.y1 - g.y0 + 2 * l.cap + 8)); if (buf.length < maxC * 2) buf = new Float32Array(maxC * 2);
  for (const line of lines) {
    const groups = line.groups.slice(0, 48);
    const F = fieldFor(line.lab);
    const canv = groups.map(g => groupCanvas(g, line, found.cid, W, H, F, opts.NL));
    // Versalhöhe: bei gleich hohen Zeichen auch „nur Kleinbuchstaben“ prüfen
    // Oberlängen sind oft höher als Versalien: bei gemischter Schreibung auch kleinere Versalhöhen prüfen
    const caps = line.uniform ? [line.cap, line.cap / 0.72] : [line.cap, line.cap * 0.9, line.cap * 0.82];
    let best = null; const hyp = [];
    for (const cap of caps) {
      const D = canv.map(c => { const ib = inkBox(c.cov, c.w, c.h); return descriptor(c.cov, c.w, c.h, line.base - c.oy, cap, ib ? (ib.x0 + ib.x1) / 2 : c.w / 2); });
      const DC = new Uint8Array(D.length * CG); D.forEach((d, i) => coarse(d, 0, DC, i * CG));
      // Vorauswahl: Summe der besten Zeichenabstände je Schrift
      let t0 = performance.now();
      const sc = [];
      const styles = opts.force ? lib.styles.map((s, i) => [s, i]).filter(([s]) => s.key === opts.force) : lib.styles.map((s, i) => [s, i]);
      for (const [, si] of styles) {
        let tot = 0;
        for (let g = 0; g < DC.length / CG; g++) {
          let m = 1e9;
          for (let c = 0; c < NC; c++) {
            if (!lib.present[si * NC + c]) continue;
            const o = (si * NC + c) * CG; let s = 0;
            for (let k = 0; k < CG; k++) { const v = lib.coarse[o + k] - DC[g * CG + k]; s += v < 0 ? -v : v; if (s >= m) break; }
            if (s < m) m = s;
          }
          tot += m;
        }
        sc.push([tot, si]);
      }
      sc.sort((a, b) => a[0] - b[0]);
      const short = sc.slice(0, 100).map(([, si]) => {
        // feiner Abstand und beste 3 Zeichen je Gruppe
        let tot = 0; const top = [];
        D.forEach(d => {
          const cs = [];
          for (let c = 0; c < NC; c++) { if (!lib.present[si * NC + c]) continue; let s = 0; const o = (si * NC + c) * CELLS; for (let k = 0; k < CELLS; k++) { const v = lib.desc[o + k] - d[k]; s += v < 0 ? -v : v; } cs.push([s, c]); }
          cs.sort((a, b) => a[0] - b[0]); tot += cs.length ? cs[0][0] : 1e4; top.push(cs.slice(0, 3).map(x => x[1]));
        });
        return { si, tot, top };
      }).sort((a, b) => a.tot - b.tot).slice(0, opts.k || 10);
      hyp.push({ cap, short, per: short.length ? short[0].tot / D.length : 1e9 });
      if (opts.dbg) { const ci = sc.findIndex(([, si]) => lib.styles[si].key === opts.dbg); (T.dbg ||= []).push([Math.round(cap), 'coarse-rank', ci, 'of', sc.length, 'fine', short.findIndex(c => lib.styles[c.si].key === opts.dbg), short.map(c => lib.styles[c.si].name + ':' + Math.round(c.tot / D.length))]); }
      T.short += performance.now() - t0;
    }
    hyp.sort((x, y) => x.per - y.per);
    const H0 = hyp[0];
    // Logo-Lettering statt Schrift: nichts passt annähernd → Zeile nicht prüfen
    if (!H0 || (H0.per > 110 && !opts.force)) continue;
    // Abstände verschiedener Versalhöhen sind nicht vergleichbar: jede Annahme mit ihren besten Kandidaten echt prüfen
    for (const { cap, short: sh0, per } of hyp.filter(h => h.per <= 110 || opts.force)) {
      const short = opts.force ? sh0 : sh0.filter(c => c.tot / canv.length <= per * 1.6).slice(0, hyp.length > 1 ? 4 : 6);
      let t0 = performance.now();
      // Feinprüfung mit echten Umrissen
      for (const cand of short) {
        const st = lib.styles[cand.si];
        const tl = performance.now(); let font; try { font = await getFont(st); } catch (e) { continue; } T.load += performance.now() - tl;
        if (!font) continue;
        const capU = capOf(font);
        const evalAt = (s, chooseTop) => {
          let sum = 0, wsum = 0; const det = [];
          canv.forEach((c, gi) => {
            let bestG = { v: -1 };
            const chars = chooseTop ? cand.top[gi].slice(0, 1) : cand.top[gi];
            for (const ci of chars) {
              const g = font.glyphForCodePoint(CHARS[ci]); if (!g || !g.id) continue;
              const bb = g.bbox; const polys = polyOf(font, g, capU);
              const ib = inkBox(c.cov, c.w, c.h); if (!ib) continue;
              const cx = (ib.x0 + ib.x1) / 2, base = line.base - c.oy;
              const shifts = chooseTop ? [[0, 0]] : [[0, 0], [-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]];
              for (const [dx, dy] of shifts) {
                const tx = cx - (bb.minX + bb.maxX) / 2 * s + dx, ty = base + dy;
                buf.fill(0, 0, c.w * c.h); const r = rasterize(polys, s, tx, ty, c.w, c.h, buf);
                const v = iou(r, c.cov, c.w * c.h);
                if (v > bestG.v) bestG = { v, ci, tx: tx + c.ox, ty: ty + c.oy, dev: chooseTop ? 0 : devOf(r, c.cov, c.w, c.h) };
              }
            }
            det.push(bestG);
            if (bestG.v >= 0) { sum += bestG.v * c.n; wsum += c.n; }
          });
          return { score: wsum ? sum / wsum : 0, det };
        };
        const s0 = cap / capU;
        let bs = s0, bv = -1;
        for (const f of [0.9, 0.94, 0.97, 1, 1.03, 1.06, 1.1]) { const r = evalAt(s0 * f, true); if (r.score > bv) { bv = r.score; bs = s0 * f; } }
        for (const f of [0.985, 1.015]) { const r = evalAt(bs * f, true); if (r.score > bv) { bv = r.score; bs = bs * f; } }
        const fin = evalAt(bs, false);
        // bei Gleichstand (< 1 Punkt) die verbreitetere Schrift nennen (z. B. Roboto statt der Kopie Heebo)
        if (!best || fin.score > best.score + 0.01 || (fin.score > best.score - 0.01 && (st.pop ?? 999) < (best.style.pop ?? 999))) best = { score: fin.score, det: fin.det, s: bs, style: st, font, si: cand.si, alt: [] };
        (best.altAll ||= []).push([fin.score, st]);
      }
      T.verify += performance.now() - t0;
    }
    if (!best) continue;
    // Berührende Buchstaben (enge Laufweite, z. B. „ft“): an der dünnsten Stelle trennen und einzeln prüfen
    splitTouching(best, canv, line, lib);
    mergeBroken(best, canv, line, lib, found.cid, W, H, F, opts.NL);
    if (best.det.some(d => d.parts)) { let s = 0, w = 0; best.det.forEach((d, i) => { if (d.v >= 0) { s += d.v * canv[i].n; w += canv[i].n; } }); best.score = w ? s / w : best.score; }
    const alts = (best.altAll || []).sort((a, b) => b[0] - a[0]).filter(([, s]) => s !== best.style).slice(0, 4).map(([v, s]) => ({ key: s.key, name: s.name, score: Math.round(v * 100) }));
    const other = (best.altAll || []).filter(([, s]) => s.family !== best.style.family).sort((a, b) => b[0] - a[0])[0];
    best.margin = other ? best.score - other[0] : 0;
    results.push({ line, best, alts, canv });
  }
  results.T = T;
  return results;
}

/* ---------- 3. Umriss eines Zeichens in Arbeitskoordinaten ---------- */
export function glyphPath(font, cp, s, tx, ty, ops, pts) {
  const g = font.glyphForCodePoint(cp); if (!g || !g.id) return;
  let cx = 0, cy = 0, open = false;
  const X = x => x * s + tx, Y = y => ty - y * s;
  for (const { command: c, args: a } of g.path.commands) {
    if (c === "moveTo") { if (open) ops.push(3); ops.push(0); pts.push(X(a[0]), Y(a[1])); cx = a[0]; cy = a[1]; open = true; }
    else if (c === "lineTo") { ops.push(1); pts.push(X(a[0]), Y(a[1])); cx = a[0]; cy = a[1]; }
    else if (c === "quadraticCurveTo") { ops.push(2); pts.push(X(cx + 2 / 3 * (a[0] - cx)), Y(cy + 2 / 3 * (a[1] - cy)), X(a[2] + 2 / 3 * (a[0] - a[2])), Y(a[3] + 2 / 3 * (a[1] - a[3])), X(a[2]), Y(a[3])); cx = a[2]; cy = a[3]; }
    else if (c === "bezierCurveTo") { ops.push(2); pts.push(X(a[0]), Y(a[1]), X(a[2]), Y(a[3]), X(a[4]), Y(a[5])); cx = a[4]; cy = a[5]; }
    else if (c === "closePath") { if (open) { ops.push(3); open = false; } }
  }
  if (open) ops.push(3);
}

function splitTouching(best, canv, line, lib) {
  const font = best.font, s = best.s, capU = capOf(font), capPx = capU * s, si = best.si, NC = CHARS.length;
  best.det.forEach((d, gi) => {
    if (d.v >= 0.8) return;
    const c = canv[gi], ib = inkBox(c.cov, c.w, c.h); if (!ib) return;
    const wInk = ib.x1 - ib.x0; if (wInk < 0.7 * capPx) return;
    const prof = new Float32Array(c.w);
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) if (c.cov[y * c.w + x] > 0.5) prof[x]++;
    const cuts = [];
    for (let x = Math.ceil(ib.x0 + 0.18 * wInk); x < ib.x1 - 0.18 * wInk; x++) if (prof[x] <= prof[x - 1] && prof[x] <= prof[x + 1]) cuts.push([prof[x], x]);
    cuts.sort((a, b) => a[0] - b[0]);
    const base = line.base - c.oy, n = c.w * c.h;
    let bestSplit = null;
    for (const [, cut] of cuts.slice(0, 3)) {
      const parts = [];
      for (const [a, b] of [[ib.x0, cut], [cut, ib.x1]]) {
        const pc = new Float32Array(n); for (let y = 0; y < c.h; y++) for (let x = a; x < b; x++) pc[y * c.w + x] = c.cov[y * c.w + x];
        const pb = inkBox(pc, c.w, c.h); if (!pb) { parts.length = 0; break; }
        const dsc = descriptor(pc, c.w, c.h, base, capPx, (pb.x0 + pb.x1) / 2);
        const cs = [];
        for (let ci = 0; ci < NC; ci++) { if (!lib.present[si * NC + ci]) continue; let dd = 0; const o = (si * NC + ci) * CELLS; for (let k = 0; k < CELLS; k++) { const v = lib.desc[o + k] - dsc[k]; dd += v < 0 ? -v : v; } cs.push([dd, ci]); }
        cs.sort((x, y) => x[0] - y[0]);
        let bp = null;
        for (const [, ci] of cs.slice(0, 4)) {
          const g = font.glyphForCodePoint(CHARS[ci]); if (!g || !g.id) continue;
          const bb = g.bbox, polys = polyOf(font, g, capU), cx = (pb.x0 + pb.x1) / 2;
          for (const [dx, dy] of [[0, 0], [-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]) {
            const tx = cx - (bb.minX + bb.maxX) / 2 * s + dx, ty = base + dy;
            buf.fill(0, 0, n); const r = rasterize(polys, s, tx, ty, c.w, c.h, buf);
            const v = iou(r, pc, n);
            if (!bp || v > bp.v) bp = { v, ci, polys, tx, ty };
          }
        }
        if (!bp) { parts.length = 0; break; }
        parts.push(bp);
      }
      if (parts.length !== 2) continue;
      // beide Zeichen zusammen gegen die ganze Gruppe prüfen
      const comb = new Float32Array(n);
      for (const p of parts) rasterize(p.polys, s, p.tx, p.ty, c.w, c.h, comb);
      const v = iou(comb, c.cov, n);
      if (!bestSplit || v > bestSplit.v) bestSplit = { v, parts };
    }
    if (bestSplit && bestSplit.v >= 0.8 && bestSplit.v > d.v) {
      d.v = bestSplit.v; d.ci = bestSplit.parts[0].ci;
      d.parts = bestSplit.parts.map(p => ({ ci: p.ci, tx: p.tx + c.ox, ty: p.ty + c.oy }));
    }
  });
}

// Zerfallene Buchstaben (Haarstrich zu dünn, z. B. u, d in Serifenschriften): zwei benachbarte, nicht erkannte Teile gemeinsam prüfen
function mergeBroken(best, canv, line, lib, cid, W, H, F, NL) {
  const font = best.font, s = best.s, capU = capOf(font), capPx = capU * s, si = best.si, NC = CHARS.length, G = line.groups;
  for (let gi = 0; gi + 1 < best.det.length; gi++) {
    const a = best.det[gi], b = best.det[gi + 1];
    if ((a.v >= 0.8 && b.v >= 0.8) || a.parts || b.parts || a.merged || b.merged) continue;
    const ga = G[gi], gb = G[gi + 1];
    if (gb.x0 - ga.x1 > 0.25 * capPx || gb.x1 - ga.x0 > 1.5 * capPx) continue;
    const gu = { comps: ga.comps.concat(gb.comps), x0: Math.min(ga.x0, gb.x0), x1: Math.max(ga.x1, gb.x1), y0: Math.min(ga.y0, gb.y0), y1: Math.max(ga.y1, gb.y1) };
    const c = groupCanvas(gu, line, cid, W, H, F, NL), ib = inkBox(c.cov, c.w, c.h); if (!ib) continue;
    const base = line.base - c.oy, n = c.w * c.h;
    const dsc = descriptor(c.cov, c.w, c.h, base, capPx, (ib.x0 + ib.x1) / 2);
    const cs = [];
    for (let ci = 0; ci < NC; ci++) { if (!lib.present[si * NC + ci]) continue; let dd = 0; const o = (si * NC + ci) * CELLS; for (let k = 0; k < CELLS; k++) { const v = lib.desc[o + k] - dsc[k]; dd += v < 0 ? -v : v; } cs.push([dd, ci]); }
    cs.sort((x, y) => x[0] - y[0]);
    let bp = null;
    for (const [, ci] of cs.slice(0, 4)) {
      const g = font.glyphForCodePoint(CHARS[ci]); if (!g || !g.id) continue;
      const bb = g.bbox, polys = polyOf(font, g, capU), cx = (ib.x0 + ib.x1) / 2;
      for (const [dx, dy] of [[0, 0], [-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]) {
        const tx = cx - (bb.minX + bb.maxX) / 2 * s + dx, ty = base + dy;
        buf.fill(0, 0, n); const r = rasterize(polys, s, tx, ty, c.w, c.h, buf);
        const v = iou(r, c.cov, n);
        if (!bp || v > bp.v) bp = { v, ci, tx: tx + c.ox, ty: ty + c.oy };
      }
    }
    const avg = (Math.max(0, a.v) * canv[gi].n + Math.max(0, b.v) * canv[gi + 1].n) / Math.max(1, canv[gi].n + canv[gi + 1].n);
    if (bp && bp.v >= 0.72 && bp.v >= avg + 0.05) {
      bp.wasMerged = true; best.det[gi] = bp; best.det[gi + 1] = { v: -2, ci: -1, merged: true };
      G[gi] = gu; canv[gi] = c; canv[gi + 1] = { n: 0, w: 0, h: 0 };
      gi++;
    }
  }
}
