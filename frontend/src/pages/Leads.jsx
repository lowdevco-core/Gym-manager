import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { FormSelect } from '@/components/FormSelect'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api, fmtDate } from '../api'
import { useGymPath } from '../App'
import { refreshNavCounts } from '../lib/gym'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'

const SOURCES = ['walk_in', 'call', 'instagram', 'facebook', 'website', 'whatsapp', 'referral', 'other']
const STATUSES = [['new', 'New'], ['contacted', 'Contacted'], ['trial_booked', 'Trial booked'], ['trial_done', 'Trial done'], ['joined', 'Joined'], ['lost', 'Lost']]
const label = (s) => s.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const STATUS_STYLE = { new: 'bg-sky-500/15 text-sky-700 dark:text-sky-400', contacted: 'bg-primary/10 text-primary', trial_booked: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  trial_done: 'bg-violet-500/15 text-violet-700 dark:text-violet-400', joined: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400', lost: 'bg-muted text-muted-foreground' }

function NewLead({ onClose, onDone }) {
  const [form, setForm] = useState({ name: '', phone: '', email: '', source: 'walk_in', interest: '', trial_date: '' })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    try {
      await api('leads/', { method: 'POST', body: { ...form, trial_date: form.trial_date || null } })
      toast.success('Enquiry saved')
      onDone()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title="New enquiry" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div><label className="label" htmlFor="ln">Name *</label><input id="ln" required className="input" value={form.name} onChange={set('name')} /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="lp">Mobile *</label><input id="lp" required inputMode="tel" className="input" value={form.phone} onChange={set('phone')} /></div>
          <div><label className="label" htmlFor="le">Email</label><input id="le" type="email" className="input" value={form.email} onChange={set('email')} /></div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="ls">Source</label>
            <FormSelect id="ls" value={form.source} onChange={(v) => setForm({ ...form, source: v })} options={SOURCES.map((s) => [s, label(s)])} /></div>
          <div><label className="label" htmlFor="lt">Free trial on</label><input id="lt" type="date" className="input" value={form.trial_date} onChange={set('trial_date')} /></div>
        </div>
        <div><label className="label" htmlFor="li">Interested in</label><input id="li" className="input" placeholder="Weight loss, 3-month plan…" value={form.interest} onChange={set('interest')} /></div>
        <p className="text-xs text-muted-foreground">With an email, they get a welcome with the free-trial offer, then follow-ups on day 1, 3 and 7.</p>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save enquiry</button>
      </form>
    </Modal>
  )
}

function LeadDetail({ lead, onClose, onChange }) {
  const nav = useNavigate()
  const toPath = useGymPath()
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const run = async (fn) => {
    setError('')
    try { await fn() } catch (e) { setError(e.message); toast.error(e.message) }
  }
  const patch = (body) => run(async () => { onChange(await api(`leads/${lead.id}/`, { method: 'PATCH', body })); toast.success('Lead updated') })
  const addNote = (e) => {
    e.preventDefault()
    run(async () => { onChange(await api(`leads/${lead.id}/note/`, { method: 'POST', body: { note } })); setNote(''); toast.success('Note added') })
  }
  const convert = () => run(async () => {
    const r = await api(`leads/${lead.id}/convert/`, { method: 'POST' })
    toast.success(`${lead.name} converted to member`)
    nav(toPath(`/members/${r.member}?bill=1`))
  })
  const open = !['joined', 'lost'].includes(lead.status)
  return (
    <Modal title={lead.name} onClose={onClose}>
      <div className="space-y-4">
        <div className="text-sm text-muted-foreground">
          <a className="text-primary" href={`https://wa.me/${lead.phone}`} target="_blank" rel="noreferrer">{lead.phone}</a>
          {lead.email && <> · <a className="text-primary" href={`mailto:${lead.email}`}>{lead.email}</a></>}
          {' · '}{label(lead.source)} · enquired {fmtDate(lead.created_on)}
          {lead.interest && <div>Interested in: {lead.interest}</div>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="st">Status</label>
            <FormSelect id="st" value={lead.status} disabled={lead.status === 'joined'} onChange={(v) => patch({ status: v })}
              options={STATUSES.filter(([v]) => v !== 'joined' || lead.status === 'joined')} /></div>
          <div><label className="label" htmlFor="td">Free trial on</label>
            <input id="td" type="date" className="input" disabled={!open} value={lead.trial_date ?? ''} onChange={(e) => patch({ trial_date: e.target.value || null })} /></div>
        </div>
        {open && <button className="btn w-full" onClick={convert}>Convert to member &amp; bill</button>}
        {lead.member && <button className="btn-ghost w-full" onClick={() => nav(toPath(`/members/${lead.member}`))}>Open member</button>}
        <form onSubmit={addNote} className="flex gap-2">
          <input className="input" required placeholder="Call note, e.g. will come Saturday" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Add a note" />
          <button className="btn-ghost">Add</button>
        </form>
        <ErrorText>{error}</ErrorText>
        <ul className="space-y-2 text-sm">
          {lead.notes.map((n) => (
            <li key={n.id} className="border-l-2 border-border pl-2">{n.note}<div className="text-xs text-muted-foreground/70">{n.by ?? 'Website'} · {new Date(n.created_at).toLocaleString('en-IN')}</div></li>
          ))}
        </ul>
      </div>
    </Modal>
  )
}

export default function Leads() {
  const [status, setStatus] = useState('open')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const { data, error, reload } = useLoad(`leads/?status=${status}&q=${encodeURIComponent(search)}`)
  const [adding, setAdding] = useState(false)
  const [selected, setSelected] = useState(null)
  const leads = data?.results ?? []
  return (
    <div>
      <PageHeader title="Leads & enquiries"><button className="btn" onClick={() => setAdding(true)}>+ New enquiry</button></PageHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <form onSubmit={(e) => { e.preventDefault(); setSearch(q) }} className="flex gap-2">
          <input className="input w-56" placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search leads" />
          <button className="btn-ghost">Search</button>
        </form>
        <div className="flex flex-wrap gap-1">
          <Tabs value={status || 'all'} onValueChange={(v) => setStatus(v === 'all' ? '' : v)}>
            <TabsList className="h-9 flex-wrap">
              {[['open', 'Open'], ...STATUSES, ['all', 'All']].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-border bg-muted/50">
            <tr><th className="th">Name</th><th className="th">Source</th><th className="th">Status</th><th className="th">Trial</th><th className="th">Enquired</th></tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id} className="cursor-pointer border-b border-border hover:bg-muted/50" onClick={() => setSelected(l)}>
                <td className="td"><button className="font-medium text-left hover:underline">{l.name}</button><div className="text-xs text-muted-foreground">{l.phone}</div></td>
                <td className="td">{label(l.source)}</td>
                <td className="td"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[l.status]}`}>{label(l.status)}</span></td>
                <td className="td">{fmtDate(l.trial_date)}</td>
                <td className="td">{fmtDate(l.created_on)}</td>
              </tr>
            ))}
            {data && leads.length === 0 && <tr><td colSpan="5" className="td py-6 text-center text-muted-foreground">No leads here.</td></tr>}
          </tbody>
        </table>
      </div>
      {adding && <NewLead onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); refreshNavCounts() }} />}
      {selected && <LeadDetail lead={selected} onClose={() => setSelected(null)} onChange={(l) => { setSelected(l); reload(); refreshNavCounts() }} />}
    </div>
  )
}
