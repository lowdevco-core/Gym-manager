import { CalendarClock, CheckCircle2, IndianRupee, MessageCircle, Plus, ScanLine, TriangleAlert, UserPlus, Users, UserX, Wallet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { api, fmtDate, modeLabel, plural, rupees } from '../api'
import { useAuth, useBranch, useGymPath } from '../App'
import { Badge } from '../components/ui/badge'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { ErrorText, PageHeader, useLoad } from '../ui'

const TONES = {
  default: 'bg-primary/10 text-primary',
  good: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  bad: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
}

function Stat({ label, value, to, icon: Icon, tone = 'default', hint }) {
  const toPath = useGymPath()
  const body = (
    <div className={`card flex h-full items-start justify-between gap-3 p-4 transition-colors ${to ? 'hover:border-primary/40 hover:bg-accent/30' : ''}`}>
      <div className="min-w-0">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <div className="mt-1.5 truncate text-2xl font-semibold tracking-tight">{value}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
      {Icon && <div className={`rounded-lg p-2 ${TONES[tone]}`}><Icon className="size-4" /></div>}
    </div>
  )
  return to ? <Link to={toPath(to)} className="block rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">{body}</Link> : body
}

const chartConfig = { total: { label: 'Collected', color: 'var(--chart-1)' } }

function CollectionChart({ data }) {
  const rows = data.map((r) => ({ day: new Date(r.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), total: r.total / 100 }))
  const total = data.reduce((s, r) => s + r.total, 0)
  return (
    <div className="card min-w-0 overflow-hidden lg:col-span-2">
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h2 className="font-semibold">Collections</h2>
          <p className="text-sm text-muted-foreground">Last 14 days</p>
        </div>
        <div className="text-right text-2xl font-semibold tracking-tight">{rupees(total)}</div>
      </div>
      <ChartContainer config={chartConfig} className="h-56 w-full min-w-0" aria-label={`Collections over the last 14 days, ${rupees(total)} in total`}>
        <AreaChart data={rows} margin={{ left: 4, right: 4, top: 4 }}>
          <defs>
            <linearGradient id="fillTotal" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-total)" stopOpacity={0.35} />
              <stop offset="95%" stopColor="var(--color-total)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
          <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v) => `₹${v >= 1000 ? `${v / 1000}k` : v}`} />
          <ChartTooltip content={<ChartTooltipContent formatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`} />} />
          <Area dataKey="total" type="monotone" stroke="var(--color-total)" strokeWidth={2} fill="url(#fillTotal)" />
        </AreaChart>
      </ChartContainer>
    </div>
  )
}

const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0)

function Approvals({ onChange }) {
  const toPath = useGymPath()
  const { data, reload } = useLoad('discount-requests/?status=pending')
  const [error, setError] = useState('')
  const decide = async (id, approve) => {
    try {
      await api(`discount-requests/${id}/decide/`, { method: 'POST', body: { approve } })
      toast.success(approve ? 'Discount approved' : 'Discount rejected')
      reload()
      onChange()
    } catch (e) {
      setError(e.message)
      toast.error(e.message)
    }
  }
  if (!data?.results.length) return null
  return (
    <div className="card border-amber-500/40 bg-amber-500/15">
      <h2 className="mb-2 font-semibold">Discount approvals waiting</h2>
      <ErrorText>{error}</ErrorText>
      <ul className="divide-y divide-amber-500/20 text-sm">
        {data.results.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span><b>{rupees(r.amount)}</b> off for <Link className="text-primary hover:underline" to={toPath(`/members/${r.member}`)}>{r.member_name}</Link> · {r.reason} <span className="text-muted-foreground">(asked by {r.requested_by})</span></span>
            <span className="flex gap-2">
              <button className="btn px-3 py-1" onClick={() => decide(r.id, true)}>Approve</button>
              <button className="btn-ghost px-3 py-1" onClick={() => decide(r.id, false)}>Reject</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function DropOffRadar() {
  const toPath = useGymPath()
  const { data, reload } = useLoad('members/at-risk/')
  const [tier, setTier] = useState('absent')
  const [nudgingId, setNudgingId] = useState(null)

  const rows = useMemo(() => data ?? [], [data])
  const absentRows = useMemo(() => rows.filter((m) => m.days_absent != null && m.days_absent >= 7), [rows])
  const criticalRows = useMemo(() => rows.filter((m) => m.days_absent != null && m.days_absent >= 14), [rows])
  const midRows = useMemo(() => rows.filter((m) => m.days_absent != null && m.days_absent >= 7 && m.days_absent < 14), [rows])
  const visible = tier === '14+' ? criticalRows : tier === '7-13' ? midRows : tier === 'all' ? rows : absentRows

  const sendNudge = async (m) => {
    window.open(m.whatsapp, '_blank', 'noopener,noreferrer')
    setNudgingId(m.id)
    try {
      await api(`members/${m.id}/nudge/`, { method: 'POST' })
      toast.success(`WhatsApp nudge logged for ${m.name}`)
      reload()
    } catch (e) {
      toast.error(e.message)
    } finally {
      setNudgingId(null)
    }
  }

  if (!data) return null
  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" />
            Drop-off risk radar
          </h2>
          <p className="text-xs text-muted-foreground">Active members inactive 7+ or 14+ days — send a 1-tap WhatsApp check-in before churn</p>
        </div>
        <Tabs value={tier} onValueChange={setTier}>
          <TabsList className="h-8">
            <TabsTrigger value="absent" className="text-xs">7+ days ({absentRows.length})</TabsTrigger>
            <TabsTrigger value="14+" className="text-xs">14+ days ({criticalRows.length})</TabsTrigger>
            <TabsTrigger value="7-13" className="text-xs">7–13d ({midRows.length})</TabsTrigger>
            <TabsTrigger value="all" className="text-xs">All risk ({rows.length})</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {visible.length === 0 ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
          No members in this drop-off queue right now.
        </p>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-auto text-sm">
          {visible.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Link className="font-medium hover:text-primary hover:underline" to={toPath(`/members/${m.id}`)}>{m.name}</Link>
                  {m.days_absent != null && (
                    <Badge
                      variant="secondary"
                      className={m.days_absent >= 14
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}
                    >
                      {m.days_absent}d away
                    </Badge>
                  )}
                  {m.last_nudged_at && (
                    <Badge variant="outline" className="text-[11px] font-normal">
                      Nudged {fmtDate(m.last_nudged_at)}
                    </Badge>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {m.reasons.join(' · ')}{m.branch_name ? ` · ${m.branch_name}` : ''} · ends {fmtDate(m.end_date)}
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost h-8 shrink-0 px-2.5 text-xs text-emerald-700 dark:text-emerald-400"
                disabled={nudgingId === m.id}
                onClick={() => sendNudge(m)}
              >
                <MessageCircle className="size-3.5" />
                Nudge on WhatsApp
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function Dashboard() {
  const { user } = useAuth()
  return user.role === 'trainer' ? <TrainerHome user={user} /> : <OwnerDashboard user={user} />
}

/** Trainers: who's in today and who stopped coming. No money on this screen. */
function TrainerHome({ user }) {
  const toPath = useGymPath()
  const { data: today } = useLoad('attendance/today/')
  return (
    <div className="space-y-6">
      <PageHeader title={`Hi, ${user.name.split(' ')[0]}`} subtitle={`${user.gym.name} floor today`}>
        <Link to={toPath('/checkin')} className="btn"><ScanLine className="size-4" /> Check-in</Link>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-semibold">In today ({today?.length ?? 0})</h2>
          {today?.length === 0 && <p className="text-sm text-muted-foreground">No check-ins yet.</p>}
          <ul className="space-y-2 text-sm">
            {today?.map((a) => (
              <li key={a.member} className="flex justify-between">
                <Link className="font-medium hover:text-primary hover:underline" to={toPath(`/members/${a.member}`)}>{a.name}</Link>
                <span className="text-muted-foreground">{new Date(a.time).toLocaleTimeString('en-IN', { timeStyle: 'short' })}</span>
              </li>
            ))}
          </ul>
        </div>
        <DropOffRadar />
      </div>
    </div>
  )
}

function OwnerDashboard({ user }) {
  const toPath = useGymPath()
  const { activeBranch } = useBranch()
  const { data: d, error, reload } = useLoad('dashboard/')
  if (error) return <ErrorText>{error}</ErrorText>
  if (!d) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-8 w-48 animate-pulse rounded-md bg-muted" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[...Array(8)].map((_, i) => <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />)}</div>
      </div>
    )
  }
  const hour = new Date().getHours()
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const branchText = activeBranch ? `${activeBranch.name} branch` : user.gym.name
  return (
    <div className="space-y-6">
      <PageHeader title={`${greet}, ${user.name.split(' ')[0]}`} subtitle={`Here is ${branchText} today.`}>
        <Link to={toPath('/checkin')} className="btn-ghost"><ScanLine className="size-4" /> Check-in</Link>
        <Link to={toPath('/members/new')} className="btn"><Plus className="size-4" /> New member</Link>
      </PageHeader>

      {user.role === 'owner' && d.pending_approvals > 0 && <Approvals onChange={reload} />}
      {user.gym.whatsapp_click_to_send && d.whatsapp_to_send > 0 && (
        <Link to={toPath('/whatsapp')} className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm hover:bg-emerald-500/15">
          <span className="flex items-center gap-2 font-medium"><MessageCircle className="size-4 text-emerald-700 dark:text-emerald-400" /> {d.whatsapp_to_send} WhatsApp message{d.whatsapp_to_send === 1 ? '' : 's'} waiting to be sent</span>
          <span className="text-emerald-700 dark:text-emerald-400">Open &rarr;</span>
        </Link>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Collected today" value={rupees(sum(d.collection_today))} icon={IndianRupee} hint={`${rupees(d.collection_month)} this month`} />
        <Stat label="Pending dues" value={rupees(d.dues_total)} to="/dues" icon={Wallet} tone={d.dues_total ? 'bad' : 'good'} />
        <Stat label="Check-ins today" value={d.checkins_today} to="/checkin" icon={ScanLine} />
        <Stat label="Open leads" value={d.open_leads} to="/leads" icon={UserPlus} />
        <Stat label="Active members" value={d.members.active} to="/members?status=active" icon={Users} tone="good" hint={`${d.joins_month} joined this month`} />
        <Stat label="Expiring in 7 days" value={d.members.expiring} to="/members?status=expiring" icon={CalendarClock} tone="warn" />
        <Stat label="Expired" value={d.members.expired} to="/members?status=expired" icon={UserX} tone="bad" />
        <Stat label="At risk" value={d.at_risk} icon={TriangleAlert} tone={d.at_risk ? 'warn' : 'good'} hint={`${plural(d.renewals_30d.n, 'renewal')} due in 30 days`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <CollectionChart data={d.collection_trend} />
        <div className="card">
          <h2 className="mb-3 font-semibold">Today by payment mode</h2>
          {Object.keys(d.collection_today).length === 0 ? <p className="text-sm text-muted-foreground">Nothing collected yet.</p> : (
            <ul className="space-y-3 text-sm">
              {Object.entries(d.collection_today).map(([m, v]) => {
                const pct = Math.round((v / sum(d.collection_today)) * 100)
                return (
                  <li key={m}>
                    <div className="mb-1 flex justify-between"><span>{modeLabel(m)}</span><b>{rupees(v)}</b></div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
                  </li>
                )
              })}
            </ul>
          )}
          <h2 className="mt-6 mb-3 font-semibold">Dues by age</h2>
          <ul className="space-y-1.5 text-sm">
            {Object.entries(d.dues_ageing).map(([k, v]) => (
              <li key={k} className="flex justify-between"><span className="text-muted-foreground">{k} days</span><b>{rupees(v)}</b></li>
            ))}
          </ul>
        </div>
      </div>

      <DropOffRadar />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <h2 className="mb-3 font-semibold">Expiring this week</h2>
          {d.expiring_list.length === 0 ? <p className="text-sm text-muted-foreground">No one.</p> : (
            <ul className="space-y-2 text-sm">
              {d.expiring_list.map((m) => (
                <li key={m.id} className="flex justify-between">
                  <Link className="font-medium hover:text-primary hover:underline" to={toPath(`/members/${m.id}`)}>{m.name}</Link>
                  <span className="text-muted-foreground">{fmtDate(m.last_end)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <h2 className="mb-3 font-semibold">Top dues</h2>
          {d.top_defaulters.length === 0 ? <p className="text-sm text-muted-foreground">No pending dues.</p> : (
            <ul className="space-y-2 text-sm">
              {d.top_defaulters.map((t, i) => <li key={i} className="flex justify-between"><span>{t.name}</span><b className="text-rose-700 dark:text-rose-400">{rupees(t.balance)}</b></li>)}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
