/* HKIMG Vektor-Converter – Dateileser für alle unterstützten Rasterformate.
   Liefert immer {w, h, data: Uint8ClampedArray (RGBA)}. */

const EXT_NATIVE = ["png", "jpg", "jpeg", "jpe", "jfif", "bmp", "dib", "avif", "webp", "gif", "mpo"];

export const ACCEPT = [
  ".png", ".jpg", ".jpeg", ".jpe", ".jfif", ".jps", ".mpo", ".bmp", ".dib", ".avif", ".webp",
  ".jxl", ".jp2", ".j2k", ".jpf", ".jpx", ".jpm", ".j2c",
  ".tif", ".tiff", ".tga", ".targa", ".icb", ".vda", ".vst",
  ".pbm", ".pgm", ".ppm", ".pnm", ".pam"
];

function extOf(name) { const m = /\.([a-z0-9]+)$/i.exec(name || ""); return m ? m[1].toLowerCase() : ""; }

function sniff(b, ext) {
  const s = (i, str) => { for (let k = 0; k < str.length; k++) if (b[i + k] !== str.charCodeAt(k)) return false; return true; };
  if (b.length < 4) return "unknown";
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a)) return "tiff";
  if (b[0] === 0xff && b[1] === 0x0a) return "jxl";
  if (s(4, "JXL ")) return "jxl";
  if (s(4, "jP  ") || (b[0] === 0xff && b[1] === 0x4f && b[2] === 0xff && b[3] === 0x51)) return "jp2";
  if (b[0] === 0x50 && b[1] >= 0x31 && b[1] <= 0x37 && (b[2] === 0x0a || b[2] === 0x0d || b[2] === 0x20 || b[2] === 0x09)) return "pnm";
  if (b[0] === 0x89 && s(1, "PNG")) return "native";
  if (b[0] === 0xff && b[1] === 0xd8) return ext === "jps" ? "jps" : "native";
  if (s(0, "BM")) return "native";
  if (s(4, "ftyp")) return "native"; // AVIF/HEIF
  if (s(0, "RIFF") && s(8, "WEBP")) return "native";
  if (s(0, "GIF8")) return "native";
  if (["tga", "targa", "icb", "vda", "vst"].includes(ext)) return "tga";
  if (EXT_NATIVE.includes(ext)) return "native";
  return "unknown";
}

async function bitmapToRGBA(bmp, crop) {
  const sx = crop ? crop.x : 0, sw = crop ? crop.w : bmp.width, h = bmp.height;
  const c = new OffscreenCanvas(sw, h);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, sx, 0, sw, h, 0, 0, sw, h);
  const d = g.getImageData(0, 0, sw, h);
  if (bmp.close) bmp.close();
  return { w: sw, h, data: d.data };
}

async function decodeNative(blob, jps) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "default" }); }
  catch (e) { throw new Error("Dieses Bild kann der Browser nicht öffnen. Bitte als PNG, JPEG oder TIFF speichern."); }
  // JPS: Stereo nebeneinander. Es wird die linke Bildhälfte verwendet.
  return bitmapToRGBA(bmp, jps ? { x: 0, w: Math.floor(bmp.width / 2) } : null);
}

async function decodeTiff(buf) {
  const { default: UTIF } = await import("./vendor/utif.mjs");
  const ifds = UTIF.decode(buf.buffer);
  if (!ifds.length) throw new Error("TIFF enthält kein Bild.");
  // Größtes Bild der Datei nehmen (erste Seite, keine Vorschaubilder)
  let best = ifds[0], area = 0;
  for (const f of ifds) {
    const w = f.t256 ? f.t256[0] : 0, h = f.t257 ? f.t257[0] : 0;
    if (w * h > area) { area = w * h; best = f; }
  }
  UTIF.decodeImage(buf.buffer, best);
  const rgba = UTIF.toRGBA8(best);
  return { w: best.width, h: best.height, data: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length) };
}

async function decodeJxl(blob, buf) {
  try { return await decodeNative(blob); } catch (e) { /* Safari kann JXL nativ, sonst WebAssembly */ }
  const { decodeJxl } = await import("./vendor/jxl.mjs");
  const im = await decodeJxl(buf.buffer);
  return { w: im.width, h: im.height, data: im.data };
}

async function decodeJp2(buf) {
  const { JpxImage } = await import("./vendor/jpx.mjs");
  // Der Decoder erwartet Node-Buffer-Methoden; kleine Ergänzung für den Browser
  class BufU8 extends Uint8Array {
    readInt8(o) { const v = this[o]; return v > 127 ? v - 256 : v; }
    readUInt16BE(o) { return (this[o] << 8) | this[o + 1]; }
    readUInt32BE(o) { return ((this[o] << 24) >>> 0) + ((this[o + 1] << 16) | (this[o + 2] << 8) | this[o + 3]); }
  }
  const j = new JpxImage();
  j.parse(new BufU8(buf.buffer, buf.byteOffset, buf.length));
  const W = j.width, H = j.height, nc = j.componentsCount;
  const out = new Uint8ClampedArray(W * H * 4);
  for (const t of j.tiles) {
    const it = t.items;
    for (let y = 0; y < t.height; y++) {
      const oy = t.top + y; if (oy >= H) break;
      for (let x = 0; x < t.width; x++) {
        const ox = t.left + x; if (ox >= W) break;
        const s = (y * t.width + x) * nc, o = (oy * W + ox) * 4;
        if (nc === 1) { out[o] = out[o + 1] = out[o + 2] = it[s]; out[o + 3] = 255; }
        else if (nc === 2) { out[o] = out[o + 1] = out[o + 2] = it[s]; out[o + 3] = it[s + 1]; }
        else { out[o] = it[s]; out[o + 1] = it[s + 1]; out[o + 2] = it[s + 2]; out[o + 3] = nc >= 4 ? it[s + 3] : 255; }
      }
    }
  }
  return { w: W, h: H, data: out };
}

function decodePnm(b) {
  let p = 0;
  const magic = String.fromCharCode(b[0], b[1]); p = 2;
  const ws = c => c === 32 || c === 9 || c === 10 || c === 13;
  const tok = () => {
    for (;;) {
      while (p < b.length && ws(b[p])) p++;
      if (b[p] === 35) { while (p < b.length && b[p] !== 10 && b[p] !== 13) p++; continue; }
      break;
    }
    let s = ""; while (p < b.length && !ws(b[p])) s += String.fromCharCode(b[p++]);
    return s;
  };
  let W, H, maxv = 1, depth = 1, tupl = "";
  if (magic === "P7") {
    for (;;) {
      const line = []; while (p < b.length && b[p] !== 10) line.push(b[p++]); p++;
      const l = String.fromCharCode(...line).trim();
      if (!l || l[0] === "#") continue;
      const [k, v] = l.split(/\s+/);
      if (k === "WIDTH") W = +v; else if (k === "HEIGHT") H = +v; else if (k === "DEPTH") depth = +v;
      else if (k === "MAXVAL") maxv = +v; else if (k === "TUPLTYPE") tupl = v; else if (k === "ENDHDR") break;
    }
  } else {
    W = +tok(); H = +tok();
    if (magic !== "P1" && magic !== "P4") maxv = +tok();
    p++; // genau ein Trennzeichen vor den Binärdaten
  }
  if (!(W > 0 && H > 0)) throw new Error("PBM/PGM/PPM-Kopf ist beschädigt.");
  const out = new Uint8ClampedArray(W * H * 4);
  const sc = v => Math.round(v * 255 / maxv);
  const two = maxv > 255;
  if (magic === "P1" || magic === "P2" || magic === "P3") {
    const ch = magic === "P3" ? 3 : 1;
    for (let i = 0; i < W * H; i++) {
      const o = i * 4; out[o + 3] = 255;
      if (magic === "P1") { let c; do { c = b[p++]; } while (c !== 48 && c !== 49 && p < b.length); const v = c === 49 ? 0 : 255; out[o] = out[o + 1] = out[o + 2] = v; }
      else if (ch === 1) { const v = sc(+tok()); out[o] = out[o + 1] = out[o + 2] = v; }
      else { out[o] = sc(+tok()); out[o + 1] = sc(+tok()); out[o + 2] = sc(+tok()); }
    }
  } else if (magic === "P4") {
    const rb = Math.ceil(W / 8);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const bit = (b[p + y * rb + (x >> 3)] >> (7 - (x & 7))) & 1, o = (y * W + x) * 4;
      const v = bit ? 0 : 255; out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255;
    }
  } else {
    const ch = magic === "P5" ? 1 : magic === "P6" ? 3 : depth;
    const bw = tupl.startsWith("BLACKANDWHITE");
    const rd = () => { let v = two ? (b[p] << 8) | b[p + 1] : b[p]; p += two ? 2 : 1; return v; };
    for (let i = 0; i < W * H; i++) {
      const o = i * 4; const v = []; for (let c = 0; c < ch; c++) v.push(rd());
      if (bw) { const g = v[0] ? 255 : 0; out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = ch > 1 ? (v[1] ? 255 : 0) : 255; continue; }
      if (ch <= 2) { const g = sc(v[0]); out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = ch === 2 ? sc(v[1]) : 255; }
      else { out[o] = sc(v[0]); out[o + 1] = sc(v[1]); out[o + 2] = sc(v[2]); out[o + 3] = ch >= 4 ? sc(v[3]) : 255; }
    }
  }
  return { w: W, h: H, data: out };
}

function decodeTga(b) {
  const idLen = b[0], cmType = b[1], type = b[2];
  const cmFirst = b[3] | (b[4] << 8), cmLen = b[5] | (b[6] << 8), cmBits = b[7];
  const W = b[12] | (b[13] << 8), H = b[14] | (b[15] << 8), bpp = b[16], desc = b[17];
  if (!W || !H || ![1, 2, 3, 9, 10, 11].includes(type)) throw new Error("TGA-Datei wird nicht unterstützt.");
  let p = 18 + idLen;
  const px = c => { // Farbwert lesen -> [r,g,b,a]
    if (c === 8) return [b[p], b[p], b[p++], 255];
    if (c === 15 || c === 16) { const v = b[p] | (b[p + 1] << 8); p += 2; const r = (v >> 10) & 31, g = (v >> 5) & 31, bl = v & 31; return [r * 255 / 31 | 0, g * 255 / 31 | 0, bl * 255 / 31 | 0, (c === 16 && (desc & 15)) ? (v & 0x8000 ? 255 : 0) : 255]; }
    if (c === 24) { const r = [b[p + 2], b[p + 1], b[p], 255]; p += 3; return r; }
    const r = [b[p + 2], b[p + 1], b[p], (desc & 15) ? b[p + 3] : 255]; p += 4; return r;
  };
  let pal = null;
  if (cmType === 1) { pal = []; for (let i = 0; i < cmLen; i++) pal.push(px(cmBits)); }
  const n = W * H, raw = new Array(n);
  const one = () => {
    if (type === 1 || type === 9) { const i = bpp === 16 ? (b[p] | (b[p + 1] << 8)) : b[p]; p += bpp === 16 ? 2 : 1; return pal[i - cmFirst] || [0, 0, 0, 255]; }
    if (type === 3 || type === 11) { const g = b[p++]; let a = 255; if (bpp === 16) a = b[p++]; return [g, g, g, a]; }
    return px(bpp);
  };
  if (type >= 9) {
    let i = 0;
    while (i < n) {
      const h = b[p++], cnt = (h & 127) + 1;
      if (h & 128) { const v = one(); for (let k = 0; k < cnt && i < n; k++) raw[i++] = v; }
      else for (let k = 0; k < cnt && i < n; k++) raw[i++] = one();
    }
  } else for (let i = 0; i < n; i++) raw[i] = one();
  const out = new Uint8ClampedArray(n * 4);
  const top = desc & 0x20, right = desc & 0x10;
  // Hat die Datei Alphabits, aber alles ist 0, Alpha ignorieren (häufiger Exportfehler)
  let anyA = false; for (let i = 0; i < n; i++) if (raw[i][3]) { anyA = true; break; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sx = right ? W - 1 - x : x, sy = top ? y : H - 1 - y, v = raw[sy * W + sx], o = (y * W + x) * 4;
    out[o] = v[0]; out[o + 1] = v[1]; out[o + 2] = v[2]; out[o + 3] = anyA ? v[3] : 255;
  }
  return { w: W, h: H, data: out };
}

export async function decodeImage(blob, name) {
  const ext = extOf(name);
  const buf = new Uint8Array(await blob.arrayBuffer());
  const kind = sniff(buf, ext);
  switch (kind) {
    case "tiff": return decodeTiff(buf);
    case "jxl": return decodeJxl(blob, buf);
    case "jp2": return decodeJp2(buf);
    case "pnm": return decodePnm(buf);
    case "tga": return decodeTga(buf);
    case "jps": return decodeNative(blob, true);
    case "native": return decodeNative(blob, false);
    default: throw new Error("Dateiformat wird nicht unterstützt.");
  }
}
