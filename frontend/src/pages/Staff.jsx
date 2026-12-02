import { Copy, KeyRound, Lock, MapPin, Pencil, ShieldCheck, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, fmtDate } from '../api'
import { useAuth } from '../App'
import { FormSelect } from '../components/FormSelect'
import { Avatar, AvatarFallback } from '../components/ui/avatar'
import { Badge } from '../components/ui/badge'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Switch } from '../components/ui/switch'
import { gymUid } from '../lib/gym'
import { ErrorText, Modal, PageHeader, useLoad } from '../ui'
import { ROLES } from './Setup'

const ROLE_HELP = {
  owner: 'Everything, including prices, reports, staff, refunds and big discounts.',
  reception: 'Members, billing, check-in, leads, dues and cash closing. Discounts up to your set limit.',
  trainer: 'Floor view only: members, check-in and workout/diet plans (no financial data).',
}

function StaffForm({ staff, branches, onClose, onDone }) {
  const [f, setF] = useState({
    first_name: staff?.first_name ?? '', last_name: staff?.last_name ?? '', username: staff?.username ?? '', phone: staff?.phone ?? '',
    email: staff?.email ?? '', role: staff?.role ?? 'reception', branch: staff?.branch ? String(staff.branch) : '',
    restrict_to_branch: staff?.restrict_to_branch ?? false, is_active: staff?.is_active ?? true, password: '',
  })
  const [error, setError] = useState('')
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const body = {
      ...f,
      branch: f.branch || null,
      restrict_to_branch: f.role === 'owner' ? false : f.restrict_to_branch,
    }
    if (!body.password) delete body.password
    try {
      onDone(await api(staff ? `staff/${staff.id}/` : 'staff/', { method: staff ? 'PATCH' : 'POST', body }), !staff)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title={staff ? `Edit ${staff.first_name || staff.username}` : 'Add a team member'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="fn">First name *</Label><Input id="fn" required value={f.first_name} onChange={set('first_name')} /></div>
          <div className="space-y-1.5"><Label htmlFor="ln">Last name</Label><Input id="ln" value={f.last_name} onChange={set('last_name')} /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="em">Email *</Label><Input id="em" type="email" required placeholder="priya@yourgym.com" value={f.email} onChange={set('email')} /></div>
          <div className="space-y-1.5"><Label htmlFor="un">Username *</Label><Input id="un" required autoCapitalize="none" placeholder="e.g. priya" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></div>
          <div className="space-y-1.5"><Label htmlFor="ph">Mobile</Label><Input id="ph" inputMode="tel" value={f.phone} onChange={set('phone')} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="ro">Role</Label>
            <FormSelect id="ro" value={f.role} onChange={(v) => setF({ ...f, role: v, restrict_to_branch: v === 'owner' ? false : f.restrict_to_branch })} options={ROLES} />
          </div>
          <div className="space-y-1.5"><Label htmlFor="br">Branch</Label><FormSelect id="br" value={f.branch} onChange={(v) => setF({ ...f, branch: v })} options={[['', 'All / main'], ...branches.map((b) => [String(b.id), b.name])]} /></div>
        </div>
        {f.role !== 'owner' && (
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <Label htmlFor="rb" className="cursor-pointer">
              Restrict to selected branch
              <span className="block text-xs font-normal text-muted-foreground">
                Locked staff only see &amp; manage their branch (they can still scan roaming members at check-in).
              </span>
            </Label>
            <Switch
              id="rb"
              checked={f.restrict_to_branch}
              onCheckedChange={(v) => setF({ ...f, restrict_to_branch: v, branch: v && !f.branch && branches[0] ? String(branches[0].id) : f.branch })}
            />
          </div>
        )}
        <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground"><ShieldCheck className="mr-1 inline size-3.5" />{ROLE_HELP[f.role]}</p>
        <div className="space-y-1.5">
          <Label htmlFor="pw">{staff ? 'New password (leave blank to keep)' : 'Password *'}</Label>
          <Input id="pw" type="password" autoComplete="new-password" required={!staff} value={f.password} onChange={set('password')} />
          <p className="text-xs text-muted-foreground">At least 8 characters; not just numbers or a common password.</p>
        </div>
        {staff && (
          <div className="flex items-center justify-between rounded-lg border p-3">
            <Label htmlFor="ac">Can sign in<span className="block text-xs font-normal text-muted-foreground">Switch off when someone leaves. Their bills stay on record.</span></Label>
            <Switch id="ac" checked={f.is_active} onCheckedChange={(v) => setF({ ...f, is_active: v })} />
          </div>
        )}
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">{staff ? 'Save changes' : 'Add team member'}</button>
      </form>
    </Modal>
  )
}

function LoginCard({ uid, staff, onClose }) {
  const loginUrl = `${window.location.origin}/${uid}/login`
  const text = `Your Gymora login\nSign in link: ${loginUrl}\nEmail: ${staff.email || '—'}\nUsername: ${staff.username}\nPassword: (the one your owner set)`
  return (
    <Modal title={`${staff.first_name || staff.username} can sign in now`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Share this workspace link and their login details. Tell them the password in person, not over chat.</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-xl border-2 border-dashed border-primary/40 bg-primary/5 p-4 text-sm">
          <dt className="text-muted-foreground">Sign-in URL</dt><dd className="truncate font-mono font-semibold">{loginUrl}</dd>
          {staff.email && <><dt className="text-muted-foreground">Email</dt><dd className="truncate font-mono font-semibold">{staff.email}</dd></>}
          <dt className="text-muted-foreground">Username</dt><dd className="font-mono font-semibold">{staff.username}</dd>
        </dl>
        <button className="btn-ghost w-full" onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('Login details copied'))}><Copy className="size-4" /> Copy login details</button>
      </div>
    </Modal>
  )
}

export default function Staff() {
  const { user } = useAuth()
  const uid = gymUid(user)
  const { data, error, reload } = useLoad('staff/')
  const { data: branches } = useLoad('branches/')
  const [editing, setEditing] = useState(null)
  const [created, setCreated] = useState(null)
  const staff = data?.results ?? []
  const done = (s, isNew) => {
    setEditing(null)
    reload()
    if (isNew) {
      setCreated(s)
      toast.success(`${s.first_name || s.username} added to your team`)
    } else {
      toast.success('Staff account updated')
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Staff" subtitle={`Everyone signs in at /${uid}/login using their email or username.`}>
        <button className="btn" onClick={() => setEditing('new')}><UserPlus className="size-4" /> Add team member</button>
      </PageHeader>
      <ErrorText>{error}</ErrorText>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {staff.map((s) => {
          const name = [s.first_name, s.last_name].filter(Boolean).join(' ') || s.username
          return (
            <div key={s.id} className={`card flex flex-col gap-4 p-4 ${s.is_active ? '' : 'opacity-60'}`}>
              <div className="flex items-start gap-3">
                <Avatar className="size-10 rounded-lg"><AvatarFallback className="rounded-lg bg-primary/15 font-semibold text-primary">{name.slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{name}{s.id === user.id && <span className="ml-1 text-xs font-normal text-muted-foreground">(you)</span>}</div>
                  <div className="truncate text-xs text-muted-foreground">{s.email || `@${s.username}`}</div>
                  <div className="truncate text-xs text-muted-foreground">@{s.username}{s.phone && ` · ${s.phone}`}</div>
                  {(s.branch_name || s.restrict_to_branch) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        {s.restrict_to_branch ? <Lock className="size-3 text-amber-600 dark:text-amber-400" /> : <MapPin className="size-3" />}
                        {s.branch_name || 'Assigned branch'}
                      </span>
                      {s.restrict_to_branch && <Badge variant="outline" className="h-4 px-1.5 text-[10px]">Branch-locked</Badge>}
                    </div>
                  )}
                </div>
                <Badge variant={s.role === 'owner' ? 'default' : 'secondary'} className="capitalize">{s.role}</Badge>
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{s.is_active ? (s.last_login ? `Last signed in ${fmtDate(s.last_login)}` : 'Never signed in') : 'Login switched off'}</span>
                <span className="flex gap-1">
                  <button className="btn-ghost h-8 px-2" onClick={() => setCreated(s)} aria-label={`Show login details for ${name}`}><KeyRound className="size-3.5" /></button>
                  <button className="btn-ghost h-8 px-2" onClick={() => setEditing(s)} aria-label={`Edit ${name}`}><Pencil className="size-3.5" /></button>
                </span>
              </div>
            </div>
          )
        })}
      </div>
      {editing && <StaffForm staff={editing === 'new' ? null : editing} branches={branches?.results ?? []} onClose={() => setEditing(null)} onDone={done} />}
      {created && <LoginCard uid={uid} staff={created} onClose={() => setCreated(null)} />}
    </div>
  )
}
