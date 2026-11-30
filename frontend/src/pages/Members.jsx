import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { fmtDate } from '../api'
import { ErrorText, PageHeader, StatusBadge, useLoad } from '../ui'

const FILTERS = [['', 'All'], ['active', 'Active'], ['expiring', 'Expiring'], ['expired', 'Expired'], ['none', 'No plan']]

export default function Members() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? ''
  const page = params.get('page') ?? '1'
  const [q, setQ] = useState(params.get('q') ?? '')
  const nav = useNavigate()
  const qs = new URLSearchParams({ status, page, q: params.get('q') ?? '' })
  const { data, error } = useLoad(`members/?${qs}`)
  const setParam = (k, v) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    if (k !== 'page') p.delete('page')
    setParams(p)
  }

  return (
    <div>
      <PageHeader title="Members"><Link to="/members/new" className="btn">+ New member</Link></PageHeader>
      <div className="mb-3 flex flex-wrap gap-2">
        <form onSubmit={(e) => { e.preventDefault(); setParam('q', q) }} className="flex gap-2">
          <input className="input w-64" placeholder="Search name, phone, ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
          <button className="btn-ghost">Search</button>
        </form>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([v, l]) => (
            <button key={v} onClick={() => setParam('status', v)} aria-pressed={status === v}
              className={`rounded-md border px-3 py-2 text-sm ${status === v ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-600'}`}>{l}</button>
          ))}
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr><th className="th">ID</th><th className="th">Name</th><th className="th">Phone</th><th className="th">Ends</th><th className="th">Status</th></tr>
          </thead>
          <tbody>
            {data?.results.map((m) => (
              <tr key={m.id} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50" onClick={() => nav(`/members/${m.id}`)}>
                <td className="td text-slate-500">{m.code}</td>
                <td className="td font-medium"><Link to={`/members/${m.id}`} onClick={(e) => e.stopPropagation()}>{m.name}</Link></td>
                <td className="td">{m.phone}</td>
                <td className="td">{fmtDate(m.end_date)}</td>
                <td className="td"><StatusBadge status={m.status} /></td>
              </tr>
            ))}
            {data?.results.length === 0 && <tr><td colSpan="5" className="td py-6 text-center text-slate-500">No members found.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && (data.next || data.previous) && (
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn-ghost" disabled={!data.previous} onClick={() => setParam('page', String(+page - 1))}>Previous</button>
          <button className="btn-ghost" disabled={!data.next} onClick={() => setParam('page', String(+page + 1))}>Next</button>
        </div>
      )}
    </div>
  )
}
