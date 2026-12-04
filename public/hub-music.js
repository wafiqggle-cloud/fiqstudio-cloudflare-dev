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
  .mp-chip{padding:7px 13px;border-radius:999px;font-size:12px;font-weight:700;background:var(--mp-surf);border:1px solid var(--mp-line);color:var(--mp-ink);cursor:pointer;transition:transform .26s cubic-bezier(.34,1.56,.64,1),background-color .15s}.mp-heart{display:inline-flex;width:13px;height:13px;margin-right:5px;vertical-align:-2px}.mp-heart svg{width:100%;height:100%;fill:currentColor}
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
  .mp-fmt{font-size:11px;font-weight:700;color:var(--mp-mute);padding:2px 7px;border-radius:99px;border:1px solid var(--mp-line)}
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
  /* Full-screen lyrics: cover and controls on the left, big lyrics on the right, moving colour background from the cover. */
  .mpf{position:fixed;inset:0;z-index:90;color:#fff;overflow:hidden;background:#140d0a;opacity:0;transform:scale(1.02);transition:opacity .35s ease,transform .45s cubic-bezier(.2,.8,.2,1);font-family:inherit}
  .mpf.show{opacity:1;transform:none}
  .mpf-bg{position:absolute;inset:-10%;filter:blur(70px) saturate(1.5);transform:translateZ(0)}
  .mpf-bg i{position:absolute;width:62vmax;height:62vmax;border-radius:50%;opacity:.95;transition:background-color 1.2s ease;will-change:transform}
  .mpf-bg .b1{left:-14vmax;top:-18vmax;animation:mpfA 23s ease-in-out infinite alternate}
  .mpf-bg .b2{right:-18vmax;top:-8vmax;animation:mpfB 29s ease-in-out infinite alternate}
  .mpf-bg .b3{left:6vmax;bottom:-26vmax;animation:mpfC 26s ease-in-out infinite alternate}
  .mpf-bg .b4{right:-6vmax;bottom:-20vmax;width:48vmax;height:48vmax;animation:mpfD 33s ease-in-out infinite alternate}
  @keyframes mpfA{0%{transform:translate(0,0) scale(1)}50%{transform:translate(18vmax,10vmax) scale(1.18)}100%{transform:translate(6vmax,24vmax) scale(.92)}}
  @keyframes mpfB{0%{transform:translate(0,0) scale(1.05)}50%{transform:translate(-22vmax,14vmax) scale(.9)}100%{transform:translate(-8vmax,26vmax) scale(1.15)}}
  @keyframes mpfC{0%{transform:translate(0,0) scale(.95)}50%{transform:translate(20vmax,-16vmax) scale(1.2)}100%{transform:translate(34vmax,-4vmax) scale(1)}}
  @keyframes mpfD{0%{transform:translate(0,0) rotate(0)}50%{transform:translate(-26vmax,-18vmax) rotate(40deg)}100%{transform:translate(-12vmax,-30vmax) rotate(80deg)}}
  .mpf-shade{position:absolute;inset:0;background:radial-gradient(120% 90% at 30% 40%,rgba(0,0,0,.05),rgba(0,0,0,.38))}
  .mpf-x{position:absolute;top:max(16px,env(safe-area-inset-top));left:18px;z-index:3;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:#fff;background:rgba(255,255,255,.12);cursor:pointer;transition:background-color .15s,transform .2s}
  .mpf-x:hover{background:rgba(255,255,255,.22)}.mpf-x:active{transform:scale(.92)}.mpf-x svg{width:18px;height:18px;stroke:currentColor;stroke-width:2.4;fill:none}
  .mpf-wrap{position:relative;z-index:2;height:100%;display:grid;grid-template-columns:minmax(260px,400px) minmax(0,1fr);gap:clamp(28px,6vw,96px);align-items:center;max-width:1240px;margin:0 auto;padding:40px clamp(24px,5vw,64px)}
  .mpf-side{display:flex;flex-direction:column;gap:14px;align-self:center}
  .mpf-cover{width:100%;aspect-ratio:1;border-radius:14px;background-size:cover;background-position:center;box-shadow:0 30px 60px -20px rgba(0,0,0,.6);display:grid;place-items:center;transition:transform .6s cubic-bezier(.34,1.35,.64,1)}
  .mpf.paused .mpf-cover{transform:scale(.92)}
  .mpf-cover svg{width:34%;height:34%;fill:none;stroke:#fff;stroke-width:1.6;opacity:.9}
  .mpf-meta b{display:block;font-size:17px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .mpf-meta small{display:block;font-size:14px;opacity:.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
  .mpf-seek input{width:100%;accent-color:#fff;height:4px;cursor:pointer;display:block}
  .mpf-time{display:flex;justify-content:space-between;font-size:11px;font-variant-numeric:tabular-nums;opacity:.65;margin-top:6px}
  .mpf-ctrls{display:flex;align-items:center;justify-content:space-between;padding:0 6px}
  .mpf-b{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;color:#fff;cursor:pointer;opacity:.9;transition:transform .25s cubic-bezier(.34,1.56,.64,1),background-color .15s,opacity .15s}
  .mpf-b:hover{background:rgba(255,255,255,.12)}.mpf-b:active{transform:scale(.88)}.mpf-b svg{width:22px;height:22px;fill:currentColor}
  .mpf-b.big svg{width:38px;height:38px}.mpf-b.big{width:60px;height:60px}.mpf-b.small svg{width:18px;height:18px}
  .mpf-b.small{opacity:.55}.mpf-b.small.on{opacity:1}
  .mpf-vol{display:flex;align-items:center;gap:10px;opacity:.85}.mpf-vol svg{width:16px;height:16px;fill:none;stroke:#fff;stroke-width:2;flex:none}.mpf-vol input{flex:1;accent-color:#fff;height:4px;cursor:pointer}
  .mpf-lyr{position:relative;height:100%;min-height:0;overflow-y:auto;scrollbar-width:none;padding:34vh 0 52vh;-webkit-mask-image:linear-gradient(transparent,#000 18%,#000 72%,transparent);mask-image:linear-gradient(transparent,#000 18%,#000 72%,transparent)}
  .mpf-lyr::-webkit-scrollbar{display:none}
  .mpf-ly{display:block;width:100%;text-align:left;font-size:clamp(20px,2.3vw,30px);line-height:1.25;font-weight:800;letter-spacing:-.022em;padding:9px 0;color:rgba(255,255,255,.34);filter:blur(var(--bl,0px));transform-origin:left center;transition:color .45s ease,filter .5s ease,transform .7s cubic-bezier(.2,.8,.2,1),opacity .45s;cursor:pointer;-webkit-tap-highlight-color:transparent}
  @media (hover:hover){.mpf-ly:hover{color:rgba(255,255,255,.6);filter:none}}
  .mpf-ly.past{color:rgba(255,255,255,.3)}
  .mpf-ly.on{transform:scale(1.025);filter:none}
  .mpf-ly .w{display:inline-block;transition:transform .55s cubic-bezier(.2,.8,.2,1)}
  .mpf-ly.on .w{color:transparent;-webkit-text-fill-color:transparent;background-image:linear-gradient(90deg,#fff calc(var(--p,0) * 115% - 15%),rgba(255,255,255,.4) calc(var(--p,0) * 115%));-webkit-background-clip:text;background-clip:text}
  .mpf-ly.on .w.sung{transform:translateY(-2px)}
  .mpf-sync{display:flex;align-items:center;gap:8px;font-size:11px;opacity:.75}.mpf-sync:empty{display:none}
  .mpf-sync span{flex:1;text-transform:uppercase;letter-spacing:.08em;font-weight:700}
  .mpf-sync b{min-width:52px;text-align:center;font-variant-numeric:tabular-nums;font-weight:700}
  .mpf-sb{width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,.14);color:#fff;font-size:16px;line-height:1;cursor:pointer;transition:background-color .15s,transform .2s}.mpf-sb:hover{background:rgba(255,255,255,.26)}.mpf-sb:active{transform:scale(.9)}
  .mpf-ly.gap{padding:18px 0}
  .mpf-dots{display:inline-flex;gap:7px}.mpf-dots i{width:9px;height:9px;border-radius:50%;background:currentColor;transition:transform .4s}
  .mpf-ly.gap.on{color:#fff}.mpf-ly.gap.on .mpf-dots i{animation:mpfDot 1.6s ease-in-out infinite}.mpf-ly.gap.on .mpf-dots i:nth-child(2){animation-delay:.2s}.mpf-ly.gap.on .mpf-dots i:nth-child(3){animation-delay:.4s}
  @keyframes mpfDot{0%,100%{transform:scale(.7);opacity:.5}50%{transform:scale(1.15);opacity:1}}
  .mpf-plain{white-space:pre-line;font-size:clamp(18px,1.9vw,24px);line-height:1.5;font-weight:800;letter-spacing:-.015em;color:rgba(255,255,255,.88)}
  .mpf-lyr.is-plain{padding:12vh 0 20vh}
  .mpf-msg{height:100%;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:6px;font-size:16px;color:rgba(255,255,255,.78)}
  .mpf-msg b{font-size:clamp(24px,2.6vw,34px);font-weight:800;color:#fff;letter-spacing:-.02em}
  .mpf-load{display:inline-flex;gap:9px}.mpf-load i{width:11px;height:11px;border-radius:50%;background:#fff;animation:mpfDot 1.1s ease-in-out infinite}.mpf-load i:nth-child(2){animation-delay:.15s}.mpf-load i:nth-child(3){animation-delay:.3s}
  @media (max-width:760px){
    .mpf-wrap{grid-template-columns:1fr;grid-template-rows:auto minmax(0,1fr) auto;gap:10px;padding:max(14px,env(safe-area-inset-top)) 20px max(16px,env(safe-area-inset-bottom));align-items:stretch}
    .mpf-side{display:contents}
    .mpf-head{grid-row:1;display:flex;align-items:center;gap:12px;padding-left:52px;min-height:44px}
    .mpf-cover{width:52px;flex:none;border-radius:8px;box-shadow:0 10px 24px -10px rgba(0,0,0,.6)}
    .mpf.paused .mpf-cover{transform:none}
    .mpf-meta{min-width:0}.mpf-meta b{font-size:15px}.mpf-meta small{font-size:13px}
    .mpf-lyr{grid-row:2;padding:18vh 0 36vh}
    .mpf-foot{grid-row:3;display:flex;flex-direction:column;gap:6px}
    .mpf-vol{display:none}
    .mpf-ly{font-size:22px;padding:7px 0}
    .mpf-x{top:max(16px,env(safe-area-inset-top))}
  }
  @media (min-width:761px){.mpf-head{display:contents}.mpf-foot{display:flex;flex-direction:column;gap:14px}}
  @media (prefers-reduced-motion:reduce){.mpf,.mpf *{animation:none!important;transition:none!important}}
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
  const lyr = { open: false, key: '', status: 'idle', lines: [], plain: '', active: -1, holdUntil: 0, delay: 0 };
  const lyrCache = new Map();
  const keyOf = (t) => (t ? t.driveId || t.title : '');
  const ts = (m, sec) => +m * 60 + parseFloat(String(sec).replace(':', '.'));
  function parseLrc(text) {
    const raw = String(text || '').split(/\r?\n/), out = [];
    let off = 0; raw.forEach((l) => { const m = /^\s*\[offset:\s*([+-]?\d+)\s*\]/i.exec(l); if (m) off = +m[1] / 1000; });
    raw.forEach((line) => {
      const tags = [...line.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
      if (!tags.length) return;
      const body = line.replace(/\[[^\]]*\]/g, '');
      // Enhanced LRC has a time before each word: <00:12.34> word
      const words = []; let wm; const wre = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>([^<]*)/g;
      while ((wm = wre.exec(body))) wm[3].trim().split(/\s+/).forEach((w, n) => words.push({ t: ts(wm[1], wm[2]) - off + n * 0.18, w }));
      const plain = body.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      tags.forEach((m) => out.push({ t: Math.max(0, ts(m[1], m[2]) - off), text: plain, words: words.length ? words.map((x) => ({ ...x })) : null }));
    });
    out.sort((a, b) => a.t - b.t);
    // Word pacing: without word times, spread the words over the part of the line that is sung
    // (about 75 ms per letter, never longer than the gap to the next line).
    out.forEach((l, i) => {
      if (!l.text) return;
      const next = i + 1 < out.length ? out[i + 1].t : l.t + 6, gap = Math.max(0.6, next - l.t);
      if (!l.words) {
        const ws = l.text.split(' '), chars = ws.reduce((n, w) => n + w.length + 1, 0);
        const sung = Math.min(gap * 0.92, Math.max(0.9, chars * 0.075));
        let acc = 0; l.words = ws.map((w) => { const t = l.t + (sung * acc) / chars; acc += w.length + 1; return { t, w }; });
        l.words.forEach((w, k) => (w.e = k + 1 < l.words.length ? l.words[k + 1].t : l.t + sung));
      } else {
        l.words.forEach((w, k) => (w.e = k + 1 < l.words.length ? l.words[k + 1].t : Math.min(next, w.t + 0.7)));
      }
    });
    return out;
  }
  // Per-song timing nudge (seconds), saved on this device.
  const delayKey = (k) => 'fiq_lyr_delay_' + k;
  const readDelay = (k) => { try { return +localStorage.getItem(delayKey(k)) || 0; } catch (e) { return 0; } };
  const saveDelay = (k, v) => { try { if (v) localStorage.setItem(delayKey(k), String(v)); else localStorage.removeItem(delayKey(k)); } catch (e) {} };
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
    lyr.key = k; lyr.delay = readDelay(k); paintSync();
    if (lyrCache.has(k)) { setLyrics(lyrCache.get(k)); paintLyrics(); return; }
    if (t.lyrics) { const d = parseLrc(t.lyrics).length ? { synced: t.lyrics } : { plain: t.lyrics }; lyrCache.set(k, d); setLyrics(d); paintLyrics(); return; }
    lyr.status = 'loading'; paintLyrics();
    const a = audio();
    // No song loaded yet: wait, and look the lyrics up when it starts (loadedmetadata calls us again).
    if (!a || !a.getAttribute('src')) { lyr.key = ''; return; }
    // The song length picks the right version of the lyrics, so wait for it if the song is still loading.
    if (a && a.getAttribute('src') && !(isFinite(a.duration) && a.duration > 0)) {
      await new Promise((r) => { const done = () => { a.removeEventListener('loadedmetadata', done); r(); }; a.addEventListener('loadedmetadata', done); setTimeout(done, 6000); });
      if (lyr.key !== k) return;
    }
    const dur = a && isFinite(a.duration) ? Math.round(a.duration) : 0;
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
  // ---------- Full-screen lyrics view ----------
  const X = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const NOTE = '<svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  let raf = 0, lastSeekPaint = 0;
  const full = () => document.getElementById('mpFull');
  function lyrBodyHtml() {
    if (lyr.status === 'loading' || lyr.status === 'idle') return `<div class="mpf-msg"><span class="mpf-load"><i></i><i></i><i></i></span></div>`;
    if (lyr.status === 'instrumental') return `<div class="mpf-msg"><b>Instrumental</b>This song has no words. Just enjoy it.</div>`;
    if (lyr.status === 'error') return `<div class="mpf-msg"><b>Lyrics could not load</b>Check your connection and try again.</div>`;
    if (lyr.status === 'none') { const t = queue()[cur()]; return `<div class="mpf-msg"><b>No lyrics found</b>${t && !t.artist ? 'This song has no artist name, so it is hard to find. ' : ''}You can also put lyrics inside the song file (LYRICS tag).</div>`; }
    if (lyr.plain) return `<div class="mpf-plain">${esc(lyr.plain)}</div>`;
    return lyr.lines.map((l, i) => `<button class="mpf-ly ${l.text ? '' : 'gap'}" data-mp-ly="${i}">${l.text ? l.words.map((w) => `<span class="w">${esc(w.w)}</span>`).join(' ') : '<span class="mpf-dots" aria-label="Music break"><i></i><i></i><i></i></span>'}</button>`).join('');
  }
  function syncHtml() {
    if (!lyr.lines.length) return '';
    const d = lyr.delay, label = d === 0 ? 'On time' : (d > 0 ? '+' : '') + d.toFixed(1) + 's';
    return `<span>Lyrics timing</span><button class="mpf-sb" data-mpf="earlier" aria-label="Show lyrics earlier">−</button><b aria-live="polite">${label}</b><button class="mpf-sb" data-mpf="later" aria-label="Show lyrics later">+</button>`;
  }
  function paintSync() { const el = document.getElementById('mpfSync'); if (el) el.innerHTML = syncHtml(); }
  function sideHtml() {
    const t = queue()[cur()] || {}, a = audio(), u = coverOf(t), on = playing();
    const dur = a && isFinite(a.duration) ? a.duration : 0;
    return `<div class="mpf-head"><span class="mpf-cover" style="${u ? `background-image:url('${esc(u)}')` : `background:${grad(t)}`}">${u ? '' : NOTE}</span>
        <div class="mpf-meta"><b>${esc(t.title || 'No song')}</b><small>${esc(t.artist || 'Unknown artist')}${t.album ? ' — ' + esc(t.album) : ''}</small></div></div>
      <div class="mpf-foot"><div class="mpf-seek"><input type="range" id="mpfSeek" min="0" max="${Math.max(1, Math.floor(dur))}" value="${Math.floor(a ? a.currentTime : 0)}" aria-label="Seek"><div class="mpf-time"><span id="mpfCur">${fmt(a ? a.currentTime : 0)}</span><span id="mpfLeft">-${fmt(Math.max(0, dur - (a ? a.currentTime : 0)))}</span></div></div>
        <div class="mpf-ctrls"><button class="mpf-b small ${typeof flacShuffle !== 'undefined' && flacShuffle ? 'on' : ''}" data-mpf="shuffle" aria-label="Shuffle">${I.shuf}</button><button class="mpf-b" data-mpf="prev" aria-label="Previous">${I.prev}</button><button class="mpf-b big" data-mpf="toggle" aria-label="${on ? 'Pause' : 'Play'}">${on ? I.pause : I.play}</button><button class="mpf-b" data-mpf="next" aria-label="Next">${I.next}</button><button class="mpf-b small ${typeof flacRepeat !== 'undefined' && flacRepeat ? 'on' : ''}" data-mpf="repeat" aria-label="Repeat">${I.rep}</button></div>
        <div class="mpf-sync" id="mpfSync">${syncHtml()}</div>
        <div class="mpf-vol">${I.vol}<input type="range" id="mpfVol" min="0" max="100" value="${Math.round((a ? a.volume : 1) * 100)}" aria-label="Volume"></div></div>`;
  }
  // Background colours come from the cover: four soft blobs that drift slowly.
  function palette(src, t) {
    const h = hue((t && (t.album || t.title)) || 'x');
    const fallback = [`hsl(${h} 65% 42%)`, `hsl(${(h + 35) % 360} 60% 30%)`, `hsl(${(h + 320) % 360} 55% 36%)`, `hsl(${(h + 70) % 360} 50% 24%)`];
    if (!src) return Promise.resolve(fallback);
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 2; const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(img, 0, 0, 2, 2); const d = g.getImageData(0, 0, 2, 2).data, out = [];
          for (let k = 0; k < 4; k++) { const r = d[k * 4], gg = d[k * 4 + 1], b = d[k * 4 + 2]; const m = Math.max(r, gg, b) || 1, f = Math.min(1, 200 / m) * .85; out.push(`rgb(${Math.round(r * f)},${Math.round(gg * f)},${Math.round(b * f)})`); }
          res(out);
        } catch (e) { res(fallback); }
      };
      img.onerror = () => res(fallback); img.src = src;
    });
  }
  let palKey = '';
  function paintBg() {
    const f = full(); if (!f) return; const t = queue()[cur()], u = coverOf(t || {}), k = u || keyOf(t);
    if (k === palKey) return; palKey = k;
    palette(u, t).then((cols) => { if (palKey !== k) return; f.querySelectorAll('.mpf-bg i').forEach((b, n) => (b.style.backgroundColor = cols[n % cols.length])); f.style.backgroundColor = cols[3]; });
  }
  function paintSide() { const f = full(); if (!f) return; const s = f.querySelector('.mpf-side'); if (s) s.innerHTML = sideHtml(); f.classList.toggle('paused', !playing()); paintBg(); }
  function paintLyrics() {
    const f = full(); if (!f) return;
    const box = f.querySelector('.mpf-lyr');
    box.className = 'mpf-lyr' + (lyr.plain ? ' is-plain' : ''); box.innerHTML = lyrBodyHtml(); box.scrollTop = 0; paintSync();
    lyr.active = -2; syncLyrics(true);
  }
  function openFull() {
    if (full()) return;
    const f = document.createElement('div'); f.id = 'mpFull'; f.className = 'mpf'; f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'true'); f.setAttribute('aria-label', 'Lyrics');
    f.innerHTML = `<div class="mpf-bg" aria-hidden="true"><i class="b1"></i><i class="b2"></i><i class="b3"></i><i class="b4"></i></div><span class="mpf-shade" aria-hidden="true"></span>
      <button class="mpf-x" data-mpf="close" aria-label="Close lyrics">${X}</button><div class="mpf-wrap"><aside class="mpf-side"></aside><div class="mpf-lyr" id="mpfLyr"></div></div>`;
    document.body.appendChild(f); document.documentElement.style.overflow = 'hidden';
    lyr.open = true; palKey = ''; paintSide(); lyr.key = ''; paintLyrics(); loadLyrics();
    requestAnimationFrame(() => f.classList.add('show'));
    f.querySelector('.mpf-x').focus({ preventScroll: true });
    cancelAnimationFrame(raf); const loop = () => { if (!full()) return; tick(); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop);
  }
  function closeFull() {
    const f = full(); if (!f) return; lyr.open = false; cancelAnimationFrame(raf);
    f.classList.remove('show'); f.id = ''; document.documentElement.style.overflow = '';
    setTimeout(() => f.remove(), reduced() ? 0 : 380);
    const b = document.querySelector('#musicPage [data-mp="lyrics"]'); if (b) b.focus({ preventScroll: true });
  }
  // Every frame while open: fill the current line word by word and keep the seek bar moving.
  function tick() {
    const a = audio(); if (!a) return;
    syncLyrics(false);
    const now = performance.now(); if (now - lastSeekPaint < 250) return; lastSeekPaint = now;
    const s = document.getElementById('mpfSeek'), c = document.getElementById('mpfCur'), l = document.getElementById('mpfLeft'), dur = isFinite(a.duration) ? a.duration : 0;
    if (s && document.activeElement !== s) { s.max = Math.max(1, Math.floor(dur)); s.value = Math.floor(a.currentTime); }
    if (c) c.textContent = fmt(a.currentTime); if (l) l.textContent = '-' + fmt(Math.max(0, dur - a.currentTime));
  }
  function syncLyrics(jump) {
    if (!lyr.open || !lyr.lines.length) return;
    const a = audio(), sc = document.getElementById('mpfLyr'); if (!a || !sc) return;
    const now = a.currentTime + 0.08 - lyr.delay, L = lyr.lines;
    let i = -1; for (let k = 0; k < L.length && L[k].t <= now; k++) i = k;
    if (i >= 0 && L[i].words && sc.children[i]) {
      const ws = sc.children[i].querySelectorAll('.w');
      L[i].words.forEach((w, k) => { const el = ws[k]; if (!el) return; const p = Math.min(1, Math.max(0, (now - w.t) / Math.max(0.12, w.e - w.t))); const r = Math.round(p * 100) / 100; if (el._p !== r) { el._p = r; el.style.setProperty('--p', r); el.classList.toggle('sung', r > 0); } });
    }
    if (i === lyr.active && !jump) return;
    lyr.active = i;
    [...sc.children].forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('past', k < i); const d = Math.abs(k - Math.max(i, 0)); el.style.setProperty('--bl', k === i ? '0px' : Math.min(d, 4) * 0.55 + 'px'); });
    if (Date.now() < lyr.holdUntil) return; // the user is scrolling by hand
    const el = sc.children[Math.max(0, i)];
    if (el) sc.scrollTo({ top: el.offsetTop - sc.clientHeight * (innerWidth <= 760 ? 0.22 : 0.3), behavior: jump || reduced() ? 'auto' : 'smooth' });
  }
  ['wheel', 'touchmove'].forEach((ev) => document.addEventListener(ev, (e) => { if (e.target.closest && e.target.closest('#mpfLyr')) { lyr.holdUntil = Date.now() + 3500; document.querySelectorAll('#mpfLyr .mpf-ly').forEach((el) => el.style.setProperty('--bl', '0px')); } }, { passive: true }));
  document.addEventListener('click', (e) => {
    const f = e.target.closest('#mpFull'); if (!f) return;
    const ly = e.target.closest('[data-mp-ly]');
    if (ly) { const l = lyr.lines[+ly.dataset.mpLy], a = audio(); if (l && a) { a.currentTime = l.t; lyr.holdUntil = 0; if (a.paused) toggleFlacPlay(); syncLyrics(true); } return; }
    const b = e.target.closest('[data-mpf]'); if (!b) return;
    const k = b.dataset.mpf;
    if (k === 'close') return closeFull();
    if (k === 'earlier' || k === 'later') { lyr.delay = Math.round((lyr.delay + (k === 'later' ? 0.5 : -0.5)) * 10) / 10; lyr.delay = Math.max(-10, Math.min(10, lyr.delay)); saveDelay(lyr.key, lyr.delay); paintSync(); lyr.holdUntil = 0; syncLyrics(true); return; }
    if (k === 'toggle') toggleFlacPlay();
    else if (k === 'next') nextFlacTrack();
    else if (k === 'prev') prevFlacTrack();
    else if (k === 'shuffle') { flacShuffle = !flacShuffle; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    else if (k === 'repeat') { flacRepeat = !flacRepeat; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    setTimeout(paintSide, 60);
  });
  document.addEventListener('input', (e) => {
    const a = audio(); if (!a) return;
    if (e.target.id === 'mpfSeek') { a.currentTime = +e.target.value || 0; lyr.holdUntil = 0; }
    if (e.target.id === 'mpfVol') a.volume = Math.min(1, Math.max(0, (+e.target.value || 0) / 100));
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && full()) closeFull(); });

  function heroHtml() {
    const q = queue(), t = q[cur()];
    if (!t) return `<section class="mp-hero" style="--i:0;background:linear-gradient(135deg,#5b2a17,#1c1411)"><span class="mp-cover mp-noart" style="background:linear-gradient(135deg,#B8431B,#3a1c10)">${I.play.replace('<svg', '<svg style="fill:#fff;stroke:none"')}</span><div class="mp-meta"><p class="mp-eyebrow">Music</p><h2 class="mp-title">No songs yet</h2><p class="mp-sub">Sync your Google Drive folder in Settings → Music.</p></div></section>`;
    const a = audio(), u = coverOf(t);
    return `<section class="mp-hero ${playing() ? 'playing' : ''}" style="--i:0"><span class="mp-hero-bg" style="${u ? `background-image:url('${esc(u)}')` : `background:${grad(t)}`}"></span>
      ${art(t, 'mp-cover')}
      <div class="mp-meta"><p class="mp-eyebrow">${playing() ? 'Now playing' : 'Paused'} · ${cur() + 1} of ${q.length}</p><h2 class="mp-title">${esc(t.title)}</h2><p class="mp-sub">${esc(t.artist || 'Unknown artist')}${t.album ? ' · ' + esc(t.album) : ''}</p>
        <div class="mp-ctrls"><button class="mp-btn ${typeof flacShuffle !== 'undefined' && flacShuffle ? 'on' : ''}" data-mp="shuffle" aria-label="Shuffle">${I.shuf}</button><button class="mp-btn" data-mp="prev" aria-label="Previous">${I.prev}</button><button class="mp-btn big" data-mp="toggle" aria-label="${playing() ? 'Pause' : 'Play'}">${playing() ? I.pause : I.play}</button><button class="mp-btn" data-mp="next" aria-label="Next">${I.next}</button><button class="mp-btn ${typeof flacRepeat !== 'undefined' && flacRepeat ? 'on' : ''}" data-mp="repeat" aria-label="Repeat">${I.rep}</button><button class="mp-btn" data-mp="lyrics" aria-label="Lyrics">${I.lyr}</button>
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
    el.innerHTML = heroHtml() +
      `<div class="mp-bar" style="--i:1"><label class="mp-search">${I.search}<input id="mpSearch" type="search" placeholder="Search songs, artists, albums" value="${esc(filter.q)}" autocomplete="off"></label>
        <button class="mp-chip ${!filter.fav && !filter.album ? 'on' : ''}" data-mp="all">All ${queue().length}</button><button class="mp-chip ${filter.fav ? 'on' : ''}" data-mp="fav"><span class="mp-heart" aria-hidden="true">${I.heart}</span>Favourites ${favN}</button><button class="mp-chip" data-mp="sync">Sync</button></div>` +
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
    const al = e.target.closest('[data-mp-album]');
    if (al) { filter.album = filter.album === al.dataset.mpAlbum ? '' : al.dataset.mpAlbum; filter.fav = false; render(false); return; }
    const b = e.target.closest('[data-mp]'); if (!b) return;
    const k = b.dataset.mp;
    if (k === 'toggle') { if (!queue().length) return; toggleFlacPlay(); }
    else if (k === 'next') { nextFlacTrack(); setTimeout(() => refresh(true), 60); return; }
    else if (k === 'prev') { prevFlacTrack(); setTimeout(() => refresh(true), 60); return; }
    else if (k === 'shuffle') { flacShuffle = !flacShuffle; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    else if (k === 'repeat') { flacRepeat = !flacRepeat; if (typeof renderMusicPlayer === 'function') renderMusicPlayer(); }
    else if (k === 'lyrics') { openFull(); return; }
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
    a.addEventListener('loadedmetadata', () => { const s = a.getAttribute('src'); refresh(s !== lastSrc); lastSrc = s; if (full()) { paintSide(); loadLyrics(); } });
    a.addEventListener('seeked', () => syncLyrics(true));
    ['play', 'pause'].forEach((ev) => a.addEventListener(ev, () => { if (full()) paintSide(); }));
    a.addEventListener('timeupdate', () => { const s = $('#mpSeek'), c = $('#mpCur'), d = $('#mpDur'); if (!s) return; if (document.activeElement !== s) { s.max = Math.max(1, Math.floor(isFinite(a.duration) ? a.duration : 0)); s.value = Math.floor(a.currentTime); } if (c) c.textContent = fmt(a.currentTime); if (d) d.textContent = fmt(isFinite(a.duration) ? a.duration : 0); });
  }
  document.addEventListener('click', (e) => { if (e.target.closest('[data-view="music"]')) setTimeout(() => { wireAudio(); render(true); }, 30); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireAudio); else wireAudio();
  window.FiqMusicPage = { render, refresh };
})();
