import { useCallback, useEffect, useState } from 'react'
import { api, PAYMENT_MODES, rupees, toPaise } from './api'

export function useLoad(path) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => {
    if (!path) return
    setError('')
    api(path).then(setData).catch((e) => setError(e.message))
  }, [path])
  useEffect(reload, [reload])
  return { data, error, reload }
}

const STATUS = {
  active: 'bg-emerald-100 text-emerald-800',
  expiring: 'bg-amber-100 text-amber-800',
  expired: 'bg-rose-100 text-rose-800',
  frozen: 'bg-sky-100 text-sky-800',
  upcoming: 'bg-violet-100 text-violet-800',
  none: 'bg-slate-100 text-slate-600',
}

export function StatusBadge({ status }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS[status] ?? STATUS.none}`}>
      {status === 'none' ? 'No plan' : status}
    </span>
  )
}

export function PageHeader({ title, children }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-semibold text-slate-800">{title}</h1>
      <div className="flex gap-2">{children}</div>
    </div>
  )
}

export function ErrorText({ children }) {
  return children ? <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-sm text-rose-700">{children}</p> : null
}

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-lg bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-slate-400 hover:text-slate-700">×</button>
        </div>
        {children}
      </div>
    </div>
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
          <select className="input w-32" value={r.mode} onChange={(e) => set(i, 'mode', e.target.value)} aria-label="Payment mode">
            {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <input className="input" type="number" min="0" step="0.01" placeholder="Amount ₹" value={r.amount}
            onChange={(e) => set(i, 'amount', e.target.value)} aria-label="Amount in rupees" />
          {r.mode !== 'cash' && (
            <input className="input" placeholder="Ref no." value={r.reference} onChange={(e) => set(i, 'reference', e.target.value)} aria-label="Reference" />
          )}
          {rows.length > 1 && (
            <button type="button" className="px-2 text-slate-400 hover:text-rose-600" aria-label="Remove payment"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button>
          )}
        </div>
      ))}
      <div className="flex items-center justify-between text-sm">
        <button type="button" className="text-indigo-600 hover:underline" onClick={() => setRows([...rows, { mode: 'upi', amount: '', reference: '' }])}>
          + Split payment
        </button>
        {due != null && (
          <span className="text-slate-600">
            Paying {rupees(total)} · Balance after: <b>{rupees(due - total)}</b>
          </span>
        )}
      </div>
    </div>
  )
}

export const emptyPayment = () => [{ mode: 'cash', amount: '', reference: '' }]

export const paymentsPayload = (rows) =>
  rows.filter((r) => toPaise(r.amount) > 0).map((r) => ({ mode: r.mode, amount: toPaise(r.amount), reference: r.reference }))
