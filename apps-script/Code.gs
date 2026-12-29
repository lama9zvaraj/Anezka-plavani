/**
 * Anežka – plavecké časy: backend v Google tabulce.
 *
 * Skript patří k tabulce Google (Rozšíření → Apps Script). Stránka na GitHub Pages
 * přes něj čte všechny starty a zapisuje nové.
 *
 * Nastavení (jednou):
 *  1. Nastavení projektu (ozubené kolo) → Vlastnosti skriptu → přidat:
 *       PIN        = kód pro přidávání a úpravy časů (povinné)
 *       PIN_CTENI  = kód pro prohlížení (nepovinné; když chybí, data může číst kdokoli s odkazem na stránku)
 *  2. Nasadit → Nové nasazení → Typ: Webová aplikace
 *       Spustit jako: Já
 *       Kdo má přístup: Kdokoli
 *  3. Zkopírovat adresu webové aplikace (končí /exec) do index.html, proměnná API_URL.
 *
 * Fotky: jednou spusťte funkci povolitFotky (vybrat v nabídce nahoře → Spustit, povolit přístup k Disku).
 * Založí na Disku soukromou složku „Anežka – fotky ze závodů“. Soubory se nikdy nesdílejí odkazem,
 * stránka je dostane jen přes tento skript a vždy až po zadání PIN nebo PIN_CTENI.
 *
 * Data jsou v listu „Starty“, jeden řádek = jeden start. List se založí sám.
 * Čas je ve sloupci cas_s v sekundách (např. 83.45); sloupec cas je jen pro čtení očima.
 */

const SPREADSHEET_ID = '1mo_KOOgNeSefVr5xrfUllSS0hSAAraXhJJRghF7DVuk'; // tabulka „Anežka – závody“
const SHEET_NAME = 'Starty';
const COLS = ['id', 'datum', 'styl', 'trat_m', 'cas', 'cas_s', 'umisteni', 'zavody', 'poznamka',
  'r2014_nejrychlejsi_s', 'r2014_poradi', 'r2014_pocet', 'bazen_m', 'souteze', 'souteze_id',
  'neuplne_srovnani', 'mezicasy', 'cas_excel_s', 'zdroj'];
const STROKES = ['kraul', 'znak', 'prsa', 'motyl', 'polohovy'];

function doGet(e) {
  const p = (e && e.parameter) || {};
  const auth = checkPin_(p.pin);
  if (auth.error && auth.error !== 'pin') return json_({ ok: false, error: auth.error });
  if (prop_('PIN_CTENI') && !auth.read) return json_({ ok: false, error: 'pin' });
  try {
    const out = { ok: true, rows: readAll_() };
    if (auth.read) out.photos = photoRows_().map(publicPhoto_); else out.photosLocked = true;
    return json_(out);
  }
  catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); }
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad_json' }); }
  const pin = prop_('PIN');
  if (!pin) return json_({ ok: false, error: 'no_pin_set' });
  const auth = checkPin_(body.pin);
  if (auth.error) return json_({ ok: false, error: auth.error });
  if (body.action === 'photoData') {      // jen čtení: stačí PIN_CTENI a není potřeba zámek
    try { return json_({ ok: true, data: photoData_(body.ids, body.size) }); }
    catch (err) { return json_({ ok: false, error: String(err && err.message || err) }); }
  }
  if (!auth.write) return json_({ ok: false, error: 'pin' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (body.action === 'save') { saveRow_(validate_(body.row)); return json_({ ok: true }); }
    if (body.action === 'delete') {
      const id = String(body.id || '');
      const done = deleteRow_(id);
      if (done) photoRows_().filter(f => f.race === id).forEach(f => photoDelete_(f.id));
      return json_({ ok: done });
    }
    if (body.action === 'photoAdd') { return json_({ ok: true, photo: photoAdd_(body) }); }
    if (body.action === 'photoKind') { photoKind_(String(body.id || ''), body.kind); return json_({ ok: true }); }
    if (body.action === 'photoDelete') { photoDelete_(String(body.id || '')); return json_({ ok: true }); }
    if (body.action === 'import') {
      const sh = sheet_();
      if (sh.getLastRow() > 1) return json_({ ok: false, error: 'not_empty' });
      const rows = (body.rows || []).map(validate_).map(toRow_);
      if (rows.length) sh.getRange(2, 1, rows.length, COLS.length).setValues(rows);
      return json_({ ok: true, imported: rows.length });
    }
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

// ---------- tabulka ----------
function sheet_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('B2:B').setNumberFormat('yyyy-mm-dd');
    sh.getRange('E2:E').setNumberFormat('@');
  }
  return sh;
}

function readAll_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, COLS.length).getValues();
  const tz = Session.getScriptTimeZone();
  const out = [];
  values.forEach(v => {
    const r = {}; COLS.forEach((c, i) => r[c] = v[i]);
    if (!r.id) return;
    const date = r.datum instanceof Date ? Utilities.formatDate(r.datum, tz, 'yyyy-MM-dd') : String(r.datum).trim();
    const time = typeof r.cas_s === 'number' ? r.cas_s : parseTime_(String(r.cas));
    if (!date || time == null) return;
    const doc = { id: String(r.id), date: date, stroke: String(r.styl), distance: Number(r.trat_m), time: time,
      place: r.umisteni === '' ? null : Number(r.umisteni), race: String(r.zavody || ''), source: String(r.zdroj || '') };
    if (r.poznamka !== '') doc.note = String(r.poznamka);
    if (r.r2014_nejrychlejsi_s !== '') {
      doc.csps = { best2014: Number(r.r2014_nejrychlejsi_s) };
      if (r.r2014_poradi !== '') doc.csps.rank2014 = Number(r.r2014_poradi);
      if (r.r2014_pocet !== '') doc.csps.n2014 = Number(r.r2014_pocet);
      if (r.bazen_m !== '') doc.csps.pool = Number(r.bazen_m);
      if (r.souteze !== '') doc.csps.competition = String(r.souteze);
      if (r.souteze_id !== '') doc.csps.competitionId = Number(r.souteze_id);
      if (r.neuplne_srovnani === true || r.neuplne_srovnani === 'ano') doc.csps.partial = true;
    }
    if (r.mezicasy !== '') { try { doc.splits = JSON.parse(r.mezicasy); } catch (e) {} }
    if (r.cas_excel_s !== '') doc.excelTime = Number(r.cas_excel_s);
    out.push(doc);
  });
  return out;
}

function validate_(d) {
  if (!d || typeof d !== 'object') throw new Error('Chybí data startu.');
  const id = String(d.id || '');
  if (!/^[A-Za-z0-9_.:+-]{1,80}$/.test(id)) throw new Error('Neplatné id.');
  if (STROKES.indexOf(d.stroke) < 0) throw new Error('Neznámý styl.');
  if (!(Number(d.distance) > 0)) throw new Error('Neplatná trať.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.date))) throw new Error('Neplatné datum.');
  if (!(Number(d.time) > 0)) throw new Error('Neplatný čas.');
  return d;
}

function toRow_(d) {
  const c = d.csps || {};
  const dp = String(d.date).split('-').map(Number);
  return [
    String(d.id), new Date(dp[0], dp[1] - 1, dp[2], 12), d.stroke, Number(d.distance), fmtTime_(Number(d.time)), Number(d.time),
    d.place == null ? '' : Number(d.place), String(d.race || '').slice(0, 300), String(d.note || '').slice(0, 500),
    c.best2014 == null ? '' : Number(c.best2014), c.rank2014 == null ? '' : Number(c.rank2014), c.n2014 == null ? '' : Number(c.n2014),
    c.pool == null ? '' : Number(c.pool), c.competition || '', c.competitionId == null ? '' : Number(c.competitionId),
    c.partial ? 'ano' : '', d.splits ? JSON.stringify(d.splits) : '', d.excelTime == null ? '' : Number(d.excelTime), d.source || 'manual'
  ];
}

function saveRow_(d) {
  const sh = sheet_();
  const row = toRow_(d);
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === row[0]) { writeRow_(sh, i + 2, row); return; }
    }
  }
  writeRow_(sh, last + 1, row);
}

function writeRow_(sh, r, row) {
  sh.getRange(r, 1, 1, COLS.length).setValues([row]);
  sh.getRange(r, 2).setNumberFormat('yyyy-mm-dd');
  sh.getRange(r, 5).setNumberFormat('@');
}

function deleteRow_(id) {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return false;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) { sh.deleteRow(i + 2); return true; }
  }
  return false;
}

// ---------- fotky ----------
// List „Fotky“: jeden řádek = jedna fotka. Obrázky jsou v soukromé složce na Disku majitele skriptu.
const PHOTO_SHEET = 'Fotky';
const PHOTO_COLS = ['id', 'start_id', 'druh', 'soubor_id', 'nahled_id', 'sirka', 'vyska', 'pridano'];
const PHOTO_KINDS = ['zavod', 'vyhlaseni'];
const PHOTO_FOLDER = 'Anežka – fotky ze závodů';
const PHOTO_MAX_B64 = 6000000;   // cca 4,5 MB; stránka posílá zmenšené fotky kolem 0,5 MB

function povolitFotky() {
  photoSheet_();
  const f = photoFolder_();
  console.log('Hotovo. Složka na Disku: ' + f.getUrl());
}

function photoFolder_() {
  const id = prop_('SLOZKA_FOTEK');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder(PHOTO_FOLDER);
  PropertiesService.getScriptProperties().setProperty('SLOZKA_FOTEK', f.getId());
  return f;
}

function photoSheet_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(PHOTO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(PHOTO_SHEET);
    sh.getRange(1, 1, 1, PHOTO_COLS.length).setValues([PHOTO_COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('H2:H').setNumberFormat('@');
  }
  return sh;
}

function photoRows_() {
  const sh = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(PHOTO_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, PHOTO_COLS.length).getValues()
    .map((v, i) => ({ row: i + 2, id: String(v[0]), race: String(v[1]), kind: String(v[2]), full: String(v[3]), thumb: String(v[4]),
      w: Number(v[5]), h: Number(v[6]), added: String(v[7]) }))
    .filter(f => f.id);
}
function publicPhoto_(f) { return { id: f.id, race: f.race, kind: f.kind, w: f.w, h: f.h, added: f.added }; }

function photoJpeg_(b64, name) {
  const s = String(b64 || '');
  if (!s || s.length > PHOTO_MAX_B64) throw new Error('Fotka je prázdná nebo moc velká.');
  const bytes = Utilities.base64Decode(s);
  if ((bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8) throw new Error('Soubor není fotka JPG.');
  return Utilities.newBlob(bytes, 'image/jpeg', name);
}

function photoAdd_(b) {
  if (PHOTO_KINDS.indexOf(b.kind) < 0) throw new Error('Neznámý druh fotky.');
  const race = String(b.race || '');
  const start = readAll_().filter(r => r.id === race)[0];
  if (!start) throw new Error('Start k fotce v tabulce není.');
  const id = 'f-' + Utilities.getUuid();
  const name = [start.date, start.stroke, start.distance + 'm', b.kind, id.slice(2, 10)].join('_');
  const fullBlob = photoJpeg_(b.full, name + '.jpg'), thumbBlob = photoJpeg_(b.thumb, name + '_nahled.jpg');
  const folder = photoFolder_(), full = folder.createFile(fullBlob);
  let thumb = null;
  try {
    thumb = folder.createFile(thumbBlob);
    const f = { id: id, race: race, kind: b.kind, w: Number(b.w) || 0, h: Number(b.h) || 0, added: new Date().toISOString() };
    photoSheet_().appendRow([f.id, f.race, f.kind, full.getId(), thumb.getId(), f.w, f.h, f.added]);
    return f;
  } catch (e) {            // nenechat na Disku soubor, o kterém tabulka neví
    full.setTrashed(true); if (thumb) thumb.setTrashed(true);
    throw e;
  }
}

function photoFind_(id) {
  const f = photoRows_().filter(x => x.id === id)[0];
  if (!f) throw new Error('Fotka v tabulce není.');
  return f;
}
function photoKind_(id, kind) {
  if (PHOTO_KINDS.indexOf(kind) < 0) throw new Error('Neznámý druh fotky.');
  photoSheet_().getRange(photoFind_(id).row, 3).setValue(kind);
}
function photoDelete_(id) {      // soubory jdou do koše na Disku, 30 dní je lze obnovit
  const f = photoFind_(id);
  [f.full, f.thumb].forEach(x => { try { DriveApp.getFileById(x).setTrashed(true); } catch (e) { console.warn(String(e)); } });
  photoSheet_().deleteRow(f.row);
}
function photoMove_(from, to) {
  photoRows_().filter(f => f.race === from).forEach(f => photoSheet_().getRange(f.row, 2).setValue(to));
}
function photoData_(ids, size) {
  const want = (Array.isArray(ids) ? ids : []).slice(0, size === 'full' ? 1 : 12).map(String);
  const out = {};
  photoRows_().filter(f => want.indexOf(f.id) >= 0).forEach(f => {
    try { out[f.id] = Utilities.base64Encode(DriveApp.getFileById(size === 'full' ? f.full : f.thumb).getBlob().getBytes()); }
    catch (e) { console.warn(String(e)); }
  });
  return out;
}

// ---------- pomocné ----------
// Kontrola PINu s brzdou proti hádání: po 30 chybných pokusech se na 10 minut zastaví.
function checkPin_(given) {
  const pin = prop_('PIN'), readPin = prop_('PIN_CTENI'), g = String(given || '');
  if (!g) return { error: 'pin' };
  const cache = CacheService.getScriptCache(), bad = Number(cache.get('pin_chyby') || 0);
  if (bad >= 30) return { error: 'Příliš mnoho chybných PINů, zkuste to za 10 minut.' };
  if (pin && g === pin) return { read: true, write: true };
  if (readPin && g === readPin) return { read: true };
  cache.put('pin_chyby', String(bad + 1), 600);
  return { error: 'pin' };
}
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fmtTime_(t) {
  const m = Math.floor(t / 60), s = t - m * 60;
  let ss = s.toFixed(2); if (m && s < 10) ss = '0' + ss;
  return m ? m + ':' + ss : ss;
}
function parseTime_(s) {
  s = s.trim().replace(',', '.');
  let m = s.match(/^(\d{1,2})[:.](\d{1,2})[.:](\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]) + Number('0.' + m[3]);
  m = s.match(/^(\d{1,2}):(\d{1,2})$/); if (m) return Number(m[1]) * 60 + Number(m[2]);
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Plavání')
    .addItem('Stáhnout nové výsledky z ČSPS', 'stahnoutZMenu')
    .addItem('Zapnout noční stahování', 'zapnoutAutomatickeStahovani')
    .addToUi();
}
function stahnoutZMenu() {
  const a = stahnoutNoveVysledky();
  SpreadsheetApp.getUi().alert(a.length ? 'Doplněno ' + a.length + ' startů:\n' + a.join('\n') : 'Nic nového.');
}

// ---------- automatické doplňování z vysledky.czechswimming.cz ----------
// Jednou spusťte funkci zapnoutAutomatickeStahovani (vybrat v nabídce nahoře → Spustit, povolit přístup).
// Pak se každou noc mezi 3. a 4. hodinou doplní nové starty z oficiálních výsledků ČSPS.
const CSPS_API = 'https://vysledky.czechswimming.cz/cz.zma.csps.portal.rest/api/public';
const CSPS_USER = 63455646;   // Anežka, ročník 2014
const CSPS_YEAR = 2014;
const CSPS_STROKE = { K: 'kraul', Z: 'znak', P: 'prsa', M: 'motyl', O: 'polohovy' };

function zapnoutAutomatickeStahovani() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'stahnoutNoveVysledky')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('stahnoutNoveVysledky').timeBased().everyDays(1).atHour(3).create();
  return stahnoutNoveVysledky();
}

function vypnoutAutomatickeStahovani() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'stahnoutNoveVysledky')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function stahnoutNoveVysledky() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return stahnout_(); } finally { lock.releaseLock(); }
}

function stahnout_() {
  const comps = cspsGet_('/user-profiles/' + CSPS_USER + '/competitions');
  const have = {};
  const rows = readAll_();
  rows.forEach(r => { if (r.csps && r.csps.competitionId) have[key_(r.csps.competitionId, r.stroke, r.distance, r.time)] = 1; });
  // ručně zadané starty bez vazby na ČSPS: shoda podle stylu, trati, času a data (±3 dny)
  const manual = rows.filter(r => !(r.csps && r.csps.competitionId));
  const findManual = (row) => manual.filter(r => r.stroke === row.stroke && r.distance === row.distance &&
    Math.round(r.time * 100) === Math.round(row.time * 100) &&
    Math.abs(new Date(r.date) - new Date(row.date)) <= 3 * 864e5);
  const added = [];
  comps.forEach(c => {
    const mine = (c.competitionCategories || []).filter(x => !x.relayPart && !/x/.test(x.disciplineCode) && x.time > 0);
    const todo = mine.filter(x => {
      const p = String(x.disciplineCode).split(' ');
      return CSPS_STROKE[p[1]] && !have[key_(c.competitionId, CSPS_STROKE[p[1]], Number(p[0]), x.time / 1000)];
    });
    if (!todo.length) return;
    const comp = cspsGet_('/competitions/' + c.competitionId);
    const cats = [];
    (comp.halfDayDtos || []).forEach(h => (h.categoryDtos || []).forEach(cd => cats.push(cd)));
    todo.forEach(x => {
      const p = x.disciplineCode.split(' ');
      const ids = cats.filter(cd => cd.disciplineAbbrev === x.disciplineCode && cd.gender === 'FEMALE')
        .map(cd => cd.competitionCategoryId);
      if (ids.indexOf(x.competitionCategoryId) < 0) ids.push(x.competitionCategoryId);
      const best = {};
      cspsGetAll_(ids.map(id => '/competitions/categories/' + id + '/outputs')).forEach(o => {
        ((o && o.singleOutputs) || []).forEach(s => {
          if (s.birthYear !== CSPS_YEAR || !(s.time > 0)) return;
          best[s.userId] = Math.min(best[s.userId] || Infinity, s.time);
        });
      });
      const times = Object.keys(best).map(k => best[k]).sort((a, b) => a - b);
      const row = {
        id: 'c-' + x.competitionCategoryId, date: String(x.date).slice(0, 10),
        stroke: CSPS_STROKE[p[1]], distance: Number(p[0]), time: x.time / 1000,
        place: x.order || null, race: c.title, source: 'csps',
        csps: { competition: c.title, competitionId: c.competitionId, pool: comp.poolLength || null,
          best2014: times.length ? times[0] / 1000 : null,
          rank2014: 1 + times.filter(t => t < x.time).length, n2014: times.length }
      };
      const dup = findManual(row);
      if (dup.length) {           // nahradit ručně zadaný start oficiálním, duplicitní ruční zápisy smazat
        row.id = dup[0].id;
        if (dup[0].note) row.note = dup[0].note;
        dup.slice(1).forEach(r => { photoMove_(r.id, row.id); deleteRow_(r.id); });   // fotky se přesunou s časem
        dup.forEach(r => manual.splice(manual.indexOf(r), 1));
      }
      saveRow_(validate_(row));
      have[key_(c.competitionId, row.stroke, row.distance, row.time)] = 1;
      added.push(row.date + ' ' + row.stroke + ' ' + row.distance + ' m ' + fmtTime_(row.time));
    });
  });
  console.log(added.length ? 'Doplněno: ' + added.join('; ') : 'Nic nového.');
  return added;
}

function key_(cid, stroke, dist, time) { return [cid, stroke, dist, Math.round(Number(time) * 100)].join('|'); }
function cspsGet_(path) { return JSON.parse(UrlFetchApp.fetch(CSPS_API + path, { muteHttpExceptions: false }).getContentText()); }
function cspsGetAll_(paths) {
  return UrlFetchApp.fetchAll(paths.map(p => ({ url: CSPS_API + p, muteHttpExceptions: true })))
    .map(r => { try { return r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null; } catch (e) { return null; } });
}
