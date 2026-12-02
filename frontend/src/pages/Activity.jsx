import {
  BadgePercent, Banknote, Building2, Fingerprint, KeyRound, Mail, MessageCircle, Receipt, Search, Settings, Tag, UserCheck, UserPlus, Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { modeLabel, rupees } from '../api'
import { Badge } from '../components/ui/badge'
import { Card, CardContent } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs'
import { ErrorText, PageHeader, useLoad } from '../ui'

const when = (t) => new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

const GYM_FIELD_LABELS = {
  name: 'Gym name',
  phone: 'Phone number',
  address: 'Address',
  gst_registered: 'GST registration',
  gstin: 'GSTIN',
  gst_rate: 'GST rate',
  admission_fee: 'Admission fee',
  max_reception_discount_pct: 'Reception discount limit',
  referral_discount: 'Referral reward',
  review_link: 'Google review link',
  whatsapp_click_to_send: 'WhatsApp click-to-send',
  email: 'Email & notifications',
  owner_email: 'Email & notifications',
  smtp_host: 'Email & notifications',
  smtp_port: 'Email & notifications',
  smtp_security: 'Email & notifications',
  smtp_user: 'Email & notifications',
  smtp_password: 'Email & notifications',
  smtp_from: 'Email & notifications',
  upi_id: 'Online payments',
  razorpay_key_id: 'Online payments',
  razorpay_key_secret: 'Online payments',
  razorpay_webhook_secret: 'Online payments',
  setup_done: 'Setup wizard status',
}

const MEMBER_FIELD_LABELS = {
  name: 'Name',
  phone: 'Mobile number',
  email: 'Email',
  dob: 'Date of birth',
  gender: 'Gender',
  address: 'Address',
  gstin: 'GSTIN',
  branch: 'Branch',
  biometric_id: 'Biometric ID',
  workout_plan: 'Workout plan',
  diet_plan: 'Diet plan',
  referred_by: 'Referrer',
}

const STAFF_FIELD_LABELS = {
  first_name: 'First name',
  last_name: 'Last name',
  username: 'Username',
  phone: 'Mobile number',
  email: 'Email',
  role: 'Role',
  branch: 'Branch',
  restrict_to_branch: 'Branch lock',
  is_active: 'Login access',
}

const TEMPLATE_LABELS = {
  welcome: 'Welcome message',
  invoice: 'Invoice',
  receipt: 'Payment receipt',
  dues: 'Payment reminder',
  expiry_before: 'Renewal reminder',
  expiry_today: 'Expires today',
  expiry_after: 'Expired follow-up',
  owner_report: 'Daily owner report',
  monthly_report: 'Monthly report',
  lead_welcome: 'Lead welcome',
  lead_day1: 'Lead follow-up (Day 1)',
  lead_day3: 'Lead follow-up (Day 3)',
  lead_day7: 'Lead follow-up (Day 7)',
  trial_reminder: 'Trial reminder',
  trial_after: 'After trial follow-up',
  absence: 'Missed workout alert',
  winback: 'Win-back message',
  birthday: 'Birthday wish',
  review: 'Review request',
  password_reset: 'Password reset',
  app_link: 'Member app sign-in link',
  test: 'Test email',
}

const MSG_STATUS = {
  sent: { label: 'Sent', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  queued: { label: 'Queued', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-400' },
  to_send: { label: 'Waiting in WhatsApp', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-400' },
  failed: { label: 'Failed', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-400' },
  skipped: { label: 'Skipped', cls: 'bg-muted text-muted-foreground' },
}

const uniqLabels = (fields = [], map = {}) => {
  const seen = []
  for (const f of fields) {
    const label = map[f] || f.replaceAll('_', ' ')
    if (!seen.includes(label)) seen.push(label)
  }
  return seen
}

function formatAudit(a) {
  const d = a.details ?? {}
  const target = a.target || d.name || d.number || d.code || (a.object_id ? `#${a.object_id}` : '')
  switch (a.action) {
    case 'gym.signup':
      return { category: 'Workspace', icon: Building2, title: 'Created gym workspace', summary: target || 'New gym account initialized' }
    case 'gym.update': {
      const changed = uniqLabels(d.fields, GYM_FIELD_LABELS)
      return {
        category: 'Settings',
        icon: Settings,
        title: 'Updated gym settings',
        summary: changed.length ? `Updated: ${changed.join(', ')}` : 'Saved gym configuration',
      }
    }
    case 'staff.create':
      return { category: 'Team', icon: UserPlus, title: 'Added team member', summary: target ? `Created login for ${target}` : 'Added a new staff login' }
    case 'staff.update': {
      const changed = uniqLabels(d.fields, STAFF_FIELD_LABELS)
      return {
        category: 'Team',
        icon: Users,
        title: `Updated team member${target ? ` · ${target}` : ''}`,
        summary: changed.length ? `Changed: ${changed.join(', ')}` : 'Updated account details',
      }
    }
    case 'password.reset':
      return { category: 'Security', icon: KeyRound, title: 'Reset password', summary: target ? `Password changed for ${target}` : 'Password reset completed' }
    case 'member.create':
      return { category: 'Members', icon: UserPlus, title: 'Added new member', summary: target || 'New member profile created' }
    case 'member.update': {
      const changed = uniqLabels(d.fields, MEMBER_FIELD_LABELS)
      return {
        category: 'Members',
        icon: UserCheck,
        title: `Updated member${target ? ` · ${target}` : ''}`,
        summary: changed.length ? `Updated: ${changed.join(', ')}` : 'Updated member details',
      }
    }
    case 'member.app_link':
      return { category: 'Members', icon: Mail, title: 'Sent member app link', summary: target ? `Emailed sign-in link to ${target}` : 'Sent member portal invite' }
    case 'member.import': {
      const bal = d.opening_balance > 0 ? ` (${rupees(d.opening_balance)} opening dues)` : ''
      return { category: 'Members', icon: Users, title: 'Bulk imported members', summary: d.count ? `Imported ${d.count} members${bal}` : 'Bulk member import' }
    }
    case 'member.nudge':
      return { category: 'Members', icon: MessageCircle, title: 'Sent drop-off WhatsApp nudge', summary: target ? `Checked in with ${target}${d.days_absent ? ` (${d.days_absent}d absent)` : ''}` : 'Sent member check-in nudge' }
    case 'admission.waive':
      return { category: 'Billing', icon: BadgePercent, title: 'Waived admission fee', summary: target ? `Admission fee waived for ${target}` : 'Admission fee waived' }
    case 'invoice.create': {
      const parts = [d.number || target, typeof d.total === 'number' ? `Total ${rupees(d.total)}` : '']
      if (d.discount > 0) parts.push(`Discount ${rupees(d.discount)}`)
      return { category: 'Billing', icon: Receipt, title: 'Created invoice', summary: parts.filter(Boolean).join(' · ') }
    }
    case 'payment.create': {
      const parts = [
        typeof d.amount === 'number' ? rupees(d.amount) : '',
        d.mode ? `via ${modeLabel(d.mode)}` : '',
        d.invoice ? `for ${d.invoice}` : '',
      ]
      return { category: 'Payments', icon: Banknote, title: 'Recorded payment', summary: parts.filter(Boolean).join(' ') }
    }
    case 'creditnote.create': {
      const parts = [
        typeof d.amount === 'number' ? `${rupees(d.amount)} credit` : '',
        d.invoice ? `on invoice ${d.invoice}` : '',
        d.reason ? `Reason: ${d.reason}` : '',
      ]
      return { category: 'Billing', icon: Receipt, title: 'Issued credit note', summary: parts.filter(Boolean).join(' · ') }
    }
    case 'membership.freeze': {
      const parts = [
        target || 'Membership',
        d.days ? `Frozen for ${d.days} days` : '',
        d.new_end ? `New end date: ${d.new_end}` : '',
        d.fee > 0 ? `Fee ${rupees(d.fee)}` : '',
      ]
      return { category: 'Members', icon: UserCheck, title: 'Froze membership', summary: parts.filter(Boolean).join(' · ') }
    }
    case 'cash.close': {
      const diff = d.difference ?? 0
      const diffText = diff === 0 ? 'Matched register' : diff < 0 ? `${rupees(Math.abs(diff))} short` : `${rupees(diff)} excess`
      return {
        category: 'Cash',
        icon: Banknote,
        title: 'Closed day-end cash',
        summary: `Counted ${rupees(d.counted)} vs system ${rupees(d.system)} (${diffText})`,
      }
    }
    case 'plan.create':
    case 'plan.update': {
      const price = d.data?.price != null ? ` · ${rupees(Number(d.data.price))}` : ''
      return {
        category: 'Plans',
        icon: Tag,
        title: a.action === 'plan.create' ? 'Created membership plan' : 'Updated membership plan',
        summary: `${target || d.data?.name || 'Plan'}${price}`,
      }
    }
    case 'coupon.create':
    case 'coupon.update':
      return {
        category: 'Offers',
        icon: BadgePercent,
        title: a.action === 'coupon.create' ? 'Created offer coupon' : 'Updated offer coupon',
        summary: target || d.code || d.data?.code || 'Coupon updated',
      }
    case 'discount.request':
      return {
        category: 'Approvals',
        icon: BadgePercent,
        title: 'Requested extra discount',
        summary: `${rupees(d.amount)} discount requested for ${target || d.member}`,
      }
    case 'discount.approved':
    case 'discount.rejected':
      return {
        category: 'Approvals',
        icon: BadgePercent,
        title: a.action === 'discount.approved' ? 'Approved discount request' : 'Rejected discount request',
        summary: `${rupees(d.amount)}${target ? ` for ${target}` : ''}`,
      }
    case 'expense.create':
    case 'expense.update':
    case 'expense.delete': {
      const cat = d.category || d.data?.category
      const amt = d.amount ?? (d.data?.amount != null ? Number(d.data.amount) : null)
      const label = cat ? cat[0].toUpperCase() + cat.slice(1) : 'Expense'
      return {
        category: 'Expenses',
        icon: Receipt,
        title: a.action === 'expense.create' ? 'Added expense' : a.action === 'expense.delete' ? 'Deleted expense' : 'Updated expense',
        summary: [label, typeof amt === 'number' ? rupees(amt) : '', d.date || ''].filter(Boolean).join(' · '),
      }
    }
    case 'lead.create':
    case 'lead.update':
    case 'lead.convert':
      return {
        category: 'Leads',
        icon: UserPlus,
        title: a.action === 'lead.create' ? 'Added new enquiry' : a.action === 'lead.convert' ? 'Converted enquiry to member' : 'Updated enquiry',
        summary: [target || d.name, d.member ? `Member ${d.member}` : '', d.source ? `via ${d.source.replaceAll('_', ' ')}` : ''].filter(Boolean).join(' · '),
      }
    case 'device.create':
    case 'device.delete':
      return {
        category: 'Biometric',
        icon: Fingerprint,
        title: a.action === 'device.create' ? 'Added biometric machine' : 'Removed biometric machine',
        summary: [target, d.serial ? `Serial ${d.serial}` : ''].filter(Boolean).join(' · '),
      }
    default: {
      const act = String(a.action || 'activity')
      return {
        category: 'Activity',
        icon: Settings,
        title: act.replaceAll('.', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        summary: target || '—',
      }
    }
  }
}

export default function Activity() {
  const [tab, setTab] = useState('audit')
  const [search, setSearch] = useState('')
  const auditRes = useLoad(tab === 'audit' ? 'audit/' : null)
  const msgRes = useLoad(tab === 'messages' ? 'messages/' : null)
  const error = tab === 'audit' ? auditRes.error : msgRes.error

  const auditItems = useMemo(() => {
    if (tab !== 'audit') return []
    const rows = (auditRes.data?.results ?? []).map((a) => ({ ...a, view: formatAudit(a) }))
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((a) =>
      [a.user, a.view.title, a.view.summary, a.view.category].some((v) => String(v || '').toLowerCase().includes(q))
    )
  }, [tab, auditRes.data, search])

  const messageItems = useMemo(() => {
    if (tab !== 'messages') return []
    const rows = msgRes.data?.results ?? []
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((m) =>
      [m.name, m.to, m.subject, m.body, TEMPLATE_LABELS[m.template] || m.template].some((v) => String(v || '').toLowerCase().includes(q))
    )
  }, [tab, msgRes.data, search])

  return (
    <div className="space-y-5">
      <PageHeader title="Activity" subtitle="Everything your team has done and every notification sent to members.">
        <Tabs value={tab} onValueChange={(v) => { setTab(v); setSearch('') }}>
          <TabsList>
            <TabsTrigger value="audit">Team activity</TabsTrigger>
            <TabsTrigger value="messages">Sent messages</TabsTrigger>
          </TabsList>
        </Tabs>
      </PageHeader>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={tab === 'audit' ? 'Filter by staff, member, or action…' : 'Filter by recipient or message…'}
          className="pl-9"
          aria-label="Filter activity"
        />
      </div>

      <ErrorText>{error}</ErrorText>

      {tab === 'audit' ? (
        <Card className="py-0">
          <CardContent className="divide-y divide-border p-0">
            {auditItems.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">No matching activity yet.</div>
            ) : (
              auditItems.map((a) => {
                const Icon = a.view.icon
                return (
                  <div key={a.id} className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 rounded-lg bg-primary/10 p-2 text-primary">
                        <Icon className="size-4" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-foreground">{a.view.title}</span>
                          <Badge variant="secondary" className="text-[11px] font-medium">{a.view.category}</Badge>
                        </div>
                        <p className="text-sm break-words text-muted-foreground">{a.view.summary}</p>
                      </div>
                    </div>
                    <div className="shrink-0 pl-11 text-xs text-muted-foreground sm:pl-0 sm:text-right">
                      <div className="font-medium text-foreground/90">{a.user || 'System'}</div>
                      <div>{when(a.created_at)}</div>
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="divide-y divide-border p-0">
            {messageItems.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">No messages sent yet.</div>
            ) : (
              messageItems.map((m) => {
                const st = MSG_STATUS[m.status] ?? { label: m.status, cls: 'bg-muted text-muted-foreground' }
                return (
                  <div key={m.id} className="space-y-2 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="rounded-lg bg-muted p-2 text-muted-foreground">
                          {m.channel === 'whatsapp' ? <MessageCircle className="size-4" /> : <Mail className="size-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{m.name || m.to || 'Recipient'}</span>
                            <Badge variant="outline" className="text-[11px]">{TEMPLATE_LABELS[m.template] ?? m.template}</Badge>
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {m.channel === 'whatsapp' ? 'WhatsApp' : 'Email'}{m.to ? ` · ${m.to}` : ''} · {when(m.created_at)}
                          </div>
                        </div>
                      </div>
                      <Badge className={st.cls}>{st.label}</Badge>
                    </div>
                    <div className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                      {m.subject && <div className="font-medium">{m.subject}</div>}
                      <div className="mt-0.5 break-words whitespace-pre-line text-muted-foreground">{m.body}</div>
                      {m.error && <div className="mt-1 text-xs text-rose-600 dark:text-rose-400">{m.error}</div>}
                    </div>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
