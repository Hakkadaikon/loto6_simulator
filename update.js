// 最新回を取得して loto6.csv に冪等マージ:  node update.js
// 何度実行しても同じ結果。既存回は上書きせず、欠けている回だけ追加する。
const fs = require('fs');
const L = require('./predict.js');
const SRC = 'https://loto6.thekyo.jp/data/loto6.csv'; // cp932
const CSV = process.argv[2] || __dirname + '/loto6.csv';
const count = t => (t.match(/\n\d/g) || []).length;

(async () => {
  const buf = await (await fetch(SRC)).arrayBuffer();
  const before = fs.existsSync(CSV) ? fs.readFileSync(CSV, 'utf8') : '';
  const after = L.mergeCSV(before, new TextDecoder('shift_jis').decode(buf));
  if (after !== before) fs.writeFileSync(CSV, after);
  console.log(`${CSV}: ${count(before)} → ${count(after)} 回 (${count(after) - count(before)} 回追加, 最終 第${count(after)}回)`);
})().catch(e => { console.error(e.message); process.exit(1); });
