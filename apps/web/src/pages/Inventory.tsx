import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { MOVEMENT_TYPE_LABELS } from '@grocery-pos/shared';
import { downloadUrl, get, post, put, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, daysAgo, fmtDate, fmtDateTime, formatQty, todayStr } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, DateRange, Field, Modal, PageHeader, Pagination, QueryView, Tabs, useConfirm, useToast } from '../components/ui';
import { ProductPicker } from '../components/ProductPicker';
import type { Product } from './Products';

type Tab = 'low' | 'expiry' | 'expired' | 'movements' | 'adjust' | 'counts';

export function InventoryPage() {
  const { can } = useApp();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'low';
  return (
    <Page>
      <PageHeader title="สต็อกและล็อตสินค้า" />
      <Tabs value={tab} onChange={(t) => setParams({ tab: t })} tabs={[
        { value: 'low', label: 'ใกล้หมด/หมดสต็อก' },
        { value: 'expiry', label: 'ใกล้หมดอายุ' },
        { value: 'expired', label: 'หมดอายุแล้ว' },
        { value: 'movements', label: 'ประวัติสต็อก' },
        { value: 'adjust', label: 'ปรับสต็อก', hidden: !can('inventory.adjust') },
        { value: 'counts', label: 'ตรวจนับ', hidden: !can('inventory.count', 'inventory.adjust') },
      ]} />
      {tab === 'low' && <LowStock />}
      {(tab === 'expiry' || tab === 'expired') && <Expiry mode={tab === 'expiry' ? 'near' : 'expired'} />}
      {tab === 'movements' && <Movements />}
      {tab === 'adjust' && <Adjustments />}
      {tab === 'counts' && <Counts />}
    </Page>
  );
}

function LowStock() {
  const q = useQuery({ queryKey: ['low-stock'], queryFn: () => get<{ product_id: string; sku: string; name: string; unit: string; qty: string; reorder_level: string; status: string }[]>('/reports/low-stock') });
  return (
    <div className="card overflow-x-auto"><QueryView q={q} empty={(d) => !d.length}>{(d) => (
      <table className="table-base"><thead><tr><th>SKU</th><th>สินค้า</th><th className="num">คงเหลือ</th><th className="num">จุดแจ้งเตือน</th><th>สถานะ</th></tr></thead>
        <tbody className="divide-y">{d.map((r) => <tr key={r.product_id}><td className="font-mono text-xs">{r.sku}</td><td>{r.name}</td><td className="num">{formatQty(r.qty)} {r.unit}</td><td className="num">{formatQty(r.reorder_level)}</td><td>{r.status === 'OUT' ? <Badge color="red">หมดสต็อก</Badge> : <Badge color="amber">ใกล้หมด</Badge>}</td></tr>)}</tbody></table>
    )}</QueryView></div>
  );
}

function Expiry({ mode }: { mode: 'near' | 'expired' }) {
  const { can } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ['expiry', mode, days], queryFn: () => get<{ lot_id: string; lot_no: string; product_id: string; sku: string; name: string; unit: string; exp_date: string; qty: string; days_left: number; value: string; status: string }[]>(`/reports/expiry${qs({ mode, days: mode === 'near' ? days : undefined })}`) });
  const writeOff = async (r: { lot_id: string; product_id: string; qty: string; name: string; lot_no: string }) => {
    const c = await confirm({ title: 'ตัดสินค้าหมดอายุออกจากสต็อก', message: `${r.name} ล็อต ${r.lot_no} จำนวน ${formatQty(r.qty)}`, danger: true, requireReason: true, confirmText: 'ตัดออก' });
    if (!c.ok) return;
    try {
      await post('/inventory/adjustments', { type: 'EXPIRED_WRITE_OFF', reason: c.reason, items: [{ productId: r.product_id, lotId: r.lot_id, qty: r.qty }] });
      toast.success('ตัดสต็อกแล้ว');
      q.refetch();
    } catch (e) { toast.error(e); }
  };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {mode === 'near' && <>ภายใน <input type="number" className="input w-24" value={days} min={1} onChange={(e) => setDays(Number(e.target.value) || 30)} /> วัน</>}
        <button className="btn-secondary btn-sm" onClick={() => downloadUrl(`/reports/expiry${qs({ mode, days, format: 'xlsx' })}`)}>Export Excel</button>
      </div>
      <div className="card overflow-x-auto"><QueryView q={q} empty={(d) => !d.length}>{(d) => (
        <table className="table-base"><thead><tr><th>สินค้า</th><th>ล็อต</th><th>วันหมดอายุ</th><th className="num">เหลือ (วัน)</th><th className="num">จำนวน</th>{can('products.view_cost') && <th className="num">มูลค่า</th>}<th></th></tr></thead>
          <tbody className="divide-y">{d.map((r) => (
            <tr key={r.lot_id}><td>{r.name}<div className="text-xs text-slate-500">{r.sku}</div></td><td className="font-mono text-xs">{r.lot_no}</td><td>{fmtDate(r.exp_date)}</td>
              <td className={`num ${r.days_left < 0 ? 'text-red-600' : r.days_left <= 7 ? 'text-amber-600' : ''}`}>{r.days_left}</td><td className="num">{formatQty(r.qty)} {r.unit}</td>
              {can('products.view_cost') && <td className="num">{baht(r.value)}</td>}
              <td>{can('inventory.adjust') && <button className="btn-secondary btn-sm" onClick={() => writeOff(r)}>ตัดทิ้ง</button>}</td></tr>
          ))}</tbody></table>
      )}</QueryView></div>
    </>
  );
}

function Movements() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayStr());
  const [type, setType] = useState('');
  const [product, setProduct] = useState<Product | null>(null);
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['movements', from, to, type, product?.id, page], queryFn: () => get<{ total: number; items: { id: string; createdAt: string; type: string; qtyChange: string; qtyAfter: string; unitCost?: string; reason: string | null; userName: string; product: { name: string; sku: string; baseUnit: { name: string } }; lot: { lotNo: string } | null }[] }>(`/inventory/movements${qs({ from, to, type, productId: product?.id, page, pageSize: 100 })}`) });
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <select className="input w-48" value={type} onChange={(e) => setType(e.target.value)}><option value="">ทุกประเภท</option>{Object.entries(MOVEMENT_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <div className="w-64">{product ? <span className="badge bg-slate-100">{product.name} <button className="ml-1" onClick={() => setProduct(null)}>×</button></span> : <ProductPicker onPick={setProduct} placeholder="กรองตามสินค้า" />}</div>
      </div>
      <div className="card overflow-x-auto"><QueryView q={q} empty={(d) => !d.items.length}>{(d) => (
        <>
          <table className="table-base"><thead><tr><th>วันเวลา</th><th>สินค้า</th><th>ประเภท</th><th>ล็อต</th><th className="num">เปลี่ยนแปลง</th><th className="num">คงเหลือหลัง</th>{d.items[0]?.unitCost !== undefined && <th className="num">ต้นทุน/หน่วย</th>}<th>ผู้ทำรายการ</th><th>เหตุผล</th></tr></thead>
            <tbody className="divide-y">{d.items.map((m) => (
              <tr key={m.id}><td className="whitespace-nowrap">{fmtDateTime(m.createdAt)}</td><td>{m.product.name}</td><td>{MOVEMENT_TYPE_LABELS[m.type] ?? m.type}</td><td className="text-xs">{m.lot?.lotNo ?? '-'}</td>
                <td className={`num ${Number(m.qtyChange) < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{Number(m.qtyChange) > 0 ? '+' : ''}{formatQty(m.qtyChange)}</td><td className="num">{formatQty(m.qtyAfter)} {m.product.baseUnit.name}</td>
                {m.unitCost !== undefined && <td className="num">{baht(m.unitCost)}</td>}<td>{m.userName}</td><td className="text-xs">{m.reason}</td></tr>
            ))}</tbody></table>
          <Pagination page={page} pageSize={100} total={d.total} onChange={setPage} />
        </>
      )}</QueryView></div>
    </>
  );
}

function Adjustments() {
  const toast = useToast();
  const [type, setType] = useState('ADJUSTMENT_OUT');
  const [reason, setReason] = useState('');
  const [items, setItems] = useState<{ product: Product; qty: string; unitCost: string; expDate: string }[]>([]);
  const hist = useQuery({ queryKey: ['adjustments'], queryFn: () => get<{ items: { id: string; adjNo: string; type: string; reason: string; createdAt: string; items: { id: string; qty: string }[] }[] }>('/inventory/adjustments') });
  const submit = async () => {
    await post('/inventory/adjustments', { type, reason, items: items.map((i) => ({ productId: i.product.id, qty: i.qty, unitCost: type === 'ADJUSTMENT_IN' && i.unitCost ? i.unitCost : null, expDate: i.expDate || null })) });
    toast.success('บันทึกการปรับสต็อกแล้ว');
    setItems([]); setReason('');
    hist.refetch();
  };
  const labels: Record<string, string> = { ADJUSTMENT_IN: 'ปรับเพิ่ม', ADJUSTMENT_OUT: 'ปรับลด', DAMAGE: 'สินค้าเสียหาย', LOSS: 'สินค้าสูญหาย', EXPIRED_WRITE_OFF: 'ตัดสินค้าหมดอายุ' };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">บันทึกปรับสต็อก</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="ประเภท"><select className="input" value={type} onChange={(e) => setType(e.target.value)}>{Object.entries(labels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="เหตุผล *"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        <ProductPicker onPick={(p) => setItems([...items, { product: p, qty: '1', unitCost: '', expDate: '' }])} />
        {items.map((it, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2 border-b pb-2">
            <div className="flex-1 text-sm">{it.product.name}<div className="text-xs text-slate-500">คงเหลือ {formatQty(it.product.balance?.qtyOnHand ?? 0)} {it.product.baseUnit.name}</div></div>
            <Field label={`จำนวน (${it.product.baseUnit.name})`}><input className="input w-24" inputMode="decimal" value={it.qty} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} /></Field>
            {type === 'ADJUSTMENT_IN' && <Field label="ต้นทุน/หน่วย"><input className="input w-24" placeholder="เฉลี่ย" value={it.unitCost} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unitCost: e.target.value } : x)))} /></Field>}
            {type === 'ADJUSTMENT_IN' && it.product.trackExpiry && <Field label="วันหมดอายุ"><input type="date" className="input" value={it.expDate} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, expDate: e.target.value } : x)))} /></Field>}
            <button className="btn-ghost btn-sm text-red-600" onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
          </div>
        ))}
        <AsyncButton onClick={submit} disabled={!items.length || !reason.trim()}>บันทึก</AsyncButton>
        <p className="text-xs text-slate-500">การปรับลดจะตัดจากล็อตที่หมดอายุก่อน (FEFO) ที่ต้นทุนเฉลี่ยปัจจุบัน · ทุกรายการถูกบันทึกในประวัติสต็อกและ Audit Log</p>
      </div>
      <div className="card overflow-x-auto p-0"><h3 className="p-4 pb-0 font-semibold">ประวัติการปรับสต็อก</h3>
        <QueryView q={hist} empty={(d) => !d.items.length}>{(d) => (
          <table className="table-base"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ประเภท</th><th>เหตุผล</th><th className="num">รายการ</th></tr></thead>
            <tbody className="divide-y">{d.items.map((a) => <tr key={a.id}><td className="font-mono text-xs">{a.adjNo}</td><td>{fmtDateTime(a.createdAt)}</td><td>{labels[a.type]}</td><td>{a.reason}</td><td className="num">{a.items.length}</td></tr>)}</tbody></table>
        )}</QueryView>
      </div>
    </div>
  );
}

interface CountDetail { id: string; countNo: string; status: string; items: { id: string; productId: string; systemQty: string; countedQty: string | null; diffQty: string | null; product?: { name: string; sku: string; baseUnit: { name: string }; barcodes: { code: string }[] } }[] }

function Counts() {
  const { can } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['counts'], queryFn: () => get<{ id: string; countNo: string; status: string; createdAt: string; postedAt: string | null; _count: { items: number } }[]>('/inventory/counts') });
  const create = async () => {
    const r = await post<{ id: string }>('/inventory/counts', {});
    toast.success('สร้างใบตรวจนับแล้ว (ทุกสินค้าที่ใช้งาน)');
    list.refetch();
    setOpen(r.id);
  };
  return (
    <>
      <div className="mb-3">{can('inventory.count') && <AsyncButton onClick={create}>สร้างใบตรวจนับใหม่</AsyncButton>}</div>
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.length}>{(d) => (
        <table className="table-base"><thead><tr><th>เลขที่</th><th>สร้างเมื่อ</th><th className="num">รายการ</th><th>สถานะ</th><th></th></tr></thead>
          <tbody className="divide-y">{d.map((c) => <tr key={c.id}><td className="font-mono">{c.countNo}</td><td>{fmtDateTime(c.createdAt)}</td><td className="num">{c._count.items}</td><td>{c.status === 'POSTED' ? <Badge color="green">ยืนยันแล้ว</Badge> : c.status === 'CANCELLED' ? <Badge>ยกเลิก</Badge> : <Badge color="amber">กำลังนับ</Badge>}</td><td><button className="btn-secondary btn-sm" onClick={() => setOpen(c.id)}>เปิด</button></td></tr>)}</tbody></table>
      )}</QueryView></div>
      {open && <CountModal id={open} onClose={() => { setOpen(null); list.refetch(); }} />}
    </>
  );
}

function CountModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [filter, setFilter] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const q = useQuery({ queryKey: ['count', id], queryFn: () => get<CountDetail>(`/inventory/counts/${id}`) });
  const save = async () => {
    await put(`/inventory/counts/${id}`, { items: Object.entries(vals).map(([productId, v]) => ({ productId, countedQty: v === '' ? null : v })) });
    toast.success('บันทึกจำนวนที่นับแล้ว');
    q.refetch();
  };
  const postCount = async () => {
    await save();
    const c = await confirm({ title: 'ยืนยันผลตรวจนับ', message: 'ระบบจะปรับสต็อกตามส่วนต่าง (จำนวนที่นับ − ยอดในระบบขณะยืนยัน) และไม่สามารถแก้ไขได้อีก', confirmText: 'ยืนยันและปรับสต็อก' });
    if (!c.ok) return;
    const r = await post<{ gainValue: string; lossValue: string }>(`/inventory/counts/${id}/post`);
    toast.success(`ปรับสต็อกแล้ว: เพิ่ม ${baht(r.gainValue)} / ลด ${baht(r.lossValue)}`);
    onClose();
  };
  return (
    <Modal open onClose={onClose} size="xl" title={`ใบตรวจนับ ${q.data?.countNo ?? ''}`} footer={q.data?.status === 'DRAFT' && <>
      <AsyncButton className="btn-secondary" onClick={async () => { await post(`/inventory/counts/${id}/cancel`); onClose(); }}>ยกเลิกใบนับ</AsyncButton>
      <AsyncButton className="btn-secondary" onClick={save}>บันทึกชั่วคราว</AsyncButton>
      {can('inventory.adjust') && <AsyncButton onClick={postCount}>ยืนยันผลนับ</AsyncButton>}
    </>}>
      <input className="input mb-3" placeholder="ค้นหา/สแกนสินค้า" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <QueryView q={q}>{(d) => (
        <table className="table-base"><thead><tr><th>สินค้า</th><th className="num">ในระบบ</th><th>นับได้</th><th className="num">ส่วนต่าง</th></tr></thead>
          <tbody className="divide-y">{d.items.filter((i) => !filter || i.product?.name.includes(filter) || i.product?.sku.includes(filter) || i.product?.barcodes.some((b) => b.code === filter)).map((i) => {
            const v = vals[i.productId] ?? (i.countedQty ?? '');
            return (
              <tr key={i.id}><td>{i.product?.name}<div className="text-xs text-slate-500">{i.product?.sku}</div></td><td className="num">{formatQty(i.systemQty)} {i.product?.baseUnit.name}</td>
                <td>{d.status === 'DRAFT' ? <input className="input w-28" inputMode="decimal" value={v} onChange={(e) => setVals({ ...vals, [i.productId]: e.target.value })} /> : formatQty(i.countedQty ?? '-')}</td>
                <td className="num">{i.diffQty !== null ? formatQty(i.diffQty) : v !== '' ? formatQty(Number(v) - Number(i.systemQty)) : '-'}</td></tr>
            );
          })}</tbody></table>
      )}</QueryView>
    </Modal>
  );
}
