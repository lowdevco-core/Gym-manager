import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, fmtDate, rupees, today, toPaise } from '../api'
import { useAuth } from '../App'
import { emptyPayment, ErrorText, Modal, PageHeader, PaymentRows, paymentsPayload, StatusBadge, useLoad } from '../ui'

function CheckoutModal({ member, onClose }) {
  const { user } = useAuth()
  const nav = useNavigate()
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
  const total = gross - toPaise(discount)

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await api(`members/${member.id}/checkout/`, {
        method: 'POST',
        body: { plan: +planId, addons, start_date: startDate || null, discount: toPaise(discount), waive_admission: waive, payments: paymentsPayload(payments) },
      })
      nav(`/invoices/${r.invoice}`)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <Modal title={isNew ? 'New membership' : 'Renew / new plan'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="label" htmlFor="plan">Plan *</label>
          <select id="plan" className="input" required value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">Choose a plan</option>
            {memberships.map((p) => <option key={p.id} value={p.id}>{p.name} — {rupees(p.current_price)}</option>)}
          </select>
          {prev && <p className="mt-1 text-xs text-slate-500">Renewal keeps the member&apos;s old rate: {rupees(prev.price)}</p>}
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
            <p className="mt-1 text-xs text-slate-500">Blank = today, or the day after the current plan ends</p>
          </div>
          <div>
            <label className="label" htmlFor="disc">Discount ₹</label>
            <input id="disc" type="number" min="0" step="0.01" className="input" value={discount} onChange={(e) => setDiscount(e.target.value)} />
            {user.role !== 'owner' && <p className="mt-1 text-xs text-slate-500">Max {user.gym.max_reception_discount_pct}% without owner</p>}
          </div>
        </div>
        {isNew && user.gym.admission_fee > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
            Waive admission fee ({rupees(user.gym.admission_fee)})
          </label>
        )}
        <div className="rounded-md bg-slate-50 p-3 text-sm">
          <div className="flex justify-between"><span>Total (incl. GST)</span><b className="text-lg">{rupees(total)}</b></div>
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
      onDone()
    } catch (err) {
      setError(err.message)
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
        <p className="text-xs text-slate-500">The end date moves forward by the number of frozen days.</p>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Freeze</button>
      </form>
    </Modal>
  )
}

export default function MemberDetail() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const { data: m, error, reload } = useLoad(`members/${id}/`)
  const { data: invoices } = useLoad(`invoices/?member=${id}`)
  const [freezing, setFreezing] = useState(false)
  const billing = params.get('bill') === '1'
  const setBilling = (on) => setParams(on ? { bill: '1' } : {})

  if (error) return <ErrorText>{error}</ErrorText>
  if (!m) return <p className="text-slate-500">Loading…</p>
  const current = m.memberships[0]

  return (
    <div className="space-y-4">
      <PageHeader title={m.name}>
        <Link to={`/members/${id}/edit`} className="btn-ghost">Edit</Link>
        {current && current.status !== 'expired' && <button className="btn-ghost" onClick={() => setFreezing(true)}>Freeze</button>}
        <button className="btn" onClick={() => setBilling(true)}>{current ? 'Renew' : 'Add membership'}</button>
      </PageHeader>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="card flex gap-4 md:col-span-2">
          {m.photo && <img src={m.photo} alt={`Photo of ${m.name}`} className="h-24 w-24 rounded-md object-cover" />}
          <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-1 text-sm">
            <dt className="text-slate-500">Member ID</dt><dd>{m.code}</dd>
            <dt className="text-slate-500">Phone</dt><dd><a className="text-indigo-700" href={`https://wa.me/${m.phone}`} target="_blank" rel="noreferrer">{m.phone}</a></dd>
            <dt className="text-slate-500">Joined</dt><dd>{fmtDate(m.joined_on)}</dd>
            {m.dob && <><dt className="text-slate-500">Birthday</dt><dd>{fmtDate(m.dob)}</dd></>}
            {m.email && <><dt className="text-slate-500">Email</dt><dd>{m.email}</dd></>}
            {m.gstin && <><dt className="text-slate-500">GSTIN</dt><dd>{m.gstin}</dd></>}
          </dl>
        </div>
        <div className="card">
          <div className="mb-1 text-xs uppercase text-slate-500">Current plan</div>
          {current ? (
            <>
              <div className="text-lg font-semibold">{current.plan_name}</div>
              <div className="text-sm text-slate-600">{fmtDate(current.start_date)} → {fmtDate(current.end_date)}</div>
              <div className="mt-2"><StatusBadge status={current.status} /></div>
            </>
          ) : <StatusBadge status="none" />}
        </div>
      </div>

      <div className="card overflow-x-auto p-0">
        <h2 className="px-4 pt-3 font-semibold">Invoices</h2>
        <table className="w-full">
          <thead><tr><th className="th">Number</th><th className="th">Date</th><th className="th">Total</th><th className="th">Paid</th><th className="th">Balance</th></tr></thead>
          <tbody>
            {invoices?.results.map((i) => (
              <tr key={i.id} className="border-t border-slate-100">
                <td className="td"><Link className="text-indigo-700 hover:underline" to={`/invoices/${i.id}`}>{i.number}</Link></td>
                <td className="td">{fmtDate(i.date)}</td>
                <td className="td">{rupees(i.total)}</td>
                <td className="td">{rupees(i.paid)}</td>
                <td className={`td ${i.balance > 0 ? 'font-semibold text-rose-700' : ''}`}>{rupees(i.balance)}</td>
              </tr>
            ))}
            {invoices?.results.length === 0 && <tr><td colSpan="5" className="td text-slate-500">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card overflow-x-auto p-0">
        <h2 className="px-4 pt-3 font-semibold">Membership history</h2>
        <table className="w-full">
          <thead><tr><th className="th">Plan</th><th className="th">From</th><th className="th">To</th><th className="th">Price</th><th className="th">Status</th></tr></thead>
          <tbody>
            {m.memberships.map((ms) => (
              <tr key={ms.id} className="border-t border-slate-100">
                <td className="td">{ms.plan_name}</td><td className="td">{fmtDate(ms.start_date)}</td><td className="td">{fmtDate(ms.end_date)}</td>
                <td className="td">{rupees(ms.price)}</td><td className="td"><StatusBadge status={ms.status} /></td>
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
