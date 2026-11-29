import { NextResponse } from 'next/server';

// PropTech demo request: emails the lead to the team. Rate-limited per IP; the hidden `company_website` field catches bots.
export const maxDuration = 30;

const TEAM_INBOX = 'management@devmatesolutions.com';
const RATE_LIMIT = 10; // requests per IP per hour
const HOUR = 60 * 60 * 1000;
const hits = new Map<string, number[]>();

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function rateLimited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < HOUR);
  if (list.length >= RATE_LIMIT) return true;
  list.push(now);
  hits.set(ip, list);
  return false;
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  if (body.company_website) return NextResponse.json({ ok: true }); // honeypot: pretend success for bots

  const lead = {
    name: clean(body.name, 80),
    email: clean(body.email, 120),
    phone: clean(body.phone, 24),
    company: clean(body.company, 100),
    role: clean(body.role, 80),
    website: clean(body.website, 200),
    market: clean(body.market, 80),
    teamSize: clean(body.teamSize, 30),
    interests: Array.isArray(body.interests) ? body.interests.map((i: unknown) => clean(i, 40)).filter(Boolean).slice(0, 6) : [],
    message: clean(body.message, 1000),
  };

  const errors: Record<string, string> = {};
  if (lead.name.length < 2) errors.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lead.email)) errors.email = 'Enter a valid work email.';
  if (lead.phone.replace(/\D/g, '').length < 8) errors.phone = 'Enter a phone number with country code.';
  if (lead.company.length < 2) errors.company = 'Enter your company name.';
  if (Object.keys(errors).length) return NextResponse.json({ ok: false, error: Object.values(errors)[0], errors }, { status: 400 });

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return NextResponse.json({ ok: false, error: 'Too many requests. Please try again later.' }, { status: 429 });

  const key = process.env.RESEND_API_KEY;
  if (!key) return NextResponse.json({ ok: false, error: "We couldn't send your request right now. Please email management@devmatesolutions.com." }, { status: 503 });

  const rows: [string, string][] = [
    ['Name', lead.name], ['Work email', lead.email], ['Phone', lead.phone], ['Company', lead.company],
    ['Role', lead.role], ['Company website', lead.website], ['City or market', lead.market],
    ['Team size', lead.teamSize], ['Interested in', lead.interests.join(', ') || 'Not specified'],
    ['Message', lead.message || '—'],
  ];
  const html = `<h2>New PropTech demo request</h2><table cellpadding="6">${rows.map(([k, v]) => `<tr><td valign="top"><strong>${k}</strong></td><td>${esc(v)}</td></tr>`).join('')}</table>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.RESEND_FROM || 'PropTech <onboarding@resend.dev>',
        to: [TEAM_INBOX],
        reply_to: lead.email,
        subject: `PropTech demo request: ${lead.company} (${lead.name})`,
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}`);
  } catch (err: any) {
    console.error('PropTech lead email failed:', err.message);
    return NextResponse.json({ ok: false, error: "We couldn't send your request right now. Please try again." }, { status: 502 });
  }
  return NextResponse.json({ ok: true, name: lead.name });
}
