// HKIMG Vektor-Converter – Schriftbibliothek im Worker: Index laden, Schriften holen, eigene Schriften beschreiben
import { create } from "./vendor/fontkit.mjs";
import { CHARS, CELLS, fontDescriptors, unpack4, pack4 } from "./fontmatch.js";

const NC = CHARS.length;
export const WEIGHTS = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };
export const styleName = (family, weight, italic) => `${family} ${WEIGHTS[weight] || weight}${italic ? " Kursiv" : ""}`;

let BASE = null, merged = null, mergedSig = "";
const fontCache = new Map(), waiting = new Map();

async function loadBase() {
  if (BASE) return BASE;
  const u = p => new URL(p, self.location).href;
  // gepackter Index (2,8 MB statt 9,7 MB); ohne DecompressionStream die ungepackte Fassung
  const getBin = async () => {
    if (typeof DecompressionStream !== "undefined") { try { const r = await fetch(u("fonts/index.bin.gz")); if (r.ok) return await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(); } catch (e) { } }
    return fetch(u("fonts/index.bin")).then(r => r.arrayBuffer());
  };
  const [js, bin] = await Promise.all([fetch(u("fonts/index.json")).then(r => { if (!r.ok) throw new Error("Schriftindex fehlt"); return r.json(); }), getBin()]);
  if (js.chars.length !== NC || js.cells !== CELLS) throw new Error("Schriftindex passt nicht zur App-Version");
  const n = js.styles.length, per = Math.ceil(NC * CELLS / 2), b = new Uint8Array(bin);
  const desc = new Uint8Array(n * NC * CELLS), present = b.slice(n * per, n * per + n * NC);
  for (let i = 0; i < n; i++) desc.set(unpack4(b.subarray(i * per, (i + 1) * per), NC * CELLS), i * NC * CELLS);
  BASE = { styles: js.styles.map(s => ({ key: "lib:" + s.id, id: s.id, name: styleName(s.family, s.weight, s.italic), family: s.family, weight: s.weight, italic: s.italic, src: "lib", license: s.license, pop: s.pop ?? 999 })), desc, present };
  return BASE;
}

// Bibliothek + eigene/Computer-Schriften (extra: [{key,name,family,weight,italic,src,desc(packed),present}])
export async function getLib(extra = []) {
  let base; try { base = await loadBase(); } catch (e) { base = { styles: [], desc: new Uint8Array(0), present: new Uint8Array(0) }; }
  const sig = extra.map(s => s.key).join("|");
  if (merged && mergedSig === sig) return merged;
  if (!extra.length) { merged = base; mergedSig = sig; return merged; }
  const n0 = base.styles.length, n = n0 + extra.length;
  const desc = new Uint8Array(n * NC * CELLS), present = new Uint8Array(n * NC);
  desc.set(base.desc); present.set(base.present);
  extra.forEach((s, i) => { desc.set(unpack4(s.desc, NC * CELLS), (n0 + i) * NC * CELLS); present.set(s.present, (n0 + i) * NC); });
  // eigene Schriften zuerst prüfen lassen: gleiche Bewertung, aber in der Liste vorn
  merged = { styles: base.styles.concat(extra.map(s => ({ key: s.key, name: s.name, family: s.family, weight: s.weight, italic: s.italic, src: s.src, sub: s.sub }))), desc, present };
  mergedSig = sig;
  return merged;
}

// Schrift holen: Bibliothek vom eigenen Server, eigene/Computer-Schriften über den Hauptthread
export async function getFont(st) {
  if (fontCache.has(st.key)) return fontCache.get(st.key);
  const p = (async () => {
    let buf;
    if (st.src === "lib") { const r = await fetch(new URL(`fonts/lib/${st.id}.woff2`, self.location).href); if (!r.ok) throw new Error("Schrift fehlt"); buf = await r.arrayBuffer(); }
    else buf = await new Promise((res, rej) => { waiting.set(st.key, { res, rej }); postMessage({ type: "fontReq", key: st.key }); setTimeout(() => { if (waiting.has(st.key)) { waiting.delete(st.key); rej(new Error("Schrift nicht verfügbar")); } }, 30000); });
    return instance(create(new Uint8Array(buf)), st.sub);
  })();
  fontCache.set(st.key, p);
  try { return await p; } catch (e) { fontCache.delete(st.key); throw e; }
}
export function fontData(key, buf) { const w = waiting.get(key); if (!w) return; waiting.delete(key); buf ? w.res(buf) : w.rej(new Error("Schrift nicht verfügbar")); }

function instance(font, sub) {
  if (font.fonts && font.fonts.length) font = sub && sub.ps ? (font.getFont(sub.ps) || font.fonts[0]) : font.fonts[0];
  if (sub && sub.coords && font.getVariation) { try { font = font.getVariation(sub.coords); } catch (e) { } }
  return font;
}

// Eigene Schriftdatei beschreiben: alle Schnitte (Sammlung, variable Instanzen) mit Fingerabdruck
export function describeFont(buf, fileName) {
  let f = create(new Uint8Array(buf));
  const list = f.fonts && f.fonts.length ? f.fonts : [f], out = [];
  for (const font of list) {
    const base = { ps: font.postscriptName };
    const nv = font.namedVariations ? Object.entries(font.namedVariations) : [];
    const variants = nv.length ? nv.slice(0, 18).map(([nm, coords]) => ({ nm, coords })) : [{ nm: null, coords: null }];
    for (const v of variants) {
      let inst = font; if (v.coords) { try { inst = font.getVariation(v.coords); } catch (e) { continue; } }
      const fam = font.getName ? (font.getName("preferredFamily") || font.familyName) : font.familyName;
      const sub = (font.getName && font.getName("preferredSubfamily")) || font.subfamilyName || "";
      const os2 = inst["OS/2"] || {};
      const weight = v.coords && v.coords.wght ? Math.round(v.coords.wght / 100) * 100 : (os2.usWeightClass ? Math.round(os2.usWeightClass / 100) * 100 : 400);
      const italic = /italic|oblique|kursiv/i.test((v.nm || "") + " " + sub) || (inst.italicAngle || 0) !== 0;
      const d = fontDescriptors(inst);
      const present = new Uint8Array(NC); for (let c = 0; c < NC; c++) present[c] = d[c * CELLS] === 255 ? 0 : 1;
      if (present.reduce((a, b) => a + b, 0) < 30) continue;
      for (let i = 0; i < d.length; i++) if (d[i] === 255) d[i] = 0;
      const name = v.nm ? `${fam} ${v.nm}` : `${fam} ${sub}`.trim();
      out.push({ name, family: fam, weight, italic, sub: { ps: base.ps, coords: v.coords }, desc: pack4(d), present, file: fileName });
    }
  }
  return out;
}
