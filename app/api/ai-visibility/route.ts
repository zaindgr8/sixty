import { NextResponse } from 'next/server';
import { auditSite, brandFrom, isPublicHost, normaliseWebsite, readinessChecks, runVisibility, scoreReport, topFixes } from '@/lib/aiVisibility';

// Free AI Visibility Check: asks Gemini (with Google Search) the questions buyers ask and reports whether the
// business is named. Emails the lead to the team. Rate-limited per IP; the hidden `company` field catches bots.
export const maxDuration = 60;

const TEAM_INBOX = 'management@devmatesolutions.com';
const RATE_LIMIT = 4; // checks per IP per hour
const HOUR = 60 * 60 * 1000;
const hits = new Map<string, number[]>();
const cache = new Map<string, { at: number; report: any }>();
const CACHE_MS = 6 * HOUR;

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (s: unknown, max: number) => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function clientIp(req: Request) {
  return req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

function rateLimited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < HOUR);
  if (list.length >= RATE_LIMIT) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

function validContact(email: string, contact: string) {
  const errors: Record<string, string> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errors.email = 'Enter a valid work email.';
  if (contact.replace(/\D/g, '').length < 8) errors.contact = 'Enter a phone number with country code.';
  return errors;
}

async function emailTeam(lead: Record<string, string>, report: any) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  const s = report.scores;
  const rows: [string, string][] = [
    ['Email', lead.email], ['Contact number', lead.contact], ['Website', lead.website], ['Brand', lead.brand],
    ['Industry', lead.industry], ['City', lead.city], ['Overall score', `${s.overall}/100`],
    ['Named by AI', `${s.mentioned} of ${s.total} questions`], ['Site cited as a source', `${s.cited} of ${s.total} questions`],
    ['AI readiness', `${s.readiness}/100`],
    ['Recommended instead', report.competitors.slice(0, 5).map((c: any) => c.name).join(', ') || 'None found'],
  ];
  const queries = report.queries.map((q: any) => `<li>${esc(q.query)}: <strong>${q.mentioned ? 'named' : 'not named'}</strong></li>`).join('');
  const html = `<h2>New AI Visibility Check lead</h2><table cellpadding="6">${rows.map(([k, v]) => `<tr><td valign="top"><strong>${k}</strong></td><td>${esc(v)}</td></tr>`).join('')}</table><h3>Questions asked</h3><ul>${queries}</ul>`;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || 'PropTech <onboarding@resend.dev>',
        to: [TEAM_INBOX],
        reply_to: lead.email,
        subject: `AI Visibility Check: ${lead.brand} scored ${s.overall}/100`,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}`);
  } catch (err: any) {
    console.error('AI visibility lead email failed:', err.message);
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body.company) return NextResponse.json({ error: 'Please try again.' }, { status: 400 });

  const site = normaliseWebsite(body.website);
  const industry = clean(body.industry, 60);
  const city = clean(body.city, 40) || 'Dubai';
  const email = clean(body.email, 120);
  const contact = clean(body.contact, 24);

  const errors: Record<string, string> = validContact(email, contact);
  if (!site) errors.website = 'Enter your website, like yourcompany.com.';
  if (industry.length < 3) errors.industry = 'Tell us what you sell, like "real estate agency".';
  if (Object.keys(errors).length) return NextResponse.json({ error: Object.values(errors)[0], errors }, { status: 400 });
  if (!site) return NextResponse.json({ error: 'Enter your website.' }, { status: 400 });

  const ip = clientIp(req);
  if (rateLimited(ip)) return NextResponse.json({ error: 'You have run a few checks already. Please try again in an hour.' }, { status: 429 });
  if (!(await isPublicHost(site.host))) {
    return NextResponse.json({ error: "We couldn't find that website. Check the address and try again.", errors: { website: "We couldn't find that website. Check the address." } }, { status: 400 });
  }

  const cacheKey = `${site.domain}|${industry.toLowerCase()}|${city.toLowerCase()}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    await emailTeam({ email, contact, website: site.origin, brand: cached.report.brand, industry, city }, cached.report);
    return NextResponse.json(cached.report);
  }

  try {
    const audit = await auditSite(site).catch(() => null);
    const siteAudit: any = audit || { reachable: false, names: [], title: '', description: '', h1: [], schema: [], blockedBots: [], text: '', https: true };
    const brand = clean(body.brand, 60) || brandFrom(siteAudit, site.domain);
    const visibility = await runVisibility({ brand, domain: site.domain, industry, city, audit: siteAudit });
    const checks = readinessChecks({ canonical: '', ogTitle: '', ogImage: '', llmsTxt: false, sitemap: false, ...siteAudit });
    const scores = scoreReport(visibility, checks);
    if (!scores.total) throw new Error('all_queries_failed');

    const report = {
      brand, website: site.origin, domain: site.domain, industry, city,
      checkedAt: new Date().toISOString(),
      scores,
      queries: visibility.queries,
      competitors: visibility.competitors,
      sources: visibility.sources,
      checks: checks.map(({ id, label, pass, detail }: any) => ({ id, label, pass, detail: detail || '' })),
      fixes: topFixes(visibility, checks, scores, { brand, city, industry }),
    };
    cache.set(cacheKey, { at: Date.now(), report });
    await emailTeam({ email, contact, website: site.origin, brand, industry, city }, report);
    return NextResponse.json(report);
  } catch (err: any) {
    console.error('AI visibility check failed:', err.message);
    return NextResponse.json({ error: "We couldn't finish the check right now. Please try again in a minute." }, { status: 502 });
  }
}
