/* Hub F1 widgets (bento): F1 Live Tracker (track map + order + race control), F1 Season (next GP in
   Malaysia time, standings, last race) and F1 Update (formula1.com news). Data comes from the Worker
   (/api/f1/*), which reads Jolpica, OpenF1 and the formula1.com RSS feed. */
(function () {
  'use strict';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KL = 'Asia/Kuala_Lumpur';
  const klDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: KL });
  const klTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: KL });
  const left = (ms) => {
    if (ms <= 0) return 'now';
    const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4), s = Math.floor(ms % 6e4 / 1e3);
    return d ? `${d}d ${h}h` : h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s).padStart(2, '0')}s`;
  };
  const visible = () => !document.hidden && (typeof activeView === 'undefined' || activeView === 'f1');

  const css = document.createElement('style');
  css.textContent = `
    .f1-row{display:flex;align-items:center;gap:8px;min-width:0}
    .f1-bar{width:4px;height:16px;border-radius:2px;flex:none}
    .f1-pos{width:18px;font-size:11px;font-weight:700;color:#57534E;text-align:right;flex:none;font-variant-numeric:tabular-nums}
    .dark .f1-pos{color:#C7B8AC}
    .f1-code{font-size:12px;font-weight:700;color:#1C1917;flex:none;width:34px}
    .dark .f1-code{color:#F5EFE6}
    .f1-dim{font-size:11px;color:#57534E;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
    .dark .f1-dim{color:#C7B8AC}
    .f1-live{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:2px 8px;border-radius:999px;background:#DC2626;color:#fff}
    .f1-live i{width:6px;height:6px;border-radius:50%;background:#fff;animation:f1Pulse 1.2s ease-in-out infinite}
    .f1-off{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.6);color:#57534E}
    .dark .f1-off{background:#27272a;color:#C7B8AC}
    @keyframes f1Pulse{50%{opacity:.25}}
    .f1-map{width:100%;aspect-ratio:16/10;border-radius:14px;background:#141012;display:block}
    .f1-msg{font-size:11px;color:#57534E;border-left:3px solid #B8431B;padding:2px 0 2px 8px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
    .dark .f1-msg{color:#C7B8AC}
    .f1-news{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
    .f1-news a{display:block;text-decoration:none;transition:transform .26s cubic-bezier(.34,1.56,.64,1),border-color .2s}
    .f1-news a:hover{transform:translateY(-2px);border-color:#B8431B}
    .f1-news b{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:12.5px;line-height:1.35;color:#1C1917}
    .dark .f1-news b{color:#F5EFE6}
    .f1-news small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:11px;line-height:1.4;color:#57534E;margin-top:3px}
    .dark .f1-news small{color:#C7B8AC}
    .f1-sess{display:flex;justify-content:space-between;gap:8px;font-size:11.5px;padding:3px 0;color:#1C1917}
    .dark .f1-sess{color:#F5EFE6}
    .f1-sess.is-past{opacity:.45}
    .f1-sess.is-next b{color:#B8431B}
    .dark .f1-sess.is-next b{color:#FDBA74}
    .f1-h{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#9A3412;margin:0 0 4px}
    .dark .f1-h{color:#FDBA74}
    @media (prefers-reduced-motion:reduce){.f1-live i{animation:none}.f1-news a{transition:none}}
  `;
  document.head.appendChild(css);

  const flagIcon = '<svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 21V4m0 0h13l-2 4 2 4H4"/></svg>';
  const pinIcon = '<svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M12 21s-7-6.1-7-11a7 7 0 1114 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>';
  const newsIcon = '<svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 5h13v14H6a2 2 0 01-2-2V5zm13 4h3v8a2 2 0 01-2 2M8 9h5M8 13h5"/></svg>';
  function tile(id, size, order, icon, title, extra) {
    if (document.getElementById(id)) return document.getElementById(id);
    const grid = document.getElementById('f1Grid');
    if (!grid) return null;
    const el = document.createElement('section');
    el.id = id;
    el.className = 'px-4 py-3.5 flex flex-col gap-3';
    el.setAttribute('aria-labelledby', id + 'Title');
    el.innerHTML = `<div class="bento-head"><div class="bento-head-main"><span class="bento-icon" aria-hidden="true">${icon}</span>
      <div class="min-w-0"><h2 id="${id}Title" class="bento-title">${title}</h2><p id="${id}Sub" class="bento-sub">Loading…</p></div></div>${extra || ''}</div>
      <div id="${id}Body" class="flex flex-col gap-3 min-w-0"></div>`;
    el.classList.add('bento-tile', 'glass-surface', 'rounded-2xl');
    el.dataset.size = size;
    el.style.order = String(order);
    grid.appendChild(el);
    return el;
  }

  // ---------------- F1 Live Tracker ----------------
  let live = null, track = null, trackKey = null, liveTimer = null, liveBusy = false;
  const driverMap = () => new Map((live && live.drivers || []).map((d) => [d.n, d]));

  async function loadTrack(key) {
    if (trackKey === key) return;
    trackKey = key; track = null;
    try {
      const j = await (await fetch('/api/f1/track?session=' + key)).json();
      const pts = (j.points || []).filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
      if (pts.length > 50) track = pts;
    } catch (e) {}
    if (!track) {
      trackKey = null;
      loadTrack.tries = (loadTrack.tries || 0) + 1;
      if (loadTrack.tries <= 4) setTimeout(() => { if (!track) loadTrack(key); }, 8000 * loadTrack.tries); // OpenF1 limits bursts of requests
    } else loadTrack.tries = 0;
    drawMap();
  }

  function drawMap() {
    const cv = document.getElementById('f1Map');
    if (!cv) return;
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!r.width) return;
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const pts = track || [];
    const cars = (live && live.cars) || [];
    const all = pts.concat(cars.map((c) => [c.x, c.y]));
    if (!all.length) {
      ctx.fillStyle = 'rgba(245,239,230,.55)'; ctx.font = '600 12px Inter, system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Track map loads with session data', r.width / 2, r.height / 2);
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    all.forEach(([x, y]) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); });
    const pad = 18, sc = Math.min((r.width - pad * 2) / ((maxX - minX) || 1), (r.height - pad * 2) / ((maxY - minY) || 1));
    const ox = (r.width - (maxX - minX) * sc) / 2, oy = (r.height - (maxY - minY) * sc) / 2;
    const P = (x, y) => [ox + (x - minX) * sc, r.height - (oy + (y - minY) * sc)];
    if (pts.length) {
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(245,239,230,.18)'; ctx.lineWidth = 9; ctx.beginPath();
      pts.forEach(([x, y], i) => { const [a, b] = P(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke();
      ctx.strokeStyle = 'rgba(245,239,230,.55)'; ctx.lineWidth = 2; ctx.stroke();
    }
    const dm = driverMap();
    cars.forEach((c) => {
      const [a, b] = P(c.x, c.y), d = dm.get(c.n) || {};
      ctx.fillStyle = d.colour || '#B8431B'; ctx.beginPath(); ctx.arc(a, b, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#141012'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#F5EFE6'; ctx.font = '700 9px Inter, system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(d.code || String(c.n), a + 7, b + 3);
    });
  }

  function paintLive() {
    const el = tile('hubF1Live', 'half', 60, flagIcon, 'F1 Live Tracker', '<span id="hubF1LiveBadge"></span>');
    if (!el) return;
    const sub = document.getElementById('hubF1LiveSub'), body = document.getElementById('hubF1LiveBody'), badge = document.getElementById('hubF1LiveBadge');
    if (!live || live.error) {
      sub.textContent = live && live.error ? live.error : 'Loading…';
      badge.innerHTML = ''; return;
    }
    const s = live.session;
    sub.textContent = `${s.country} · ${s.name}` + (s.live ? '' : ` · ${klDay(s.start)} ${klTime(s.start)}`);
    badge.innerHTML = s.live ? '<span class="f1-live"><i></i>Live</span>' : '<span class="f1-off">Ended</span>';
    if (live.locked) {
      badge.innerHTML = '<span class="f1-live"><i></i>Live</span>';
      body.innerHTML = '<div class="bento-stat"><p class="f1-h">' + esc(s.name) + ' is on now</p><p class="f1-dim" style="white-space:normal">Live timing during a session needs a paid OpenF1 plan. The free replay opens at <b>' + esc(klTime(s.freeFrom)) + '</b> (' + esc(klDay(s.freeFrom)) + ', Malaysia time) in Driver Cam.</p></div>';
      return;
    }
    const dm = driverMap();
    const rows = (live.order || []).slice(0, 10).map((o) => {
      const d = dm.get(o.n) || {};
      return `<div class="f1-row"><span class="f1-pos">${o.pos}</span><span class="f1-bar" style="background:${esc(d.colour || '#888')}"></span><span class="f1-code">${esc(d.code || o.n)}</span><span class="f1-dim">${esc(d.team || '')}</span></div>`;
    }).join('');
    const msg = (live.messages || [])[0];
    if (!document.getElementById('f1Map') || !document.getElementById('f1Order')) {
      body.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr] gap-3 min-w-0">
        <div class="min-w-0"><canvas id="f1Map" class="f1-map" role="img" aria-label="Track map with car positions"></canvas></div>
        <div id="f1Order" class="flex flex-col gap-1 min-w-0"></div></div><div id="f1Msg"></div>
        <p class="text-[11px] text-[#57534E] dark:text-[#A8A29E]">Car dots move during a live session. Timing data from OpenF1 (can lag a few seconds).</p>`;
    }
    document.getElementById('f1Order').innerHTML = rows ? `<p class="f1-h">${s.live ? 'Running order' : 'Final order'}</p>` + rows : '<p class="f1-dim">No timing yet</p>';
    document.getElementById('f1Msg').innerHTML = msg ? `<p class="f1-msg" title="${esc(msg.text)}">${esc(klTime(msg.at))} · ${esc(msg.text)}</p>` : '';
    drawMap();
  }

  async function refreshLive() {
    if (liveBusy) return;
    liveBusy = true;
    try {
      const r = await fetch('/api/f1/live', { cache: 'no-store' });
      const j = await r.json();
      live = r.ok ? j : { error: j.error || 'F1 live data unavailable' };
      if (live.session) loadTrack(live.session.key);
    } catch (e) { live = { error: 'F1 live data unavailable' }; }
    liveBusy = false;
    paintLive();
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { if (visible()) refreshLive(); else liveTimer = setTimeout(refreshLive, 15000); }, live && live.locked ? 300000 : 120000);
  }

  // ---------------- F1 Season ----------------
  let season = null;
  function paintSeason() {
    const el = tile('hubF1Season', 'half', 61, pinIcon, 'F1 Season');
    if (!el) return;
    const sub = document.getElementById('hubF1SeasonSub'), body = document.getElementById('hubF1SeasonBody');
    if (!season || season.error) { sub.textContent = season ? season.error : 'Loading…'; return; }
    const n = season.next, now = Date.now();
    sub.textContent = n ? `Round ${n.round} of ${season.rounds} · ${n.name}` : `${season.season} season complete`;
    let nextSess = null;
    const sess = n ? n.sessions.map((s) => {
      const t = Date.parse(s.start), past = t + 2 * 36e5 < now, isNext = !past && !nextSess;
      if (isNext) nextSess = s;
      return `<div class="f1-sess ${past ? 'is-past' : ''} ${isNext ? 'is-next' : ''}"><b>${esc(s.name)}</b><span>${esc(klDay(s.start))} · ${esc(klTime(s.start))}</span></div>`;
    }).join('') : '';
    const count = nextSess ? `<div class="flex items-baseline justify-between gap-2"><span class="text-xs text-[#57534E] dark:text-[#C7B8AC]">Next: <b class="text-[#1C1917] dark:text-[#F5EFE6]">${esc(nextSess.name)}</b> (Malaysia time)</span><span id="f1Count" class="font-display text-lg font-bold tabular-nums text-[#B8431B] dark:text-[#FDBA74]">${left(Date.parse(nextSess.start) - now)}</span></div>` : '';
    const drv = (season.drivers || []).slice(0, 5).map((d) => `<div class="f1-row"><span class="f1-pos">${d.pos}</span><span class="f1-code">${esc(d.code)}</span><span class="f1-dim flex-1">${esc(d.team)}</span><b class="text-xs tabular-nums">${d.points}</b></div>`).join('');
    const tm = (season.teams || []).slice(0, 3).map((t) => `<div class="f1-row"><span class="f1-pos">${t.pos}</span><span class="f1-dim flex-1">${esc(t.name)}</span><b class="text-xs tabular-nums">${t.points}</b></div>`).join('');
    const pod = season.last ? season.last.top.slice(0, 3).map((t) => `${t.pos}. ${esc(t.code || t.name)}`).join('  ') : '';
    body.innerHTML = `${count}<div>${sess}</div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3"><div class="bento-stat"><p class="f1-h">Drivers</p>${drv}</div><div class="bento-stat"><p class="f1-h">Constructors</p>${tm}${pod ? `<p class="f1-h mt-2">Last race</p><p class="f1-dim">${esc(season.last.name)}: ${pod}</p>` : ''}</div></div>`;
    paintSeason.next = nextSess;
  }
  async function refreshSeason() {
    try {
      const r = await fetch('/api/f1/overview', { cache: 'no-store' });
      const j = await r.json();
      season = r.ok ? j : { error: j.error || 'F1 data unavailable' };
    } catch (e) { season = { error: 'F1 data unavailable' }; }
    paintSeason();
  }

  // ---------------- F1 Update (news) ----------------
  async function refreshNews() {
    const el = tile('hubF1News', 'wide', 62, newsIcon, 'F1 Update');
    if (!el) return;
    const sub = document.getElementById('hubF1NewsSub'), body = document.getElementById('hubF1NewsBody');
    try {
      const r = await fetch('/api/f1/news', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      sub.textContent = 'Latest from formula1.com';
      body.innerHTML = `<div class="f1-news">${(j.items || []).slice(0, 6).map((i) => `<a href="${esc(i.link)}" target="_blank" rel="noopener noreferrer" class="bento-stat"><b>${esc(i.title)}</b>${i.summary ? `<small>${esc(i.summary)}</small>` : ''}</a>`).join('')}</div>`;
    } catch (e) { sub.textContent = (e && e.message) || 'F1 news unavailable'; }
  }

  function start() {
    if (!document.getElementById('f1Grid') || typeof SERVER_PROXY === 'undefined' || !SERVER_PROXY) return;
    paintLive(); paintSeason();
    refreshLive(); refreshSeason(); refreshNews();
    setInterval(() => { if (visible()) { const c = document.getElementById('f1Count'); if (c && paintSeason.next) c.textContent = left(Date.parse(paintSeason.next.start) - Date.now()); } }, 1000);
    setInterval(() => { if (visible()) { refreshSeason(); refreshNews(); } }, 15 * 60e3);
    window.addEventListener('resize', () => drawMap());
    // The F1 tab is hidden until opened: draw the map and refresh when it is shown
    document.addEventListener('click', (e) => { if (e.target.closest('[data-view="f1"]')) setTimeout(() => { drawMap(); refreshLive(); }, 60); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshLive(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
