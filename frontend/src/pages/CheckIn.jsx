import {
  AlertTriangle, ArrowRight, Camera as CameraIcon, CheckCircle2, Clock, QrCode, ScanLine, Search, ShieldAlert,
  UserCheck, VideoOff, Volume2, VolumeX, X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, fmtDate } from '../api'
import { useAuth, useGymPath } from '../App'
import { Avatar, AvatarFallback } from '../components/ui/avatar'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { playCheckInSound } from '../lib/sound'
import { ErrorText, PageHeader, StatusBadge, useLoad } from '../ui'

const FLAG_TEXT = {
  expired: 'Membership expired',
  no_plan: 'No membership',
  not_started: 'Plan has not started yet',
  frozen: 'Membership is frozen',
  dues: 'Has unpaid dues',
  wrong_branch: 'Home-branch plan only (not valid at this branch)',
}

const TONE_FLASH = {
  green: 'border-emerald-500 bg-emerald-500/10',
  amber: 'border-amber-500 bg-amber-500/12',
  red: 'border-rose-500 bg-rose-500/15',
}

const TONE_CARD = {
  green: {
    card: 'border-emerald-500/60',
    head: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    label: 'Allow entry',
    Icon: CheckCircle2,
  },
  amber: {
    card: 'border-amber-500/75',
    head: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    label: 'Allow entry — check alert',
    Icon: AlertTriangle,
  },
  red: {
    card: 'border-rose-500/75',
    head: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
    label: 'Stop: send to desk',
    Icon: ShieldAlert,
  },
}

function initials(name = '') {
  return name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?'
}

/** Camera QR scanning where the browser supports it (Chrome on Android); otherwise type or use a USB scanner. */
function CameraScanner({ onCode }) {
  const video = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let stream, timer, stopped = false
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] })
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then((s) => {
      if (stopped) return s.getTracks().forEach((t) => t.stop())
      stream = s
      video.current.srcObject = s
      let last = ''
      timer = setInterval(async () => {
        const codes = await detector.detect(video.current).catch(() => [])
        const value = codes[0]?.rawValue
        if (value && value !== last) { last = value; onCode({ code: value }) }
        if (!value) last = ''
      }, 400)
    }).catch(() => setError('Camera not available. Search by name, member ID, or phone instead.'))
    return () => { stopped = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [onCode])
  return error ? <ErrorText>{error}</ErrorText> : <video ref={video} autoPlay playsInline muted className="w-full rounded-lg bg-black" aria-label="Camera QR scanner" />
}

export default function CheckIn() {
  const { user } = useAuth()
  const toPath = useGymPath()
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [loadingSuggest, setLoadingSuggest] = useState(false)
  const [openSuggest, setOpenSuggest] = useState(false)
  const [activeIdx, setActiveIdx] = useState(-1)
  const [result, setResult] = useState(null)
  const [flash, setFlash] = useState(null)
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem('gymora.checkin.sound') !== '0')
  const [error, setError] = useState('')
  const [camera, setCamera] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [feedTab, setFeedTab] = useState('all')
  const [feedFilter, setFeedFilter] = useState('')

  const inputRef = useRef(null)
  const boxRef = useRef(null)
  const flashTimer = useRef(null)
  const { data: today, reload } = useLoad('attendance/today/')
  const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window

  const triggerFeedback = (tone) => {
    if (soundOn) playCheckInSound(tone)
    setFlash({ tone, key: Date.now() })
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(null), 850)
  }

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const toggleSound = () => {
    const next = !soundOn
    setSoundOn(next)
    localStorage.setItem('gymora.checkin.sound', next ? '1' : '0')
    if (next) playCheckInSound('green')
  }

  // Close suggestions dropdown on outside click
  useEffect(() => {
    const onPointer = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpenSuggest(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [])

  // Debounced live search across name, member ID, and phone number
  useEffect(() => {
    const q = query.trim()
    if (!q) return
    let alive = true
    const timer = setTimeout(() => {
      setLoadingSuggest(true)
      api(`members/?q=${encodeURIComponent(q)}&checkin=1`)
        .then((d) => {
          if (!alive) return
          setSuggestions((d?.results ?? []).slice(0, 8))
          setActiveIdx(-1)
          setLoadingSuggest(false)
        })
        .catch(() => {
          if (alive) setLoadingSuggest(false)
        })
    }, 150)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [query])

  const checkIn = async ({ member_id, code }) => {
    const payload = member_id ? { member_id } : { code: String(code || '').trim() }
    if (!payload.member_id && !payload.code) return
    setSubmitting(true)
    setError('')
    setOpenSuggest(false)
    try {
      const r = await api('checkin/', { method: 'POST', body: payload })
      setResult(r)
      reload()
      const tone = r.feedback_tone || (r.allowed ? (r.flags?.length || (r.days_left != null && r.days_left <= 5) ? 'amber' : 'green') : 'red')
      triggerFeedback(tone)
      if (!r.allowed) {
        toast.error(`${r.name}: Stop — send to desk`, { description: r.flags.map((f) => FLAG_TEXT[f] ?? f).join(' · ') })
      } else if (tone === 'amber') {
        const notes = [...r.flags.map((f) => FLAG_TEXT[f] ?? f)]
        if (r.days_left != null && r.days_left >= 0 && r.days_left <= 5) {
          notes.push(r.days_left === 0 ? 'Expires today' : `Expires in ${r.days_left} day${r.days_left === 1 ? '' : 's'}`)
        }
        toast.warning(`${r.name} checked in`, { description: notes.join(' · ') })
      } else if (r.already) {
        toast.info(`${r.name} already checked in today`)
      } else {
        toast.success(`${r.name} checked in`)
      }
      setQuery('')
      setSuggestions([])
    } catch (e) {
      setResult(null)
      setError(e.message)
      triggerFeedback('red')
      toast.error(e.message)
    } finally {
      setSubmitting(false)
      inputRef.current?.focus()
    }
  }

  const checkInRef = useRef(checkIn)
  useEffect(() => { checkInRef.current = checkIn })
  const [onScan] = useState(() => (payload) => checkInRef.current(payload))

  const handleSubmit = (e) => {
    e.preventDefault()
    if (openSuggest && activeIdx >= 0 && suggestions[activeIdx]) {
      checkIn({ member_id: suggestions[activeIdx].id })
      return
    }
    checkIn({ code: query })
  }

  const handleKeyDown = (e) => {
    if (!openSuggest || suggestions.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => (i + 1) % suggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1))
    } else if (e.key === 'Escape') {
      setOpenSuggest(false)
    }
  }

  const rows = useMemo(() => today ?? [], [today])
  const flaggedCount = useMemo(() => rows.filter((r) => !r.allowed || r.flags?.length).length, [rows])
  const filteredRows = useMemo(() => {
    const q = feedFilter.trim().toLowerCase()
    return rows.filter((a) => {
      if (feedTab === 'allowed' && (!a.allowed || a.flags?.length)) return false
      if (feedTab === 'flagged' && a.allowed && !a.flags?.length) return false
      if (q && !a.name.toLowerCase().includes(q) && !a.code.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, feedTab, feedFilter])

  return (
    <div className="space-y-6">
      {flash && (
        <div
          key={flash.key}
          aria-hidden="true"
          className={`pointer-events-none fixed inset-0 z-50 border-8 transition-opacity duration-700 animate-pulse ${TONE_FLASH[flash.tone] ?? TONE_FLASH.green}`}
        />
      )}
      <PageHeader title="Front-desk check-in" subtitle="Search by member name, ID (e.g. GYM-0001), mobile number, or scan QR.">
        <Button type="button" variant="outline" onClick={toggleSound} aria-pressed={soundOn} title="Toggle kiosk audio chime & buzzer">
          {soundOn ? <Volume2 className="size-4 text-primary" /> : <VolumeX className="size-4 text-muted-foreground" />}
          {soundOn ? 'Sound on' : 'Sound muted'}
        </Button>
        {canScan && (
          <Button type="button" variant="outline" onClick={() => setCamera(!camera)}>
            {camera ? <VideoOff className="size-4" /> : <CameraIcon className="size-4" />}
            {camera ? 'Stop camera' : 'Scan with camera'}
          </Button>
        )}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left column: Search, Autocomplete, Camera & Latest Result */}
        <div className="space-y-4 lg:col-span-5">
          <Card className="py-5">
            <CardHeader className="px-5 pb-0">
              <CardTitle className="flex items-center gap-2 text-base">
                <ScanLine className="size-4 text-primary" /> Member lookup
              </CardTitle>
              <CardDescription>Start typing a name, phone number, or scan a pass</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 px-5">
              <div ref={boxRef} className="relative">
                <form onSubmit={handleSubmit} className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      ref={inputRef}
                      autoFocus
                      role="combobox"
                      aria-expanded={openSuggest && query.trim().length > 0}
                      aria-autocomplete="list"
                      aria-label="Search member by name, ID, or phone"
                      className="h-11 pr-9 pl-9 text-base"
                      placeholder="Name, ID, or mobile…"
                      value={query}
                      onFocus={() => query.trim() && setOpenSuggest(true)}
                      onChange={(e) => {
                        const v = e.target.value
                        setQuery(v)
                        if (!v.trim()) {
                          setSuggestions([])
                          setLoadingSuggest(false)
                          setActiveIdx(-1)
                          setOpenSuggest(false)
                        } else {
                          setLoadingSuggest(true)
                          setOpenSuggest(true)
                        }
                      }}
                      onKeyDown={handleKeyDown}
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => { setQuery(''); setSuggestions([]); setOpenSuggest(false); inputRef.current?.focus() }}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                        aria-label="Clear search"
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <Button type="submit" size="lg" className="h-11 px-5" disabled={submitting || !query.trim()}>
                    {submitting ? 'Checking…' : 'Check in'}
                  </Button>
                </form>

                {/* Autocomplete Suggestions Popover */}
                {openSuggest && query.trim().length > 0 && (
                  <div
                    role="listbox"
                    className="absolute right-0 left-0 z-30 mt-1.5 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl"
                  >
                    {loadingSuggest ? (
                      <div className="px-4 py-3 text-sm text-muted-foreground">Searching members…</div>
                    ) : suggestions.length === 0 ? (
                      <div className="px-4 py-3 text-sm text-muted-foreground">No members match &ldquo;{query.trim()}&rdquo;</div>
                    ) : (
                      <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                        {suggestions.map((m, idx) => (
                          <li key={m.id}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={idx === activeIdx}
                              onClick={() => checkIn({ member_id: m.id })}
                              className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-accent ${idx === activeIdx ? 'bg-accent' : ''}`}
                            >
                              <Avatar className="size-9 shrink-0 rounded-lg">
                                <AvatarFallback className="rounded-lg bg-primary/15 text-xs font-semibold text-primary">
                                  {initials(m.name)}
                                </AvatarFallback>
                              </Avatar>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-sm font-semibold">{m.name}</span>
                                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{m.code}</span>
                                </div>
                                <div className="truncate text-xs text-muted-foreground">
                                  {m.phone}{m.end_date ? ` · ends ${fmtDate(m.end_date)}` : ''}
                                </div>
                              </div>
                              <StatusBadge status={m.status} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {camera && <CameraScanner onCode={onScan} />}
              <ErrorText>{error}</ErrorText>
            </CardContent>
          </Card>

          {/* Latest Check-in Status Card */}
          {result ? (() => {
            const tone = result.feedback_tone || (result.allowed ? 'green' : 'red')
            const cfg = TONE_CARD[tone] ?? TONE_CARD.green
            const ToneIcon = cfg.Icon
            const expiringSoon = result.allowed && result.days_left != null && result.days_left >= 0 && result.days_left <= 5
            const isAlert = tone === 'amber'
            return (
              <Card
                role="status"
                className={`overflow-hidden border-2 py-0 ${cfg.card}`}
              >
                <div className={`flex items-center justify-between px-5 py-3 ${cfg.head}`}>
                  <div className="flex items-center gap-2 text-lg font-bold">
                    <ToneIcon className="size-5" />
                    {cfg.label}
                  </div>
                  {result.already && (
                    <Badge variant="secondary" className="gap-1">
                      <Clock className="size-3" /> Already in today
                    </Badge>
                  )}
                </div>
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-center gap-3.5">
                    <Avatar className="size-12 rounded-xl">
                      <AvatarFallback className="rounded-xl bg-primary/15 text-base font-bold text-primary">
                        {initials(result.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={toPath(`/members/${result.member}`)} className="truncate text-lg font-semibold hover:text-primary hover:underline">
                          {result.name}
                        </Link>
                        <Badge variant="outline" className="font-mono text-xs">{result.code}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {result.plan ? `${result.plan} · ends ${fmtDate(result.end_date)}` : 'No active membership plan'}
                        {result.branch_name ? ` · ${result.branch_name}` : ''}
                      </p>
                    </div>
                  </div>

                  {(result.flags?.length > 0 || expiringSoon) && (
                    <div className={`space-y-1.5 rounded-lg border p-3 ${isAlert ? 'border-amber-500/40 bg-amber-500/10' : 'border-rose-500/30 bg-rose-500/10'}`}>
                      {expiringSoon && (
                        <div className="flex items-center gap-2 text-sm font-medium text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="size-4 shrink-0" />
                          <span>
                            {result.days_left === 0 ? 'Membership expires today' : `Membership expires in ${result.days_left} day${result.days_left === 1 ? '' : 's'}`}
                          </span>
                        </div>
                      )}
                      {result.flags.map((f) => (
                        <div
                          key={f}
                          className={`flex items-center gap-2 text-sm font-medium ${isAlert && result.allowed ? 'text-amber-800 dark:text-amber-300' : 'text-rose-700 dark:text-rose-400'}`}
                        >
                          <AlertTriangle className="size-4 shrink-0" />
                          <span>{FLAG_TEXT[f] ?? f}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button asChild variant="outline" size="sm">
                      <Link to={toPath(`/members/${result.member}`)}>
                        View profile <ArrowRight className="size-3.5" />
                      </Link>
                    </Button>
                    {result.flags?.includes('dues') && user.role !== 'trainer' && (
                      <Button asChild size="sm">
                        <Link to={toPath('/dues')}>Collect dues</Link>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })() : (
            <Card className="border-dashed py-5">
              <CardContent className="flex items-center gap-3 px-5 text-sm text-muted-foreground">
                <div className="rounded-xl bg-muted p-2.5"><QrCode className="size-5 text-primary" /></div>
                <div>
                  <p className="font-medium text-foreground">Ready for check-ins</p>
                  <p className="text-xs">USB QR scanners work automatically when this page is open.</p>
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right column: Today's Attendance Feed */}
        <Card className="py-5 lg:col-span-7">
          <CardHeader className="gap-3 px-5 pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <UserCheck className="size-4 text-primary" /> Today&apos;s check-ins
                </CardTitle>
                <CardDescription>
                  {rows.length} {rows.length === 1 ? 'member' : 'members'} checked in today
                  {flaggedCount > 0 ? ` · ${flaggedCount} with alerts` : ''}
                </CardDescription>
              </div>
              <Tabs value={feedTab} onValueChange={setFeedTab}>
                <TabsList className="h-8">
                  <TabsTrigger value="all" className="text-xs">All ({rows.length})</TabsTrigger>
                  <TabsTrigger value="allowed" className="text-xs">Clear ({rows.length - flaggedCount})</TabsTrigger>
                  <TabsTrigger value="flagged" className="text-xs">Alerts ({flaggedCount})</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            {rows.length > 4 && (
              <Input
                placeholder="Filter today's list by name or ID…"
                value={feedFilter}
                onChange={(e) => setFeedFilter(e.target.value)}
                className="h-9"
                aria-label="Filter today's check-ins"
              />
            )}
          </CardHeader>
          <CardContent className="px-5">
            {filteredRows.length === 0 ? (
              <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">
                {rows.length === 0 ? 'No check-ins recorded today yet.' : 'No matching check-ins in this view.'}
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {filteredRows.map((a) => (
                  <li key={a.member} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar className="size-9 shrink-0 rounded-lg">
                        <AvatarFallback className={`rounded-lg text-xs font-semibold ${a.allowed ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'}`}>
                          {initials(a.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Link className="truncate text-sm font-medium hover:text-primary hover:underline" to={toPath(`/members/${a.member}`)}>
                            {a.name}
                          </Link>
                          <span className="shrink-0 font-mono text-xs text-muted-foreground">{a.code}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Checked in at {new Date(a.time).toLocaleTimeString('en-IN', { timeStyle: 'short' })}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {a.flags?.length ? (
                        a.flags.map((f) => (
                          <Badge key={f} variant="destructive" className="bg-rose-500/15 text-rose-700 hover:bg-rose-500/20 dark:text-rose-400">
                            {FLAG_TEXT[f] ?? f}
                          </Badge>
                        ))
                      ) : (
                        <Badge variant="secondary" className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                          Allowed
                        </Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
