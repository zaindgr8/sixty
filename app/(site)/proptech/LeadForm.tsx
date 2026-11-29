'use client';
import React, { useState } from 'react';

// Demo request form. Submissions go to the team inbox; the visitor is told we will contact them soon.
const INTERESTS = ['Free AI check', 'Auto SEO', 'Photos to video', 'Auto listings', 'WhatsApp agent', 'AI voice calls'];
const TEAM_SIZES = ['1 to 5', '6 to 15', '16 to 50', '51 to 200', '200+'];

export default function LeadForm() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', company: '', role: '', website: '', market: '', teamSize: '', message: '', company_website: '' });
  const [interests, setInterests] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const update = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setErrors((x) => ({ ...x, [name]: undefined }));
  };

  const toggle = (label: string) => setInterests((list) => (list.includes(label) ? list.filter((x) => x !== label) : [...list, label]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setNotice('');
    setSending(true);
    try {
      const res = await fetch('/api/proptech-lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, interests }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.errors) setErrors(data.errors);
        throw new Error(data.error || "We couldn't send your request. Please try again.");
      }
      setDone(data.name || form.name);
    } catch (err: any) {
      setNotice(err.message);
    } finally {
      setSending(false);
    }
  }

  if (done) {
    return (
      <div className="lead-done" role="status">
        <p className="lead-eyebrow">Request received</p>
        <h3>Thanks, {done}. Our team will contact you soon.</h3>
        <p className="muted">We have your details and will reach out personally, usually within one working day.</p>
      </div>
    );
  }

  const field = (name: string, label: string, props: Record<string, any> = {}) => (
    <label className="lead-field">
      <span>{label}</span>
      <input name={name} value={(form as any)[name]} onChange={update} aria-invalid={!!errors[name]} {...props} />
      {errors[name] && <em>{errors[name]}</em>}
    </label>
  );

  return (
    <form className="lead-form" noValidate onSubmit={submit}>
      <div className="lead-grid">
        {field('name', 'Your name', { autoComplete: 'name', maxLength: 80 })}
        {field('email', 'Work email', { type: 'email', autoComplete: 'email', maxLength: 120 })}
        {field('phone', 'Phone with country code', { type: 'tel', autoComplete: 'tel', placeholder: '+971 50 123 4567', maxLength: 24 })}
        {field('company', 'Company name', { autoComplete: 'organization', maxLength: 100 })}
        {field('role', 'Your role', { placeholder: 'e.g. Head of Sales', maxLength: 80 })}
        {field('website', 'Company website', { placeholder: 'yourcompany.com', maxLength: 200 })}
        {field('market', 'City or market', { placeholder: 'Dubai', maxLength: 80 })}
        <label className="lead-field">
          <span>Team size</span>
          <select name="teamSize" value={form.teamSize} onChange={update}>
            <option value="">Select</option>
            {TEAM_SIZES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="lead-interests">
        <legend>What would you like to start with?</legend>
        <div className="lead-chips">
          {INTERESTS.map((i) => (
            <button type="button" key={i} className={`lead-chip${interests.includes(i) ? ' is-on' : ''}`} aria-pressed={interests.includes(i)} onClick={() => toggle(i)}>{i}</button>
          ))}
        </div>
      </fieldset>

      <label className="lead-field">
        <span>Anything we should know? (optional)</span>
        <textarea name="message" rows={3} value={form.message} onChange={update} maxLength={1000} />
      </label>

      <input type="text" name="company_website" value={form.company_website} onChange={update} tabIndex={-1} autoComplete="off" className="lead-hp" aria-hidden="true" />

      {notice && <p className="lead-notice" role="alert">{notice}</p>}
      <div className="lead-foot">
        <button type="submit" className="lead-btn" disabled={sending}>{sending ? 'Sending…' : 'Request a demo →'}</button>
        <p className="lead-fine">We use your details only to contact you about PropTech.</p>
      </div>
    </form>
  );
}
