/* Lock screen / Control Centre "Now Playing" for the Hub player (Media Session API).
   Shows the song's cover, title, artist and album instead of the page name, and makes the
   lock screen buttons skip songs (previous / next) instead of jumping 10 seconds. */
(function () {
  'use strict';
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const audio = () => document.getElementById('flacAudioEl');
  const track = () => (typeof flacQueue !== 'undefined' ? flacQueue[flacIndex] : null);
  const coverOf = (t) => (t && (t.coverUrl || (t.folderCoverId && typeof gdriveCoverCache !== 'undefined' && gdriveCoverCache[t.folderCoverId]))) || '';
  const FALLBACK = [{ src: new URL('apple-touch-icon.png?v=3', location.href).href, sizes: '180x180', type: 'image/png' }];

  // Lock screens cannot always read blob: URLs, so draw the cover into a 512px PNG data URL once.
  const art = new Map();
  function artwork(src) {
    if (!src) return Promise.resolve(FALLBACK);
    if (art.has(src)) return art.get(src);
    const p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 512;
          const g = c.getContext('2d'), s = Math.min(img.naturalWidth, img.naturalHeight) || 1;
          g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 512, 512);
          resolve([{ src: c.toDataURL('image/png'), sizes: '512x512', type: 'image/png' }]);
        } catch (e) { resolve(/^https?:/.test(src) ? [{ src, sizes: '512x512' }] : FALLBACK); }
      };
      img.onerror = () => resolve(FALLBACK);
      img.src = src;
    });
    art.set(src, p);
    return p;
  }

  let sig = '';
  async function update(force) {
    const t = track(), a = audio();
    if (!t || !a || !a.getAttribute('src')) return;
    const cover = coverOf(t);
    const s = [t.title, t.artist, t.album, cover].join('|');
    if (s !== sig || force) {
      sig = s;
      const artworkList = await artwork(cover);
      if (sig !== s) return; // a newer song arrived while the cover was drawing
      try { ms.metadata = new MediaMetadata({ title: t.title || 'Unknown song', artist: t.artist || 'Unknown artist', album: t.album || 'FiqStudio Music', artwork: artworkList }); } catch (e) {}
    }
    ms.playbackState = a.paused ? 'paused' : 'playing';
    position();
  }
  function position() {
    const a = audio();
    if (!a || !ms.setPositionState || !isFinite(a.duration) || a.duration <= 0) return;
    try { ms.setPositionState({ duration: a.duration, playbackRate: a.playbackRate || 1, position: Math.min(a.currentTime, a.duration) }); } catch (e) {}
  }

  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) {} };
  set('play', () => { const a = audio(); if (a && a.getAttribute('src')) a.play(); else if (typeof toggleFlacPlay === 'function') toggleFlacPlay(); });
  set('pause', () => { const a = audio(); if (a) a.pause(); });
  set('previoustrack', () => { if (typeof prevFlacTrack === 'function') prevFlacTrack(); });
  set('nexttrack', () => { if (typeof nextFlacTrack === 'function') nextFlacTrack(); });
  set('seekto', (d) => { const a = audio(); if (a && d && isFinite(d.seekTime)) { a.currentTime = d.seekTime; position(); } });
  // Without these, iOS shows song skip buttons instead of +/- 10 seconds.
  set('seekbackward', null);
  set('seekforward', null);

  function wire() {
    const a = audio(); if (!a || a.dataset.npWired) return; a.dataset.npWired = '1';
    ['play', 'playing', 'pause', 'loadedmetadata', 'durationchange'].forEach((ev) => a.addEventListener(ev, () => update(false)));
    a.addEventListener('seeked', position);
    // Covers and tags arrive a moment after a song starts, so check again while it plays.
    setInterval(() => { if (!a.paused) update(false); }, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  window.FiqNowPlaying = { update };
})();
