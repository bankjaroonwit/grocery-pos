import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { ApiError, get, post, put } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, Field, Modal, PageHeader, QueryView, useConfirm } from '../components/ui';
import { ProductPicker } from '../components/ProductPicker';
import { useRefs } from './Products';

interface Promo { id: string; name: string; type: string; value: string | null; buyQty: string | null; getQty: string | null; minQty: string | null; priority: number; tier: string; startAt: string; endAt: string | null; daysOfWeek: number[]; startTime: string | null; endTime: string | null; isActive: boolean; products: { product: { id: string; name: string } }[]; categories: { category: { id: string; name: string } }[] }
const TYPES: Record<string, string> = { PERCENT_OFF: 'ลดเป็น %', AMOUNT_OFF: 'ลดบาทต่อหน่วยฐาน', FIXED_PRICE: 'ราคาพิเศษต่อหน่วยฐาน', BUY_X_GET_Y: 'ซื้อ X แถม Y', QTY_DISCOUNT: 'ซื้อครบจำนวนลด %' };
const DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

function describe(p: Promo) {
  switch (p.type) {
    case 'PERCENT_OFF': return `ลด ${Number(p.value)}%`;
    case 'AMOUNT_OFF': return `ลด ${Number(p.value)} บาท/หน่วย`;
    case 'FIXED_PRICE': return `ราคา ${Number(p.value)} บาท/หน่วย`;
    case 'BUY_X_GET_Y': return `ซื้อ ${Number(p.buyQty)} แถม ${Number(p.getQty)}`;
    default: return `ซื้อ ≥ ${Number(p.minQty)} ลด ${Number(p.value)}%`;
  }
}

export function PromotionsPage() {
  const [edit, setEdit] = useState<Promo | 'new' | null>(null);
  const list = useQuery({ queryKey: ['promotions'], queryFn: () => get<Promo[]>('/promotions') });
  const now = Date.now();
  return (
    <Page>
      <PageHeader title="โปรโมชั่น" subtitle="ใช้ได้ 1 โปรต่อรายการสินค้า (ไม่ซ้อนกัน) เลือกตาม priority สูงสุด และไม่ใช้กับรายการที่แคชเชียร์ปรับราคา/ให้ส่วนลดเอง" actions={<button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} /> สร้างโปรโมชั่น</button>} />
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.length}>{(d) => (
        <table className="table-base"><thead><tr><th>ชื่อ</th><th>เงื่อนไข</th><th>ใช้กับ</th><th>ช่วงเวลา</th><th className="num">Priority</th><th>สถานะ</th><th /></tr></thead>
          <tbody className="divide-y">{d.map((p) => {
            const live = p.isActive && new Date(p.startAt).getTime() <= now && (!p.endAt || new Date(p.endAt).getTime() >= now);
            return <tr key={p.id}><td className="font-medium">{p.name}</td><td>{describe(p)}{p.tier !== 'ALL' && <Badge>{p.tier === 'RETAIL' ? 'ปลีก' : 'ส่ง'}</Badge>}</td>
              <td className="text-xs">{[...p.products.map((x) => x.product.name), ...p.categories.map((x) => `หมวด ${x.category.name}`)].join(', ')}</td>
              <td className="text-xs">{fmtDateTime(p.startAt)} – {p.endAt ? fmtDateTime(p.endAt) : 'ไม่กำหนด'}{p.daysOfWeek.length > 0 && <div>วัน {p.daysOfWeek.map((x) => DAYS[x]).join(' ')}</div>}{p.startTime && <div>{p.startTime}–{p.endTime}</div>}</td>
              <td className="num">{p.priority}</td><td>{live ? <Badge color="green">กำลังใช้งาน</Badge> : p.isActive ? <Badge color="amber">ยังไม่ถึง/หมดเวลา</Badge> : <Badge>ปิด</Badge>}</td>
              <td><button className="btn-secondary btn-sm" onClick={() => setEdit(p)}>แก้ไข</button></td></tr>;
          })}</tbody></table>
      )}</QueryView></div>
      {edit && <PromoForm p={edit === 'new' ? null : edit} onClose={() => { setEdit(null); list.refetch(); }} />}
    </Page>
  );
}

const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 7 * 3600e3).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : null);

function PromoForm({ p, onClose }: { p: Promo | null; onClose: () => void }) {
  const refs = useRefs();
  const confirm = useConfirm();
  const [f, setF] = useState({
    name: p?.name ?? '', type: p?.type ?? 'PERCENT_OFF', value: p?.value ? String(Number(p.value)) : '', buyQty: p?.buyQty ? String(Number(p.buyQty)) : '', getQty: p?.getQty ? String(Number(p.getQty)) : '', minQty: p?.minQty ? String(Number(p.minQty)) : '',
    priority: p?.priority ?? 0, tier: p?.tier ?? 'ALL', startAt: toLocal(p?.startAt ?? new Date().toISOString()), endAt: toLocal(p?.endAt ?? null), daysOfWeek: p?.daysOfWeek ?? [], startTime: p?.startTime ?? '', endTime: p?.endTime ?? '', isActive: p?.isActive ?? true,
  });
  const [products, setProducts] = useState(p?.products.map((x) => x.product) ?? []);
  const [categoryIds, setCats] = useState(p?.categories.map((x) => x.category.id) ?? []);
  const save = async (confirmOverlap = false): Promise<void> => {
    const body = { ...f, value: f.value || null, buyQty: f.buyQty || null, getQty: f.getQty || null, minQty: f.minQty || null, startAt: fromLocal(f.startAt), endAt: fromLocal(f.endAt), startTime: f.startTime || null, endTime: f.endTime || null, productIds: products.map((x) => x.id), categoryIds, confirmOverlap };
    try {
      if (p) await put(`/promotions/${p.id}`, body); else await post('/promotions', body);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'PROMOTION_OVERLAP') {
        const c = await confirm({ title: 'โปรโมชั่นทับซ้อน', message: e.message, confirmText: 'บันทึกต่อ' });
        if (c.ok) return save(true);
        return;
      }
      throw e;
    }
  };
  const needValue = ['PERCENT_OFF', 'AMOUNT_OFF', 'FIXED_PRICE', 'QTY_DISCOUNT'].includes(f.type);
  return (
    <Modal open onClose={onClose} size="lg" title={p ? 'แก้ไขโปรโมชั่น' : 'สร้างโปรโมชั่น'} footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={() => save()} disabled={!f.name.trim() || (!products.length && !categoryIds.length)}>บันทึก</AsyncButton></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อโปรโมชั่น *" className="sm:col-span-2"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="ประเภท"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {needValue && <Field label={f.type === 'PERCENT_OFF' || f.type === 'QTY_DISCOUNT' ? 'เปอร์เซ็นต์' : 'บาท'}><input className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>}
        {f.type === 'BUY_X_GET_Y' && <><Field label="ซื้อ (หน่วยฐาน)"><input className="input" value={f.buyQty} onChange={(e) => setF({ ...f, buyQty: e.target.value })} /></Field><Field label="แถม (หน่วยฐาน)"><input className="input" value={f.getQty} onChange={(e) => setF({ ...f, getQty: e.target.value })} /></Field></>}
        {f.type === 'QTY_DISCOUNT' && <Field label="ซื้อครบ (หน่วยฐาน)"><input className="input" value={f.minQty} onChange={(e) => setF({ ...f, minQty: e.target.value })} /></Field>}
        <Field label="ใช้กับราคา"><select className="input" value={f.tier} onChange={(e) => setF({ ...f, tier: e.target.value })}><option value="ALL">ทั้งปลีกและส่ง</option><option value="RETAIL">ปลีกเท่านั้น</option><option value="WHOLESALE">ส่งเท่านั้น</option></select></Field>
        <Field label="Priority (สูง = ใช้ก่อน)"><input type="number" className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></Field>
        <Field label="เริ่ม"><input type="datetime-local" className="input" value={f.startAt} onChange={(e) => setF({ ...f, startAt: e.target.value })} /></Field>
        <Field label="สิ้นสุด (ว่าง = ไม่กำหนด)"><input type="datetime-local" className="input" value={f.endAt} onChange={(e) => setF({ ...f, endAt: e.target.value })} /></Field>
        <Field label="เฉพาะวัน (ไม่เลือก = ทุกวัน)" className="sm:col-span-2"><div className="flex gap-1">{DAYS.map((d, i) => <button type="button" key={i} className={`btn-sm rounded border px-3 ${f.daysOfWeek.includes(i) ? 'bg-brand-600 text-white' : ''}`} onClick={() => setF({ ...f, daysOfWeek: f.daysOfWeek.includes(i) ? f.daysOfWeek.filter((x) => x !== i) : [...f.daysOfWeek, i] })}>{d}</button>)}</div></Field>
        <Field label="ช่วงเวลาในวัน เริ่ม"><input type="time" className="input" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
        <Field label="ถึง"><input type="time" className="input" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
        <div className="sm:col-span-2">
          <label className="label">สินค้าที่ร่วมรายการ</label>
          <ProductPicker onPick={(x) => !products.find((y) => y.id === x.id) && setProducts([...products, { id: x.id, name: x.name }])} />
          <div className="mt-2 flex flex-wrap gap-1">{products.map((x) => <span key={x.id} className="badge bg-slate-100">{x.name}<button className="ml-1" onClick={() => setProducts(products.filter((y) => y.id !== x.id))}>×</button></span>)}</div>
        </div>
        <div className="sm:col-span-2">
          <label className="label">หรือทั้งหมวดหมู่</label>
          <div className="flex flex-wrap gap-2">{refs.categories.map((c) => <label key={c.id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={categoryIds.includes(c.id)} onChange={(e) => setCats(e.target.checked ? [...categoryIds, c.id] : categoryIds.filter((x) => x !== c.id))} />{c.name}</label>)}</div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> เปิดใช้งาน</label>
      </div>
    </Modal>
  );
}
