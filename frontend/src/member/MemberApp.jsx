import {
  Bell, CalendarDays, CheckCircle2, CreditCard, Download, ExternalLink, Flame, RefreshCw, ShieldAlert, Trophy,
} from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom'
import { api, fmtDate, rupees, today } from '../api'
import { forgetPush, usePwa } from '../lib/pwa'
import { ErrorText, StatusBadge, UpiQr } from '../ui'

function LinkLogin() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [error, setError] = useState('')
  useEffect(() => {
    api('auth/me/') // CSRF cookie
      .then(() => api('m/login/', { method: 'POST', body: { t: params.get('t') } }))
      .then(() => nav('/m', { replace: true }))
      .catch((e) => setError(e.message))
  }, [params, nav])
  return <Shell>{error ? <ErrorText>{error}</ErrorText> : <p className="text-muted-foreground">Signing you in…</p>}</Shell>
}

function Shell({ children }) {
  return <div className="mx-auto min-h-screen max-w-md space-y-4 bg-muted/50 p-4">{children}</div>
}

function Section({ title, children }) {
  return <section className="card"><h2 className="mb-2 font-semibold">{title}</h2>{children}</section>
}

function MemberCard({ d }) {
  const [qr, setQr] = useState('')
  useEffect(() => { QRCode.toDataURL(d.member.code, { width: 240, margin: 1 }).then(setQr) }, [d.member.code])
  const ms = d.membership
  return (
    <section className="card text-center">
      <div className="text-sm text-muted-foreground">{d.gym.name}</div>
      <div className="text-xl font-semibold">{d.member.name}</div>
      {qr && <img src={qr} alt={`Check-in QR code for ${d.member.code}`} className="mx-auto my-2 h-48 w-48" />}
      <div className="font-mono text-sm">{d.member.code}</div>
      <p className="text-xs text-muted-foreground">Show this at the desk to check in</p>
      <div className="mt-3 border-t border-border pt-3">
        {ms ? (
          <>
            <div className="font-medium">{ms.plan} <StatusBadge status={ms.status} /></div>
            <div className="text-sm text-muted-foreground">{fmtDate(ms.start_date)} → {fmtDate(ms.end_date)}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              {ms.all_branches ? 'Valid at all branches' : `Valid at ${d.member.branch || 'home branch'} only`}
            </div>
          </>
        ) : <StatusBadge status="none" />}
        <div className="mt-1 text-sm text-muted-foreground">{d.visits_this_month} visits this month</div>
      </div>
    </section>
  )
}

function AppSettings() {
  const pwa = usePwa('m/push/')
  const [err, setErr] = useState('')
  const run = (f) => { setErr(''); f().catch((e) => setErr(e.message)) }
  if (pwa.state === 'unsupported' && !pwa.canInstall) return null
  return (
    <Section title="App & notifications">
      <div className="space-y-2 text-sm">
        {pwa.state === 'ios-install' && (
          <p className="text-muted-foreground">To get reminders on iPhone: tap <b>Share</b> → <b>Add to Home Screen</b>, then open the app from your home screen.</p>
        )}
        {pwa.state === 'off' && (
          <button className="btn w-full" onClick={() => run(pwa.enable)}><Bell className="size-4" /> Get renewal &amp; bill reminders</button>
        )}
        {pwa.state === 'on' && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Reminders are on for this phone.</span>
            <button className="btn-ghost h-8 px-2 text-xs" onClick={() => run(pwa.disable)}>Turn off</button>
          </div>
        )}
        {pwa.state === 'denied' && <p className="text-muted-foreground">Notifications are blocked. Allow them for this site in your browser settings.</p>}
        {pwa.canInstall && <button className="btn-ghost w-full" onClick={() => run(pwa.install)}><Download className="size-4" /> Install app on this phone</button>}
        <ErrorText>{err}</ErrorText>
      </div>
    </Section>
  )
}

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']

function AttendanceCard({ a }) {
  if (!a) return null
  return (
    <Section title="Streak & attendance">
      <div className="space-y-4">
        <div className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${a.current_streak > 0 ? 'border-primary/40 bg-primary/10' : 'bg-muted/40'}`}>
          <div className="flex items-center gap-3">
            <div className={`flex size-10 items-center justify-center rounded-lg ${a.current_streak > 0 ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
              <Flame className="size-5" />
            </div>
            <div>
              <div className="text-base font-bold leading-tight">
                {a.current_streak > 0 ? `${a.current_streak} day streak` : 'No active daily streak'}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {a.checked_in_today
                  ? 'Checked in today'
                  : a.current_streak > 0
                    ? 'Visit today to keep your streak going'
                    : 'Check in at the desk to start a streak'}
              </div>
            </div>
          </div>
          <div className="text-right text-xs">
            <div className="flex items-center justify-end gap-1 font-semibold text-foreground">
              <Trophy className="size-3.5 text-amber-500" /> Best {a.best_streak}d
            </div>
            <div className="text-muted-foreground">{a.weekly_streak} wk streak</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted/50 px-2 py-2.5">
            <div className="text-lg font-bold leading-none">{a.visits_this_week}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">This week</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-2 py-2.5">
            <div className="text-lg font-bold leading-none">{a.visits_this_month}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">This month</div>
          </div>
          <div className="rounded-lg bg-muted/50 px-2 py-2.5">
            <div className="text-lg font-bold leading-none">{a.total_visits}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">Total visits</div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><CalendarDays className="size-3.5" /> Last 5 weeks</span>
            <span>Mon – Sun</span>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-medium text-muted-foreground">
            {WEEKDAYS.map((w, i) => <div key={i}>{w}</div>)}
            {a.calendar?.map((c) => {
              let cls = 'bg-muted/70 text-muted-foreground/70'
              if (c.future) cls = 'border border-dashed border-border/60 bg-transparent opacity-35'
              else if (c.visited) cls = 'bg-primary text-primary-foreground font-semibold'
              return (
                <div
                  key={c.date}
                  title={`${fmtDate(c.date)}: ${c.future ? 'Upcoming' : c.visited ? 'Checked in' : 'Rest day'}`}
                  className={`flex h-7 items-center justify-center rounded-md text-[11px] ${cls} ${c.today ? 'ring-2 ring-primary ring-offset-1 ring-offset-background' : ''}`}
                >
                  {new Date(`${c.date}T00:00:00`).getDate()}
                </div>
              )
            })}
          </div>
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-primary hover:underline">
            View check-in history ({a.recent?.length ?? 0})
          </summary>
          {a.recent?.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">No check-ins recorded yet.</p>
          ) : (
            <ul className="mt-2 max-h-56 divide-y divide-border overflow-auto text-xs">
              {a.recent.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{fmtDate(v.date)}</div>
                    <div className="text-muted-foreground">
                      {new Date(v.time).toLocaleTimeString('en-IN', { timeStyle: 'short' })}
                      {v.branch && ` · ${v.branch}`}
                    </div>
                  </div>
                  {v.allowed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="size-3" /> Checked in
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 font-medium text-rose-700 dark:text-rose-400">
                      <ShieldAlert className="size-3" /> Sent to desk
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>
    </Section>
  )
}

function Progress({ items, onSaved }) {
  const [form, setForm] = useState({ date: today(), weight_kg: '', note: '' })
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const body = new FormData()
    Object.entries(form).forEach(([k, v]) => v && body.append(k, v))
    try {
      await api('m/progress/', { method: 'POST', body })
      setForm({ ...form, weight_kg: '', note: '' })
      onSaved()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <Section title="My progress">
      <form onSubmit={submit} className="mb-3 grid grid-cols-2 gap-2">
        <div><label className="label" htmlFor="pw">Weight (kg)</label><input id="pw" type="number" step="0.1" min="20" max="300" className="input" value={form.weight_kg} onChange={(e) => setForm({ ...form, weight_kg: e.target.value })} /></div>
        <div><label className="label" htmlFor="pd">Date</label><input id="pd" type="date" className="input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
        <div className="col-span-2"><label className="label" htmlFor="pn">Note</label><input id="pn" className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
        <div className="col-span-2"><ErrorText>{error}</ErrorText></div>
        <button className="btn col-span-2">Save</button>
      </form>
      <ul className="divide-y divide-border text-sm">
        {items.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-2">
            {p.photo && <img src={p.photo} alt={`Progress photo from ${fmtDate(p.date)}`} className="h-12 w-12 rounded object-cover" />}
            <span className="text-muted-foreground">{fmtDate(p.date)}</span>
            {p.weight_kg && <b>{p.weight_kg} kg</b>}
            <span>{p.note}</span>
          </li>
        ))}
      </ul>
    </Section>
  )
}

function Home() {
  const [params, setParams] = useSearchParams()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [payError, setPayError] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const paidReturn = params.get('razorpay_payment_link_status') === 'paid'
  const load = () => api('m/me/').then(setD).catch((e) => setError(e.message))
  useEffect(() => { api('auth/me/').then(load) }, [])
  const pay = async (invoice) => {
    setPayError('')
    setBusyKey(`inv-${invoice}`)
    try {
      window.location.href = (await api('m/pay/', { method: 'POST', body: { invoice } })).url
    } catch (e) {
      setPayError(e.message)
      setBusyKey('')
    }
  }
  const renew = async (planId) => {
    setPayError('')
    setBusyKey(`plan-${planId}`)
    try {
      window.location.href = (await api('m/renew/', { method: 'POST', body: { plan: planId } })).url
    } catch (e) {
      setPayError(e.message)
      setBusyKey('')
    }
  }
  const logout = () => forgetPush('m/push/').then(() => api('m/logout/', { method: 'POST' })).then(() => setD(null)).then(() => setError('logged out'))

  if (error) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold">Member app</h1>
        <p className="text-muted-foreground">Open the private link your gym emailed you to sign in. Ask at the desk if you need a new one.</p>
      </Shell>
    )
  }
  if (!d) return <Shell><p className="text-muted-foreground">Loading…</p></Shell>
  const due = d.invoices.filter((i) => i.balance > 0)
  return (
    <Shell>
      {paidReturn && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 p-3 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
          <div className="flex-1">
            <div className="font-semibold">Payment received</div>
            <p className="text-xs opacity-90">Your membership &amp; receipt update within a few seconds after Razorpay confirms.</p>
          </div>
          <button type="button" className="text-xs underline" onClick={() => { setParams({}); load() }}>Refresh</button>
        </div>
      )}
      <MemberCard d={d} />
      <AppSettings />
      <AttendanceCard a={d.attendance} />
      {d.balance > 0 && (
        <Section title={`Balance due: ${rupees(d.balance)}`}>
          <ul className="space-y-3 text-sm">
            {due.map((i) => (
              <li key={i.id} className="space-y-2 border-b border-border pb-3 last:border-0">
                <div className="flex justify-between"><span>{i.number} · {fmtDate(i.date)}</span><b>{rupees(i.balance)}</b></div>
                <div className="flex flex-wrap gap-2">
                  {d.online_pay ? (
                    <button className="btn flex-1" disabled={!!busyKey} onClick={() => pay(i.id)}>
                      <CreditCard className="size-4" />
                      {busyKey === `inv-${i.id}` ? 'Opening Razorpay…' : `Pay ${rupees(i.balance)} (UPI / Card)`}
                    </button>
                  ) : (
                    i.upi_link && <a className="btn flex-1" href={i.upi_link}>Pay {rupees(i.balance)} by UPI</a>
                  )}
                </div>
                {i.upi_link && (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">{d.online_pay ? 'Or pay directly via UPI QR' : 'Paying from another phone? Show QR'}</summary>
                    <div className="mt-2 flex flex-col items-center gap-2">
                      <UpiQr link={i.upi_link} label={`UPI QR to pay ${rupees(i.balance)}`} />
                      {d.online_pay && <a className="text-primary underline" href={i.upi_link}>Open UPI app directly</a>}
                    </div>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {!d.online_pay && due.some((i) => i.upi_link) && <p className="mt-2 text-xs text-muted-foreground">After paying by UPI, show the UPI reference number at the desk so they can mark it paid.</p>}
          {!d.online_pay && !d.upi_id && <p className="mt-2 text-xs text-muted-foreground">Please pay at the counter.</p>}
          <ErrorText>{payError}</ErrorText>
        </Section>
      )}
      {d.online_pay && d.plans?.length > 0 && (
        <Section title={d.membership ? 'Renew or extend plan' : 'Buy a membership'}>
          <p className="mb-3 text-xs text-muted-foreground">
            Instant activation via Razorpay (UPI, GPay, PhonePe, Card). Starts from <b>{fmtDate(d.renew_starts_on)}</b>.
          </p>
          <ul className="space-y-2 text-sm">
            {d.plans.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                <div className="min-w-0">
                  <div className="font-medium">{p.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {[p.months && `${p.months} mo`, p.days && `${p.days} d`].filter(Boolean).join(' + ')}
                    {' · '}
                    {p.all_branches ? 'All branches' : 'Home branch'}
                  </div>
                </div>
                <button className="btn shrink-0 px-3 py-1.5 text-xs" disabled={!!busyKey} onClick={() => renew(p.id)}>
                  <RefreshCw className={`size-3.5 ${busyKey === `plan-${p.id}` ? 'animate-spin' : ''}`} />
                  {busyKey === `plan-${p.id}` ? 'Starting…' : `Renew ${rupees(p.price)}`}
                </button>
              </li>
            ))}
          </ul>
          <ErrorText>{d.balance === 0 ? payError : ''}</ErrorText>
        </Section>
      )}
      {d.workout_plan && <Section title="Workout plan"><p className="whitespace-pre-line text-sm">{d.workout_plan}</p></Section>}
      {d.diet_plan && <Section title="Diet plan"><p className="whitespace-pre-line text-sm">{d.diet_plan}</p></Section>}
      <Progress items={d.progress} onSaved={load} />
      <Section title="Payments & invoices">
        {d.invoices.length === 0 ? <p className="text-sm text-muted-foreground">No invoices yet.</p> : (
          <ul className="divide-y divide-border text-sm">
            {d.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="font-medium">{i.number}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmtDate(i.date)} · <b>{rupees(i.total)}</b>
                    {i.balance > 0 && <span className="text-rose-700 dark:text-rose-400"> ({rupees(i.balance)} due)</span>}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {i.bill_token && (
                    <a className="btn-ghost h-8 px-2 text-xs" href={`/bill/${i.bill_token}`} target="_blank" rel="noreferrer" aria-label={`View bill ${i.number}`}>
                      <ExternalLink className="size-3.5" /> View
                    </a>
                  )}
                  <a className="btn-ghost h-8 px-2 text-xs" href={`/api/m/invoices/${i.id}/pdf/`} download aria-label={`Download PDF ${i.number}`}>
                    <Download className="size-3.5" /> PDF
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <p className="text-center text-sm text-muted-foreground">{d.gym.name}{d.gym.phone && <> · <a className="text-primary" href={`tel:+${d.gym.phone}`}>Call gym</a></>}</p>
      <button className="btn-ghost w-full" onClick={logout}>Log out</button>
    </Shell>
  )
}

export default function MemberApp() {
  return (
    <Routes>
      <Route path="login" element={<LinkLogin />} />
      <Route index element={<Home />} />
      <Route path="*" element={<Navigate to="/m" replace />} />
    </Routes>
  )
}
