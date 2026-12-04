/* gas/Code.gs のテスト。Mac 標準の JavaScript エンジンで動く（Node.js 不要）。
   実行: sh test/run.sh */
var __checks = 0;
function eq(actual, expected, message) {
  __checks++;
  var a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error('NG: ' + message + '\n  実際: ' + a + '\n  期待: ' + b);
}
function get(params) { var out = doGet({ parameter: params || {} }); eq(out.mime, 'application/json', 'JSONで返す'); return JSON.parse(out.getContent()); }
function post(body) { var out = doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }); eq(out.mime, 'application/json', 'JSONで返す'); return JSON.parse(out.getContent()); }
function sheet(name) { return __find(name); }
function order(id, t, d) { return post({ a: 'order', id: id, t: t, d: d }); }
var KEY = '0420';

// ---- デプロイ直後 ----
eq(get().ok, true, '動作確認用の応答を返す');
eq(get().app, 'drink-order', 'アプリ名を返す');
var first = get({ a: 'config' });
eq(first.claimed, false, '最初は合言葉が未設定');
eq(first.open, true, '最初は受付中');
eq(first.tables, ['1卓', '2卓', '3卓', '4卓'], '初期の卓');
eq(first.menu.length, 6, '初期メニュー');
eq(first.other, true, '最初は「その他（手入力）」を選べる');
eq(__book.sheets.length, 0, '見るだけではシートを作らない');
eq(post({ a: 'tally', key: '' }).error, 'forbidden', '合言葉が未設定のうちは集計を見せない');

// ---- 合言葉 ----
eq(post({ a: 'claim', key: 'abc' }).error, 'bad_key', '短すぎる合言葉は断る');
eq(post({ a: 'claim', key: ' abcd ' }).error, 'bad_key', '前後に空白のある合言葉は断る');
eq(post({ a: 'claim', key: 1234 }).error, 'bad_key', '文字列でない合言葉は断る');
eq(post({ a: 'claim', key: new Array(42).join('x') }).error, 'bad_key', '長すぎる合言葉は断る');
eq(post({ a: 'claim', key: KEY }).ok, true, '最初の1回は合言葉を決められる');
eq(post({ a: 'claim', key: 'another' }).error, 'claimed', '2回目は決められない');
eq(get({ a: 'config' }).claimed, true, '設定済みになる');
eq(sheet('設定').rows[0][1], '0420', '数字だけの合言葉も文字のまま保存する（0が消えない）');
eq(post({ a: 'tally', key: '420' }).error, 'forbidden', '似た合言葉では通らない');
eq(post({ a: 'tally', key: KEY }).ok, true, '正しい合言葉で集計を見られる');
eq(post({ a: 'tally' }).error, 'forbidden', '合言葉なしでは見られない');
eq(post({ a: 'tally', key: KEY }).answers, 0, '最初は0件');

// ---- 注文の検証 ----
eq(order('short', 1, 'ビール').error, 'bad_id', '端末IDが短すぎる');
eq(order('has space 12345', 1, 'ビール').error, 'bad_id', '端末IDに使えない文字');
eq(order(12345678, 1, 'ビール').error, 'bad_id', '端末IDが文字列でない');
eq(order('device-0001', 0, 'ビール').error, 'bad_table', '卓0は無い');
eq(order('device-0001', 5, 'ビール').error, 'bad_table', '卓5は無い');
eq(order('device-0001', 1.5, 'ビール').error, 'bad_table', '小数の卓は無い');
eq(order('device-0001', 'abc', 'ビール').error, 'bad_table', '数字でない卓は無い');
eq(order('device-0001', 1, '日本酒').error, 'bad_drink', 'メニューに無いドリンクは受け付けない');
eq(order('device-0001', 1, '=1+1').error, 'bad_drink', '数式のような文字列は受け付けない');
eq(order('device-0001', 1, null).error, 'bad_drink', 'ドリンク未指定は受け付けない');
eq(__find('回答'), null, '断った注文ではシートを作らない');

// ---- 注文と上書き ----
var ok = order('device-0001', '1', 'ビール');
eq([ok.ok, ok.t, ok.table, ok.d, ok.changed], [true, 1, '1卓', 'ビール', false], '注文を受け付ける（卓は文字で届いてもよい）');
eq(sheet('回答').rows[0], ['端末ID', '卓番号', '卓名', 'ドリンク', '初回の日時', '更新の日時'], '見出し行を作る');
eq(sheet('回答').rows[1].slice(0, 4), ['device-0001', '1', '1卓', 'ビール'], '1行で保存する');
eq(sheet('回答').frozen, 1, '見出しを固定する');
var changed = order('device-0001', 1, 'ウーロン茶');
eq(changed.changed, true, '同じスマホからの送り直しは上書き');
eq(sheet('回答').rows.length, 2, '行は増えない（二重に数えない）');
eq(sheet('回答').rows[1][3], 'ウーロン茶', 'ドリンクが置き換わる');
order('device-0001', 3, 'コーラ');
eq(sheet('回答').rows[1].slice(1, 4), ['3', '3卓', 'コーラ'], '別の卓のQRを読み直すと、その卓へ移る');
order('device-0002', 1, 'ビール'); order('device-0003', 1, 'ビール'); order('device-0004', 1, 'ハイボール'); order('device-0005', 2, 'ビール');
var tally = post({ a: 'tally', key: KEY });
eq(tally.answers, 5, '回答数');
eq(tally.counts, { '3': { 'コーラ': 1 }, '1': { 'ビール': 2, 'ハイボール': 1 }, '2': { 'ビール': 1 } }, '卓ごと・ドリンクごとに数える');
eq(tally.config.tables.length, 4, '集計と一緒に設定も返す');
eq(typeof tally.time, 'number', '集計時刻を返す');

// ---- 設定の保存 ----
var good = { event: ' 送別会 ', open: true, tables: [{ name: 'A卓', seats: 6 }, { name: ' B卓 ', seats: '5' }, { name: '個室' }], menu: ['ビール', 'ウーロン茶', '7', '1/2 ハーフ', 'コーラ'] };
eq(post({ a: 'save', key: 'wrong', config: good }).error, 'forbidden', '合言葉が違えば保存できない');
var saved = post({ a: 'save', key: KEY, config: good });
eq(saved.ok, true, '設定を保存できる');
eq(saved.config.event, '送別会', '会の名前の空白を整える');
eq(saved.config.tables, [{ name: 'A卓', seats: 6 }, { name: 'B卓', seats: 5 }, { name: '個室', seats: 0 }], '卓の名前と人数を整える');
eq(get({ a: 'config' }).menu, ['ビール', 'ウーロン茶', '7', '1/2 ハーフ', 'コーラ'], '数字や日付に見える名前もそのまま返す');
eq(get({ a: 'config' }).tables, ['A卓', 'B卓', '個室'], '参加者には卓の名前だけ返す');
eq(order('device-0006', 2, '7').ok, true, '数字だけの名前のドリンクも注文できる');
eq(sheet('回答').rows[6][3], '7', '数字に化けずに保存される');
eq(order('device-0007', 4, 'ビール').error, 'bad_table', '減らした卓には注文できない');
eq(order('device-0007', 1, 'ハイボール').error, 'bad_drink', 'メニューから外したドリンクは注文できない');
eq(post({ a: 'tally', key: KEY }).counts['1']['ハイボール'], 1, '外す前の回答は集計に残る');
var bad = {
  'メニューが空': { event: '', tables: [{ name: 'A' }], menu: [] },
  '卓が空': { event: '', tables: [], menu: ['ビール'] },
  '卓名の重複': { event: '', tables: [{ name: 'A' }, { name: ' A ' }], menu: ['ビール'] },
  'メニューの重複': { event: '', tables: [{ name: 'A' }], menu: ['ビール', 'ビール'] },
  '卓名が空': { event: '', tables: [{ name: '  ' }], menu: ['ビール'] },
  '卓名が数式': { event: '', tables: [{ name: '=A1' }], menu: ['ビール'] },
  'メニューが数式': { event: '', tables: [{ name: 'A' }], menu: ['+SUM(A1)'] },
  '人数が100': { event: '', tables: [{ name: 'A', seats: 100 }], menu: ['ビール'] },
  '人数が小数': { event: '', tables: [{ name: 'A', seats: 2.5 }], menu: ['ビール'] },
  '人数が負': { event: '', tables: [{ name: 'A', seats: -1 }], menu: ['ビール'] },
  '卓が51': { event: '', tables: Array.apply(null, Array(51)).map(function (_, i) { return { name: 'T' + i }; }), menu: ['ビール'] },
  'メニューが31': { event: '', tables: [{ name: 'A' }], menu: Array.apply(null, Array(31)).map(function (_, i) { return 'D' + i; }) },
  '名前が31文字': { event: '', tables: [{ name: new Array(32).join('あ') }], menu: ['ビール'] },
  '会名が41文字': { event: new Array(42).join('あ'), tables: [{ name: 'A' }], menu: ['ビール'] },
  '卓が配列でない': { event: '', tables: 'A', menu: ['ビール'] },
  '設定なし': null
};
for (var name in bad) eq(post({ a: 'save', key: KEY, config: bad[name] }).error, 'bad_config', '不正な設定は保存しない：' + name);
eq(get({ a: 'config' }).event, '送別会', '断ったあとも前の設定のまま');

// ---- その他（手入力） ----
function other(id, t, d) { return post({ a: 'order', id: id, t: t, d: d, o: true }); }
var free = other('device-free1', 1, '  梅酒　ソーダ割り ');
eq([free.ok, free.d], [true, '梅酒 ソーダ割り'], '手入力のドリンクを受け付け、空白を整える');
eq(other('device-free2', 1, 'ﾊｲﾎﾞｰﾙ').d, 'ハイボール', '半角カナは全角にそろえる');
eq(other('device-free3', 1, 'ハイボール').d, 'ハイボール', '同じ名前は同じドリンクとして数えられる');
eq(post({ a: 'tally', key: KEY }).counts['1']['ハイボール'], 3, '手入力の同名は合算される（以前の1件＋2件）');
eq(other('device-free4', 1, 'ﾋﾞｰﾙ').d, 'ビール', 'メニューにある名前を手入力したら、メニューの表記に合わせる');
eq(other('device-free4', 2, '日本酒').changed, true, '手入力でも1台1回答（上書き）');
eq(order('device-free5', 1, '日本酒').error, 'bad_drink', 'ボタンからはメニュー外を送れない（手入力の印が必要）');
eq(other('device-free5', 1, '   ').error, 'bad_text', '空の手入力は断る');
eq(other('device-free5', 1, new Array(32).join('あ')).error, 'bad_text', '31文字の手入力は断る');
eq(other('device-free5', 1, new Array(31).join('あ')).ok, true, '30文字ちょうどは受け付ける');
eq(other('device-free6', 1, '=1+1').error, 'bad_text', '数式で始まる手入力は断る');
eq(other('device-free6', 1, '＝1+1').error, 'bad_text', '全角の＝で始まる手入力も断る（半角にそろえてから確かめる）');
eq(other('device-free6', 1, '@sum').error, 'bad_text', '@で始まる手入力は断る');
eq(other('device-free6', 1, 123).error, 'bad_drink', '文字列でない手入力は断る');
eq(other('device-free6', 9, '日本酒').error, 'bad_table', '手入力でも卓の確認はする');
good.other = false;
eq(post({ a: 'save', key: KEY, config: good }).config.other, false, '「その他」を使わない設定にできる');
eq(get({ a: 'config' }).other, false, '参加者にも伝わる');
eq(other('device-free7', 1, '日本酒').error, 'no_other', '許可していないときは手入力を断る');
eq(post({ a: 'tally', key: KEY }).counts['2']['日本酒'], 1, '止める前の手入力は集計に残る');
delete good.other;
eq(post({ a: 'save', key: KEY, config: good }).config.other, true, '指定が無ければ「その他」は使える');

// ---- 受付の終了 ----
good.open = false;
eq(post({ a: 'save', key: KEY, config: good }).config.open, false, '受付を終了できる');
eq(get({ a: 'config' }).open, false, '参加者にも終了が伝わる');
eq(order('device-0008', 1, 'ビール').error, 'closed', '終了後は注文できない');
good.open = true;
post({ a: 'save', key: KEY, config: good });
eq(order('device-0008', 1, 'ビール').ok, true, '再開すれば注文できる');

// ---- 混み合ったとき・上限 ----
__lock.failNext = true;
eq(order('device-0009', 1, 'ビール').error, 'busy', '混み合っているときは busy を返す（スマホ側で送り直す）');
eq(order('device-0009', 1, 'ビール').ok, true, 'そのあとは通る');
var before = sheet('回答').rows.length, realLimit = LIMIT.rows;
LIMIT.rows = before - 1;
eq(order('device-full1', 1, 'ビール').error, 'full', '上限を超える新規は断る');
eq(order('device-0009', 1, 'コーラ').ok, true, '上限でも既存の人の変更はできる');
eq(__lock.held, false, 'エラーのあともロックを離している');
LIMIT.rows = realLimit;
for (var i = 0; i < 200; i++) order('bulk-device-' + i, (i % 3) + 1, good.menu[i % good.menu.length]);
var big = post({ a: 'tally', key: KEY }), sum = 0;
for (var t in big.counts) for (var d in big.counts[t]) sum += big.counts[t][d];
eq(sum, big.answers, '集計の合計と回答数が合う');
eq(big.answers, sheet('回答').rows.length - 1, '回答数とシートの行数が合う');

// ---- おかしなリクエスト ----
eq(post('{こわれた').error, 'bad_request', 'JSONでない本文');
eq(post('"text"').error, 'bad_request', 'オブジェクトでない本文');
eq(post({ a: 'unknown' }).error, 'bad_request', '知らない操作');
eq(JSON.parse(doPost({}).getContent()).error, 'bad_request', '本文なし');
eq(JSON.parse(doGet().getContent()).ok, true, '引数なしの GET');

// ---- リセット（回答は別シートに残す） ----
eq(post({ a: 'archive', key: 'wrong' }).error, 'forbidden', '合言葉が違えばリセットできない');
var archived = post({ a: 'archive', key: KEY });
eq(/^回答_\d{8}_\d{6}$/.test(archived.archived), true, '回答を別名のシートに残す');
eq(sheet(archived.archived).rows.length > 200, true, '残したシートに回答が入っている');
eq(sheet('回答').rows.length, 1, '新しい回答シートは見出しだけ');
eq(post({ a: 'tally', key: KEY }).answers, 0, 'リセット後は0件');
eq(post({ a: 'archive', key: KEY }).archived, null, '回答が無ければ何も残さない');
eq(order('device-0001', 1, 'ビール').changed, false, 'リセット後は新しい回答として受け付ける');

// ---- 壊れた設定・合言葉の決め直し ----
sheet('設定').rows[1][1] = '{こわれた';
eq(get({ a: 'config' }).tables, ['1卓', '2卓', '3卓', '4卓'], '設定が壊れていたら初期値で動く');
sheet('設定').rows[0][1] = '';
eq(get({ a: 'config' }).claimed, false, '合言葉のセルを空にすると未設定に戻る');
eq(post({ a: 'claim', key: 'newkey' }).ok, true, '決め直せる');
eq(post({ a: 'tally', key: KEY }).error, 'forbidden', '古い合言葉は使えない');

// ---- 数式が1つも書き込まれていないこと ----
var formulas = 0;
__book.sheets.forEach(function (s) { s.rows.forEach(function (row) { row.forEach(function (cell) { if (cell === '#FORMULA') formulas++; }); }); });
eq(formulas, 0, 'シートに数式が書き込まれていない');

print('PASS: ' + __checks + '件の確認（合言葉・注文の検証・上書き・卓の移動・その他の手入力・集計・設定の保存と検証・受付終了・混雑・上限・リセット・壊れた設定）');
