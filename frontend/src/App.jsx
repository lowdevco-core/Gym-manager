import {
  BadgePercent, Banknote, BarChart3, Building2, ChevronsUpDown, ClipboardList, Copy, Database, Fingerprint,
  Bell, BellOff, Download, LayoutDashboard, Lock, LogOut, MessageCircle, Monitor, Moon, Plus, Receipt, Rocket, ScanLine, Settings as SettingsIcon,
  Sun, Tag, UserCog, UserPlus, Users, Wallet,
} from 'lucide-react'
import { createContext, useContext, useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api, setRequestBranchId } from './api'
import { NoAccess, NotFound } from './components/Blocked'
import { Logo, LogoMark } from './components/Logo'
import { useTheme } from './components/theme'
import { Avatar, AvatarFallback } from './components/ui/avatar'
import { Badge } from './components/ui/badge'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from './components/ui/dropdown-menu'
import { Separator } from './components/ui/separator'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger, useSidebar,
} from './components/ui/sidebar'
import { gymPath, gymUid, refreshBranchData, refreshNavCounts } from './lib/gym'
import { forgetPush, usePwa } from './lib/pwa'
import MemberApp from './member/MemberApp'
import Activity from './pages/Activity'
import BiometricSetup from './pages/BiometricSetup'
import Bill from './pages/Bill'
import CashClosing from './pages/CashClosing'
import CheckIn from './pages/CheckIn'
import Dashboard from './pages/Dashboard'
import DataHub from './pages/DataHub'
import Dues from './pages/Dues'
import Expenses from './pages/Expenses'
import { ForgotPassword, ResetPassword } from './pages/PasswordReset'
import InvoiceView from './pages/InvoiceView'
import Leads from './pages/Leads'
import Login from './pages/Login'
import MemberDetail from './pages/MemberDetail'
import MemberForm from './pages/MemberForm'
import Members from './pages/Members'
import Offers from './pages/Offers'
import Plans from './pages/Plans'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import Setup from './pages/Setup'
import Signup from './pages/Signup'
import Staff from './pages/Staff'
import WhatsAppQueue from './pages/WhatsAppQueue'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)
const BranchCtx = createContext({ branches: [], branchId: 'all', setBranchId: () => {}, activeBranch: null, lockedBranch: false })
export const useBranch = () => useContext(BranchCtx)
export const useGymPath = () => {
  const ctx = useContext(AuthCtx)
  return (path = '') => gymPath(ctx?.user, path)
}

// [path, label, icon, { owner, desk, feature, badge }]  owner: owners only; desk: everyone except trainers
const NAV = [
  ['Front desk', [
    ['/', 'Dashboard', LayoutDashboard],
    ['/checkin', 'Check-in', ScanLine],
    ['/members', 'Members', Users],
    ['/leads', 'Leads', UserPlus, { desk: true, badge: 'leads' }],
    ['/whatsapp', 'WhatsApp', MessageCircle, { desk: true, feature: 'whatsapp', badge: 'whatsapp' }],
  ]],
  ['Money', [
    ['/dues', 'Dues', Wallet, { desk: true, badge: 'dues' }],
    ['/cash', 'Cash closing', Banknote, { desk: true }],
    ['/expenses', 'Expenses', Receipt, { owner: true }],
    ['/reports', 'Reports', BarChart3, { owner: true }],
  ]],
  ['Manage', [
    ['/plans', 'Plans', Tag, { desk: true }],
    ['/offers', 'Offers', BadgePercent, { desk: true }],
    ['/staff', 'Staff', UserCog, { owner: true }],
    ['/biometric', 'Biometric', Fingerprint, { owner: true }],
    ['/data', 'Data', Database, { owner: true }],
    ['/activity', 'Activity', ClipboardList, { owner: true }],
  ]],
]

const STAFF_ROOTS = new Set([
  'checkin', 'members', 'leads', 'whatsapp', 'dues', 'cash', 'expenses', 'reports',
  'plans', 'offers', 'staff', 'biometric', 'data', 'activity', 'settings', 'invoices', 'setup',
])

export const allowed = (user, o = {}) => (!o.owner || user.role === 'owner') && (!o.desk || user.role !== 'trainer')

/** Route guard: the server refuses these APIs anyway; this keeps the page itself (and its buttons) out of view. */
function Only({ owner, desk, children }) {
  const { user } = useAuth()
  return allowed(user, { owner, desk }) ? children : <NoAccess />
}

const TITLES = {
  ...Object.fromEntries(NAV.flatMap(([, items]) => items.map(([p, l]) => [p, l]))),
  '/settings': 'Settings',
}

function subPathname(pathname, uid) {
  if (!uid) return pathname
  const rest = pathname.slice(uid.length + 1)
  return rest.startsWith('/') ? rest : '/' + rest
}

function NavItem({ to, label, Icon, count }) {
  const { setOpenMobile } = useSidebar()
  const { pathname } = useLocation()
  const { uid } = useParams()
  const toPath = useGymPath()
  const sub = subPathname(pathname, uid)
  const active = to === '/' ? sub === '/' : sub.startsWith(to)
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip={label}
        className="relative h-9 font-medium text-sidebar-foreground/80 data-[active=true]:bg-primary/10 data-[active=true]:font-semibold data-[active=true]:text-primary data-[active=true]:before:absolute data-[active=true]:before:inset-y-1.5 data-[active=true]:before:-left-2 data-[active=true]:before:w-1 data-[active=true]:before:rounded-r-full data-[active=true]:before:bg-primary">
        <NavLink to={toPath(to)} onClick={() => setOpenMobile(false)} aria-current={active ? 'page' : undefined} aria-label={count > 0 ? `${label}, ${count} waiting` : label}>
          <Icon /><span>{label}</span>
        </NavLink>
      </SidebarMenuButton>
      {count > 0 && <SidebarMenuBadge className="rounded-full bg-primary/15 px-1.5 text-primary peer-data-[active=true]/menu-button:text-primary">{count > 99 ? '99+' : count}</SidebarMenuBadge>}
    </SidebarMenuItem>
  )
}

function GymCard({ gym }) {
  const uid = (gym.uid || gym.code || '').toLowerCase()
  const loginUrl = `${window.location.origin}/${uid}/login`
  const copy = () => navigator.clipboard.writeText(loginUrl).then(() => toast.success('Gym login link copied', { description: loginUrl }))
  return (
    <div className="rounded-lg border bg-card/60 px-3 py-2 group-data-[collapsible=icon]:hidden">
      <div className="truncate text-sm font-semibold">{gym.name}</div>
      <button type="button" onClick={copy} className="mt-1 flex max-w-full items-center gap-1.5 rounded-md text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none" aria-label={`Copy workspace link /${uid}`}>
        <span className="truncate font-mono text-foreground/80">/{uid}</span>
        <Copy className="size-3 shrink-0" />
      </button>
    </div>
  )
}

function UserMenu({ user, onLogout }) {
  const { theme, setTheme } = useTheme()
  const nav = useNavigate()
  const toPath = useGymPath()
  const pwa = usePwa('push/subscribe/')
  const togglePush = () => (pwa.state === 'on'
    ? pwa.disable().then(() => toast.success('Notifications off'))
    : pwa.enable().then(() => Notification.permission === 'granted' && toast.success('Notifications on for new leads and online payments'))
  ).catch((e) => toast.error(e.message))
  const initials = (user.name || user.username || 'U').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2.5 rounded-lg border border-transparent px-2 py-1 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent"
          aria-label="Account menu"
        >
          <Avatar className="size-8 rounded-lg">
            <AvatarFallback className="rounded-lg bg-primary/15 text-xs font-semibold text-primary">{initials}</AvatarFallback>
          </Avatar>
          <div className="hidden text-left leading-tight sm:grid">
            <span className="max-w-36 truncate text-sm font-semibold">{user.name}</span>
            <span className="max-w-36 truncate text-xs text-muted-foreground"><span className="capitalize">{user.role}</span> · @{user.username}</span>
          </div>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-0.5">
            <p className="truncate text-sm font-semibold">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground"><span className="capitalize">{user.role}</span> · @{user.username}</p>
            {user.email && <p className="truncate text-xs text-muted-foreground">{user.email}</p>}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {user.role === 'owner' && (
          <>
            <DropdownMenuItem onClick={() => nav(toPath('/settings'))}>
              <SettingsIcon className="size-4" /> Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light"><Sun className="size-4" /> Light</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark"><Moon className="size-4" /> Dark</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system"><Monitor className="size-4" /> Same as device</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {pwa.state === 'denied' && (
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Notifications are blocked in browser settings</DropdownMenuLabel>
        )}
        {(pwa.state === 'on' || pwa.state === 'off') && (
          <DropdownMenuItem onClick={togglePush}>
            {pwa.state === 'on' ? <><BellOff className="size-4" /> Turn off notifications</> : <><Bell className="size-4" /> Turn on notifications</>}
          </DropdownMenuItem>
        )}
        {pwa.canInstall && <DropdownMenuItem onClick={pwa.install}><Download className="size-4" /> Install app</DropdownMenuItem>}
        <DropdownMenuItem onClick={onLogout}><LogOut className="size-4" /> Log out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function AppSidebar({ user, counts }) {
  const owner = user.role === 'owner'
  const { setOpenMobile } = useSidebar()
  const toPath = useGymPath()
  return (
    <Sidebar collapsible="icon" variant="inset" className="no-print">
      <SidebarHeader className="gap-2.5">
        <Link to={toPath('/')} className="flex items-center gap-2.5 px-1 pt-1 group-data-[collapsible=icon]:px-0" aria-label="Gymora home">
          <LogoMark className="size-8" />
          <span className="text-lg font-bold tracking-tight group-data-[collapsible=icon]:hidden">Gym<span className="text-primary">ora</span></span>
        </Link>
        <GymCard gym={user.gym} />
        {user.role !== 'trainer' && (
          <div className="grid grid-cols-2 gap-2 group-data-[collapsible=icon]:hidden">
            <Link to={toPath('/checkin')} onClick={() => setOpenMobile(false)} className="btn-ghost h-8 px-2 text-xs"><ScanLine className="size-3.5" /> Check-in</Link>
            <Link to={toPath('/members/new')} onClick={() => setOpenMobile(false)} className="btn h-8 px-2 text-xs"><Plus className="size-3.5" /> Member</Link>
          </div>
        )}
      </SidebarHeader>
      <SidebarContent>
        {NAV.map(([group, items]) => [group, items.filter(([, , , o = {}]) => allowed(user, o) && (o.feature !== 'whatsapp' || user.gym.whatsapp_click_to_send))])
          .filter(([, items]) => items.length) // a trainer has nothing under Money / Manage: drop the heading too
          .map(([group, items]) => (
            <SidebarGroup key={group}>
              <SidebarGroupLabel className="text-[11px] font-semibold tracking-wider uppercase">{group}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {items.map(([to, label, Icon, o = {}]) => <NavItem key={to} to={to} label={label} Icon={Icon} count={o.badge ? counts?.[o.badge] : 0} />)}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
      </SidebarContent>
      {owner && !user.gym.setup_done && (
        <SidebarFooter>
          <Link to={toPath('/setup')} className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm font-medium text-primary hover:bg-primary/15 group-data-[collapsible=icon]:hidden">
            <Rocket className="size-4" /> Finish setting up your gym
          </Link>
        </SidebarFooter>
      )}
      <SidebarRail />
    </Sidebar>
  )
}

function BranchSwitcher() {
  const { user } = useAuth()
  const { branches, branchId, setBranchId, activeBranch, lockedBranch } = useBranch()

  if (lockedBranch) {
    return (
      <Badge variant="outline" className="hidden gap-1.5 px-2.5 py-1 text-xs font-medium sm:inline-flex" title="Restricted to your assigned branch">
        <Lock className="size-3 text-muted-foreground" />
        <span className="max-w-32 truncate">{activeBranch?.name || user.branch_name || 'Assigned branch'}</span>
      </Badge>
    )
  }
  if (branches.length <= 1) return null

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-lg border bg-background px-2.5 text-xs font-medium shadow-xs transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          aria-label="Switch active branch"
        >
          <Building2 className="size-3.5 text-primary" />
          <span className="max-w-28 truncate sm:max-w-40">{activeBranch ? activeBranch.name : 'All branches'}</span>
          <ChevronsUpDown className="size-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Filter workspace by branch</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={branchId} onValueChange={setBranchId}>
          <DropdownMenuRadioItem value="all">All branches</DropdownMenuRadioItem>
          {branches.map((b) => (
            <DropdownMenuRadioItem key={b.id} value={String(b.id)}>
              <span className="flex-1 truncate">{b.name}</span>
              <span className="ml-2 font-mono text-[10px] text-muted-foreground">{b.code}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Layout() {
  const { user, setUser } = useAuth()
  const { pathname } = useLocation()
  const { uid } = useParams()
  const nav = useNavigate()
  const [counts, setCounts] = useState(null)
  const [branches, setBranches] = useState([])
  const lockedBranch = Boolean(user.role !== 'owner' && user.restrict_to_branch)
  const storageKey = `gymora.branch.${gymUid(user)}`
  const [selectedBranch, setSelectedBranch] = useState(() => (
    lockedBranch ? String(user.branch || '') : (sessionStorage.getItem(storageKey) || 'all')
  ))
  const effectiveBranchId = lockedBranch ? String(user.branch || '') : selectedBranch
  setRequestBranchId(effectiveBranchId)

  const setBranchId = (next) => {
    if (lockedBranch) return
    const val = next || 'all'
    sessionStorage.setItem(storageKey, val)
    setRequestBranchId(val)
    setSelectedBranch(val)
    refreshBranchData()
    refreshNavCounts()
  }

  useEffect(() => {
    const loadBranches = () => {
      api('branches/').then((d) => {
        const list = d?.results ?? []
        setBranches(list)
        if (!lockedBranch && selectedBranch !== 'all' && list.length > 0 && !list.some((b) => String(b.id) === selectedBranch)) {
          sessionStorage.setItem(storageKey, 'all')
          setRequestBranchId('all')
          setSelectedBranch('all')
        }
      }).catch(() => {})
    }
    loadBranches()
    window.addEventListener('gymora:branches-change', loadBranches)
    return () => window.removeEventListener('gymora:branches-change', loadBranches)
  }, [lockedBranch, selectedBranch, storageKey])

  useEffect(() => {
    const load = () => api('nav-counts/').then(setCounts).catch(() => {})
    load()
    window.addEventListener('gymora:nav-counts', load)
    return () => window.removeEventListener('gymora:nav-counts', load)
  }, [pathname])

  const logout = () => {
    const target = `/${gymUid(user)}/login`
    setRequestBranchId('')
    forgetPush('push/subscribe/').then(() => api('auth/logout/', { method: 'POST' })).then(() => {
      setUser(null)
      nav(target, { replace: true })
      toast.success('Signed out')
    })
  }
  const activeBranch = effectiveBranchId !== 'all' ? branches.find((b) => String(b.id) === effectiveBranchId) ?? null : null
  const sub = subPathname(pathname, uid)
  const title = TITLES['/' + sub.split('/')[1]] ?? (sub.startsWith('/invoices') ? 'Invoice' : '')
  return (
    <BranchCtx.Provider value={{ branches, branchId: effectiveBranchId, setBranchId, activeBranch, lockedBranch }}>
      <SidebarProvider>
        <AppSidebar user={user} counts={counts} />
        <SidebarInset className="min-w-0">
          <header className="no-print sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur sm:px-4 md:rounded-t-xl">
            <SidebarTrigger aria-label="Toggle menu" />
            <Separator orientation="vertical" className="mr-1 !h-5" />
            <span className="truncate text-sm font-medium text-muted-foreground">{title}</span>
            <div className="ml-auto flex items-center gap-2.5">
              <BranchSwitcher />
              <UserMenu user={user} onLogout={logout} />
            </div>
          </header>
          {/* every page shares one centred width, so nothing hugs the left on big screens */}
          <div className="mx-auto w-full max-w-6xl min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><Outlet /></div>
        </SidebarInset>
      </SidebarProvider>
    </BranchCtx.Provider>
  )
}

function PublicGymGate({ uid }) {
  const [state, setState] = useState({ uid: null, status: 'loading', gym: null })
  const params = useParams()
  const rest = (params['*'] || '').replace(/\/+$/, '').toLowerCase()
  useEffect(() => {
    let active = true
    api(`auth/gym/${encodeURIComponent(uid)}/`)
      .then((g) => active && setState({ uid, status: 'ok', gym: g }))
      .catch(() => active && setState({ uid, status: 'missing', gym: null }))
    return () => { active = false }
  }, [uid])

  if (state.uid !== uid || state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center"><Logo className="animate-pulse" /></div>
  }
  if (state.status === 'missing') {
    return <div className="px-4 py-12"><NotFound /></div>
  }
  if (rest === 'forgot') return <ForgotPassword gym={state.gym} />
  if (rest === 'reset') return <ResetPassword gym={state.gym} />
  return <Login gym={state.gym} />
}

function WrongWorkspaceOrNotFound({ uid, user }) {
  const [state, setState] = useState({ uid: null, exists: false })
  useEffect(() => {
    let active = true
    api(`auth/gym/${encodeURIComponent(uid)}/`)
      .then(() => active && setState({ uid, exists: true }))
      .catch(() => active && setState({ uid, exists: false }))
    return () => { active = false }
  }, [uid])

  if (state.uid !== uid) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Logo className="animate-pulse" /></div>
  }
  if (!state.exists) {
    return <div className="px-4 py-12"><NotFound /></div>
  }
  return (
    <div className="px-4 py-12">
      <NoAccess
        title="Wrong gym workspace"
        text={`You are signed in to ${user.gym.name}. To open a different gym workspace, log out first.`}
      />
    </div>
  )
}

function UidGate() {
  const { user } = useAuth()
  const { uid } = useParams()
  const loc = useLocation()

  if (!user) {
    if (STAFF_ROOTS.has(uid.toLowerCase())) return <Navigate to="/login" replace />
    return <PublicGymGate uid={uid} />
  }

  const myUid = gymUid(user)
  if (STAFF_ROOTS.has(uid.toLowerCase())) {
    return <Navigate to={`${gymPath(user, loc.pathname)}${loc.search}`} replace />
  }
  if (uid.toLowerCase() !== myUid) {
    return <WrongWorkspaceOrNotFound uid={uid} user={user} />
  }
  if (uid !== myUid) {
    const rest = loc.pathname.slice(uid.length + 1)
    return <Navigate to={`/${myUid}${rest}${loc.search}`} replace />
  }

  return (
    <Routes>
      <Route path="login" element={<Navigate to={gymPath(user, '/')} replace />} />
      <Route path="forgot" element={<Navigate to={gymPath(user, '/')} replace />} />
      <Route path="reset" element={<ResetPassword gym={{ uid: myUid, name: user.gym.name }} />} />
      <Route path="setup" element={user.role === 'owner' ? <Setup /> : <Navigate to={gymPath(user, '/')} replace />} />
      <Route path="*" element={<StaffRoutes />} />
    </Routes>
  )
}

export default function App() {
  const [user, setUser] = useState(undefined)
  useEffect(() => { api('auth/me/').then((d) => setUser(d.user)).catch(() => setUser(null)) }, [])
  if (user === undefined) {
    return <div className="flex min-h-screen items-center justify-center"><Logo className="animate-pulse" /></div>
  }
  return (
    <AuthCtx.Provider value={{ user, setUser }}>
      <BrowserRouter>
        <Routes>
          <Route path="/m/*" element={<MemberApp />} />
          <Route path="/bill/:token" element={<Bill />} />
          <Route path="/signup" element={user ? <Navigate to={gymPath(user, '/setup')} replace /> : <Signup />} />
          <Route path="/login" element={user ? <Navigate to={gymPath(user, '/')} replace /> : <Login />} />
          <Route path="/forgot" element={user ? <Navigate to={gymPath(user, '/')} replace /> : <ForgotPassword />} />
          <Route path="/reset" element={<ResetPassword />} />
          <Route path="/" element={user ? <Navigate to={gymPath(user, '/')} replace /> : <Login />} />
          <Route path="/:uid/*" element={<UidGate />} />
          <Route path="*" element={<div className="px-4 py-12"><NotFound /></div>} />
        </Routes>
      </BrowserRouter>
    </AuthCtx.Provider>
  )
}

function StaffRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="checkin" element={<CheckIn />} />
        <Route path="members" element={<Members />} />
        <Route path="members/:id" element={<MemberDetail />} />
        <Route path="leads" element={<Only desk><Leads /></Only>} />
        <Route path="whatsapp" element={<Only desk><WhatsAppQueue /></Only>} />
        <Route path="offers" element={<Only desk><Offers /></Only>} />
        <Route path="members/new" element={<Only desk><MemberForm /></Only>} />
        <Route path="members/:id/edit" element={<Only desk><MemberForm /></Only>} />
        <Route path="invoices/:id" element={<Only desk><InvoiceView /></Only>} />
        <Route path="dues" element={<Only desk><Dues /></Only>} />
        <Route path="cash" element={<Only desk><CashClosing /></Only>} />
        <Route path="plans" element={<Only desk><Plans /></Only>} />
        <Route path="expenses" element={<Only owner><Expenses /></Only>} />
        <Route path="reports" element={<Only owner><Reports /></Only>} />
        <Route path="staff" element={<Only owner><Staff /></Only>} />
        <Route path="biometric" element={<Only owner><BiometricSetup /></Only>} />
        <Route path="data" element={<Only owner><DataHub /></Only>} />
        <Route path="activity" element={<Only owner><Activity /></Only>} />
        <Route path="settings" element={<Only owner><Settings /></Only>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
