import { MailCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '../api'
import { AuthShell } from '../components/AuthShell'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { ErrorText } from '../ui'

export function ForgotPassword({ gym = null }) {
  const [identifier, setIdentifier] = useState('')
  const [sent, setSent] = useState('')
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await api('auth/me/')
      const r = await api('auth/forgot/', {
        method: 'POST',
        body: { ...(gym?.uid ? { gym_code: gym.uid } : {}), identifier },
      })
      setSent(r.detail)
      toast.success('Reset instructions sent if account exists')
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  const backTo = gym ? `/${gym.uid}/login` : '/login'
  return (
    <AuthShell>
      {sent ? (
        <div className="space-y-4 text-center">
          <div className="mx-auto w-fit rounded-2xl bg-primary/10 p-4"><MailCheck className="size-8 text-primary" /></div>
          <h1 className="text-2xl font-semibold">Check your email</h1>
          <p className="text-sm text-muted-foreground">{sent}</p>
          <Link to={backTo} className="btn w-full">Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Forgot password</h1>
            <p className="mt-1.5 text-sm text-muted-foreground">
              {gym ? `We'll email a reset link to your account at ${gym.name}.` : 'Enter the email address on your login and we’ll email a reset link.'}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="u">{gym ? 'Email or username' : 'Email'}</Label>
            <Input
              id="u"
              type={gym ? 'text' : 'email'}
              className="h-10"
              autoCapitalize="none"
              placeholder={gym ? 'you@gym.com or owner' : 'you@gym.com'}
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </div>
          <ErrorText>{error}</ErrorText>
          <button className="btn h-10 w-full">Send reset link</button>
          <p className="text-center text-sm text-muted-foreground"><Link to={backTo} className="font-medium text-primary hover:underline">Back to sign in</Link></p>
        </form>
      )}
    </AuthShell>
  )
}

export function ResetPassword({ gym = null }) {
  const [params] = useSearchParams()
  const [pw, setPw] = useState('')
  const [done, setDone] = useState(null)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await api('auth/me/')
      const r = await api('auth/reset/', { method: 'POST', body: { u: params.get('u'), t: params.get('t'), password: pw } })
      setDone(r)
      toast.success('Password updated')
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <AuthShell>
      {done ? (
        <div className="space-y-4 text-center">
          <h1 className="text-2xl font-semibold">Password changed</h1>
          <p className="text-sm text-muted-foreground">
            Sign in with <b className="font-mono">{done.email || done.username}</b>.
          </p>
          <Link to={`/${done.uid || gym?.uid || ''}/login`} className="btn w-full">Sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-5">
          <div><h1 className="text-3xl font-semibold tracking-tight">Set a new password</h1></div>
          <div className="space-y-2">
            <Label htmlFor="np">New password</Label>
            <Input id="np" type="password" autoComplete="new-password" className="h-10" required value={pw} onChange={(e) => setPw(e.target.value)} />
            <p className="text-xs text-muted-foreground">At least 8 characters; not just numbers or a common password.</p>
          </div>
          <ErrorText>{error}</ErrorText>
          <button className="btn h-10 w-full">Save new password</button>
        </form>
      )}
    </AuthShell>
  )
}
