/* HKIMG Vektor-Converter – Hausfarben
   Eingabe je Zeile/Eintrag, z. B.
     ERGO Rot: 0/100/80/0 #C8102E
     #31B7BC
     rgb(18, 38, 66)
     C100 M60 Y0 K20
   Erkannte Farben werden der nächsten Hausfarbe zugeordnet. Ist ein CMYK-Wert angegeben,
   steht er unverändert in EPS, PDF und AI (keine Umrechnung über FOGRA39). */
import { rgbToCmyk } from "./export.js";

// CIELAB (D65) für ΔE-Abstände
function lab([r, g, b]) {
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047, Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883;
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
export const deltaE = (a, b) => { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

// CMYK → RGB: Umkehrung der FOGRA39-Tabelle durch Suche (grob, dann fein)
const cache = new Map();
export function cmykToRgb(c) {
  const key = c.join("/"); if (cache.has(key)) return cache.get(key);
  const err = rgb => { const k = rgbToCmyk(rgb); return (k[0] - c[0]) ** 2 + (k[1] - c[1]) ** 2 + (k[2] - c[2]) ** 2 + 1.5 * (k[3] - c[3]) ** 2; };
  let best = [0, 0, 0], be = Infinity;
  for (let r = 0; r <= 255; r += 15) for (let g = 0; g <= 255; g += 15) for (let b = 0; b <= 255; b += 15) { const e = err([r, g, b]); if (e < be) { be = e; best = [r, g, b]; } }
  for (const step of [8, 4, 2, 1]) {
    let moved = true;
    while (moved) {
      moved = false;
      for (let d = 0; d < 27; d++) {
        const dr = (d % 3 - 1) * step, dg = (((d / 3) | 0) % 3 - 1) * step, db = (((d / 9) | 0) - 1) * step; if (!dr && !dg && !db) continue;
        const t = [best[0] + dr, best[1] + dg, best[2] + db]; if (t.some(v => v < 0 || v > 255)) continue;
        const e = err(t); if (e < be) { be = e; best = t; moved = true; }
      }
    }
  }
  cache.set(key, best); return best;
}

const hexOf = rgb => "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();

// Einen Eintrag lesen. Ergebnis: { name, rgb, cmyk|null, label } oder { error }
export function parseHouse(text) {
  let t = String(text).trim(); if (!t) return null;
  let name = "";
  const m0 = t.match(/^([^:#\d(]*?[A-Za-zÄÖÜäöüß][^:]*?):\s*(.+)$/);
  if (m0) { name = m0[1].trim(); t = m0[2]; }
  let rgb = null, cmyk = null, rest = t;
  // HEX: #C8102E, #abc oder ein freistehendes 6-stelliges Kürzel wie C8102E
  const mh = rest.match(/#([0-9a-f]{6}|[0-9a-f]{3})\b/i) || rest.match(/(?:^|\s)([0-9a-f]{6})(?=\s|$)/i);
  if (mh) {
    let h = mh[1]; if (h.length === 3) h = h.split("").map(x => x + x).join("");
    rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); rest = rest.replace(mh[0], " ");
  }
  // CMYK mit Buchstaben: C100 M60 Y0 K20
  const ml = rest.match(/C\s*(\d{1,3}(?:[.,]\d+)?)\s*%?\s*[,\/ ]?\s*M\s*(\d{1,3}(?:[.,]\d+)?)\s*%?\s*[,\/ ]?\s*Y\s*(\d{1,3}(?:[.,]\d+)?)\s*%?\s*[,\/ ]?\s*K\s*(\d{1,3}(?:[.,]\d+)?)/i);
  if (ml) { cmyk = ml.slice(1, 5).map(v => +v.replace(",", ".")); rest = rest.replace(ml[0], " "); }
  // rgb(…) / cmyk(…)
  const mf = rest.match(/(rgb|cmyk)\s*\(([^)]*)\)/i);
  if (mf) {
    const v = mf[2].split(/[\s,\/;]+/).filter(Boolean).map(x => +x.replace("%", ""));
    if (/cmyk/i.test(mf[1]) && v.length === 4) cmyk = v; else if (/rgb/i.test(mf[1]) && v.length === 3) rgb = v;
    rest = rest.replace(mf[0], " ");
  }
  // freie Zahlenreihen: 4 Zahlen = CMYK (0–100), 3 Zahlen = RGB (0–255)
  if (!cmyk || !rgb) {
    const groups = rest.match(/\d{1,3}(?:[.,]\d+)?(?:\s*%?\s*[\/,;\s]\s*\d{1,3}(?:[.,]\d+)?)+/g) || [];
    for (const g of groups) {
      const v = g.split(/[\s\/,;%]+/).filter(Boolean).map(x => +x.replace(",", "."));
      if (v.length === 4 && !cmyk) cmyk = v; else if (v.length === 3 && !rgb) rgb = v;
    }
  }
  if (cmyk && cmyk.some(v => !(v >= 0 && v <= 100))) return { error: "CMYK-Werte müssen zwischen 0 und 100 liegen" };
  if (rgb && rgb.some(v => !(v >= 0 && v <= 255))) return { error: "RGB-Werte müssen zwischen 0 und 255 liegen" };
  if (!rgb && !cmyk) return { error: "Kein Farbwert erkannt" };
  if (cmyk) cmyk = cmyk.map(v => Math.round(v * 10) / 10);
  if (rgb) rgb = rgb.map(Math.round); else rgb = cmykToRgb(cmyk);
  return { name, rgb, cmyk, label: (name ? name + " · " : "") + (cmyk ? cmyk.join("/") : hexOf(rgb)) };
}

// Ebenen den Hausfarben zuordnen. maxDE: größter Farbabstand, ab dem die eigene Farbe bleibt (Infinity = nur Hausfarben)
export function applyHouse(model, list, maxDE) {
  if (!model || !list || !list.length) return model;
  const layers = model.layers.map(L => {
    if (L.orig) L = { ...L, rgb: L.orig, cmyk: null, house: null };
    let best = null, bd = Infinity;
    for (const h of list) { const d = deltaE(L.rgb, h.rgb); if (d < bd) { bd = d; best = h; } }
    if (!best || bd > maxDE) return { ...L, orig: L.rgb, cmyk: null, house: null };
    return { ...L, orig: L.rgb, rgb: best.rgb.slice(), cmyk: best.cmyk ? best.cmyk.slice() : null, house: best, dE: bd };
  });
  return { ...model, layers, houseApplied: true };
}
