'use client';
import React, { useEffect, useState } from 'react';

// Free AI Visibility Check, in Sixty's dark style. Calls POST /api/ai-visibility.
const FIELDS = [
  { name: 'website', label: 'Website', placeholder: 'yourcompany.com', type: 'text', autoComplete: 'url', maxLength: 200 },
  { name: 'brand', label: 'Business name (optional)', placeholder: "We'll read it from your site", type: 'text', autoComplete: 'organization', maxLength: 60 },
  { name: 'industry', label: 'What you sell', placeholder: 'e.g. real estate agency, dental clinic', type: 'text', autoComplete: 'off', maxLength: 60 },
  { name: 'city', label: 'City or market', placeholder: 'Dubai', type: 'text', autoComplete: 'address-level2', maxLength: 40 },
  { name: 'email', label: 'Work email', placeholder: 'name@company.com', type: 'email', autoComplete: 'email', maxLength: 120 },
  { name: 'contact', label: 'Phone with country code', placeholder: '+971 50 123 4567', type: 'tel', autoComplete: 'tel', maxLength: 24 },
];

const STEPS = ['Reading your website', 'Writing the questions your buyers ask', "Asking Google's AI, with live search", 'Checking who it recommends', 'Building your report'];

const FAQS = [
  { q: 'What is an AI visibility check?', a: "It shows whether AI assistants name your business when buyers ask for what you sell. We ask Google's Gemini, with live Google Search, the questions your buyers ask, then report whether you were named, who was named instead and which websites the answers drew on." },
  { q: 'Which AI does the check use?', a: 'Google Gemini with Google Search grounding. Other assistants such as ChatGPT and Perplexity use different sources, so their answers can differ.' },
  { q: 'Why do AI answers change?', a: 'AI answers are generated fresh each time and draw on live search results, so the businesses named can change between runs. Treat the report as a snapshot, and run it again after you make changes.' },
  { q: 'How do I get AI to recommend my business?', a: 'Be clear and consistent about who you are, what you offer and where, on your own site and on the sites AI reads: directories, review sites, news and industry lists. Answer buyers’ real questions on your pages, add structured data, and let AI search bots crawl your site.' },
  { q: 'What is llms.txt?', a: 'A short plain-text file at yoursite.com/llms.txt that summarises who you are, what you offer and your key pages, written for AI systems to read.' },
  { q: 'Is the check free?', a: 'Yes. We email you a copy of the questions and results, and our team may contact you to offer a full review.' },
];

function validate(form: Record<string, string>) {
  const errors: Record<string, string> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) errors.email = 'Enter a valid work email.';
  if (form.contact.replace(/\D/g, '').length < 8) errors.contact = 'Enter a phone number with country code.';
  if (!/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(form.website.trim())) errors.website = 'Enter your website, like yourcompany.com.';
  if (form.industry.trim().length < 3) errors.industry = 'Tell us what you sell, like "real estate agency".';
  return errors;
}

const scoreWord = (n: number) => (n >= 70 ? 'Strong' : n >= 40 ? 'Patchy' : 'Weak');

function ScoreRing({ value }: { value: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className={`vis-ring vis-ring--${scoreWord(value).toLowerCase()}`}>
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle cx="60" cy="60" r={r} className="vis-ring__track" />
        <circle cx="60" cy="60" r={r} className="vis-ring__bar" strokeDasharray={c} strokeDashoffset={c - (c * value) / 100} />
      </svg>
      <div className="vis-ring__label"><strong>{value}</strong><span>{scoreWord(value)}</span></div>
    </div>
  );
}

function Report({ report, onReset }: { report: any; onReset: () => void }) {
  const s = report.scores;
  const checkedAt = new Date(report.checkedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="vis-report" id="report">
      <div className="vis-summary">
        <ScoreRing value={s.overall} />
        <div>
          <p className="vis-eyebrow">AI visibility for {report.brand}</p>
          <h3>Google’s AI named {report.brand} in {s.mentioned} of {s.total} buyer questions.</h3>
          <p className="vis-muted">{report.domain} · {report.industry} · {report.city} · checked {checkedAt}. Based on answers from Google Gemini with live Google Search.</p>
        </div>
      </div>

      <div className="vis-stats">
        <div><strong>{s.mentioned}/{s.total}</strong><span>answers named you</span></div>
        <div><strong>{s.cited}/{s.total}</strong><span>answers cited your website</span></div>
        <div><strong>{s.readiness}</strong><span>AI readiness out of 100</span></div>
      </div>

      <section className="vis-block">
        <h4>What buyers asked, and what AI answered</h4>
        <div className="vis-table">
          <div className="vis-row vis-row--head"><span>Question</span><span>You</span><span>Recommended</span></div>
          {report.queries.map((q: any) => (
            <div className="vis-row" key={q.query}>
              <span className="vis-q">{q.query}</span>
              <span>
                {q.failed ? <em className="vis-pill">No answer</em> : q.mentioned ? <em className="vis-pill vis-pill--yes">Named{q.position && q.position <= 10 ? ` #${q.position}` : ''}</em> : <em className="vis-pill vis-pill--no">Not named</em>}
                {q.cited && <em className="vis-pill vis-pill--yes">Site cited</em>}
              </span>
              <span className="vis-muted">{q.competitors.slice(0, 4).join(', ') || 'None'}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="vis-two">
        <section className="vis-block">
          <h4>Who AI recommends instead</h4>
          {report.competitors.length ? (
            <ol className="vis-list">{report.competitors.slice(0, 8).map((c: any) => <li key={c.name}><span>{c.name}</span><em>{c.count} of {s.total}</em></li>)}</ol>
          ) : <p className="vis-muted">No other businesses were named.</p>}
        </section>
        <section className="vis-block">
          <h4>Websites the answers drew on</h4>
          {report.sources.length ? (
            <ol className="vis-list">{report.sources.slice(0, 8).map((c: any) => <li key={c.name}><span>{c.name}</span><em>{c.count} of {s.total}</em></li>)}</ol>
          ) : <p className="vis-muted">No sources were returned.</p>}
        </section>
      </div>

      <section className="vis-block">
        <h4>Your website’s AI readiness</h4>
        <ul className="vis-checks">
          {report.checks.map((c: any) => (
            <li key={c.id} className={c.pass === null ? 'is-unknown' : c.pass ? 'is-pass' : 'is-fail'}>
              <span className="vis-mark" aria-hidden="true">{c.pass === null ? '?' : c.pass ? '✓' : '×'}</span>
              <span>{c.label}{c.detail ? <small>{c.detail}</small> : null}{c.pass === null ? <small>Couldn’t check: your homepage blocked our request.</small> : null}</span>
              <span className="vis-sr">{c.pass === null ? 'Not checked' : c.pass ? 'Pass' : 'Fail'}</span>
            </li>
          ))}
        </ul>
      </section>

      {report.fixes.length > 0 && (
        <section className="vis-block">
          <h4>Your top fixes</h4>
          <ol className="vis-fixes">{report.fixes.map((f: any) => <li key={f.title}><strong>{f.title}</strong><p>{f.body}</p></li>)}</ol>
        </section>
      )}

      <div className="vis-cta">
        <div>
          <h4>Want AI to recommend you?</h4>
          <p>We’ll walk you through this report, check ChatGPT, Perplexity and Claude too, and show you what to fix first.</p>
        </div>
        <div className="vis-cta__actions">
          <a className="vis-btn" href="mailto:management@devmatesolutions.com?subject=AI%20visibility%20report">Book a free review →</a>
          <button type="button" className="vis-link" onClick={onReset}>Check another website</button>
        </div>
      </div>

      <p className="vis-note">AI answers are generated fresh each time and change over time, so treat this as a snapshot. This check uses Google Gemini with Google Search. ChatGPT, Perplexity and other assistants use different sources and may answer differently.</p>
    </div>
  );
}

export default function AiVisibilityCheck() {
  const [form, setForm] = useState({ website: '', brand: '', industry: '', city: 'Dubai', email: '', contact: '', company: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [step, setStep] = useState(0);
  const [report, setReport] = useState<any>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (phase !== 'running') return undefined;
    setStep(0);
    const id = setInterval(() => setStep((n) => Math.min(n + 1, STEPS.length - 1)), 5000);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    if (phase === 'running') document.getElementById('check')?.scrollIntoView({ block: 'start' });
    if (phase === 'done') document.getElementById('report')?.scrollIntoView({ block: 'start' });
  }, [phase]);

  const update = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((errs) => ({ ...errs, [name]: undefined }));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setNotice('');
    setPhase('running');
    try {
      const res = await fetch('/api/ai-visibility', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.errors) setErrors(data.errors);
        throw new Error(data.error || "We couldn't finish the check. Please try again.");
      }
      setReport(data);
      setPhase('done');
    } catch (err: any) {
      setNotice(err.message);
      setPhase('idle');
    }
  }

  function reset() {
    setReport(null);
    setPhase('idle');
    setForm((f) => ({ ...f, website: '', brand: '' }));
  }

  return (
    <div className="vis">
      <p className="vis-eyebrow">Free · takes about 30 seconds</p>
      <h2 className="vis-h2">Where does your website stand in AI search today?</h2>
      <p className="vis-lead">Buyers now ask AI who to hire. We ask Google’s AI the questions your buyers ask, with live search, and show whether it names you, who it names instead, and what to fix.</p>

      {phase === 'idle' && (
        <form className="vis-form" noValidate onSubmit={submit}>
          {FIELDS.map((f) => (
            <label key={f.name} className="vis-field">
              <span>{f.label}</span>
              <input type={f.type} name={f.name} autoComplete={f.autoComplete} placeholder={f.placeholder} maxLength={f.maxLength}
                value={(form as any)[f.name]} onChange={update} aria-invalid={!!errors[f.name]} />
              {errors[f.name] && <em>{errors[f.name]}</em>}
            </label>
          ))}
          <input type="text" name="company" value={form.company} onChange={update} tabIndex={-1} autoComplete="off" className="vis-hp" aria-hidden="true" />
          <div className="vis-form__foot">
            <button type="submit" className="vis-btn">Run my free check →</button>
          </div>
          <p className="vis-fine">We email the results to our team so we can follow up.</p>
        </form>
      )}

      {phase === 'running' && (
        <div className="vis-progress" role="status" aria-live="polite">
          <ol>{STEPS.map((label, i) => <li key={label} className={i < step ? 'is-done' : i === step ? 'is-active' : ''}>{i < step ? '✓' : i === step ? '…' : '○'} {label}</li>)}</ol>
          <p className="vis-fine">This usually takes 20 to 40 seconds. Please keep this page open.</p>
        </div>
      )}

      {notice && <p className="vis-notice" role="alert">{notice}</p>}

      {phase === 'done' && report && <Report report={report} onReset={reset} />}

      <details className="vis-faq">
        <summary>Questions about AI visibility</summary>
        {FAQS.map((f) => <div key={f.q} className="vis-faq__item"><strong>{f.q}</strong><p>{f.a}</p></div>)}
      </details>
    </div>
  );
}
