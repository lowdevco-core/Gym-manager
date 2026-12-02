import { FormSelect } from '@/components/FormSelect'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, fmtDate, rupees, toPaise } from '../api'
import { useAuth } from '../App'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

export const couponText = (c) => (c.kind === 'pct' ? `${c.value}% off` : `${rupees(c.value)} off`)

function CouponModal({ coupon, onClose, onDone }) {
  const [form, setForm] = useState({
    code: coupon?.code ?? '', description: coupon?.description ?? '', kind: coupon?.kind ?? 'pct',
    value: coupon ? String(coupon.kind === 'pct' ? coupon.value : coupon.value / 100) : '',
    valid_from: coupon?.valid_from ?? new Date().toLocaleDateString('en-CA'), valid_to: coupon?.valid_to ?? '',
    max_uses: coupon?.max_uses ?? '', is_active: coupon?.is_active ?? true,
  })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    const body = { ...form, value: form.kind === 'pct' ? +form.value : toPaise(form.value), valid_to: form.valid_to || null,
      max_uses: form.max_uses === '' ? null : +form.max_uses }
    try {
      await api(coupon ? `coupons/${coupon.id}/` : 'coupons/', { method: coupon ? 'PATCH' : 'POST', body })
      toast.success(coupon ? 'Coupon updated' : 'Coupon created')
      onDone()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title={coupon ? `Edit ${coupon.code}` : 'New coupon / offer'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="cc">Code *</label><input id="cc" required className="input uppercase" placeholder="DIWALI25" value={form.code} onChange={set('code')} /></div>
          <div><label className="label" htmlFor="cd">Description</label><input id="cd" className="input" placeholder="Diwali offer" value={form.description} onChange={set('description')} /></div>
          <div><label className="label" htmlFor="ck">Type</label>
            <FormSelect id="ck" value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={[['pct', 'Percent off'], ['flat', 'Flat ₹ off']]} /></div>
          <div><label className="label" htmlFor="cv">{form.kind === 'pct' ? 'Percent *' : 'Amount ₹ *'}</label>
            <input id="cv" type="number" min="1" max={form.kind === 'pct' ? 100 : undefined} required className="input" value={form.value} onChange={set('value')} /></div>
          <div><label className="label" htmlFor="cf">Valid from</label><input id="cf" type="date" className="input" value={form.valid_from} onChange={set('valid_from')} /></div>
          <div><label className="label" htmlFor="ct">Ends on (blank = no end)</label><input id="ct" type="date" className="input" value={form.valid_to} onChange={set('valid_to')} /></div>
          <div><label className="label" htmlFor="cm">Max uses (blank = unlimited)</label><input id="cm" type="number" min="1" className="input" value={form.max_uses} onChange={set('max_uses')} /></div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} /> Active</label>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save</button>
      </form>
    </Modal>
  )
}

export default function Offers() {
  const { user } = useAuth()
  const owner = user.role === 'owner'
  const { data, error, reload } = useLoad('coupons/')
  const [editing, setEditing] = useState(null)
  const today = new Date().toLocaleDateString('en-CA')
  return (
    <div className="space-y-6">
      <PageHeader title="Offers & coupons">{owner && <button className="btn" onClick={() => setEditing('new')}>+ New coupon</button>}</PageHeader>
      <p className="text-sm text-muted-foreground">
        Staff enter the code at billing. Coupons are pre-approved, so they don&apos;t count against reception&apos;s discount limit.
        {user.gym.referral_discount > 0 && <> Referral offer: {rupees(user.gym.referral_discount)} off for the new member and the member who referred them.</>}
      </p>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-border bg-muted/50">
            <tr><th className="th">Code</th><th className="th">Offer</th><th className="th">Valid</th><th className="th">Used</th><th className="th"></th></tr>
          </thead>
          <tbody>
            {data?.results.map((c) => {
              const live = c.is_active && c.valid_from <= today && (!c.valid_to || c.valid_to >= today) && (c.max_uses == null || c.used < c.max_uses)
              return (
                <tr key={c.id} className={`border-b border-border ${live ? '' : 'opacity-50'}`}>
                  <td className="td font-mono font-semibold">{c.code}</td>
                  <td className="td">{couponText(c)}<div className="text-xs text-muted-foreground">{c.description}</div></td>
                  <td className="td text-sm">{fmtDate(c.valid_from)} → {c.valid_to ? fmtDate(c.valid_to) : 'no end'}</td>
                  <td className="td">{c.used}{c.max_uses != null && ` / ${c.max_uses}`}</td>
                  <td className="td text-right">{owner && <button className="btn-ghost px-2 py-1" onClick={() => setEditing(c)}>Edit</button>}</td>
                </tr>
              )
            })}
            {data?.results.length === 0 && <tr><td colSpan="5" className="td py-6 text-center text-muted-foreground">No coupons yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {editing && <CouponModal coupon={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
    </div>
  )
}
