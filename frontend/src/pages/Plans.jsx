import { useState } from 'react'
import { api, fmtDate, rupees, toPaise } from '../api'
import { useAuth } from '../App'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

function PlanModal({ plan, onClose, onDone }) {
  const [form, setForm] = useState({
    name: plan?.name ?? '', kind: plan?.kind ?? 'membership', months: plan?.months ?? 1, days: plan?.days ?? 0,
    price: plan ? String(plan.current_price / 100) : '', is_active: plan?.is_active ?? true,
  })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    const body = { ...form, months: +form.months || 0, days: +form.days || 0, price: toPaise(form.price) }
    try {
      await api(plan ? `plans/${plan.id}/` : 'plans/', { method: plan ? 'PATCH' : 'POST', body })
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <Modal title={plan ? `Edit ${plan.name}` : 'New plan'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label" htmlFor="pn">Name *</label><input id="pn" required className="input" value={form.name} onChange={set('name')} /></div>
        <div>
          <label className="label" htmlFor="pk">Type</label>
          <select id="pk" className="input" value={form.kind} onChange={set('kind')} disabled={!!plan}>
            <option value="membership">Membership</option><option value="addon">Add-on (locker, towel, diet plan…)</option>
          </select>
        </div>
        {form.kind === 'membership' && (
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label" htmlFor="pm">Months</label><input id="pm" type="number" min="0" className="input" value={form.months} onChange={set('months')} /></div>
            <div><label className="label" htmlFor="pd">Extra days</label><input id="pd" type="number" min="0" className="input" value={form.days} onChange={set('days')} /><p className="mt-1 text-xs text-slate-500">Day pass: 0 months, 1 day</p></div>
          </div>
        )}
        <div>
          <label className="label" htmlFor="pp">Price ₹ (incl. GST) *</label>
          <input id="pp" type="number" min="0" step="0.01" required className="input" value={form.price} onChange={set('price')} />
          {plan && <p className="mt-1 text-xs text-slate-500">A new price applies from today. Existing members keep their old rate when they renew.</p>}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} /> Available for sale</label>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save</button>
      </form>
    </Modal>
  )
}

export default function Plans() {
  const { user } = useAuth()
  const owner = user.role === 'owner'
  const { data, error, reload } = useLoad('plans/')
  const [editing, setEditing] = useState(null) // null | 'new' | plan
  const plans = data?.results ?? []
  return (
    <div className="max-w-4xl">
      <PageHeader title="Plans & prices">{owner && <button className="btn" onClick={() => setEditing('new')}>+ New plan</button>}</PageHeader>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr><th className="th">Plan</th><th className="th">Type</th><th className="th">Duration</th><th className="th">Price</th><th className="th">Price history</th><th className="th"></th></tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id} className={`border-b border-slate-100 ${p.is_active ? '' : 'opacity-50'}`}>
                <td className="td font-medium">{p.name}{!p.is_active && ' (inactive)'}</td>
                <td className="td capitalize">{p.kind === 'addon' ? 'Add-on' : 'Membership'}</td>
                <td className="td">{p.kind === 'addon' ? '—' : [p.months && `${p.months} mo`, p.days && `${p.days} d`].filter(Boolean).join(' + ')}</td>
                <td className="td font-semibold">{p.current_price == null ? '—' : rupees(p.current_price)}</td>
                <td className="td text-xs text-slate-500">{p.prices.slice(0, 3).map((h) => `${rupees(h.price)} from ${fmtDate(h.effective_from)}`).join(' · ')}</td>
                <td className="td text-right">{owner && <button className="btn-ghost px-2 py-1" onClick={() => setEditing(p)}>Edit</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <PlanModal plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
    </div>
  )
}
