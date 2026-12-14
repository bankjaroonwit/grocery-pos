import { useState } from 'react';
import { get } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDate, formatQty } from '../lib/format';
import { Page } from '../components/Layout';
import { ErrorState, PageHeader, Spinner } from '../components/ui';
import { CameraScanner } from '../components/CameraScanner';
import type { Product } from './Products';
import { uploadUrl } from '../lib/demo';

type Detail = Product & { lots: { id: string; lotNo: string; expDate: string | null; qtyRemaining: string }[] };

/** หน้าสำหรับมือถือ: สแกนด้วยกล้องเพื่อดูสินค้า ราคา สต็อก และวันหมดอายุ */
export function ScanPage() {
  const { can } = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [res, setRes] = useState<Detail | null>(null);
  const lookup = async (c: string) => {
    setCode(c);
    setBusy(true);
    setErr(null);
    try {
      const r = await get<{ product: Product }>(`/catalog/products/lookup?code=${encodeURIComponent(c)}`);
      setRes(await get<Detail>(`/catalog/products/${r.product.id}`));
    } catch (e) {
      setErr(e);
      setRes(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page>
      <PageHeader title="สแกนสินค้า" subtitle="ใช้กล้องมือถือสแกนบาร์โค้ดเพื่อตรวจสอบข้อมูล" />
      <div className="mx-auto max-w-md space-y-3">
        <CameraScanner onDetected={lookup} paused={busy} />
        <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) lookup(code.trim()); }} className="flex gap-2">
          <input className="input" inputMode="numeric" placeholder="หรือพิมพ์บาร์โค้ด/SKU" value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn-primary">ค้นหา</button>
        </form>
        {busy && <div className="flex justify-center"><Spinner /></div>}
        {err !== null && <ErrorState error={err} />}
        {res && (
          <div className="card space-y-2 p-4">
            {res.imagePath && <img src={uploadUrl(res.imagePath)} alt="" className="mx-auto h-32 rounded object-contain" />}
            <h2 className="text-xl font-bold">{res.name}</h2>
            <p className="text-sm text-slate-500">SKU {res.sku} · {res.category?.name ?? 'ไม่มีหมวด'}</p>
            <p className={`text-2xl font-bold ${Number(res.balance?.qtyOnHand ?? 0) <= 0 ? 'text-red-600' : 'text-brand-700'}`}>คงเหลือ {formatQty(res.balance?.qtyOnHand ?? 0)} {res.baseUnit.name}</p>
            {can('products.view_cost') && res.balance?.averageCost && <p className="text-sm">ต้นทุนเฉลี่ย {baht(res.balance.averageCost)}</p>}
            <table className="table-base">
              <tbody className="divide-y">
                {res.units.flatMap((u) => u.prices.map((p, i) => (
                  <tr key={`${u.id}${i}`}><td>{u.unit.name}</td><td>{p.tier === 'RETAIL' ? 'ปลีก' : 'ส่ง'}{Number(p.minQty) > 1 ? ` (≥${formatQty(p.minQty)})` : ''}</td><td className="num font-semibold">{baht(p.price)}</td></tr>
                )))}
              </tbody>
            </table>
            {res.lots.length > 0 && (
              <div>
                <h3 className="font-semibold">ล็อต/วันหมดอายุ (FEFO)</h3>
                <ul className="text-sm">
                  {res.lots.map((l) => (
                    <li key={l.id} className={`flex justify-between ${l.expDate && new Date(l.expDate) < new Date() ? 'text-red-600' : ''}`}>
                      <span>{l.lotNo} · {l.expDate ? fmtDate(l.expDate.slice(0, 10)) : 'ไม่มีวันหมดอายุ'}</span><span>{formatQty(l.qtyRemaining)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
