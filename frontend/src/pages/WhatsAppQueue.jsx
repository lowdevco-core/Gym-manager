import { Check, MessageCircle, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '../api'
import { refreshNavCounts } from '../lib/gym'
import { ErrorText, PageHeader, useLoad } from '../ui'

const LABEL = {
  welcome: 'Welcome', receipt: 'Receipt', dues: 'Payment reminder', expiry_before: 'Expiring soon', expiry_today: 'Expires today',
  expiry_after: 'Expired', lead_welcome: 'New lead', lead_day1: 'Lead follow-up', lead_day3: 'Lead follow-up', lead_day7: 'Lead follow-up',
  trial_reminder: 'Trial tomorrow', trial_after: 'After trial', absence: 'Missed you', winback: 'Win-back', birthday: 'Birthday', review: 'Review request',
}
const when = (t) => new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export default function WhatsAppQueue() {
  const { data, error, reload } = useLoad('messages/?channel=whatsapp&status=to_send')
  const [busy, setBusy] = useState(null)
  const rows = data?.results ?? []

  const finish = async (m, skip = false) => {
    setBusy(m.id)
    try {
      await api(`messages/${m.id}/done/`, { method: 'POST', body: { skip } })
      reload()
      refreshNavCounts()
      toast.success(skip ? 'Message skipped' : 'Marked as sent')
    } catch (e) {
      toast.error(e.message)
    }
    setBusy(null)
  }
  const send = (m) => {
    window.open(m.whatsapp, '_blank', 'noopener') // WhatsApp opens with the text ready; staff tap Send there
    finish(m)
  }

  return (
    <div className="space-y-4">
      <PageHeader title="WhatsApp to send" subtitle="Each message opens in WhatsApp with the text ready. Tap Send there. It goes from your gym's own number, free.">
        {data && <span className="rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">{data.count} waiting</span>}
      </PageHeader>
      <ErrorText>{error}</ErrorText>
      {data && rows.length === 0 && (
        <div className="card flex flex-col items-center gap-2 py-12 text-center">
          <div className="rounded-full bg-emerald-500/15 p-3"><Check className="size-6 text-emerald-700 dark:text-emerald-400" /></div>
          <div className="font-medium">All caught up</div>
          <p className="text-sm text-muted-foreground">New receipts, reminders and follow-ups will appear here.</p>
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((m) => (
          <div key={m.id} className="card flex flex-col gap-3 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-medium">{m.name ?? m.to}</div>
                <div className="text-xs text-muted-foreground">{m.to} · {when(m.created_at)}</div>
              </div>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{LABEL[m.template] ?? m.template}</span>
            </div>
            <p className="rounded-lg bg-muted/60 p-3 text-sm leading-relaxed break-words whitespace-pre-line">{m.body}</p>
            <div className="mt-auto flex gap-2">
              <button className="btn flex-1 bg-[#25D366] text-[#0b3d1f] hover:bg-[#25D366]/90" disabled={busy === m.id} onClick={() => send(m)}>
                <MessageCircle className="size-4" /> Open in WhatsApp
              </button>
              <button className="btn-ghost" disabled={busy === m.id} onClick={() => finish(m, true)} aria-label={`Skip message to ${m.name ?? m.to}`}><X className="size-4" /> Skip</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
