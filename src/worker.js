/**
 * FIQSTUDIO API Worker (DEV)
 * Bindings (set in wrangler.jsonc):
 *   env.DB    -> D1 database fiqstudio-pm-db
 *   env.FILES -> R2 bucket fiqstudio-files
 *   env.ASSETS -> static dashboard files in /public
 * Daikin proxy (Cloudflare dashboard, kept on every deploy):
 *   DAIKIN_WORKER_URL  -> Variable: https://godaikin-hub.<your-account>.workers.dev
 *   DAIKIN_API_SECRET  -> Secret: the godaikin-hub API secret
 * Fiq AI proxy (Cloudflare dashboard, kept on every deploy):
 *   FIQ_AI_URL         -> Variable: https://fiq-ai.<your-account>.workers.dev
 *   FIQ_AI_SECRET      -> Secret: the fiq-ai API_SECRET PIN
 * Token Monitor proxy (Cloudflare dashboard, kept on every deploy):
 *   TOKEN_MONITOR_URL    -> Variable: https://token-monitor-hub.<your-account>.workers.dev
 *   TOKEN_MONITOR_SECRET -> Secret: the token-monitor-hub stats secret
 * Variables to set in the Cloudflare dashboard (they are kept on every deploy):
 *   ACCESS_TEAM_DOMAIN -> your-team.cloudflareaccess.com (no https://)
 *   ACCESS_AUD         -> Cloudflare Access application AUD tag of THIS Worker
 *   APP_ORIGIN         -> the exact URL of this Worker, e.g. https://fiqstudio-dev.xxx.workers.dev
 *
 * Music (optional secret): GDRIVE_API_KEY -> Google API key for Drive. Without it,
 *   songs stream from a Drive folder shared as "Anyone with the link".
 *
 * Only /api/* runs this code first. Everything else is served from /public.
 * This Worker validates the Access JWT signature and audience.
 */

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "application/pdf",
  "text/plain", "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
]);

let jwksCache = { expires: 0, keys: null };

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const allowed = env.APP_ORIGIN;
  if (!origin || !allowed || origin !== allowed) return {};
  return {
    "access-control-allow-origin": allowed,
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "Content-Type, CF-Access-Jwt-Assertion",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}

function withCors(response, request, env) {
  const h = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders(request, env))) h.set(k, v);
  return new Response(response.body, { status: response.status, headers: h });
}

function b64urlToBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const raw = atob(padded);
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function getJwks(teamDomain) {
  const now = Date.now();
  if (jwksCache.keys && jwksCache.expires > now) return jwksCache.keys;
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  const response = await fetch(url, { cf: { cacheTtl: 300, cacheEverything: true } });
  if (!response.ok) throw new Error("Unable to retrieve Cloudflare Access signing keys");
  const data = await response.json();
  jwksCache = { keys: data.keys || [], expires: now + 5 * 60 * 1000 };
  return jwksCache.keys;
}

async function verifyAccess(request, env) {
  const team = (env.ACCESS_TEAM_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const audExpected = env.ACCESS_AUD;
  const token = request.headers.get("CF-Access-Jwt-Assertion");
  if (!team || !audExpected || !token) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
    if (header.alg !== "RS256" || !header.kid) return null;

    const issuer = `https://${team}`;
    const now = Math.floor(Date.now() / 1000);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (claims.iss !== issuer || !aud.includes(audExpected) ||
        typeof claims.exp !== "number" || claims.exp <= now ||
        (claims.nbf && claims.nbf > now)) return null;

    const keys = await getJwks(team);
    const jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
    );
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signature = b64urlToBytes(parts[2]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed);
    if (!valid) return null;
    return { email: claims.email || "", subject: claims.sub || "" };
  } catch {
    return null;
  }
}

function newId() {
  return crypto.randomUUID();
}

function cleanString(value, max = 5000) {
  if (value == null) return null;
  return String(value).trim().slice(0, max) || null;
}

function safeFilename(name) {
  return String(name || "file").replace(/[^\w.\-() ]/g, "_").slice(0, 140);
}

async function bodyJson(request) {
  try { return await request.json(); } catch { return null; }
}

// Server-side proxy to the GO DAIKIN hub. The hub's secret lives only in this Worker
// (env.DAIKIN_API_SECRET), so the browser never sees it. Fixed allow-list of two calls.
async function daikinProxy(request, env, path, method) {
  const base = String(env.DAIKIN_WORKER_URL || "").trim().replace(/\/+$/, "");
  if (!base || !env.DAIKIN_API_SECRET) {
    return json({ ok: false, error: "Daikin proxy is not configured" }, 503);
  }
  const headers = new Headers({ "X-API-Secret": env.DAIKIN_API_SECRET, "Accept": "application/json" });
  let target;
  let init;

  if (path === "/api/daikin/devices" && method === "GET") {
    target = `${base}/api/devices?t=${Date.now()}`;
    init = { method: "GET", headers };
  } else if (path === "/api/daikin/control" && method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.APP_ORIGIN) return json({ ok: false, error: "Origin not allowed" }, 403);
    const text = await request.text();
    if (text.length > 4000) return json({ ok: false, error: "Payload too large" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ ok: false, error: "Invalid JSON" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "Invalid body" }, 400);
    headers.set("Content-Type", "application/json");
    target = `${base}/api/control`;
    init = { method: "POST", headers, body: JSON.stringify(body) };
  } else {
    return null;
  }

  try {
    const res = await fetch(target, init);
    const out = await res.text();
    return new Response(out, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") || "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  } catch {
    return json({ ok: false, error: "Daikin hub is unreachable" }, 502);
  }
}

// Server-side proxy to the fiq-ai Worker. Its PIN lives only here (env.FIQ_AI_SECRET).
// Fixed allow-list: POST /api/ai/chat -> /api/chat, POST /api/ai/tts -> /api/tts.
async function fiqAiProxy(request, env, path, method) {
  const routes = { "/api/ai/chat": "/api/chat", "/api/ai/tts": "/api/tts" };
  const upstreamPath = routes[path];
  if (!upstreamPath || method !== "POST") return null;

  const base = String(env.FIQ_AI_URL || "").trim().replace(/\/+$/, "");
  if (!base || !env.FIQ_AI_SECRET) {
    return json({ ok: false, error: "Fiq AI proxy is not configured" }, 503);
  }
  const origin = request.headers.get("Origin");
  if (origin && origin !== env.APP_ORIGIN) return json({ ok: false, error: "Origin not allowed" }, 403);

  const text = await request.text();
  if (text.length > 64000) return json({ ok: false, error: "Payload too large" }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ ok: false, error: "Invalid JSON" }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, error: "Invalid body" }, 400);

  try {
    const res = await fetch(base + upstreamPath, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Secret": env.FIQ_AI_SECRET },
      body: JSON.stringify(body)
    });
    return new Response(res.body, {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") || "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  } catch {
    return json({ ok: false, error: "Fiq AI is unreachable" }, 502);
  }
}

// Server-side proxy to token-monitor-hub (replaces token_proxy.php). Its secret lives only
// here (env.TOKEN_MONITOR_SECRET). Read-only: GET /api/tokens/stats -> /api/stats.
async function tokenMonitorProxy(env, path, method) {
  if (path !== "/api/tokens/stats" || method !== "GET") return null;
  const base = String(env.TOKEN_MONITOR_URL || "").trim().replace(/\/+$/, "");
  if (!base || !env.TOKEN_MONITOR_SECRET) {
    return json({ ok: false, error: "not_configured", message: "Token Monitor proxy is not configured" }, 503);
  }
  try {
    const res = await fetch(`${base}/api/stats`, {
      method: "GET",
      headers: { "Accept": "application/json", "Authorization": `Bearer ${env.TOKEN_MONITOR_SECRET}` }
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": res.headers.get("content-type") || "application/json; charset=utf-8", "cache-control": "no-store" }
    });
  } catch {
    return json({ ok: false, error: "upstream_unreachable", message: "Could not reach Token Monitor Hub" }, 502);
  }
}

// Dashboard settings sync (replaces settings_sync.php). One JSON document in D1, behind Access.
// Secrets typed into the browser are stripped before saving; the Worker holds the real ones.
let settingsTableReady = false;
function stripSettingsSecrets(state) {
  const s = state.settings && typeof state.settings === "object" ? state.settings : null;
  if (s) {
    if (s.smartDevices && typeof s.smartDevices === "object") { s.smartDevices.workerSecret = ""; s.smartDevices.haToken = ""; }
    if (s.tokenMonitor && typeof s.tokenMonitor === "object") s.tokenMonitor.publicUrl = "";
    delete s.fiqAiSecret;
    delete s.googleDrive;
  }
  delete state.chat;
  return state;
}
async function settingsSync(request, env, method) {
  if (!settingsTableReady) {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS app_settings (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)"
    ).run();
    settingsTableReady = true;
  }
  if (method === "GET") {
    const row = await env.DB.prepare("SELECT data, updated_at FROM app_settings WHERE id = 'dashboard'").first();
    let data = null;
    if (row) { try { data = JSON.parse(row.data); } catch { data = null; } }
    return json({ status: "ok", exists: !!data, data, updatedAt: row ? row.updated_at : null });
  }
  if (method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.APP_ORIGIN) return json({ status: "error", error: "Origin not allowed" }, 403);
    const text = await request.text();
    if (text.length > 1024 * 1024) return json({ status: "error", error: "Settings are larger than 1 MB" }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ status: "error", error: "Invalid JSON" }, 400); }
    if (!body || typeof body !== "object" || !Array.isArray(body.websites) || !Array.isArray(body.cameras)) {
      return json({ status: "error", error: "Not a FiqStudio settings object" }, 400);
    }
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO app_settings (id, data, updated_at) VALUES ('dashboard', ?, ?)
       ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(JSON.stringify(stripSettingsSecrets(body)), now).run();
    return json({ status: "ok", updatedAt: now });
  }
  return null;
}

// ---------------------------------------------------------------------------
// Client website logs (replaces order_webhook.php + orders_log.json + reports_log.json).
// Client sites ADD entries through the separate public Worker in hook/ (fiqstudio-hook).
// Here, behind Access, the dashboard reads and manages them: /api/web/*.
// ---------------------------------------------------------------------------
let webTablesReady = false;
const WEB_KEEP = 500;
async function ensureWebTables(env) {
  if (webTablesReady) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS web_orders (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS web_reports (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL)")
  ]);
  webTablesReady = true;
}
const clip = (v, max, dflt = "") => { const s = String(v ?? "").trim().slice(0, max); return s || dflt; };
async function webLogs(request, env, path, method) {
  await ensureWebTables(env);
  const list = async table => {
    const { results } = await env.DB.prepare(`SELECT data FROM ${table} ORDER BY created_at DESC LIMIT ${WEB_KEEP}`).all();
    return (results || []).map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
  };
  if (path === "/api/web/orders" && method === "GET") return json(await list("web_orders"));
  if (path === "/api/web/reports" && method === "GET") return json(await list("web_reports"));
  if (path === "/api/web/action" && method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.APP_ORIGIN) return json({ status: "error", error: "Origin not allowed" }, 403);
    const b = await bodyJson(request);
    if (!b || typeof b !== "object") return json({ status: "error", error: "Invalid JSON" }, 400);
    const id = clip(b.id, 120);
    const update = async (table, field, value) => {
      const row = await env.DB.prepare(`SELECT data FROM ${table} WHERE id = ?`).bind(id).first();
      if (!row) return json({ status: "error", error: "Not found" }, 404);
      const d = JSON.parse(row.data); d[field] = value;
      await env.DB.prepare(`UPDATE ${table} SET data = ? WHERE id = ?`).bind(JSON.stringify(d), id).run();
      return json({ status: "updated", id });
    };
    switch (b.action) {
      case "resolve_report": return update("web_reports", "status", b.status === "Open" ? "Open" : "Resolved");
      case "delete_report": await env.DB.prepare("DELETE FROM web_reports WHERE id = ?").bind(id).run(); return json({ status: "deleted", id });
      case "update_stage": return update("web_orders", "stage", clip(b.stage, 60, "Clicked Order Now"));
      case "delete": await env.DB.prepare("DELETE FROM web_orders WHERE id = ?").bind(id).run(); return json({ status: "deleted", id });
      case "clear_all": await env.DB.prepare("DELETE FROM web_orders").run(); return json({ status: "cleared" });
      default: return json({ status: "error", error: "Unknown action" }, 400);
    }
  }
  return null;
}

// ---------- Prayer times (JAKIM zones) + azan audio ----------
const PRAYER_KEYS = ["imsak", "fajr", "syuruk", "dhuhr", "asr", "maghrib", "isha"];
const AZAN_KEY = "settings/azan-audio";
const klParts = (ms) => {
  const d = new Date(ms + 8 * 3600e3);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, day: d.getUTCDate() };
};
const ymd = (p) => `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;

async function cachedJson(url, ttl) {
  const cache = caches.default;
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "fiqstudio-hub" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("upstream " + res.status);
  const data = await res.json();
  await cache.put(key, new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": "public, max-age=" + ttl } }));
  return data;
}

async function monthFromWaktuSolat(zone, y, m) {
  const d = await cachedJson(`https://api.waktusolat.app/v2/solat/${zone}?year=${y}&month=${m}`, 21600);
  if (!d || !Array.isArray(d.prayers) || !d.prayers.length) throw new Error("empty");
  return d.prayers.map((p) => {
    const times = {};
    for (const k of PRAYER_KEYS) times[k] = Number(p[k]) || null;
    return { date: ymd({ y, m, day: p.day }), hijri: p.hijri || "", times };
  });
}

async function weekFromEsolat(zone) {
  const d = await cachedJson(`https://www.e-solat.gov.my/index.php?r=esolatApi/TakwimSolat&period=week&zone=${zone}`, 21600);
  const mon = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  return (d.prayerTime || []).map((p) => {
    const [dd, mm, yy] = String(p.date).split("-");
    const date = ymd({ y: +yy, m: mon[mm], day: +dd });
    const times = {};
    for (const k of PRAYER_KEYS) times[k] = p[k] ? Math.floor(Date.parse(`${date}T${p[k]}+08:00`) / 1000) : null;
    return { date, hijri: p.hijri || "", times };
  });
}

async function prayerRoute(request, env, path, method, url) {
  if (path === "/api/prayer" && method === "GET") {
    const zone = String(url.searchParams.get("zone") || "KTN01").toUpperCase();
    if (!/^[A-Z]{3}\d{2}$/.test(zone)) return json({ error: "Unknown zone" }, 400);
    const now = Date.now();
    const today = klParts(now), tomorrow = klParts(now + 86400e3);
    const want = [ymd(today), ymd(tomorrow)];
    let days = [], source = "JAKIM (waktusolat.app)";
    try {
      days = await monthFromWaktuSolat(zone, today.y, today.m);
      if (tomorrow.m !== today.m) days = days.concat(await monthFromWaktuSolat(zone, tomorrow.y, tomorrow.m));
    } catch {
      try { days = await weekFromEsolat(zone); source = "JAKIM e-solat"; }
      catch { return json({ error: "Prayer times are not available right now" }, 502); }
    }
    days = days.filter((d) => want.includes(d.date));
    if (!days.length) return json({ error: "Prayer times are not available right now" }, 502);
    return json({ zone, source, days }, 200, { "cache-control": "private, max-age=600" });
  }

  if (path === "/api/prayer/zones" && method === "GET") {
    try {
      const list = await cachedJson("https://api.waktusolat.app/zones", 604800);
      return json({ data: (list || []).map((z) => ({ code: z.jakimCode, state: z.negeri, area: z.daerah })) });
    } catch { return json({ error: "Zone list is not available right now" }, 502); }
  }

  if (path === "/api/prayer/locate" && method === "GET") {
    const lat = Number(url.searchParams.get("lat")), lon = Number(url.searchParams.get("lon"));
    if (!(lat >= 0 && lat <= 8 && lon >= 99 && lon <= 120)) return json({ error: "That location is outside Malaysia" }, 400);
    try {
      const r = await fetch(`https://api.waktusolat.app/zones/${lat.toFixed(4)}/${lon.toFixed(4)}`, { signal: AbortSignal.timeout(8000) });
      const z = await r.json();
      if (!z || !z.zone) return json({ error: "No prayer zone found for this location" }, 404);
      return json({ zone: z.zone, area: z.district || "", state: z.state || "" });
    } catch { return json({ error: "Could not look up the location right now" }, 502); }
  }

  if (path === "/api/prayer/azan") {
    if (method === "GET") {
      const obj = await env.FILES.get(AZAN_KEY);
      if (!obj) return json({ error: "No azan audio uploaded" }, 404);
      return new Response(obj.body, { headers: { "content-type": obj.httpMetadata?.contentType || "audio/mpeg", "cache-control": "private, max-age=86400", etag: obj.httpEtag } });
    }
    if (method === "HEAD") {
      const obj = await env.FILES.head(AZAN_KEY);
      return new Response(null, { status: obj ? 200 : 404 });
    }
    if (method === "PUT") {
      const type = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!/^audio\/(mpeg|mp3|mp4|aac|x-m4a|m4a|ogg|wav|x-wav|webm)$/.test(type)) return json({ error: "Choose an audio file (MP3, M4A, OGG or WAV)" }, 415);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) return json({ error: "The file is empty" }, 400);
      if (buf.byteLength > 10 * 1024 * 1024) return json({ error: "The file is too big (10 MB max)" }, 413);
      await env.FILES.put(AZAN_KEY, buf, { httpMetadata: { contentType: type } });
      return json({ ok: true, size: buf.byteLength });
    }
    if (method === "DELETE") {
      await env.FILES.delete(AZAN_KEY);
      return json({ ok: true });
    }
    return json({ error: "Method not allowed" }, 405);
  }
  return null;
}

// ============================================================================
// MUSIC: stream songs from a Google Drive folder shared as "Anyone with the link".
// The browser only talks to this Worker (behind Cloudflare Access), so there is no
// Google sign-in in the Hub and no key in the browser. Range requests are passed
// through, so a 90 MB FLAC starts playing at once and seeking works.
// Optional secret GDRIVE_API_KEY: use the official Drive API instead of public links.
// ============================================================================
const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;
const AUDIO_EXT_TYPES = { flac: "audio/flac", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg" };
const IMAGE_EXT_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };

function guessDriveMime(name) {
  const ext = String(name || "").split(".").pop().toLowerCase();
  return AUDIO_EXT_TYPES[ext] || IMAGE_EXT_TYPES[ext] || "application/octet-stream";
}

function decodeHtmlText(t) {
  return String(t || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

async function listDriveFolder(folderId, env) {
  if (env.GDRIVE_API_KEY) {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const fields = encodeURIComponent("files(id,name,mimeType,size)");
    const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=name&pageSize=200&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`);
    if (!r.ok) throw new Error("drive_api_" + r.status);
    const d = await r.json();
    return Array.isArray(d.files) ? d.files : [];
  }
  // No key: read Google's public folder view (works for folders shared by link).
  const r = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}#list`, {
    headers: { "user-agent": "Mozilla/5.0 (FiqStudio Hub)" }
  });
  if (!r.ok) throw new Error("drive_folder_" + r.status);
  const html = await r.text();
  const files = [];
  const seen = new Set();
  const entryRe = /<div class="flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?<a href="([^"]*)"[\s\S]*?<div class="flip-entry-title">([\s\S]*?)<\/div>/g;
  let m;
  while ((m = entryRe.exec(html))) {
    const id = m[1];
    if (seen.has(id)) continue;
    seen.add(id);
    const name = decodeHtmlText(m[3].replace(/<[^>]*>/g, "").trim());
    const isFolder = /\/folders\//.test(m[2]);
    files.push({ id, name, mimeType: isFolder ? "application/vnd.google-apps.folder" : guessDriveMime(name) });
  }
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return files;
}

async function musicRoute(request, env, path, method, url) {
  if (method !== "GET" && method !== "HEAD") return null;

  if (path === "/api/music/list") {
    const folderId = String(url.searchParams.get("folder") || "").trim();
    if (!DRIVE_ID_RE.test(folderId)) return json({ ok: false, error: "Invalid folder ID" }, 400);
    try {
      const files = await listDriveFolder(folderId, env);
      return json({ ok: true, files });
    } catch (e) {
      return json({ ok: false, error: "Could not read the Drive folder. Make sure it is shared as 'Anyone with the link'." }, 502);
    }
  }

  const fm = path.match(/^\/api\/music\/file\/([A-Za-z0-9_-]{10,100})$/);
  if (fm) {
    const id = fm[1];
    const upstreamUrl = env.GDRIVE_API_KEY
      ? `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${encodeURIComponent(env.GDRIVE_API_KEY)}`
      : `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
    const headers = { "user-agent": "Mozilla/5.0 (FiqStudio Hub)" };
    const range = request.headers.get("Range");
    if (range && /^bytes=\d*-\d*$/.test(range)) headers["Range"] = range;
    const up = await fetch(upstreamUrl, { method, headers, redirect: "follow" });
    const upType = (up.headers.get("content-type") || "").toLowerCase();
    // Google answers with an HTML page when a file is private or blocked.
    if (!up.ok || upType.startsWith("text/html")) {
      return json({ ok: false, error: "Drive file is not public or not available" }, up.status === 404 ? 404 : 502);
    }
    const name = String(url.searchParams.get("name") || "");
    const type = (!upType || upType.includes("octet-stream")) && name ? guessDriveMime(name) : (upType || "application/octet-stream");
    const out = new Headers({
      "content-type": type,
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff"
    });
    for (const h of ["content-length", "content-range", "etag", "last-modified"]) {
      const v = up.headers.get(h);
      if (v) out.set(h, v);
    }
    return new Response(method === "HEAD" ? null : up.body, { status: up.status, headers: out });
  }

  // Cover art fallback for songs with no picture in the file or folder: look up the song on the
  // iTunes Search API (no key) and return the artwork image itself, cached at the edge for a week.
  if (path === "/api/music/art") {
    const clean = (v) => String(v || "").replace(/\s+/g, " ").trim().slice(0, 120);
    const title = clean(url.searchParams.get("title")), artist = clean(url.searchParams.get("artist"));
    if (!title || !artist) return json({ ok: false, error: "title and artist required" }, 400);
    const norm = (v) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
    const cacheKey = new Request(`https://music-art.fiqstudio.internal/${encodeURIComponent(norm(artist))}/${encodeURIComponent(norm(title))}`);
    const hit = await caches.default.match(cacheKey);
    if (hit) { const h = new Response(hit.body, hit); h.headers.set("cache-control", (hit.headers.get("cache-control") || "").replace("public", "private")); return h; }
    let res = json({ ok: false, error: "No artwork found" }, 404, { "cache-control": "private, max-age=86400" });
    try {
      const q = new URL("https://itunes.apple.com/search");
      q.searchParams.set("term", `${artist} ${title}`); q.searchParams.set("media", "music"); q.searchParams.set("entity", "song"); q.searchParams.set("limit", "10");
      const sr = await fetch(q, { signal: AbortSignal.timeout(8000) });
      const data = sr.ok ? await sr.json() : { results: [] };
      const t = norm(title), a = norm(artist);
      // Only accept a result whose song title and artist both match, so we never show the wrong cover.
      const pick = (data.results || []).find((r) => r.artworkUrl100 && norm(r.trackName || "").includes(t) && (norm(r.artistName || "").includes(a) || a.includes(norm(r.artistName || "_"))));
      if (pick) {
        const img = await fetch(pick.artworkUrl100.replace(/\/\d+x\d+bb\./, "/600x600bb."), { signal: AbortSignal.timeout(8000) });
        const type = img.headers.get("content-type") || "";
        if (img.ok && type.startsWith("image/")) {
          res = new Response(img.body, { headers: { "content-type": type, "cache-control": "private, max-age=604800", "x-content-type-options": "nosniff" } });
        }
      }
    } catch (e) {}
    if (res.ok) { const copy = new Response(res.clone().body, res); copy.headers.set("cache-control", "public, max-age=604800"); await caches.default.put(cacheKey, copy); }
    return res;
  }

  // Lyrics from LRCLIB (free, no key). Timed lyrics when available, plain text otherwise.
  // A result is only used when its length matches the song within 3 seconds (when we know the length),
  // so lyrics timed for a live, remix or sped-up version never play against the album version.
  if (path === "/api/music/lyrics") {
    const clean = (v) => String(v || "").replace(/\s+/g, " ").trim().slice(0, 150);
    const title = clean(url.searchParams.get("title")), artist = clean(url.searchParams.get("artist")), album = clean(url.searchParams.get("album"));
    const duration = Math.round(Number(url.searchParams.get("duration")) || 0);
    if (!title) return json({ ok: false, error: "title required" }, 400);
    const norm = (v) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
    const cacheKey = new Request(`https://music-lyrics.fiqstudio.internal/${encodeURIComponent(norm(artist))}/${encodeURIComponent(norm(title))}/${duration}`);
    const hit = await caches.default.match(cacheKey);
    if (hit) { const h = new Response(hit.body, hit); h.headers.set("cache-control", (hit.headers.get("cache-control") || "").replace("public", "private")); return h; }
    const LRC = "https://lrclib.net/api";
    const opts = { headers: { "user-agent": "FiqStudio Hub (personal music player)" }, signal: AbortSignal.timeout(9000) };
    const shape = (r) => ({ ok: true, title: r.trackName || title, artist: r.artistName || artist, instrumental: !!r.instrumental, synced: r.syncedLyrics || "", plain: r.plainLyrics || "" });
    let out = null;
    try {
      if (artist) {
        const q = new URLSearchParams({ track_name: title, artist_name: artist });
        if (album) q.set("album_name", album);
        if (duration) q.set("duration", String(duration));
        const r = await fetch(`${LRC}/get?${q}`, opts);
        if (r.ok) { const d = await r.json(); if (d && (d.syncedLyrics || d.plainLyrics || d.instrumental) && (!duration || !d.duration || Math.abs(d.duration - duration) <= 3)) out = shape(d); }
      }
      if (!out) {
        const q = new URLSearchParams({ track_name: title });
        if (artist) q.set("artist_name", artist);
        const r = await fetch(`${LRC}/search?${q}`, opts);
        const list = r.ok ? await r.json() : [];
        const t = norm(title), a = norm(artist);
        const near = (x) => !duration || Math.abs((x.duration || 0) - duration) <= 3;
        const fit = (Array.isArray(list) ? list : []).filter((x) => (x.syncedLyrics || x.plainLyrics) && norm(x.trackName || "") === t && near(x) &&
          (a ? norm(x.artistName || "").includes(a) || a.includes(norm(x.artistName || "_")) : !!duration));
        // Closest length first (timing depends on it), then timed lyrics over plain text.
        fit.sort((x, y) => Math.round(Math.abs((x.duration || 0) - duration)) - Math.round(Math.abs((y.duration || 0) - duration)) || (y.syncedLyrics ? 1 : 0) - (x.syncedLyrics ? 1 : 0));
        if (fit[0]) out = shape(fit[0]);
      }
    } catch (e) {
      return json({ ok: false, error: "Lyrics service is not available right now" }, 502);
    }
    const res = out ? json(out, 200, { "cache-control": "private, max-age=604800" }) : json({ ok: false, error: "No lyrics found" }, 404, { "cache-control": "private, max-age=86400" });
    // The edge cache skips "private" responses, so store a copy marked for the edge only.
    const copy = new Response(res.clone().body, res);
    copy.headers.set("cache-control", out ? "public, max-age=604800" : "public, max-age=86400");
    await caches.default.put(cacheKey, copy);
    return res;
  }
  return null;
}

// ---------- Formula 1: season (Jolpica), live track map (OpenF1), news (formula1.com RSS) ----------
const JOLPICA = "https://api.jolpi.ca/ergast/f1";
const OPENF1 = "https://api.openf1.org/v1";
const isoOf = (d, t) => d ? new Date(`${d}T${t || "00:00:00Z"}`).toISOString() : null;
async function openf1(q, ttl, timeoutMs = 9000) {
  const key = new Request(`${OPENF1}/${q}`);
  try {
    const hit = await caches.default.match(key);
    if (hit) { const d = await hit.json(); return Array.isArray(d) ? d : []; }
    let res;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await fetch(key.url, { headers: { accept: "application/json", "user-agent": "fiqstudio-hub" }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status !== 429) break; // OpenF1 allows about 3 requests a second
      await new Promise(r => setTimeout(r, 450 * (attempt + 1)));
    }
    const d = res.ok ? await res.json() : []; // OpenF1 answers 404 when a query has no rows
    const out = Array.isArray(d) ? d : [];
    if (res.ok || res.status === 404) await caches.default.put(key, new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "cache-control": "public, max-age=" + ttl } }));
    return out;
  } catch { return []; }
}

async function f1OverviewFromOpenF1() {
  const year = new Date().getUTCFullYear();
  const [meetings, sessions] = await Promise.all([openf1(`meetings?year=${year}`, 3600, 15000), openf1(`sessions?year=${year}`, 600, 15000)]);
  if (!sessions.length) throw new Error("no sessions");
  const now = Date.now();
  const byMeeting = new Map();
  for (const s of sessions) { if (!s.is_cancelled) { if (!byMeeting.has(s.meeting_key)) byMeeting.set(s.meeting_key, []); byMeeting.get(s.meeting_key).push(s); } }
  const raceOf = m => (byMeeting.get(m.meeting_key) || []).find(s => s.session_name === "Race");
  // Grands Prix only: skip testing and any weekend whose race was cancelled
  const gp = meetings.filter(m => !/testing/i.test(m.meeting_name || "") && raceOf(m)).sort((a, b) => String(a.date_start).localeCompare(String(b.date_start)));
  const nextIdx = gp.findIndex(m => { const r = raceOf(m); return r && Date.parse(r.date_start) > now - 3 * 3600e3; });
  const next = nextIdx >= 0 ? gp[nextIdx] : null;
  const pastRaces = sessions.filter(s => s.session_name === "Race" && Date.parse(s.date_end) < now).sort((a, b) => a.date_start.localeCompare(b.date_start));
  const lastRace = pastRaces[pastRaces.length - 1];
  let drivers = [], teams = [], last = null;
  if (lastRace) {
    const key = lastRace.session_key;
    const [cd, ct, res, dr] = await Promise.all([
      openf1(`championship_drivers?session_key=${key}`, 3600), openf1(`championship_teams?session_key=${key}`, 3600),
      openf1(`session_result?session_key=${key}`, 3600), openf1(`drivers?session_key=${key}`, 3600)
    ]);
    const dm = new Map(dr.map(d => [d.driver_number, d]));
    drivers = cd.sort((a, b) => a.position_current - b.position_current).slice(0, 10).map(x => {
      const d = dm.get(x.driver_number) || {};
      return { pos: x.position_current, code: d.name_acronym || String(x.driver_number), name: d.full_name || "", team: d.team_name || "", points: x.points_current, wins: 0 };
    });
    teams = ct.sort((a, b) => a.position_current - b.position_current).slice(0, 10).map(x => ({ pos: x.position_current, name: x.team_name, points: x.points_current }));
    const lm = gp.find(m => m.meeting_key === lastRace.meeting_key);
    last = {
      round: gp.indexOf(lm) + 1, name: lm ? lm.meeting_name : lastRace.country_name,
      top: res.filter(r => r.position).sort((a, b) => a.position - b.position).slice(0, 10).map(r => {
        const d = dm.get(r.driver_number) || {};
        return { pos: r.position, code: d.name_acronym || "", name: d.full_name || "", team: d.team_name || "", status: r.dnf ? "DNF" : "", time: "" };
      })
    };
  }
  return {
    season: String(year), rounds: gp.length, source: "openf1",
    next: next ? {
      round: nextIdx + 1, name: next.meeting_name, circuit: next.circuit_short_name || next.location || "", country: next.country_name || "",
      sessions: (byMeeting.get(next.meeting_key) || []).map(s => ({ name: s.session_name, start: new Date(s.date_start).toISOString() })).sort((a, b) => a.start.localeCompare(b.start))
    } : null,
    last, drivers, teams
  };
}

async function f1Route(path, method, url) {
  if (method !== "GET") return null;

  if (path === "/api/f1/overview") {
    try {
      const [sched, drivers, teams, last] = await Promise.all([
        cachedJson(`${JOLPICA}/current.json`, 3600),
        cachedJson(`${JOLPICA}/current/driverStandings.json`, 600),
        cachedJson(`${JOLPICA}/current/constructorStandings.json`, 600),
        cachedJson(`${JOLPICA}/current/last/results.json`, 600)
      ]);
      const races = sched?.MRData?.RaceTable?.Races || [];
      const now = Date.now();
      const sessionsOf = r => [
        ["Practice 1", r.FirstPractice], ["Practice 2", r.SecondPractice], ["Practice 3", r.ThirdPractice],
        ["Sprint Qualifying", r.SprintQualifying || r.SprintShootout], ["Sprint", r.Sprint],
        ["Qualifying", r.Qualifying], ["Race", { date: r.date, time: r.time }]
      ].filter(([, s]) => s && s.date).map(([name, s]) => ({ name, start: isoOf(s.date, s.time) }))
        .sort((a, b) => a.start.localeCompare(b.start));
      // Next race = first one whose race start is less than 3 hours ago
      const next = races.find(r => Date.parse(isoOf(r.date, r.time)) > now - 3 * 3600e3);
      const lastRace = last?.MRData?.RaceTable?.Races?.[0];
      const ds = drivers?.MRData?.StandingsTable?.StandingsLists?.[0]?.DriverStandings || [];
      const cs = teams?.MRData?.StandingsTable?.StandingsLists?.[0]?.ConstructorStandings || [];
      return json({
        season: sched?.MRData?.RaceTable?.season || "",
        rounds: races.length,
        next: next ? {
          round: +next.round, name: next.raceName, circuit: next.Circuit?.circuitName || "",
          country: next.Circuit?.Location?.country || "", sessions: sessionsOf(next)
        } : null,
        last: lastRace ? {
          round: +lastRace.round, name: lastRace.raceName,
          top: (lastRace.Results || []).slice(0, 10).map(x => ({
            pos: +x.position, code: x.Driver?.code || "", name: `${x.Driver?.givenName || ""} ${x.Driver?.familyName || ""}`.trim(),
            team: x.Constructor?.name || "", status: x.status || "", time: x.Time?.time || ""
          }))
        } : null,
        drivers: ds.slice(0, 10).map(x => ({ pos: +x.position, code: x.Driver?.code || "", name: `${x.Driver?.givenName || ""} ${x.Driver?.familyName || ""}`.trim(), team: x.Constructors?.[0]?.name || "", points: +x.points, wins: +x.wins })),
        teams: cs.slice(0, 10).map(x => ({ pos: +x.position, name: x.Constructor?.name || "", points: +x.points }))
      }, 200, { "cache-control": "private, max-age=120" });
    } catch {
      // Jolpica can refuse requests from Cloudflare Workers, so build the same answer from OpenF1.
      try { return json(await f1OverviewFromOpenF1(), 200, { "cache-control": "private, max-age=120" }); }
      catch { return json({ error: "F1 data is not available right now" }, 502); }
    }
  }

  if (path === "/api/f1/live") {
    const sessions = await openf1("sessions?session_key=latest", 30);
    const s = sessions[0];
    if (!s) return json({ error: "F1 timing is busy or locked right now. Try again later." }, 502);
    const start = Date.parse(s.date_start), end = Date.parse(s.date_end), now = Date.now();
    // OpenF1 keeps data from 30 min before to 30 min after a session for paying sponsors only.
    const live = now >= start - 30 * 60e3 && now <= end + 30 * 60e3;
    const key = s.session_key;
    if (live) return json({
      session: { key, name: s.session_name, type: s.session_type, circuit: s.circuit_short_name, country: s.country_name, start: s.date_start, end: s.date_end, live, freeFrom: new Date(end + 30 * 60e3).toISOString() },
      locked: true, drivers: [], order: [], cars: [], messages: []
    }, 200, { "cache-control": "no-store" });
    const drivers = await openf1(`drivers?session_key=${key}`, 3600);
    const positions = await openf1(`position?session_key=${key}${live ? `&date>${new Date(Math.floor(now / 10000) * 10000 - 10 * 60e3).toISOString()}` : ""}`, live ? 10 : 300);
    const control = await openf1(`race_control?session_key=${key}`, live ? 15 : 300);
    const pos = new Map();
    for (const p of positions) pos.set(p.driver_number, p.position); // later rows win
    const cars = [];
    return json({
      session: { key, name: s.session_name, type: s.session_type, circuit: s.circuit_short_name, country: s.country_name, start: s.date_start, end: s.date_end, live },
      drivers: drivers.map(d => ({ n: d.driver_number, code: d.name_acronym, name: d.full_name, team: d.team_name, colour: d.team_colour ? "#" + d.team_colour : "#888888" })),
      order: [...pos.entries()].sort((a, b) => a[1] - b[1]).map(([n, p]) => ({ n, pos: p })),
      cars,
      messages: control.slice(-5).reverse().map(m => ({ at: m.date, text: String(m.message || "").slice(0, 160), flag: m.flag || "" }))
    }, 200, { "cache-control": "no-store" });
  }

  // Driver Cam (replay): OpenF1 gives free data 30 minutes after a session ends (live data is a paid
  // OpenF1 plan). Data comes in 60-second chunks the page plays back, so a minute of replay costs
  // about 5 upstream requests (free limit: 30 a minute). Chunks are cached for a day.
  if (path === "/api/f1/cam") {
    const n = Number(url.searchParams.get("n"));
    const sessions = await openf1("sessions?session_key=latest", 60);
    const s = sessions[0];
    if (!s) return json({ error: "No F1 session data right now" }, 502);
    const key = s.session_key, start = Date.parse(s.date_start), end = Date.parse(s.date_end), now = Date.now();
    const liveWindow = now >= start - 30 * 60e3 && now <= end + 30 * 60e3;
    const drivers = await openf1(`drivers?session_key=${key}`, 3600);
    const base = {
      session: { key, name: s.session_name, type: s.session_type, circuit: s.circuit_short_name, country: s.country_name, start: s.date_start, end: s.date_end, live: liveWindow, freeFrom: new Date(end + 30 * 60e3).toISOString() },
      drivers: drivers.map(d => ({ n: d.driver_number, code: d.name_acronym, name: d.full_name, team: d.team_name, colour: d.team_colour ? "#" + d.team_colour : "#888888", photo: d.headshot_url || "" }))
    };
    const at = Date.parse(url.searchParams.get("at") || "");
    if (liveWindow) return json({ ...base, mode: "locked" }, 200, { "cache-control": "no-store" });
    if (Number.isNaN(at)) return json({ ...base, mode: "idle" }, 200, { "cache-control": "no-store" });

    const C = Math.floor(Math.min(Math.max(at, start), end) / 60000) * 60000, E = C + 60000;
    const iso = ms => new Date(ms).toISOString();
    const hasDriver = Number.isFinite(n) && n > 0;
    const car = hasDriver ? await openf1(`car_data?session_key=${key}&driver_number=${n}&date>=${iso(C)}&date<${iso(E)}`, 86400, 20000) : [];
    const loc = await openf1(`location?session_key=${key}&date>=${iso(C)}&date<${iso(E)}`, 86400, 25000);
    const ints = await openf1(`intervals?session_key=${key}&date>=${iso(C - 30000)}&date<${iso(E)}`, 86400, 20000);
    const pos = await openf1(`position?session_key=${key}&date<${iso(E)}`, 86400, 20000);
    const rc = await openf1(`race_control?session_key=${key}&date<${iso(E)}`, 86400);
    const laps = hasDriver ? await openf1(`laps?session_key=${key}&driver_number=${n}`, 86400) : [];

    const pct = v => (typeof v === "number" && v >= 0 && v <= 100) ? v : 0; // 104 = no data (car in the garage)
    // Location: keep 2 samples a second per driver
    const lastKept = new Map(), locOut = [];
    for (const l of loc) {
      if (!l.x && !l.y) continue;
      const t = Date.parse(l.date), k = lastKept.get(l.driver_number) || 0;
      if (t - k >= 480) { lastKept.set(l.driver_number, t); locOut.push([l.driver_number, t, l.x, l.y]); }
    }
    const place = new Map(); for (const p of pos) place.set(p.driver_number, p.position);
    const gap = new Map(); for (const i of ints) gap.set(i.driver_number, i);
    const fmtGap = v => v == null ? "" : typeof v === "number" ? (v === 0 ? "" : "+" + v.toFixed(3)) : String(v);
    return json({
      ...base, mode: "replay", chunk: { from: C, to: E },
      car: car.map(c => [Date.parse(c.date), c.speed || 0, c.rpm || 0, c.n_gear || 0, pct(c.throttle), pct(c.brake), c.drs ?? null]),
      loc: locOut,
      order: [...place.entries()].sort((a, b) => a[1] - b[1]).map(([dn, p]) => ({ n: dn, pos: p, gap: fmtGap(gap.get(dn)?.gap_to_leader), int: fmtGap(gap.get(dn)?.interval) })),
      laps: laps.filter(l => l.date_start).map(l => [l.lap_number, Date.parse(l.date_start), l.lap_duration ?? null, l.duration_sector_1 ?? null, l.duration_sector_2 ?? null, l.duration_sector_3 ?? null, !!l.is_pit_out_lap]),
      messages: rc.slice(-3).reverse().map(m => ({ at: m.date, text: String(m.message || "").slice(0, 160) }))
    }, 200, { "cache-control": "private, max-age=3600" });
  }

  if (path === "/api/f1/track") {
    const key = String(url.searchParams.get("session") || "");
    if (!/^\d{1,7}$/.test(key)) return json({ error: "Unknown session" }, 400);
    // One driver's path through a stretch of the session draws the circuit outline.
    const sess = await openf1(`sessions?session_key=${key}`, 86400);
    const s = sess[0];
    if (!s) return json({ points: [] });
    // Fastest complete lap of the session gives one clean loop of the circuit.
    const laps = (await openf1(`laps?session_key=${key}`, 86400, 20000))
      .filter(l => l.lap_duration && l.date_start && !l.is_pit_out_lap)
      .sort((a, b) => a.lap_duration - b.lap_duration);
    for (const lap of laps.slice(0, 3)) {
      const a = new Date(Date.parse(lap.date_start)).toISOString();
      const b = new Date(Date.parse(lap.date_start) + lap.lap_duration * 1000 + 1500).toISOString();
      const pts = (await openf1(`location?session_key=${key}&driver_number=${lap.driver_number}&date>${a}&date<${b}`, 86400, 20000)).filter(p => p.x || p.y);
      if (pts.length > 80) {
        const step = Math.max(1, Math.floor(pts.length / 400));
        return json({ points: pts.filter((_, i) => i % step === 0).map(p => [p.x, p.y]) }, 200, { "cache-control": "private, max-age=86400" });
      }
    }
    return json({ points: [] });
  }

  if (path === "/api/f1/news") {
    try {
      const cache = caches.default, cacheKey = new Request("https://f1-news.cache/v1");
      let xml;
      const hit = await cache.match(cacheKey);
      if (hit) xml = await hit.text();
      else {
        const res = await fetch("https://www.formula1.com/en/latest/all.xml", { headers: { "user-agent": "fiqstudio-hub" }, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error("rss " + res.status);
        xml = await res.text();
        await cache.put(cacheKey, new Response(xml, { headers: { "cache-control": "public, max-age=900" } }));
      }
      const decode = s => String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
      const tag = (item, t) => (item.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "";
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map(m => {
        const link = decode(tag(m[1], "link"));
        return { title: decode(tag(m[1], "title")).slice(0, 200), summary: decode(tag(m[1], "description")).slice(0, 280), link: /^https:\/\/www\.formula1\.com\//.test(link) ? link : "", date: decode(tag(m[1], "pubDate")) };
      }).filter(i => i.title && i.link);
      return json({ items }, 200, { "cache-control": "private, max-age=300" });
    } catch { return json({ error: "F1 news is not available right now" }, 502); }
  }
  return null;
}

async function route(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (path.startsWith("/api/music/")) {
    const mr = await musicRoute(request, env, path, method, url);
    if (mr) return mr;
  }

  if (path.startsWith("/api/f1/")) {
    const f1 = await f1Route(path, method, url);
    if (f1) return f1;
  }

  if (path.startsWith("/api/prayer")) {
    const pr = await prayerRoute(request, env, path, method, url);
    if (pr) return pr;
  }

  if (path === "/api/health" && method === "GET") {
    const row = await env.DB.prepare("SELECT 1 AS ok").first();
    return json({ ok: row?.ok === 1, service: "fiqstudio-app", database: "connected", user: user.email });
  }

  if (path === "/api/clients" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT id, client_name, business_name, client_type, email, phone, status, notes, created_at, updated_at
       FROM studio_clients ORDER BY client_name`
    ).all();
    return json({ data: results || [] });
  }

  if (path === "/api/clients" && method === "POST") {
    const b = await bodyJson(request);
    if (!b || !cleanString(b.client_name, 200)) return json({ error: "client_name is required" }, 400);
    const id = newId();
    await env.DB.prepare(
      `INSERT INTO studio_clients (id, client_name, business_name, client_type, email, phone, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, cleanString(b.client_name, 200), cleanString(b.business_name, 200),
      b.client_type === "business" ? "business" : "individual",
      cleanString(b.email, 254), cleanString(b.phone, 50),
      ["active", "inactive", "archived"].includes(b.status) ? b.status : "active",
      cleanString(b.notes, 5000)).run();
    return json({ id, created: true }, 201);
  }

  if (path === "/api/projects" && method === "GET") {
    const { results } = await env.DB.prepare(
      `SELECT p.*, c.client_name FROM studio_projects p
       LEFT JOIN studio_clients c ON c.id = p.client_id
       ORDER BY p.created_at DESC`
    ).all();
    return json({ data: results || [] });
  }

  if (path === "/api/projects" && method === "POST") {
    const b = await bodyJson(request);
    if (!b || !cleanString(b.project_name, 200)) return json({ error: "project_name is required" }, 400);
    const id = newId();
    const status = ["planning", "active", "on_hold", "completed", "cancelled"].includes(b.status) ? b.status : "planning";
    const priority = ["low", "medium", "high", "urgent"].includes(b.priority) ? b.priority : "medium";
    await env.DB.prepare(
      `INSERT INTO studio_projects (id, client_id, project_name, description, status, priority, start_date, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, cleanString(b.client_id, 100), cleanString(b.project_name, 200),
      cleanString(b.description, 5000), status, priority,
      cleanString(b.start_date, 30), cleanString(b.due_date, 30)).run();
    return json({ id, created: true }, 201);
  }

  if (path === "/api/tasks" && method === "GET") {
    const status = url.searchParams.get("status");
    let query = `SELECT t.*, p.project_name, c.client_name
                 FROM studio_tasks t
                 LEFT JOIN studio_projects p ON p.id = t.project_id
                 LEFT JOIN studio_clients c ON c.id = t.client_id`;
    const args = [];
    if (status && ["todo", "in_progress", "blocked", "completed", "cancelled"].includes(status)) {
      query += " WHERE t.status = ?";
      args.push(status);
    }
    query += " ORDER BY CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, t.due_date";
    const stmt = env.DB.prepare(query);
    const { results } = args.length ? await stmt.bind(...args).all() : await stmt.all();
    return json({ data: results || [] });
  }

  if (path === "/api/tasks" && method === "POST") {
    const b = await bodyJson(request);
    if (!b || !cleanString(b.title, 250)) return json({ error: "title is required" }, 400);
    const id = newId();
    const status = ["todo", "in_progress", "blocked", "completed", "cancelled"].includes(b.status) ? b.status : "todo";
    const priority = ["low", "medium", "high", "urgent"].includes(b.priority) ? b.priority : "medium";
    await env.DB.prepare(
      `INSERT INTO studio_tasks (id, project_id, client_id, title, description, status, priority, start_date, due_date, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, cleanString(b.project_id, 100), cleanString(b.client_id, 100),
      cleanString(b.title, 250), cleanString(b.description, 5000), status, priority,
      cleanString(b.start_date, 30), cleanString(b.due_date, 30),
      Number.isInteger(b.sort_order) ? b.sort_order : 0).run();
    await env.DB.prepare(
      `INSERT INTO task_activity_logs (id, task_id, action, new_value, details)
       VALUES (?, ?, 'created', ?, ?)`
    ).bind(newId(), id, status, `Created by ${user.email || "Cloudflare Access user"}`).run();
    return json({ id, created: true }, 201);
  }

  const taskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && method === "PATCH") {
    const id = taskMatch[1];
    const b = await bodyJson(request);
    if (!b) return json({ error: "Invalid JSON body" }, 400);
    const existing = await env.DB.prepare("SELECT * FROM studio_tasks WHERE id = ?").bind(id).first();
    if (!existing) return json({ error: "Task not found" }, 404);
    const fields = [];
    const values = [];
    const allowed = {
      title: v => cleanString(v, 250),
      description: v => cleanString(v, 5000),
      status: v => ["todo", "in_progress", "blocked", "completed", "cancelled"].includes(v) ? v : undefined,
      priority: v => ["low", "medium", "high", "urgent"].includes(v) ? v : undefined,
      due_date: v => cleanString(v, 30),
      start_date: v => cleanString(v, 30),
      project_id: v => cleanString(v, 100),
      client_id: v => cleanString(v, 100)
    };
    for (const [key, validator] of Object.entries(allowed)) {
      if (Object.prototype.hasOwnProperty.call(b, key)) {
        const value = validator(b[key]);
        if (value !== undefined) { fields.push(`${key} = ?`); values.push(value); }
      }
    }
    if (!fields.length) return json({ error: "No valid fields to update" }, 400);
    fields.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
    values.push(id);
    await env.DB.prepare(`UPDATE studio_tasks SET ${fields.join(", ")} WHERE id = ?`).bind(...values).run();
    const updated = await env.DB.prepare("SELECT * FROM studio_tasks WHERE id = ?").bind(id).first();
    await env.DB.prepare(
      `INSERT INTO task_activity_logs (id, task_id, action, old_value, new_value, details)
       VALUES (?, ?, 'updated', ?, ?, ?)`
    ).bind(newId(), id, existing.status, updated.status, `Updated by ${user.email || "Cloudflare Access user"}`).run();
    return json({ data: updated });
  }

  if (taskMatch && method === "DELETE") {
    const id = taskMatch[1];
    const task = await env.DB.prepare("SELECT id FROM studio_tasks WHERE id = ?").bind(id).first();
    if (!task) return json({ error: "Task not found" }, 404);
    const { results: files } = await env.DB.prepare("SELECT object_key FROM task_attachments WHERE task_id = ?").bind(id).all();
    for (const f of files || []) await env.FILES.delete(f.object_key);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_attachments WHERE task_id = ?").bind(id),
      env.DB.prepare("DELETE FROM task_comments WHERE task_id = ?").bind(id),
      env.DB.prepare("DELETE FROM task_activity_logs WHERE task_id = ?").bind(id),
      env.DB.prepare("DELETE FROM studio_tasks WHERE id = ?").bind(id)
    ]);
    return json({ deleted: true });
  }

  // Edit and delete clients / projects. Deleting unlinks children instead of deleting them.
  const clientMatch = path.match(/^\/api\/clients\/([^/]+)$/);
  const projectMatch = path.match(/^\/api\/projects\/([^/]+)$/);
  if ((clientMatch || projectMatch) && method === "PATCH") {
    const isClient = !!clientMatch;
    const id = (clientMatch || projectMatch)[1];
    const table = isClient ? "studio_clients" : "studio_projects";
    const b = await bodyJson(request);
    if (!b) return json({ error: "Invalid JSON body" }, 400);
    const existing = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first();
    if (!existing) return json({ error: isClient ? "Client not found" : "Project not found" }, 404);
    const allowed = isClient ? {
      client_name: v => cleanString(v, 200) || undefined,
      business_name: v => cleanString(v, 200),
      client_type: v => ["individual", "business"].includes(v) ? v : undefined,
      email: v => cleanString(v, 254),
      phone: v => cleanString(v, 50),
      status: v => ["active", "inactive", "archived"].includes(v) ? v : undefined,
      notes: v => cleanString(v, 5000)
    } : {
      project_name: v => cleanString(v, 200) || undefined,
      description: v => cleanString(v, 5000),
      client_id: v => cleanString(v, 100),
      status: v => ["planning", "active", "on_hold", "completed", "cancelled"].includes(v) ? v : undefined,
      priority: v => ["low", "medium", "high", "urgent"].includes(v) ? v : undefined,
      start_date: v => cleanString(v, 30),
      due_date: v => cleanString(v, 30)
    };
    const fields = [], values = [];
    for (const [key, validator] of Object.entries(allowed)) {
      if (Object.prototype.hasOwnProperty.call(b, key)) {
        const value = validator(b[key]);
        if (value !== undefined) { fields.push(`${key} = ?`); values.push(value); }
      }
    }
    if (!fields.length) return json({ error: "No valid fields to update" }, 400);
    fields.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
    values.push(id);
    await env.DB.prepare(`UPDATE ${table} SET ${fields.join(", ")} WHERE id = ?`).bind(...values).run();
    return json({ data: await env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first() });
  }
  if (clientMatch && method === "DELETE") {
    const id = clientMatch[1];
    await env.DB.batch([
      env.DB.prepare("UPDATE studio_projects SET client_id = NULL WHERE client_id = ?").bind(id),
      env.DB.prepare("UPDATE studio_tasks SET client_id = NULL WHERE client_id = ?").bind(id),
      env.DB.prepare("DELETE FROM studio_clients WHERE id = ?").bind(id)
    ]);
    return json({ deleted: true });
  }
  if (projectMatch && method === "DELETE") {
    const id = projectMatch[1];
    await env.DB.batch([
      env.DB.prepare("UPDATE studio_tasks SET project_id = NULL WHERE project_id = ?").bind(id),
      env.DB.prepare("DELETE FROM studio_projects WHERE id = ?").bind(id)
    ]);
    return json({ deleted: true });
  }

  const commentsMatch = path.match(/^\/api\/tasks\/([^/]+)\/comments$/);
  if (commentsMatch && method === "POST") {
    const taskId = commentsMatch[1];
    const b = await bodyJson(request);
    if (!b || !cleanString(b.comment, 5000)) return json({ error: "comment is required" }, 400);
    const task = await env.DB.prepare("SELECT id FROM studio_tasks WHERE id = ?").bind(taskId).first();
    if (!task) return json({ error: "Task not found" }, 404);
    const id = newId();
    await env.DB.prepare(
      "INSERT INTO task_comments (id, task_id, comment) VALUES (?, ?, ?)"
    ).bind(id, taskId, cleanString(b.comment, 5000)).run();
    return json({ id, created: true }, 201);
  }

  const uploadMatch = path.match(/^\/api\/tasks\/([^/]+)\/attachments$/);
  if (uploadMatch && method === "POST") {
    const taskId = uploadMatch[1];
    const task = await env.DB.prepare("SELECT id FROM studio_tasks WHERE id = ?").bind(taskId).first();
    if (!task) return json({ error: "Task not found" }, 404);
    const form = await request.formData();
    const file = form.get("file");
    if (!file || typeof file.arrayBuffer !== "function") return json({ error: "Select a file in the 'file' field" }, 400);
    if (file.size > MAX_UPLOAD_BYTES) return json({ error: "Maximum file size is 10 MB" }, 413);
    const type = file.type || "application/octet-stream";
    if (!ALLOWED_UPLOAD_TYPES.has(type)) return json({ error: "File type is not allowed" }, 415);
    const filename = safeFilename(file.name);
    const objectKey = `tasks/${taskId}/${newId()}-${filename}`;
    await env.FILES.put(objectKey, await file.arrayBuffer(), {
      httpMetadata: { contentType: type },
      customMetadata: { originalName: filename, taskId }
    });
    const attachmentId = newId();
    try {
      await env.DB.prepare(
        `INSERT INTO task_attachments (id, task_id, file_name, object_key, content_type, file_size)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(attachmentId, taskId, filename, objectKey, type, file.size).run();
    } catch (e) {
      await env.FILES.delete(objectKey);
      throw e;
    }
    return json({ id: attachmentId, file_name: filename, file_size: file.size }, 201);
  }

  const attachmentMatch = path.match(/^\/api\/attachments\/([^/]+)$/);
  if (attachmentMatch && method === "GET") {
    const item = await env.DB.prepare(
      "SELECT file_name, object_key, content_type FROM task_attachments WHERE id = ?"
    ).bind(attachmentMatch[1]).first();
    if (!item) return json({ error: "Attachment not found" }, 404);
    const object = await env.FILES.get(item.object_key);
    if (!object) return json({ error: "Stored file not found" }, 404);
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("content-type", item.content_type || "application/octet-stream");
    headers.set("content-disposition", `attachment; filename="${safeFilename(item.file_name)}"`);
    headers.set("cache-control", "private, no-store");
    return new Response(object.body, { headers });
  }

  if (attachmentMatch && method === "DELETE") {
    const item = await env.DB.prepare(
      "SELECT object_key FROM task_attachments WHERE id = ?"
    ).bind(attachmentMatch[1]).first();
    if (!item) return json({ error: "Attachment not found" }, 404);
    await env.FILES.delete(item.object_key);
    await env.DB.prepare("DELETE FROM task_attachments WHERE id = ?").bind(attachmentMatch[1]).run();
    return json({ deleted: true });
  }

  if (path.startsWith("/api/daikin/")) {
    const proxied = await daikinProxy(request, env, path, method);
    if (proxied) return proxied;
  }

  if (path.startsWith("/api/web/")) {
    const res = await webLogs(request, env, path, method);
    if (res) return res;
  }

  // Website health check: the dashboard sends its site URLs, the Worker fetches each one and
  // reports up/down, HTTP status and response time. Max 12 sites, 8 s timeout each.
  if (path === "/api/web/status" && method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== env.APP_ORIGIN) return json({ error: "Origin not allowed" }, 403);
    const b = await bodyJson(request);
    const sites = Array.isArray(b && b.sites) ? b.sites.slice(0, 12) : [];
    const checks = await Promise.all(sites.map(async (s) => {
      const id = cleanString(s && s.id, 100);
      let url;
      try { url = new URL(String(s && s.url || "")); } catch { return { id, ok: false, error: "Invalid URL" }; }
      if (url.protocol !== "https:" && url.protocol !== "http:") return { id, ok: false, error: "Invalid URL" };
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      try {
        const res = await fetch(url.href, {
          method: "GET", redirect: "follow", signal: ctrl.signal,
          headers: { "User-Agent": "FiqStudio-Status/1.0 (+uptime check)", "Accept": "text/html,*/*" }
        });
        const ms = Date.now() - started;
        try { await res.body?.cancel(); } catch {}
        return { id, ok: res.status < 400, status: res.status, ms, error: res.status >= 400 ? `HTTP ${res.status}` : "" };
      } catch (e) {
        const ms = Date.now() - started;
        return { id, ok: false, status: 0, ms, error: e && e.name === "AbortError" ? "No response after 8 seconds" : "Could not connect" };
      } finally { clearTimeout(timer); }
    }));
    return json({ checkedAt: new Date().toISOString(), results: checks });
  }

  // Owner pass for the task app: only reachable here, behind Cloudflare Access. Signs a one-time pass
  // (HMAC-SHA256 with TASK_HANDOFF_SECRET, valid 60 s) and sends the owner to the task app's /auth/owner.
  if (path === "/api/pm/handoff" && method === "GET") {
    const secret = String(env.TASK_HANDOFF_SECRET || "");
    if (secret.length < 16) return json({ error: "Task app sign-in is not set up yet (TASK_HANDOFF_SECRET)" }, 503);
    const appUrl = String(env.TASK_APP_URL || "https://fiqstudio-task.wafiq-ggle.workers.dev").replace(/\/+$/, "");
    const b64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const payload = b64u(new TextEncoder().encode(JSON.stringify({
      sub: "owner", name: "Fiq", email: user.email || "", exp: Math.floor(Date.now() / 1000) + 60,
      nonce: b64u(crypto.getRandomValues(new Uint8Array(18)))
    })));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = b64u(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
    const theme = url.searchParams.get("theme");
    const dest = `${appUrl}/auth/owner?t=${payload}.${sig}${theme === "dark" || theme === "light" ? "&theme=" + theme : ""}`;
    return new Response(null, { status: 302, headers: { location: dest, "cache-control": "no-store" } });
  }

  // Summary for the Hub "Task Management" widget, read from the task app's pm_docs table.
  if (path === "/api/pm/summary" && method === "GET") {
    const empty = { openTasks: 0, dueToday: 0, overdue: 0, activeProjects: 0, next: [] };
    let rows;
    try {
      ({ results: rows } = await env.DB.prepare("SELECT collection, data FROM pm_docs WHERE collection IN ('tasks','projects')").all());
    } catch { return json(empty); }
    const today = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kuala_Lumpur" }).slice(0, 10);
    const tasks = [], projects = [];
    for (const r of rows || []) {
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      (r.collection === "tasks" ? tasks : projects).push(d);
    }
    const open = tasks.filter(t => t.status !== "done");
    const due = t => (typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due)) ? t.due : "";
    const rank = { High: 0, Medium: 1, Low: 2 };
    const next = open.filter(t => due(t))
      .sort((a, b) => due(a).localeCompare(due(b)) || (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1))
      .slice(0, 3)
      .map(t => ({ title: String(t.title || "Untitled task").slice(0, 120), due: due(t), priority: rank[t.priority] !== undefined ? t.priority : "Medium" }));
    return json({
      openTasks: open.length,
      dueToday: open.filter(t => due(t) === today).length,
      overdue: open.filter(t => due(t) && due(t) < today).length,
      activeProjects: projects.filter(p => (parseInt(p.progress) || 0) < 100).length,
      next, today
    });
  }

  // Plain-text snapshot of the Task Manager for Fiq AI (read-only, behind Access like everything here).
  if (path === "/api/pm/brief" && method === "GET") {
    let rows;
    try {
      ({ results: rows } = await env.DB.prepare("SELECT collection, id, data FROM pm_docs WHERE collection IN ('tasks','projects','clients')").all());
    } catch { return json({ text: "Task Manager has no data yet." }); }
    const col = { tasks: [], projects: new Map(), clients: new Map() };
    for (const r of rows || []) {
      let d; try { d = JSON.parse(r.data); } catch { continue; }
      if (r.collection === "tasks") col.tasks.push({ ...d, _id: r.id }); else col[r.collection].set(r.id, d);
    }
    let team = [];
    try {
      const { results } = await env.DB.prepare("SELECT name, role FROM pm_users WHERE active = 1 ORDER BY name").all();
      team = (results || []).map(u => `${String(u.name).slice(0, 40)} (${u.role})`);
    } catch {}
    const today = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kuala_Lumpur" }).slice(0, 10);
    const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const due = t => (typeof t.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.due)) ? t.due : "";
    const STATUS = { todo: "To Do", prog: "In Progress", rev: "Review", hold: "On Hold", done: "Completed" };
    const STAGE = ["Discovery", "Design", "Development", "Review", "Launched"];
    const clientName = id => clip(col.clients.get(id)?.name, 60);
    const projLabel = id => {
      const p = col.projects.get(id); if (!p) return "";
      const c = clientName(p.clientId);
      return clip(p.name, 60) + (c ? " / " + c : "");
    };
    const rank = { High: 0, Medium: 1, Low: 2 };
    const open = col.tasks.filter(t => t.status !== "done")
      .sort((a, b) => (due(a) || "9999").localeCompare(due(b) || "9999") || (rank[a.priority] ?? 1) - (rank[b.priority] ?? 1));
    const done = col.tasks.length - open.length;
    const lines = [
      `Task Manager snapshot (today ${today}, Malaysia time).`,
      `Open tasks: ${open.length}. Overdue: ${open.filter(t => due(t) && due(t) < today).length}. Due today: ${open.filter(t => due(t) === today).length}. Completed: ${done}.`
    ];
    if (open.length) {
      lines.push("Open tasks (soonest first):");
      for (const t of open.slice(0, 40)) {
        const d = due(t);
        const flag = d && d < today ? " OVERDUE" : d === today ? " DUE TODAY" : "";
        lines.push(`- [${t._id}] ${clip(t.title, 120) || "Untitled task"} | ${STATUS[t.status] || "To Do"} | ${rank[t.priority] !== undefined ? t.priority : "Medium"} | due ${d || "none"}${flag} | ${clip(t.assignee, 40) || "unassigned"}${t.projectId && projLabel(t.projectId) ? " | " + projLabel(t.projectId) : ""}`);
      }
      if (open.length > 40) lines.push(`(+${open.length - 40} more open tasks)`);
    }
    const projects = [...col.projects.values()];
    if (projects.length) {
      lines.push("Projects:");
      for (const p of projects.slice(0, 25)) {
        const c = clientName(p.clientId);
        lines.push(`- ${clip(p.name, 80) || "Untitled project"}${c ? " (" + c + ")" : ""} | ${STAGE[Math.min(4, Math.max(0, parseInt(p.stage) || 0))]} | ${Math.min(100, Math.max(0, parseInt(p.progress) || 0))}%${due(p) ? " | deadline " + due(p) : ""}`);
      }
    }
    if (col.clients.size) lines.push("Clients: " + [...col.clients.values()].map(c => clip(c.name, 60)).filter(Boolean).slice(0, 40).join(", ") + ".");
    lines.push("Team: Fiq (owner)" + (team.length ? ", " + team.join(", ") : "") + ".");
    return json({ text: lines.join("\n").slice(0, 6000) }, 200, { "cache-control": "no-store" });
  }

  // Task changes that Fiq AI suggested and the owner confirmed in the Hub.
  if (path === "/api/pm/ai-action" && method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && env.APP_ORIGIN && origin !== env.APP_ORIGIN) return json({ error: "Origin not allowed" }, 403);
    let a;
    try { a = JSON.parse(await request.text()); } catch { return json({ error: "Invalid JSON" }, 400); }
    if (!a || typeof a !== "object") return json({ error: "Invalid action" }, 400);
    const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const isDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const PRI = ["High", "Medium", "Low"], STATUS = ["todo", "prog", "rev", "hold", "done"];
    const now = new Date().toISOString();
    const save = (id, doc) => env.DB.prepare(
      `INSERT INTO pm_docs (collection, id, data, updated_at) VALUES ('tasks', ?, ?, ?)
       ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
    ).bind(id, JSON.stringify(doc), now).run();

    if (a.type === "add") {
      const title = clip(a.title, 200);
      if (!title) return json({ error: "The task needs a title" }, 400);
      const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM pm_docs").first().catch(() => null);
      if (count && count.n >= 5000) return json({ error: "Task Manager storage is full" }, 507);
      let projectId = "";
      if (a.project) {
        const want = clip(a.project, 80).toLowerCase();
        const { results } = await env.DB.prepare("SELECT id, data FROM pm_docs WHERE collection = 'projects'").all();
        for (const r of results || []) {
          try { if (String(JSON.parse(r.data).name || "").toLowerCase().includes(want)) { projectId = r.id; break; } } catch {}
        }
      }
      const id = "x" + Date.now().toString(36) + crypto.randomUUID().replace(/-/g, "").slice(0, 6);
      const doc = {
        title, projectId, status: "todo",
        priority: PRI.includes(a.priority) ? a.priority : "Medium",
        due: isDate(a.due) ? a.due : "",
        assignee: clip(a.assignee, 60) || "Fiq",
        createdAt: now, createdBy: "Fiq AI", updatedBy: "Fiq AI"
      };
      await save(id, doc);
      return json({ ok: true, id, task: doc });
    }

    if (a.type === "update") {
      const id = clip(a.id, 120);
      if (!/^[A-Za-z0-9_.~:@+-]{1,120}$/.test(id)) return json({ error: "Unknown task" }, 400);
      const row = await env.DB.prepare("SELECT data FROM pm_docs WHERE collection = 'tasks' AND id = ?").bind(id).first();
      if (!row) return json({ error: "That task was not found. It may have been deleted." }, 404);
      let doc; try { doc = JSON.parse(row.data); } catch { doc = {}; }
      if (a.title) doc.title = clip(a.title, 200);
      if (STATUS.includes(a.status)) doc.status = a.status;
      if (PRI.includes(a.priority)) doc.priority = a.priority;
      if (isDate(a.due)) doc.due = a.due;
      if (a.assignee) doc.assignee = clip(a.assignee, 60);
      doc.updatedBy = "Fiq AI";
      await save(id, doc);
      return json({ ok: true, id, task: doc });
    }
    return json({ error: "Unknown action" }, 400);
  }

  if (path === "/api/settings") {
    const res = await settingsSync(request, env, method);
    if (res) return res;
  }

  if (path.startsWith("/api/tokens/")) {
    const proxied = await tokenMonitorProxy(env, path, method);
    if (proxied) return proxied;
  }

  if (path.startsWith("/api/ai/")) {
    const proxied = await fiqAiProxy(request, env, path, method);
    if (proxied) return proxied;
  }

  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    try {
      const url = new URL(request.url);

      // Anything that is not /api/* is the dashboard itself (static files).
      if (!url.pathname.startsWith("/api/")) {
        if (env.ASSETS) return env.ASSETS.fetch(request);
        return withCors(json({ service: "FIQSTUDIO API", status: "ready" }), request, env);
      }

      if (!env.DB || !env.FILES) return withCors(json({ error: "D1 or R2 binding is missing" }, 503), request, env);

      const user = await verifyAccess(request, env);
      if (!user) return withCors(json({ error: "Unauthorized: valid Cloudflare Access login required" }, 401), request, env);

      const response = await route(request, env, user);
      return withCors(response, request, env);
    } catch (error) {
      // Avoid returning SQL, credentials, or internal stack details to visitors.
      return withCors(json({ error: "Internal server error" }, 500), request, env);
    }
  }
};