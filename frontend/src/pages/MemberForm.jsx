import { ChevronsUpDown, Lock, Search, UserCheck, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../api'
import { useBranch, useGymPath } from '../App'
import { FormSelect } from '@/components/FormSelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ErrorText, PageHeader, useLoad } from '../ui'

const FIELDS = ['name', 'phone', 'email', 'dob', 'gender', 'address', 'gstin', 'branch', 'biometric_id']

function ReferrerPicker({ value, onChange, disabled = false }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    let active = true
    const timer = setTimeout(() => {
      setLoading(true)
      api(`members/?q=${encodeURIComponent(search.trim())}`)
        .then((d) => {
          if (!active) return
          setItems((d?.results ?? []).slice(0, 12))
          setLoading(false)
        })
        .catch(() => active && setLoading(false))
    }, 150)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [open, search])

  if (disabled) {
    return (
      <div className="input flex items-center justify-between bg-muted/40 text-muted-foreground">
        <span className="truncate">{value ? `${value.code ? `${value.code} · ` : ''}${value.name}` : 'None'}</span>
        <Lock className="size-3.5 shrink-0 opacity-60" />
      </div>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="flex gap-1.5">
        <PopoverTrigger asChild>
          <Button
            id="ref"
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="h-9 flex-1 justify-between font-normal"
          >
            <span className={`truncate ${value ? 'text-foreground' : 'text-muted-foreground'}`}>
              {value ? `${value.code} · ${value.name}` : 'Select referring member (optional)'}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onChange(null)}
            aria-label="Clear referring member"
          >
            <X className="size-4" />
          </Button>
        )}
      </div>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-72 p-2" align="start">
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by ID, name, or phone…"
            className="h-8 pl-8 text-sm"
            aria-label="Filter referring members"
          />
        </div>
        <div className="max-h-56 overflow-y-auto">
          {loading ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">Loading members…</p>
          ) : items.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-muted-foreground">No existing members found.</p>
          ) : (
            <ul className="space-y-0.5">
              {items.map((m) => {
                const selected = value?.id === m.id
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => { onChange(m); setOpen(false); setSearch('') }}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent ${selected ? 'bg-accent font-medium' : ''}`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{m.name}</div>
                        <div className="text-xs text-muted-foreground">{m.phone}</div>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                        {selected && <UserCheck className="size-3 text-primary" />}
                        {m.code}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

export default function MemberForm() {
  const { id } = useParams()
  const nav = useNavigate()
  const toPath = useGymPath()
  const { branches, branchId, lockedBranch } = useBranch()
  const { data: nextCode } = useLoad(id ? null : 'members/next-code/')
  const [form, setForm] = useState(() => ({
    name: '', phone: '', email: '', dob: '', gender: '', address: '', gstin: '',
    branch: !id && branchId && branchId !== 'all' ? branchId : '', biometric_id: '',
  }))
  const [memberCode, setMemberCode] = useState('')
  const [referrer, setReferrer] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    api(`members/${id}/`)
      .then((m) => {
        setForm(Object.fromEntries(FIELDS.map((k) => [k, m[k] ?? ''])))
        setMemberCode(m.code ?? '')
        if (m.referred_by) setReferrer({ id: m.referred_by, name: m.referred_by_name, code: m.referred_by_code ?? '' })
      })
      .catch((e) => setError(e.message))
  }, [id])

  const displayCode = id ? memberCode : (nextCode?.code ?? 'Assigning…')
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    const body = new FormData()
    FIELDS.forEach((k) => (k !== 'branch' || form.branch) && body.append(k, form[k]))
    if (!id && referrer?.id) body.append('referred_by', String(referrer.id))
    try {
      const m = await api(id ? `members/${id}/` : 'members/', { method: id ? 'PATCH' : 'POST', body })
      const bill = !id && e.nativeEvent.submitter?.value === 'bill'
      toast.success(id ? `${m.name} updated` : `${m.name} (${m.code}) added`)
      nav(toPath(bill ? `/members/${m.id}?bill=1` : `/members/${m.id}`))
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title={id ? 'Edit member' : 'New member'} />
      <form onSubmit={submit} className="card grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="member-code">Member ID (system generated)</label>
          <div className="relative">
            <input id="member-code" className="input bg-muted/40 pr-9 font-mono font-semibold text-foreground/90" readOnly disabled value={displayCode} />
            <Lock className="pointer-events-none absolute top-1/2 right-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          </div>
          {!id && <p className="mt-1 text-xs text-muted-foreground">Assigned automatically in sequential order.</p>}
        </div>
        <div>
          <label className="label" htmlFor="ref">Referred by</label>
          <ReferrerPicker value={referrer} onChange={setReferrer} disabled={!!id} />
        </div>
        <div><label className="label" htmlFor="name">Name *</label><input id="name" className="input" required value={form.name} onChange={set('name')} /></div>
        <div><label className="label" htmlFor="phone">Mobile *</label><input id="phone" className="input" required inputMode="tel" placeholder="98765 43210" value={form.phone} onChange={set('phone')} /></div>
        <div><label className="label" htmlFor="email">Email (receipts &amp; reminders go here)</label><input id="email" type="email" className="input" value={form.email} onChange={set('email')} /></div>
        <div><label className="label" htmlFor="dob">Date of birth</label><input id="dob" type="date" className="input" value={form.dob} onChange={set('dob')} /></div>
        <div>
          <label className="label" htmlFor="gender">Gender</label>
          <FormSelect id="gender" value={form.gender} onChange={(v) => setForm({ ...form, gender: v })}
            options={[['', 'Prefer not to say'], ['Male', 'Male'], ['Female', 'Female'], ['Other', 'Other']]} />
        </div>
        <div><label className="label" htmlFor="gstin">GSTIN (corporate members)</label><input id="gstin" className="input" maxLength="15" value={form.gstin} onChange={set('gstin')} /></div>
        {!lockedBranch && branches.length > 1 && (
          <div>
            <label className="label" htmlFor="branch">Branch</label>
            <FormSelect id="branch" value={String(form.branch ?? '')} onChange={(v) => setForm({ ...form, branch: v })}
              options={[['', 'Default / active branch'], ...branches.map((b) => [String(b.id), b.name])]} />
          </div>
        )}
        {id && <div><label className="label" htmlFor="bio">Biometric ID (fingerprint machine user no.)</label><input id="bio" className="input font-mono" inputMode="numeric" value={form.biometric_id} onChange={set('biometric_id')} /></div>}
        <div className="sm:col-span-2"><label className="label" htmlFor="address">Address</label><textarea id="address" className="input" rows="2" value={form.address} onChange={set('address')} /></div>
        <div className="sm:col-span-2"><ErrorText>{error}</ErrorText></div>
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          {!id && <button className="btn" name="action" value="bill" disabled={busy}>{busy ? 'Saving…' : 'Save & bill'}</button>}
          <button className={id ? 'btn' : 'btn-ghost'} name="action" value="save" disabled={busy}>{id ? 'Save' : 'Save without billing'}</button>
          <button type="button" className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
        </div>
      </form>
    </div>
  )
}
