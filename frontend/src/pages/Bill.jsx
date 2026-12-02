import { Download, Printer, Smartphone } from 'lucide-react'
import { useParams } from 'react-router-dom'
import { rupees } from '../api'
import { Logo } from '../components/Logo'
import { ErrorText, useLoad } from '../ui'
import { InvoiceDoc } from './InvoiceView'

/** Public bill page: the link members get on WhatsApp or email. No login; the signed token is the access. */
export default function Bill() {
  const { token } = useParams()
  const { data: inv, error } = useLoad(`public/bills/${token}/`)
  return (
    <div className="min-h-screen bg-muted/40 px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <Logo subtitle="Your bill" />
          {inv && (
            <div className="flex items-center gap-2">
              <a className="btn" href={`/api/public/bills/${encodeURIComponent(token)}/pdf/`} download>
                <Download className="size-4" /> Download PDF
              </a>
              <button className="btn-ghost" onClick={() => window.print()}><Printer className="size-4" /> Print</button>
            </div>
          )}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        {!inv && !error && <p className="text-muted-foreground">Loading…</p>}
        {inv && (
          <>
            {inv.upi_link && (
              <a href={inv.upi_link} className="btn no-print h-11 w-full text-base sm:hidden">
                <Smartphone className="size-4" /> Pay {rupees(inv.balance)} by UPI
              </a>
            )}
            <InvoiceDoc inv={inv} gym={inv.gym} />
          </>
        )}
      </div>
    </div>
  )
}
