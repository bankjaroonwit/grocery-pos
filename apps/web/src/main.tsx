import { ReactNode, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
import { DEMO, bootDemo, resetDemo } from './lib/demo';
import './index.css';
import { AppProvider, useApp } from './lib/context';
import { ConfirmProvider, Loading, ToastProvider } from './components/ui';
import { Guard, Layout } from './components/Layout';
import { LoginPage } from './pages/Login';
import { PosPage } from './pages/Pos';
import { DashboardPage } from './pages/Dashboard';
import { SalesPage } from './pages/Sales';
import { ProductsPage } from './pages/Products';
import { InventoryPage } from './pages/Inventory';
import { PurchasingPage } from './pages/Purchasing';
import { CustomersPage } from './pages/Customers';
import { ExpensesPage } from './pages/Expenses';
import { CashPage } from './pages/Cash';
import { PromotionsPage } from './pages/Promotions';
import { ReportsPage } from './pages/Reports';
import { SettingsPage } from './pages/Settings';
import { AccountPage, AuditPage, BackupsPage, UsersPage } from './pages/Admin';
import { ScanPage } from './pages/Scan';
import { SyncPage } from './pages/Sync';

if (!DEMO) registerSW({ immediate: true });

/** โหมดเดโม: รอให้ฐานข้อมูลในเบราว์เซอร์พร้อมก่อนแสดงแอป */
function DemoBoot({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ ready: boolean; msg: string; error?: string }>({ ready: !DEMO, msg: '' });
  useEffect(() => {
    if (!DEMO) return;
    bootDemo((msg) => setState((s) => ({ ...s, msg })))
      .then(() => setState({ ready: true, msg: '' }))
      .catch((e: unknown) => setState({ ready: false, msg: '', error: e instanceof Error ? e.message : String(e) }));
  }, []);
  if (state.ready) return <>{children}</>;
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 p-6 text-center">
      <h1 className="text-2xl font-bold text-brand-700">GROCERY POS</h1>
      {state.error ? (
        <>
          <p className="max-w-md text-sm text-red-700">เปิดเดโมไม่สำเร็จ: {state.error}</p>
          <p className="max-w-md text-xs text-slate-500">ใช้ Chrome, Edge หรือ Safari รุ่นใหม่ และไม่ใช่โหมดไม่ระบุตัวตนบางรุ่นที่ปิด IndexedDB</p>
          <button type="button" className="btn-secondary" onClick={() => resetDemo()}>ล้างข้อมูลเดโมแล้วลองใหม่</button>
        </>
      ) : (
        <>
          <Loading />
          <p className="text-sm text-slate-600">{state.msg}</p>
          <p className="text-xs text-slate-400">ครั้งแรกจะโหลดประมาณ 5–8 MB</p>
        </>
      )}
    </div>
  );
}

const qc = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: false } },
});

function Home() {
  const { can } = useApp();
  if (can('dashboard.view')) return <DashboardPage />;
  if (can('pos.sell')) return <Navigate to="/pos" replace />;
  return <Navigate to="/scan" replace />;
}

function AppRoutes() {
  const { me, loading } = useApp();
  if (loading) return <Loading text="กำลังเริ่มระบบ..." />;
  if (!me) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/pos" element={<Guard perms={['pos.sell']}><PosPage /></Guard>} />
        <Route path="/sales" element={<Guard perms={['sales.view']}><SalesPage /></Guard>} />
        <Route path="/cash" element={<Guard perms={['cash.operate', 'cash.view_all']}><CashPage /></Guard>} />
        <Route path="/products" element={<Guard perms={['products.view']}><ProductsPage /></Guard>} />
        <Route path="/inventory" element={<Guard perms={['inventory.view']}><InventoryPage /></Guard>} />
        <Route path="/purchasing" element={<Guard perms={['purchasing.view']}><PurchasingPage /></Guard>} />
        <Route path="/customers" element={<Guard perms={['customers.view']}><CustomersPage /></Guard>} />
        <Route path="/expenses" element={<Guard perms={['expenses.view']}><ExpensesPage /></Guard>} />
        <Route path="/promotions" element={<Guard perms={['promotions.manage']}><PromotionsPage /></Guard>} />
        <Route path="/reports" element={<Guard perms={['reports.sales', 'reports.profit', 'reports.finance', 'reports.inventory']}><ReportsPage /></Guard>} />
        <Route path="/settings" element={<Guard perms={['settings.manage']}><SettingsPage /></Guard>} />
        <Route path="/users" element={<Guard perms={['users.manage']}><UsersPage /></Guard>} />
        <Route path="/backups" element={<Guard perms={['backup.manage']}><BackupsPage /></Guard>} />
        <Route path="/audit" element={<Guard perms={['audit.view']}><AuditPage /></Guard>} />
        <Route path="/scan" element={<Guard perms={['products.view', 'pos.sell']}><ScanPage /></Guard>} />
        <Route path="/sync" element={<Guard perms={['pos.sell']}><SyncPage /></Guard>} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <ConfirmProvider>
          <DemoBoot>
            <AppProvider>
              <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
                <AppRoutes />
              </BrowserRouter>
            </AppProvider>
          </DemoBoot>
        </ConfirmProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
