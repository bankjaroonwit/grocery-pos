import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { get, qs } from '../lib/api';
import type { Product } from '../pages/Products';
import { formatQty } from '../lib/format';

/** ช่องค้นหาสินค้า (ชื่อ/SKU/บาร์โค้ด) แล้วเลือก — ใช้ในหน้าจัดซื้อ ปรับสต็อก โปรโมชั่น */
export function ProductPicker({ onPick, placeholder = 'ค้นหา/สแกนสินค้าเพื่อเพิ่ม' }: { onPick: (p: Product) => void; placeholder?: string }) {
  const [q, setQ] = useState('');
  const res = useQuery({ queryKey: ['product-pick', q], queryFn: () => get<{ items: Product[] }>(`/catalog/products${qs({ q, pageSize: 15 })}`), enabled: q.trim().length > 0 });
  const pick = (p: Product) => { onPick(p); setQ(''); };
  return (
    <div className="relative">
      <input className="input" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && res.data?.items.length === 1) { e.preventDefault(); pick(res.data.items[0]); } }} />
      {q && res.data && (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border bg-white shadow-lg">
          {res.data.items.map((p) => (
            <li key={p.id}><button type="button" className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => pick(p)}>
              <span>{p.name} <span className="text-xs text-slate-500">{p.sku}</span></span><span className="text-xs">คงเหลือ {formatQty(p.balance?.qtyOnHand ?? 0)} {p.baseUnit.name}</span>
            </button></li>
          ))}
          {res.data.items.length === 0 && <li className="px-3 py-2 text-sm text-slate-400">ไม่พบสินค้า</li>}
        </ul>
      )}
    </div>
  );
}
