/* 開発用サーバーから呼ばれる。保存してある状態を読み込み、Code.gs に1件のリクエストを渡して結果を返す */
var __state = readFile(arguments[0]);
if (__state && __state.replace(/\s/g, '')) __restore(__state);
var __req = JSON.parse(readFile(arguments[1]));
var __out = __req.method === 'GET' ? doGet({ parameter: __req.params }) : doPost({ postData: { contents: __req.body } });
print(JSON.stringify({ content: __out.getContent(), state: __dump() }));
