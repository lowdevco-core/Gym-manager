import { FormSelect } from '@/components/FormSelect'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api, fmtDate, rupees, today, toPaise } from '../api'
import { useAuth, useGymPath } from '../App'
import { refreshNavCounts } from '../lib/gym'
import { emptyPayment, ErrorText, Modal, PageHeader, PaymentRows, paymentsPayload, StatusBadge, useLoad } from '../ui'

function CheckoutModal({ member, onClose }) {
  const { user } = useAuth()
  const nav = useNavigate()
  const toPath = useGymPath()
  const { data: plans } = useLoad('plans/')
  const [planId, setPlanId] = useState('')
  const [addons, setAddons] = useState([])
  const [startDate, setStartDate] = useState('')
  const [discount, setDiscount] = useState('')
  const [waive, setWaive] = useState(false)
  const [payments, setPayments] = useState(emptyPayment())
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const all = plans?.results ?? []
  const memberships = all.filter((p) => p.kind === 'membership' && p.is_active)
  const addonPlans = all.filter((p) => p.kind === 'addon' && p.is_active)
  const plan = memberships.find((p) => p.id === +planId)
  const isNew = member.memberships.length === 0
  // renewing the same plan keeps the old rate (same rule as the server)
  const prev = member.memberships.find((m) => m.plan === +planId)
  const planPrice = prev ? prev.price : plan?.current_price ?? 0
  const admission = isNew && !waive ? user.gym.admission_fee : 0
  const gross = planPrice + addons.reduce((s, id) => s + (addonPlans.find((a) => a.id === id)?.current_price ?? 0), 0) + admission

  // offers: the server is the source of truth; this is the preview
  const { data: coupons } = useLoad('coupons/')
  const { data: approvals, reload: reloadApprovals } = useLoad('discount-requests/?status=approved')
  const [couponCode, setCouponCode] = useState('')
  const coupon = coupons?.results.find((c) => c.code === couponCode.trim().toUpperCase() && c.is_active)
  const couponOff = coupon ? Math.min(gross, coupon.kind === 'pct' ? Math.floor((gross * coupon.value) / 100) : coupon.value) : 0
  const referralOff = isNew && member.referred_by ? user.gym.referral_discount : 0
  const manual = toPaise(discount)
  const maxManual = Math.max(0, gross - couponOff - referralOff)
  const total = Math.max(0, gross - manual - couponOff - referralOff)
  const overLimit = user.role !== 'owner' && manual > (gross * user.gym.max_reception_discount_pct) / 100
  const approval = approvals?.results.find((a) => a.member === member.id && a.amount >= manual)
  const [reason, setReason] = useState('')
  const [requested, setRequested] = useState(false)
  const requestApproval = async () => {
    setError('')
    try {
      await api('discount-requests/', { method: 'POST', body: { member: member.id, amount: manual, reason: reason || 'Discount' } })
      setRequested(true)
      toast.success('Discount approval request sent to owner')
    } catch (e) {
      setError(e.message)
      toast.error(e.message)
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (manual < 0 || manual > maxManual) {
      const msg = manual < 0 ? 'Discount cannot be negative.' : `Discount cannot exceed payable amount (${rupees(maxManual)}).`
      setError(msg)
      toast.error(msg)
      return
    }
    const payRows = paymentsPayload(payments)
    const totalPay = payRows.reduce((s, p) => s + p.amount, 0)
    if (totalPay > total) {
      const msg = `Payment (${rupees(totalPay)}) cannot exceed total (${rupees(total)}).`
      setError(msg)
      toast.error(msg)
      return
    }
    setBusy(true)
    try {
      const r = await api(`members/${member.id}/checkout/`, {
        method: 'POST',
        body: { plan: +planId, addons, start_date: startDate || null, discount: manual, waive_admission: waive,
          payments: payRows, coupon_code: couponCode.trim(), approval_id: approval?.id ?? null },
      })
      toast.success('Invoice created')
      refreshNavCounts()
      nav(toPath(`/invoices/${r.invoice}`))
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
      setBusy(false)
    }
  }

  return (
    <Modal title={isNew ? 'New membership' : 'Renew / new plan'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="plan">Plan *</label>
          <FormSelect id="plan" required value={planId} onChange={setPlanId} placeholder="Choose a plan"
            options={memberships.map((p) => [String(p.id), `${p.name} — ${rupees(p.current_price)}`])} />
          {prev && <p className="mt-1 text-xs text-muted-foreground">Renewal keeps the member&apos;s old rate: {rupees(prev.price)}</p>}
        </div>
        {addonPlans.length > 0 && (
          <fieldset>
            <legend className="label">Add-ons</legend>
            <div className="flex flex-wrap gap-3">
              {addonPlans.map((a) => (
                <label key={a.id} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={addons.includes(a.id)}
                    onChange={(e) => setAddons(e.target.checked ? [...addons, a.id] : addons.filter((x) => x !== a.id))} />
                  {a.name} ({rupees(a.current_price)})
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="start">Start date</label>
            <input id="start" type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">Blank = today, or the day after the current plan ends</p>
          </div>
          <div>
            <label className="label" htmlFor="disc">Discount ₹</label>
            <input id="disc" type="number" min="0" max={maxManual / 100} step="0.01" className="input" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            {user.role !== 'owner' && <p className="mt-1 text-xs text-muted-foreground">Max {user.gym.max_reception_discount_pct}% without owner</p>}
          </div>
        </div>
        {overLimit && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/15 p-3 text-sm">
            {approval ? <p className="text-emerald-700 dark:text-emerald-400">Owner approved up to {rupees(approval.amount)}. You can bill now.</p>
              : requested ? (
                <p>Request sent. Ask the owner to approve it on their dashboard, then <button type="button" className="text-primary underline" onClick={reloadApprovals}>check again</button>.</p>
              ) : (
                <div className="space-y-2">
                  <p>This discount is above your limit and needs the owner&apos;s approval.</p>
                  <div className="flex gap-2">
                    <input className="input" placeholder="Reason (e.g. corporate deal)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason for discount" />
                    <button type="button" className="btn-ghost whitespace-nowrap" onClick={requestApproval}>Ask owner</button>
                  </div>
                </div>
              )}
          </div>
        )}
        <div>
          <label className="label" htmlFor="cpn">Coupon code</label>
          <input id="cpn" className="input uppercase" value={couponCode} onChange={(e) => setCouponCode(e.target.value)} />
          {couponCode && <p className={`mt-1 text-xs ${coupon ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>{coupon ? `${coupon.description || coupon.code}: −${rupees(couponOff)}` : 'Unknown coupon'}</p>}
        </div>
        {isNew && user.gym.admission_fee > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
            Waive admission fee ({rupees(user.gym.admission_fee)})
          </label>
        )}
        <div className="space-y-1 rounded-md bg-muted/50 p-3 text-sm">
          {referralOff > 0 && <div className="flex justify-between text-emerald-700 dark:text-emerald-400"><span>Referral by {member.referred_by_name}</span><span>−{rupees(referralOff)}</span></div>}
          <div className="flex justify-between"><span>Total (incl. GST)</span><b className="text-lg">{rupees(total)}</b></div>
          <p className="text-xs text-muted-foreground">Any referral rewards this member has earned are taken off automatically on the invoice.</p>
        </div>
        <div>
          <span className="label">Payment now (leave blank to bill as due)</span>
          <PaymentRows rows={payments} setRows={setPayments} due={total} />
        </div>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full" disabled={busy || !planId}>{busy ? 'Saving…' : 'Create invoice'}</button>
      </form>
    </Modal>
  )
}

function FreezeModal({ member, onClose, onDone }) {
  const [form, setForm] = useState({ start_date: today(), end_date: '', reason: '', fee: '' })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    try {
      await api(`members/${member.id}/freeze/`, { method: 'POST', body: { ...form, fee: toPaise(form.fee) } })
      toast.success('Membership frozen')
      onDone()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title="Freeze membership" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="fs">From *</label><input id="fs" type="date" required className="input" value={form.start_date} onChange={set('start_date')} /></div>
          <div><label className="label" htmlFor="fe">To *</label><input id="fe" type="date" required className="input" value={form.end_date} onChange={set('end_date')} /></div>
        </div>
        <div><label className="label" htmlFor="fr">Reason</label><input id="fr" className="input" value={form.reason} onChange={set('reason')} /></div>
        <div><label className="label" htmlFor="ff">Freeze fee ₹ (optional, billed as due)</label><input id="ff" type="number" min="0" className="input" value={form.fee} onChange={set('fee')} /></div>
        <p className="text-xs text-muted-foreground">The end date moves forward by the number of frozen days.</p>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Freeze</button>
      </form>
    </Modal>
  )
}

function Plans({ m, onSaved }) {
  const [form, setForm] = useState({ workout_plan: m.workout_plan, diet_plan: m.diet_plan })
  const [msg, setMsg] = useState('')
  const save = async (e) => {
    e.preventDefault()
    try {
      await api(`members/${m.id}/`, { method: 'PATCH', body: form })
      setMsg('Saved. The member sees this in their app.')
      toast.success('Workout & diet plans saved')
      onSaved()
    } catch (err) {
      setMsg(err.message)
      toast.error(err.message)
    }
  }
  return (
    <form onSubmit={save} className="card grid gap-3 md:grid-cols-2">
      <div><label className="label" htmlFor="wp">Workout plan</label><textarea id="wp" rows="5" className="input" value={form.workout_plan} onChange={(e) => setForm({ ...form, workout_plan: e.target.value })} /></div>
      <div><label className="label" htmlFor="dp">Diet plan</label><textarea id="dp" rows="5" className="input" value={form.diet_plan} onChange={(e) => setForm({ ...form, diet_plan: e.target.value })} /></div>
      <div className="flex items-center gap-3 md:col-span-2"><button className="btn-ghost">Save plans</button><span className="text-sm text-muted-foreground">{msg}</span></div>
    </form>
  )
}

export default function MemberDetail() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const { user } = useAuth()
  const toPath = useGymPath()
  const desk = user.role !== 'trainer' // trainers see the member and their plans, not money
  const { data: m, error, reload } = useLoad(`members/${id}/`)
  const { data: invoices } = useLoad(desk ? `invoices/?member=${id}` : null)
  const { data: visits } = useLoad(`members/${id}/attendance/`)
  const [linkMsg, setLinkMsg] = useState('')
  const sendLink = () => {
    if (!m?.email) {
      toast.error('Add an email address on the member profile first.')
      return
    }
    api(`members/${id}/send-app-link/`, { method: 'POST' })
      .then(() => { const msg = `App link emailed to ${m.email}.`; setLinkMsg(msg); toast.success(msg) })
      .catch((e) => { setLinkMsg(e.message); toast.error(e.message) })
  }
  const [freezing, setFreezing] = useState(false)
  const billing = params.get('bill') === '1'
  const setBilling = (on) => setParams(on ? { bill: '1' } : {})

  if (error) return <ErrorText>{error}</ErrorText>
  if (!m) return <p className="text-muted-foreground">Loading…</p>
  const current = m.memberships[0]

  return (
    <div className="space-y-4">
      <PageHeader title={m.name} subtitle={m.code}>
        {desk && (
          <>
            <button className="btn-ghost disabled:opacity-50" disabled={!m.email} title={m.email ? 'Email member app sign-in link' : 'Add an email address first'} onClick={sendLink}>Send app link</button>
            <Link to={toPath(`/members/${id}/edit`)} className="btn-ghost">Edit</Link>
            {current && current.status !== 'expired' && <button className="btn-ghost" onClick={() => setFreezing(true)}>Freeze</button>}
            <button className="btn" onClick={() => setBilling(true)}>{current ? 'Renew' : 'Add membership'}</button>
          </>
        )}
      </PageHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="card min-w-0 md:col-span-2">
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
            <dt className="text-muted-foreground">Member ID</dt><dd className="font-mono">{m.code}</dd>
            <dt className="text-muted-foreground">Phone</dt><dd className="min-w-0 break-all"><a className="text-primary" href={`https://wa.me/${m.phone}`} target="_blank" rel="noreferrer">{m.phone}</a></dd>
            <dt className="text-muted-foreground">Joined</dt><dd>{fmtDate(m.joined_on)}</dd>
            {m.dob && <><dt className="text-muted-foreground">Birthday</dt><dd>{fmtDate(m.dob)}</dd></>}
            {m.email && <><dt className="text-muted-foreground">Email</dt><dd className="min-w-0 break-all">{m.email}</dd></>}
            {m.gstin && <><dt className="text-muted-foreground">GSTIN</dt><dd className="font-mono break-all">{m.gstin}</dd></>}
            {m.referred_by && <><dt className="text-muted-foreground">Referred by</dt><dd className="min-w-0"><Link className="text-primary break-words" to={toPath(`/members/${m.referred_by}`)}>{m.referred_by_name}</Link></dd></>}
            <dt className="text-muted-foreground">Last visits</dt>
            <dd>{visits?.length ? visits.slice(0, 5).map((v) => fmtDate(v.date).slice(0, 6)).join(', ') : 'None yet'}</dd>
          </dl>
        </div>
        <div className="card">
          <div className="mb-1 text-xs uppercase text-muted-foreground">Current plan</div>
          {current ? (
            <>
              <div className="text-lg font-semibold">{current.plan_name}</div>
              <div className="text-sm text-muted-foreground">{fmtDate(current.start_date)} → {fmtDate(current.end_date)}</div>
              <div className="mt-2"><StatusBadge status={current.status} /></div>
              {current.freezes.filter((f) => f.end_date >= today()).map((f) => (
                <div key={f.start_date} className="mt-3 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-sm">
                  <div className="font-medium text-sky-700 dark:text-sky-400">{f.start_date <= today() ? 'Frozen' : 'Freeze scheduled'}: {fmtDate(f.start_date)} → {fmtDate(f.end_date)}</div>
                  <div className="text-xs text-muted-foreground">{f.days} days added to the end date{f.reason && ` · ${f.reason}`}</div>
                </div>
              ))}
            </>
          ) : <StatusBadge status="none" />}
        </div>
      </div>

      {linkMsg && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{linkMsg}</p>}
      <Plans m={m} onSaved={reload} />

      {desk && <div className="card overflow-x-auto p-0">
        <h2 className="px-4 pt-3 font-semibold">Invoices</h2>
        <table className="w-full">
          <thead><tr><th className="th">Number</th><th className="th">Date</th><th className="th">Total</th><th className="th">Paid</th><th className="th">Balance</th></tr></thead>
          <tbody>
            {invoices?.results.map((i) => (
              <tr key={i.id} className="border-t border-border">
                <td className="td"><Link className="text-primary hover:underline" to={toPath(`/invoices/${i.id}`)}>{i.number}</Link></td>
                <td className="td">{fmtDate(i.date)}</td>
                <td className="td">{rupees(i.total)}</td>
                <td className="td">{rupees(i.paid)}</td>
                <td className={`td ${i.balance > 0 ? 'font-semibold text-rose-700 dark:text-rose-400' : ''}`}>{rupees(i.balance)}</td>
              </tr>
            ))}
            {invoices?.results.length === 0 && <tr><td colSpan="5" className="td text-muted-foreground">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>}

      <div className="card overflow-x-auto p-0">
        <h2 className="px-4 pt-3 font-semibold">Membership history</h2>
        <table className="w-full">
          <thead><tr><th className="th">Plan</th><th className="th">From</th><th className="th">To</th>{desk && <th className="th">Price</th>}<th className="th">Status</th></tr></thead>
          <tbody>
            {m.memberships.map((ms) => (
              <tr key={ms.id} className="border-t border-border">
                <td className="td">{ms.plan_name}</td><td className="td">{fmtDate(ms.start_date)}</td><td className="td">{fmtDate(ms.end_date)}</td>
                {desk && <td className="td">{rupees(ms.price)}</td>}<td className="td"><StatusBadge status={ms.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {billing && <CheckoutModal member={m} onClose={() => setBilling(false)} />}
      {freezing && <FreezeModal member={m} onClose={() => setFreezing(false)} onDone={() => { setFreezing(false); reload() }} />}
    </div>
  )
}
