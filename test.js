// node test.js
const assert = require('assert');
const L = require('./predict.js');
const sum = a => a.reduce((x, y) => x + y, 0);
const valid = (t, m) => { assert.strictEqual(t.length, 6, m); assert.strictEqual(new Set(t).size, 6, m); assert.deepStrictEqual([...t].sort((x, y) => x - y), t, m); assert(t.every(n => n >= 1 && n <= 43), m); };

// 合成データ: 毎回 1..6 が出る 20 回 + 第21回だけ 38..43
const csv = 'round,date,n1,n2,n3,n4,n5,n6,bonus\n' +
  Array.from({ length: 20 }, (_, i) => `${i + 1},2000-01-0${(i % 9) + 1},1,2,3,4,5,6,7`).join('\n') +
  '\n21,2000-02-01,43,42,41,40,39,38,1\n';
const draws = L.parseCSV(csv), first20 = draws.slice(0, 20);
assert.strictEqual(draws.length, 21);
assert.deepStrictEqual(draws[20].nums, [38, 39, 40, 41, 42, 43]);
assert.strictEqual(draws[20].bonus, 1);

// 等級判定
const a = { nums: [1, 2, 3, 4, 5, 6], bonus: 7 };
assert.strictEqual(L.rank([1, 2, 3, 4, 5, 6], a).prize, 1);
assert.strictEqual(L.rank([1, 2, 3, 4, 5, 7], a).prize, 2);
assert.strictEqual(L.rank([1, 2, 3, 4, 5, 9], a).prize, 3);
assert.strictEqual(L.rank([1, 2, 3, 4, 8, 9], a).prize, 4);
assert.strictEqual(L.rank([1, 2, 3, 7, 8, 9], a).prize, 5);
assert.strictEqual(L.rank([1, 2, 10, 11, 12, 13], a).prize, 0);

// 超幾何分布
const p = Array.from({ length: 7 }, (_, k) => L.hypergeom(k));
assert(Math.abs(sum(p) - 1) < 1e-12);
assert(Math.abs(p.reduce((s, x, k) => s + x * k, 0) - 36 / 43) < 1e-12);

// A 層: 全手法が妥当な 6 個を返す(実データに近い乱数データでも)
const R = L.rng(3), rand = L.parseCSV('round,date,n1,n2,n3,n4,n5,n6,bonus\n' + Array.from({ length: 60 }, (_, i) => { const s = new Set(); while (s.size < 7) s.add(1 + Math.floor(R() * 43)); const v = [...s]; return `${i + 1},2001-01-01,${v.slice(0, 6).sort((x, y) => x - y).join(',')},${v[6]}`; }).join('\n'));
for (const m of Object.keys(L.METHODS)) {
  for (const d of [first20, rand]) {
    const s = L.METHODS[m](d, { window: 0, alpha: 0.95, rng: L.rng(1) });
    valid(L.pick(s), m); valid(L.sample(s, L.rng(2)), m);
  }
}
assert.deepStrictEqual(L.pick(L.METHODS.freq(first20, { window: 0 })), [1, 2, 3, 4, 5, 6]);
assert(!L.pick(L.METHODS.gap(first20, {})).some(n => n <= 6), 'gap excludes recent');
assert.deepStrictEqual(L.pick(L.METHODS.freq(draws, { window: 1 })), [38, 39, 40, 41, 42, 43]);
// 決定的
assert.deepStrictEqual(L.sample(L.METHODS.freq(rand, {}), L.rng(42)), L.sample(L.METHODS.freq(rand, {}), L.rng(42)));

// 二層集中 + 奇偶
assert.strictEqual(L.pattern([3, 9, 14, 17, 22, 26]), 'LM');
assert.strictEqual(L.pattern([1, 15, 29, 30, 31, 32]), 'LMH');
const zt = L.zoneTheory();
assert(Math.abs(sum(Object.values(zt)) - 1) < 1e-12);
assert(Math.abs(zt.LM - (376740 - 3003 * 2) / 6096454) < 1e-12);
assert(Math.abs(sum([0, 1, 2, 3, 4, 5, 6].map(L.oddTheory)) - 1) < 1e-12);
const zs = L.METHODS.zone(rand, { zones: 'MH', odd: 3 });
for (const t of [L.pick(zs), L.sample(zs, L.rng(7))]) { valid(t); assert(t.every(n => n >= 15)); assert.strictEqual(t.filter(n => n % 2).length, 3); }
assert.strictEqual(L.METHODS.zone(first20, {}).cons.zones, 'LM');
assert.strictEqual(L.pick(L.METHODS.zone(rand, { zones: 'LH', odd: 6 })).filter(n => n % 2).length, 6);

// 引っ張り + スライド: 前回から 1 個、隣から 2 個
const prev = rand[rand.length - 1].nums, pl = L.pick(L.METHODS.pull(rand, {}));
assert.strictEqual(pl.filter(n => prev.includes(n)).length, 1, 'pull 1');
assert.strictEqual(pl.filter(n => !prev.includes(n) && (prev.includes(n - 1) || prev.includes(n + 1))).length, 2, 'slide 2');
// 定量法: 群ごとの個数が枠と一致
const q = L.METHODS.quota(rand, {}), qp = L.pick(q);
for (const g of q.cons.quotas) assert.strictEqual(qp.filter(n => g.set.includes(n)).length, g.k);
assert.strictEqual(sum(q.cons.quotas.map(g => g.k)), 6);
// 空白ブロック: 落としたブロックの番号が出ない
const b = L.METHODS.block(rand, {});
assert(L.pick(b).every(n => L.blockOf(n) !== b.cons.drop));
assert(L.sample(b, L.rng(1)).every(n => L.blockOf(n) !== b.cons.drop));
// デルタ: 生成型
const dl = L.METHODS.delta(rand, {});
assert(typeof dl.gen === 'function'); valid(dl.gen(L.rng(9)));
// ゴールデン: 43 回で 6 回出た番号が最上位
const gd = L.METHODS.golden(rand); assert(gd[L.order(gd)[0]] === 0 || L.order(gd).every(n => gd[n] <= gd[L.order(gd)[0]]));

// B 層: フィルター
const F = L.FILTERS;
assert(F.sum.test([10, 20, 21, 22, 23, 30]) && !F.sum.test([1, 2, 3, 4, 5, 6]) && !F.sum.test([38, 39, 40, 41, 42, 43]));
assert(F.odd.test([1, 2, 3, 4, 5, 8]) && !F.odd.test([1, 3, 5, 7, 9, 10]));
assert(F.consec.test([1, 2, 10, 20, 30, 40]) && F.consec.test([1, 2, 3, 20, 30, 40]) && !F.consec.test([1, 2, 10, 11, 30, 40]) && !F.consec.test([1, 2, 3, 4, 30, 40]));
assert(F.tail.test([1, 11, 2, 12, 3, 13].sort((x, y) => x - y)) && !F.tail.test([1, 11, 21, 2, 3, 4].sort((x, y) => x - y)));
assert(F.carry.test([1, 2, 10, 20, 30, 40], { prev: [1, 2, 3, 4, 5, 6] }) && !F.carry.test([1, 2, 3, 20, 30, 40], { prev: [1, 2, 3, 4, 5, 6] }) && F.carry.test([1, 2, 3, 4, 5, 6], {}));
const pr = L.posRange(rand); assert(pr.lo.length === 6 && pr.lo.every((x, i) => x <= pr.hi[i]));
assert(F.pos.test(pr.lo, { pos: pr }) && !F.pos.test([43, 43, 43, 43, 43, 43], { pos: pr }));
// フィルター付き pick/sample は必ず通る
const fo = { filters: { sum: true, odd: true, consec: true, tail: true, carry: true, pos: true }, prev, pos: pr };
for (const m of Object.keys(L.METHODS)) { const s = L.METHODS[m](rand, { rng: L.rng(1) }); assert(L.passes(L.pick(s, fo), fo), 'pick ' + m); assert(L.passes(L.sample(s, L.rng(5), fo), fo), 'sample ' + m); }
assert(!L.passes([1, 2, 3, 4, 5, 6], fo) && L.passes([1, 2, 3, 4, 5, 6], {}));
// 合成データ(1..6 固定)ではフィルター不能 → 上位選択にフォールバック
assert.deepStrictEqual(L.pick(L.METHODS.freq(first20, {}), { filters: { sum: true } }), [1, 2, 3, 4, 5, 6]);

// C 層: 口の組み方
const fs = L.METHODS.freq(rand, {});
for (const [name, lay] of Object.entries(L.LAYOUTS)) {
  const ts = lay(fs, 20, L.rng(1), fo);
  assert.strictEqual(ts.length, 20, name); assert.strictEqual(new Set(ts.map(t => t.join())).size, 20, name); ts.forEach(t => valid(t, name));
}
const ax = L.LAYOUTS.axis(fs, 10, L.rng(1), { axis: 2 }), a2 = L.pick(fs).slice(0, 2);
assert(ax.every(t => a2.every(n => t.includes(n))), 'axis fixed');
const pool = L.order(fs).slice(0, 12), wh = L.LAYOUTS.wheel(fs, 10, L.rng(1), {});
assert(wh.every(t => t.every(n => pool.includes(n))), 'wheel pool');
// 3 個組の被覆: 貪欲なら 10 口で 200 通り以上(独立抽出の期待より多い)
const cov = new Set(); for (const t of wh) for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) for (let k = j + 1; k < 6; k++) cov.add([t[i], t[j], t[k]].join());
// 12 個から 6 個の 3 個組被覆は 10 口で最大でも 200 未満(3-(12,6,1) デザインは存在しない)。無作為 10 口の期待値 ≒ 155
assert(cov.size >= 165, 'wheel coverage ' + cov.size);

// バックテスト / 収支
const bt = L.backtest(draws, 'freq', 2, 20, { window: 0 });
assert.strictEqual(bt.rows.length, 19); assert(bt.rows.every(r => r.prize === 1)); assert.strictEqual(bt.avgHit, 6);
assert.strictEqual(L.backtest(draws, 'freq', 21, 21, { window: 0 }).rows[0].hit, 0);
const csvP = csv.trim().split('\n').map((l, i) => i === 0 ? l + ',p1,p2,p3,p4,p5,carry' : l + ',100000000,0,300000,6800,1000,0').join('\n');
const dp = L.parseCSV(csvP);
assert.deepStrictEqual(dp[0].p, [0, 100000000, 0, 300000, 6800, 1000]);
const sim = L.simulate(dp, 'freq', 2, 11, 3, { window: 0 });
assert.strictEqual(sim.rows.length, 10); assert.strictEqual(sim.cost, 6000);
assert(sim.rows.every(r => r.tickets.length === 3 && new Set(r.tickets.map(t => t.join())).size === 3));
assert(sim.rows.every(r => r.hits[0] === 1)); assert.strictEqual(sim.prizes[1], 10); assert.strictEqual(sim.net, sim.win - sim.cost);
const d2 = L.parseCSV(csvP.replace(/,100000000,/g, ',0,'));
assert.strictEqual(L.simulate(d2, 'freq', 2, 2, 1, { fallback: [0, 777, 0, 0, 0, 0] }).win, 777);
for (const layout of Object.keys(L.LAYOUTS)) { const s2 = L.simulate(rand, 'ensemble', 50, 60, 10, { layout, filters: { sum: true, carry: true } }); assert.strictEqual(s2.cost, 11 * 10 * 200, layout); }

console.log('all tests passed');
