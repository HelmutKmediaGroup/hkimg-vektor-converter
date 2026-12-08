/* HKIMG Vektor-Converter – Vorgaben wie beim Bildnachzeichner in Illustrator.
   kind: color | gray | bw | silhouette
   colors: Startwert für „Max. Farben“ (je Motivtyp)
   smooth: Glättung in Originalpixeln (Gauß-Sigma)
   speck: kleinste Fläche in Originalpixeln², die erhalten bleibt
   alphamax: Kurvigkeit der Ecken (0 = eckig, 1.33 = rund)
   opttol: Toleranz beim Zusammenfassen von Kurven */
export const PRESETS = {
  hoch:       { label: "Hohe Farbtreue",      kind: "color", colors: { logo: 24, illu: 40, foto: 64 }, smooth: 0.55, speck: 5,  alphamax: 1.0,  opttol: 0.12, prune: { logo: 0.0035, illu: 0.0012, foto: 0.0002 } },
  niedrig:    { label: "Niedrige Farbtreue",  kind: "color", colors: { logo: 10, illu: 16, foto: 20 }, smooth: 1.1,  speck: 8,  alphamax: 1.1,  opttol: 0.25, prune: { logo: 0.006, illu: 0.003, foto: 0.001 } },
  f2:         { label: "2 Farben",            kind: "color", colors: 2,  smooth: 0.9, speck: 6,  alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  f3:         { label: "3 Farben",            kind: "color", colors: 3,  smooth: 0.9, speck: 6,  alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  f4:         { label: "4 Farben",            kind: "color", colors: 4,  smooth: 0.85, speck: 6, alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  f5:         { label: "5 Farben",            kind: "color", colors: 5,  smooth: 0.8, speck: 5,  alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  f6:         { label: "6 Farben",            kind: "color", colors: 6,  smooth: 0.8, speck: 5,  alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  f12:        { label: "12 Farben",           kind: "color", colors: 12, smooth: 0.7, speck: 4,  alphamax: 1.0,  opttol: 0.18, prune: 0.0004 },
  grau:       { label: "Graustufen",          kind: "gray",  colors: 8,  smooth: 0.8, speck: 5,  alphamax: 1.05, opttol: 0.2,  prune: 0.0005 },
  sw:         { label: "Schwarz-Weiß-Logo",   kind: "bw",    thr: "otsu",     smooth: 0.6, speck: 4,  alphamax: 1.0,  opttol: 0.15 },
  skizze:     { label: "Skizzengrafik",       kind: "bw",    thr: "adaptive", smooth: 0.7, speck: 10, alphamax: 1.0,  opttol: 0.2 },
  silhouette: { label: "Silhouetten",         kind: "silhouette", thr: "otsu", smooth: 2.2, speck: 60, alphamax: 1.2, opttol: 0.3 },
  strich:     { label: "Strichgrafik",        kind: "bw",    thr: "lines",    smooth: 0.45, speck: 3, alphamax: 0.9,  opttol: 0.12 },
  technisch:  { label: "Technische Zeichnung", kind: "bw",   thr: "otsu",     smooth: 0.3, speck: 2,  alphamax: 0.45, opttol: 0.06, opticurve: 0 }
};

export const PRESET_ORDER = ["hoch", "niedrig", "f2", "f3", "f4", "f5", "f6", "f12", "grau", "sw", "skizze", "silhouette", "strich", "technisch"];

export const MOTIV_DEFAULT = { logo: "hoch", illu: "hoch", foto: "hoch" };

export function startColors(presetKey, motiv) {
  const p = PRESETS[presetKey];
  if (!p.colors) return 0;
  return typeof p.colors === "number" ? p.colors : p.colors[motiv];
}
