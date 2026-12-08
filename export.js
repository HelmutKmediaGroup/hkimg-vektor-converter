/* HKIMG Vektor-Converter – Ausgabe als SVG, PDF, AI (PDF-kompatibel) und EPS.
   Modell: {w, h, layers:[{rgb:[r,g,b], ops:Uint8Array (0=M 1=L 2=C 3=Z), pts:Float32Array}]}
   Koordinaten in Pixeln des Originals, y nach unten. 1 px = 1 pt (72 ppi), wie Illustrator. */

import { LUT_N, LUT_B64, GRAY_K } from "./cmyk-lut.js";

export const FORMATS = {
  svg: { label: "SVG", ext: "svg", mime: "image/svg+xml", rgbOnly: true },
  pdf: { label: "PDF", ext: "pdf", mime: "application/pdf" },
  ai:  { label: "AI (Illustrator)", ext: "ai", mime: "application/postscript" },
  eps: { label: "EPS", ext: "eps", mime: "application/postscript" },
  emf: { label: "EMF", ext: "emf", mime: "image/emf", rgbOnly: true }
};

const r2 = v => Math.round(v * 100) / 100;
const num = v => { let s = r2(v).toString(); if (s === "-0") s = "0"; return s; };
const hex = rgb => "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");

// CMYK nach FOGRA39 (ISO Coated v2) über eine Farbtabelle; neutrale Grautöne und Schwarz nur in K.
const LUT = Uint8Array.from(atob(LUT_B64), c => c.charCodeAt(0));
export function rgbToCmyk([r, g, b]) {
  if (Math.max(r, g, b) - Math.min(r, g, b) <= 4) return [0, 0, 0, GRAY_K[Math.round((r + g + b) / 3)]];
  const s = (LUT_N - 1) / 255, fr = r * s, fg = g * s, fb = b * s;
  const r0 = Math.min(LUT_N - 2, Math.floor(fr)), g0 = Math.min(LUT_N - 2, Math.floor(fg)), b0 = Math.min(LUT_N - 2, Math.floor(fb));
  const dr = fr - r0, dg = fg - g0, db = fb - b0, out = [0, 0, 0, 0];
  for (let i = 0; i < 8; i++) {
    const ir = i >> 2 & 1, ig = i >> 1 & 1, ib = i & 1;
    const w = (ir ? dr : 1 - dr) * (ig ? dg : 1 - dg) * (ib ? db : 1 - db);
    if (!w) continue;
    const o = (((r0 + ir) * LUT_N + (g0 + ig)) * LUT_N + (b0 + ib)) * 4;
    for (let c = 0; c < 4; c++) out[c] += w * LUT[o + c];
  }
  return out.map(v => Math.max(0, Math.min(100, Math.round(v * 100 / 255))));
}

/* ---------- SVG ---------- */
function svgPath(L) {
  const { ops, pts } = L; let s = "", p = 0, cx = 0, cy = 0, sx = 0, sy = 0;
  const rel = (x, y) => { const X = r2(x), Y = r2(y); const out = num(X - cx) + " " + num(Y - cy); cx = X; cy = Y; return out; };
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o === 0) { s += "m" + rel(pts[p], pts[p + 1]); sx = cx; sy = cy; p += 2; }
    else if (o === 1) { s += "l" + rel(pts[p], pts[p + 1]); p += 2; }
    else if (o === 2) {
      const ax = cx, ay = cy;
      const a = num(r2(pts[p]) - ax) + " " + num(r2(pts[p + 1]) - ay) + " " + num(r2(pts[p + 2]) - ax) + " " + num(r2(pts[p + 3]) - ay) + " ";
      s += "c" + a + rel(pts[p + 4], pts[p + 5]); p += 6;
    } else { s += "z"; cx = sx; cy = sy; }
  }
  return s.replace(/ -/g, "-");
}

export function toSVG(model, title) {
  const { w, h } = model;
  let s = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n<title>${esc(title)}</title>\n`;
  for (const L of model.layers) s += `<path fill="${hex(L.rgb)}" fill-rule="${L.rule === "nonzero" ? "nonzero" : "evenodd"}" d="${svgPath(L)}"/>\n`;
  return new Blob([s + "</svg>\n"], { type: "image/svg+xml" });
}
const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- gemeinsame Pfadausgabe für PDF und EPS (y nach oben) ---------- */
function psPath(L, h, ops3, sepLimit) {
  const { ops, pts } = L; const parts = []; let p = 0;
  const Y = v => num(h - v);
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o === 0) { parts.push(num(pts[p]) + " " + Y(pts[p + 1]) + " " + ops3[0]); p += 2; }
    else if (o === 1) { parts.push(num(pts[p]) + " " + Y(pts[p + 1]) + " " + ops3[1]); p += 2; }
    else if (o === 2) { parts.push(num(pts[p]) + " " + Y(pts[p + 1]) + " " + num(pts[p + 2]) + " " + Y(pts[p + 3]) + " " + num(pts[p + 4]) + " " + Y(pts[p + 5]) + " " + ops3[2]); p += 6; }
    else parts.push(ops3[3]);
  }
  // Zeilen kurz halten (EPS: max. 255 Zeichen je Zeile)
  let out = "", line = "";
  for (const t of parts) { if (line.length + t.length + 1 > sepLimit) { out += line + "\n"; line = t; } else line = line ? line + " " + t : t; }
  return out + line + "\n";
}

// Hausfarbe mit festem CMYK-Wert wird 1:1 übernommen, sonst Umrechnung nach FOGRA39
export const layerCmyk = L => L.cmyk ? L.cmyk : rgbToCmyk(L.rgb);
function colorOp(L, cmyk, pdf) {
  if (cmyk) return layerCmyk(L).map(v => num(v / 100)).join(" ") + " k";
  return L.rgb.map(v => num(v / 255)).join(" ") + " rg";
}

/* ---------- PDF / AI ---------- */
async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const cs = new CompressionStream("deflate");
  const buf = await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer();
  return new Uint8Array(buf);
}
function pdfDate(d) {
  const p = n => String(n).padStart(2, "0"), tz = -d.getTimezoneOffset(), s = tz >= 0 ? "+" : "-", a = Math.abs(tz);
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}${s}${p(Math.floor(a / 60))}'${p(a % 60)}'`;
}
function pdfText(t) { // UTF-16BE mit BOM als Hex-String
  let h = "FEFF"; for (const ch of String(t)) { const c = ch.codePointAt(0); if (c > 0xffff) continue; h += c.toString(16).padStart(4, "0").toUpperCase(); }
  return "<" + h + ">";
}

export async function toPDF(model, title, cmyk, forAI) {
  const { w, h } = model, enc = new TextEncoder();
  let content = "q\n";
  model.layers.forEach((L, i) => {
    content += `% Farbe ${i + 1}\n${colorOp(L, cmyk, true)}\n` + psPath(L, h, ["m", "l", "c", "h"], 250) + (L.rule === "nonzero" ? "f\n" : "f*\n");
  });
  content += "Q\n";
  const raw = enc.encode(content);
  const z = await deflate(raw);
  const objs = [];
  const box = `[0 0 ${num(w)} ${num(h)}]`;
  objs.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objs.push(`<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);
  objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox ${box} /CropBox ${box} /TrimBox ${box} /ArtBox ${box} /Resources << /ProcSet [/PDF] >> /Contents 4 0 R >>`);
  objs.push({ dict: `<< /Length ${(z || raw).length}${z ? " /Filter /FlateDecode" : ""} >>`, data: z || raw });
  const now = new Date();
  objs.push(`<< /Title ${pdfText(title)} /Creator ${pdfText("HKIMG Vektor-Converter")} /Producer ${pdfText("HKIMG Vektor-Converter")} /CreationDate (${pdfDate(now)}) /ModDate (${pdfDate(now)}) >>`);
  const chunks = []; let len = 0; const offs = [];
  const put = b => { const u = typeof b === "string" ? enc.encode(b) : b; chunks.push(u); len += u.length; };
  put("%PDF-1.6\n");
  put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  objs.forEach((o, i) => {
    offs.push(len);
    if (typeof o === "string") put(`${i + 1} 0 obj\n${o}\nendobj\n`);
    else { put(`${i + 1} 0 obj\n${o.dict}\nstream\n`); put(o.data); put(`\nendstream\nendobj\n`); }
  });
  const xref = len;
  let x = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offs) x += String(o).padStart(10, "0") + " 00000 n \n";
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
  x += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 5 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  put(x);
  return new Blob(chunks, { type: forAI ? FORMATS.ai.mime : FORMATS.pdf.mime });
}

/* ---------- EPS ---------- */
export async function toEPS(model, title, cmyk) {
  const { w, h } = model;
  const t = String(title).replace(/[^\x20-\x7e]/g, c => ({ "ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue", "ß": "ss" }[c] || "_")).replace(/[()\\]/g, "_");
  const d = new Date();
  let s = "%!PS-Adobe-3.0 EPSF-3.0\n" +
    "%%Creator: HKIMG Vektor-Converter\n" +
    `%%Title: (${t})\n` +
    `%%CreationDate: (${d.toISOString().slice(0, 19).replace("T", " ")})\n` +
    `%%BoundingBox: 0 0 ${Math.ceil(w)} ${Math.ceil(h)}\n` +
    `%%HiResBoundingBox: 0 0 ${num(w)} ${num(h)}\n` +
    "%%DocumentData: Clean7Bit\n%%LanguageLevel: 2\n%%Pages: 1\n" +
    (cmyk ? "%%DocumentProcessColors: Cyan Magenta Yellow Black\n" : "") +
    "%%EndComments\n%%BeginProlog\n" +
    "/HKIMGdict 12 dict def HKIMGdict begin\n/m {moveto} bind def /l {lineto} bind def /c {curveto} bind def /h {closepath} bind def\n" +
    "/f {eofill} bind def /fn {fill} bind def /rg {setrgbcolor} bind def /k {setcmykcolor} bind def\nend\n%%EndProlog\n%%BeginSetup\n%%EndSetup\n%%Page: 1 1\n" +
    "save HKIMGdict begin\n";
  const parts = [s];
  model.layers.forEach((L, i) => {
    parts.push(`%Farbe ${i + 1}\n${colorOp(L, cmyk, false)}\nnewpath\n` + psPath(L, h, ["m", "l", "c", "h"], 200) + (L.rule === "nonzero" ? "fn\n" : "f\n"));
  });
  parts.push("end restore\nshowpage\n%%Trailer\n%%EOF\n");
  const ps = new Uint8Array(await new Blob(parts).arrayBuffer());
  // Vorschaubild (TIFF) für Layout-Programme und Bildbetrachter: DOS-EPS-Kopf + PostScript + TIFF
  let tiff = null;
  try { tiff = previewTIFF(model, 1200); } catch (e) { tiff = null; }
  if (!tiff) return new Blob([ps], { type: FORMATS.eps.mime });
  const head = new DataView(new ArrayBuffer(30));
  head.setUint32(0, 0xC6D3D0C5, true);           // Kennung C5 D0 D3 C6
  head.setUint32(4, 30, true); head.setUint32(8, ps.length, true);
  head.setUint32(12, 0, true); head.setUint32(16, 0, true);
  head.setUint32(20, 30 + ps.length, true); head.setUint32(24, tiff.length, true);
  head.setUint16(28, 0xFFFF, true);
  return new Blob([head.buffer, ps, tiff], { type: FORMATS.eps.mime });
}

/* ---------- Rasterbild des Modells (für Vorschaubilder) ---------- */
function rasterize(model, maxSide) {
  const sc = Math.min(maxSide / Math.max(model.w, model.h), 4);
  const W = Math.max(1, Math.round(model.w * sc)), H = Math.max(1, Math.round(model.h * sc));
  const c = new OffscreenCanvas(W, H), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.scale(sc, sc);
  for (const L of model.layers) {
    const p = new Path2D(), { ops, pts } = L; let k = 0;
    for (const o of ops) {
      if (o === 0) { p.moveTo(pts[k], pts[k + 1]); k += 2; } else if (o === 1) { p.lineTo(pts[k], pts[k + 1]); k += 2; }
      else if (o === 2) { p.bezierCurveTo(pts[k], pts[k + 1], pts[k + 2], pts[k + 3], pts[k + 4], pts[k + 5]); k += 6; } else p.closePath();
    }
    g.fillStyle = "rgb(" + L.rgb.join(",") + ")"; g.fill(p, L.rule === "nonzero" ? "nonzero" : "evenodd");
  }
  return { W, H, data: g.getImageData(0, 0, W, H).data };
}

// TIFF 6.0, 8-bit-Palette (Vektorgrafik hat wenige Farben), PackBits, ein Streifen
function previewTIFF(model, maxSide) {
  if (typeof OffscreenCanvas === "undefined") return null;
  const { W, H, data } = rasterize(model, maxSide);
  // Palette: die 256 häufigsten Farben, Rest (Kantenglättung) auf die nächste
  const cnt = new Map();
  for (let i = 0; i < W * H; i++) { const k = data[i * 4] << 16 | data[i * 4 + 1] << 8 | data[i * 4 + 2]; cnt.set(k, (cnt.get(k) || 0) + 1); }
  const pal = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 256).map(e => e[0]);
  const idx = new Map(pal.map((k, i) => [k, i]));
  const near = k => { let b = 0, bd = Infinity; const r = k >> 16, g = k >> 8 & 255, bl = k & 255; for (let i = 0; i < pal.length; i++) { const p = pal[i], d = (r - (p >> 16)) ** 2 + (g - (p >> 8 & 255)) ** 2 + (bl - (p & 255)) ** 2; if (d < bd) { bd = d; b = i; } } idx.set(k, b); return b; };
  const out = []; const row = new Uint8Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) { const i = (y * W + x) * 4, k = data[i] << 16 | data[i + 1] << 8 | data[i + 2]; const v = idx.get(k); row[x] = v === undefined ? near(k) : v; }
    let i = 0;
    while (i < W) {
      let r = 1; while (i + r < W && r < 128 && row[i + r] === row[i]) r++;
      if (r >= 3) { out.push(257 - r, row[i]); i += r; continue; }
      let j = i, lit = 0;
      while (j < W && lit < 128) { if (j + 2 < W && row[j] === row[j + 1] && row[j] === row[j + 2]) break; j++; lit++; }
      out.push(lit - 1); for (let q = i; q < i + lit; q++) out.push(row[q]); i += lit;
    }
  }
  const strip = Uint8Array.from(out);
  const entries = [[256, 4, 1, W], [257, 4, 1, H], [258, 3, 1, 8], [259, 3, 1, 32773], [262, 3, 1, 3], [273, 4, 1, 0], [277, 3, 1, 1], [278, 4, 1, H], [279, 4, 1, strip.length], [282, 5, 1, 0], [283, 5, 1, 0], [284, 3, 1, 1], [296, 3, 1, 2], [320, 3, 768, 0]];
  const ifdOff = 8, ifdLen = 2 + entries.length * 12 + 4, resOff = ifdOff + ifdLen, mapOff = resOff + 16, dataOff = mapOff + 1536;
  const buf = new ArrayBuffer(dataOff + strip.length), v = new DataView(buf);
  v.setUint8(0, 0x49); v.setUint8(1, 0x49); v.setUint16(2, 42, true); v.setUint32(4, ifdOff, true);
  v.setUint16(ifdOff, entries.length, true);
  const dpi = 72 * W / model.w;
  entries.forEach(([tag, type, cnt, val], k) => {
    const o = ifdOff + 2 + k * 12; v.setUint16(o, tag, true); v.setUint16(o + 2, type, true); v.setUint32(o + 4, cnt, true);
    if (tag === 273) v.setUint32(o + 8, dataOff, true);
    else if (tag === 282) v.setUint32(o + 8, resOff, true);
    else if (tag === 283) v.setUint32(o + 8, resOff + 8, true);
    else if (tag === 320) v.setUint32(o + 8, mapOff, true);
    else if (type === 3) v.setUint16(o + 8, val, true); else v.setUint32(o + 8, val, true);
  });
  v.setUint32(ifdOff + 2 + entries.length * 12, 0, true);
  v.setUint32(resOff, Math.round(dpi * 100), true); v.setUint32(resOff + 4, 100, true);
  v.setUint32(resOff + 8, Math.round(dpi * 100), true); v.setUint32(resOff + 12, 100, true);
  for (let i = 0; i < 256; i++) {
    const p = pal[i] ?? 0xffffff;
    v.setUint16(mapOff + i * 2, (p >> 16) * 257, true); v.setUint16(mapOff + 512 + i * 2, (p >> 8 & 255) * 257, true); v.setUint16(mapOff + 1024 + i * 2, (p & 255) * 257, true);
  }
  new Uint8Array(buf, dataOff).set(strip);
  return new Uint8Array(buf);
}

/* ---------- EMF (Windows-Metadatei: Word, PowerPoint, Excel, Windows-Vorschau) ---------- */
export function toEMF(model, title) {
  const { w, h } = model, S = 20;                        // 1/20 pt als logische Einheit
  const mmW = w * 25.4 / 72, mmH = h * 25.4 / 72;
  const devMM = [320, 240], devPX = [1209, 907];          // Bezugsgerät 96 dpi
  const pxW = Math.max(1, Math.round(mmW * devPX[0] / devMM[0])), pxH = Math.max(1, Math.round(mmH * devPX[1] / devMM[1]));
  const recs = [];
  const rec = (type, ints) => { const b = new DataView(new ArrayBuffer(8 + ints.length * 4)); b.setUint32(0, type, true); b.setUint32(4, 8 + ints.length * 4, true); ints.forEach((x, i) => b.setInt32(8 + i * 4, x, true)); recs.push(b.buffer); };
  const P = (x, y) => [Math.round(x * S), Math.round(y * S)];
  rec(17, [8]);                                           // SETMAPMODE MM_ANISOTROPIC
  rec(9, [Math.round(w * S), Math.round(h * S)]);          // SETWINDOWEXTEX
  rec(10, [0, 0]);                                        // SETWINDOWORGEX
  rec(11, [pxW, pxH]);                                    // SETVIEWPORTEXTEX
  rec(12, [0, 0]);                                        // SETVIEWPORTORGEX
  rec(19, [1]);                                           // SETPOLYFILLMODE ALTERNATE (gerade/ungerade)
  rec(37, [0x80000008]);                                  // SELECTOBJECT NULL_PEN
  const BB = [0, 0, Math.round(w * S), Math.round(h * S)];
  model.layers.forEach(L => {
    const col = L.rgb[0] | (L.rgb[1] << 8) | (L.rgb[2] << 16);
    rec(39, [1, 0, col, 0]);                              // CREATEBRUSHINDIRECT ih=1, BS_SOLID
    rec(37, [1]);                                         // SELECTOBJECT
    rec(19, [L.rule === "nonzero" ? 2 : 1]);              // SETPOLYFILLMODE: WINDING für Schrift, sonst ALTERNATE
    rec(59, []);                                          // BEGINPATH
    const { ops, pts } = L; let k = 0, bz = [];
    const flush = () => { if (bz.length) { rec(5, [...BB, bz.length / 2, ...bz]); bz = []; } };
    for (const o of ops) {
      if (o === 0) { flush(); rec(27, P(pts[k], pts[k + 1])); k += 2; }
      else if (o === 1) { flush(); rec(54, P(pts[k], pts[k + 1])); k += 2; }
      else if (o === 2) { bz.push(...P(pts[k], pts[k + 1]), ...P(pts[k + 2], pts[k + 3]), ...P(pts[k + 4], pts[k + 5])); k += 6; }
      else { flush(); rec(61, []); }                     // CLOSEFIGURE
    }
    flush();
    rec(60, []);                                          // ENDPATH
    rec(62, BB);                                          // FILLPATH
    rec(37, [0x80000005]);                                // SELECTOBJECT NULL_BRUSH (Pinsel freigeben)
    rec(40, [1]);                                         // DELETEOBJECT
  });
  rec(14, [0, 16, 20]);                                   // EOF
  // Kopf mit Beschreibung (UTF-16, doppelt nullterminiert)
  const desc = "HKIMG Vektor-Converter\0" + String(title).slice(0, 60) + "\0\0";
  const descBytes = new Uint8Array(desc.length * 2); for (let i = 0; i < desc.length; i++) { const c = desc.charCodeAt(i); descBytes[i * 2] = c & 255; descBytes[i * 2 + 1] = c >> 8; }
  const headLen = 108, descOff = headLen, headTotal = headLen + ((descBytes.length + 3) & ~3);
  const body = recs.reduce((a, b) => a + b.byteLength, 0), total = headTotal + body;
  const hd = new DataView(new ArrayBuffer(headTotal));
  const set = (o, v) => hd.setInt32(o, v, true);
  set(0, 1); set(4, headTotal);
  set(8, 0); set(12, 0); set(16, pxW - 1); set(20, pxH - 1);                       // Bounds (Gerätepixel)
  set(24, 0); set(28, 0); set(32, Math.round(mmW * 100) - 1); set(36, Math.round(mmH * 100) - 1); // Frame in 0,01 mm
  hd.setUint32(40, 0x464D4520, true); set(44, 0x10000); set(48, total); set(52, recs.length + 1);
  hd.setUint16(56, 2, true); hd.setUint16(58, 0, true);                              // Handles, reserviert
  set(60, desc.length); set(64, descOff); set(68, 0);
  set(72, devPX[0]); set(76, devPX[1]); set(80, devMM[0]); set(84, devMM[1]);
  set(88, 0); set(92, 0); set(96, 0); set(100, devMM[0] * 1000); set(104, devMM[1] * 1000);
  new Uint8Array(hd.buffer, descOff).set(descBytes);
  return new Blob([hd.buffer, ...recs], { type: FORMATS.emf.mime });
}

export async function render(model, fmt, title, cmyk) {
  if (fmt === "svg") return toSVG(model, title);
  if (fmt === "eps") return toEPS(model, title, cmyk);
  if (fmt === "emf") return toEMF(model, title);
  return toPDF(model, title, cmyk, fmt === "ai");
}
