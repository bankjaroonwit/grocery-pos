import { FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post, errorMessage } from '../lib/api';
import { useApp } from '../lib/context';
import { Spinner } from '../components/ui';

export function LoginPage() {
  const { refreshMe, needsSetup, online } = useApp();
  const nav = useNavigate();
  const [shop, setShop] = useState<{ name: string; logoPath: string | null } | null>(null);
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [fullName, setF] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    get<{ name: string; logoPath: string | null }>('/settings/public').then(setShop).catch(() => {});
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (needsSetup) await post('/setup/admin', { username, password, fullName });
      await post('/auth/login', { username, password });
      await refreshMe();
      nav('/');
    } catch (ex) {
      setErr(errorMessage(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-6">
        <div className="text-center">
          {shop?.logoPath && <img src={`/uploads/${shop.logoPath}`} alt="" className="mx-auto mb-2 h-16" />}
          <h1 className="text-2xl font-bold text-brand-700">GROCERY POS</h1>
          <p className="text-sm text-slate-500">{shop?.name}</p>
        </div>
        {!online && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">ติดต่อเครื่อง Server ไม่ได้ กรุณาตรวจสอบว่าเปิดเครื่อง Server และเชื่อมต่อ Wi-Fi/LAN ของร้านแล้ว</div>}
        {needsSetup && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">ตั้งค่าครั้งแรก: สร้างบัญชีผู้ดูแลระบบ (Admin)</div>}
        {needsSetup && (
          <div><label className="label" htmlFor="fn">ชื่อ-นามสกุล</label><input id="fn" className="input" value={fullName} onChange={(e) => setF(e.target.value)} required /></div>
        )}
        <div><label className="label" htmlFor="u">ชื่อผู้ใช้</label><input id="u" className="input" autoComplete="username" value={username} onChange={(e) => setU(e.target.value)} required autoFocus /></div>
        <div>
          <label className="label" htmlFor="p">รหัสผ่าน</label>
          <input id="p" type="password" className="input" autoComplete={needsSetup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setP(e.target.value)} required minLength={needsSetup ? 8 : 1} />
          {needsSetup && <p className="mt-1 text-xs text-slate-500">อย่างน้อย 8 ตัวอักษร</p>}
        </div>
        {err && <div className="rounded-lg bg-red-50 p-2 text-sm text-red-700" role="alert">{err}</div>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy && <Spinner size={16} />}{needsSetup ? 'สร้างบัญชีและเข้าสู่ระบบ' : 'เข้าสู่ระบบ'}</button>
      </form>
    </div>
  );
}
