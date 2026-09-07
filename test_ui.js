// UI の自己検査: node test_ui.js
// 静的サーバーを立て、headless Chrome で index.html を 2 つの幅で開き、ドライバーページから DOM を検査する。
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.csv': 'text/csv' };

// ドライバー: iframe で本体を開き、検査結果を <pre id="r"> に JSON で書く
const driver = w => `<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe id="f" src="/index.html" style="width:${w}px;height:900px;border:0"></iframe><pre id="r"></pre>
<script>
document.getElementById('f').onload = () => setTimeout(() => {
  const win = document.getElementById('f').contentWindow, d = win.document, r = {};
  const wait = () => new Promise(res => { const t = setInterval(() => { if (!/読込中/.test(d.querySelector('#status').textContent)) { clearInterval(t); res(); } }, 50); });
  wait().then(() => {
    r.status = d.querySelector('#status').textContent;
    r.width = win.innerWidth;
    r.noHorizontalScroll = d.documentElement.scrollWidth <= win.innerWidth + 1;
    // 見える要素の右端がビューポートを超えていないか(横スクロール容器 .tabs/.wrap の中身は除く)
    const overflowing = () => [...d.querySelectorAll('body *')].filter(el => !el.closest('.tabs, .wrap, svg') && el.getClientRects().length && el.getBoundingClientRect().right > win.innerWidth + 1).map(el => (el.id || el.className || el.tagName).toString().slice(0, 30));
    r.clipped = overflowing();
    r.tabs = [...d.querySelectorAll('[role=tab]')].map(t => ({ sel: t.getAttribute('aria-selected'), controls: t.getAttribute('aria-controls'), h: t.getBoundingClientRect().height }));
    r.panels = d.querySelectorAll('[role=tabpanel]').length;
    r.unlabeled = [...d.querySelectorAll('input:not([type=checkbox]):not([type=file]), select')].filter(el => !el.closest('label') && !el.getAttribute('aria-label') && !(el.id && d.querySelector('label[for="' + el.id + '"]'))).map(el => el.name || el.id);
    r.smallButtons = [...d.querySelectorAll('button')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 36).map(b => b.textContent.trim().slice(0, 12));
    r.lk = getComputedStyle(d.documentElement).getPropertyValue('--lk-size-md').trim() || getComputedStyle(d.documentElement).getPropertyValue('--scalefactor').trim();
    d.querySelector('#mf').requestSubmit();
    r.tiles = d.querySelectorAll('#mout .tile').length;
    const tiles = [...d.querySelectorAll('#mout .tile')]; r.tileRows = new Set(tiles.map(t => Math.round(t.getBoundingClientRect().top))).size;
    d.querySelector('#mcmp').click(); r.tableInScroller = !!d.querySelector('#mout table') && d.querySelector('#mout table').closest('.wrap, [style*="overflow"]') !== null;
    r.noHorizontalScrollAfter = d.documentElement.scrollWidth <= win.innerWidth + 1;
    r.clippedAfter = overflowing();
    r.hasMain = !!d.querySelector('main') && !!d.querySelector('header') && !!d.querySelector('nav');
    r.themeColor = !!d.querySelector('meta[name=theme-color]');
    document.getElementById('r').textContent = JSON.stringify(r);
  });
}, 300);
</script>`;

function serve() {
  return new Promise(res => {
    const s = http.createServer((q, p) => {
      const m = q.url.match(/^\/__driver\/(\d+)/);
      if (m) return p.writeHead(200, { 'content-type': 'text/html' }).end(driver(m[1]));
      const f = path.join(__dirname, decodeURIComponent(q.url.split('?')[0]) === '/' ? 'index.html' : q.url.split('?')[0]);
      fs.readFile(f, (e, b) => e ? p.writeHead(404).end() : p.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }).end(b));
    }).listen(0, () => res(s));
  });
}
// ponytail: Chrome は --dump-dom 後も子プロセスが残って終了しないことがあるので、</html> を見たらプロセスグループごと落とす
function run(port, w) {
  return new Promise((res, rej) => {
    const c = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${fs.mkdtempSync('/tmp/lk-')}`, `--window-size=${w},900`, '--virtual-time-budget=15000', '--dump-dom', `http://localhost:${port}/__driver/${w}`], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '', done = false;
    const finish = () => { if (done) return; done = true; try { process.kill(-c.pid, 'SIGKILL'); } catch {} const m = out.match(/<pre id="r">([^<]*)<\/pre>/); if (!m || !m[1]) return rej(new Error('driver produced no result at ' + w)); res(JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'))); };
    c.stdout.on('data', b => { out += b; if (/<\/html>/.test(out)) finish(); });
    c.on('exit', finish);
    setTimeout(finish, 60000);
  });
}
(async () => {
  const s = await serve(), port = s.address().port, fails = [];
  const check = (c, msg) => { if (!c) fails.push(msg); };
  for (const w of (process.env.WIDTHS || '375,1280').split(',').map(Number)) {
    const r = await run(port, w);
    if (process.env.DEBUG) console.log(w, JSON.stringify(r, null, 1));
    check(/回分/.test(r.status), `${w}: data loaded (${r.status})`);
    check(r.noHorizontalScroll && r.noHorizontalScrollAfter, `${w}: no horizontal page scroll`);
    check(r.clipped.length === 0 && r.clippedAfter.length === 0, `${w}: no element extends past the viewport (${[...new Set([...r.clipped, ...r.clippedAfter])].slice(0, 8).join(', ')})`);
    check(r.tabs.length === 4 && r.tabs.filter(t => t.sel === 'true').length === 1 && r.tabs.every(t => t.controls), `${w}: 4 tabs with role=tab, aria-selected, aria-controls`);
    check(r.panels === 4, `${w}: 4 role=tabpanel`);
    check(r.unlabeled.length === 0, `${w}: every input/select has a label (${r.unlabeled.join(',')})`);
    check(r.smallButtons.length === 0, `${w}: buttons at least 36px tall (${r.smallButtons.join(',')})`);
    check(r.lk !== '', `${w}: LiftKit CSS variables present`);
    check(r.tiles === 4, `${w}: 4 result tiles rendered`);
    check(w < 600 ? r.tileRows >= 2 : r.tileRows === 1, `${w}: tiles ${w < 600 ? 'stack' : 'sit in one row'} (rows=${r.tileRows})`);
    check(r.tableInScroller, `${w}: wide table scrolls inside its own container`);
    check(r.hasMain && r.themeColor, `${w}: semantic landmarks and theme-color meta`);
  }
  s.close();
  if (fails.length) { console.error('UI FAIL\n - ' + fails.join('\n - ')); process.exit(1); }
  console.log('ui tests passed');
})().catch(e => { console.error(e.message); process.exit(1); });
