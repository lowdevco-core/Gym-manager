import { cn } from '@/lib/utils'

export const APP_NAME = 'Gymora'

/** Gymora mark: a bold "G" whose crossbar ends in a weight plate, so the letter is also a dumbbell. Same art as public/icon.svg. */
export function LogoMark({ className, plain = false }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={cn('size-8 shrink-0', className)}>
      {!plain && (
        <>
          <defs>
            <linearGradient id="gymora-tile" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#FB923C" />
              <stop offset="0.55" stopColor="#EA580C" />
              <stop offset="1" stopColor="#9A3412" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="18" fill="url(#gymora-tile)" />
          <rect width="64" height="32" rx="18" fill="#fff" fillOpacity=".08" />
        </>
      )}
      <path d="M45.3 21.2A17 17 0 1 0 49 32H35" fill="none" stroke="#fff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="30" y="25" width="6" height="14" rx="2.5" fill="#fff" />
    </svg>
  )
}

export function Logo({ className, subtitle, size = 'md' }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <LogoMark className={size === 'lg' ? 'size-11' : 'size-9'} />
      <div className="min-w-0 leading-tight">
        <div className={cn('truncate font-bold tracking-tight', size === 'lg' ? 'text-2xl' : 'text-lg')}>
          Gym<span className="text-primary">ora</span>
        </div>
        {subtitle && <div className="truncate text-xs text-muted-foreground">{subtitle}</div>}
      </div>
    </div>
  )
}
