import { Download, Link2, MessageCircle, Printer } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Link, useParams } from 'react-router-dom'
import { api, fmtDate, rupees, toPaise, upiLink } from '../api'
import { useAuth, useGymPath } from '../App'
import { refreshNavCounts } from '../lib/gym'
import { emptyPayment, ErrorText, Modal, PaymentRows, paymentsPayload, UpiQr, useLoad } from '../ui'

function PayModal({ inv, onClose, onDone }) {
  const [rows, setRows] = useState([{ ...emptyPayment()[0], amount: String(inv.balance / 100) }])
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const payments = paymentsPayload(rows)
    const totalPay = payments.reduce((s, p) => s + p.amount, 0)
    if (totalPay <= 0) {
      const msg = 'Enter a payment amount greater than zero.'
      setError(msg)
      toast.error(msg)
      return
    }
    if (totalPay > inv.balance) {
      const msg = `Payment (${rupees(totalPay)}) cannot exceed unpaid balance (${rupees(inv.balance)}).`
      setError(msg)
      toast.error(msg)
      return
    }
    try {
      const updated = await api(`invoices/${inv.id}/pay/`, { method: 'POST', body: { payments } })
      toast.success('Payment recorded')
      onDone(updated)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title={`Collect payment · ${inv.number}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <PaymentRows rows={rows} setRows={setRows} due={inv.balance} />
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Save payment</button>
      </form>
    </Modal>
  )
}

function CreditModal({ inv, onClose, onDone }) {
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const paise = toPaise(amount)
    if (paise <= 0 || paise > inv.balance) {
      const msg = paise <= 0
        ? 'Credit amount must be greater than zero.'
        : `Credit note (${rupees(paise)}) cannot exceed unpaid balance (${rupees(inv.balance)}).`
      setError(msg)
      toast.error(msg)
      return
    }
    try {
      const updated = await api(`invoices/${inv.id}/credit-note/`, { method: 'POST', body: { amount: paise, reason } })
      toast.success('Credit note issued')
      onDone(updated)
    } catch (err) {
      setError(err.message)
      toast.error(err.message)
    }
  }
  return (
    <Modal title="Issue credit note" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-muted-foreground">Invoices can&apos;t be edited. A credit note reduces what the member owes (up to {rupees(inv.balance)}) and keeps a record of the change.</p>
        <div>
          <label className="label" htmlFor="ca">Amount ₹ * <span className="font-normal text-muted-foreground">(max {rupees(inv.balance)})</span></label>
          <input id="ca" type="number" min="0.01" max={inv.balance / 100} step="0.01" required className="input" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div><label className="label" htmlFor="cr">Reason *</label><input id="cr" required className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <ErrorText>{error}</ErrorText>
        <button className="btn w-full">Issue credit note</button>
      </form>
    </Modal>
  )
}

export default function InvoiceView() {
  const { id } = useParams()
  const { user } = useAuth()
  const toPath = useGymPath()
  const { data, error } = useLoad(`invoices/${id}/`)
  const [override, setOverride] = useState(null)
  const [modal, setModal] = useState(null)
  const inv = override ?? data
  const gym = user.gym
  if (error) return <ErrorText>{error}</ErrorText>
  if (!inv) return <p className="text-muted-foreground">Loading…</p>
  const done = (updated) => { setOverride(updated); setModal(null); refreshNavCounts() }
  const copyLink = () => navigator.clipboard.writeText(inv.bill_link).then(() => toast.success('Bill link copied'))

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap gap-2">
        <Link to={toPath(`/members/${inv.member}`)} className="btn-ghost">← {inv.member_name}</Link>
        {inv.balance > 0 && <button className="btn" onClick={() => setModal('pay')}>Collect {rupees(inv.balance)}</button>}
        {user.role === 'owner' && inv.balance > 0 && <button className="btn-ghost" onClick={() => setModal('credit')}>Credit note</button>}
        {gym.whatsapp_click_to_send && (
          <a className="btn-ghost" href={inv.whatsapp} target="_blank" rel="noreferrer"><MessageCircle className="size-4" /> {inv.balance > 0 ? 'WhatsApp reminder' : 'Send on WhatsApp'}</a>
        )}
        <button className="btn-ghost" onClick={copyLink}><Link2 className="size-4" /> Copy bill link</button>
        <a className="btn-ghost" href={`/api/invoices/${inv.id}/pdf/`} download><Download className="size-4" /> PDF</a>
        <button className="btn-ghost" onClick={() => window.print()}><Printer className="size-4" /> Print</button>
      </div>

      <InvoiceDoc inv={inv} gym={gym} />

      {modal === 'pay' && <PayModal inv={inv} onClose={() => setModal(null)} onDone={done} />}
      {modal === 'credit' && <CreditModal inv={inv} onClose={() => setModal(null)} onDone={done} />}
    </div>
  )
}

/** The invoice itself; shared by the staff view and the public bill page members open from WhatsApp/email. */
export function InvoiceDoc({ inv, gym }) {
  const tax = inv.kind === 'tax_invoice'
  const rate = Number(inv.gst_rate)
  return (
    <div className="card space-y-4 p-6 print:border-0">
      <div className="flex justify-between gap-4">
        <div>
          <div className="text-lg font-bold">{gym.name}</div>
          <div className="whitespace-pre-line text-sm text-muted-foreground">{gym.address}</div>
          {gym.gstin && <div className="text-sm">GSTIN: {gym.gstin}</div>}
        </div>
        <div className="text-right">
          <div className="text-lg font-semibold uppercase">{tax ? 'Tax invoice' : 'Bill of supply'}</div>
          <div className="text-sm">{inv.number}</div>
          <div className="text-sm text-muted-foreground">{fmtDate(inv.date)}</div>
        </div>
      </div>

      <div className="text-sm">
        <div className="text-xs uppercase text-muted-foreground">Billed to</div>
        <div className="font-medium">{inv.member_name} ({inv.member_code})</div>
        <div>{inv.member_phone}</div>
        {inv.member_address && <div className="whitespace-pre-line">{inv.member_address}</div>}
        {inv.member_gstin && <div>GSTIN: {inv.member_gstin}</div>}
      </div>

      <table className="w-full text-sm">
        <thead className="border-y border-border"><tr><th className="th">Description</th><th className="th text-right">Amount</th></tr></thead>
        <tbody>
          {inv.lines.map((l, i) => <tr key={i}><td className="td">{l.description}</td><td className="td text-right">{rupees(l.amount)}</td></tr>)}
        </tbody>
      </table>

      <div className="ml-auto w-full max-w-xs space-y-1 text-sm">
        <Row label="Gross" value={inv.gross} />
        {inv.discount > 0 && <Row label="Discount" value={-inv.discount} />}
        {tax && <Row label="Taxable value" value={inv.taxable} />}
        {tax && !inv.is_igst && <><Row label={`CGST ${rate / 2}%`} value={inv.cgst} /><Row label={`SGST ${rate / 2}%`} value={inv.sgst} /></>}
        {tax && inv.is_igst && <Row label={`IGST ${rate}%`} value={inv.igst} />}
        <div className="flex justify-between border-t border-border pt-1 text-base font-semibold"><span>Total</span><span>{rupees(inv.total)}</span></div>
        <Row label="Paid" value={inv.paid} />
        {inv.credited > 0 && <Row label="Credit notes" value={-inv.credited} />}
        <div className={`flex justify-between font-semibold ${inv.balance > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}><span>Balance</span><span>{rupees(inv.balance)}</span></div>
      </div>

      {inv.payments.length > 0 && (
        <div>
          <div className="mb-1 text-xs uppercase text-muted-foreground">Payments</div>
          <ul className="space-y-0.5 text-sm">
            {inv.payments.map((p) => (
              <li key={p.id} className="flex justify-between">
                <span>{fmtDate(p.date)} · {p.mode_label}{p.reference && ` (${p.reference})`}{p.received_by && ` · by ${p.received_by}`}</span>
                <span>{rupees(p.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {gym.upi_id && inv.balance > 0 && (
        <div className="flex items-center gap-4 rounded-md border border-border p-3">
          <UpiQr link={upiLink(gym, inv.balance, inv.number)} size={110} label={`UPI QR to pay ${rupees(inv.balance)}`} />
          <div className="text-sm">
            <div className="font-semibold">Scan to pay {rupees(inv.balance)} by UPI</div>
            <div className="text-muted-foreground">UPI ID: {gym.upi_id}</div>
            <div className="text-xs text-muted-foreground">Show the UPI reference at the desk after paying.</div>
          </div>
        </div>
      )}
      {inv.credit_notes.length > 0 && (
        <div>
          <div className="mb-1 text-xs uppercase text-muted-foreground">Credit notes</div>
          <ul className="space-y-0.5 text-sm">
            {inv.credit_notes.map((c) => (
              <li key={c.id} className="flex justify-between"><span>{c.number} · {fmtDate(c.date)} · {c.reason}</span><span>{rupees(c.amount)}</span></li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground/70">Prepared by {inv.created_by} · {inv.branch_name} branch</p>
    </div>
  )
}

function Row({ label, value }) {
  return <div className="flex justify-between"><span className="text-muted-foreground">{label}</span><span>{rupees(value)}</span></div>
}
