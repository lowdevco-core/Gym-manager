import { Check, Copy, Fingerprint, MessageCircle } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api, toPaise } from '../api'
import { useAuth, useGymPath } from '../App'
import { FormSelect } from '../components/FormSelect'
import { Logo } from '../components/Logo'
import { ThemeToggle } from '../components/ThemeToggle'
import { Checkbox } from '../components/ui/checkbox'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Switch } from '../components/ui/switch'
import { gymUid } from '../lib/gym'
import { ErrorText, useLoad } from '../ui'

const STEPS = ['Your gym', 'Plans', 'Team', 'Done']
// typical small-town to metro Indian gym prices; the owner edits them on screen
const SUGGESTED = [
  ['Monthly', 1, 0, 1500], ['3 Months', 3, 0, 4000], ['6 Months', 6, 0, 7500], ['Yearly', 12, 0, 13000], ['Day Pass', 0, 1, 150],
]
export const ROLES = [['reception', 'Reception'], ['trainer', 'Trainer'], ['owner', 'Owner (full access)']]

function Stepper({ step }) {
  return (
    <ol className="flex items-center gap-2" aria-label="Setup progress">
      {STEPS.map((s, i) => (
        <li key={s} className="flex flex-1 items-center gap-2" aria-current={i === step ? 'step' : undefined}>
          <span className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${i < step ? 'bg-primary text-primary-foreground' : i === step ? 'border-2 border-primary text-primary' : 'border text-muted-foreground'}`}>
            {i < step ? <Check className="size-4" /> : i + 1}
          </span>
          <span className={`hidden text-sm sm:inline ${i === step ? 'font-semibold' : 'text-muted-foreground'}`}>{s}</span>
          {i < STEPS.length - 1 && <span className={`h-px flex-1 ${i < step ? 'bg-primary' : 'bg-border'}`} />}
        </li>
      ))}
    </ol>
  )
}

function GymStep({ onNext }) {
  const { user, setUser } = useAuth()
  const g = user.gym
  const [f, setF] = useState({ address: g.address, phone: g.phone, gst_registered: g.gst_registered, gstin: g.gstin, admission_fee: String(g.admission_fee / 100) })
  const [error, setError] = useState('')
  const save = async (e) => {
    e.preventDefault()
    try {
      setUser({ ...user, gym: await api('gym/', { method: 'PATCH', body: { ...f, admission_fee: toPaise(f.admission_fee) } }) })
      onNext()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <form onSubmit={save} className="space-y-5">
      <div><h2 className="text-xl font-semibold">Tell us about {g.name}</h2><p className="text-sm text-muted-foreground">This goes on your bills.</p></div>
      <div className="space-y-1.5"><Label htmlFor="ad">Address</Label><textarea id="ad" rows="2" className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="ph">Gym phone</Label><Input id="ph" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor="af">Admission fee ₹ (0 if none)</Label><Input id="af" type="number" min="0" value={f.admission_fee} onChange={(e) => setF({ ...f, admission_fee: e.target.value })} /></div>
      </div>
      <div className="flex items-center justify-between rounded-lg border p-3">
        <Label htmlFor="gst" className="flex-1">GST registered? <span className="block text-xs font-normal text-muted-foreground">Turn on to issue GST tax invoices</span></Label>
        <Switch id="gst" checked={f.gst_registered} onCheckedChange={(v) => setF({ ...f, gst_registered: v })} />
      </div>
      {f.gst_registered && <div className="space-y-1.5"><Label htmlFor="gn">GSTIN</Label><Input id="gn" maxLength={15} className="font-mono uppercase" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} /></div>}
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end"><button className="btn">Continue</button></div>
    </form>
  )
}

function PlansStep({ onNext }) {
  const { data: existing } = useLoad('plans/')
  const [rows, setRows] = useState(SUGGESTED.map(([name, months, days, price]) => ({ name, months, days, price: String(price), on: true })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const have = existing?.results ?? []
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      for (const r of rows.filter((r) => r.on && !have.some((p) => p.name === r.name))) {
        await api('plans/', { method: 'POST', body: { name: r.name, kind: 'membership', months: r.months, days: r.days, price: toPaise(r.price) } })
      }
      toast.success('Membership plans saved')
      onNext()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
    setBusy(false)
  }
  return (
    <div className="space-y-5">
      <div><h2 className="text-xl font-semibold">Membership plans</h2><p className="text-sm text-muted-foreground">Tick the plans you sell and set your prices (GST included). You can change these any time.</p></div>
      <ul className="divide-y rounded-lg border">
        {rows.map((r, i) => {
          const exists = have.some((p) => p.name === r.name)
          return (
            <li key={r.name} className="flex items-center gap-3 p-3">
              <Checkbox id={`p${i}`} checked={r.on || exists} disabled={exists} onCheckedChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, on: !!v } : x)))} />
              <Label htmlFor={`p${i}`} className="flex-1">{r.name}{exists && <span className="ml-2 text-xs font-normal text-muted-foreground">already added</span>}</Label>
              <div className="relative w-32"><span className="absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
                <Input aria-label={`${r.name} price`} type="number" min="0" className="pl-7" disabled={!r.on || exists} value={r.price}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} /></div>
            </li>
          )
        })}
      </ul>
      <ErrorText>{error}</ErrorText>
      <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onNext}>Skip</button><button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save plans'}</button></div>
    </div>
  )
}

function TeamStep({ onNext }) {
  const { user } = useAuth()
  const { data, reload } = useLoad('staff/')
  const [f, setF] = useState({ first_name: '', email: '', username: '', role: 'reception', password: '' })
  const [error, setError] = useState('')
  const add = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await api('staff/', { method: 'POST', body: f })
      toast.success(`${f.first_name || f.username} can now sign in`)
      setF({ first_name: '', email: '', username: '', role: 'reception', password: '' })
      reload()
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  const others = (data?.results ?? []).filter((s) => s.id !== user.id)
  return (
    <div className="space-y-5">
      <div><h2 className="text-xl font-semibold">Add your team</h2><p className="text-sm text-muted-foreground">Each person gets their own login, so bills and cash are tracked by who took them.</p></div>
      <form onSubmit={add} className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="tn">Name *</Label><Input id="tn" required value={f.first_name} onChange={(e) => setF({ ...f, first_name: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor="tr">Role</Label><FormSelect id="tr" value={f.role} onChange={(v) => setF({ ...f, role: v })} options={ROLES} /></div>
        <div className="space-y-1.5"><Label htmlFor="te">Email *</Label><Input id="te" type="email" required placeholder="priya@yourgym.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
        <div className="space-y-1.5"><Label htmlFor="tu">Username *</Label><Input id="tu" required autoCapitalize="none" placeholder="e.g. priya" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></div>
        <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="tp">Password *</Label><Input id="tp" type="password" autoComplete="new-password" required minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
        <div className="sm:col-span-2"><button className="btn-ghost w-full">Add team member</button></div>
      </form>
      {others.length > 0 && (
        <ul className="space-y-2 text-sm">
          {others.map((s) => (
            <li key={s.id} className="flex justify-between rounded-lg bg-muted/50 px-3 py-2">
              <span>{s.first_name || s.username} <span className="text-muted-foreground">@{s.username} · {s.email}</span></span>
              <span className="capitalize text-muted-foreground">{s.role}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2"><button className="btn" onClick={onNext}>{others.length ? 'Continue' : 'Skip for now'}</button></div>
    </div>
  )
}

function DoneStep() {
  const { user, setUser } = useAuth()
  const nav = useNavigate()
  const toPath = useGymPath()
  const uid = gymUid(user)
  const loginUrl = `${window.location.origin}/${uid}/login`
  const finish = async (to) => {
    setUser({ ...user, gym: await api('gym/', { method: 'PATCH', body: { setup_done: true } }) })
    nav(toPath(to))
  }
  const copy = () => navigator.clipboard.writeText(loginUrl).then(() => toast.success('Workspace URL copied'))
  return (
    <div className="space-y-6 text-center">
      <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-500/15"><Check className="size-7 text-emerald-700 dark:text-emerald-400" /></div>
      <div><h2 className="text-2xl font-semibold">{user.gym.name} is ready</h2><p className="mt-1 text-sm text-muted-foreground">Share your workspace link with your team. Everyone signs in with their email or username.</p></div>
      <div className="mx-auto w-full max-w-md rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 px-6 py-4 text-left">
        <div className="text-xs font-medium text-muted-foreground">Your login: keep these safe</div>
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2">
          <dt className="text-sm text-muted-foreground">Workspace URL</dt>
          <dd className="flex min-w-0 items-center gap-2 font-mono text-sm font-semibold">
            <span className="truncate">{loginUrl}</span>
            <button type="button" onClick={copy} className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Copy workspace link"><Copy className="size-4" /></button>
          </dd>
          <dt className="text-sm text-muted-foreground">Email</dt><dd className="truncate font-mono text-sm font-semibold">{user.email}</dd>
          <dt className="text-sm text-muted-foreground">Username</dt><dd className="font-mono text-sm font-semibold">{user.username}</dd>
          <dt className="text-sm text-muted-foreground">Password</dt><dd className="text-sm">the one you just created</dd>
        </dl>
      </div>
      <div className="grid gap-3 text-left sm:grid-cols-2">
        <button type="button" onClick={() => finish('/biometric')} className="card flex gap-3 p-4 text-left hover:border-primary/40"><Fingerprint className="size-5 shrink-0 text-primary" /><span><b className="block text-sm">Connect a fingerprint machine</b><span className="text-xs text-muted-foreground">ZKTeco / eSSL check-ins</span></span></button>
        <button type="button" onClick={() => finish('/settings')} className="card flex gap-3 p-4 text-left hover:border-primary/40"><MessageCircle className="size-5 shrink-0 text-primary" /><span><b className="block text-sm">Turn on WhatsApp &amp; email</b><span className="text-xs text-muted-foreground">Receipts and reminders</span></span></button>
      </div>
      <button type="button" className="btn h-11 w-full" onClick={() => finish('/members/new')}>Add your first member</button>
      <button type="button" className="text-sm text-muted-foreground hover:text-foreground" onClick={() => finish('/')}>Go to dashboard</button>
    </div>
  )
}

export default function Setup() {
  const [step, setStep] = useState(0)
  const next = () => setStep((s) => s + 1)
  return (
    <div className="min-h-screen bg-muted/40">
      <header className="flex items-center justify-between border-b bg-background px-4 py-3 sm:px-8"><Logo subtitle="Set up your gym" /><ThemeToggle /></header>
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8">
        <Stepper step={step} />
        <div className="card p-6 sm:p-8">
          {step === 0 && <GymStep onNext={next} />}
          {step === 1 && <PlansStep onNext={next} />}
          {step === 2 && <TeamStep onNext={next} />}
          {step === 3 && <DoneStep />}
        </div>
      </main>
    </div>
  )
}
