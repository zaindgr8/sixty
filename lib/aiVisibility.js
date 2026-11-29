// AI Visibility Check: does Google's AI (Gemini with Google Search) name a business when buyers ask
// for what it sells? Also checks the site for the basics AI search engines read.
// Used by /api/ai-visibility. Server-side only.
import dns from "node:dns/promises";
import net from "node:net";

const UA = "Mozilla/5.0 (compatible; DevMateVisibilityCheck/1.0; +https://devmatesolutions.com/ai-visibility-check)";
const MAX_HTML = 1_500_000;
// gemini-3-flash-preview answers a grounded question in about 12s; 3.8-flash takes about 30s.
const PRIMARY_MODEL = process.env.AI_VISIBILITY_MODEL || "gemini-3-flash-preview";
const FALLBACK_MODEL = process.env.AI_VISIBILITY_FALLBACK_MODEL || "gemini-3.8-flash";
const QUERY_COUNT = 6;

// AI crawlers whose access we report on, grouped by what they power.
const AI_BOTS = [
  { agent: "GPTBot", label: "OpenAI (GPTBot)" },
  { agent: "OAI-SearchBot", label: "ChatGPT search" },
  { agent: "ClaudeBot", label: "Anthropic (ClaudeBot)" },
  { agent: "PerplexityBot", label: "Perplexity" },
  { agent: "Google-Extended", label: "Google Gemini" },
];

// ---------- URL safety ----------

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}

export function normaliseWebsite(input) {
  let raw = String(input || "").trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || net.isIP(host) || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") return null;
  return { origin: `${url.protocol}//${host}`, host, domain: host.replace(/^www\./, "") };
}

// True when the domain exists and points to a public address (not a typo, not an internal host).
export async function isPublicHost(host) {
  try { await assertPublicHost(host); return true; } catch { return false; }
}

async function assertPublicHost(host) {
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("blocked_host");
}

// Fetch a public URL, following up to 3 redirects, re-checking each hop's host.
async function safeFetch(url, { timeout = 6000, maxBytes = MAX_HTML } = {}) {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(current);
    if (!/^https?:$/.test(u.protocol)) throw new Error("bad_protocol");
    await assertPublicHost(u.hostname);
    const res = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": UA, Accept: "text/html,text/plain,application/xml;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location"), current).toString();
      continue;
    }
    const reader = res.body?.getReader();
    let size = 0;
    const chunks = [];
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        chunks.push(value);
        if (size > maxBytes) { await reader.cancel(); break; }
      }
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    return { status: res.status, url: current, text, type: res.headers.get("content-type") || "" };
  }
  throw new Error("too_many_redirects");
}

// ---------- On-site checks ----------

const decode = (s) => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const stripTags = (s) => decode(String(s || "").replace(/<[^>]+>/g, " "));

function metaContent(html, attr, name) {
  const re = new RegExp(`<meta[^>]+${attr}=["']${name}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  return tag ? decode(tag.match(/content=["']([^"']*)["']/i)?.[1]) : "";
}

const ORG_TYPES = ["Organization", "LocalBusiness", "ProfessionalService", "Corporation", "Store", "Restaurant", "RealEstateAgent", "Hotel", "MedicalBusiness", "Dentist"];

function schemaTypes(html, names = []) {
  const types = new Set();
  const blocks = html.match(/<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const t = node["@type"];
    const list = Array.isArray(t) ? t : t ? [t] : [];
    list.forEach((x) => types.add(String(x)));
    if (list.some((x) => ORG_TYPES.includes(x)) && typeof node.name === "string") names.push(node.name);
    Object.values(node).forEach(walk);
  };
  for (const b of blocks) {
    try { walk(JSON.parse(b.replace(/^<script[^>]*>|<\/script>$/gi, ""))); } catch { /* invalid JSON-LD */ }
  }
  return [...types];
}

// Which of the AI bots robots.txt blocks from the whole site.
function blockedBots(robots) {
  const groups = [];
  let current = null;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "user-agent") {
      if (!current || current.rules.length) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(m[2].trim().toLowerCase());
    } else if (current && (key === "disallow" || key === "allow")) {
      current.rules.push({ key, path: m[2].trim() });
    }
  }
  const blocksAll = (g) => g.rules.some((r) => r.key === "disallow" && r.path === "/") && !g.rules.some((r) => r.key === "allow" && r.path === "/");
  return AI_BOTS.filter(({ agent }) => {
    const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
    const group = own.length ? own : groups.filter((g) => g.agents.includes("*"));
    return group.some(blocksAll);
  });
}

export async function auditSite(site) {
  const out = { reachable: false, names: [], title: "", description: "", h1: [], lang: "", canonical: "", ogTitle: "", ogImage: "", schema: [], llmsTxt: false, sitemap: false, robots: false, blockedBots: [], https: site.origin.startsWith("https"), text: "" };
  const [home, robots, llms] = await Promise.allSettled([
    safeFetch(`${site.origin}/`),
    safeFetch(`${site.origin}/robots.txt`, { timeout: 4000, maxBytes: 200_000 }),
    safeFetch(`${site.origin}/llms.txt`, { timeout: 4000, maxBytes: 200_000 }),
  ]);

  if (home.status === "fulfilled" && home.value.status < 400) {
    const html = home.value.text;
    out.reachable = true;
    out.https = home.value.url.startsWith("https");
    out.title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]).slice(0, 200);
    out.description = (metaContent(html, "name", "description") || metaContent(html, "property", "og:description")).slice(0, 300);
    out.h1 = (html.match(/<h1[^>]*>[\s\S]*?<\/h1>/gi) || []).map(stripTags).filter(Boolean).slice(0, 5);
    out.lang = html.match(/<html[^>]+lang=["']([^"']+)["']/i)?.[1] || "";
    out.canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0]?.match(/href=["']([^"']+)["']/i)?.[1] || "";
    out.ogTitle = metaContent(html, "property", "og:title");
    out.ogImage = metaContent(html, "property", "og:image");
    out.schema = schemaTypes(html, out.names);
    out.siteName = metaContent(html, "property", "og:site_name").slice(0, 50);
    out.names.unshift(out.siteName);
    out.names = out.names.map((n) => decode(n)).filter((n) => n && n.length <= 50);
    out.titleParts = out.title.split(/\s[|\-–—·]\s|:\s/).map((n) => n.trim()).filter((n) => n && n.length <= 50);
    const body = html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ");
    out.text = stripTags(body).slice(0, 3000);
  }
  if (robots.status === "fulfilled" && robots.value.status < 400 && !/<html/i.test(robots.value.text)) {
    out.robots = true;
    out.blockedBots = blockedBots(robots.value.text).map((b) => b.label);
    out.sitemap = /^\s*sitemap\s*:/im.test(robots.value.text);
  }
  if (!out.sitemap) {
    const sm = await safeFetch(`${site.origin}/sitemap.xml`, { timeout: 3000, maxBytes: 100_000 }).catch(() => null);
    out.sitemap = !!sm && sm.status < 400 && /<(urlset|sitemapindex)/i.test(sm.text);
  }
  out.llmsTxt = llms.status === "fulfilled" && llms.value.status < 400 && !/<html/i.test(llms.value.text) && llms.value.text.trim().length > 20;
  return out;
}

// The readiness checklist shown in the report, each with a fix when it fails.
// `pass: null` means we couldn't check it (homepage blocked us); those are left out of the score.
export function readinessChecks(a) {
  const has = (...types) => a.schema.some((t) => types.includes(t));
  const html = (v) => (a.reachable ? v : null);
  return [
    { id: "reachable", label: "AI crawlers can load your homepage", pass: a.reachable, fix: "Your homepage did not load for us. If AI crawlers can't load it either, they can't recommend you. Check hosting, firewalls and bot protection." },
    { id: "bots", label: "robots.txt lets AI search bots in", pass: a.blockedBots.length === 0, detail: a.blockedBots.length ? `Blocked: ${a.blockedBots.join(", ")}` : "", fix: `Your robots.txt blocks ${a.blockedBots.join(", ") || "AI bots"}. Unblock the AI search bots so they can read and cite your site.` },
    { id: "org-schema", label: "Organization or LocalBusiness schema", pass: html(has(...ORG_TYPES)), fix: "Add Organization or LocalBusiness JSON-LD with your name, address, phone, services and social profiles. It tells AI exactly who you are." },
    { id: "faq-schema", label: "FAQ or Service schema", pass: html(has("FAQPage", "Service", "Product", "Offer")), fix: "Add FAQPage or Service schema that answers the questions buyers ask. AI answers often pull from clear question-and-answer content." },
    { id: "title", label: "Clear title and meta description", pass: html(a.title.length >= 15 && a.description.length >= 50), fix: "Write a title and meta description that say what you do and where, for example \"AI Call Assistants in Dubai | Brand\"." },
    { id: "h1", label: "One clear H1 heading", pass: html(a.h1.length === 1), detail: a.h1.length > 1 ? `${a.h1.length} H1 headings found` : "", fix: a.h1.length ? "Use a single H1 that states what you do and for whom." : "Add one H1 heading that states what you do and for whom." },
    { id: "canonical", label: "Canonical URL set", pass: html(!!a.canonical), fix: "Add a canonical link tag so AI and search engines know which URL is the real one." },
    { id: "og", label: "Open Graph tags for sharing", pass: html(!!a.ogTitle && !!a.ogImage), fix: "Add og:title and og:image tags so links to your site show a proper title and image." },
    { id: "llms", label: "llms.txt file", pass: a.llmsTxt, fix: "Publish /llms.txt: a short plain-text summary of who you are, what you offer and your key pages, written for AI." },
    { id: "sitemap", label: "XML sitemap", pass: a.sitemap, fix: "Publish an XML sitemap and list it in robots.txt so crawlers find every important page." },
    { id: "https", label: "Served over HTTPS", pass: a.https, fix: "Serve the site over HTTPS. AI and search engines favour secure sites." },
  ];
}

// ---------- Gemini ----------

// Falls back to the second model only on a quick API error (quota, model gone), never on a timeout.
// Worst case per check: homepage 6s + questions 12s + search 25s + extraction 10s, under the 60s limit.
async function gemini(body, { timeout = 12_000 } = {}) {
  const key = process.env.GEMINI_VISIBILITY_KEY || process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI key is not set");
  let lastErr;
  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeout),
        body: JSON.stringify(body),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${model} ${r.status} ${String(out.error?.message || "").slice(0, 160)}`);
      return out.candidates?.[0] || {};
    } catch (err) {
      lastErr = err;
      if (err.name === "TimeoutError" || err.name === "AbortError") break;
    }
  }
  throw lastErr;
}

const textOf = (candidate) => (candidate.content?.parts || []).map((p) => p.text || "").join("").trim();

async function geminiJson(prompt, schema, system, timeout = 12_000) {
  const c = await gemini({
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.4 },
  }, { timeout });
  return JSON.parse(textOf(c) || "null");
}

export async function buyerQueries({ brand, industry, city, audit }) {
  const site = [audit.title, audit.description, audit.h1.join(" | "), audit.text.slice(0, 1200)].filter(Boolean).join("\n");
  const out = await geminiJson(
    `Business: ${brand}\nIndustry or service: ${industry}\nCity or market: ${city}\nWhat their website says:\n${site || "(site could not be read)"}\n\nWrite ${QUERY_COUNT} different questions a real buyer in ${city} would type into ChatGPT or Gemini when looking for a business like this one. Mix: "best/top" lists, a specific service need, a comparison or "who should I hire", a price or "how much" question, and a problem-led question. Never include the business's own name. Keep each under 15 words.`,
    { type: "OBJECT", properties: { queries: { type: "ARRAY", items: { type: "STRING" } } }, required: ["queries"] },
    "You write realistic search questions that buyers ask AI assistants. Plain, natural wording."
  );
  const nameRe = new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return (out?.queries || []).map((q) => String(q).trim()).filter((q) => q && !nameRe.test(q)).slice(0, QUERY_COUNT);
}

const domainOf = (s) => String(s || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

async function askWithSearch(query, city) {
  try {
    const c = await gemini({
      contents: [{ role: "user", parts: [{ text: `${query}\n(I am in ${city}. Name specific businesses where you can.)` }] }],
      tools: [{ google_search: {} }],
    }, { timeout: 25_000 });
    const sources = [];
    for (const ch of c.groundingMetadata?.groundingChunks || []) {
      const d = domainOf(ch.web?.title || ch.web?.uri);
      if (d && !d.includes("vertexaisearch") && !sources.includes(d)) sources.push(d);
    }
    return { query, answer: textOf(c).slice(0, 6000), sources };
  } catch (err) {
    console.error("AI visibility query failed:", err.message);
    return { query, answer: "", sources: [], failed: true };
  }
}

// Read one answer and pull out who was recommended, and where the brand appears.
async function extractMentions(result, brand, domain) {
  if (!result.answer) return {};
  const prompt = `Brand to look for: "${brand}" (website ${domain}).\n\nQuestion: ${result.query}\nAI answer:\n${result.answer.slice(0, 4000)}\n\nDid the answer name the brand (allow small spelling differences, ignore unrelated businesses with similar names)? If yes, give its position among the businesses recommended (1 = first), else 0. List the other businesses it recommended, in order, up to 8, using business names only.`;
  try {
    return (await geminiJson(prompt, {
      type: "OBJECT",
      properties: {
        mentioned: { type: "BOOLEAN" },
        position: { type: "INTEGER" },
        competitors: { type: "ARRAY", items: { type: "STRING" } },
      },
      required: ["mentioned", "position", "competitors"],
    }, "You analyse AI assistant answers for a brand visibility report. Be literal: only report what the answer actually says.", 10_000)) || {};
  } catch (err) {
    console.error("Mention extraction failed:", err.message);
    return {};
  }
}

export async function runVisibility({ brand, domain, industry, city, audit }) {
  const queries = await buyerQueries({ brand, industry, city, audit });
  if (!queries.length) throw new Error("no_queries");
  // Each question is answered, then read, independently, so the slowest one sets the pace.
  const results = await Promise.all(queries.map(async (q) => {
    const r = await askWithSearch(q, city);
    return { ...r, x: await extractMentions(r, brand, domain) };
  }));

  const brandRe = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b|${domain.replace(/\./g, "\\.")}`, "i");
  const rows = results.map((r) => {
    const x = r.x || {};
    const named = !!r.answer && (brandRe.test(r.answer) || !!x.mentioned);
    const cited = r.sources.some((s) => s === domain || s.endsWith(`.${domain}`));
    const ownName = brand.toLowerCase();
    const competitors = (x.competitors || []).map((c) => String(c).trim()).filter((c) => c && !c.toLowerCase().includes(ownName)).slice(0, 8);
    return { query: r.query, failed: !!r.failed, mentioned: named, position: named && x.position > 0 ? x.position : null, cited, competitors, sources: r.sources.slice(0, 8) };
  });

  const tally = (list) => {
    const m = new Map();
    list.forEach((name) => { const key = name.toLowerCase(); const e = m.get(key) || { name, count: 0 }; e.count++; m.set(key, e); });
    return [...m.values()].sort((a, b) => b.count - a.count);
  };
  return {
    queries: rows,
    competitors: tally(rows.flatMap((r) => r.competitors)).slice(0, 10),
    sources: tally(rows.flatMap((r) => r.sources)).filter((s) => s.name !== domain).slice(0, 10),
  };
}

// ---------- Scoring ----------

export function scoreReport(visibility, checks) {
  const ran = visibility.queries.filter((q) => !q.failed);
  const n = ran.length || 1;
  const mentioned = ran.filter((q) => q.mentioned).length;
  const cited = ran.filter((q) => q.cited).length;
  const aiScore = Math.round((mentioned / n) * 75 + (cited / n) * 25);
  const known = checks.filter((c) => c.pass !== null);
  const readiness = Math.round((known.filter((c) => c.pass).length / (known.length || 1)) * 100);
  return { overall: Math.round(aiScore * 0.7 + readiness * 0.3), aiScore, readiness, mentioned, cited, total: ran.length };
}

export function topFixes(visibility, checks, scores, { brand, city, industry }) {
  const fixes = [];
  if (scores.mentioned < scores.total) {
    const top = visibility.competitors.slice(0, 3).map((c) => c.name);
    fixes.push({ title: `Get named for "${industry}" in ${city}`, body: `AI named ${brand} in ${scores.mentioned} of ${scores.total} answers.${top.length ? ` It recommended ${top.join(", ")} instead.` : ""} Publish pages that answer these exact questions, with your service, city, prices or price ranges, and proof such as reviews and case studies.` });
  }
  const src = visibility.sources.slice(0, 4).map((s) => s.name);
  if (src.length) fixes.push({ title: "Be present on the sources AI reads", body: `These answers drew on ${src.join(", ")}. Get listed, reviewed or featured on these sites, and keep your details the same everywhere.` });
  for (const c of checks.filter((x) => x.pass === false)) fixes.push({ title: c.label, body: c.fix });
  return fixes.slice(0, 6);
}

// The business name: a site name, schema name or title segment that matches the domain,
// else the domain itself ("acme-homes.ae" -> "Acme Homes").
export function brandFrom(audit, domain) {
  const label = domain.split(".")[0];
  const squash = (x) => x.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
  const key = squash(label);
  const declared = audit.names || [];
  const match = [...declared, ...(audit.titleParts || [])].find((n) => {
    const k = squash(n);
    return k.length >= 3 && (k === key || key.includes(k) || k.includes(key));
  });
  if (match) return match.trim();
  // Schema names can belong to the web agency that built the site, so only trust og:site_name here.
  if (audit.siteName) return audit.siteName.trim();
  return label.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
