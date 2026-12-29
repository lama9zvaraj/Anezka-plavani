/* Fotky k závodním časům: tlačítka u startů, galerie, nahrávání a prohlížení.
   Kam se fotky ukládají, řeší "backend", který předá stránka:
     src(foto, "thumb"|"full") -> Promise<url>
     upload(startId, druh, {full, thumb, w, h}, pin) -> Promise<foto>
     setKind(foto, druh, pin), remove(foto, pin) -> Promise
     pin: {get, set} nebo null, když úložiště PIN nepotřebuje
   foto = {id, race, kind: "zavod"|"vyhlaseni", w, h, added} */
window.Fotky = (() => {
const KINDS = {zavod: "Závod", vyhlaseni: "Vyhlášení"};
const FULL = 1800, THUMB = 420, PAGE = 12;
let cfg, photos = [], supported = false, locked = false, canAdd = false;
let galId = null, busy = false, filterKind = "", shown = PAGE;
let lbList = [], lbI = 0, lbArmed = false;
let gal, lb;
const el = id => document.getElementById(id);
const esc = s => cfg.esc(s);
const raceOf = id => cfg.races().find(r => r.id === id);
const of = id => photos.filter(p => p.race === id).sort((a,b) => String(a.added).localeCompare(String(b.added)));
const word = n => n === 1 ? "fotka" : n >= 2 && n <= 4 ? "fotky" : "fotek";
const errText = e => e && e.error === "pin" ? "Nesprávný PIN." : e && e.error ? String(e.error) : e && e.message ? e.message : "Zkuste to prosím znovu.";

// Nejvyšší rozlišení pro web + malý náhled. Překreslením zmizí i údaje o místě pořízení (GPS).
async function decode(file){
  try { return await createImageBitmap(file, {imageOrientation: "from-image"}); } catch(e){}
  const url = URL.createObjectURL(file);
  try { const im = new Image(); im.src = url; await im.decode(); return im; }
  catch(e){ throw {error: "Tento formát prohlížeč neumí otevřít, uložte fotku jako JPG."}; }
  finally { URL.revokeObjectURL(url); }
}
async function scaled(src, max, q){
  const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height, k = Math.min(1, max / Math.max(W, H));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(W*k)); c.height = Math.max(1, Math.round(H*k));
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, "image/jpeg", q));
  if (!blob) throw {error: "Fotku se nepodařilo zmenšit."};
  return {blob, w: c.width, h: c.height};
}
async function prepare(file){
  const im = await decode(file);
  const full = await scaled(im, FULL, .84), thumb = await scaled(im, THUMB, .78);
  if (im.close) im.close();
  return {full: full.blob, thumb: thumb.blob, w: full.w, h: full.h};
}

function tile(p, caption){
  const r = raceOf(p.race);
  return `<button type="button" class="fph" data-ph="${esc(p.id)}" aria-label="Zobrazit fotku: ${esc(KINDS[p.kind] || "")}, ${esc(r ? cfg.label(r).title : "")}">
    <span class="pic"><img alt="" data-src="${esc(p.id)}"><span class="tagk ${p.kind === "vyhlaseni" ? "vyhlaseni" : ""}">${esc(KINDS[p.kind] || "Foto")}</span></span>
    ${caption && r ? `<span class="cap"><b>${esc(cfg.label(r).title)}</b><span>${esc(cfg.label(r).sub)}</span></span>` : ""}</button>`;
}
function wire(box, list){
  box.querySelectorAll("img[data-src]").forEach(im => {
    const p = list.find(x => x.id === im.dataset.src); im.removeAttribute("data-src");
    cfg.backend.src(p, "thumb").then(u => { im.src = u; }, () => { im.parentNode.title = "Náhled se nepodařilo načíst"; });
  });
  box.querySelectorAll("[data-ph]").forEach(b => b.onclick = () => openLb(list, list.findIndex(x => x.id === b.dataset.ph)));
}

// ---------- sekce se všemi fotkami (řídí se filtry stránky) ----------
let lastRaces = [];
function renderSection(list){
  if (list) lastRaces = list;
  const box = el("photoCard"); if (!box) return;
  box.hidden = !supported; if (!supported) return;
  const head = `<div class="sh"><h2>Fotky ze závodů</h2><span class="sub">${locked ? "" : "Fotky přidáte u konkrétního času v seznamu startů."}</span></div>`;
  if (locked){
    box.innerHTML = head + `<form class="fpin"><label for="phPin">Fotky jsou chráněné PIN kódem:</label><input id="phPin" type="password" inputmode="numeric" autocomplete="current-password"><button class="btn primary" type="submit">Zobrazit</button></form>`;
    box.querySelector("form").onsubmit = e => { e.preventDefault(); cfg.backend.pin.set(el("phPin").value.trim()); cfg.reload(); };
    return;
  }
  const order = new Map(lastRaces.map(r => [r.id, r]));
  const all = photos.filter(p => order.has(p.race)).sort((a,b) => order.get(b.race).date.localeCompare(order.get(a.race).date) || String(a.added).localeCompare(String(b.added)));
  const vis = all.filter(p => !filterKind || p.kind === filterKind), page = vis.slice(0, shown);
  const chip = (k, t) => `<button type="button" class="chip" data-k="${k}" aria-pressed="${filterKind === k}">${t} (${all.filter(p => !k || p.kind === k).length})</button>`;
  box.innerHTML = head + (all.length ? `<div class="chips" style="margin-bottom:14px" role="group" aria-label="Druh fotek">${chip("", "Vše")}${chip("zavod", "Závod")}${chip("vyhlaseni", "Vyhlášení")}</div>` : "") +
    (page.length ? `<div class="fgridp">${page.map(p => tile(p, true)).join("")}</div>` : `<div class="empty-state">${photos.length ? "Výběru neodpovídá žádná fotka." : "Zatím tu nejsou žádné fotky."}</div>`) +
    (vis.length > page.length ? `<div style="margin-top:14px"><button type="button" class="btn" id="phMore">Zobrazit další (zbývá ${vis.length - page.length})</button></div>` : "");
  box.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { filterKind = b.dataset.k; shown = PAGE; renderSection(); });
  if (el("phMore")) el("phMore").onclick = () => { shown += PAGE; renderSection(); };
  wire(box, vis);
}

// ---------- fotky jednoho startu ----------
function buildDialogs(){
  gal = document.createElement("dialog"); gal.className = "fgal"; gal.setAttribute("aria-labelledby", "galT");
  gal.innerHTML = `<div class="fgal-in"><div class="fgal-top"><div><h3 id="galT"></h3><div class="note" id="galS"></div></div><button type="button" class="btn" id="galX">Zavřít</button></div>
    <div class="fgridp" id="galG"></div><div class="note" id="galE"></div>
    <div id="galA"><div class="field" id="galP" style="margin-bottom:12px;max-width:220px"><label for="galPin">PIN pro zápis</label><input id="galPin" type="password" inputmode="numeric" autocomplete="current-password"></div>
    <div class="fadd"><button type="button" class="btn primary" data-add="zavod">+ Fotky ze závodu</button><button type="button" class="btn primary" data-add="vyhlaseni">+ Fotky z vyhlášení</button></div>
    <input type="file" id="galF" accept="image/*" multiple hidden></div>
    <div id="galM" role="status" class="note"></div><div class="err" id="galErr" role="alert"></div></div>`;
  lb = document.createElement("dialog"); lb.className = "flb"; lb.setAttribute("aria-label", "Fotka");
  lb.innerHTML = `<div class="flb-pic" id="lbPic"><img id="lbImg" alt=""><button type="button" class="nav p" id="lbP" aria-label="Předchozí fotka">‹</button><button type="button" class="nav n" id="lbN" aria-label="Další fotka">›</button><div class="flb-msg" id="lbM" role="status"></div></div>
    <div class="flb-bar"><div class="cap" id="lbC"></div><button type="button" class="btn" id="lbK"></button><button type="button" class="btn danger" id="lbD">Smazat</button><button type="button" class="btn" id="lbX">Zavřít</button></div>`;
  document.body.append(gal, lb);
  el("galX").onclick = () => gal.close();
  gal.addEventListener("cancel", e => { if (busy) e.preventDefault(); });
  let kind = "zavod";
  gal.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
    el("galErr").textContent = "";
    if (cfg.backend.pin && !el("galPin").value.trim()){ el("galErr").textContent = "Zadejte PIN pro zápis."; el("galPin").focus(); return; }
    kind = b.dataset.add; el("galF").value = ""; el("galF").click();
  });
  el("galF").onchange = e => addFiles([...e.target.files], kind);
  el("lbX").onclick = () => lb.close();
  el("lbP").onclick = () => step(-1); el("lbN").onclick = () => step(1);
  lb.addEventListener("keydown", e => { if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); });
  lb.addEventListener("close", () => { el("lbImg").removeAttribute("src"); });
  let x0 = null;
  el("lbPic").addEventListener("touchstart", e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, {passive: true});
  el("lbPic").addEventListener("touchend", e => { if (x0 == null || (window.visualViewport && visualViewport.scale > 1.05)) return; const d = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(d) > 50) step(d < 0 ? 1 : -1); });
  el("lbK").onclick = async () => {
    const p = lbList[lbI], k = p.kind === "vyhlaseni" ? "zavod" : "vyhlaseni";
    await lbAct(async pin => { await cfg.backend.setKind(p, k, pin); const q = photos.find(x => x.id === p.id); if (q) q.kind = k; p.kind = k; });
  };
  el("lbD").onclick = async () => {
    if (!lbArmed){ lbArmed = true; el("lbD").textContent = "Opravdu smazat?"; return; }
    const p = lbList[lbI];
    await lbAct(async pin => { await cfg.backend.remove(p, pin); photos = photos.filter(x => x.id !== p.id); lbList = lbList.filter(x => x.id !== p.id); lbI = Math.min(lbI, lbList.length - 1); });
  };
}
async function lbAct(fn){
  if (busy) return; busy = true; el("lbM").textContent = "Ukládám…";
  const pin = !cfg.backend.pin ? "" : gal.open ? el("galPin").value.trim() : cfg.backend.pin.get();
  try { await fn(pin); if (cfg.backend.pin) cfg.backend.pin.set(pin); el("lbM").textContent = ""; refresh(); if (lbList.length) showLb(); else lb.close(); }
  catch(e){ el("lbM").textContent = "Nepovedlo se. " + (e && e.error === "pin" ? "Úpravy vyžadují PIN pro zápis, zadejte ho v okně s fotkami u daného času." : errText(e)); }
  finally { busy = false; }
}
function open(id){
  const r = raceOf(id); if (!r) return;
  galId = id; el("galErr").textContent = ""; el("galM").textContent = "";
  el("galT").textContent = cfg.label(r).title; el("galS").textContent = cfg.label(r).sub;
  el("galP").hidden = !cfg.backend.pin; el("galPin").value = cfg.backend.pin ? cfg.backend.pin.get() : "";
  renderGal(); if (!gal.open) gal.showModal();
}
function renderGal(){
  const l = of(galId); el("galG").innerHTML = l.map(p => tile(p, false)).join(""); el("galG").hidden = !l.length;
  el("galE").textContent = l.length ? "" : "U tohoto času zatím nejsou žádné fotky.";
  el("galA").hidden = !canAdd; wire(el("galG"), l);
}
async function addFiles(files, kind){
  if (!files.length || busy) return;
  busy = true; const id = galId, pin = cfg.backend.pin ? el("galPin").value.trim() : ""; let ok = 0; const bad = [];
  gal.querySelectorAll("button").forEach(b => b.disabled = true);
  try {
    for (let i = 0; i < files.length; i++){
      el("galM").textContent = files.length > 1 ? `Nahrávám ${i+1} z ${files.length}…` : "Nahrávám fotku…";
      try {
        const p = await cfg.backend.upload(id, kind, await prepare(files[i]), pin);
        if (!photos.some(x => x.id === p.id)) photos.push(p);
        ok++; if (cfg.backend.pin) cfg.backend.pin.set(pin); renderGal(); gal.querySelectorAll("button").forEach(b => b.disabled = true);
      } catch(e){ bad.push(`${files[i].name}: ${errText(e)}`); if (e && e.error === "pin") break; }
    }
  } finally {
    busy = false; gal.querySelectorAll("button").forEach(b => b.disabled = false);
    el("galM").textContent = ok ? `Uloženo: ${ok} ${word(ok)}.` : "";
    el("galErr").textContent = bad.length ? "Nepodařilo se nahrát. " + bad.join(" ") : "";
    refresh();
  }
}
function refresh(){ if (gal.open && !busy) renderGal(); cfg.onChange(); }

// ---------- prohlížeč ----------
function openLb(list, i){ lbList = [...list]; lbI = i; showLb(); if (!lb.open) lb.showModal(); }
function step(d){ if (busy || lbList.length < 2) return; lbI = (lbI + d + lbList.length) % lbList.length; showLb(); }
function showLb(){
  const p = lbList[lbI], r = raceOf(p.race), im = el("lbImg"); lbArmed = false;
  el("lbD").textContent = "Smazat"; el("lbD").hidden = el("lbK").hidden = !canAdd;
  el("lbK").textContent = p.kind === "vyhlaseni" ? "Přesunout do „Závod“" : "Přesunout do „Vyhlášení“";
  el("lbP").hidden = el("lbN").hidden = lbList.length < 2;
  el("lbC").innerHTML = `<b>${esc(KINDS[p.kind] || "Foto")}${r ? " · " + esc(cfg.label(r).title) : ""}</b>${lbList.length > 1 ? ` <span style="opacity:.75">${lbI+1}/${lbList.length}</span>` : ""}<br><span style="opacity:.8">${r ? esc(cfg.label(r).sub) : ""}</span>`;
  el("lbM").textContent = "Načítám…"; im.removeAttribute("src"); im.alt = `${KINDS[p.kind] || "Foto"}${r ? ", " + cfg.label(r).title : ""}`;
  const cur = () => lbList[lbI] === p; let full = false;
  cfg.backend.src(p, "thumb").then(u => { if (cur() && !full) im.src = u; }, () => {});
  cfg.backend.src(p, "full").then(u => { if (cur()){ full = true; im.src = u; el("lbM").textContent = ""; } }, e => { if (cur()) el("lbM").textContent = "Fotku se nepodařilo načíst. " + errText(e); });
}

return {
  init(c){ cfg = c; buildDialogs(); },
  set(s){ if (s.photos) photos = s.photos.filter(p => p && p.id && p.race); if ("supported" in s) supported = s.supported; if ("locked" in s) locked = s.locked; if ("canAdd" in s) canAdd = s.canAdd; if (gal.open && !busy) renderGal(); },
  get active(){ return supported && !locked; },
  count: id => of(id).length,
  word,
  forget(id){ photos = photos.filter(p => p.race !== id); },
  async removeAll(id){ for (const p of of(id)){ await cfg.backend.remove(p); photos = photos.filter(x => x.id !== p.id); } },
  cell(id){ const n = of(id).length; return n ? `<button type="button" class="iconbtn fcount has" data-foto="${esc(id)}" aria-label="Zobrazit fotky (${n})">📷 ${n}</button>` : canAdd ? `<button type="button" class="iconbtn fcount" data-foto="${esc(id)}" aria-label="Přidat fotku">+ foto</button>` : ""; },
  bind(box){ box.querySelectorAll("[data-foto]").forEach(b => b.onclick = () => open(b.dataset.foto)); },
  open, renderSection
};
})();
