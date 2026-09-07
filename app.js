const $ = s => document.querySelector(s);
const NAME = { freq: '出現頻度(ホット)', gap: '未出現期間(コールド)', ewma: '指数加重(最近重視)', regress: '平均回帰(出遅れ)', markov: 'マルコフ遷移', pairs: 'ペア親和性', bayes: 'ベイズ(Thompson)', ensemble: '合議(順位平均)', tail: '末尾ホット', golden: 'ゴールデンゾーン', zone: '二層集中+奇偶バランス', pull: '引っ張り+スライド', quota: '定量法(10 回)', block: '空白ブロック', delta: 'デルタシステム', random: 'ランダム(基準線)' };
const BASED = ['zone', 'pull', 'quota', 'block', 'delta'];
const DESC = {
  freq: '出現頻度: 期間内に多く出た番号(ホットナンバー)を選ぶ。',
  gap: '未出現期間: 長く出ていない番号(コールドナンバー)を選ぶ。',
  ewma: '指数加重移動平均: 最近の出現ほど重く数える。α が小さいほど直近重視。',
  regress: '平均回帰: 期待出現数 (n×6/43) より出ていない番号を「出遅れ」として選ぶ。',
  markov: 'マルコフ遷移: 前回の出目の次の回に出やすかった番号を条件付き頻度で選ぶ。',
  pairs: 'ペア親和性: 頻度上位 6 番号と同時に出やすい番号を選ぶ。',
  bayes: 'ベイズ (Thompson sampling): 各番号の出現確率を Beta 事後分布からサンプルして選ぶ。seed で変わる。',
  ensemble: '合議: 決定的 6 手法の順位を平均する。',
  zone: '二層集中+奇偶バランス: 低(1-14)/中(15-28)/高(29-43)のうち 2 ゾーンだけ使い、奇数の個数を先に決めた枠へ番号をはめる。自動は過去に最も多かった型を使う。',
  tail: '末尾ホット: 下一桁(0〜9)のグループごとに直近 50 回の出現数を数え、多いグループの番号を選ぶ。',
  golden: 'ゴールデンゾーン: 直近 43 回の出現が期待値 6 回に近い「中くらい」の番号を厚く取る。ホットでもコールドでもない帯。',
  pull: '引っ張り+スライド: 前回の本数字から 1 個、その隣(±1)から 2 個を必ず入れ、残り 3 個を「枠内の並べ方」で埋める。',
  quota: '定量法: 直近 10 回の出現回数で番号を 0 回 / 1 回 / 2 回以上の 3 群に分け、過去に最も多かった個数配分(例 2:2:2)で各群から取る。',
  block: '空白ブロック: 1〜43 を 7 ブロックに切り、直近 5 回で最も出たブロックを「今回は空く」とみなして全削除。残りを「枠内の並べ方」で埋める。',
  delta: 'デルタシステム: 最小値と隣り合う差分 5 個を過去の分布から引いて 6 個を作る。連番と散らばりを同時に制御する生成型。',
  random: '一様ランダム: 基準線。',
};
const LAYOUT_NAME = { independent: '独立', axis1: '軸 1 個+流し', axis2: '軸 2 個+流し', wheel: '短縮ホイール' };
const SRC = 'https://loto6.thekyo.jp/data/loto6.csv';
let draws = [], csvText = '';

const ball = (n, cls = '') => `<span class="ball ${cls}">${n}</span>`;
const balls = (ns, actual) => `<span class="balls">${ns.map(n => ball(n, actual && actual.nums.includes(n) ? 'hit' : '')).join('')}</span>`;
const prizeName = p => ['はずれ', '1等', '2等', '3等', '4等', '5等'][p];
const yen = x => x.toLocaleString('ja-JP') + ' 円';
const fmt = x => Number.isInteger(x) ? x : x.toFixed(3);
const pct = x => (x * 100).toFixed(2) + '%';
const opts = f => ({ ...gopts(), window: +f.window?.value || 0, alpha: +f.alpha?.value || 0.95, seed: +f.seed?.value || 1, zones: f.zones?.value, odd: f.odd?.value, base: f.base?.value });
// 共通バー: 形フィルターと口の組み方
const gopts = () => { const f = {}; document.querySelectorAll('#filters input').forEach(c => { f[c.name] = c.checked; }); const l = $('#layout').value; return { filters: f, layout: l.startsWith('axis') ? 'axis' : l, axis: +l.slice(-1) || 1, anyFilter: Object.values(f).some(Boolean) }; };
const msg = (t, err) => { $('#msg').textContent = t; $('#msg').classList.toggle('error', !!err); };

// --- データ ---
function setData(text, src) {
  csvText = text; draws = Loto.parseCSV(text);
  const last = draws[draws.length - 1];
  $('#status').textContent = `${src}: ${draws.length} 回分(第${draws[0].round}回 ${draws[0].date} 〜 第${last.round}回 ${last.date})`;
  for (const f of ['#sf1 [name=upto]', '#sf2 [name=from]', '#sf2 [name=to]', '#mf [name=from]', '#mf [name=to]']) $(f).max = last.round;
  $('#sf2 [name=from]').value = Math.max(2, last.round - 199); $('#sf2 [name=to]').value = last.round;
  $('#sf1 [name=upto]').value = last.round - 1;
  setPeriod(104);
  renderStats();
}
// 冪等マージ: 既にある回は増えない
function mergeIn(text, label) {
  try { const merged = Loto.mergeCSV(csvText, text); setData(merged, 'マージ済み'); msg(`${label}: ${draws.length} 回分(追加 ${draws.length - prevCount} 回)。「CSV を保存」で loto6.csv を書き出せる。`); }
  catch (e) { msg('取り込み失敗: ' + e.message, true); }
}
let prevCount = 0;
fetch('loto6.csv').then(r => { if (!r.ok) throw 0; return r.text(); })
  .then(t => setData(t, 'loto6.csv'))
  .catch(() => { $('#status').textContent = 'loto6.csv を自動読込できない。「CSV を追加読込」で loto6.csv を選ぶ。'; });
$('#file').onchange = e => { const f = e.target.files[0]; if (f) f.arrayBuffer().then(b => { prevCount = draws.length; mergeIn(decode(b), f.name); }); };
$('#fetch').onclick = () => {
  msg('取得中…'); prevCount = draws.length;
  fetch(SRC).then(r => { if (!r.ok) throw 0; return r.arrayBuffer(); }).then(b => mergeIn(new TextDecoder('shift_jis').decode(b), '最新回'))
    .catch(() => msg('ブラウザから取得できない(配信元が CORS を許可していない)。ターミナルで node update.js を実行すると loto6.csv が更新される。何度実行しても重複しない。', true));
};
$('#save').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvText], { type: 'text/csv' })); a.download = 'loto6.csv'; a.click(); };
const decode = b => { const u = new TextDecoder('utf-8', { fatal: true }); try { return u.decode(b); } catch { return new TextDecoder('shift_jis').decode(b); } };

// --- 共通 UI ---
document.querySelectorAll('select.methods').forEach(s => { s.innerHTML = Object.keys(Loto.METHODS).map(m => `<option value="${m}">${NAME[m]}</option>`).join(''); });
$('#filters').innerHTML = Object.entries(Loto.FILTERS).map(([k, f]) => `<label><input type="checkbox" name="${k}"> ${f.label}</label>`).join('');
const zoneToggle = () => { const m = $('#pm').value; $('#pdesc').textContent = DESC[m]; $('.zoneopts').classList.toggle('on', m === 'zone'); $('.baseopt').classList.toggle('on', BASED.includes(m)); };
$('#pm').onchange = zoneToggle; zoneToggle();
document.querySelectorAll('.tabs [role=tab]').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tabs [role=tab]').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-selected', 'false'); });
  document.querySelectorAll('.tab').forEach(x => { x.classList.remove('on'); x.hidden = true; });
  b.classList.add('on'); b.setAttribute('aria-selected', 'true');
  const p = $('#' + b.dataset.tab); p.classList.add('on'); p.hidden = false;
});
function barChart(s, top) {
  const v = Array.from(s).slice(1), max = Math.max(...v), min = Math.min(...v);
  let h = '<div class="bars">';
  for (let n = 1; n <= 43; n++) h += `<div class="bar-item ${top.includes(n) ? 'top' : ''}">${n}: ${fmt(s[n])}<i style="width:${max > min ? (s[n] - min) / (max - min) * 100 : 100}%"></i></div>`;
  return h + '</div>';
}

// --- 買い続けたら? ---
function setPeriod(n) {
  const last = draws[draws.length - 1].round;
  $('#mf [name=to]').value = last; $('#mf [name=from]').value = n ? Math.max(2, last - n + 1) : 2;
}
document.querySelectorAll('.presets button').forEach(b => b.onclick = () => draws.length && setPeriod(+b.dataset.n));
const mArgs = () => { const f = $('#mf'); return { m: f.method.value, tickets: +f.tickets.value, from: +f.from.value, to: +f.to.value }; };
const years = rows => (rows.length / 104).toFixed(1);
const condText = g => `口の組み方: ${LAYOUT_NAME[$('#layout').value]}。形フィルター: ${g.anyFilter ? Object.keys(g.filters).filter(k => g.filters[k]).map(k => Loto.FILTERS[k].label).join('、') : 'なし'}`;
$('#mf').onsubmit = e => {
  e.preventDefault(); if (!draws.length) return;
  const { m, tickets, from, to } = mArgs(), g = gopts(), s = Loto.simulate(draws, m, from, to, tickets, g);
  if (!s.rows.length) { $('#mout').innerHTML = '<p>その期間のデータが無い。</p>'; return; }
  const wins = s.rows.filter(r => r.win);
  $('#mout').innerHTML = `<h2 class="heading result-title">${NAME[m]} で 1 回 ${tickets} 枚 × ${s.rows.length} 回(約 ${years(s.rows)} 年)</h2><p class="callout color-onsurfacevariant mt-2xs">${condText(g)}</p>
    <div class="tiles">
      <div class="tile"><small class="label color-onsurfacevariant">使ったお金</small><b>${yen(s.cost)}</b></div>
      <div class="tile"><small class="label color-onsurfacevariant">当たったお金</small><b>${yen(s.win)}</b></div>
      <div class="tile ${s.net < 0 ? 'neg' : 'pos'}"><small class="label color-onsurfacevariant">収支</small><b>${s.net > 0 ? '+' : ''}${yen(s.net)}</b><small class="label color-onsurfacevariant">回収率 ${(s.win / s.cost * 100).toFixed(1)}%</small></div>
      <div class="tile"><small class="label color-onsurfacevariant">当たった回数</small><b>${s.prizes.slice(1).reduce((a, b) => a + b, 0)} 回</b><small class="label color-onsurfacevariant">${[1, 2, 3, 4, 5].map(p => `${p}等 ${s.prizes[p]}`).join(' / ')}</small></div>
    </div>
    <h3 class="subheading result-title">収支の推移</h3>${lineChart(s.rows.map(r => r.cumWin - r.cumCost))}
    <details><summary>当たった回の一覧(${wins.length} 回)</summary><div class="wrap"><table><tr><th>回</th><th>日付</th><th>当選番号</th><th>当たった券</th><th>等級</th><th>金額</th><th>累計収支</th></tr>
    ${wins.map(r => `<tr><td>第${r.round}回</td><td>${r.date}</td><td>${balls(drawOf(r.round).nums)}${ball(drawOf(r.round).bonus, 'bonus')}</td><td>${r.hits.map((h, i) => h ? balls(r.tickets[i], drawOf(r.round)) : '').join('')}</td><td>${r.hits.filter(h => h).map(prizeName).join(', ')}</td><td>${yen(r.win)}</td><td>${yen(r.cumWin - r.cumCost)}</td></tr>`).join('')}</table></div></details>
    <p class="callout color-onsurfacevariant mt-2xs">賞金はその回の実績額(当選者がいなかった等級は想定額 1等 2億 / 2等 1000万 / 3等 30万 / 4等 6,800 円 / 5等 1,000 円)。1 枚目はスコア上位、2 枚目以降はスコアに比例した抽出。</p>`;
};
const drawOf = rd => draws[rd - 1] && draws[rd - 1].round === rd ? draws[rd - 1] : draws.find(d => d.round === rd);
function lineChart(v) {
  const W = 800, H = 160, min = Math.min(0, ...v), max = Math.max(0, ...v), y = x => H - 6 - (x - min) / (max - min || 1) * (H - 12);
  const pts = v.map((x, i) => `${(i / Math.max(1, v.length - 1) * W).toFixed(1)},${y(x).toFixed(1)}`).join(' ');
  return `<div class="chart-labels label color-onsurfacevariant"><span>最高 ${yen(max)}</span><span>最低 ${yen(min)}</span></div>
    <svg class="line" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="累計収支の推移"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--lk-outline)" stroke-dasharray="4"/><polyline fill="none" stroke="${v[v.length - 1] < 0 ? 'var(--lk-error)' : 'var(--lk-success, #1e8449)'}" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts}"/></svg>
    <div class="chart-labels caption color-onsurfacevariant"><span>開始</span><span>点線は収支 0 円</span><span>終了</span></div>`;
}
$('#mcmp').onclick = () => {
  if (!draws.length) return;
  const { m: sel, tickets, from, to } = mArgs(), g = gopts();
  const row = (label, s) => `<tr><td>${label}</td><td>${yen(s.cost)}</td><td>${yen(s.win)}</td><td class="${s.net < 0 ? 'neg-text' : 'pos-text'}">${yen(s.net)}</td><td>${(s.win / s.cost * 100).toFixed(1)}%</td>${[1, 2, 3, 4, 5].map(p => `<td>${s.prizes[p]}</td>`).join('')}</tr>`;
  let h = `<h2 class="heading result-title">全手法で比べる: 1 回 ${tickets} 枚、第${from}回〜第${to}回</h2><p class="callout color-onsurfacevariant mt-2xs">${condText(g)}</p><div class="wrap"><table><tr><th>手法</th><th>使ったお金</th><th>当たったお金</th><th>収支</th><th>回収率</th><th>1等</th><th>2等</th><th>3等</th><th>4等</th><th>5等</th></tr>`;
  for (const m of Object.keys(Loto.METHODS)) {
    if (g.anyFilter) h += row(`${NAME[m]}(フィルターなし)`, Loto.simulate(draws, m, from, to, tickets, { ...g, filters: {} }));
    h += row(`${NAME[m]}${g.anyFilter ? '(フィルターあり)' : ''}`, Loto.simulate(draws, m, from, to, tickets, g));
  }
  h += `<tr><th colspan="10">${NAME[sel]} を口の組み方ごとに</th></tr>`;
  for (const [l, name] of Object.entries(LAYOUT_NAME)) h += row(`${NAME[sel]} / ${name}`, Loto.simulate(draws, sel, from, to, tickets, { ...g, layout: l.startsWith('axis') ? 'axis' : l, axis: +l.slice(-1) || 1 }));
  $('#mout').innerHTML = h + '</table></div><p class="callout color-onsurfacevariant mt-2xs">ロト6 の払戻率は約 45%。長く買えばどの手法も回収率はそこへ近づく。短い期間では 3 等・4 等が数本動くだけで回収率が大きく変わる。</p>';
};

// --- 次回予測 ---
$('#pf').onsubmit = e => {
  e.preventDefault(); if (!draws.length) return;
  const f = e.target, m = f.method.value, o = Loto.withCtx(draws, { ...opts(f), rng: Loto.rng(+f.seed.value) }), rng = Loto.rng(o.seed);
  const s = Loto.METHODS[m](draws, o);
  const first = Loto.pick(s, o), top = Loto.top(s), next = draws[draws.length - 1].round + 1;
  const sets = (Loto.LAYOUTS[o.layout] || Loto.LAYOUTS.independent)(s, +f.sets.value, rng, o).filter(t => t.join() !== first.join());
  let h = `<h2 class="heading result-title">第${next}回 予測(${NAME[m]})</h2><p class="callout color-onsurfacevariant mt-2xs">${condText(o)}</p>`;
  if (s.cons && s.cons.zones) h += `<p class="callout color-onsurfacevariant mt-2xs">枠: ゾーン ${{ LM: '低+中', MH: '中+高', LH: '低+高' }[s.cons.zones]}、奇数 ${s.cons.odd} : 偶数 ${6 - s.cons.odd}</p>`;
  if (s.cons && s.cons.drop !== undefined) h += `<p class="callout color-onsurfacevariant mt-2xs">空けるブロック: ${['1〜6', '7〜12', '13〜18', '19〜24', '25〜30', '31〜36', '37〜43'][s.cons.drop]}</p>`;
  if (s.cons && s.cons.quotas.length === 3 && m === 'quota') h += `<p class="callout color-onsurfacevariant mt-2xs">配分: 0 回 ${s.cons.quotas[0].k} 個 / 1 回 ${s.cons.quotas[1].k} 個 / 2 回以上 ${s.cons.quotas[2].k} 個</p>`;
  h += `<div class="set"><span class="tag label color-onsurfacevariant">${s.gen ? '生成(本命)' : o.anyFilter && first.join() !== top.join() ? 'フィルター通過の上位' : 'スコア上位 6'}</span>${balls(first)}</div>`;
  sets.forEach((t, i) => { h += `<div class="set"><span class="tag label color-onsurfacevariant">${LAYOUT_NAME[$('#layout').value]} 口 ${i + 1}</span>${balls(t)}</div>`; });
  h += `<h2 class="heading result-title">全番号スコア${BASED.includes(m) ? '(枠内の並べ方のスコア)' : ''}</h2>` + barChart(s, first);
  h += `<h2 class="heading result-title">参考: 無作為 6 個の一致数の理論確率</h2><div class="wrap"><table><tr><th>一致数</th>${[0, 1, 2, 3, 4, 5, 6].map(k => `<th>${k}</th>`).join('')}</tr><tr><td>確率</td>${[0, 1, 2, 3, 4, 5, 6].map(k => `<td>${pct(Loto.hypergeom(k))}</td>`).join('')}</tr></table></div>`;
  $('#pout').innerHTML = h;
};

// --- 当たった?検証 ---
$('#sf1').onsubmit = e => {
  e.preventDefault(); if (!draws.length) return;
  const f = e.target, upto = +f.upto.value, m = f.method.value;
  const r = Loto.backtest(draws, m, upto + 1, upto + 1, opts(f)).rows[0];
  if (!r) { $('#sout1').innerHTML = `<p>第${upto + 1}回のデータが無い。</p>`; return; }
  const a = { nums: r.actual, bonus: r.bonus };
  $('#sout1').innerHTML = `<h3 class="subheading result-title">第${upto}回までで学習 → 第${r.round}回(${r.date})を照合</h3>
    <div class="set"><span class="tag label color-onsurfacevariant">予測 (${NAME[m]})</span>${balls(r.pred, a)}</div>
    <div class="set"><span class="tag label color-onsurfacevariant">実際</span>${balls(r.actual)} ボーナス ${ball(r.bonus, 'bonus')}</div>
    <p>一致 <b>${r.hit}</b> 個${r.bonusHit ? '(ボーナス一致)' : ''} → <span class="prize">${prizeName(r.prize)}</span>${r.prize ? ` 賞金 ${yen(drawOf(r.round).p[r.prize] || Loto.FALLBACK[r.prize])}` : ''}</p>`;
};
$('#sf2').onsubmit = e => {
  e.preventDefault(); if (!draws.length) return;
  const f = e.target, from = +f.from.value, to = +f.to.value, o = opts(f), H = [0, 1, 2, 3, 4, 5, 6];
  let h = `<div class="wrap"><table><tr><th>手法</th><th>回数</th><th>平均一致</th>${H.map(k => `<th>一致${k}</th>`).join('')}<th>1等</th><th>2等</th><th>3等</th><th>4等</th><th>5等</th></tr>`, n = 0;
  for (const m of Object.keys(Loto.METHODS)) {
    const bt = Loto.backtest(draws, m, from, to, o); n = bt.rows.length;
    h += `<tr><td>${NAME[m]}</td><td>${n}</td><td>${bt.avgHit.toFixed(3)}</td>${H.map(k => `<td>${bt.hist[k]}</td>`).join('')}${[1, 2, 3, 4, 5].map(p => `<td>${bt.prizes[p]}</td>`).join('')}</tr>`;
  }
  h += `<tr><td>理論値(無作為)</td><td>${n}</td><td>${(36 / 43).toFixed(3)}</td>${H.map(k => `<td>${(n * Loto.hypergeom(k)).toFixed(1)}</td>`).join('')}<td colspan="5">1等 1/6,096,454</td></tr></table></div>`;
  $('#sout2').innerHTML = h;
};

// --- 統計 ---
$('#stf').onsubmit = e => { e.preventDefault(); renderStats(); };
function renderStats() {
  if (!draws.length) return;
  const o = opts($('#stf')), w = o.window ? draws.slice(-o.window) : draws;
  const c = Loto.METHODS.freq(draws, o), g = Loto.METHODS.gap(draws);
  const sums = w.map(d => d.nums.reduce((a, b) => a + b, 0)), avg = sums.reduce((a, b) => a + b, 0) / sums.length;
  const zt = Loto.zoneTheory(), zc = {}, oc = new Array(7).fill(0);
  for (const d of w) { const p = Loto.pattern(d.nums); zc[p] = (zc[p] || 0) + 1; oc[d.nums.filter(n => n % 2).length]++; }
  const ZN = { L: '低のみ', M: '中のみ', H: '高のみ', LM: '低+中', LH: '低+高', MH: '中+高', LMH: '3 ゾーン全部' };
  $('#stout').innerHTML = `<h2 class="heading result-title">ゾーン構成(低 1-14 / 中 15-28 / 高 29-43)、${w.length} 回</h2>
    <div class="wrap"><table><tr><th>型</th>${Object.keys(zt).map(p => `<th>${ZN[p]}</th>`).join('')}</tr>
    <tr><td>実績</td>${Object.keys(zt).map(p => `<td>${zc[p] || 0} 回 (${pct((zc[p] || 0) / w.length)})</td>`).join('')}</tr>
    <tr><td>理論値</td>${Object.keys(zt).map(p => `<td>${pct(zt[p])}</td>`).join('')}</tr></table></div>
    <p class="callout color-onsurfacevariant mt-2xs">2 ゾーンに寄る型は合計 ${pct(((zc.LM || 0) + (zc.LH || 0) + (zc.MH || 0)) / w.length)}(理論値 ${pct(zt.LM + zt.LH + zt.MH)})。3 ゾーンに散る型の方が圧倒的に多い。</p>
    <h2 class="heading result-title">奇数の個数</h2>
    <div class="wrap"><table><tr><th>奇数</th>${oc.map((_, k) => `<th>${k} : ${6 - k}</th>`).join('')}</tr>
    <tr><td>実績</td>${oc.map(x => `<td>${x} 回 (${pct(x / w.length)})</td>`).join('')}</tr>
    <tr><td>理論値</td>${oc.map((_, k) => `<td>${pct(Loto.oddTheory(k))}</td>`).join('')}</tr></table></div>
    <h2 class="heading result-title">出現回数(${o.window || '全'}回)</h2>${barChart(c, Loto.pick(c))}
    <h2 class="heading result-title">未出現期間(回)</h2>${barChart(g, Loto.pick(g))}
    <h2 class="heading result-title">その他</h2><p>本数字合計の平均 ${avg.toFixed(1)}(理論値 132)</p>`;
}
