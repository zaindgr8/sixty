import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import AiVisibilityCheck from './AiVisibilityCheck';

// PropTech is a separate landing page in the same Next.js project. Its markup lives in /proptech.html.
export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'PropTech by DevMate | AI for Dubai Real Estate: Leads, Listings, Videos and SEO',
  description:
    'PropTech by DevMate: AI tools for real estate teams. Reply to every WhatsApp and phone enquiry in under 60 seconds, turn property photos into videos, write listings from your documents, and get a clear SEO plan for your website.',
  alternates: { canonical: '/proptech' },
  openGraph: {
    title: 'PropTech by DevMate: AI for Real Estate',
    description: 'Reply to every enquiry in 60 seconds, make property videos from photos, and publish listings from documents.',
    url: '/proptech',
  },
};

function loadPropTech() {
  const html = readFileSync(join(process.cwd(), 'proptech.html'), 'utf8');
  const body = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)?.[1] ?? '';
  const markup = body
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/href="\/proptech\.html"/g, 'href="/proptech"')
    .replace(/href="\/index\.html"/g, 'href="/"')
    .trim();
  return markup;
}

// The free AI visibility check sits right under the hero, so visitors see where their site stands first.
export default function PropTechPage() {
  const markup = loadPropTech();
  const cut = markup.indexOf('<section id="journey"');
  const head = cut > 0 ? markup.slice(0, cut) : markup;
  const rest = cut > 0 ? markup.slice(cut) : '';
  return (
    <>
      <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: head }} />
      <section id="check" className="sec">
        <div className="sec-in">
          <AiVisibilityCheck />
        </div>
      </section>
      <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: rest }} />
    </>
  );
}
