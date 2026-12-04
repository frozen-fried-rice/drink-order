/**
 * 乾杯ドリンク集計 — Google スプレッドシート側のスクリプト
 *
 * 参加者のスマホ（order.html）から届いた「卓・ドリンク」をこのスプレッドシートに保存し、
 * 幹事画面（index.html）に卓ごとの集計を返します。
 *
 * 使い方は docs/使い方.md の「最初の準備」を見てください。
 * このファイルの中身を Apps Script にそのまま貼り付けて、ウェブアプリとしてデプロイします。
 */

var APP_VERSION = 2;
var SHEET_ANSWERS = '回答';
var SHEET_CONFIG = '設定';
var HEADER = ['端末ID', '卓番号', '卓名', 'ドリンク', '初回の日時', '更新の日時'];
var LABEL_KEY = '合言葉（忘れたら右のセルを空にして、幹事画面で決め直します）';
var LABEL_DATA = '設定データ（アプリが書き換えます。手で直さないでください）';
var LIMIT = { tables: 50, menu: 30, name: 30, event: 40, seats: 99, rows: 3000, keyMin: 4, keyMax: 40 };

/* ---------- 入口 ---------- */

function doGet(e) {
  return respond_(safe_(function () {
    var p = (e && e.parameter) || {};
    if (p.a === 'config') return publicConfig_();
    return { ok: true, app: 'drink-order', version: APP_VERSION };
  }));
}

function doPost(e) {
  return respond_(safe_(function () {
    var body = null;
    try { body = JSON.parse(e.postData.contents); } catch (err) { throw appError_('bad_request'); }
    if (!body || typeof body !== 'object') throw appError_('bad_request');
    if (body.a === 'order') return order_(body);
    if (body.a === 'claim') return claim_(body);
    if (body.a === 'tally') return tally_(body);
    if (body.a === 'save') return save_(body);
    if (body.a === 'archive') return archive_(body);
    throw appError_('bad_request');
  }));
}

/* ---------- 共通 ---------- */

function appError_(code) { var err = new Error(code); err.appCode = code; return err; }

function safe_(fn) {
  try { return fn(); }
  catch (err) { return { ok: false, error: (err && err.appCode) || 'server' }; }
}

function respond_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (err) { throw appError_('busy'); }
  try { return fn(); } finally { lock.releaseLock(); }
}

function tidy_(text) { return String(text == null ? '' : text).replace(/\s+/g, ' ').trim(); }

/* 表計算ソフトが数式として解釈する先頭文字は使わせない */
function safeName_(text) { return !/^[=+\-@]/.test(text); }

/* 手入力のドリンク名を整える。全角・半角のゆれをそろえ、メニューと同じ名前ならメニューの表記に合わせる */
function norm_(text) {
  var s = tidy_(text);
  return s.normalize ? tidy_(s.normalize('NFKC')) : s;
}
function freeText_(text, menu) {
  var name = norm_(text);
  if (!name || name.length > LIMIT.name || !safeName_(name)) throw appError_('bad_text');
  for (var i = 0; i < menu.length; i++) if (norm_(menu[i]) === name) return menu[i];
  return name;
}

function defaults_() {
  return {
    event: '',
    open: true,
    other: true,
    tables: [{ name: '1卓', seats: 0 }, { name: '2卓', seats: 0 }, { name: '3卓', seats: 0 }, { name: '4卓', seats: 0 }],
    menu: ['ビール', 'ハイボール', 'レモンサワー', 'ウーロン茶', 'コーラ', 'オレンジジュース']
  };
}

/* 設定を検証して、整えたものを返す。問題があれば null */
function cleanConfig_(input) {
  if (!input || typeof input !== 'object') return null;
  var event = tidy_(input.event);
  if (event.length > LIMIT.event) return null;
  if (!Array.isArray(input.tables) || input.tables.length < 1 || input.tables.length > LIMIT.tables) return null;
  if (!Array.isArray(input.menu) || input.menu.length < 1 || input.menu.length > LIMIT.menu) return null;
  var tables = [], seenTables = {}, menu = [], seenMenu = {}, i;
  for (i = 0; i < input.tables.length; i++) {
    var t = input.tables[i];
    if (!t || typeof t !== 'object') return null;
    var name = tidy_(t.name), seats = Number(t.seats || 0);
    if (!name || name.length > LIMIT.name || !safeName_(name) || seenTables[name]) return null;
    if (Math.floor(seats) !== seats || seats < 0 || seats > LIMIT.seats) return null;
    seenTables[name] = true;
    tables.push({ name: name, seats: seats });
  }
  for (i = 0; i < input.menu.length; i++) {
    var drink = tidy_(input.menu[i]);
    if (!drink || drink.length > LIMIT.name || !safeName_(drink) || seenMenu[drink]) return null;
    seenMenu[drink] = true;
    menu.push(drink);
  }
  return { event: event, open: input.open !== false, other: input.other !== false, tables: tables, menu: menu };
}

/* ---------- シートの読み書き ---------- */

function book_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function configSheet_() {
  var sheet = book_().getSheetByName(SHEET_CONFIG);
  if (!sheet) {
    sheet = book_().insertSheet(SHEET_CONFIG);
    sheet.getRange(1, 2, 2, 1).setNumberFormat('@');
    sheet.getRange(1, 1, 2, 1).setValues([[LABEL_KEY], [LABEL_DATA]]);
  }
  return sheet;
}

function answerSheet_() {
  var sheet = book_().getSheetByName(SHEET_ANSWERS);
  if (!sheet) {
    sheet = book_().insertSheet(SHEET_ANSWERS);
    sheet.getRange(1, 1, sheet.getMaxRows(), 4).setNumberFormat('@');
    sheet.getRange(1, 1, 1, HEADER.length).setValues([HEADER]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/* 合言葉と設定を読む。シートがまだ無いときは作らずに初期値を返す */
function readState_() {
  var sheet = book_().getSheetByName(SHEET_CONFIG), key = '', config = null;
  if (sheet) {
    var values = sheet.getRange(1, 2, 2, 1).getValues();
    key = String(values[0][0] == null ? '' : values[0][0]);
    try { config = cleanConfig_(JSON.parse(String(values[1][0] || ''))); } catch (err) { config = null; }
  }
  return { key: key, config: config || defaults_() };
}

function requireKey_(body) {
  var state = readState_();
  if (!state.key || typeof body.key !== 'string' || body.key !== state.key) throw appError_('forbidden');
  return state;
}

function answerRows_() {
  var sheet = book_().getSheetByName(SHEET_ANSWERS);
  if (!sheet) return [];
  var last = sheet.getLastRow();
  return last > 1 ? sheet.getRange(2, 1, last - 1, 4).getValues() : [];
}

/* ---------- 参加者向け ---------- */

function publicConfig_() {
  var state = readState_(), names = [];
  for (var i = 0; i < state.config.tables.length; i++) names.push(state.config.tables[i].name);
  return { ok: true, claimed: !!state.key, event: state.config.event, open: state.config.open, other: state.config.other, tables: names, menu: state.config.menu };
}

/* 1台のスマホにつき1行。送り直したら同じ行を書き換える（二重に数えない） */
function order_(body) {
  var id = body.id, table = Number(body.t), drink = body.d;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,40}$/.test(id)) throw appError_('bad_id');
  var config = readState_().config;
  if (!config.open) throw appError_('closed');
  if (Math.floor(table) !== table || table < 1 || table > config.tables.length) throw appError_('bad_table');
  if (typeof drink !== 'string') throw appError_('bad_drink');
  if (body.o === true) {
    // 「その他」からの手入力。幹事が許可しているときだけ受け付ける
    if (!config.other) throw appError_('no_other');
    drink = freeText_(drink, config.menu);
  } else if (config.menu.indexOf(drink) < 0) throw appError_('bad_drink');
  var tableName = config.tables[table - 1].name;
  return withLock_(function () {
    var sheet = answerSheet_(), last = sheet.getLastRow(), row = 0, now = new Date();
    if (last > 1) {
      var ids = sheet.getRange(2, 1, last - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) { row = i + 2; break; }
    }
    if (row) {
      sheet.getRange(row, 2, 1, 3).setValues([[String(table), tableName, drink]]);
      sheet.getRange(row, 6).setValue(now);
    } else {
      if (last - 1 >= LIMIT.rows) throw appError_('full');
      sheet.appendRow([id, String(table), tableName, drink, now, now]);
    }
    return { ok: true, t: table, table: tableName, d: drink, changed: !!row };
  });
}

/* ---------- 幹事向け ---------- */

/* 最初の1回だけ、幹事が合言葉を決める */
function claim_(body) {
  var key = body.key;
  if (typeof key !== 'string' || key.length < LIMIT.keyMin || key.length > LIMIT.keyMax || key !== key.trim()) throw appError_('bad_key');
  return withLock_(function () {
    if (readState_().key) throw appError_('claimed');
    configSheet_().getRange(1, 2).setValue(key);
    return { ok: true };
  });
}

function tally_(body) {
  var state = requireKey_(body), rows = answerRows_(), counts = {}, answers = 0;
  for (var i = 0; i < rows.length; i++) {
    var table = String(Number(rows[i][1])), drink = String(rows[i][3]);
    if (table === 'NaN' || !drink) continue;
    if (!counts[table]) counts[table] = {};
    counts[table][drink] = (counts[table][drink] || 0) + 1;
    answers++;
  }
  return { ok: true, config: state.config, counts: counts, answers: answers, time: new Date().getTime() };
}

function save_(body) {
  requireKey_(body);
  var config = cleanConfig_(body.config);
  if (!config) throw appError_('bad_config');
  return withLock_(function () {
    configSheet_().getRange(2, 2).setValue(JSON.stringify(config));
    return { ok: true, config: config };
  });
}

/* 回答を消すかわりに、シート名を変えて残しておく（あとから見返せる） */
function archive_(body) {
  requireKey_(body);
  return withLock_(function () {
    var sheet = book_().getSheetByName(SHEET_ANSWERS), archived = null;
    if (sheet && sheet.getLastRow() > 1) {
      archived = SHEET_ANSWERS + '_' + stamp_(new Date());
      sheet.setName(archived);
    }
    answerSheet_();
    return { ok: true, archived: archived };
  });
}

function stamp_(d) {
  function two(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '_' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
}
