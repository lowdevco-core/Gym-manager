import { useState } from 'react'
import { ErrorText, PageHeader, useLoad } from '../ui'

const when = (t) => new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })

export default function Activity() {
  const [tab, setTab] = useState('audit')
  const { data, error } = useLoad(tab === 'audit' ? 'audit/' : 'messages/')
  return (
    <div>
      <PageHeader title="Activity">
        {[['audit', 'Audit log'], ['messages', 'WhatsApp log']].map(([v, l]) => (
          <button key={v} aria-pressed={tab === v} onClick={() => setTab(v)} className={tab === v ? 'btn' : 'btn-ghost'}>{l}</button>
        ))}
      </PageHeader>
      <ErrorText>{error}</ErrorText>
      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          {tab === 'audit' ? (
            <>
              <thead className="border-b border-slate-200 bg-slate-50"><tr><th className="th">When</th><th className="th">Staff</th><th className="th">Action</th><th className="th">Details</th></tr></thead>
              <tbody>
                {data?.results?.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 align-top">
                    <td className="td whitespace-nowrap">{when(a.created_at)}</td><td className="td">{a.user}</td>
                    <td className="td">{a.action} <span className="text-slate-400">#{a.object_id}</span></td>
                    <td className="td font-mono text-xs text-slate-600">{JSON.stringify(a.details)}</td>
                  </tr>
                ))}
              </tbody>
            </>
          ) : (
            <>
              <thead className="border-b border-slate-200 bg-slate-50"><tr><th className="th">When</th><th className="th">To</th><th className="th">Type</th><th className="th">Message</th><th className="th">Status</th></tr></thead>
              <tbody>
                {data?.results?.map((m) => (
                  <tr key={m.id} className="border-b border-slate-100 align-top">
                    <td className="td whitespace-nowrap">{when(m.created_at)}</td><td className="td">{m.phone}</td><td className="td">{m.template}</td>
                    <td className="td whitespace-pre-line text-sm">{m.body}</td><td className="td">{m.status}{m.error && <div className="text-xs text-rose-700">{m.error}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </>
          )}
        </table>
      </div>
    </div>
  )
}
