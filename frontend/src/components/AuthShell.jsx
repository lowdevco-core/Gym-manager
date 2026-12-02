import { CheckCircle2 } from 'lucide-react'
import { Logo, LogoMark } from './Logo'
import { ThemeToggle } from './ThemeToggle'

const POINTS = ['Renewals and dues chased for you', 'GST bills on WhatsApp and email', 'Check-in by QR or fingerprint machine', 'Leads, staff and reports in one place']

/** Branded split screen used by login and signup. */
export function AuthShell({ children }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-orange-500 via-orange-600 to-orange-900 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div aria-hidden="true" className="absolute -right-32 -bottom-32 size-[28rem] rounded-full border-[48px] border-white/10" />
        <div aria-hidden="true" className="absolute top-24 -left-20 size-72 rounded-full bg-white/5" />
        <div className="relative flex items-center gap-3">
          <LogoMark plain className="size-10 rounded-xl bg-white/15 p-1 backdrop-blur" />
          <span className="text-2xl font-bold tracking-tight">Gymora</span>
        </div>
        <div className="relative max-w-md space-y-6">
          <h2 className="text-5xl leading-[1.05] font-bold tracking-tight">Run your gym,<br />not your diary.</h2>
          <ul className="space-y-3 text-lg text-white/90">
            {POINTS.map((p) => <li key={p} className="flex items-center gap-3"><CheckCircle2 className="size-5 shrink-0" />{p}</li>)}
          </ul>
        </div>
        <p className="relative text-sm text-white/70">Made for Indian gyms · GST ready · Works on any phone</p>
      </div>
      <div className="relative flex items-center justify-center p-6 sm:p-10">
        <div className="absolute top-4 right-4"><ThemeToggle /></div>
        <div className="w-full max-w-sm">
          <Logo className="mb-8 lg:hidden" />
          {children}
        </div>
      </div>
    </div>
  )
}
