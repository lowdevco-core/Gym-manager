import { FormSelect } from '@/components/FormSelect'
import QRCode from 'qrcode'
import { useCallback, useEffect, useState } from 'react'
import { api, PAYMENT_MODES, rupees, toPaise } from './api'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function useLoad(path) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => {
    if (!path) return
    setError('')
    api(path).then(setData).catch((e) => setError(e.message))
  }, [path])
  useEffect(reload, [reload])
  useEffect(() => {
    if (!path) return
    window.addEventListener('gymora:branch-change', reload)
    return () => window.removeEventListener('gymora:branch-change', reload)
  }, [path, reload])
  return { data, error, reload }
}

const STATUS = {
  active: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
  expiring: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
  expired: 'bg-rose-500/15 text-rose-700 dark:text-rose-400',
  frozen: 'bg-sky-500/15 text-sky-700 dark:text-sky-400',
  upcoming: 'bg-violet-500/15 text-violet-700 dark:text-violet-400',
  none: 'bg-muted text-muted-foreground',
}

export function StatusBadge({ status }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap capitalize ${STATUS[status] ?? STATUS.none}`}>
      {status === 'none' ? 'No plan' : status}
    </span>
  )
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

export function ErrorText({ children }) {
  return children ? <p role="alert" className="rounded-md bg-rose-500/15 px-3 py-2 text-sm text-rose-700 dark:text-rose-400">{children}</p> : null
}

export function Modal({ title, onClose, children }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** Split / part payments: a list of {mode, amount (rupees), reference} rows. */
export function PaymentRows({ rows, setRows, due }) {
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)))
  const total = rows.reduce((s, r) => s + toPaise(r.amount), 0)
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <FormSelect className="w-36 shrink-0" value={r.mode} onChange={(v) => set(i, 'mode', v)} aria-label="Payment mode" options={PAYMENT_MODES} />
          <input className="input" type="number" min="0" step="0.01" placeholder="Amount ₹" value={r.amount}
            onChange={(e) => set(i, 'amount', e.target.value)} aria-label="Amount in rupees" />
          {r.mode !== 'cash' && (
            <input className="input" placeholder="Ref no." value={r.reference} onChange={(e) => set(i, 'reference', e.target.value)} aria-label="Reference" />
          )}
          {rows.length > 1 && (
            <button type="button" className="px-2 text-muted-foreground/70 hover:text-destructive" aria-label="Remove payment"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="text-primary hover:underline" onClick={() => setRows([...rows, { mode: 'upi', amount: '', reference: '' }])}>
          + Split payment
        </button>
        {due != null && (
          <span className={total > due ? 'font-medium text-destructive' : 'text-muted-foreground'}>
            {total > due
              ? `Exceeds balance due by ${rupees(total - due)}`
              : <>Paying {rupees(total)} · Balance after: <b>{rupees(due - total)}</b></>}
          </span>
        )}
      </div>
    </div>
  )
}

export const emptyPayment = () => [{ mode: 'cash', amount: '', reference: '' }]

export const paymentsPayload = (rows) =>
  rows.filter((r) => toPaise(r.amount) > 0).map((r) => ({ mode: r.mode, amount: toPaise(r.amount), reference: r.reference }))

/** QR of a upi:// link; any UPI app can scan it and the amount is filled in. */
export function UpiQr({ link, size = 160, label }) {
  const [src, setSrc] = useState('')
  useEffect(() => { QRCode.toDataURL(link, { width: size * 2, margin: 1 }).then(setSrc) }, [link, size])
  return src ? <img src={src} alt={label} width={size} height={size} /> : null
}
