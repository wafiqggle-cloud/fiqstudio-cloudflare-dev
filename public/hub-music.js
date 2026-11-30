/* Hub "Music" page: an interactive song picker for the Google Drive library.
   Uses the Hub's own player (flacQueue, loadFlacTrack, the #flacAudioEl element), so the Hub card,
   this page and Fiq AI all control the same music. Motion matches the Task Manager dashboard:
   stagger in on arrival, cover cross-fade on track change, live equaliser on the playing row. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const audio = () => document.getElementById('flacAudioEl');
  const queue = () => (typeof flacQueue !== 'undefined' ? flacQueue : []);
  const cur = () => (typeof flacIndex !== 'undefined' ? flacIndex : 0);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = (s) => (!isFinite(s) || s < 0 ? '0:00' : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'));
  let filter = { q: '', album: '', fav: false };

  // Stable warm gradient per album or title, used when a song has no cover yet.
  const hue = (s) => [...String(s || 'x')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const grad = (t) => { const h = hue(t.album || t.title); return `linear-gradient(135deg,hsl(${h} 70% 58%),hsl(${(h + 40) % 360} 65% 32%))`; };
  const coverOf = (t) => t.coverUrl || (t.folderCoverId && typeof gdriveCoverCache !== 'undefined' && gdriveCoverCache[t.folderCoverId]) || '';
  const art = (t, cls) => { const u = coverOf(t); return u ? `<span class="${cls}" style="background-image:url('${esc(u)}')"></span>` : `<span class="${cls} mp-noart" style="background:${grad(t)}"><svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></span>`; };

  const css = document.createElement('style');
  css.textContent = `
  #musicPage{--mp-ink:#1C1917;--mp-mute:#57534E;--mp-line:rgba(28,25,23,.09);--mp-surf:rgba(255,253,249,.78);--mp-acc:#B8431B}
  .dark #musicPage{--mp-ink:#F5EFE6;--mp-mute:#C7B8AC;--mp-line:rgba(245,239,230,.09);--mp-surf:rgba(33,21,16,.72);--mp-acc:#E0763F}
  #musicPage{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;color:var(--mp-ink);min-width:0}
  .mp-in>*{animation:mpIn .55s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--i,0)*60ms)}
  @keyframes mpIn{from{opacity:0;transform:translateY(12px);filter:blur(5px)}to{opacity:1;transform:none;filter:none}}
  .mp-hero{position:relative;overflow:hidden;border-radius:24px;padding:22px;display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;color:#fff;isolation:isolate;min-height:230px}
  .mp-hero-bg{position:absolute;inset:-40px;z-index:-1;background-size:cover;background-position:center;filter:blur(40px) saturate(1.3);transform:scale(1.1);transition:opacity .6s}
  .mp-hero::after{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(20,12,9,.35),rgba(20,12,9,.78))}
  .mp-cover{width:180px;height:180px;border-radius:18px;background-size:cover;background-position:center;box-shadow:0 20px 40px -18px rgba(0,0,0,.7);display:grid;place-items:center;transition:transform .5s cubic-bezier(.34,1.35,.64,1)}
  .mp-cover.swap{animation:mpSwap .6s cubic-bezier(.2,.8,.2,1)}
  @keyframes mpSwap{from{opacity:0;transform:scale(.86) rotate(-3deg)}to{opacity:1;transform:none}}
  .mp-hero.playing .mp-cover{transform:scale(1.03)}
  .mp-noart svg{width:42%;height:42%;fill:none;stroke:rgba(255,255,255,.85);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
  .mp-meta{min-width:0}.mp-eyebrow{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.75}
  .mp-title{font:800 28px/1.1 'Plus Jakarta Sans',Inter,sans-serif;margin:6px 0 4px;letter-spacing:-.02em;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .mp-sub{font-size:13px;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .mp-ctrls{display:flex;align-items:center;gap:10px;margin-top:16px}
  .mp-btn{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:#fff;background:rgba(255,255,255,.12);cursor:pointer;transition:transform .26s cubic-bezier(.34,1.56,.64,1),background-color .15s}
  .mp-btn:hover{background:rgba(255,255,255,.22)}.mp-btn:active{transform:scale(.9)}
  .mp-btn svg{width:18px;height:18px;fill:currentColor}.mp-btn.on{background:#fff;color:#1C1411}
  .mp-btn.big{width:56px;height:56px;background:#fff;color:#1C1411}.mp-btn.big svg{width:24px;height:24px}
  .mp-seek{display:flex;align-items:center;gap:10px;margin-top:14px;font-size:11px;font-variant-numeric:tabular-nums;opacity:.9}
  .mp-seek input,.mp-vol input{flex:1;min-width:0;width:100%;accent-color:#fff;height:4px;cursor:pointer}
  .mp-vol{display:flex;align-items:center;gap:8px;margin-left:auto;width:130px;flex:none;padding-right:4px}.mp-vol svg{width:16px;height:16px;fill:none;stroke:#fff;stroke-width:2;flex:none}
  .mp-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .mp-search{flex:1;min-width:180px;display:flex;align-items:center;gap:8px;padding:9px 14px;border-radius:999px;background:var(--mp-surf);border:1px solid var(--mp-line)}
  .mp-search input{flex:1;background:transparent;border:0;outline:0;font-size:13px;color:var(--mp-ink)}
  .mp-search svg{width:16px;height:16px;fill:none;stroke:var(--mp-mute);stroke-width:2}
  .mp-chip{padding:7px 13px;border-radius:999px;font-size:12px;font-weight:700;background:var(--mp-surf);border:1px solid var(--mp-line);color:var(--mp-ink);cursor:pointer;transition:transform .26s cubic-bezier(.34,1.56,.64,1),background-color .15s}
  .mp-chip:active{transform:scale(.94)}.mp-chip.on{background:var(--mp-acc);border-color:var(--mp-acc);color:#fff}
  .mp-h{font:700 15px 'Plus Jakarta Sans',Inter,sans-serif;margin:0 0 10px;display:flex;justify-content:space-between;align-items:baseline}
  .mp-h small{font:600 11px Inter,sans-serif;color:var(--mp-mute)}
  .mp-albums{display:flex;gap:14px;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x mandatory;scrollbar-width:none}.mp-albums::-webkit-scrollbar{display:none}
  .mp-album{flex:none;width:132px;scroll-snap-align:start;text-align:left;cursor:pointer}
  .mp-album .mp-acov{display:block;width:132px;height:132px;border-radius:16px;background-size:cover;background-position:center;transition:transform .3s cubic-bezier(.34,1.56,.64,1),box-shadow .2s;display:grid;place-items:center}
  .mp-album:hover .mp-acov{transform:translateY(-4px) scale(1.02);box-shadow:0 14px 28px -16px rgba(0,0,0,.6)}
  .mp-album.on .mp-acov{outline:3px solid var(--mp-acc);outline-offset:2px}
  .mp-album b{display:block;font-size:12.5px;margin-top:7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mp-album small{font-size:11px;color:var(--mp-mute)}
  .mp-list{border-radius:20px;background:var(--mp-surf);border:1px solid var(--mp-line);padding:6px}
  .mp-row{display:grid;grid-template-columns:28px 44px minmax(0,1fr) auto 36px;align-items:center;gap:12px;padding:8px 10px;border-radius:14px;cursor:pointer;width:100%;text-align:left;color:var(--mp-ink);animation:mpIn .45s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(var(--r,0)*28ms);transition:background-color .15s}
  .mp-still .mp-row,.mp-still>*{animation:none}
  .mp-row:hover{background:var(--mp-line)}.mp-row.cur{background:color-mix(in srgb,var(--mp-acc) 14%,transparent)}
  .mp-num{font-size:12px;color:var(--mp-mute);text-align:center;font-variant-numeric:tabular-nums}
  .mp-row:hover .mp-num .n{display:none}.mp-num .p{display:none}.mp-row:hover .mp-num .p{display:inline}
  .mp-num .p svg{width:14px;height:14px;fill:var(--mp-ink)}
  .mp-thumb{width:44px;height:44px;border-radius:10px;background-size:cover;background-position:center;display:grid;place-items:center}
  .mp-thumb.mp-noart svg{width:20px;height:20px}
  .mp-ti{min-width:0}.mp-ti b{display:block;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .mp-row.cur .mp-ti b{color:var(--mp-acc)}
  .mp-ti small{display:block;font-size:11.5px;color:var(--mp-mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .mp-fmt{font-size:10.5px;font-weight:700;color:var(--mp-mute);padding:2px 7px;border-radius:99px;border:1px solid var(--mp-line)}
  .mp-fav{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;color:var(--mp-mute);transition:transform .3s cubic-bezier(.34,1.56,.64,1),color .15s}
  .mp-fav:hover{transform:scale(1.15)}.mp-fav.on{color:#E0457B}.mp-fav.pop{animation:mpPop .45s cubic-bezier(.34,1.56,.64,1)}
  @keyframes mpPop{40%{transform:scale(1.45)}}
  .mp-fav svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2}.mp-fav.on svg{fill:currentColor}
  .mp-eq{display:inline-flex;gap:2px;align-items:flex-end;height:14px}.mp-eq i{width:3px;border-radius:2px;background:var(--mp-acc);animation:mpEq .9s ease-in-out infinite}
  .mp-eq i:nth-child(2){animation-delay:-.3s}.mp-eq i:nth-child(3){animation-delay:-.6s}.mp-eq.paused i{animation-play-state:paused;height:30%}
  @keyframes mpEq{0%,100%{height:25%}50%{height:100%}}
  .mp-empty{padding:40px 16px;text-align:center;color:var(--mp-mute);font-size:13px}
  .mp-empty b{display:block;color:var(--mp-ink);font-size:15px;margin-bottom:6px}
  .mp-empty button{margin-top:12px;padding:9px 16px;border-radius:999px;background:var(--mp-acc);color:#fff;font-weight:700;font-size:12px;cursor:pointer}
  @media (max-width:640px){.mp-hero{grid-template-columns:1fr;text-align:center;justify-items:center;padding:20px}.mp-cover{width:200px;height:200px}.mp-ctrls{justify-content:center}.mp-vol{display:none}.mp-title{font-size:22px}.mp-search{flex-basis:100%}
    .mp-row{grid-template-columns:40px minmax(0,1fr) 36px}.mp-num,.mp-fmt{display:none}}
  .mp-lyr{scroll-margin-top:96px;position:relative;border-radius:24px;overflow:hidden;color:#fff;isolation:isolate;animation:mpIn .5s cubic-bezier(.2,.8,.2,1) both}
  .mp-lyr-bg{position:absolute;inset:-60px;z-index:-1;background-size:cover;background-position:center;filter:blur(60px) saturate(1.4) brightness(.55);transform:scale(1.2)}
  .mp-lyr-head{display:flex;align-items:center;justify-content:space-between;padding:14px 20px 0;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;opacity:.7}
  .mp-lyr-scroll{max-height:380px;overflow-y:auto;padding:22px 20px 120px;scrollbar-width:none;-webkit-mask-image:linear-gradient(transparent,#000 12%,#000 80%,transparent);mask-image:linear-gradient(transparent,#000 12%,#000 80%,transparent)}
  .mp-lyr-scroll::-webkit-scrollbar{display:none}
  .mp-ly{display:block;width:100%;text-align:left;font-size:26px;line-height:1.3;font-weight:800;letter-spacing:-.01em;padding:7px 0;opacity:.32;transform-origin:left center;transition:opacity .35s,transform .45s cubic-bezier(.2,.8,.2,1),filter .35s;filter:blur(.6px);cursor:pointer;color:inherit}
  .mp-ly:hover{opacity:.6}.mp-ly.past{opacity:.45}.mp-ly.on{opacity:1;transform:scale(1.03);filter:none}
  .mp-ly.gap{font-size:18px;letter-spacing:.3em}
  .mp-lyr-plain{white-space:pre-line;font-size:20px;line-height:1.55;font-weight:700;opacity:.92}
  .mp-lyr-msg{padding:34px 20px 40px;text-align:center;font-size:15px;opacity:.85}.mp-lyr-msg b{display:block;font-size:18px;margin-bottom:4px}
  .mp-lyr-dots{display:inline-flex;gap:6px}.mp-lyr-dots i{width:8px;height:8px;border-radius:50%;background:#fff;animation:mpDot 1s ease-in-out infinite}.mp-lyr-dots i:nth-child(2){animation-delay:.15s}.mp-lyr-dots i:nth-child(3){animation-delay:.3s}
  @keyframes mpDot{0%,100%{opacity:.25;transform:translateY(0)}50%{opacity:1;transform:translateY(-4px)}}
  @media (max-width:640px){.mp-ly{font-size:21px}.mp-lyr-scroll{max-height:55vh}.mp-lyr-plain{font-size:18px}}
  @media (prefers-reduced-motion:reduce){#musicPage *{animation:none!important;transition:none!important}}`;
  document.head.appendChild(css);

  const I = {
    play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
    shuf: '<svg viewBox="0 0 24 24"><path d="M10.6 9.2 5.4 4 4 5.4l5.2 5.2zM14.5 4l2 2L4 18.6 5.4 20 18 7.5l2 2V4zm.3 9.4-1.4 1.4 3.1 3.1-2 2H20v-5.5l-2 2z"/></svg>',
    rep: '<svg viewBox="0 0 24 24"><path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/></svg>',
    heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-4.4-9.3-9C1.3 9 3 5 7 5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 4 0 5.7 4 4.3 7-2.3 4.6-9.3 9-9.3 9z"/></svg>',
    vol: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    lyr: '<svg viewBox="0 0 24 24"><path d="M4 5h11v2H4zm0 4h11v2H4zm0 4h7v2H4zm13.5-6v7.6a2.5 2.5 0 1 0 2 2.4V9H22V7z"/></svg>'
  };

  function albums() {
    const m = new Map();
    queue().forEach((t) => { const k = t.album || 'Singles'; if (!m.has(k)) m.set(k, []); m.get(k).push(t); });
    return [...m.entries()];
  }
  function visible() {
    const q = filter.q.trim().toLowerCase();
    return queue().map((t, i) => ({ t, i })).filter(({ t }) =>
      (!filter.album || (t.album || 'Singles') === filter.album) &&
      (!filter.fav || (typeof isTrackFavorite === 'function' && isTrackFavorite(t))) &&
      (!q || [t.title, t.artist, t.album].join(' ').toLowerCase().includes(q)));
  }
  const playing = () => { const a = audio(); return !!(a && !a.paused && a.getAttribute('src')); };

  // ---------- Lyrics: from the song file first, then LRCLIB through the Worker ----------
  const lyr = { open: false, key: '', status: 'idle', lines: [], plain: '', active: -1, holdUntil: 0 };
  const lyrCache = new Map();
  const keyOf = (t) => (t ? t.driveId || t.title : '');
  function parseLrc(text) {
    const out = [];
    String(text || '').split(/\r?\n/).forEach((line) => {
      const tags = [...line.matchAll(/\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
      if (!tags.length) return;
      const words = line.replace(/\[[^\]]*\]/g, '').trim();
      tags.forEach((m) => out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text: words }));
    });
    return out.sort((a, b) => a.t - b.t);
  }
  function setLyrics(data) {
    const lines = parseLrc(data.synced || '');
    if (lines.length) { lyr.status = 'ok'; lyr.lines = lines; lyr.plain = ''; }
    else if (data.plain) { lyr.status = 'ok'; lyr.lines = []; lyr.plain = data.plain; }
    else if (data.instrumental) { lyr.status = 'instrumental'; lyr.lines = []; lyr.plain = ''; }
    else { lyr.status = 'none'; lyr.lines = []; lyr.plain = ''; }
    lyr.active = -1;
  }
  async function loadLyrics() {
    const t = queue()[cur()], k = keyOf(t);
    if (!t || k === lyr.key) return;
    lyr.key = k;
    if (lyrCache.has(k)) { setLyrics(lyrCache.get(k)); paintLyrics(); return; }
    if (t.lyrics) { const d = parseLrc(t.lyrics).length ? { synced: t.lyrics } : { plain: t.lyrics }; lyrCache.set(k, d); setLyrics(d); paintLyrics(); return; }
    lyr.status = 'loading'; paintLyrics();
    const a = audio(), dur = a && isFinite(a.duration) ? Math.round(a.duration) : 0;
    let d = { none: true };
    try {
      const q = new URLSearchParams({ title: t.title || '', artist: t.artist || '', album: t.album || '', duration: String(dur) });
      const r = await fetch('/api/music/lyrics?' + q, { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      d = r.ok && j.ok ? j : { error: r.status >= 500 };
    } catch (e) { d = { error: true }; }
    if (!d.error) lyrCache.set(k, d);
    if (lyr.key !== k) return; // song changed while loading
    if (d.error) { lyr.status = 'error'; lyr.lines = []; lyr.plain = ''; } else setLyrics(d);
    paintLyrics();
  }
  function lyrBodyHtml() {
    if (lyr.status === 'loading' || lyr.status === 'idle') return `<div class="mp-lyr-msg"><span class="mp-lyr-dots"><i></i><i></i><i></i></span></div>`;
    if (lyr.status === 'instrumental') return `<div class="mp-lyr-msg"><b>Instrumental</b>This song has no words.</div>`;
    if (lyr.status === 'error') return `<div class="mp-lyr-msg"><b>Lyrics could not load</b>Check your connection and try again.</div>`;
    if (lyr.status === 'none') { const t = queue()[cur()]; return `<div class="mp-lyr-msg"><b>No lyrics found</b>${t && !t.artist ? 'This song has no artist name, so it is hard to find. ' : ''}You can also put lyrics inside the song file (LYRICS tag).</div>`; }
    if (lyr.plain) return `<div class="mp-lyr-scroll"><div class="mp-lyr-plain">${esc(lyr.plain)}</div></div>`;
    return `<div class="mp-lyr-scroll" id="mpLyrScroll">${lyr.lines.map((l, i) => `<button class="mp-ly ${l.text ? '' : 'gap'}" data-mp-ly="${i}">${l.text ? esc(l.text) : '•••'}</button>`).join('')}</div>`;
  }
  function lyrHtml() {
    if (!lyr.open) return '';
    const t = queue()[cur()]; if (!t) return '';
    const u = coverOf(t);
    return `<section class="mp-lyr" id="mpLyr"><span class="mp-lyr-bg" style="${u ? `background-image:url('${esc(u)}')` : `background:${grad(t)}`}"></span>
      <div class="mp-lyr-head"><span>Lyrics</span><span>${lyr.lines.length ? 'Synced' : ''}</span></div><div id="mpLyrBody">${lyrBodyHtml()}</div></section>`;
  }
  function paintLyrics() {
    const box = $('#mpLyr');
    if (!lyr.open) { if (box) box.remove(); return; }
    const html = lyrHtml(); if (!html) return;
    const d = document.createElement('div'); d.innerHTML = html; const n = d.firstElementChild;
    if (box) { n.style.animation = 'none'; box.replaceWith(n); }
    else { const hero = $('#musicPage .mp-hero'); if (hero) hero.after(n); }
    lyr.active = -1; syncLyrics(true);
  }
  function syncLyrics(jump) {
    if (!lyr.open || !lyr.lines.length) return;
    const a = audio(), sc = $('#mpLyrScroll'); if (!a || !sc) return;
    const now = a.currentTime + 0.25;
    let i = -1; for (let k = 0; k < lyr.lines.length && lyr.lines[k].t <= now; k++) i = k;
    if (i === lyr.active && !jump) return;
    lyr.active = i;
    sc.querySelectorAll('.mp-ly').forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('past', k < i); });
    if (Date.now() < lyr.holdUntil) return; // the user is scrolling by hand
    const el = sc.querySelector(`[data-mp-ly="${Math.max(0, i)}"]`);
    if (el) sc.scrollTo({ top: el.offsetTop - sc.clientHeight * 0.35, behavior: jump || reduced() ? 'auto' : 'smooth' });
  }
  ['wheel', 'touchmove'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target.closest && e.target.closest('#mpLyrScroll')) lyr.holdUntil = Date.now() + 3500; }, { passive: true }));

  function heroHtml() {
    const q = queue(), t = q[cur()];
    if (!t) return `<section class="mp-hero" style="--i:0;background:linear-gradient(135deg,#5b2a17,#1c1411)"><span class="mp-cover mp-noart" style="background:linear-gradient(135deg,#B8431B,#3a1c10)">${I.play.replace('<svg', '<svg style="fill:#fff;stroke:none"')}</span><div class="mp-meta"><p class="mp-eyebrow">Music</p><h2 class="mp-title">No songs yet</h2><p class="mp-sub">Sync your Google Drive folder in Settings → Music.</p></div></section>`;
    const a = audio(), u = coverOf(t);
    return `<section class="mp-hero ${playing() ? 'playing' : ''}" style="--i:0"><span class="mp-hero-bg" style="${u ? `background-image:url('${esc(u)}')` : `background:${grad(t)}`}"></span>
      ${art(t, 'mp-cover')}
      <div class="mp-meta"><p class="mp-eyebrow">${playing() ? 'Now playing' : 'Paused'} · ${cur() + 1} of ${q.length}</p><h2 class="mp-title">${esc(t.title)}</h2><p class="mp-sub">${esc(t.artist || 'Unknown artist')}${t.album ? ' · ' + esc(t.album) : ''}</p>
        <div class="mp-ctrls"><button class="mp-btn ${typeof flacShuffle !== 'undefined' && flacShuffle ? 'on' : ''}" data-mp="shuffle" aria-label="Shuffle">${I.shuf}</button><button class="mp-btn" data-mp="prev" aria-label="Previous">${I.prev}</button><button class="mp-btn big" data-mp="toggle" aria-label="${playing() ? 'Pause' : 'Play'}">${playing() ? I.pause : I.play}</button><button class="mp-btn" data-mp="next" aria-label="Next">${I.next}</button><button class="mp-btn ${typeof flacRepeat !== 'undefined' && flacRepeat ? 'on' : ''}" data-mp="repeat" aria-label="Repeat">${I.rep}</button><button class="mp-btn ${lyr.open ? 'on' : ''}" data-mp="lyrics" aria-label="Lyrics" aria-pressed="${lyr.open}">${I.lyr}</button>
          <span class="mp-vol">${I.vol}<input type="range" id="mpVol" min="0" max="100" value="${Math.round((a ? a.volume : 1) * 100)}" aria-label="Volume"></span></div>
        <div class="mp-seek"><span id="mpCur">${fmt(a ? a.currentTime : 0)}</span><input type="range" id="mpSeek" min="0" max="${Math.max(1, Math.floor(a && isFinite(a.duration) ? a.duration : 0))}" value="${Math.floor(a ? a.currentTime : 0)}" aria-label="Seek"><span id="mpDur">${fmt(a && isFinite(a.duration) ? a.duration : 0)}</span></div></div></section>`;
  }

  function listHtml() {
    const v = visible(), p = playing();
    if (!queue().length) return `<div class="mp-list"><div class="mp-empty"><b>Your library is empty</b>Put songs in the FiqStudio Music folder on Google Drive, then sync.<br><button data-mp="sync">Sync from Drive</button></div></div>`;
    if (!v.length) return `<div class="mp-list"><div class="mp-empty"><b>No songs match</b>Try another search or filter.</div></div>`;
    return `<div class="mp-list">${v.map(({ t, i }, n) => `<div class="mp-row ${i === cur() ? 'cur' : ''}" role="button" tabindex="0" data-mp-play="${i}" style="--r:${Math.min(n, 18)}">
      <span class="mp-num">${i === cur() ? `<span class="mp-eq ${p ? '' : 'paused'}"><i></i><i></i><i></i></span>` : `<span class="n">${i + 1}</span><span class="p">${I.play}</span>`}</span>
      ${art(t, 'mp-thumb')}<span class="mp-ti"><b>${esc(t.title)}</b><small>${esc(t.artist || 'Unknown artist')}${t.album ? ' · ' + esc(t.album) : ''}</small></span>
      <span class="mp-fmt">${esc(String(t.ext || '').toUpperCase() || 'AUDIO')}</span>
      <button class="mp-fav ${typeof isTrackFavorite === 'function' && isTrackFavorite(t) ? 'on' : ''}" data-mp-fav="${i}" aria-label="Favourite">${I.heart}</button></div>`).join('')}</div>`;
  }

  function render(fresh) {
    const el = $('#musicPage'); if (!el) return;
    const al = albums(), favN = queue().filter((t) => typeof isTrackFavorite === 'function' && isTrackFavorite(t)).length;
    el.className = fresh && !reduced() ? 'mp-in' : 'mp-still';
    el.innerHTML = heroHtml() + lyrHtml() +
      `<div class="mp-bar" style="--i:1"><label class="mp-search">${I.search}<input id="mpSearch" type="search" placeholder="Search songs, artists, albums" value="${esc(filter.q)}" autocomplete="off"></label>
        <button class="mp-chip ${!filter.fav && !filter.album ? 'on' : ''}" data-mp="all">All ${queue().length}</button><button class="mp-chip ${filter.fav ? 'on' : ''}" data-mp="fav">♥ Favourites ${favN}</button><button class="mp-chip" data-mp="sync">Sync</button></div>` +
      (al.length > 1 ? `<section style="--i:2"><h3 class="mp-h">Albums <small>${al.length}</small></h3><div class="mp-albums">${al.map(([name, ts]) => `<button class="mp-album ${filter.album === name ? 'on' : ''}" data-mp-album="${esc(name)}">${art(ts[0], 'mp-acov')}<b>${esc(name)}</b><small>${ts.length} song${ts.length > 1 ? 's' : ''}</small></button>`).join('')}</div></section>` : '') +
      `<section style="--i:3"><h3 class="mp-h">${filter.album ? esc(filter.album) : filter.fav ? 'Favourites' : 'All songs'} <small>${visible().length} song${visible().length === 1 ? '' : 's'}</small></h3><div id="mpList">${listHtml()}</div></section>`;
    loadCovers();
  }
  // Lists and hero only, without replaying the entry motion (used after play, favourite, search).
  function refresh(swapCover) {
    const el = $('#musicPage'); if (!el || !el.offsetParent) return;
    const hero = el.querySelector('.mp-hero'); if (hero) { const d = document.createElement('div'); d.innerHTML = heroHtml(); const nh = d.firstElementChild; nh.style.animation = 'none'; hero.replaceWith(nh); if (swapCover && !reduced()) { const c = nh.querySelector('.mp-cover'); c && c.classList.add('swap'); } }
    const l = $('#mpList'); if (l) { l.innerHTML = listHtml(); l.querySelectorAll('.mp-row').forEach((r) => (r.style.animation = 'none')); }
  }
  // Folder covers come from Drive once per album, then stay cached in the Hub.
  let covering = false; const tried = new Set();
  async function loadCovers() {
    if (covering || typeof fetchDriveCoverById !== 'function') return; covering = true;
    const ids = [...new Set(queue().map((t) => t.folderCoverId).filter((id) => id && !(gdriveCoverCache || {})[id]))].slice(0, 12);
    for (const id of ids) { try { await fetchDriveCoverById(id); } catch (e) {} }
    // Songs with art inside the file (no folder image): read their tags in the background, one by one.
    if (typeof prefetchTrackArtwork === 'function') {
      const todo = queue().map((t, i) => ({ t, i })).filter(({ t }) => t.source === 'gdrive' && !coverOf(t) && !tried.has(t.driveId)).slice(0, 40);
      for (const { t, i } of todo) { tried.add(t.driveId); try { await prefetchTrackArtwork(i); } catch (e) {} }
      if (todo.some(({ t }) => coverOf(t))) ids.push('art');
    }
    covering = false; if (ids.length) { const el = $('#musicPage'); if (el && el.offsetParent) { el.className = 'mp-still'; render(false); } }
  }

  document.addEventListener('click', (e) => {
    const page = e.target.closest('#musicPage'); if (!page) return;
    const fav = e.target.closest('[data-mp-fav]');
    if (fav) { e.stopPropagation(); const t = queue()[+fav.dataset.mpFav]; if (t && typeof toggleTrackFavorite === 'function') { toggleTrackFavorite(t); refresh(); const b = page.querySelector(`[data-mp-fav="${fav.dataset.mpFav}"]`); if (b) { b.classList.add('pop'); } } return; }
    const row = e.target.closest('[data-mp-play]');
    if (row) { const i = +row.dataset.mpPlay; if (i === cur() && audio() && audio().getAttribute('src')) toggleFlacPlay(); else loadFlacTrack(i, true); setTimeout(() => refresh(true), 60); return; }
    const ly = e.target.closest('[data-mp-ly]');
    if (ly) { const l = lyr.lines[+ly.dataset.mpLy], a = audio(); if (l && a) { a.currentTime = l.t; lyr.holdUntil = 0; if (a.paused) toggleFlacPlay(); syncLyrics(true); } return; }
    const al = e.target.closest('[data-mp-album]');
    if (al) { filter.album = filter.album === al.dataset.mpAlbum ? '' : al.dataset.mpAlbum; filter.fav = false; render(false); return; }
    const b = e.target.closest('[data-mp]'); if (!b) return;
    const k = b.dataset.mp;
    if (k === 'toggle') { if (!queue().length) return; toggleFlacPlay(); }
    else if (k === 'next') { nextFlacTrack(); setTimeout(() => refresh(true), 60); return; }
    else if (k === 'prev') { prevFlacTrack(); setTimeout(() => refresh(true), 60); return; }
    else if (k === 'shuffle') { flacShuffle = !flacShuffle; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    else if (k === 'repeat') { flacRepeat = !flacRepeat; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    else if (k === 'lyrics') { lyr.open = !lyr.open; if (lyr.open) { lyr.key = ''; paintLyrics(); loadLyrics(); if (innerWidth <= 640) { const box = $('#mpLyr'); if (box) box.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' }); } } else paintLyrics(); }
    else if (k === 'all') { filter = { q: filter.q, album: '', fav: false }; render(false); return; }
    else if (k === 'fav') { filter.fav = !filter.fav; filter.album = ''; render(false); return; }
    else if (k === 'sync') { if (typeof syncGoogleDriveFolder === 'function') syncGoogleDriveFolder(false).then(() => render(false)); return; }
    refresh();
  });
  document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('#musicPage [data-mp-play]') && e.target.matches('[data-mp-play]')) { e.preventDefault(); e.target.click(); } });
  document.addEventListener('input', (e) => {
    const a = audio();
    if (e.target.id === 'mpSearch') { filter.q = e.target.value; const l = $('#mpList'); if (l) { l.innerHTML = listHtml(); } const h = $('#musicPage section:last-child .mp-h small'); if (h) { const n = visible().length; h.textContent = n + ' song' + (n === 1 ? '' : 's'); } }
    if (e.target.id === 'mpSeek' && a) a.currentTime = +e.target.value || 0;
    if (e.target.id === 'mpVol' && a) a.volume = Math.min(1, Math.max(0, (+e.target.value || 0) / 100));
  });
  // Keep the page in step with the player wherever it is controlled from (Hub card, Fiq AI).
  function wireAudio() {
    const a = audio(); if (!a || a.dataset.mpWired) return; a.dataset.mpWired = '1';
    let lastSrc = a.getAttribute('src');
    ['play', 'pause'].forEach((ev) => a.addEventListener(ev, () => refresh(false)));
    a.addEventListener('loadedmetadata', () => { const s = a.getAttribute('src'); refresh(s !== lastSrc); lastSrc = s; if (lyr.open && $('#mpLyr')) loadLyrics(); });
    a.addEventListener('seeked', () => syncLyrics(true));
    a.addEventListener('timeupdate', () => { const s = $('#mpSeek'), c = $('#mpCur'), d = $('#mpDur'); if (!s) return; if (document.activeElement !== s) { s.max = Math.max(1, Math.floor(isFinite(a.duration) ? a.duration : 0)); s.value = Math.floor(a.currentTime); } if (c) c.textContent = fmt(a.currentTime); if (d) d.textContent = fmt(isFinite(a.duration) ? a.duration : 0); syncLyrics(false); });
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-view="music"]')) setTimeout(() => { wireAudio(); render(true); }, 30); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireAudio); else wireAudio();
  window.FiqMusicPage = { render, refresh };
})();
