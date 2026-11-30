import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { ErrorText, PageHeader, useLoad } from '../ui'

const FIELDS = ['name', 'phone', 'email', 'dob', 'gender', 'address', 'gstin', 'branch']

export default function MemberForm() {
  const { id } = useParams()
  const nav = useNavigate()
  const { data: branches } = useLoad('branches/')
  const [form, setForm] = useState({ name: '', phone: '', email: '', dob: '', gender: '', address: '', gstin: '', branch: '' })
  const [photo, setPhoto] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (id) api(`members/${id}/`).then((m) => setForm(Object.fromEntries(FIELDS.map((k) => [k, m[k] ?? ''])))).catch((e) => setError(e.message))
  }, [id])

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const body = new FormData()
    FIELDS.forEach((k) => (k !== 'branch' || form.branch) && body.append(k, form[k]))
    if (photo) body.append('photo', photo)
    try {
      const m = await api(id ? `members/${id}/` : 'members/', { method: id ? 'PATCH' : 'POST', body })
      nav(id ? `/members/${m.id}` : `/members/${m.id}?bill=1`) // new member goes straight to billing
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title={id ? 'Edit member' : 'New member'} />
      <form onSubmit={submit} className="card grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="name">Name *</label><input id="name" className="input" required value={form.name} onChange={set('name')} /></div>
        <div><label className="label" htmlFor="phone">Mobile (WhatsApp) *</label><input id="phone" className="input" required inputMode="tel" placeholder="98765 43210" value={form.phone} onChange={set('phone')} /></div>
        <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" value={form.email} onChange={set('email')} /></div>
        <div><label className="label" htmlFor="dob">Date of birth</label><input id="dob" type="date" className="input" value={form.dob} onChange={set('dob')} /></div>
        <div>
          <label className="label" htmlFor="gender">Gender</label>
          <select id="gender" className="input" value={form.gender} onChange={set('gender')}>
            <option value="">—</option><option>Male</option><option>Female</option><option>Other</option>
          </select>
        </div>
        {branches?.results?.length > 1 && (
          <div>
            <label className="label" htmlFor="branch">Branch</label>
            <select id="branch" className="input" value={form.branch} onChange={set('branch')}>
              <option value="">My branch</option>
              {branches.results.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
        )}
        <div><label className="label" htmlFor="gstin">GSTIN (corporate members)</label><input id="gstin" className="input" maxLength="15" value={form.gstin} onChange={set('gstin')} /></div>
        <div><label className="label" htmlFor="photo">Photo</label><input id="photo" type="file" accept="image/*" capture="user" className="input" onChange={(e) => setPhoto(e.target.files[0])} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="address">Address</label><textarea id="address" className="input" rows="2" value={form.address} onChange={set('address')} /></div>
        <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
        <div className="flex gap-2 sm:col-span-2">
          <button className="btn" disabled={busy}>{busy ? 'Saving…' : id ? 'Save' : 'Save & bill'}</button>
          <button type="button" className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
        </div>
      </form>
    </div>
  )
}
