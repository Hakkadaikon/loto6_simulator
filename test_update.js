const assert = require('assert');
const { mergeCSV } = require('./predict.js');
const src = '開催回,日付,...\n1,2000/10/5,2,8,10,13,27,30,39,2,2,262,12413,174452,45513600,40961900,375200,6900,1000,0\n2,2000/10/12,1,9,16,20,21,43,5,0,7,195,8426,144860,0,13188800,568100,11500,1000,102580607\n';
const a = mergeCSV('', src);
assert.strictEqual(a.split('\n')[1], '1,2000-10-05,2,8,10,13,27,30,39,45513600,40961900,375200,6900,1000,0');
// 冪等: 同じソースを再マージしても不変。自前形式同士も不変
assert.strictEqual(mergeCSV(a, src), a);
assert.strictEqual(mergeCSV(a, a), a);
// 旧形式(賞金列なし)は補完、新規回は追加
const old = 'round,date,n1,n2,n3,n4,n5,n6,bonus\n1,2000-10-05,2,8,10,13,27,30,39\n';
assert.strictEqual(mergeCSV(old, src), a);
// 欠番はエラー
assert.throws(() => mergeCSV('', src.replace(/^1,.*\n/m, '')), /gap/);
console.log('update tests passed');
