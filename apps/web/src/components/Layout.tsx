import { Component, ReactNode, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  BarChart3, Boxes, ClipboardList, CloudOff, Cog, DatabaseBackup, FileClock, HandCoins, LayoutDashboard, LogOut, Menu, Package,
  Receipt, ScanLine, ShoppingCart, Tags, Truck, Users, UserCog, Wallet, X, RefreshCw,
} from 'lucide-react';
import type { PermissionCode } from '@grocery-pos/shared';
import { useApp } from '../lib/context';
import { post } from '../lib/api';
import { DEMO, resetDemo } from '../lib/demo';

interface NavItem { to: string; label: string; icon: ReactNode; perms: PermissionCode[] }
const NAV: NavItem[] = [
  { to: '/', label: 'แดชบอร์ด', icon: <LayoutDashboard size={18} />, perms: ['dashboard.view'] },
  { to: '/pos', label: 'ขายสินค้า (POS)', icon: <ShoppingCart size={18} />, perms: ['pos.sell'] },
  { to: '/sales', label: 'ประวัติการขาย', icon: <Receipt size={18} />, perms: ['sales.view'] },
  { to: '/cash', label: 'กะเงินสด', icon: <Wallet size={18} />, perms: ['cash.operate', 'cash.view_all'] },
  { to: '/products', label: 'สินค้า', icon: <Package size={18} />, perms: ['products.view'] },
  { to: '/inventory', label: 'สต็อก/ล็อต', icon: <Boxes size={18} />, perms: ['inventory.view'] },
  { to: '/purchasing', label: 'จัดซื้อ/รับสินค้า', icon: <Truck size={18} />, perms: ['purchasing.view'] },
  { to: '/customers', label: 'ลูกค้า/ลูกหนี้', icon: <Users size={18} />, perms: ['customers.view'] },
  { to: '/expenses', label: 'รายจ่าย', icon: <HandCoins size={18} />, perms: ['expenses.view'] },
  { to: '/promotions', label: 'โปรโมชั่น', icon: <Tags size={18} />, perms: ['promotions.manage'] },
  { to: '/reports', label: 'รายงาน', icon: <BarChart3 size={18} />, perms: ['reports.sales', 'reports.profit', 'reports.finance', 'reports.inventory'] },
  { to: '/scan', label: 'สแกน (มือถือ)', icon: <ScanLine size={18} />, perms: ['products.view'] },
  { to: '/sync', label: 'รายการรอซิงก์', icon: <RefreshCw size={18} />, perms: ['pos.sell'] },
  { to: '/users', label: 'ผู้ใช้และสิทธิ์', icon: <UserCog size={18} />, perms: ['users.manage'] },
  { to: '/backups', label: 'สำรองข้อมูล', icon: <DatabaseBackup size={18} />, perms: ['backup.manage'] },
  { to: '/audit', label: 'ประวัติการใช้งาน', icon: <FileClock size={18} />, perms: ['audit.view'] },
  { to: '/settings', label: 'ตั้งค่า', icon: <Cog size={18} />, perms: ['settings.manage'] },
];

export function StatusPill() {
  const { online, pending } = useApp();
  return (
    <div className="flex items-center gap-2 text-xs">
      {online ? (
        <span className="badge bg-emerald-100 text-emerald-700" title="เชื่อมต่อ Server แล้ว"><span className="mr-1 h-2 w-2 rounded-full bg-emerald-500" />ออนไลน์</span>
      ) : (
        <span className="badge bg-red-100 text-red-700" title="ติดต่อ Server ไม่ได้"><CloudOff size={12} className="mr-1" />Server ออฟไลน์</span>
      )}
      {pending > 0 && (
        <NavLink to="/sync" className="badge bg-amber-100 text-amber-800" title="รายการขายที่ยังไม่ถูกบันทึกเข้าระบบ">รอซิงก์ {pending}</NavLink>
      )}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { me, can, setMe, settings } = useApp();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const items = NAV.filter((n) => can(...n.perms));
  const logout = async () => {
    try { await post('/auth/logout'); } catch { /* ignore */ }
    setMe(null);
    nav('/login');
  };
  const sidebar = (
    <nav className="flex h-full flex-col gap-1 overflow-y-auto p-3">
      <div className="mb-3 px-2">
        <div className="text-lg font-bold text-brand-700">GROCERY POS</div>
        <div className="truncate text-xs text-slate-500">{settings?.shop.name}</div>
      </div>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={() => setOpen(false)}
          className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-brand-50 font-semibold text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}>
          {n.icon} {n.label}
        </NavLink>
      ))}
      <div className="mt-auto border-t pt-3">
        <NavLink to="/account" className="block px-3 text-sm"><div className="font-medium">{me?.fullName}</div><div className="text-xs text-slate-500">{me?.roleName}</div></NavLink>
        <button className="btn-ghost mt-2 w-full justify-start" onClick={logout}><LogOut size={16} /> ออกจากระบบ</button>
      </div>
    </nav>
  );
  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-60 shrink-0 border-r bg-white lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl">
            <button className="btn-ghost absolute right-2 top-2" onClick={() => setOpen(false)} aria-label="ปิดเมนู"><X size={18} /></button>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between border-b bg-white px-3">
          <button className="btn-ghost lg:hidden" onClick={() => setOpen(true)} aria-label="เมนู"><Menu size={20} /></button>
          <div className="hidden text-sm text-slate-500 lg:block">{me?.fullName} · {me?.roleName}</div>
          <StatusPill />
        </header>
        {DEMO && (
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-sky-600 px-3 py-1 text-center text-xs text-white">
            <span>โหมดเดโม: ระบบจริงทั้งตัวรันในเบราว์เซอร์ ข้อมูลอยู่ในเครื่องนี้เท่านั้น</span>
            <button type="button" className="underline" onClick={() => { if (confirm('ล้างข้อมูลเดโมทั้งหมดแล้วเริ่มใหม่?')) resetDemo(); }}>ล้างข้อมูลเดโม</button>
          </div>
        )}
        <main className="flex-1 overflow-y-auto"><ErrorBoundary>{children}</ErrorBoundary></main>
      </div>
    </div>
  );
}

export const Page = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-7xl p-3 sm:p-6">{children}</div>;

export function Guard({ perms, children }: { perms: PermissionCode[]; children: ReactNode }) {
  const { can } = useApp();
  if (!can(...perms)) return <Page><div className="card p-8 text-center text-slate-500">คุณไม่มีสิทธิ์เข้าถึงหน้านี้</div></Page>;
  return <>{children}</>;
}

/** กันหน้าเว็บขาวทั้งหน้าเมื่อเกิดข้อผิดพลาดในการแสดงผล */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="m-6 rounded-xl border border-red-200 bg-red-50 p-6 text-red-700">
          <p className="font-semibold">หน้านี้เกิดข้อผิดพลาดในการแสดงผล</p>
          <p className="mt-1 text-sm">{this.state.error.message}</p>
          <button className="btn-secondary mt-3" onClick={() => { this.setState({ error: null }); location.reload(); }}>โหลดหน้าใหม่</button>
        </div>
      );
    }
    return this.props.children;
  }
}
