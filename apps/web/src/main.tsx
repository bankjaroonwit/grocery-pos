import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerSW } from 'virtual:pwa-register';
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

registerSW({ immediate: true });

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
          <AppProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </AppProvider>
        </ConfirmProvider>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
