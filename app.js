/* HKIMG Vektor-Converter – Oberfläche, Warteschlange, Vorschau, Download */
import { PRESETS, PRESET_ORDER, startColors } from "./presets.js";
import { FORMATS, render, rgbToCmyk, layerCmyk, toSVG } from "./export.js";
import { parseHouse, applyHouse } from "./house.js";
import { ACCEPT } from "./decoders.js";

const $ = id => document.getElementById(id);
const MAX_BYTES = 300 * 1024 * 1024;
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const MOBILE = IOS || /Android/i.test(navigator.userAgent) || matchMedia("(pointer:coarse)").matches;

/* ---------- Einstellungen ---------- */
const DEF = { motiv: "logo", preset: "hoch", colors: 24, threshold: 0, detail: 60, smooth: 50, bg: "auto", fmt: "eps", cmyk: false, house: [], houseOnly: false, method: "abut", fine: true, fontOn: true };
let S = Object.assign({}, DEF, { house: [] });
try { const o = JSON.parse(localStorage.getItem("hkimg-vektor") || "{}"); for (const k in DEF) if (k in o && typeof o[k] === typeof DEF[k] && Array.isArray(o[k]) === Array.isArray(DEF[k])) S[k] = Array.isArray(o[k]) ? o[k].filter(t => typeof t === "string").slice(0, 40) : o[k]; } catch (e) { }
if (!PRESETS[S.preset]) S.preset = "hoch";
const saveS = () => { try { localStorage.setItem("hkimg-vektor", JSON.stringify(S)); } catch (e) { } };

/* ---------- Hilfen ---------- */
const fmtBytes = b => b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toLocaleString("de-DE", { maximumFractionDigits: b < 10240 ? 1 : 0 }) + " KB" : (b / 1048576).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " MB";
const fmtN = n => n.toLocaleString("de-DE");
const baseName = n => n.replace(/\.[^.]+$/, "") || "grafik";
const extName = n => (/\.([^.]+)$/.exec(n) || [, ""])[1].toUpperCase();
function toast(t, ms = 3200) { const el = $("toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), ms); }
function bump(el) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }

/* ---------- Bedienelemente aufbauen ---------- */
const selPreset = $("f-preset");
selPreset.innerHTML = PRESET_ORDER.map(k => `<option value="${k}">${PRESETS[k].label}</option>`).join("");
$("file").accept = ACCEPT.join(",");

function paintRange(el) { const p = (el.value - el.min) / (el.max - el.min) * 100; el.style.setProperty("--p", p + "%"); }
function syncUI() {
  document.querySelector(`input[name=motiv][value=${S.motiv}]`).checked = true;
  document.querySelector(`input[name=cs][value=${S.cmyk ? "cmyk" : "rgb"}]`).checked = true;
  document.querySelector(`input[name=meth][value=${S.method === "stack" ? "stack" : "abut"}]`).checked = true;
  $("fine-on").checked = !!S.fine;
  $("font-on").checked = !!S.fontOn;
  selPreset.value = S.preset; $("f-bg").value = S.bg; $("f-fmt").value = S.fmt;
  const P = PRESETS[S.preset];
  const color = P.kind === "color" || P.kind === "gray";
  $("w-colors").hidden = !color; $("w-thr").hidden = color;
  const c = $("f-colors"); c.value = S.colors; $("o-colors").textContent = S.colors; paintRange(c);
  const t = $("f-thr"); t.value = S.threshold; $("o-thr").textContent = S.threshold > 0 ? "+" + S.threshold : S.threshold; paintRange(t);
  const d = $("f-detail"); d.value = S.detail; $("o-detail").textContent = S.detail + " %"; paintRange(d);
  const s = $("f-smooth"); s.value = S.smooth; $("o-smooth").textContent = S.smooth + " %"; paintRange(s);
  $("cs-cmyk").disabled = !!FORMATS[S.fmt].rgbOnly;
  if (FORMATS[S.fmt].rgbOnly) $("cs-rgb").checked = true;
  notes();
}

/* ---------- Dateiliste ---------- */
let FILES = [], SEL = null, uid = 0;
const ICON = {
  dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>',
  del: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

function addFiles(list) {
  let added = 0, skipped = [];
  for (const file of list) {
    if (file.size > MAX_BYTES) { skipped.push(file.name + " (über 300 MB)"); continue; }
    const ext = "." + extName(file.name).toLowerCase();
    if (!ACCEPT.includes(ext)) { skipped.push(file.name + " (Format)"); continue; }
    const f = { id: ++uid, file, name: file.name, size: file.size, status: "wait", p: 0, text: "Wartet", model: null, out: null, outKey: "", el: null };
    FILES.push(f); added++; drawCard(f);
    if (!SEL) select(f);
  }
  if (skipped.length) toast("Nicht übernommen: " + skipped.join(", "), 6000);
  else if (added > 1) toast(added + " Dateien hinzugefügt");
  listFoot(); runQueue();
}

function drawCard(f) {
  let li = f.el;
  if (!li) {
    li = document.createElement("li"); li.className = "fc"; f.el = li;
    li.innerHTML = `<div class="th"><img alt=""></div><div style="min-width:0"><div class="nm"></div><div class="sub"></div><div class="bar"><i></i></div></div><div class="acts"><button type="button" class="ib dl" title="Herunterladen" aria-label="Herunterladen">${ICON.dl}</button><button type="button" class="ib del" title="Entfernen" aria-label="Entfernen">${ICON.del}</button></div>`;
    li.addEventListener("click", e => {
      if (e.target.closest(".dl")) { e.stopPropagation(); downloadOne(f); return; }
      if (e.target.closest(".del")) { e.stopPropagation(); removeFile(f); return; }
      select(f);
    });
    $("files").appendChild(li);
  }
  li.querySelector(".nm").textContent = f.name;
  if (f.thumb && li.querySelector(".th img").src !== f.thumb) li.querySelector(".th img").src = f.thumb;
  const sub = li.querySelector(".sub"), bar = li.querySelector(".bar");
  sub.className = "sub";
  const fm = FORMATS[S.fmt];
  if (f.status === "done") {
    sub.innerHTML = `<span class="dot done"></span>${fmtBytes(f.size)} ${extName(f.name)} → <b>${f.out ? fmtBytes(f.out.size) : "…"} ${fm.ext.toUpperCase()}</b> · ${f.model.stats.colors} ${f.model.stats.colors === 1 ? "Farbe" : "Farben"}`;
    bar.hidden = true;
  } else if (f.status === "err") {
    sub.className = "sub bad"; sub.innerHTML = `<span class="dot err"></span>${f.error}`; bar.hidden = true;
  } else {
    sub.innerHTML = `<span class="dot ${f.status === "run" ? "run" : ""}"></span>${f.text}`;
    bar.hidden = f.status !== "run"; bar.querySelector("i").style.width = Math.round(f.p * 100) + "%";
  }
  li.querySelector(".dl").disabled = f.status !== "done";
  li.classList.toggle("sel", f === SEL);
}

function listFoot() {
  const n = FILES.length, done = FILES.filter(f => f.status === "done").length;
  $("listfoot").hidden = !n;
  $("list-sum").textContent = n ? `${done} von ${n} fertig` : "";
  const zipOk = done > 0;
  $("b-zip").disabled = !zipOk; $("b-zip-top").disabled = !zipOk;
  $("b-zip").querySelector("span").textContent = done > 1 ? `Alle ${done} als ZIP herunterladen` : "Alle als ZIP herunterladen";
  $("b-dl").disabled = !(SEL && SEL.status === "done");
  $("dl-hint").textContent = SEL && SEL.status === "done" ? `${FORMATS[S.fmt].ext.toUpperCase()} · ${S.cmyk && !FORMATS[S.fmt].rgbOnly ? "CMYK" : "RGB"}` : "";
}

function removeFile(f) {
  const i = FILES.indexOf(f); if (i < 0) return;
  if (f.status === "run") restart(false);
  FILES.splice(i, 1); f.el.remove();
  [f.thumb, f.orgURL, f.svgURL, f.pathURL].forEach(u => u && URL.revokeObjectURL(u));
  if (SEL === f) { SEL = null; select(FILES[Math.min(i, FILES.length - 1)] || null); }
  listFoot(); runQueue();
}
$("b-clear").addEventListener("click", () => { [...FILES].forEach(removeFile); toast("Liste geleert"); });

/* ---------- Rechenkern (Web Worker) ---------- */
let worker = null, GEN = 0, running = false, seq = 0;
const pending = new Map();
function newWorker() {
  if (worker) worker.terminate();
  for (const [, p] of pending) p.rej(new Error("abgebrochen"));
  pending.clear();
  worker = new Worker("worker.js", { type: "module" });
  worker.onmessage = e => {
    const m = e.data;
    if (m.type === "fontReq") { fontBytes(m.key).then(buf => worker.postMessage({ type: "fontData", key: m.key, buf }, buf ? [buf] : [])).catch(() => worker.postMessage({ type: "fontData", key: m.key, buf: null })); return; }
    const p = pending.get(m.id); if (!p) return;
    if (m.type === "progress") p.prog && p.prog(m);
    else if (m.type === "preview") p.prev && p.prev(m);
    else if (m.type === "aimask") p.mask && p.mask(m);
    else if (m.type === "error") { pending.delete(m.id); p.rej(new Error(m.message)); }
    else { pending.delete(m.id); p.res(m); }
  };
  worker.onerror = e => { for (const [, p] of pending) p.rej(new Error("Rechenfehler. Bitte Detailtiefe verringern oder Seite neu laden.")); pending.clear(); };
}
function call(msg, prog, prev, mask) {
  return new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej, prog, prev, mask }); worker.postMessage(Object.assign({ id }, msg)); });
}
newWorker();

function traceSettings() {
  return { motiv: S.motiv, preset: S.preset, colors: S.colors, threshold: S.threshold, detail: S.detail, smooth: S.smooth, bg: S.bg, method: S.method, fine: S.fine ? "auto" : "off", fontReplace: !!S.fontOn, fontsExtra: fontsExtra(), limit: MOBILE ? 2400 : 3600 };
}
function restart(all = true) {
  GEN++; newWorker();
  for (const f of FILES) if (all || f.status === "run") { if (f.status !== "err" || all) { f.status = "wait"; f.p = 0; f.text = "Wartet"; } drawCard(f); }
  listFoot();
}

async function runQueue() {
  if (running) return;
  running = true;
  const gen = GEN;
  try {
    for (;;) {
      if (gen !== GEN) break;
      const f = FILES.find(x => x.status === "wait"); if (!f) break;
      await processFile(f, gen);
    }
  } finally {
    running = false;
    if (gen !== GEN) runQueue();
    else if (SEL) showSel();
  }
}

async function processFile(f, gen) {
  const prog = (text, p) => { if (gen !== GEN) return; f.text = text; f.p = p; drawCard(f); if (f === SEL) busy(text + " · " + Math.round(p * 100) + " %"); };
  f.status = "run"; prog("Wird gelesen", 0.01);
  const t0 = performance.now();
  try {
    const set = traceSettings(); if (f.fontForce) set.fontForce = f.fontForce;
    const res = await call({ type: "trace", blob: f.file, name: f.name, settings: set, aiMask: S.bg === "ai" ? f.aiMask || null : null },
      m => prog(m.text, m.p),
      m => { if (!f.orgURL) setOrig(f, m.blob, m.w, m.h); },
      m => { f.aiMask = m.mask; });
    if (gen !== GEN) return;
    f.raw = res.result; f.ms = performance.now() - t0;
    f.raw.origW = f.ow || f.raw.w; f.raw.origH = f.oh || f.raw.h;
    f.status = "done";
    await rebuild(f);
  } catch (e) {
    if (gen !== GEN) return;
    f.status = "err"; f.error = /abgebrochen/.test(e.message) ? "Abgebrochen" : e.message;
  }
  drawCard(f); listFoot();
  if (f === SEL) showSel(true);
}

function setOrig(f, blob, w, h) {
  if (f.orgURL) URL.revokeObjectURL(f.orgURL);
  f.orgURL = URL.createObjectURL(blob); f.thumb = f.thumb || f.orgURL; f.ow = w; f.oh = h;
  drawCard(f); if (f === SEL) showSel();
}

/* ---------- Hausfarben ---------- */
const houseList = () => S.house.map(parseHouse).filter(h => h && !h.error);
function withHouse(raw) { const L = houseList(); return L.length ? applyHouse(raw, L, S.houseOnly ? Infinity : 20) : raw; }
// Modell mit Hausfarben neu aufbauen (ohne neu nachzuzeichnen)
async function rebuild(f) {
  f.model = withHouse(f.raw);
  if (f.svgURL) URL.revokeObjectURL(f.svgURL); if (f.pathURL) URL.revokeObjectURL(f.pathURL);
  f.svgBlob = toSVG(f.model, baseName(f.name)); f.svgURL = URL.createObjectURL(f.svgBlob); f.pathURL = null;
  f.out = null; await ensureOut(f);
}
function drawHouse() {
  const el = $("house-list");
  el.innerHTML = S.house.map((t, i) => {
    const h = parseHouse(t);
    if (!h || h.error) return `<span class="hchip bad" title="${escH(h ? h.error : "")}">${escH(t)}<button type="button" data-i="${i}" aria-label="Entfernen">×</button></span>`;
    const hex = "#" + h.rgb.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    return `<span class="hchip" title="${escH((h.name ? h.name + " · " : "") + hex + (h.cmyk ? " · CMYK " + h.cmyk.join("/") + " (fest)" : " · CMYK nach FOGRA39"))}"><i style="background:${hex}"></i>${escH(h.label)}<button type="button" data-i="${i}" aria-label="Entfernen">×</button></span>`;
  }).join("");
  $("w-house-mode").hidden = !S.house.length;
  $("house-only").checked = S.houseOnly;
}
const escH = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
async function houseChanged() {
  saveS(); drawHouse();
  for (const f of FILES) if (f.status === "done") { await rebuild(f); drawCard(f); }
  if (SEL) showSel(); listFoot();
}
function addHouse() {
  const inp = $("house-in"), parts = inp.value.split(/\n|;(?![^(]*\))/).map(t => t.trim()).filter(Boolean);
  if (!parts.length) return;
  const bad = parts.map(parseHouse).find(h => h && h.error);
  $("house-err").textContent = bad ? bad.error + ". Beispiele: #C8102E · 0/100/80/0 · Rot: 0/100/80/0 #C8102E" : "";
  if (bad) return;
  S.house.push(...parts); inp.value = ""; houseChanged();
}

async function ensureOut(f) {
  const key = S.fmt + (S.cmyk && !FORMATS[S.fmt].rgbOnly ? "c" : "r");
  if (f.out && f.outKey === key) return f.out;
  if (!f.model) f.model = withHouse(f.raw);
  const title = baseName(f.name);
  f.out = S.fmt === "svg" ? f.svgBlob : await render(f.model, S.fmt, title, S.cmyk);
  f.outKey = key;
  return f.out;
}

/* ---------- Auswahl und Kennzahlen ---------- */
function select(f) {
  SEL = f; FILES.forEach(x => x.el && x.el.classList.toggle("sel", x === f));
  firstReveal = true; fitView(); showSel(true); listFoot();
}

function setK(id, v, s) { const el = $(id); if (el.textContent !== v) { el.textContent = v; bump(el); } if (s !== undefined) $(id + "-s").textContent = s; }

let firstReveal = true;
function showSel(changed) {
  const f = SEL;
  $("empty").hidden = !!f;
  const io = $("img-org"), iv = $("img-vec");
  if (!f) {
    io.removeAttribute("src"); iv.removeAttribute("src"); $("handle").hidden = true; $("tag-l").hidden = $("tag-r").hidden = true; busy(null);
    ["k-size", "k-orig", "k-col", "k-path", "k-dim", "k-time"].forEach(k => setK(k, "–", ""));
    $("k-size-s").textContent = "noch keine Datei"; $("k-dim-s").textContent = "frei skalierbar"; $("swatches").innerHTML = ""; $("foot-r").textContent = "";
    listFoot(); return;
  }
  if (f.orgURL && io.getAttribute("src") !== f.orgURL) io.src = f.orgURL;
  const vecURL = f.status === "done" ? (MODE === "path" ? pathURL(f) : f.svgURL) : null;
  if (vecURL) { if (iv.getAttribute("src") !== vecURL) iv.src = vecURL; } else iv.removeAttribute("src");
  busy(f.status === "run" ? f.text : f.status === "wait" ? "Wartet auf Umwandlung" : null);
  applyMode();
  setK("k-orig", fmtBytes(f.size), f.ow ? `${fmtN(f.ow)} × ${fmtN(f.oh)} px · ${extName(f.name)}` : extName(f.name));
  if (f.status === "done") {
    const st = f.model.stats, fm = FORMATS[S.fmt];
    setK("k-size", f.out ? fmtBytes(f.out.size) : "…", `${fm.ext.toUpperCase()} · ${S.cmyk && !FORMATS[S.fmt].rgbOnly ? "CMYK FOGRA39" : "RGB"}`);
    setK("k-col", String(st.colors), PRESETS[S.preset].label);
    setK("k-path", fmtN(st.subpaths), fmtN(st.nodes) + " Ankerpunkte");
    const mm = v => (v * 25.4 / 72).toLocaleString("de-DE", { maximumFractionDigits: 0 });
    setK("k-dim", `${mm(f.model.w)} × ${mm(f.model.h)} mm`, "bei 72 ppi · frei skalierbar");
    setK("k-time", (f.ms / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 }) + " s", `Arbeitsauflösung ${fmtN(f.model.work[0])} px`);
    swatches(f);
    $("foot-r").innerHTML = S.bg === "ai" ? "<b>KI-freigestellt</b> · im Gerät berechnet" : f.model.stats.bg ? `Hintergrund entfernt: <b>#${f.model.stats.bg.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase()}</b>` : (S.bg === "ai" ? "<b>KI-freigestellt</b>" : "");
    if (changed && firstReveal && MODE === "cmp") { firstReveal = false; revealAnim(); }
  } else {
    setK("k-size", f.status === "err" ? "Fehler" : "…", f.status === "err" ? f.error : "wird erstellt");
    ["k-col", "k-path", "k-dim", "k-time"].forEach(k => setK(k, "–", ""));
    $("k-dim-s").textContent = "frei skalierbar"; $("swatches").innerHTML = ""; $("foot-r").textContent = "";
  }
  listFoot(); notes();
}

function swatches(f) {
  const el = $("swatches"); const cm = S.cmyk && !FORMATS[S.fmt].rgbOnly;
  const LS = f.model.layers.filter(L => !L.font);
  el.innerHTML = LS.slice(0, 24).map(L => {
    const hex = "#" + L.rgb.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
    const t = (L.house && L.house.name ? L.house.name + " · " : "") + (cm ? layerCmyk(L).join("/") : hex);
    const tip = hex + " · CMYK " + layerCmyk(L).join(" / ") + (L.house ? (L.cmyk ? " (Hausfarbe, fester Wert)" : " (Hausfarbe)") : "");
    return `<span class="chipc${L.house ? " house" : ""}" title="${tip}"><i style="background:${hex}"></i>${escH(t)}</span>`;
  }).join("") + (LS.length > 24 ? `<span class="chipc">+${LS.length - 24}</span>` : "");
}

function pathURL(f) {
  return f.pathURL || (f.pathURL = URL.createObjectURL(buildOutline(f.model)));
}

/* ---------- Hinweise ---------- */
const NI = {
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v5h1"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/></svg>'
};
function notes() {
  const n = [];
  if (S.fmt === "svg") n.push(["info", "SVG kennt kein CMYK. Die SVG-Datei wird immer in RGB gespeichert."]);
  if (S.fmt === "emf") n.push(["info", "EMF ist für Word, PowerPoint und Excel gedacht (Office zeigt EPS seit 2017 nicht mehr an). EMF speichert nur RGB."]);
  if (S.fmt === "eps") n.push(["info", "Das EPS enthält ein Vorschaubild für Layout-Programme. Für Word und PowerPoint bitte EMF oder SVG wählen: Office kann EPS nicht mehr einfügen."]);
  if (S.motiv === "foto" && S.bg !== "ai" && S.bg !== "keep") n.push(["info", "Tipp für Fotos: Hintergrund auf „KI-Freistellung“ stellen."]);
  if (S.bg === "ai") n.push(["info", "KI-Freistellung läuft direkt auf diesem Gerät. Beim ersten Einsatz wird das Modell (88 MB) einmalig vom eigenen Server geladen, danach funktioniert sie offline."]);
  if (S.motiv === "foto" && (PRESETS[S.preset].kind === "color") && S.colors > 32) n.push(["warn", "Fotos werden als Farbflächen nachgebaut. Viele Farben ergeben große Dateien und lange Rechenzeiten."]);
  if (SEL && SEL.status === "done" && SEL.model.stats.nodes > 150000) n.push(["warn", `Sehr viele Ankerpunkte (${fmtN(SEL.model.stats.nodes)}). Für Druck und Web besser weniger Farben oder weniger Detailtiefe.`]);
  if (SEL && SEL.status === "done" && S.motiv !== "foto" && SEL.model.stats.photoLike) n.push(["warn", 'Diese Vorlage wirkt wie ein Foto (Farbverläufe, Körnung). Mit Motiv „Foto“ werden kleine Farbdetails genauer übernommen. <button type="button" class="note-btn" id="to-foto">Auf „Foto“ umstellen</button>']);
  if (SEL && SEL.status === "done") fontNotes(SEL, n);
  if (S.preset === "strich") n.push(["info", "Strichgrafik erzeugt gefüllte Konturen (keine Mittellinien). Linienstärken bleiben exakt erhalten."]);
  $("notes").innerHTML = n.map(([t, x]) => `<div class="note ${t}">${NI[t === "warn" ? "warn" : "info"]}<span>${x}</span></div>`).join("");
  $("notes").querySelectorAll("button[data-font]").forEach(b => b.onclick = () => forceFont(SEL, b.dataset.font || null));
  $("notes").querySelectorAll("button[data-fontadd]").forEach(b => b.onclick = () => $("font-file").click());
  const tf = $("to-foto"); if (tf) tf.onclick = () => { const r = document.querySelector("input[name=motiv][value=foto]"); r.checked = true; r.dispatchEvent(new Event("change")); };
}

/* ---------- Vorschau: Zoom, Verschieben, Vergleich ---------- */
const stage = $("stage"), cv = $("cv"), handle = $("handle");
let MODE = "cmp", BG = "check";
const V = { z: 1, tx: 0, ty: 0, hx: 0.5 };
function dims() {
  const f = SEL; const sw = stage.clientWidth, sh = stage.clientHeight;
  const w = f ? (f.model ? f.model.w : f.ow) || 1 : 1, h = f ? (f.model ? f.model.h : f.oh) || 1 : 1;
  const fit = Math.min(sw / w, sh / h) * 0.9;
  return { sw, sh, w, h, fit };
}
function layout() {
  const d = dims(), s = d.fit * V.z, W = d.w * s, H = d.h * s;
  const L = (d.sw - W) / 2 + V.tx, T = (d.sh - H) / 2 + V.ty;
  cv.style.left = L + "px"; cv.style.top = T + "px"; cv.style.width = W + "px"; cv.style.height = H + "px";
  cv.classList.toggle("px", !!(SEL && SEL.ow && W / SEL.ow > 2.5));
  stage.classList.toggle("zoomed", V.z > 1.01);
  const hxp = V.hx * d.sw;
  handle.style.left = hxp + "px";
  const cut = Math.max(0, Math.min(W, W - (hxp - L)));
  $("img-org").style.clipPath = MODE === "cmp" ? `inset(0 ${cut}px 0 0)` : "";
  $("z-val").textContent = SEL ? Math.round(V.z * d.fit * 100) + " %" : "–";
  $("knob").setAttribute("aria-valuenow", Math.round(V.hx * 100));
}
function fitView() { V.z = 1; V.tx = 0; V.ty = 0; layout(); }
function zoomAt(px, py, factor) {
  const d = dims(); const s0 = d.fit * V.z;
  const maxPx = MOBILE ? 9000 : 24000; // Obergrenze der Darstellungsgröße (Speicher)
  const nz = Math.max(0.25, Math.min(maxPx / (Math.max(d.w, d.h) * d.fit), V.z * factor)); const s1 = d.fit * nz;
  const L0 = (d.sw - d.w * s0) / 2 + V.tx, T0 = (d.sh - d.h * s0) / 2 + V.ty;
  const L1 = px - ((px - L0) / s0) * s1, T1 = py - ((py - T0) / s0) * s1;
  V.z = nz; V.tx = L1 - (d.sw - d.w * s1) / 2; V.ty = T1 - (d.sh - d.h * s1) / 2; layout();
}
function applyMode() {
  const f = SEL, done = f && f.status === "done";
  const showOrg = MODE === "cmp" || !done;
  $("img-org").style.opacity = showOrg ? 1 : 0;
  $("img-vec").style.opacity = done ? 1 : 0;
  handle.hidden = !(MODE === "cmp" && done);
  $("tag-l").hidden = $("tag-r").hidden = !(MODE === "cmp" && done);
  layout();
}
document.querySelectorAll("#t-mode button").forEach(b => b.addEventListener("click", () => {
  MODE = b.dataset.mode; document.querySelectorAll("#t-mode button").forEach(x => x.setAttribute("aria-pressed", x === b));
  showSel();
}));
document.querySelectorAll("#t-bg button").forEach(b => b.addEventListener("click", () => {
  BG = b.dataset.bg; stage.className = "stage bg-" + BG; document.querySelectorAll("#t-bg button").forEach(x => x.setAttribute("aria-pressed", x === b));
}));
$("z-in").addEventListener("click", () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1.5));
$("z-out").addEventListener("click", () => zoomAt(stage.clientWidth / 2, stage.clientHeight / 2, 1 / 1.5));
$("z-fit").addEventListener("click", fitView);
stage.addEventListener("wheel", e => { if (!SEL) return; e.preventDefault(); const r = stage.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0018)); }, { passive: false });
stage.addEventListener("dblclick", e => { if (!SEL) return; const r = stage.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, 2.5); });
const ptrs = new Map(); let drag = null, pinch = null, knobDrag = false;
$("knob").addEventListener("pointerdown", e => { e.stopPropagation(); knobDrag = true; $("knob").setPointerCapture(e.pointerId); });
$("knob").addEventListener("pointermove", e => { if (!knobDrag) return; const r = stage.getBoundingClientRect(); V.hx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); layout(); });
$("knob").addEventListener("pointerup", () => { knobDrag = false; });
$("knob").addEventListener("keydown", e => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { V.hx = Math.max(0, Math.min(1, V.hx + (e.key === "ArrowLeft" ? -0.05 : 0.05))); layout(); e.preventDefault(); } });
stage.addEventListener("pointerdown", e => {
  if (!SEL) { $("file").click(); return; }
  stage.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) { drag = { x: e.clientX, y: e.clientY, tx: V.tx, ty: V.ty }; stage.classList.add("grab"); }
  if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: V.z }; drag = null; }
});
stage.addEventListener("pointermove", e => {
  if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()], r = stage.getBoundingClientRect();
    const d = Math.hypot(a.x - b.x, a.y - b.y); const target = pinch.z * d / pinch.d;
    zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, target / V.z);
  } else if (drag) { V.tx = drag.tx + e.clientX - drag.x; V.ty = drag.ty + e.clientY - drag.y; layout(); }
});
const endPtr = e => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) { drag = null; stage.classList.remove("grab"); } };
stage.addEventListener("pointerup", endPtr); stage.addEventListener("pointercancel", endPtr);
new ResizeObserver(() => layout()).observe(stage);

function revealAnim() {
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) { V.hx = 0.5; layout(); return; }
  const t0 = performance.now(), dur = 1100;
  const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); V.hx = 0.92 - 0.42 * e; layout(); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function busy(t) { $("busy").hidden = !t; if (t) $("busy-t").textContent = t; }

/* ---------- Konturansicht ---------- */
function buildOutline(m) {
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${m.w}" height="${m.h}" viewBox="0 0 ${m.w} ${m.h}"><rect width="100%" height="100%" fill="#fff"/>`];
  for (const L of m.layers) {
    let d = "", p = 0; const r = v => Math.round(v * 100) / 100;
    for (const o of L.ops) {
      if (o === 0) { d += "M" + r(L.pts[p]) + " " + r(L.pts[p + 1]); p += 2; }
      else if (o === 1) { d += "L" + r(L.pts[p]) + " " + r(L.pts[p + 1]); p += 2; }
      else if (o === 2) { d += "C" + [0, 1, 2, 3, 4, 5].map(i => r(L.pts[p + i])).join(" "); p += 6; }
      else d += "Z";
    }
    const hex = "#" + L.rgb.map(v => v.toString(16).padStart(2, "0")).join("");
    parts.push(`<path d="${d}" fill="none" stroke="${hex === "#ffffff" ? "#9aa7b4" : hex}" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
  }
  parts.push("</svg>");
  return new Blob(parts, { type: "image/svg+xml" });
}

/* ---------- Speichern ---------- */
async function saveFile(filename, blob) {
  try {
    const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
    if (MOBILE && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename }); toast(`Bereit: ${filename}`); return;
    }
  } catch (e) { if (e && e.name === "AbortError") { toast("Abgebrochen."); return; } }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; a.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;overflow:hidden"; document.body.appendChild(a); a.click({ preventScroll: true });
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); toast(`Gespeichert: ${filename}`);
}
const outName = f => baseName(f.name) + "." + FORMATS[S.fmt].ext;
async function downloadOne(f) {
  if (!f || f.status !== "done") return;
  const b = await ensureOut(f); saveFile(outName(f), new Blob([b], { type: FORMATS[S.fmt].mime }));
}
$("b-dl").addEventListener("click", () => downloadOne(SEL));

let JSZipP = null;
function loadZip() {
  return JSZipP || (JSZipP = new Promise((ok, bad) => { if (window.JSZip) return ok(window.JSZip); const s = document.createElement("script"); s.src = "vendor/jszip.min.js"; s.onload = () => ok(window.JSZip); s.onerror = () => bad(new Error("ZIP-Modul fehlt")); document.head.appendChild(s); }));
}
async function downloadZip() {
  const done = FILES.filter(f => f.status === "done"); if (!done.length) return;
  const btns = [$("b-zip"), $("b-zip-top")]; btns.forEach(b => { b.disabled = true; b.classList.add("busy"); });
  try {
    const JSZip = await loadZip(); const zip = new JSZip(); const used = new Set();
    for (const f of done) {
      let n = outName(f), i = 2;
      if (used.has(n.toLowerCase())) n = `${baseName(f.name)}_${extName(f.name)}.${FORMATS[S.fmt].ext}`;
      while (used.has(n.toLowerCase())) n = `${baseName(f.name)}_${extName(f.name)}-${i++}.${FORMATS[S.fmt].ext}`;
      used.add(n.toLowerCase()); zip.file(n, await ensureOut(f));
    }
    const d = new Date(), p = v => String(v).padStart(2, "0");
    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
    await saveFile(`HKIMG_Vektordateien_${FORMATS[S.fmt].ext.toUpperCase()}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.zip`, new Blob([blob], { type: "application/zip" }));
  } catch (e) { toast("ZIP konnte nicht erstellt werden: " + e.message, 5000); }
  btns.forEach(b => b.classList.remove("busy")); listFoot();
}
$("b-zip").addEventListener("click", downloadZip); $("b-zip-top").addEventListener("click", downloadZip);

/* ---------- Ereignisse der Einstellungen ---------- */
let deb = null;
function retrace(delay = 350) {
  saveS(); syncUI();
  clearTimeout(deb); deb = setTimeout(() => { if (FILES.length) { firstReveal = false; restart(true); runQueue(); showSel(); } }, delay);
}
async function reformat() {
  saveS(); syncUI(); listFoot();
  for (const f of FILES) if (f.status === "done") { await ensureOut(f); drawCard(f); if (f === SEL) showSel(); }
}
document.querySelectorAll("input[name=motiv]").forEach(r => r.addEventListener("change", () => {
  S.motiv = r.value; if (PRESETS[S.preset].colors) S.colors = startColors(S.preset, S.motiv);
  if (S.motiv === "foto" && S.bg === "auto") { /* Hinweis erscheint in den Notizen */ }
  retrace(0);
}));
selPreset.addEventListener("change", () => { S.preset = selPreset.value; if (PRESETS[S.preset].colors) S.colors = startColors(S.preset, S.motiv); S.threshold = 0; retrace(0); });
for (const [id, key, out] of [["f-colors", "colors"], ["f-thr", "threshold"], ["f-detail", "detail"], ["f-smooth", "smooth"]]) {
  const el = $(id);
  el.addEventListener("input", () => { S[key] = +el.value; syncUI(); });
  el.addEventListener("change", () => { S[key] = +el.value; retrace(150); });
}
$("f-bg").addEventListener("change", () => { S.bg = $("f-bg").value; retrace(0); });
$("f-fmt").addEventListener("change", () => { S.fmt = $("f-fmt").value; reformat(); });
$("house-add").addEventListener("click", addHouse);
$("house-in").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); addHouse(); } });
$("house-in").addEventListener("input", () => { $("house-err").textContent = ""; });
$("house-list").addEventListener("click", e => { const b = e.target.closest("button[data-i]"); if (!b) return; S.house.splice(+b.dataset.i, 1); houseChanged(); });
$("house-only").addEventListener("change", e => { S.houseOnly = e.target.checked; houseChanged(); });
drawHouse();
$("fine-on").addEventListener("change", e => { S.fine = e.target.checked; retrace(0); });
$("font-on").addEventListener("change", e => { S.fontOn = e.target.checked; retrace(0); });
$("font-add").addEventListener("click", () => $("font-file").click());
$("font-file").addEventListener("change", e => { addFonts([...e.target.files]); e.target.value = ""; });
$("font-list").addEventListener("click", e => { const b = e.target.closest("button[data-k]"); if (b) removeFont(b.dataset.k); });
if ("queryLocalFonts" in window) { $("font-local").hidden = false; $("font-local").addEventListener("click", useLocalFonts); }
document.querySelectorAll("input[name=meth]").forEach(r => r.addEventListener("change", () => { S.method = r.value; retrace(0); }));
document.querySelectorAll("input[name=cs]").forEach(r => r.addEventListener("change", () => { S.cmyk = r.value === "cmyk"; reformat(); }));

/* ---------- Dateien annehmen ---------- */
$("b-add").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", e => { addFiles([...e.target.files]); e.target.value = ""; });
$("drop").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("file").click(); } });
for (const el of [$("drop"), stage]) {
  el.addEventListener("dragover", e => { e.preventDefault(); el.classList.add(el === stage ? "drag-over" : "over"); });
  el.addEventListener("dragleave", () => el.classList.remove("over", "drag-over"));
  el.addEventListener("drop", e => { e.preventDefault(); el.classList.remove("over", "drag-over"); addFiles([...e.dataTransfer.files]); });
}
window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => e.preventDefault());
window.addEventListener("paste", e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) addFiles(fs.map((f, i) => f.name && f.name !== "image.png" ? f : new File([f], `Einfügen-${Date.now()}-${i}.png`, { type: f.type }))); });

/* ---------- Installation als App ---------- */
(function () {
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  if (standalone || location.protocol === "file:") return;
  let ev = null; const btn = $("b-install");
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); ev = e; btn.hidden = false; });
  window.addEventListener("appinstalled", () => { btn.hidden = true; toast("App installiert. Du findest sie jetzt auf dem Startbildschirm."); });
  if (IOS) btn.hidden = false;
  btn.addEventListener("click", async () => {
    if (ev) { ev.prompt(); try { await ev.userChoice; } catch (e) { } ev = null; btn.hidden = true; return; }
    if (IOS) toast("In Safari: unten auf „Teilen“ tippen, dann „Zum Home-Bildschirm“.", 7000);
  });
})();

/* ---------- Dateien aus dem Teilen-Menü (Android) und „Öffnen mit“ (Windows) ---------- */
(async function () {
  if (new URLSearchParams(location.search).get("share") === "1" && "caches" in window) {
    try {
      const c = await caches.open("hkimg-vektor-share"); const keys = await c.keys(); const list = [];
      for (const k of keys) { const r = await c.match(k); list.push(new File([await r.blob()], decodeURIComponent(r.headers.get("x-name") || "geteilt.png"), { type: r.headers.get("content-type") || "" })); await c.delete(k); }
      history.replaceState(null, "", location.pathname);
      if (list.length) addFiles(list);
    } catch (e) { toast("Geteilte Dateien konnten nicht übernommen werden."); }
  }
  if ("launchQueue" in window) window.launchQueue.setConsumer(async p => { if (p.files && p.files.length) addFiles(await Promise.all(p.files.map(h => h.getFile()))); });
})();

syncUI(); showSel(); layout();
window.__hkimg = { S, FILES, addFiles }; // für Tests

/* ---------- Schriften: eigene Dateien und Schriften dieses Computers ---------- */
let FDBP = null;
const fdb = () => FDBP || (FDBP = new Promise((res, rej) => { const r = indexedDB.open("hkimg-fonts", 1); r.onupgradeneeded = () => { r.result.createObjectStore("files", { keyPath: "key" }); r.result.createObjectStore("local", { keyPath: "ps" }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const idb = async (store, mode, fn) => { const db = await fdb(); return new Promise((res, rej) => { const tx = db.transaction(store, mode), rq = fn(tx.objectStore(store)); tx.oncomplete = () => res(rq && rq.result); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); };
let UFONTS = [], LFONTS = [];
async function loadFonts() {
  try {
    UFONTS = (await idb("files", "readonly", s => s.getAll())).map(r => ({ key: r.key, name: r.name, styles: r.styles }));
    LFONTS = await idb("local", "readonly", s => s.getAll());
  } catch (e) { UFONTS = []; LFONTS = []; }
  drawFonts();
}
function fontsExtra() {
  const out = [];
  for (const u of UFONTS) u.styles.forEach((s, i) => out.push({ key: `u:${u.key}:${i}`, name: s.name, family: s.family, weight: s.weight, italic: s.italic, src: "user", sub: s.sub, desc: s.desc, present: s.present }));
  for (const l of LFONTS) for (const s of l.styles) out.push({ key: `l:${l.ps}`, name: s.name, family: s.family, weight: s.weight, italic: s.italic, src: "local", sub: s.sub, desc: s.desc, present: s.present });
  return out;
}
async function fontBytes(key) {
  if (key.startsWith("u:")) { const fk = key.slice(2, key.lastIndexOf(":")); const r = await idb("files", "readonly", s => s.get(fk)); return r ? r.buf.slice(0) : null; }
  if (key.startsWith("l:") && "queryLocalFonts" in window) { const fs = await queryLocalFonts({ postscriptNames: [key.slice(2)] }); return fs.length ? await (await fs[0].blob()).arrayBuffer() : null; }
  return null;
}
function drawFonts() {
  const chips = UFONTS.map(u => `<span class="hchip" title="${escH(u.styles.map(s => s.name).join(", "))}"><span class="aa">Aa</span>${escH(u.styles.length === 1 ? u.styles[0].name : u.name + " · " + u.styles.length + " Schnitte")}<button type="button" data-k="${escH(u.key)}" aria-label="Entfernen">×</button></span>`);
  if (LFONTS.length) chips.push(`<span class="hchip" title="Installierte Schriften dieses Computers"><span class="aa">Aa</span>${LFONTS.length} Schriften dieses Computers<button type="button" data-k="local" aria-label="Entfernen">×</button></span>`);
  $("font-list").innerHTML = chips.join("");
}
async function addFonts(files) {
  $("font-err").textContent = "";
  const bad = [];
  for (const file of files) {
    if (!/\.(ttf|otf|woff2?|ttc|otc)$/i.test(file.name)) { bad.push(file.name + ": keine Schriftdatei"); continue; }
    try {
      const buf = await file.arrayBuffer();
      const r = await call({ type: "describeFont", buf: buf.slice(0), name: file.name });
      if (!r.styles || !r.styles.length) { bad.push(file.name + ": keine lateinischen Buchstaben gefunden"); continue; }
      const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await idb("files", "readwrite", s => s.put({ key, name: file.name.replace(/\.[^.]+$/, ""), buf, styles: r.styles }));
    } catch (e) { bad.push(file.name + ": " + (e.message || "nicht lesbar")); }
  }
  $("font-err").textContent = bad.join(" · ");
  await loadFonts(); fontsChanged();
}
async function removeFont(k) {
  if (k === "local") { await idb("local", "readwrite", s => s.clear()); }
  else await idb("files", "readwrite", s => s.delete(k));
  await loadFonts(); fontsChanged();
}
function fontsChanged() { for (const f of FILES) f.fontForce = null; if (FILES.length && S.fontOn) retrace(0); }
async function useLocalFonts() {
  const btn = $("font-local"), label = btn.textContent;
  try {
    const all = await queryLocalFonts();
    const known = new Set(LFONTS.map(l => l.ps)), todo = [], seen = new Set();
    for (const fd of all) { if (known.has(fd.postscriptName) || seen.has(fd.postscriptName)) continue; seen.add(fd.postscriptName); todo.push(fd); }
    btn.disabled = true; let done = 0;
    for (const fd of todo) {
      btn.textContent = `Schriften werden gelesen … ${++done} / ${todo.length}`;
      try {
        const buf = await (await fd.blob()).arrayBuffer();
        const r = await call({ type: "describeFont", buf, name: fd.fullName });
        let st = (r.styles || []).filter(s => !s.sub || !s.sub.ps || s.sub.ps === fd.postscriptName);
        if (!st.length) continue;
        st = st.filter(s => !s.sub || !s.sub.coords).slice(0, 1).concat(st.filter(s => s.sub && s.sub.coords).slice(0, 9));
        st.forEach(s => { s.name = s.sub && s.sub.coords ? s.name : fd.fullName; s.sub = Object.assign({}, s.sub, { ps: fd.postscriptName }); });
        await idb("local", "readwrite", s => s.put({ ps: fd.postscriptName, name: fd.fullName, styles: st }));
      } catch (e) { }
    }
    await loadFonts(); fontsChanged();
  } catch (e) {
    $("font-err").textContent = e && e.name === "NotAllowedError" ? "Zugriff auf die Schriften wurde nicht erlaubt." : "Schriften dieses Computers konnten nicht gelesen werden.";
  } finally { btn.disabled = false; btn.textContent = label; }
}
function fontNotes(f, n) {
  const fi = f.model.stats.fonts; if (!fi || !S.fontOn) return;
  if (fi.error && !(fi.lines || []).length) { n.push(["warn", "Schrifterkennung nicht möglich: " + escH(fi.error)]); return; }
  for (const L of fi.lines || []) {
    const alts = (L.alts || []).map(a => `<button type="button" class="note-btn" data-font="${escH(a.key)}">${escH(a.name)}</button>`).join("");
    const reset = f.fontForce ? `<button type="button" class="note-btn" data-font="">Automatisch</button>` : "";
    if (L.replaced) n.push(["info", `<b>Schrift erkannt: ${escH(L.name)}</b> (${L.score} % Übereinstimmung). ${L.replaced} von ${L.total} Zeichen sind als echte Schrift gesetzt („${escH(L.text)}“).${alts || reset ? `<span class="fchips">Andere Schrift: ${reset}${alts}</span>` : ""}`]);
    else if (L.lettering) n.push(["info", `Schriftzug „${escH(L.text)}“ ist gezeichnet (Logo-Lettering, keine Satzschrift) und wurde nachgezeichnet. Am ähnlichsten: ${escH(L.name)}.<span class="fchips"><button type="button" class="note-btn" data-font="${escH(L.key)}">Trotzdem ${escH(L.name)} verwenden</button><button type="button" class="note-btn" data-fontadd="1">Eigene Schrift hinzufügen</button></span>`]);
    else if (L.score >= 60) n.push(["warn", `Schrift nicht sicher erkannt. Am ähnlichsten: <b>${escH(L.name)}</b> (${L.score} %). Diese Zeile wurde nachgezeichnet.<span class="fchips"><button type="button" class="note-btn" data-font="${escH(L.key)}">${escH(L.name)} verwenden</button>${alts}<button type="button" class="note-btn" data-fontadd="1">Eigene Schrift hinzufügen</button></span>`]);
  }
}
function forceFont(f, key) {
  if (!f) return;
  f.fontForce = key; f.status = "wait"; f.p = 0; f.text = "Wartet"; drawCard(f); listFoot(); runQueue();
}
loadFonts();
