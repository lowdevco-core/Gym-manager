import { Building2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../api'
import { useAuth } from '../App'
import { AuthShell } from '../components/AuthShell'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { gymPath } from '../lib/gym'
import { ErrorText } from '../ui'

export default function Login({ gym = null }) {
  const { setUser } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const [form, setForm] = useState({ identifier: '', password: '' })
  const [gyms, setGyms] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value })

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    setGyms([])
    try {
      await api('auth/me/') // sets the CSRF cookie
      const res = await fetch('/api/auth/login/', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': document.cookie.split('; ').find((c) => c.startsWith('csrftoken='))?.split('=')[1] ?? '' },
        body: JSON.stringify({
          ...(gym?.uid ? { gym_code: gym.uid } : {}),
          identifier: form.identifier,
          password: form.password,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        if (data?.gyms?.length) setGyms(data.gyms)
        throw new Error(data?.detail || `Request failed (${res.status})`)
      }
      const { user } = data
      const base = gymPath(user, '/')
      const stayInGym = gym?.uid && !loc.pathname.endsWith('/login') && loc.pathname.toLowerCase().startsWith(`/${gym.uid.toLowerCase()}`)
      const target = stayInGym ? `${loc.pathname}${loc.search}` : base
      toast.success(`Welcome back, ${user.name.split(' ')[0]}`)
      nav(target, { replace: true })
      setUser(user)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell>
      <form onSubmit={submit} className="space-y-5">
        <div>
          {gym && (
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
              <Building2 className="size-3.5" /> {gym.name}
            </div>
          )}
          <h1 className="text-3xl font-semibold tracking-tight">{gym ? `Sign in to ${gym.name}` : 'Welcome back'}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {gym ? 'Use your email or username and password.' : 'Sign in with your email or username to open your gym.'}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="u">Email or username</Label>
          <Input
            id="u"
            className="h-10"
            autoComplete="username"
            autoCapitalize="none"
            placeholder={gym ? 'you@gym.com or owner' : 'you@gym.com'}
            required
            value={form.identifier}
            onChange={set('identifier')}
          />
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="p">Password</Label>
            <Link to={gym ? `/${gym.uid}/forgot` : '/forgot'} className="text-xs font-medium text-primary hover:underline">Forgot password?</Link>
          </div>
          <Input id="p" type="password" className="h-10" autoComplete="current-password" required value={form.password} onChange={set('password')} />
        </div>
        <ErrorText>{error}</ErrorText>
        {gyms.length > 0 && (
          <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
            <p className="text-xs font-medium text-muted-foreground">Select your gym workspace:</p>
            <div className="flex flex-col gap-1.5">
              {gyms.map((g) => (
                <Link key={g.uid} to={`/${g.uid}/login`} className="flex items-center justify-between rounded-md border bg-background px-3 py-2 text-sm font-medium hover:border-primary/50 hover:bg-accent">
                  <span>{g.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">/{g.uid}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
        <button className="btn h-10 w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p className="text-center text-sm text-muted-foreground">
          New to Gymora?{' '}
          <Link to="/signup" className="inline-block font-medium whitespace-nowrap text-primary hover:underline">
            Create your gym&apos;s account
          </Link>
        </p>
        {!gym && <p className="text-center text-xs text-muted-foreground">Staff: use your email, or open your gym&apos;s workspace link.</p>}
      </form>
    </AuthShell>
  )
}
