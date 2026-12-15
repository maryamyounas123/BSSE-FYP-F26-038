'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import type { UserRole } from '@/lib/auth'
import { canAccessPage } from '@/lib/role-access'
import { permissionForPage } from '@/lib/permission-catalog'
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarDays,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  Inbox,
  KeyRound,
  Layers,
  LayoutGrid,
  ListOrdered,
  Menu,
  Receipt,
  Search,
  SlidersHorizontal,
  UploadCloud,
  Sparkles,
  Users,
  Wallet,
  ShieldCheck,
  Settings,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type NavItem = {
  label: string
  icon: LucideIcon
  href?: string
}

type NavSection = {
  title?: string
  items: NavItem[]
}

const SHELL_CACHE_KEY = 'portfolioiq_shell_cache_v1'
const SHELL_CACHE_TTL_MS = 60_000

const navSections: NavSection[] = [
  { items: [{ label: 'Home', icon: LayoutGrid, href: '/dashboard' }] },
  { title: 'Work', items: [{ label: 'Projects', icon: Folder, href: '/projects' }] },
  {
    title: 'Capacity',
    items: [
      { label: 'Planner', icon: CalendarDays, href: '/planner' },
      { label: 'People', icon: Users, href: '/people' },
      { label: 'Availability Forecast', icon: BarChart3, href: '/availability' },
      { label: 'Capacity Alerts', icon: AlertTriangle, href: '/capacity/alerts' },
      { label: 'Leave and Holidays', icon: CalendarDays, href: '/leave' },
    ],
  },
  {
    title: 'Planning',
    items: [
      { label: 'Team Recommendation', icon: Sparkles, href: '/team-recommendation' },
      { label: 'What-if Scenarios', icon: Layers, href: '/scenarios' },
    ],
  },
  {
    title: 'Demand',
    items: [
      { label: 'Requests', icon: Inbox, href: '/requests' },
      { label: 'Prioritisation Ranking', icon: ListOrdered, href: '/prioritisation' },
    ],
  },
  {
    title: 'Cost',
    items: [
      { label: 'Plan vs Actual', icon: Wallet, href: '/projects/cost' },
      { label: 'Budget Change Requests', icon: Receipt, href: '/projects/cost' },
      { label: 'Weekly Hours Entry', icon: Clock, href: '/time-entries' },
    ],
  },
  {
    title: 'Alerts',
    items: [
      { label: 'Alerts Inbox', icon: Bell, href: '/capacity/alerts' },
      { label: 'Overload Rules', icon: SlidersHorizontal, href: '/overload-rules' },
    ],
  },
  {
    title: 'Reports',
    items: [
      { label: 'Weekly Report', icon: BarChart3, href: '/projects/weekly-status' },
      { label: 'Reports and Exports', icon: FileText, href: '/reports' },
    ],
  },
  {
    title: 'Workspace',
    items: [
      { label: 'User Management', icon: Users, href: '/users' },
      { label: 'Permissions', icon: KeyRound, href: '/permissions' },
      { label: 'Audit Log', icon: ShieldCheck, href: '/audit' },
      { label: 'Data Imports', icon: UploadCloud, href: '/imports' },
      { label: 'Workspace Settings', icon: Settings, href: '/workspace' },
      { label: 'Password & Security', icon: KeyRound, href: '/account/security' },
    ],
  },
]

export function AppShell({
  active,
  children,
}: {
  active: string
  children: ReactNode
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [user, setUser] = useState<{ name: string; role: UserRole; tenantName: string; tenantLogoUrl?: string | null } | null>(null)
  const [effectivePermissions, setEffectivePermissions] = useState<string[]>([])
  const [notifications, setNotifications] = useState<Array<{
    id: number
    type: string
    message: string
    related_leave_id: number
    created_at: string
    read_at: string | null
  }>>([])
  const unreadCount = notifications.filter((notification) => !notification.read_at).length
  const visibleNavSections = user
    ? navSections
        .map((section) => ({
          ...section,
          items: section.items.filter((item) =>
            item.href
              ? (item.href === '/permissions'
                  ? user.role === 'Admin'
                  : (permissionForPage(item.href)
                      ? effectivePermissions.includes(permissionForPage(item.href)!)
                      : canAccessPage(user.role, item.href)))
              : true,
          ),
        }))
        .filter((section) => section.items.length > 0)
    : []

  useEffect(() => {
    let isMounted = true

    function applyShellState(
      sessionUser: { name: string; role: UserRole; tenantName: string; tenantLogoUrl?: string | null },
      granted: string[],
      notifs: typeof notifications,
    ) {
      if (!isMounted) return
      setUser(sessionUser)
      setEffectivePermissions(granted)
      setNotifications(notifs)

      const currentPath = window.location.pathname
      const requiredPermission = permissionForPage(currentPath)
      const allowed = currentPath === '/permissions'
        ? sessionUser.role === 'Admin'
        : requiredPermission
          ? granted.includes(requiredPermission)
          : canAccessPage(sessionUser.role, currentPath)
      if (!allowed) {
        router.replace('/403')
      }
    }

    try {
      const rawCache = sessionStorage.getItem(SHELL_CACHE_KEY)
      if (rawCache) {
        const parsed = JSON.parse(rawCache)
        if (Date.now() - parsed.ts < SHELL_CACHE_TTL_MS && parsed.user) {
          applyShellState(parsed.user, parsed.permissions ?? [], parsed.notifications ?? [])
          return
        }
      }
    } catch {
      // Ignore storage errors
    }

    Promise.all([
      fetch('/api/auth/session'),
      fetch('/api/me/permissions', { cache: 'no-store' }),
      fetch('/api/notifications'),
    ])
      .then(async ([sessionResponse, permissionsResponse, notificationResponse]) => {
        if (sessionResponse.status === 401) {
          sessionStorage.removeItem(SHELL_CACHE_KEY)
          router.replace('/login')
          return
        }
        if (!sessionResponse.ok) return
        const session = await sessionResponse.json()
        if (!isMounted) return

        if (!permissionsResponse.ok) {
          router.replace('/403')
          return
        }
        const permissionData = await permissionsResponse.json()
        const granted = Array.isArray(permissionData.permissions)
          ? (permissionData.permissions as string[])
          : []

        let notifs: typeof notifications = []
        if (notificationResponse.ok) {
          const notificationData = await notificationResponse.json()
          notifs = Array.isArray(notificationData.notifications)
            ? notificationData.notifications
            : []
        }

        try {
          sessionStorage.setItem(
            SHELL_CACHE_KEY,
            JSON.stringify({
              ts: Date.now(),
              user: session.user,
              permissions: granted,
              notifications: notifs,
            }),
          )
        } catch {
          // Ignore storage quota issues
        }

        applyShellState(session.user, granted, notifs)
      })
      .catch((error) => console.error('[AppShell] session error:', error))

    return () => {
      isMounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openNotification(notification: (typeof notifications)[number]) {
    if (!notification.read_at) {
      const response = await fetch(`/api/notifications/${notification.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      })
      if (response.ok) {
        setNotifications((current) => current.map((item) =>
          item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item,
        ))
      }
    }
    setNotificationsOpen(false)
    router.push(`/leave?request=${notification.related_leave_id}`)
  }

  async function signOut() {
    try {
      sessionStorage.removeItem(SHELL_CACHE_KEY)
    } catch {
      // Ignore
    }
    await fetch('/api/auth/logout', { method: 'POST' })
    router.replace('/login')
  }

  return (
    <div className="min-h-screen bg-[#f7f9fc] text-[#102a55]">
      {open && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-[#102a55]/30 md:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-[200px] flex-col border-r border-[#e8edf4] bg-white transition-transform md:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-14 items-center justify-between px-4">
          <Link
            href="/dashboard"
            className="flex items-center gap-2"
            onClick={() => setOpen(false)}
          >
            <span className="grid size-7 place-items-center rounded-md bg-[#2868e8] text-[12px] font-bold text-white">
              {(user?.tenantName ?? 'Workspace').slice(0, 1).toUpperCase()}
            </span>
            <span className="text-[13px] font-semibold tracking-[-.02em] text-[#102a55]">
              {user?.tenantName ?? 'Workspace'}
            </span>
          </Link>

          <button
            type="button"
            aria-label="Close menu"
            className="md:hidden"
            onClick={() => setOpen(false)}
          >
            <X className="size-4 text-[#71809a]" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 pb-4" aria-label="Main">
          {visibleNavSections.map((section, index) => (
            <div key={section.title ?? `section-${index}`} className="mt-3">
              {section.title && (
                <p className="mb-1.5 px-2 text-[8px] font-bold uppercase tracking-[.08em] text-[#8290a5]">
                  {section.title}
                </p>
              )}

              <ul className="space-y-0.5">
                {section.items.map((item) => {
                  const isActive = item.label === active
                  const Icon = item.icon
                  const className = cn(
                    'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[11px] transition-colors',
                    isActive
                      ? 'bg-[#edf4ff] font-medium text-[#2868e8]'
                      : 'text-[#3b4f70] hover:bg-[#f5f7fb]',
                    !item.href && 'cursor-default opacity-90',
                  )

                  return (
                    <li key={item.label}>
                      {item.href ? (
                        <Link
                          href={item.href}
                          className={className}
                          aria-current={isActive ? 'page' : undefined}
                          onClick={() => setOpen(false)}
                        >
                          <Icon className="size-3.5 shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      ) : (
                        <span
                          className={className}
                          aria-disabled="true"
                          title="This section is not available yet"
                        >
                          <Icon className="size-3.5 shrink-0" />
                          <span>{item.label}</span>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>

      <div className="md:pl-[200px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-[#e8edf4] bg-white px-4 md:px-6">
          <button
            type="button"
            aria-label="Open menu"
            className="md:hidden"
            onClick={() => setOpen(true)}
          >
            <Menu className="size-4 text-[#3b4f70]" />
          </button>

          <button
            type="button"
            className="flex items-center gap-2 rounded-md px-1 py-1 hover:bg-[#f5f7fb]"
          >
            {user?.tenantLogoUrl ? <Image src={user.tenantLogoUrl} alt="" width={28} height={28} unoptimized className="size-7 rounded-md bg-[#edf4ff] object-contain p-0.5" /> : <span className="grid size-7 place-items-center rounded-md bg-[#edf4ff] text-[11px] font-bold text-[#2868e8]">
              {(user?.tenantName ?? 'Workspace').slice(0, 1).toUpperCase()}
            </span>}
            <span className="hidden text-left sm:block">
              <span className="block text-[7px] font-bold uppercase tracking-[.08em] text-[#8290a5]">
                Workspace
              </span>
              <span className="block text-[11px] font-medium text-[#102a55]">
                {user?.tenantName ?? 'Workspace'}
              </span>
            </span>
            <ChevronRight className="hidden size-3 text-[#71809a] sm:block" />
          </button>

          <label className="relative ml-2 hidden max-w-[260px] flex-1 md:block">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />
            <input
              placeholder="Search projects, people, requests..."
              className="h-8 w-full rounded-md bg-[#f5f7fb] pl-8 pr-3 text-[11px] outline-none placeholder:text-[#a7b1c1] focus:ring-2 focus:ring-[#dce8ff]"
            />
          </label>

          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                aria-label={`Notifications, ${unreadCount} unread`}
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((value) => !value)}
                className="relative grid size-8 place-items-center rounded-md border border-[#e8edf4] hover:bg-[#f5f7fb]"
              >
                <Bell className="size-3.5 text-[#3b4f70]" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 grid min-h-3.5 min-w-3.5 place-items-center rounded-full bg-[#ea5263] px-1 text-[7px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 top-10 z-50 w-[min(360px,calc(100vw-24px))] overflow-hidden rounded-xl border border-[#e8edf4] bg-white shadow-[0_12px_36px_rgba(16,42,85,.16)]">
                  <h2 className="border-b border-[#e8edf4] px-4 py-3 text-[11px] font-semibold text-[#102a55]">Notifications</h2>
                  {notifications.length === 0 ? (
                    <p className="px-4 py-6 text-center text-[10px] text-[#71809a]">No notifications.</p>
                  ) : (
                    <ul className="max-h-[360px] overflow-y-auto">
                      {notifications.map((notification) => (
                        <li key={notification.id} className="border-b border-[#e8edf4] last:border-0">
                          <button
                            type="button"
                            onClick={() => void openNotification(notification)}
                            className={cn(
                              'w-full px-4 py-3 text-left hover:bg-[#f7f9fc]',
                              !notification.read_at && 'bg-[#f3f7ff]',
                            )}
                          >
                            <span className="block text-[10px] leading-4 text-[#19315b]">{notification.message}</span>
                            <time className="mt-1 block text-[8px] text-[#8290a5]" dateTime={notification.created_at}>
                              {new Date(notification.created_at).toLocaleString()}
                            </time>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 rounded-md px-1 py-1">
              <span className="grid size-7 place-items-center rounded-full bg-[#edf4ff] text-[9px] font-bold text-[#2868e8]">
                {(user?.name ?? '').split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '—'}
              </span>
              <span className="hidden text-left lg:block">
                <span className="block text-[11px] font-medium text-[#102a55]">
                  {user?.name ?? 'Loading account'}
                </span>
                <span className="block text-[9px] text-[#8290a5]">
                  {user?.role ?? ''}
                </span>
              </span>
            </div>
            {user && (
              <button
                type="button"
                onClick={() => void signOut()}
                className="rounded-md border border-[#e8edf4] px-2 py-1.5 text-[9px] text-[#3b4f70] hover:bg-[#f5f7fb]"
              >
                Sign out
              </button>
            )}
          </div>
        </header>

        <main>{children}</main>
      </div>
    </div>
  )
}