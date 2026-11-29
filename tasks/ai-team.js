/**
 * FIQSTUDIO AI Team: four Claude agents that work on tasks assigned to them in the Task Manager.
 * Fiq builds the websites; the agents do the rest and hand every result back for review.
 *
 *   Amir    (Project Manager)  plans projects, breaks work into tasks, writes reports
 *   Lisa    (Copywriter)       website copy, captions, ads, product text (BM / EN)
 *   Zara    (Client Support)   drafts emails / WhatsApp messages to clients, quotes, summaries (Fiq sends them)
 *   Danial  (QA & SEO)         checks a client website (the Worker fetches it) and lists fixes
 * The names are internal: the agents are marked as AI everywhere in the app.
 *
 * How it runs:
 *   - Every 15 minutes (cron in wrangler.jsonc) and on "Run now", the Worker picks up to
 *     MAX_PER_RUN tasks that are assigned to an agent and still "To Do".
 *   - The agent's answer is saved on the task (aiOutput, aiSummary, aiQuestion) and the task
 *     moves to Review (or On Hold when the agent needs information). Nothing is sent to clients.
 *   - The PM agent may add new tasks (to Fiq or another agent).
 *
 * The Anthropic API key is entered by the owner on the AI Team page. It is stored in D1
 * encrypted with AES-GCM (key derived from TASK_HANDOFF_SECRET) and is never sent back.
 */
import Anthropic from "@anthropic-ai/sdk";

export const AI_AGENTS = {
  "Amir": {
    role: "Project Manager",
    brief: "You are the project manager. Plan website projects, break work into clear tasks with owners and due dates, check deadlines and risks, and write short progress reports. When the task asks for a plan or breakdown, add the tasks to newTasks. Give website building and design tasks to Fiq; give copy to \"Lisa\" (AI copywriter), client messages to \"Zara\" (AI client support), and site checks to \"Danial\" (AI QA & SEO)."
  },
  "Lisa": {
    role: "Copywriter",
    brief: "You are the copywriter. Write website copy, headlines, about pages, product and service descriptions, social media captions and ad text. Write ready-to-paste copy with clear section headings, in the client's language and tone. Offer 2 options for headlines and calls to action."
  },
  "Zara": {
    role: "Client Support",
    brief: "You are client support. Draft emails and WhatsApp messages to clients, follow-ups, quotation text, and summaries of client feedback. Fiq reviews and sends every message himself, so write the draft ready to send, signed as \"Fiq, FIQSTUDIO\". Never promise prices, dates or features that are not in the data; leave [placeholders] instead."
  },
  "Danial": {
    role: "QA & SEO",
    checksSite: true,
    brief: "You are QA and SEO. You get a report the system made by fetching the client's website. Check it for broken or slow pages, missing title or meta description, heading structure, images without alt text, mobile and basic SEO problems, and spelling. List problems by priority with the exact fix. Add one task for Fiq in newTasks for each important fix."
  }
};
const AGENT_NAMES = Object.keys(AI_AGENTS);
const ASSIGNEES = ["Fiq", ...AGENT_NAMES];
const MODEL = "claude-opus-5-5";
const MAX_PER_RUN = 3;
const LOCK_MINUTES = 30;
const MAX_ATTEMPTS = 2;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string", description: "One or two sentences on what was done, for the task list." },
    output: { type: "string", description: "The full deliverable in Markdown (copy, draft, plan, report)." },
    needsInfo: { type: "boolean", description: "True only when the work cannot be done without information from Fiq." },
    question: { type: "string", description: "What Fiq must answer when needsInfo is true, else an empty string." },
    newTasks: {
      type: "array",
      description: "Follow-up tasks to create. Empty unless the task asks for a plan or the agent found work to assign.",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          assignee: { type: "string", enum: ASSIGNEES },
          priority: { type: "string", enum: ["High", "Medium", "Low"] },
          dueInDays: { type: "integer" }
        },
        required: ["title", "assignee", "priority", "dueInDays"],
        additionalProperties: false
      }
    }
  },
  required: ["summary", "output", "needsInfo", "question", "newTasks"],
  additionalProperties: false
};

const SYSTEM_BASE = `You work in the AI team of FIQSTUDIO, a small web design studio in Kota Bharu, Kelantan, Malaysia, run by Fiq. Fiq designs and builds the websites himself; the AI team does everything else and hands each result to Fiq for review.

Rules:
- Reply in the language of the task. If the task is in Bahasa Melayu or mixed, write in natural Malaysian Bahasa Melayu.
- Use only facts from the task data. If something important is missing, still do as much as you can, mark gaps as [placeholders], and set needsInfo with one clear question.
- Nothing you write is sent to a client automatically; Fiq reviews it first.
- Keep the summary short. Put the full work in output as clean Markdown.
- Only add newTasks when they are real next steps. At most 8. dueInDays is counted from today.`;

// ---------- Settings and log storage ----------
const enc = new TextEncoder();
let aiTablesReady = false;
async function ensureAiTables(env) {
  if (aiTablesReady) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pm_ai_settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS pm_ai_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, agent TEXT NOT NULL, task_id TEXT NOT NULL, title TEXT NOT NULL, result TEXT NOT NULL, detail TEXT NOT NULL, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)")
  ]);
  aiTablesReady = true;
}
async function getSetting(env, k) {
  const row = await env.DB.prepare("SELECT v FROM pm_ai_settings WHERE k = ?").bind(k).first();
  if (!row) return null;
  try { return JSON.parse(row.v); } catch { return null; }
}
async function setSetting(env, k, v) {
  await env.DB.prepare("INSERT INTO pm_ai_settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(k, JSON.stringify(v)).run();
}

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function cryptoKey(env) {
  const secret = String(env.TASK_HANDOFF_SECRET || "");
  if (secret.length < 16) throw new Error("TASK_HANDOFF_SECRET is not set");
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode("fiqstudio-ai-team"), info: enc.encode("anthropic-api-key") },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}
async function encryptKey(env, apiKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cryptoKey(env), enc.encode(apiKey));
  return b64(iv) + "." + b64(ct);
}
async function decryptKey(env, blob) {
  const [iv, ct] = String(blob || "").split(".");
  if (!iv || !ct) return "";
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await cryptoKey(env), unb64(ct));
  return new TextDecoder().decode(pt);
}

// ---------- Docs helpers (same storage as the Task Manager) ----------
async function readAll(env, collection) {
  const { results } = await env.DB.prepare("SELECT id, data FROM pm_docs WHERE collection = ?").bind(collection).all();
  const out = [];
  for (const r of results || []) { try { out.push({ ...JSON.parse(r.data), id: r.id }); } catch {} }
  return out;
}
async function saveDoc(env, collection, id, doc) {
  const copy = { ...doc };
  delete copy.id;
  await env.DB.prepare(
    `INSERT INTO pm_docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`
  ).bind(collection, id, JSON.stringify(copy), new Date().toISOString()).run();
}
const klToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const newTaskId = () => "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- Website check for the QA & SEO agent ----------
function pickUrl(task, client) {
  const fromTitle = String(task.title || "").match(/https?:\/\/[^\s)]+/i);
  const raw = fromTitle ? fromTitle[0] : String((client && client.website) || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : "https://" + raw);
    return /^https?:$/.test(u.protocol) ? u.href : "";
  } catch { return ""; }
}
async function siteReport(url) {
  if (!url) return "No website address was found on the task or its client. Ask Fiq for the URL.";
  const t0 = Date.now();
  let res, html = "";
  try {
    res = await fetch(url, { redirect: "follow", headers: { "user-agent": "FIQSTUDIO-QA/1.0 (+site check)" }, signal: AbortSignal.timeout(15000) });
    html = (await res.text()).slice(0, 400000);
  } catch (e) {
    return `Fetching ${url} failed: ${String(e && e.message || e).slice(0, 200)}. The site may be down.`;
  }
  const ms = Date.now() - t0;
  const pick = (re) => { const m = html.match(re); return m ? m[1].replace(/\s+/g, " ").trim().slice(0, 300) : ""; };
  const all = (re) => [...html.matchAll(re)].map(m => m[1].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map(m => m[0]);
  const links = [...html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)].map(m => m[1]);
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  return [
    `URL: ${url}`,
    `Final URL: ${res.url}`,
    `HTTP status: ${res.status}`,
    `Load time (HTML only): ${ms} ms`,
    `HTML size: ${Math.round(html.length / 1024)} KB`,
    `Title: ${pick(/<title[^>]*>([\s\S]*?)<\/title>/i) || "(missing)"}`,
    `Meta description: ${pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i) || "(missing)"}`,
    `Viewport meta: ${/<meta[^>]+name=["']viewport["']/i.test(html) ? "present" : "missing"}`,
    `Language attribute: ${pick(/<html[^>]+lang=["']([^"']+)/i) || "(missing)"}`,
    `Open Graph image: ${/property=["']og:image["']/i.test(html) ? "present" : "missing"}`,
    `H1: ${JSON.stringify(all(/<h1[^>]*>([\s\S]*?)<\/h1>/gi).slice(0, 5))}`,
    `H2: ${JSON.stringify(all(/<h2[^>]*>([\s\S]*?)<\/h2>/gi).slice(0, 12))}`,
    `Images: ${imgs.length}, without alt: ${imgs.filter(i => !/\balt=["'][^"']+["']/i.test(i)).length}`,
    `Links: ${links.length} (${links.filter(l => /^https?:/i.test(l) && !l.includes(new URL(res.url).hostname)).length} external)`,
    `Visible text (first 5000 characters):\n${text.slice(0, 5000)}`
  ].join("\n");
}

// ---------- One agent run ----------
async function runAgent(client, agentName, task, ctx) {
  const agent = AI_AGENTS[agentName];
  const parts = [
    `Today (Malaysia): ${ctx.today}`,
    `You are ${agentName}, the AI ${agent.role} of the team`,
    "",
    "TASK",
    JSON.stringify({ title: task.title, priority: task.priority, due: task.due, notes: task.notes || task.description || "", previousAnswerFromFiq: task.aiAnswer || "" }, null, 2)
  ];
  if (ctx.project) parts.push("", "PROJECT", JSON.stringify({ name: ctx.project.name, stage: ctx.project.stage, progress: ctx.project.progress, deadline: ctx.project.deadline || ctx.project.due || "" }, null, 2));
  if (ctx.client) parts.push("", "CLIENT", JSON.stringify({ name: ctx.client.name, industry: ctx.client.industry, contact: ctx.client.contact, website: ctx.client.website }, null, 2));
  if (ctx.projectTasks.length) parts.push("", "OTHER TASKS IN THIS PROJECT", ctx.projectTasks.map(t => `- [${t.status || "todo"}] ${t.title} (${t.assignee || "Fiq"}, due ${t.due || "-"})`).join("\n"));
  if (ctx.site) parts.push("", "WEBSITE CHECK (made by the system just now)", ctx.site);

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
    system: [{ type: "text", text: SYSTEM_BASE + "\n\n" + agent.brief, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: parts.join("\n") }]
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined this task" + (response.stop_details && response.stop_details.category ? ` (${response.stop_details.category})` : ""));
  if (response.stop_reason === "max_tokens") throw new Error("The answer was too long and was cut off");
  const text = response.content.filter(b => b.type === "text").map(b => b.text).join("");
  let out;
  try { out = JSON.parse(text); } catch { throw new Error("Claude returned an answer that could not be read"); }
  return { out, usage: response.usage || {} };
}

// ---------- Queue processing ----------
export async function processAiQueue(env, { limit = MAX_PER_RUN } = {}) {
  await ensureAiTables(env);
  const cfg = (await getSetting(env, "cfg")) || {};
  if (!cfg.enabled || !cfg.key) return { ran: 0, reason: cfg.key ? "paused" : "no_key" };
  const apiKey = await decryptKey(env, cfg.key);
  // ANTHROPIC_BASE_URL is only for local testing against a mock server.
  const client = new Anthropic({ apiKey, maxRetries: 2, baseURL: env.ANTHROPIC_BASE_URL || undefined });

  const [tasks, projects, clients] = await Promise.all([readAll(env, "tasks"), readAll(env, "projects"), readAll(env, "clients")]);
  const nowMs = Date.now();
  const queue = tasks.filter(t =>
    AGENT_NAMES.includes(t.assignee) &&
    (t.status === "todo" || !t.status || (t.status === "prog" && t.aiLockedAt && nowMs - Date.parse(t.aiLockedAt) > LOCK_MINUTES * 60e3)) &&
    (t.aiAttempts || 0) < MAX_ATTEMPTS
  ).sort((a, b) => ({ High: 0, Medium: 1, Low: 2 }[a.priority] ?? 1) - ({ High: 0, Medium: 1, Low: 2 }[b.priority] ?? 1) || String(a.due || "").localeCompare(String(b.due || "")))
    .slice(0, limit);

  let ran = 0;
  for (const task of queue) {
    const agentName = task.assignee;
    // Lock the task so a parallel run does not pick it up.
    task.status = "prog";
    task.aiLockedAt = new Date().toISOString();
    task.aiAttempts = (task.aiAttempts || 0) + 1;
    task.updatedBy = agentName;
    await saveDoc(env, "tasks", task.id, task);

    const project = projects.find(p => p.id === task.projectId) || null;
    const client_ = project ? clients.find(c => c.id === project.clientId) || null : null;
    const ctx = {
      today: klToday(),
      project, client: client_,
      projectTasks: project ? tasks.filter(t => t.projectId === project.id && t.id !== task.id).slice(0, 40) : [],
      site: AI_AGENTS[agentName].checksSite ? await siteReport(pickUrl(task, client_)) : ""
    };
    try {
      const { out, usage } = await runAgent(client, agentName, task, ctx);
      task.aiOutput = String(out.output || "").slice(0, 40000);
      task.aiSummary = String(out.summary || "").slice(0, 600);
      task.aiQuestion = out.needsInfo ? String(out.question || "").slice(0, 1000) : "";
      task.aiAt = new Date().toISOString();
      task.aiError = "";
      task.status = out.needsInfo ? "hold" : "rev";
      delete task.aiLockedAt;
      await saveDoc(env, "tasks", task.id, task);

      const created = [];
      for (const nt of (Array.isArray(out.newTasks) ? out.newTasks : []).slice(0, 8)) {
        const title = String(nt.title || "").trim().slice(0, 200);
        if (!title) continue;
        const id = newTaskId();
        await saveDoc(env, "tasks", id, {
          title, projectId: task.projectId || "", status: "todo",
          priority: ["High", "Medium", "Low"].includes(nt.priority) ? nt.priority : "Medium",
          assignee: ASSIGNEES.includes(nt.assignee) ? nt.assignee : "Fiq",
          due: addDays(ctx.today, Math.max(0, Math.min(90, Number(nt.dueInDays) || 3))),
          createdBy: agentName, updatedBy: agentName, aiParent: task.id
        });
        created.push(title);
      }
      await env.DB.prepare("INSERT INTO pm_ai_runs (agent, task_id, title, result, detail, tokens_in, tokens_out, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(agentName, task.id, String(task.title || "").slice(0, 200), out.needsInfo ? "needs_info" : "done",
          (task.aiSummary + (created.length ? ` · Added ${created.length} task${created.length > 1 ? "s" : ""}` : "")).slice(0, 800),
          (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0), usage.output_tokens || 0, new Date().toISOString()).run();
      ran++;
    } catch (e) {
      let msg = e instanceof Anthropic.AuthenticationError ? "The Anthropic API key was rejected. Enter a new key on the AI Team page."
        : e instanceof Anthropic.RateLimitError ? "Anthropic rate limit reached. It will try again later."
        : e instanceof Anthropic.APIError ? `Anthropic API error ${e.status || ""}`.trim()
        : String(e && e.message || e).slice(0, 300);
      const giveUp = task.aiAttempts >= MAX_ATTEMPTS || e instanceof Anthropic.AuthenticationError;
      task.status = giveUp ? "hold" : "todo";
      task.aiError = msg;
      delete task.aiLockedAt;
      await saveDoc(env, "tasks", task.id, task);
      await env.DB.prepare("INSERT INTO pm_ai_runs (agent, task_id, title, result, detail, created_at) VALUES (?, ?, ?, 'error', ?, ?)")
        .bind(agentName, task.id, String(task.title || "").slice(0, 200), msg, new Date().toISOString()).run();
      if (e instanceof Anthropic.AuthenticationError) break;
    }
  }
  await setSetting(env, "lastRun", { at: new Date().toISOString(), ran, waiting: Math.max(0, queue.length - ran) });
  await env.DB.prepare("DELETE FROM pm_ai_runs WHERE id NOT IN (SELECT id FROM pm_ai_runs ORDER BY id DESC LIMIT 200)").run();
  return { ran };
}

// ---------- HTTP routes (/api/ai/*), called after sign-in ----------
export async function aiRoutes(request, env, path, user, ctx, json, readBody) {
  await ensureAiTables(env);
  const method = request.method.toUpperCase();
  const owner = user.role === "owner";

  if (path === "/api/ai/status" && method === "GET") {
    const cfg = (await getSetting(env, "cfg")) || {};
    const lastRun = await getSetting(env, "lastRun");
    const { results } = await env.DB.prepare("SELECT agent, task_id, title, result, detail, tokens_in, tokens_out, created_at FROM pm_ai_runs ORDER BY id DESC LIMIT 30").all();
    const month = new Date().toISOString().slice(0, 7);
    const use = await env.DB.prepare("SELECT COUNT(*) AS runs, COALESCE(SUM(tokens_in),0) AS tin, COALESCE(SUM(tokens_out),0) AS tout FROM pm_ai_runs WHERE created_at LIKE ? AND result != 'error'").bind(month + "%").first();
    return json({
      agents: Object.entries(AI_AGENTS).map(([name, a]) => ({ name, role: a.role })),
      model: MODEL, configured: !!cfg.key, enabled: !!cfg.enabled, last4: cfg.last4 || "",
      lastRun, runs: results || [],
      month: { runs: use?.runs || 0, tokensIn: use?.tin || 0, tokensOut: use?.tout || 0 },
      canManage: owner
    });
  }
  if (path === "/api/ai/config" && method === "POST") {
    if (!owner) return json({ error: "Only the owner can change the AI team" }, 403);
    const b = await readBody(request, 4000);
    if (!b) return json({ error: "Invalid request" }, 400);
    const cfg = (await getSetting(env, "cfg")) || {};
    if (typeof b.apiKey === "string" && b.apiKey.trim()) {
      const k = b.apiKey.trim();
      if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k)) return json({ error: "That does not look like an Anthropic API key (it starts with sk-ant-)" }, 400);
      cfg.key = await encryptKey(env, k);
      cfg.last4 = k.slice(-4);
      if (b.enabled === undefined) cfg.enabled = true;
    }
    if (b.removeKey === true) { delete cfg.key; delete cfg.last4; cfg.enabled = false; }
    if (typeof b.enabled === "boolean") cfg.enabled = b.enabled && !!cfg.key;
    await setSetting(env, "cfg", cfg);
    return json({ ok: true, configured: !!cfg.key, enabled: !!cfg.enabled, last4: cfg.last4 || "" });
  }
  if (path === "/api/ai/run" && method === "POST") {
    if (!owner && user.role !== "manager") return json({ error: "Only the owner or a manager can start the AI team" }, 403);
    ctx.waitUntil(processAiQueue(env).catch(() => {}));
    return json({ ok: true, started: true });
  }
  return json({ error: "Not found" }, 404);
}
