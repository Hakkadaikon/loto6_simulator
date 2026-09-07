// ロト6 予測ロジック(純関数)。ブラウザ/node 両用。
// 3 層構成: A 数字スコア(METHODS) → B 形フィルター(FILTERS) → C 口の組み方(LAYOUTS)
(function (root) {
  const N = 43, K = 6;

  function parseCSV(text) {
    const rows = text.trim().split(/\r?\n/).filter(l => l && !/^round/i.test(l));
    return rows.map(l => {
      const c = l.split(',').map(s => s.trim());
      return { round: +c[0], date: c[1], nums: c.slice(2, 8).map(Number).sort((a, b) => a - b), bonus: +c[8], p: [0, ...c.slice(9, 14).map(Number)], carry: +c[14] || 0 };
    }).sort((a, b) => a.round - b.round);
  }

  // mulberry32
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  const zeros = () => new Float64Array(N + 1);
  const ALL = Array.from({ length: N }, (_, i) => i + 1);
  const win = (d, o) => (o && o.window > 0) ? d.slice(-o.window) : d;
  const asc = a => a.sort((x, y) => x - y);
  const last = d => d[d.length - 1];
  function counts(d) { const c = zeros(); for (const x of d) for (const n of x.nums) c[n]++; return c; }
  function mostCommon(arr, dflt) { const c = new Map(); for (const x of arr) c.set(x, (c.get(x) || 0) + 1); let best = dflt, bn = -1; for (const [k, v] of c) if (v > bn) { best = k; bn = v; } return best; }

  // ゾーン(低 1-14 / 中 15-28 / 高 29-43)
  const ZONE = 'LMH', ZSIZE = [14, 14, 15];
  const zoneOf = n => n <= 14 ? 0 : n <= 28 ? 1 : 2;
  const pattern = nums => ZONE.split('').filter((_, z) => nums.some(n => zoneOf(n) === z)).join('');
  // 空白ブロック用の 7 ブロック
  const BLOCKS = [[1, 6], [7, 12], [13, 18], [19, 24], [25, 30], [31, 36], [37, 43]];
  const blockOf = n => BLOCKS.findIndex(([a, b]) => n >= a && n <= b);

  // ---------- A. 数字スコア ----------
  // 戻り値は Float64Array(44)。任意で s.cons = { allowed: number[], quotas: [{ set: number[], k }] }(枠)、s.gen = rng => set(生成型)
  const METHODS = {
    // 出現頻度(ホットナンバー)
    freq: (d, o) => counts(win(d, o)),
    // 未出現期間(コールド/出遅れ)
    gap: (d) => { const s = zeros(); for (let n = 1; n <= N; n++) s[n] = d.length; d.forEach((x, i) => x.nums.forEach(n => { s[n] = d.length - 1 - i; })); return s; },
    // 指数加重移動平均(最近ほど重い)
    ewma: (d, o) => { const a = (o && o.alpha) || 0.95, s = zeros(); d.forEach((x, i) => x.nums.forEach(n => { s[n] += Math.pow(a, d.length - 1 - i); })); return s; },
    // 平均回帰: 期待出現数との差(出ていない番号ほど高い)
    regress: (d, o) => { const w = win(d, o), c = counts(w), e = w.length * K / N, s = zeros(); for (let n = 1; n <= N; n++) s[n] = e - c[n]; return s; },
    // マルコフ遷移: 前回の出目 i → 次回に j が出た条件付き頻度
    markov: (d) => {
      const s = zeros(); if (d.length < 2) return s;
      const M = Array.from({ length: N + 1 }, zeros), rowN = zeros();
      for (let t = 1; t < d.length; t++) for (const i of d[t - 1].nums) { rowN[i]++; for (const j of d[t].nums) M[i][j]++; }
      for (const i of last(d).nums) if (rowN[i]) for (let j = 1; j <= N; j++) s[j] += M[i][j] / rowN[i];
      return s;
    },
    // ペア親和性: 頻度上位 6 番号と同時に出やすい番号
    pairs: (d, o) => {
      const w = win(d, o), P = Array.from({ length: N + 1 }, zeros), s = zeros();
      for (const x of w) for (const i of x.nums) for (const j of x.nums) if (i !== j) P[i][j]++;
      for (const i of top(counts(w))) for (let j = 1; j <= N; j++) s[j] += P[i][j];
      return s;
    },
    // ベイズ(Thompson sampling): Beta 事後分布から出現確率を 1 回サンプル
    bayes: (d, o) => { const w = win(d, o), c = counts(w), r = (o && o.rng) || rng(Date.now()), s = zeros(); for (let n = 1; n <= N; n++) s[n] = betaSample(c[n] + 1, w.length - c[n] + 1, r); return s; },
    // 合議: 決定的手法の順位平均(小さいほど良い → 反転)
    ensemble: (d, o) => {
      const s = zeros();
      for (const m of ['freq', 'gap', 'ewma', 'regress', 'markov', 'pairs']) { const r = ranks(METHODS[m](d, o)); for (let n = 1; n <= N; n++) s[n] += N - r[n]; }
      return s;
    },
    // 末尾ホット: 下一桁グループの直近出現数
    tail: (d, o) => { const w = win(d, { window: (o && o.window) || 50 }), t = new Array(10).fill(0), s = zeros(); for (const x of w) for (const n of x.nums) t[n % 10]++; for (let n = 1; n <= N; n++) s[n] = t[n % 10]; return s; },
    // ゴールデンゾーン: 直近 43 回で期待 6 回に近い「中くらい」の番号を厚く
    golden: (d) => { const c = counts(d.slice(-N)), s = zeros(); for (let n = 1; n <= N; n++) s[n] = -Math.abs(c[n] - K); return s; },
    // 二層集中 + 奇偶バランス: 2 ゾーンと奇数個数の枠を決め、枠内を base 手法で埋める
    zone: (d, o = {}) => {
      const w = win(d, o), s = base(d, o);
      const zones = o.zones && o.zones !== 'auto' ? o.zones : mostCommon(w.map(x => pattern(x.nums)).filter(p => p.length === 2), 'LM');
      const odd = o.odd !== undefined && o.odd !== 'auto' ? +o.odd : +mostCommon(w.map(x => x.nums.filter(n => n % 2).length), 3);
      const allowed = ALL.filter(n => zones.includes(ZONE[zoneOf(n)]));
      s.cons = { zones, odd, allowed, quotas: [{ set: allowed.filter(n => n % 2), k: odd }, { set: allowed.filter(n => !(n % 2)), k: K - odd }] };
      return s;
    },
    // 引っ張り + スライド: 前回本数字から 1 個、その隣(±1)から 2 個、残り 3 個は base 手法
    pull: (d, o = {}) => {
      const s = base(d, o), prev = last(d).nums, nb = ALL.filter(n => !prev.includes(n) && (prev.includes(n - 1) || prev.includes(n + 1)));
      s.cons = { allowed: ALL, quotas: [{ set: prev, k: 1 }, { set: nb, k: 2 }, { set: ALL.filter(n => !prev.includes(n) && !nb.includes(n)), k: 3 }] };
      return s;
    },
    // 定量法(10 回): 直近 10 回の出現回数 0 / 1 / 2 以上 の 3 群に分け、過去に最多だった個数配分で埋める
    quota: (d, o = {}) => {
      const s = base(d, o), W = 10, cat = c => Math.min(c, 2);
      const comp = [];
      for (let t = W; t < d.length; t++) { const c = counts(d.slice(t - W, t)), k = [0, 0, 0]; for (const n of d[t].nums) k[cat(c[n])]++; comp.push(k.join()); }
      const k = mostCommon(comp, '2,2,2').split(',').map(Number), c = counts(d.slice(-W));
      s.cons = { allowed: ALL, quotas: [0, 1, 2].map(i => ({ set: ALL.filter(n => cat(c[n]) === i), k: k[i] })) };
      return s;
    },
    // 空白ブロック: 7 ブロックのうち直近 5 回で最も多く出たブロックを「今回は空く」として全削除
    block: (d, o = {}) => {
      const s = base(d, o), c = new Array(7).fill(0);
      for (const x of d.slice(-5)) for (const n of x.nums) c[blockOf(n)]++;
      const drop = c.indexOf(Math.max(...c));
      s.cons = { allowed: ALL.filter(n => blockOf(n) !== drop), quotas: [], drop };
      return s;
    },
    // デルタシステム: 最小値 + 差分 5 個を過去の経験分布から生成
    delta: (d, o = {}) => {
      const w = win(d, o), mins = w.map(x => x.nums[0]), ds = w.flatMap(x => x.nums.slice(1).map((n, i) => n - x.nums[i]));
      const s = base(d, o);
      s.gen = r => { for (;;) { const out = [mins[Math.floor(r() * mins.length)]]; for (let i = 0; i < 5; i++) out.push(out[i] + ds[Math.floor(r() * ds.length)]); if (out[5] <= N) return out; } };
      return s;
    },
    // 一様ランダム(基準線)
    random: (d, o) => { const r = (o && o.rng) || rng(Date.now()), s = zeros(); for (let n = 1; n <= N; n++) s[n] = r(); return s; },
  };
  const base = (d, o) => Float64Array.from(METHODS[o.base && METHODS[o.base] ? o.base : 'freq'](d, o));

  // ゾーン構成パターンごとの理論確率(無作為 6 個、包除原理)
  function zoneTheory() {
    const out = {}, tot = C(N, K);
    for (const p of ['L', 'M', 'H', 'LM', 'LH', 'MH', 'LMH']) {
      const zs = p.split('').map(ch => ZONE.indexOf(ch));
      let n = 0;
      for (let m = 1; m < (1 << zs.length); m++) { const sub = zs.filter((_, i) => m & (1 << i)); n += (sub.length % 2 === zs.length % 2 ? 1 : -1) * C(sub.reduce((a, z) => a + ZSIZE[z], 0), K); }
      out[p] = n / tot;
    }
    return out;
  }
  // 奇数個数 k の理論確率(奇数 22 個・偶数 21 個)
  const oddTheory = k => C(22, k) * C(21, K - k) / C(N, K);

  // ponytail: Beta サンプルは Gamma(Marsaglia-Tsang) 経由。a,b>=1 のみ使うので boost 不要
  function gammaSample(a, r) {
    const d = a - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x, v; do { x = normal(r); v = 1 + c * x; } while (v <= 0);
      v = v * v * v; const u = r();
      if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  const normal = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  function betaSample(a, b, r) { const x = gammaSample(a, r); return x / (x + gammaSample(b, r)); }

  function ranks(s) { const idx = order(s), r = zeros(); idx.forEach((n, i) => { r[n] = i; }); return r; }
  function order(s) { return ALL.slice().sort((a, b) => s[b] - s[a] || a - b); }

  // 枠(cons)に従う決定的な上位選択: 各枠から上位 k 個、足りなければ許可番号の上位で補う
  function top(s, k = K) {
    const allowed = s.cons ? s.cons.allowed : ALL, o = order(s).filter(n => allowed.includes(n));
    let out = [];
    if (s.cons) for (const q of s.cons.quotas) out.push(...o.filter(n => q.set.includes(n) && !out.includes(n)).slice(0, q.k));
    for (const n of o) if (out.length < k && !out.includes(n)) out.push(n);
    return asc(out);
  }
  // 枠に従うスコア比例の非復元抽出
  function draw(s, r, temp = 1, k = K) {
    const allowed = s.cons ? s.cons.allowed : ALL;
    let min = Infinity; for (const n of allowed) min = Math.min(min, s[n]);
    const w = zeros(); for (const n of allowed) w[n] = Math.pow(s[n] - min + 1e-9, temp) + 1e-9;
    const take = (cand, m) => { const out = []; while (out.length < m) { let tot = 0; for (const n of cand) tot += w[n]; if (!tot) break; let u = r() * tot; for (const n of cand) { u -= w[n]; if (u <= 0) { out.push(n); w[n] = 0; break; } } } return out; };
    const out = [];
    if (s.cons) for (const q of s.cons.quotas) out.push(...take(q.set.filter(n => allowed.includes(n) && !out.includes(n)), q.k));
    out.push(...take(allowed.filter(n => !out.includes(n)), k - out.length));
    return asc(out);
  }

  // ---------- B. 形フィルター ----------
  const runs = set => { let r = 0, mx = 1, len = 1; for (let i = 1; i < set.length; i++) { if (set[i] === set[i - 1] + 1) { len++; if (len === 2) r++; } else len = 1; mx = Math.max(mx, len); } return { runs: r, max: mx }; };
  const FILTERS = {
    sum: { label: '合計 110〜165', test: set => { const t = set.reduce((a, b) => a + b, 0); return t >= 110 && t <= 165; } },
    odd: { label: '奇偶 2:4〜4:2', test: set => { const o = set.filter(n => n % 2).length; return o >= 2 && o <= 4; } },
    consec: { label: '連番 0〜1 組(3 連まで)', test: set => { const r = runs(set); return r.runs <= 1 && r.max <= 3; } },
    tail: { label: '同一末尾 2 個まで', test: set => { const t = new Array(10).fill(0); for (const n of set) t[n % 10]++; return Math.max(...t) <= 2; } },
    carry: { label: '前回との重複 0〜2 個', test: (set, ctx) => !ctx.prev || set.filter(n => ctx.prev.includes(n)).length <= 2 },
    pos: { label: '位置レンジ(過去の 5〜95% 帯)', test: (set, ctx) => !ctx.pos || set.every((n, i) => n >= ctx.pos.lo[i] && n <= ctx.pos.hi[i]) },
  };
  // 昇順 i 番目の番号の経験分布 5% / 95% 点
  function posRange(d) {
    const lo = [], hi = [];
    for (let i = 0; i < K; i++) { const v = asc(d.map(x => x.nums[i])); lo.push(v[Math.floor(v.length * 0.05)]); hi.push(v[Math.min(v.length - 1, Math.floor(v.length * 0.95))]); }
    return { lo, hi };
  }
  const passes = (set, o) => !o || !o.filters || Object.keys(FILTERS).every(f => !o.filters[f] || FILTERS[f].test(set, o));
  const withCtx = (train, o) => ({ ...o, prev: last(train).nums, pos: o.filters && o.filters.pos ? posRange(train) : null });

  // 予測 1 組: 上位選択がフィルターを通ればそれ、通らなければ抽出で通る組を探す
  function pick(s, o) {
    if (s.gen) { const r = rng(1); for (let i = 0; i < 500; i++) { const t = s.gen(r); if (passes(t, o)) return t; } return s.gen(rng(1)); }
    const t0 = top(s); if (passes(t0, o)) return t0;
    const r = rng(1); for (let i = 0; i < 500; i++) { const t = draw(s, r, 2); if (t.length === K && passes(t, o)) return t; }
    return t0;
  }
  // 候補 1 組(乱数)。フィルターに通るまで再抽出、極端に偏るデータでは一様抽出へ切替
  function sample(s, r, o, temp = 2) {
    for (let i = 0; i < 200; i++) { const t = s.gen ? s.gen(r) : draw(s, r, i < 100 ? temp : 0); if (t.length === K && passes(t, o)) return t; }
    return s.gen ? s.gen(r) : draw(s, r, 0);
  }

  // ---------- C. 口の組み方 ----------
  const LAYOUTS = {
    // 独立: 1 口目は上位選択、以降はスコア比例抽出(重複が続けば一様抽出へ)
    independent: (s, n, r, o) => { const out = [pick(s, o)], seen = new Set([out[0].join()]); for (let i = 0; i < n * 40 && out.length < n; i++) { const t = sample(s, r, o, i < n * 20 ? 2 : 0); if (!seen.has(t.join())) { seen.add(t.join()); out.push(t); } } return out; },
    // 軸 + 流し: 上位 axis 個を全口に固定し、残りを抽出で回す
    axis: (s, n, r, o) => {
      const a = pick(s, o).slice(0, (o && o.axis) || 1), out = [], seen = new Set();
      for (let i = 0; i < n * 40 && out.length < n; i++) {
        const t = asc([...a, ...sample(s, r, o, i < n * 20 ? 2 : 0).filter(x => !a.includes(x))].slice(0, K));
        if (t.length === K && !seen.has(t.join()) && (passes(t, o) || i >= n * 20)) { seen.add(t.join()); out.push(t); }
      }
      return out;
    },
    // 短縮ホイール: 候補 12 個に絞り、未被覆の 3 個組から口を組み上げて被覆を貪欲に広げる(3 等・4 等の拾い方を揃える)
    wheel: (s, n, r, o) => {
      const pool = s.gen ? order(s).slice(0, 12) : top(s, 12); // 枠(cons)があれば各枠の上位を含めた 12 個
      const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
      const key = (a, b, c) => { [a, b, c] = asc([a, b, c]); return a * 10000 + b * 100 + c; }, uncovered = new Set();
      for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++) uncovered.add(key(pool[i], pool[j], pool[k]));
      const triples = t => { const ts = []; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) for (let k = j + 1; k < 6; k++) ts.push(key(t[i], t[j], t[k])); return ts; };
      const gain = (t, x) => { let g = 0; for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (uncovered.has(key(t[i], t[j], x))) g++; return g; };
      const build = () => {
        const unc = [...uncovered]; let t;
        if (unc.length) { const k = unc[Math.floor(r() * unc.length)]; t = [Math.floor(k / 10000), Math.floor(k / 100) % 100, k % 100]; } else t = shuffle(pool).slice(0, 3);
        while (t.length < K) { let best = null, bn = -1; for (const x of shuffle(pool)) { if (t.includes(x)) continue; const g = gain(t, x); if (g > bn) { bn = g; best = x; } } t.push(best); }
        return asc(t);
      };
      const out = [], seen = new Set();
      while (out.length < n) {
        let best = null, bn = -1;
        for (let c = 0; c < 12; c++) {
          const t = c < 8 ? build() : asc(shuffle(pool).slice(0, K));
          if (seen.has(t.join()) || !passes(t, o)) continue;
          const g = triples(t).filter(x => uncovered.has(x)).length; if (g > bn) { bn = g; best = t; }
        }
        if (!best) break;
        seen.add(best.join()); out.push(best); for (const x of triples(best)) uncovered.delete(x);
      }
      return out;
    },
  };

  function rank(pred, actual) {
    const hit = pred.filter(n => actual.nums.includes(n)).length, bonusHit = pred.includes(actual.bonus);
    const prize = hit === 6 ? 1 : hit === 5 && bonusHit ? 2 : hit === 5 ? 3 : hit === 4 ? 4 : hit === 3 ? 5 : 0;
    return { hit, bonusHit, prize };
  }

  // 43 個から 6 個選び、当選 6 個とちょうど k 個一致する確率
  function hypergeom(k) { return C(K, k) * C(N - K, K - k) / C(N, K); }
  function C(n, k) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }

  // from..to 回を、各回の直前までのデータで 1 組予測して照合
  function backtest(draws, method, from, to, o = {}) {
    const byRound = new Map(draws.map(d => [d.round, d]));
    const rows = [], hist = new Array(7).fill(0), prizes = new Array(6).fill(0);
    const r = rng(o.seed || 1);
    for (let rd = from; rd <= to; rd++) {
      const actual = byRound.get(rd), train = draws.filter(d => d.round < rd);
      if (!actual || !train.length) continue;
      const oc = withCtx(train, { ...o, rng: r }), pred = pick(METHODS[method](train, oc), oc);
      const res = rank(pred, actual);
      rows.push({ round: rd, date: actual.date, pred, actual: actual.nums, bonus: actual.bonus, ...res });
      hist[res.hit]++; prizes[res.prize]++;
    }
    return { rows, hist, prizes, avgHit: rows.length ? rows.reduce((s, x) => s + x.hit, 0) / rows.length : 0 };
  }

  // 仮想購入: 毎回 tickets 口を 200 円で買い続けた収支。賞金は当該回の実績額、当選者 0 人で額が無い等級は fallback
  const FALLBACK = [0, 200000000, 10000000, 300000, 6800, 1000];
  function simulate(draws, method, from, to, tickets, o = {}) {
    const byRound = new Map(draws.map(d => [d.round, d])), fb = o.fallback || FALLBACK, r = rng(o.seed || 1), layout = LAYOUTS[o.layout] || LAYOUTS.independent;
    const rows = [], prizes = new Array(6).fill(0); let cumCost = 0, cumWin = 0;
    for (let rd = from; rd <= to; rd++) {
      const actual = byRound.get(rd), train = draws.filter(d => d.round < rd);
      if (!actual || !train.length) continue;
      const oc = withCtx(train, { ...o, rng: r }), set = layout(METHODS[method](train, oc), tickets, r, oc);
      let win = 0; const hits = set.map(t => { const p = rank(t, actual).prize; if (p) { prizes[p]++; win += (actual.p && actual.p[p]) || fb[p]; } return p; });
      cumCost += set.length * 200; cumWin += win;
      rows.push({ round: rd, date: actual.date, tickets: set, hits, cost: set.length * 200, win, cumCost, cumWin });
    }
    return { rows, prizes, cost: cumCost, win: cumWin, net: cumWin - cumCost };
  }

  // --- 取得元 CSV(loto6.thekyo.jp 形式)の取り込みと冪等マージ ---
  const HEADER = 'round,date,n1,n2,n3,n4,n5,n6,bonus,p1,p2,p3,p4,p5,carry';
  function parseSource(text) {
    const rows = new Map();
    for (const l of text.split(/\r?\n/)) {
      const c = l.split(',').map(x => x.trim());
      if (!/^\d+$/.test(c[0]) || c.length < 20) continue;
      const [y, m, d] = c[1].split('/').map(Number);
      const nums = asc(c.slice(2, 8).map(Number)), bonus = +c[8];
      if (nums.length !== 6 || new Set(nums).size !== 6 || nums.some(n => n < 1 || n > N) || bonus < 1 || bonus > N || nums.includes(bonus)) throw new Error('invalid row: ' + l);
      rows.set(+c[0], [+c[0], `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, ...nums, bonus, ...c.slice(14, 20).map(Number)]);
    }
    return rows;
  }
  const parseOwn = text => { const m = new Map(); for (const l of (text || '').split(/\r?\n/)) { const c = l.split(','); if (/^\d+$/.test(c[0])) m.set(+c[0], c.map((x, i) => i === 1 ? x : +x)); } return m; };
  // 既存優先で欠けている回だけ追加。同じ入力を何度マージしても結果は同一
  function mergeCSV(ownText, addText) {
    const own = parseOwn(ownText), add = /^round/i.test(addText.trim()) ? parseOwn(addText) : parseSource(addText);
    for (const [r, row] of add) { const o = own.get(r); if (!o || o.length < row.length) own.set(r, row); }
    const rounds = asc([...own.keys()]);
    rounds.forEach((r, i) => { if (r !== i + 1) throw new Error('round gap at ' + r); });
    return HEADER + '\n' + rounds.map(r => own.get(r).join(',')).join('\n') + '\n';
  }

  const api = { N, K, parseCSV, rng, METHODS, FILTERS, LAYOUTS, pick, sample, top, rank, hypergeom, backtest, simulate, passes, posRange, withCtx, pattern, zoneOf, blockOf, zoneTheory, oddTheory, FALLBACK, parseSource, mergeCSV, HEADER, ranks, order };
  if (typeof module !== 'undefined') module.exports = api; else root.Loto = api;
})(typeof window !== 'undefined' ? window : globalThis);
