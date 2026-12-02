import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../api'
import { useAuth } from '../App'
import { AuthShell } from '../components/AuthShell'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { gymPath } from '../lib/gym'

const FIELDS = [
  ['gym_name', 'Gym / business name *', 'text', 'organization', 'e.g. Iron Paradise Gym'],
  ['owner_name', 'Your name *', 'text', 'name', ''],
  ['phone', 'Mobile number *', 'tel', 'tel', '98765 43210'],
  ['email', 'Email *', 'email', 'email', 'you@yourgym.com'],
  ['password', 'Create a password *', 'password', 'new-password', 'At least 8 characters'],
]

export default function Signup() {
  const { setUser } = useAuth()
  const nav = useNavigate()
  const [form, setForm] = useState(Object.fromEntries(FIELDS.map(([k]) => [k, ''])))
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setErrors({})
    try {
      await api('auth/me/')
      const { user } = await api('auth/signup/', { method: 'POST', body: form })
      toast.success(`Workspace created for ${user.gym.name}`)
      setUser(user)
      nav(gymPath(user, '/setup'))
    } catch (err) {
      // field errors come back as "field: message | field: message"
      const map = Object.fromEntries(err.message.split(' | ').map((p) => { const [k, ...v] = p.split(': '); return v.length ? [k, v.join(': ')] : ['form', p] }))
      setErrors(map)
      if (map.form) toast.error(map.form)
      setBusy(false)
    }
  }
  return (
    <AuthShell>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Start your gym on Gymora</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">Free to set up. Takes about 3 minutes.</p>
        </div>
        {FIELDS.map(([k, label, type, ac, ph]) => (
          <div key={k} className="space-y-1.5">
            <Label htmlFor={k}>{label}</Label>
            <Input id={k} type={type} autoComplete={ac} placeholder={ph} className="h-10" required
              aria-invalid={!!errors[k]} aria-describedby={errors[k] ? `${k}-err` : undefined}
              value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            {errors[k] && <p id={`${k}-err`} className="text-xs text-destructive">{errors[k]}</p>}
          </div>
        ))}
        {errors.form && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{errors.form}</p>}
        <button className="btn h-10 w-full" disabled={busy}>{busy ? 'Creating your gym…' : 'Create account'}</button>
        <p className="text-center text-sm text-muted-foreground">Already on Gymora? <Link to="/login" className="font-medium text-primary hover:underline">Sign in</Link></p>
      </form>
    </AuthShell>
  )
}
