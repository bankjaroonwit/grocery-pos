import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { PermissionCode } from '@grocery-pos/shared';
import { get } from './api';
import { pendingCount } from './offline';
import { syncPending } from './sync';
import { DEMO, demoFetch } from './demo';

export interface Me {
  id: string;
  username: string;
  fullName: string;
  roleCode: string;
  roleName: string;
  permissions: PermissionCode[];
}

export interface Settings {
  shop: { name: string; branch: string; address: string; phone: string; taxId: string; logoPath: string | null; receiptHeader: string; receiptFooter: string; promptPayId: string };
  tax: { vatRegistered: boolean; vatRate: number; pricesIncludeVat: boolean };
  printing: { paperWidth: 58 | 80; mode: 'BROWSER' | 'NETWORK' | 'AGENT'; networkHost: string; networkPort: number; agentUrl: string; autoPrint: boolean; showLogo: boolean; openCashDrawer: boolean };
  inventory: { expiredSalePolicy: 'BLOCK' | 'WARN'; nearExpiryDays: number; defaultCreditDays: number };
  backup: { enabled: boolean; time: string; retentionDays: number; extraCopyDir: string };
  offline: { enabled: boolean; maxPendingSales: number };
}

interface AppCtx {
  me: Me | null;
  loading: boolean;
  setMe: (m: Me | null) => void;
  refreshMe: () => Promise<void>;
  can: (...p: PermissionCode[]) => boolean;
  settings: Settings | null;
  reloadSettings: () => Promise<void>;
  online: boolean;
  needsSetup: boolean;
  pending: number;
  refreshPending: () => Promise<void>;
  triggerSync: () => Promise<void>;
}

const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [online, setOnline] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [pending, setPending] = useState(0);
  const onlineRef = useRef(true);

  const refreshMe = useCallback(async () => {
    try {
      setMe(await get<Me>('/auth/me'));
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);
  const reloadSettings = useCallback(async () => {
    try {
      const s = await get<Settings>('/settings');
      setSettings(s);
      localStorage.setItem('gpos-settings', JSON.stringify(s));
    } catch {
      const cached = localStorage.getItem('gpos-settings');
      if (cached) setSettings(JSON.parse(cached));
    }
  }, []);
  const refreshPending = useCallback(async () => setPending(await pendingCount()), []);
  const triggerSync = useCallback(async () => {
    if (!onlineRef.current || !me) return;
    await syncPending();
    await refreshPending();
  }, [me, refreshPending]);

  useEffect(() => {
    refreshMe();
    const onExpired = () => setMe(null);
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [refreshMe]);

  useEffect(() => {
    if (me) reloadSettings();
  }, [me, reloadSettings]);

  // ตรวจสถานะการเชื่อมต่อ server ทุก 10 วินาที
  useEffect(() => {
    let stop = false;
    const check = async () => {
      try {
        const r = DEMO ? await demoFetch('GET', '/health', undefined) : await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        const j = r.ok ? await r.json() : null;
        const ok = !!j?.ok;
        if (!stop) {
          setOnline(ok);
          setNeedsSetup(!!j?.needsSetup);
          if (ok && !onlineRef.current) {
            onlineRef.current = true;
            window.dispatchEvent(new Event('server:back'));
          }
          onlineRef.current = ok;
        }
      } catch {
        if (!stop) {
          setOnline(false);
          onlineRef.current = false;
        }
      }
    };
    check();
    const t = setInterval(check, 10_000);
    window.addEventListener('online', check);
    window.addEventListener('offline', check);
    return () => {
      stop = true;
      clearInterval(t);
      window.removeEventListener('online', check);
      window.removeEventListener('offline', check);
    };
  }, []);

  // ซิงก์คิว offline เมื่อ server กลับมา และทุก 30 วินาที
  useEffect(() => {
    refreshPending();
    triggerSync(); // ส่งคิวที่ค้างทันทีเมื่อเปิดแอป/เข้าสู่ระบบ
    const onQ = () => refreshPending();
    const onBack = () => triggerSync();
    window.addEventListener('queue:changed', onQ);
    window.addEventListener('server:back', onBack);
    const t = setInterval(() => triggerSync(), 30_000);
    return () => {
      window.removeEventListener('queue:changed', onQ);
      window.removeEventListener('server:back', onBack);
      clearInterval(t);
    };
  }, [refreshPending, triggerSync]);

  const can = useCallback((...p: PermissionCode[]) => !!me && p.some((x) => me.permissions.includes(x)), [me]);

  return (
    <Ctx.Provider value={{ me, loading, setMe, refreshMe, can, settings, reloadSettings, online, needsSetup, pending, refreshPending, triggerSync }}>
      {children}
    </Ctx.Provider>
  );
}
