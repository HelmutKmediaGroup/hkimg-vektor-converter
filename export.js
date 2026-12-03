/* HKIMG Vektor-Converter – Ausgabe als SVG, PDF, AI (PDF-kompatibel) und EPS.
   Modell: {w, h, layers:[{rgb:[r,g,b], ops:Uint8Array (0=M 1=L 2=C 3=Z), pts:Float32Array}]}
   Koordinaten in Pixeln des Originals, y nach unten. 1 px = 1 pt (72 ppi), wie Illustrator. */

import { LUT_N, LUT_B64, GRAY_K } from "./cmyk-lut.js";

export const FORMATS = {
  svg: { label: "SVG", ext: "svg", mime: "image/svg+xml" },
  pdf: { label: "PDF", ext: "pdf", mime: "application/pdf" },
  ai:  { label: "AI (Illustrator)", ext: "ai", mime: "application/postscript" },
  eps: { label: "EPS", ext: "eps", mime: "application/postscript" }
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
  for (const L of model.layers) s += `<path fill="${hex(L.rgb)}" fill-rule="evenodd" d="${svgPath(L)}"/>\n`;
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

function colorOp(rgb, cmyk, pdf) {
  if (cmyk) { const c = rgbToCmyk(rgb).map(v => num(v / 100)).join(" "); return c + (pdf ? " k" : " k"); }
  return rgb.map(v => num(v / 255)).join(" ") + (pdf ? " rg" : " rg");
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
    content += `% Farbe ${i + 1}\n${colorOp(L.rgb, cmyk, true)}\n` + psPath(L, h, ["m", "l", "c", "h"], 250) + "f*\n";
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
export function toEPS(model, title, cmyk) {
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
    "/f {eofill} bind def /rg {setrgbcolor} bind def /k {setcmykcolor} bind def\nend\n%%EndProlog\n%%BeginSetup\n%%EndSetup\n%%Page: 1 1\n" +
    "save HKIMGdict begin\n";
  const parts = [s];
  model.layers.forEach((L, i) => {
    parts.push(`%Farbe ${i + 1}\n${colorOp(L.rgb, cmyk, false)}\nnewpath\n` + psPath(L, h, ["m", "l", "c", "h"], 200) + "f\n");
  });
  parts.push("end restore\nshowpage\n%%Trailer\n%%EOF\n");
  return new Blob(parts, { type: FORMATS.eps.mime });
}

export async function render(model, fmt, title, cmyk) {
  if (fmt === "svg") return toSVG(model, title);
  if (fmt === "eps") return toEPS(model, title, cmyk);
  return toPDF(model, title, cmyk, fmt === "ai");
}
