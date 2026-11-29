/* Hub "SPM 2026" widget: the papers still to sit, countdown to the next one (Malaysia time).
   Dates from the LP timetable "Jadual Waktu Peperiksaan SPM 2026" (LP/SPM/2026, 18 Ogos 2026). */
(function () {
  'use strict';
  const PAPERS = [
    { subject: 'Sejarah', code: '1249/1', paper: 'Kertas 1 (Objektif)', start: '2026-11-30T08:15', end: '2026-11-30T09:15' },
    { subject: 'Sejarah', code: '1249/2', paper: 'Kertas 2', start: '2026-11-30T10:30', end: '2026-11-30T13:00' },
    { subject: 'Fizik', code: '4531/1', paper: 'Kertas 1 (Objektif)', start: '2026-12-03T08:15', end: '2026-12-03T09:30' },
    { subject: 'Fizik', code: '4531/2', paper: 'Kertas 2', start: '2026-12-03T10:30', end: '2026-12-03T13:00' },
    { subject: 'Sains Komputer', code: '3770/1', paper: 'Kertas 1', start: '2026-12-10T14:30', end: '2026-12-10T17:00' },
    { subject: 'Kimia', code: '4541/1', paper: 'Kertas 1 (Objektif)', start: '2026-12-15T08:15', end: '2026-12-15T09:30' },
    { subject: 'Kimia', code: '4541/2', paper: 'Kertas 2', start: '2026-12-15T10:45', end: '2026-12-15T13:15' },
    { subject: 'Matematik Tambahan', code: '3472/1', paper: 'Kertas 1', start: '2026-12-17T08:15', end: '2026-12-17T10:15' },
    { subject: 'Matematik Tambahan', code: '3472/2', paper: 'Kertas 2', start: '2026-12-17T14:30', end: '2026-12-17T17:00' }
  ].map((p) => ({ ...p, s: Date.parse(p.start + ':00+08:00'), e: Date.parse(p.end + ':00+08:00') }));
  // Form 4 and Form 5 topics from KSSM (checked Nov 2026, not made up):
  //   Sejarah, Fizik, Matematik Tambahan, Sains Komputer: DSKP KSSM Tingkatan 4 dan 5 (Bahagian Pembangunan Kurikulum, KPM)
  //   Sejarah T5 bab: perincian DSKP vs buku teks (ipim.jmm.gov.my); Kimia: buku teks KSSM T4 dan T5 bab 1-8 / 1-5
  const TOPICS = {
    'Sejarah': {
      f4: ['Warisan Negara Bangsa', 'Nasionalisme', 'Konflik Dunia & Pendudukan Jepun', 'Era Peralihan Kuasa British', 'Persekutuan Tanah Melayu 1948', 'Ancaman Komunis & Darurat 1948', 'Usaha ke arah Kemerdekaan', 'Pilihan Raya', 'Perlembagaan PTM 1957', 'Pemasyhuran Kemerdekaan'],
      f5: ['Kedaulatan Negara', 'Perlembagaan Persekutuan', 'Raja Berperlembagaan & Demokrasi Berparlimen', 'Sistem Persekutuan', 'Pembentukan Malaysia', 'Cabaran Selepas Pembentukan Malaysia', 'Membina Kesejahteraan Negara', 'Membina Kemakmuran Negara', 'Dasar Luar Malaysia', 'Kecemerlangan Malaysia di Persada Dunia']
    },
    'Fizik': {
      f4: ['Asas Fizik', 'Mekanik Newton', 'Haba', 'Gelombang, Cahaya & Optik'],
      f5: ['Mekanik Newton', 'Elektrik & Keelektromagnetan', 'Fizik Gunaan', 'Fizik Moden']
    },
    'Sains Komputer': {
      f4: ['Pengaturcaraan', 'Pangkalan Data', 'Interaksi Manusia & Komputer'],
      f5: ['Pengkomputeran', 'Pangkalan Data Lanjutan', 'Pengaturcaraan Berasaskan Web']
    },
    'Kimia': {
      f4: ['Pengenalan kepada Kimia', 'Jirim & Struktur Atom', 'Konsep Mol, Formula & Persamaan Kimia', 'Jadual Berkala Unsur', 'Ikatan Kimia', 'Asid, Bes & Garam', 'Kadar Tindak Balas', 'Bahan Buatan dalam Industri'],
      f5: ['Keseimbangan Redoks', 'Sebatian Karbon', 'Termokimia', 'Polimer', 'Kimia Konsumer & Industri']
    },
    'Matematik Tambahan': {
      f4: ['Fungsi', 'Fungsi Kuadratik', 'Sistem Persamaan', 'Indeks, Surd & Logaritma', 'Janjang', 'Hukum Linear', 'Geometri Koordinat', 'Vektor', 'Penyelesaian Segi Tiga', 'Nombor Indeks'],
      f5: ['Sukatan Membulat', 'Pembezaan', 'Pengamiran', 'Pilih Atur & Gabungan', 'Taburan Kebarangkalian', 'Fungsi Trigonometri', 'Pengaturcaraan Linear', 'Kinematik Gerakan Linear']
    }
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = (ms) => new Date(ms).toLocaleDateString('ms-MY', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' });
  const time = (ms) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' });
  const klDate = (ms) => new Date(ms + 8 * 36e5).toISOString().slice(0, 10);
  const daysTo = (ms) => Math.round((Date.parse(klDate(ms) + 'T00:00:00+08:00') - Date.parse(klDate(Date.now()) + 'T00:00:00+08:00')) / 864e5);

  const css = document.createElement('style');
  css.textContent = `
    .spm-subj{display:flex;align-items:center;gap:10px;padding:8px 10px}
    .spm-days{flex:none;width:46px;text-align:center;border-radius:10px;padding:4px 0;background:rgba(184,67,27,.12);color:#9A3412}
    .dark .spm-days{background:rgba(253,186,116,.12);color:#FDBA74}
    .spm-days b{display:block;font-size:17px;line-height:1.1;font-variant-numeric:tabular-nums}
    .spm-days small{font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
    .spm-subj.is-next .spm-days{background:#B8431B;color:#fff}
    .spm-subj.is-done{opacity:.45}
    .spm-subj.is-done .spm-name{text-decoration:line-through}
    .spm-name{font-size:13px;font-weight:700;color:#1C1917}
    .dark .spm-name{color:#F5EFE6}
    .spm-when{font-size:11px;color:#57534E}
    .dark .spm-when{color:#C7B8AC}
    .spm-tp{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px;list-style:none;padding:0}
    .spm-tp li{font-size:10px;line-height:1.3;padding:2px 7px;border-radius:99px;background:rgba(28,25,23,.06);color:#44403C}
    .dark .spm-tp li{background:rgba(245,239,230,.08);color:#D6C9BE}
    .spm-subj{align-items:flex-start}
    .spm-more summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:4px;margin-top:4px;font-size:10.5px;font-weight:700;color:#B8431B}
    .dark .spm-more summary{color:#FDBA74}
    .spm-more summary::-webkit-details-marker{display:none}
    .spm-more summary::after{content:'▾';transition:transform .2s}
    .spm-more[open] summary::after{transform:rotate(180deg)}
    .spm-tp li.spm-tf{background:#B8431B;color:#fff;font-weight:700}
  `;
  document.head.appendChild(css);

  // Topics are folded away so the tile stays short; remember which ones are open between repaints.
  const OPEN = new Set();
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d && d.classList && d.classList.contains('spm-more')) { if (d.open) OPEN.add(d.dataset.subj); else OPEN.delete(d.dataset.subj); }
  }, true);

  function subjects() {
    const map = new Map();
    PAPERS.forEach((p) => { if (!map.has(p.subject)) map.set(p.subject, []); map.get(p.subject).push(p); });
    return [...map.entries()].map(([name, ps]) => ({ name, papers: ps, s: ps[0].s, e: ps[ps.length - 1].e }));
  }

  function paint() {
    let el = document.getElementById('hubSpm');
    if (!el) {
      if (!window.FiqBento) return;
      el = document.createElement('section');
      el.id = 'hubSpm';
      el.className = 'px-4 py-3.5 flex flex-col gap-3';
      el.setAttribute('aria-labelledby', 'hubSpmTitle');
      el.innerHTML = `<div class="bento-head"><div class="bento-head-main"><span class="bento-icon" aria-hidden="true"><svg fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M4 19.5V5a2 2 0 012-2h13v15H6.5A2.5 2.5 0 004 20.5 2.5 2.5 0 006.5 23H19M8 7h7M8 11h5"/></svg></span>
        <div class="min-w-0"><h2 id="hubSpmTitle" class="bento-title">SPM 2026</h2><p id="hubSpmSub" class="bento-sub"></p></div></div></div>
        <div id="hubSpmNext"></div><div id="hubSpmList" class="flex flex-col gap-1.5"></div>
        <p class="text-[10px] text-[#57534E] dark:text-[#A8A29E]">Sumber: Jadual SPM 2026 (LP) · DSKP KSSM. Semak dengan sekolah.</p>`;
      window.FiqBento.add(el, { size: 'md', order: 25 });
    }
    const now = Date.now(), subs = subjects();
    const left = subs.filter((x) => x.e > now);
    document.getElementById('hubSpmSub').textContent = left.length ? `Tinggal ${left.length} subjek · ${PAPERS.filter((p) => p.e > now).length} kertas` : 'SPM 2026 dah habis. Tahniah!';
    const next = PAPERS.find((p) => p.e > now);
    const nextEl = document.getElementById('hubSpmNext');
    if (next) {
      const running = now >= next.s;
      const ms = next.s - now, d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), m = Math.floor(ms % 36e5 / 6e4);
      nextEl.innerHTML = `<div class="flex items-baseline justify-between gap-2 px-1"><span class="text-xs text-[#57534E] dark:text-[#C7B8AC]">${running ? 'Sedang berlangsung' : 'Seterusnya'}: <b class="text-[#1C1917] dark:text-[#F5EFE6]">${esc(next.subject)} ${esc(next.paper)}</b> · ${esc(time(next.s))}</span><span class="font-display text-lg font-bold tabular-nums text-[#B8431B] dark:text-[#FDBA74]">${running ? 'Sekarang' : d ? `${d}h ${h}j` : `${h}j ${String(m).padStart(2, '0')}m`}</span></div>`;
    } else nextEl.innerHTML = '';
    document.getElementById('hubSpmList').innerHTML = subs.map((x) => {
      const done = x.e <= now, isNext = next && next.subject === x.name, dd = daysTo(x.s);
      const papers = x.papers.map((p) => `${esc(p.paper.replace(' (Objektif)', ''))} ${esc(time(p.s))}–${esc(time(p.e))}`).join(' · ');
      return `<div class="spm-subj bento-stat ${done ? 'is-done' : ''} ${isNext ? 'is-next' : ''}">
        <div class="spm-days">${done ? '<b>✓</b><small>siap</small>' : `<b>${dd <= 0 ? 'Hari' : dd}</b><small>${dd <= 0 ? 'ini' : 'hari'}</small>`}</div>
        <div class="min-w-0"><p class="spm-name">${esc(x.name)}</p><p class="spm-when">${esc(day(x.s))} · ${isNext || done ? papers : x.papers.length + ' kertas'}</p>${!done && TOPICS[x.name] ? `<details class="spm-more" data-subj="${esc(x.name)}" ${OPEN.has(x.name) ? 'open' : ''}><summary>Topik T4 &amp; T5</summary>${['f4', 'f5'].map((f) => `<ul class="spm-tp" aria-label="Topik ${f === 'f4' ? 'Tingkatan 4' : 'Tingkatan 5'} ${esc(x.name)}"><li class="spm-tf">${f === 'f4' ? 'T4' : 'T5'}</li>${TOPICS[x.name][f].map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`).join('')}</details>` : ''}</div></div>`;
    }).join('');
  }

  function start() {
    paint();
    setInterval(() => { if (!document.hidden) paint(); }, 30000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
