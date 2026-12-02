import { Compass, Lock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../App'
import { gymPath } from '../lib/gym'

function Message({ icon: Icon, title, text }) {
  const { user } = useAuth() ?? {}
  const target = user ? gymPath(user, '/') : '/'
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
      <div className="rounded-2xl bg-muted p-4"><Icon className="size-8 text-muted-foreground" /></div>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      <Link to={target} className="btn mt-2">{user ? 'Back to dashboard' : 'Back to sign in'}</Link>
    </div>
  )
}

export function NoAccess({ title = "You don't have access to this page", text = 'Ask your gym owner if you need it. Your role decides which pages you can open.' }) {
  return <Message icon={Lock} title={title} text={text} />
}

export function NotFound() {
  return <Message icon={Compass} title="Page not found" text="This page doesn't exist or has moved." />
}
