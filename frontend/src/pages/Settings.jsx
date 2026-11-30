import { useState } from 'react'
import { api, toPaise } from '../api'
import { useAuth } from '../App'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

function GymForm() {
  const { user, setUser } = useAuth()
  const g = user.gym
  const [form, setForm] = useState({ ...g, admission_fee: String(g.admission_fee / 100) })
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      const gym = await api('gym/', { method: 'PATCH', body: { ...form, admission_fee: toPaise(form.admission_fee), id: undefined } })
      setUser({ ...user, gym })
      setMsg('Saved.')
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <form onSubmit={submit} className="card grid gap-3 sm:grid-cols-2">
      <h2 className="font-semibold sm:col-span-2">Gym details</h2>
      <div><label className="label" htmlFor="gn">Gym name</label><input id="gn" className="input" required value={form.name} onChange={set('name')} /></div>
      <div><label className="label" htmlFor="gp">Gym phone</label><input id="gp" className="input" value={form.phone} onChange={set('phone')} /></div>
      <div className="sm:col-span-2"><label className="label" htmlFor="ga">Address (printed on invoices)</label><textarea id="ga" rows="2" className="input" value={form.address} onChange={set('address')} /></div>
      <div><label className="label" htmlFor="go">Owner WhatsApp (daily report)</label><input id="go" className="input" placeholder="919876543210" value={form.owner_phone} onChange={set('owner_phone')} /></div>
      <div><label className="label" htmlFor="gf">Admission fee ₹</label><input id="gf" type="number" min="0" className="input" value={form.admission_fee} onChange={set('admission_fee')} /></div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.gst_registered} onChange={set('gst_registered')} /> GST registered (issue tax invoices)</label>
      {form.gst_registered && (
        <>
          <div><label className="label" htmlFor="gg">GSTIN</label><input id="gg" className="input" maxLength="15" value={form.gstin} onChange={set('gstin')} /></div>
          <div><label className="label" htmlFor="gr">GST rate % (confirm with your CA)</label><input id="gr" type="number" step="0.01" className="input" value={form.gst_rate} onChange={set('gst_rate')} /></div>
        </>
      )}
      <div><label className="label" htmlFor="gd">Max discount for reception %</label><input id="gd" type="number" min="0" max="100" className="input" value={form.max_reception_discount_pct} onChange={set('max_reception_discount_pct')} /></div>
      <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
      <div className="flex items-center gap-3 sm:col-span-2"><button className="btn">Save</button><span className="text-sm text-emerald-700">{msg}</span></div>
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
      setForm({ name: '', code: '' })
      reload()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <div className="card">
      <h2 className="mb-2 font-semibold">Branches</h2>
      <ul className="mb-3 text-sm">{data?.results.map((b) => <li key={b.id}>{b.name} <span className="text-slate-500">(invoice prefix {b.code})</span></li>)}</ul>
      <form onSubmit={add} className="flex gap-2">
        <input className="input" required placeholder="Branch name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Branch name" />
        <input className="input w-32" required maxLength="10" placeholder="Prefix" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} aria-label="Invoice prefix" />
        <button className="btn-ghost">Add</button>
      </form>
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

function StaffModal({ staff, branches, onClose, onDone }) {
  const [form, setForm] = useState({ username: staff?.username ?? '', first_name: staff?.first_name ?? '', phone: staff?.phone ?? '',
    role: staff?.role ?? 'reception', branch: staff?.branch ?? '', is_active: staff?.is_active ?? true, password: '' })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    const body = { ...form, branch: form.branch || null }
    if (!body.password) delete body.password
    try {
      await api(staff ? `staff/${staff.id}/` : 'staff/', { method: staff ? 'PATCH' : 'POST', body })
      onDone()
    } catch (err) {
      setError(err.message)
    }
  }
  return (
    <Modal title={staff ? `Edit ${staff.username}` : 'Add staff'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label" htmlFor="su">Username (or phone) *</label><input id="su" required className="input" value={form.username} onChange={set('username')} /></div>
        <div><label className="label" htmlFor="sn">Name</label><input id="sn" className="input" value={form.first_name} onChange={set('first_name')} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="sr">Role</label>
            <select id="sr" className="input" value={form.role} onChange={set('role')}><option value="reception">Reception</option><option value="trainer">Trainer</option><option value="owner">Owner</option></select></div>
          <div><label className="label" htmlFor="sb">Branch</label>
            <select id="sb" className="input" value={form.branch} onChange={set('branch')}><option value="">—</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        </div>
        <div><label className="label" htmlFor="sp">{staff ? 'New password (leave blank to keep)' : 'Password *'}</label><input id="sp" type="password" autoComplete="new-password" minLength="8" required={!staff} className="input" value={form.password} onChange={set('password')} /></div>
        {staff && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={set('is_active')} /> Can log in</label>}
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save</button>
      </form>
    </Modal>
  )
}

function Staff() {
  const { data, reload } = useLoad('staff/')
  const { data: branches } = useLoad('branches/')
  const [editing, setEditing] = useState(null)
  return (
    <div className="card">
      <div className="mb-2 flex items-center justify-between"><h2 className="font-semibold">Staff</h2><button className="btn-ghost px-2 py-1" onClick={() => setEditing('new')}>+ Add</button></div>
      <ul className="divide-y divide-slate-100 text-sm">
        {data?.results.map((s) => (
          <li key={s.id} className="flex items-center justify-between py-2">
            <span className={s.is_active ? '' : 'text-slate-400 line-through'}>{s.first_name || s.username} <span className="text-slate-500">({s.username} · {s.role})</span></span>
            <button className="text-indigo-700 hover:underline" onClick={() => setEditing(s)}>Edit</button>
          </li>
        ))}
      </ul>
      {editing && <StaffModal staff={editing === 'new' ? null : editing} branches={branches?.results ?? []}
        onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
    </div>
  )
}

function Import() {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const upload = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    const body = new FormData()
    body.append('file', file)
    setError('')
    setResult(null)
    try {
      setResult(await api('members/import/', { method: 'POST', body }))
    } catch (err) {
      setError(err.message)
    }
    e.target.value = ''
  }
  return (
    <div className="card">
      <h2 className="mb-1 font-semibold">Import members from the diary</h2>
      <p className="mb-2 text-sm text-slate-600">CSV with columns <code>name, phone, plan, start_date, end_date</code> (dates as YYYY-MM-DD, plan must match a plan name). Nothing is imported if any row has an error.</p>
      <input type="file" accept=".csv" onChange={upload} className="input" aria-label="Upload members CSV" />
      {result && <p className="mt-2 text-sm text-emerald-700">Imported {result.imported} members.</p>}
      <ErrorText>{error}</ErrorText>
    </div>
  )
}

export default function Settings() {
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Settings" />
      <GymForm />
      <div className="grid gap-4 md:grid-cols-2"><Branches /><Staff /></div>
      <Import />
    </div>
  )
}
