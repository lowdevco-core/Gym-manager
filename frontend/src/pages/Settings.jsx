import { FormSelect } from '@/components/FormSelect'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, toPaise } from '../api'
import { useAuth, useGymPath } from '../App'
import { refreshBranches, refreshNavCounts } from '../lib/gym'
import { ErrorText, PageHeader, useLoad } from '../ui'

function GymForm() {
  const { user, setUser } = useAuth()
  const g = user.gym
  const [form, setForm] = useState({ ...g, admission_fee: String(g.admission_fee / 100), referral_discount: String(g.referral_discount / 100) })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      // send only this form's fields so it can't overwrite what the Payments / Email sections saved
      const own = ['name', 'phone', 'address', 'gst_registered', 'gstin', 'gst_rate', 'max_reception_discount_pct', 'review_link']
      const body = Object.fromEntries(own.map((k) => [k, form[k]]))
      const gym = await api('gym/', { method: 'PATCH', body: { ...body, admission_fee: toPaise(form.admission_fee), referral_discount: toPaise(form.referral_discount) } })
      setUser({ ...user, gym })
      setMsg('Saved.')
      toast.success('Gym details saved')
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-2">
      <h2 className="font-semibold sm:col-span-2">Gym details</h2>
      <div><label className="label" htmlFor="gn">Gym name</label><input id="gn" className="input" required value={form.name} onChange={set('name')} /></div>
      <div><label className="label" htmlFor="gp">Gym phone</label><input id="gp" className="input" value={form.phone} onChange={set('phone')} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="ga">Address (printed on invoices)</label><textarea id="ga" rows="2" className="input" value={form.address} onChange={set('address')} /></div>
      <div><label className="label" htmlFor="gf">Admission fee ₹</label><input id="gf" type="number" min="0" className="input" value={form.admission_fee} onChange={set('admission_fee')} /></div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.gst_registered} onChange={set('gst_registered')} /> GST registered (issue tax invoices)</label>
      {form.gst_registered && (
        <>
          <div><label className="label" htmlFor="gg">GSTIN</label><input id="gg" className="input" maxLength="15" value={form.gstin} onChange={set('gstin')} /></div>
          <div><label className="label" htmlFor="gr">GST rate % (confirm with your CA)</label><input id="gr" type="number" step="0.01" className="input" value={form.gst_rate} onChange={set('gst_rate')} /></div>
        </>
      )}
      <div><label className="label" htmlFor="gd">Max discount for reception %</label><input id="gd" type="number" min="0" max="100" className="input" value={form.max_reception_discount_pct} onChange={set('max_reception_discount_pct')} /></div>
      <div><label className="label" htmlFor="grf">Referral discount ₹ (for both members)</label><input id="grf" type="number" min="0" className="input" value={form.referral_discount} onChange={set('referral_discount')} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="grl">Google review link (sent 30 days after joining)</label><input id="grl" type="url" className="input" placeholder="https://g.page/r/..." value={form.review_link} onChange={set('review_link')} /></div>
      <div className="sm:col-span-2">
        <span className="label">Lead form URL (for your website form, or Instagram/Facebook lead ads via n8n)</span>
        <code className="block break-all rounded bg-muted p-2 text-xs">POST {window.location.origin}/api/public/leads/{g.lead_token}/  {'{'}name, phone, email, source, interest{'}'}</code>
        <p className="mt-1 text-xs text-muted-foreground">Keep this URL private: anyone with it can add leads.</p>
      </div>
      <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
      <div className="flex items-center gap-3 sm:col-span-2"><button className="btn">Save</button><span className="text-sm text-emerald-700 dark:text-emerald-400">{msg}</span></div>
    </form>
  )
}

const MAIL_PRESETS = {
  Gmail: { smtp_host: 'smtp.gmail.com', smtp_port: 587, smtp_security: 'tls', help: 'Use a Google "App password" (Google Account → Security → 2-Step Verification → App passwords), not your normal password.' },
  'Zoho Mail': { smtp_host: 'smtp.zoho.in', smtp_port: 465, smtp_security: 'ssl', help: 'Use your Zoho password, or an app-specific password if 2FA is on.' },
  Outlook: { smtp_host: 'smtp-mail.outlook.com', smtp_port: 587, smtp_security: 'tls', help: 'Microsoft may require SMTP to be enabled for the mailbox in admin settings.' },
}

function WhatsAppForm() {
  const { user, setUser } = useAuth()
  const on = user.gym.whatsapp_click_to_send
  const [error, setError] = useState('')
  const toggle = async () => {
    setError('')
    try {
      const gym = await api('gym/', { method: 'PATCH', body: { whatsapp_click_to_send: !on } })
      setUser({ ...user, gym })
      refreshNavCounts()
      toast.success(`WhatsApp click-to-send turned ${gym.whatsapp_click_to_send ? 'on' : 'off'}`)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <div className="card space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">WhatsApp click-to-send</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Receipts, reminders and follow-ups also go to a <b>WhatsApp to send</b> list. Staff tap one button, WhatsApp opens with
            the message ready, and they press Send. It goes from your gym&apos;s own number and costs nothing. Bills go as a link the member can open and print.
          </p>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-medium">
          <input type="checkbox" role="switch" className="peer sr-only" checked={on} onChange={toggle} aria-label="WhatsApp click-to-send" />
          <span className="relative h-6 w-11 rounded-full bg-input transition-colors peer-checked:bg-primary peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-background after:shadow after:transition-transform peer-checked:after:translate-x-5" />
          {on ? 'On' : 'Off'}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Email keeps working alongside it. Member app sign-in links are only ever emailed.</p>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

function EmailForm() {
  const { user, setUser } = useAuth()
  const g = user.gym
  const [own, setOwn] = useState(Boolean(g.smtp_host))
  const [form, setForm] = useState({ email: g.email, owner_email: g.owner_email, smtp_host: g.smtp_host, smtp_port: g.smtp_port,
    smtp_security: g.smtp_security, smtp_user: g.smtp_user, smtp_password: '', smtp_from: g.smtp_from })
  const [help, setHelp] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [testTo, setTestTo] = useState(g.owner_email || '')
  const [testing, setTesting] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const preset = (name) => { const { help: h, ...p } = MAIL_PRESETS[name]; setForm({ ...form, ...p }); setHelp(h) }

  const save = async (e) => {
    e?.preventDefault()
    setError('')
    setMsg('')
    const body = own ? { ...form, smtp_port: +form.smtp_port } : { email: form.email, owner_email: form.owner_email, smtp_host: '' }
    try {
      const gym = await api('gym/', { method: 'PATCH', body })
      setUser({ ...user, gym })
      setForm({ ...form, smtp_password: '' })
      setMsg('Saved.')
      toast.success('Email settings saved')
      return true
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
      return false
    }
  }
  const test = async () => {
    setTesting(true)
    if (await save()) {
      try {
        const r = await api('gym/test-email/', { method: 'POST', body: { to: testTo } })
        setMsg(`Test email sent to ${r.to}. Check the inbox (and spam).`)
        toast.success(`Test email sent to ${r.to}`)
      } catch (err) {
        setError(err.message)
        toast.error(err.message)
      }
    }
    setTesting(false)
  }

  return (
    <form onSubmit={save} className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Email</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${g.smtp_host ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : g.platform_email_ready ? 'bg-muted text-muted-foreground' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'}`}>
          {g.smtp_host ? `Connected: ${g.smtp_host}` : g.platform_email_ready ? 'Platform email active' : 'SMTP not connected'}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">Receipts with the invoice, reminders, lead follow-ups and your reports all go out by email.</p>
      {!g.smtp_host && !g.platform_email_ready && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          Platform SMTP is not configured on this server. Select <b>Your own email account</b> below (e.g., Gmail + App Password) and click <b>Save email settings</b> to send real emails to members.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor="ge">Gym email (members&apos; replies come here)</label><input id="ge" type="email" className="input" value={form.email} onChange={set('email')} /></div>
        <div><label className="label" htmlFor="oe">Owner email (daily &amp; monthly reports)</label><input id="oe" type="email" className="input" value={form.owner_email} onChange={set('owner_email')} /></div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Send emails from</legend>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="mode" checked={!own} onChange={() => setOwn(false)} className="mt-1" />
          <span>Our address, with your gym&apos;s name as the sender. Replies go to your gym email. <span className="text-muted-foreground">No setup needed.</span></span></label>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="mode" checked={own} onChange={() => setOwn(true)} className="mt-1" />
          <span>Your own email account (Gmail, Zoho, Outlook…). Emails come from your address and show in its Sent folder.</span></label>
      </fieldset>

      {own && (
        <div className="space-y-3 rounded-md border border-border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted-foreground">Quick setup:</span>
            {Object.keys(MAIL_PRESETS).map((n) => <button type="button" key={n} className="btn-ghost px-3 py-1" onClick={() => preset(n)}>{n}</button>)}
          </div>
          {help && <p className="rounded bg-amber-500/15 p-2 text-xs text-amber-700 dark:text-amber-400">{help}</p>}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2"><label className="label" htmlFor="sh">Mail server (SMTP)</label><input id="sh" required className="input" placeholder="smtp.gmail.com" value={form.smtp_host} onChange={set('smtp_host')} /></div>
            <div><label className="label" htmlFor="sp">Port</label>
              <FormSelect id="sp" value={String(form.smtp_port)} onChange={(v) => setForm({ ...form, smtp_port: +v, smtp_security: v === '465' ? 'ssl' : 'tls' })}
                options={[['587', '587 (STARTTLS)'], ['465', '465 (SSL)'], ['25', '25'], ['2525', '2525']]} /></div>
            <div><label className="label" htmlFor="su">Username (usually your email)</label><input id="su" required className="input" autoComplete="off" value={form.smtp_user} onChange={set('smtp_user')} /></div>
            <div><label className="label" htmlFor="spw">Password / app password</label><input id="spw" type="password" autoComplete="new-password" required={!g.smtp_password_set} className="input" placeholder={g.smtp_password_set ? 'Saved (leave blank to keep)' : ''} value={form.smtp_password} onChange={set('smtp_password')} /></div>
            <div><label className="label" htmlFor="sf">From address (optional)</label><input id="sf" type="email" className="input" placeholder={form.smtp_user} value={form.smtp_from} onChange={set('smtp_from')} /></div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <button className="btn">Save email settings</button>
        <div className="flex items-end gap-2">
          <div><label className="label" htmlFor="tt">Send a test to</label><input id="tt" type="email" className="input" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></div>
          <button type="button" className="btn-ghost" disabled={testing || !testTo} onClick={test}>{testing ? 'Sending…' : 'Save & send test'}</button>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      {msg && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{msg}</p>}
    </form>
  )
}

function PaymentsForm() {
  const { user, setUser } = useAuth()
  const g = user.gym
  const [form, setForm] = useState({ upi_id: g.upi_id, razorpay_key_id: g.razorpay_key_id, razorpay_key_secret: '', razorpay_webhook_secret: '' })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setMsg('')
    try {
      const gym = await api('gym/', { method: 'PATCH', body: form })
      setUser({ ...user, gym })
      setForm({ ...form, razorpay_key_secret: '', razorpay_webhook_secret: '' })
      setMsg('Saved.')
      toast.success('Payment settings saved')
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  const webhook = `${window.location.origin}/api/webhooks/razorpay/${g.id}/`
  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="font-semibold">Online payments</h2>
      <p className="text-sm text-muted-foreground">Counter payments (cash, UPI, card…) always work. These let members pay from the app; you can use either, both or neither.</p>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Direct UPI (no fees, no sign-up)</legend>
        <div><label className="label" htmlFor="upi">Gym UPI ID</label><input id="upi" className="input" placeholder="gymname@okicici" value={form.upi_id} onChange={set('upi_id')} /></div>
        <p className="text-xs text-muted-foreground">Members get a &quot;Pay by UPI&quot; button and invoices show a UPI QR with the amount. The app can&apos;t see the payment, so staff record it with the UPI reference when the member shows it.</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Razorpay (your own account; payments confirm automatically)</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label" htmlFor="rk">Key ID</label><input id="rk" className="input" placeholder="rzp_live_…" value={form.razorpay_key_id} onChange={set('razorpay_key_id')} /></div>
          <div><label className="label" htmlFor="rs">Key secret</label><input id="rs" type="password" autoComplete="off" className="input" placeholder={g.razorpay_ready ? 'Saved (leave blank to keep)' : ''} value={form.razorpay_key_secret} onChange={set('razorpay_key_secret')} /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor="rw">Webhook secret</label><input id="rw" type="password" autoComplete="off" className="input" placeholder={g.razorpay_webhook_set ? 'Saved (leave blank to keep)' : ''} value={form.razorpay_webhook_secret} onChange={set('razorpay_webhook_secret')} /></div>
        </div>
        <div className="text-xs text-muted-foreground">
          In Razorpay Dashboard → Settings → Webhooks, add this URL with the event <b>payment_link.paid</b> and the same webhook secret:
          <code className="mt-1 block break-all rounded bg-muted p-2">{webhook}</code>
        </div>
        <p className={`text-sm ${g.razorpay_ready && g.razorpay_webhook_set ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}`}>
          {g.razorpay_ready && g.razorpay_webhook_set ? 'Razorpay is on.' : g.razorpay_ready ? 'Keys saved; add the webhook secret so payments are recorded.' : 'Razorpay is off.'}
          {' '}To turn it off, clear the Key ID and save.
        </p>
      </fieldset>
      <ErrorText>{error}</ErrorText>
      <div className="flex items-center gap-3"><button className="btn">Save payments</button><span className="text-sm text-emerald-700 dark:text-emerald-400">{msg}</span></div>
    </form>
  )
}

function Branches() {
  const { data, reload } = useLoad('branches/')
  const [form, setForm] = useState({ name: '', code: '' })
  const [error, setError] = useState('')
  const add = async (e) => {
    e.preventDefault()
    try {
      await api('branches/', { method: 'POST', body: form })
      toast.success(`Branch ${form.name} added`)
      setForm({ name: '', code: '' })
      refreshBranches()
      reload()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <div className="card">
      <h2 className="mb-2 font-semibold">Branches</h2>
      <ul className="mb-3 text-sm">{data?.results.map((b) => <li key={b.id}>{b.name} <span className="text-muted-foreground">(invoice prefix {b.code})</span></li>)}</ul>
      <form onSubmit={add} className="flex flex-wrap gap-2 sm:flex-nowrap">
        <input className="input min-w-40 flex-1" required placeholder="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Branch name" />
        <input className="input w-28 shrink-0" required maxLength="10" placeholder="Prefix" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} aria-label="Invoice prefix" />
        <button className="btn-ghost shrink-0">Add</button>
      </form>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

function DataModuleLink() {
  const toPath = useGymPath()
  return (
    <div className="card flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-semibold">Bulk import &amp; data exports</h2>
        <p className="text-sm text-muted-foreground">
          Download Excel/CSV templates, import existing members with expiry dates &amp; opening dues, or export directories &amp; ledgers.
        </p>
      </div>
      <Link to={toPath('/data')} className="btn-ghost shrink-0">Open Data module →</Link>
    </div>
  )
}

export default function Settings() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />
      <GymForm />
      <WhatsAppForm />
      <EmailForm />
      <PaymentsForm />
      <Branches />
      <DataModuleLink />
    </div>
  )
}
