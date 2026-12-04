#!/bin/sh
# gas/Code.gs のテストを実行する（Mac 標準の JavaScript エンジンを使うので、追加のインストールは不要）
cd "$(dirname "$0")/.." || exit 1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
if [ ! -x "$JSC" ]; then echo "jsc が見つかりません（macOS で実行してください）"; exit 1; fi
"$JSC" test/gas-mock.js gas/Code.gs test/test-gas.js
