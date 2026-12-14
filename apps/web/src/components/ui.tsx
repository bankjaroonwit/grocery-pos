import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Inbox, Loader2, X, XCircle } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { formatBaht } from '../lib/format';

// ───────── Toast ─────────
type ToastKind = 'success' | 'error' | 'info' | 'warning';
interface ToastItem { id: number; kind: ToastKind; text: string }
const ToastCtx = createContext<(kind: ToastKind, text: string) => void>(() => {});
export const useToast = () => {
  const push = useContext(ToastCtx);
  return {
    success: (t: string) => push('success', t),
    error: (e: unknown) => push('error', typeof e === 'string' ? e : errorMessage(e)),
    info: (t: string) => push('info', t),
    warning: (t: string) => push('warning', t),
  };
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((kind: ToastKind, text: string) => {
    const id = ++seq.current;
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  const color = { success: 'bg-emerald-600', error: 'bg-red-600', info: 'bg-slate-800', warning: 'bg-amber-500' };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[100] flex flex-col items-center gap-2 px-3" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex max-w-lg items-start gap-2 rounded-lg px-4 py-3 text-sm text-white shadow-lg ${color[t.kind]}`}>
            {t.kind === 'success' ? <CheckCircle2 size={18} /> : t.kind === 'error' ? <XCircle size={18} /> : <AlertTriangle size={18} />}
            <span className="flex-1">{t.text}</span>
            <button aria-label="ปิด" onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}><X size={16} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ───────── Modal ─────────
export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size];
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={`flex max-h-[95vh] w-full ${w} flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl`}>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="ปิด"><X size={18} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

// ───────── Confirm dialog ─────────
interface ConfirmOpts { title: string; message?: ReactNode; confirmText?: string; danger?: boolean; requireReason?: boolean }
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<{ ok: boolean; reason: string }>>(async () => ({ ok: false, reason: '' }));
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: { ok: boolean; reason: string }) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const confirm = useCallback((o: ConfirmOpts) => new Promise<{ ok: boolean; reason: string }>((resolve) => { setReason(''); setState({ ...o, resolve }); }), []);
  const close = (ok: boolean) => {
    state?.resolve({ ok, reason: reason.trim() });
    setState(null);
  };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal open={!!state} onClose={() => close(false)} title={state?.title} size="sm"
        footer={<>
          <button className="btn-secondary" onClick={() => close(false)}>ยกเลิก</button>
          <button className={state?.danger ? 'btn-danger' : 'btn-primary'} disabled={state?.requireReason && !reason.trim()} onClick={() => close(true)}>{state?.confirmText ?? 'ยืนยัน'}</button>
        </>}>
        {state?.message && <div className="text-sm text-slate-600">{state.message}</div>}
        {state?.requireReason && (
          <div className="mt-3">
            <label className="label">เหตุผล *</label>
            <textarea className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
          </div>
        )}
      </Modal>
    </ConfirmCtx.Provider>
  );
}

// ───────── States ─────────
export const Spinner = ({ size = 20 }: { size?: number }) => <Loader2 className="animate-spin text-brand-600" size={size} />;

export function Loading({ text = 'กำลังโหลด...' }: { text?: string }) {
  return <div className="flex items-center justify-center gap-2 py-12 text-slate-500"><Spinner /> {text}</div>;
}
export function EmptyState({ text = 'ยังไม่มีข้อมูล', action }: { text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-slate-400">
      <Inbox size={40} />
      <p>{text}</p>
      {action}
    </div>
  );
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="m-4 flex flex-col items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-6 text-red-700">
      <XCircle />
      <p>{errorMessage(error)}</p>
      {retry && <button className="btn-secondary btn-sm" onClick={retry}>ลองใหม่</button>}
    </div>
  );
}

/** ห่อผลลัพธ์ react-query ให้มี loading/error/empty ครบ */
export function QueryView<T>({ q, empty, children }: { q: { isLoading: boolean; error: unknown; data: T | undefined; refetch: () => unknown }; empty?: (d: T) => boolean; children: (d: T) => ReactNode }) {
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  if (q.data === undefined) return <Loading />;
  if (empty?.(q.data)) return <EmptyState />;
  return <>{children(q.data)}</>;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, error, children, hint, className }: { label: ReactNode; error?: string | null; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    // ห่อด้วย <label> เพื่อผูกข้อความกับช่องกรอก (โปรแกรมอ่านหน้าจอ/คลิกที่ชื่อช่อง)
    <label className={`block ${className ?? ''}`}>
      <span className="label">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-red-600" role="alert">{error}</span>}
    </label>
  );
}

export function Money({ v, className = '' }: { v: unknown; className?: string }) {
  const n = Number(v ?? 0);
  return <span className={`tabular-nums ${n < 0 ? 'text-red-600' : ''} ${className}`}>{formatBaht(v as string)}</span>;
}

export function Badge({ children, color = 'slate' }: { children: ReactNode; color?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const c = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-100 text-emerald-700', red: 'bg-red-100 text-red-700', amber: 'bg-amber-100 text-amber-800', blue: 'bg-sky-100 text-sky-700' }[color];
  return <span className={`badge ${c}`}>{children}</span>;
}

export function Pagination({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return <p className="px-3 py-2 text-xs text-slate-500">ทั้งหมด {total.toLocaleString('th-TH')} รายการ</p>;
  return (
    <div className="flex items-center justify-between px-3 py-2 text-sm">
      <span className="text-slate-500">ทั้งหมด {total.toLocaleString('th-TH')} รายการ</span>
      <div className="flex items-center gap-2">
        <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>ก่อนหน้า</button>
        <span>{page} / {pages}</span>
        <button className="btn-secondary btn-sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>ถัดไป</button>
      </div>
    </div>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input type="date" className="input w-auto" value={from} max={to} onChange={(e) => onChange(e.target.value, to)} aria-label="ตั้งแต่วันที่" />
      <span className="text-slate-500">ถึง</span>
      <input type="date" className="input w-auto" value={to} min={from} onChange={(e) => onChange(from, e.target.value)} aria-label="ถึงวันที่" />
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; hidden?: boolean }[] }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b">
      {tabs.filter((t) => !t.hidden).map((t) => (
        <button key={t.value} onClick={() => onChange(t.value)} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${value === t.value ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function StatCard({ label, value, hint, tone = 'default', icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'good' | 'bad' | 'warn'; icon?: ReactNode }) {
  const t = { default: 'text-slate-900', good: 'text-emerald-700', bad: 'text-red-600', warn: 'text-amber-600' }[tone];
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between text-sm text-slate-500"><span>{label}</span>{icon}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${t}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

/** ปุ่มที่กันการกดซ้ำระหว่างประมวลผล */
export function AsyncButton({ onClick, children, className = 'btn-primary', disabled, ...rest }: { onClick: () => Promise<unknown>; children: ReactNode; className?: string; disabled?: boolean; title?: string; type?: 'button' | 'submit' }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  return (
    <button {...rest} className={className} disabled={disabled || busy} onClick={async () => {
      if (busy) return;
      setBusy(true);
      try { await onClick(); } catch (e) { toast.error(e); } finally { setBusy(false); }
    }}>
      {busy && <Spinner size={16} />} {children}
    </button>
  );
}
