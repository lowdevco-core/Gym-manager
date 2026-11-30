import { Link } from 'react-router-dom'
import { fmtDate, rupees } from '../api'
import { ErrorText, PageHeader, useLoad } from '../ui'

function Stat({ label, value, to, tone = 'text-slate-800' }) {
  const body = (
    <div className="card h-full">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</div>
    </div>
  )
  return to ? <Link to={to}>{body}</Link> : body
}

const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + b, 0)

export default function Dashboard() {
  const { data: d, error } = useLoad('dashboard/')
  if (error) return <ErrorText>{error}</ErrorText>
  if (!d) return <p className="text-slate-500">Loading…</p>
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard">
        <Link to="/members/new" className="btn">+ New member</Link>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active" value={d.members.active} to="/members?status=active" tone="text-emerald-700" />
        <Stat label="Expiring (7 days)" value={d.members.expiring} to="/members?status=expiring" tone="text-amber-700" />
        <Stat label="Expired" value={d.members.expired} to="/members?status=expired" tone="text-rose-700" />
        <Stat label="Pending dues" value={rupees(d.dues_total)} to="/dues" tone="text-rose-700" />
        <Stat label="Collected today" value={rupees(sum(d.collection_today))} />
        <Stat label="Collected this month" value={rupees(d.collection_month)} />
        <Stat label="Joins this month" value={d.joins_month} />
        <Stat label="Renewals due (30 days)" value={`${d.renewals_30d.n} · ${rupees(d.renewals_30d.amount)}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card">
          <h2 className="mb-2 font-semibold">Today&apos;s collection by mode</h2>
          {Object.keys(d.collection_today).length === 0 ? <p className="text-sm text-slate-500">Nothing collected yet.</p> : (
            <ul className="space-y-1 text-sm">
              {Object.entries(d.collection_today).map(([m, v]) => (
                <li key={m} className="flex justify-between"><span className="capitalize">{m}</span><b>{rupees(v)}</b></li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <h2 className="mb-2 font-semibold">Dues ageing</h2>
          <ul className="space-y-1 text-sm">
            {Object.entries(d.dues_ageing).map(([k, v]) => (
              <li key={k} className="flex justify-between"><span>{k} days</span><b>{rupees(v)}</b></li>
            ))}
          </ul>
          {d.top_defaulters.length > 0 && (
            <>
              <h3 className="mt-3 mb-1 text-xs font-semibold uppercase text-slate-500">Top dues</h3>
              <ul className="space-y-1 text-sm">
                {d.top_defaulters.map((t, i) => <li key={i} className="flex justify-between"><span>{t.name}</span><span>{rupees(t.balance)}</span></li>)}
              </ul>
            </>
          )}
        </div>
        <div className="card">
          <h2 className="mb-2 font-semibold">Expiring this week</h2>
          {d.expiring_list.length === 0 ? <p className="text-sm text-slate-500">No one.</p> : (
            <ul className="space-y-1 text-sm">
              {d.expiring_list.map((m) => (
                <li key={m.id} className="flex justify-between">
                  <Link className="text-indigo-700 hover:underline" to={`/members/${m.id}`}>{m.name}</Link>
                  <span className="text-slate-500">{fmtDate(m.last_end)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
