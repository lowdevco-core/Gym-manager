import { createContext, useContext, useEffect, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom'
import { api } from './api'
import Activity from './pages/Activity'
import CashClosing from './pages/CashClosing'
import Dashboard from './pages/Dashboard'
import Dues from './pages/Dues'
import InvoiceView from './pages/InvoiceView'
import Login from './pages/Login'
import MemberDetail from './pages/MemberDetail'
import MemberForm from './pages/MemberForm'
import Members from './pages/Members'
import Plans from './pages/Plans'
import Settings from './pages/Settings'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

const NAV = [
  ['/', 'Dashboard'],
  ['/members', 'Members'],
  ['/dues', 'Dues'],
  ['/cash', 'Cash closing'],
  ['/plans', 'Plans'],
  ['/activity', 'Activity', true],
  ['/settings', 'Settings', true],
]

function Layout() {
  const { user, setUser } = useAuth()
  const logout = () => api('auth/logout/', { method: 'POST' }).then(() => setUser(null))
  return (
    <div className="min-h-screen bg-slate-50 md:flex">
      <aside className="no-print border-b border-slate-200 bg-white md:min-h-screen md:w-56 md:border-r md:border-b-0">
        <div className="px-4 py-4">
          <div className="font-semibold text-indigo-700">{user.gym.name}</div>
          <div className="text-xs text-slate-500">{user.name} · <span className="capitalize">{user.role}</span></div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col">
          {NAV.filter(([, , ownerOnly]) => !ownerOnly || user.role === 'owner').map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}
              className={({ isActive }) => `whitespace-nowrap rounded-md px-3 py-2 text-sm ${isActive ? 'bg-indigo-50 font-medium text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`}>
              {label}
            </NavLink>
          ))}
          <button onClick={logout} className="whitespace-nowrap rounded-md px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-100">Log out</button>
        </nav>
      </aside>
      <main className="flex-1 p-4 md:p-6"><Outlet /></main>
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState(undefined)
  useEffect(() => { api('auth/me/').then((d) => setUser(d.user)).catch(() => setUser(null)) }, [])
  if (user === undefined) return <div className="p-8 text-slate-500">Loading…</div>
  return (
    <AuthCtx.Provider value={{ user, setUser }}>
      <BrowserRouter>
        {!user ? <Login /> : (
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="members" element={<Members />} />
              <Route path="members/new" element={<MemberForm />} />
              <Route path="members/:id" element={<MemberDetail />} />
              <Route path="members/:id/edit" element={<MemberForm />} />
              <Route path="invoices/:id" element={<InvoiceView />} />
              <Route path="dues" element={<Dues />} />
              <Route path="cash" element={<CashClosing />} />
              <Route path="plans" element={<Plans />} />
              <Route path="activity" element={<Activity />} />
              <Route path="settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Route>
          </Routes>
        )}
      </BrowserRouter>
    </AuthCtx.Provider>
  )
}
