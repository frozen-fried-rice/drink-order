/* Apps Script の代わりに動く最小限の模造品（テスト専用）。
   本物のスプレッドシートのくせも再現する：
   ・書式が「書式なしテキスト」でないセルに "12" を書くと数値の 12 になる
   ・"=" で始まる文字列は数式として扱われる
   ・setValues は範囲と配列の大きさが合わないと失敗する */
var __book = { sheets: [] };
var __lock = { held: false, failNext: false };

function __coerce(sheet, row, col, value) {
  if (value instanceof Date) return value;
  if (typeof value !== 'string') return value;
  for (var i = 0; i < sheet.text.length; i++) {
    var f = sheet.text[i];
    if (row >= f[0] && row <= f[2] && col >= f[1] && col <= f[3]) return value;
  }
  if (/^=/.test(value)) return '#FORMULA';
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}
function __cell(sheet, row, col) {
  var r = sheet.rows[row - 1];
  return r && r[col - 1] !== undefined && r[col - 1] !== null ? r[col - 1] : '';
}
function __put(sheet, row, col, value) {
  while (sheet.rows.length < row) sheet.rows.push([]);
  sheet.rows[row - 1][col - 1] = __coerce(sheet, row, col, value);
}
function __wrap(data) {
  return {
    getName: function () { return data.name; },
    setName: function (name) {
      for (var i = 0; i < __book.sheets.length; i++) if (__book.sheets[i] !== data && __book.sheets[i].name === name) throw new Error('duplicate sheet name');
      data.name = name; return this;
    },
    getLastRow: function () {
      for (var r = data.rows.length; r >= 1; r--) {
        var row = data.rows[r - 1] || [];
        for (var c = 0; c < row.length; c++) if (row[c] !== '' && row[c] !== undefined && row[c] !== null) return r;
      }
      return 0;
    },
    getMaxRows: function () { return Math.max(1000, data.rows.length); },
    setFrozenRows: function (n) { data.frozen = n; return this; },
    appendRow: function (values) {
      var row = this.getLastRow() + 1;
      for (var c = 0; c < values.length; c++) __put(data, row, c + 1, values[c]);
      return this;
    },
    getRange: function (row, col, numRows, numCols) {
      var nr = numRows || 1, nc = numCols || 1;
      if (row < 1 || col < 1 || nr < 1 || nc < 1) throw new Error('bad range');
      return {
        getValues: function () {
          var out = [];
          for (var r = 0; r < nr; r++) { var line = []; for (var c = 0; c < nc; c++) line.push(__cell(data, row + r, col + c)); out.push(line); }
          return out;
        },
        getValue: function () { return __cell(data, row, col); },
        setValues: function (values) {
          if (values.length !== nr) throw new Error('row count mismatch');
          for (var r = 0; r < nr; r++) {
            if (values[r].length !== nc) throw new Error('column count mismatch');
            for (var c = 0; c < nc; c++) __put(data, row + r, col + c, values[r][c]);
          }
          return this;
        },
        setValue: function (value) { __put(data, row, col, value); return this; },
        setNumberFormat: function (format) { if (format === '@') data.text.push([row, col, row + nr - 1, col + nc - 1]); return this; }
      };
    }
  };
}
function __find(name) {
  for (var i = 0; i < __book.sheets.length; i++) if (__book.sheets[i].name === name) return __book.sheets[i];
  return null;
}
var SpreadsheetApp = {
  getActiveSpreadsheet: function () {
    return {
      getSheetByName: function (name) { var d = __find(name); return d ? __wrap(d) : null; },
      insertSheet: function (name) {
        if (__find(name)) throw new Error('sheet exists');
        var d = { name: name, rows: [], text: [], frozen: 0 };
        __book.sheets.push(d);
        return __wrap(d);
      }
    };
  }
};
var LockService = {
  getScriptLock: function () {
    return {
      waitLock: function () {
        if (__lock.failNext) { __lock.failNext = false; throw new Error('lock timeout'); }
        if (__lock.held) throw new Error('lock is not reentrant');
        __lock.held = true;
      },
      releaseLock: function () { __lock.held = false; }
    };
  }
};
var ContentService = {
  MimeType: { JSON: 'application/json' },
  createTextOutput: function (text) {
    return { text: text, mime: null, setMimeType: function (m) { this.mime = m; return this; }, getContent: function () { return this.text; } };
  }
};

/* 状態の保存と復元（開発用サーバーがリクエストごとに使う） */
function __dump() {
  return JSON.stringify(__book, function (key, value) {
    return this[key] instanceof Date ? { __date: this[key].getTime() } : value;
  });
}
function __restore(json) {
  __book = JSON.parse(json, function (key, value) {
    return value && typeof value === 'object' && typeof value.__date === 'number' ? new Date(value.__date) : value;
  });
}
