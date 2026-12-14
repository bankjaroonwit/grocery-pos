import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { get, post, put, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDate, fmtDateTime, formatQty } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, Field, Modal, PageHeader, QueryView, Tabs, useConfirm, useToast } from '../components/ui';
import { ProductPicker } from '../components/ProductPicker';
import type { Product } from './Products';

type Tab = 'receipts' | 'orders' | 'suppliers' | 'payables';
interface Supplier { id: string; code: string | null; name: string; contactName: string | null; phone: string | null; address: string | null; taxId: string | null; note: string | null; isActive: boolean; payable: string }

export function PurchasingPage() {
  const { can } = useApp();
  const [tab, setTab] = useState<Tab>('receipts');
  return (
    <Page>
      <PageHeader title="จัดซื้อและรับสินค้า" />
      <Tabs value={tab} onChange={setTab} tabs={[
        { value: 'receipts', label: 'ใบรับสินค้า' },
        { value: 'orders', label: 'ใบสั่งซื้อ' },
        { value: 'suppliers', label: 'ผู้จำหน่าย' },
        { value: 'payables', label: 'เจ้าหนี้/จ่ายเงิน', hidden: !can('suppliers.pay', 'purchasing.view') },
      ]} />
      {tab === 'receipts' && <Receipts />}
      {tab === 'orders' && <Orders />}
      {tab === 'suppliers' && <Suppliers />}
      {tab === 'payables' && <Payables />}
    </Page>
  );
}

const useSuppliers = () => useQuery({ queryKey: ['suppliers'], queryFn: () => get<Supplier[]>('/purchasing/suppliers') });

function Suppliers() {
  const { can } = useApp();
  const list = useSuppliers();
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <>
      {can('suppliers.manage') && <button className="btn-primary mb-3" onClick={() => setEdit('new')}><Plus size={16} /> เพิ่มผู้จำหน่าย</button>}
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.length}>{(d) => (
        <table className="table-base"><thead><tr><th>ชื่อ</th><th>ผู้ติดต่อ</th><th>โทร</th><th className="num">ยอดค้างจ่าย</th><th></th></tr></thead>
          <tbody className="divide-y">{d.map((s) => <tr key={s.id}><td className="font-medium">{s.name}{!s.isActive && <Badge color="red">ปิด</Badge>}</td><td>{s.contactName}</td><td>{s.phone}</td><td className="num">{baht(s.payable)}</td>
            <td className="whitespace-nowrap"><button className="btn-ghost btn-sm" onClick={() => setDetail(s.id)}>ประวัติ</button>{can('suppliers.manage') && <button className="btn-secondary btn-sm" onClick={() => setEdit(s)}>แก้ไข</button>}</td></tr>)}</tbody></table>
      )}</QueryView></div>
      {edit && <SupplierForm s={edit === 'new' ? null : edit} onClose={() => { setEdit(null); list.refetch(); }} />}
      {detail && <SupplierDetail id={detail} onClose={() => setDetail(null)} />}
    </>
  );
}

function SupplierForm({ s, onClose }: { s: Supplier | null; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ code: s?.code ?? '', name: s?.name ?? '', contactName: s?.contactName ?? '', phone: s?.phone ?? '', address: s?.address ?? '', taxId: s?.taxId ?? '', note: s?.note ?? '', isActive: s?.isActive ?? true });
  const save = async () => {
    if (s) await put(`/purchasing/suppliers/${s.id}`, f);
    else await post('/purchasing/suppliers', f);
    toast.success('บันทึกแล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={s ? 'แก้ไขผู้จำหน่าย' : 'เพิ่มผู้จำหน่าย'} footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={save} disabled={!f.name.trim()}>บันทึก</AsyncButton></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อ *"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="รหัส"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="ผู้ติดต่อ"><input className="input" value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="โทรศัพท์"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="เลขผู้เสียภาษี"><input className="input" value={f.taxId} onChange={(e) => setF({ ...f, taxId: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> ใช้งาน</label>
        <Field label="ที่อยู่" className="sm:col-span-2"><textarea className="input" rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="หมายเหตุ" className="sm:col-span-2"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function SupplierDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['supplier', id], queryFn: () => get<Supplier & { receipts: { id: string; grNo: string; receivedDate: string; totalAmount: string; status: string }[]; payments: { id: string; paidAt: string; amount: string; method: string; reference: string | null }[] }>(`/purchasing/suppliers/${id}`) });
  return (
    <Modal open onClose={onClose} size="lg" title={q.data?.name ?? 'ผู้จำหน่าย'}>
      <QueryView q={q}>{(s) => (
        <div className="space-y-4 text-sm">
          <p>โทร {s.phone ?? '-'} · ยอดค้างจ่าย <b>{baht(s.payable)}</b></p>
          <div><h4 className="font-semibold">ประวัติการซื้อ</h4>
            <table className="table-base"><tbody className="divide-y">{s.receipts.map((r) => <tr key={r.id}><td>{r.grNo}</td><td>{fmtDateTime(r.receivedDate)}</td><td>{r.status}</td><td className="num">{baht(r.totalAmount)}</td></tr>)}</tbody></table></div>
          <div><h4 className="font-semibold">ประวัติการชำระเงิน</h4>
            <table className="table-base"><tbody className="divide-y">{s.payments.map((p) => <tr key={p.id}><td>{fmtDateTime(p.paidAt)}</td><td>{p.method === 'CASH' ? 'เงินสด' : 'โอน'} {p.reference}</td><td className="num">{baht(p.amount)}</td></tr>)}</tbody></table></div>
        </div>
      )}</QueryView>
    </Modal>
  );
}

interface PUnit { id: string; factor: string; isBase: boolean; isPurchaseDefault: boolean; unit: { name: string } }
interface LineForm { purchaseOrderItemId?: string | null; product: { id: string; name: string; trackExpiry: boolean; units: PUnit[] }; productUnitId: string; qty: string; unitCost: string; lineDiscount: string; lotNo: string; mfgDate: string; expDate: string }

const defaultUnit = (p: Product | LineForm['product']) => (p.units.find((u) => u.isPurchaseDefault) ?? p.units.find((u) => u.isBase) ?? p.units[0]).id;

function Orders() {
  const { can } = useApp();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [receiveFrom, setReceiveFrom] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['pos-list'], queryFn: () => get<{ items: { id: string; poNo: string; status: string; orderDate: string; subtotal: string; supplier: { name: string } }[] }>('/purchasing/orders?pageSize=200') });
  const statusLabel: Record<string, [string, 'slate' | 'green' | 'amber' | 'red' | 'blue']> = { DRAFT: ['ร่าง', 'slate'], ORDERED: ['สั่งแล้ว', 'blue'], PARTIAL: ['รับบางส่วน', 'amber'], RECEIVED: ['รับครบ', 'green'], CLOSED: ['ปิด', 'slate'], CANCELLED: ['ยกเลิก', 'red'] };
  return (
    <>
      {can('purchasing.manage') && <button className="btn-primary mb-3" onClick={() => setOpen('new')}><Plus size={16} /> สร้างใบสั่งซื้อ</button>}
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.items.length}>{(d) => (
        <table className="table-base"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ผู้จำหน่าย</th><th className="num">มูลค่า</th><th>สถานะ</th><th></th></tr></thead>
          <tbody className="divide-y">{d.items.map((p) => (
            <tr key={p.id}><td className="font-mono">{p.poNo}</td><td>{fmtDate(p.orderDate)}</td><td>{p.supplier.name}</td><td className="num">{baht(p.subtotal)}</td><td><Badge color={statusLabel[p.status][1]}>{statusLabel[p.status][0]}</Badge></td>
              <td className="whitespace-nowrap"><button className="btn-secondary btn-sm" onClick={() => setOpen(p.id)}>เปิด</button>{can('purchasing.receive') && ['ORDERED', 'PARTIAL'].includes(p.status) && <button className="btn-primary btn-sm ml-1" onClick={() => setReceiveFrom(p.id)}>รับสินค้า</button>}</td></tr>
          ))}</tbody></table>
      )}</QueryView></div>
      {open && <OrderForm id={open === 'new' ? null : open} onClose={() => { setOpen(null); list.refetch(); }} />}
      {receiveFrom && <ReceiptForm fromPo={receiveFrom} id={null} onClose={() => { setReceiveFrom(null); list.refetch(); }} />}
    </>
  );
}

function OrderForm({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { can } = useApp();
  const toast = useToast();
  const suppliers = useSuppliers();
  const [supplierId, setSupplierId] = useState('');
  const [expectedDate, setExpected] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineForm[]>([]);
  const [status, setStatus] = useState('DRAFT');
  const [loaded, setLoaded] = useState(!id);
  const [poId, setPoId] = useState(id);
  useQuery({
    queryKey: ['po', id], enabled: !!id && !loaded,
    queryFn: async () => {
      const po = await get<{ supplierId: string; status: string; expectedDate: string | null; note: string | null; items: { id: string; productUnitId: string; qty: string; receivedQty: string; unitCost: string; productUnit: { product: { id: string; name: string } } }[] }>(`/purchasing/orders/${id}`);
      const prods = await Promise.all(po.items.map((i) => get<Product>(`/catalog/products/${i.productUnit.product.id}`)));
      setSupplierId(po.supplierId); setStatus(po.status); setExpected(po.expectedDate?.slice(0, 10) ?? ''); setNote(po.note ?? '');
      setLines(po.items.map((i, k) => ({ product: prods[k], productUnitId: i.productUnitId, qty: String(i.qty), unitCost: String(i.unitCost), lineDiscount: '0', lotNo: '', mfgDate: '', expDate: '' })));
      setLoaded(true);
      return po;
    },
  });
  const editable = status === 'DRAFT' && can('purchasing.manage');
  const total = lines.reduce((a, l) => a + Number(l.qty || 0) * Number(l.unitCost || 0), 0);
  const save = async () => {
    const body = { supplierId, expectedDate: expectedDate || null, note: note || null, items: lines.map((l) => ({ productUnitId: l.productUnitId, qty: l.qty, unitCost: l.unitCost || '0' })) };
    const r = poId ? await put<{ id: string }>(`/purchasing/orders/${poId}`, body) : await post<{ id: string }>('/purchasing/orders', body);
    setPoId(r.id);
    toast.success('บันทึกใบสั่งซื้อแล้ว');
    return r.id;
  };
  const setSt = async (s: string) => {
    const pid = poId ?? (await save());
    await post(`/purchasing/orders/${pid}/status`, { status: s });
    toast.success('อัปเดตสถานะแล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} size="xl" title={id ? 'ใบสั่งซื้อ' : 'สร้างใบสั่งซื้อ'} footer={<>
      <button className="btn-secondary" onClick={onClose}>ปิด</button>
      {editable && <AsyncButton className="btn-secondary" onClick={save} disabled={!supplierId || !lines.length}>บันทึกร่าง</AsyncButton>}
      {editable && <AsyncButton onClick={() => setSt('ORDERED')} disabled={!supplierId || !lines.length}>ยืนยันสั่งซื้อ</AsyncButton>}
      {can('purchasing.manage') && ['DRAFT', 'ORDERED'].includes(status) && poId && <AsyncButton className="btn-danger" onClick={() => setSt('CANCELLED')}>ยกเลิกใบสั่งซื้อ</AsyncButton>}
      {can('purchasing.manage') && ['ORDERED', 'PARTIAL'].includes(status) && <AsyncButton className="btn-secondary" onClick={() => setSt('CLOSED')}>ปิดใบสั่งซื้อ (ไม่รับเพิ่ม)</AsyncButton>}
    </>}>
      {!loaded ? <p>กำลังโหลด...</p> : (
        <fieldset disabled={!editable} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="ผู้จำหน่าย *"><select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}><option value="">เลือก</option>{suppliers.data?.filter((s) => s.isActive).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="วันที่คาดว่าจะได้รับ"><input type="date" className="input" value={expectedDate} onChange={(e) => setExpected(e.target.value)} /></Field>
            <Field label="หมายเหตุ"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
          {editable && <ProductPicker onPick={(p) => setLines([...lines, { product: p, productUnitId: defaultUnit(p), qty: '1', unitCost: '', lineDiscount: '0', lotNo: '', mfgDate: '', expDate: '' }])} />}
          <LinesTable lines={lines} setLines={setLines} mode="po" />
          <p className="text-right font-semibold">รวม {baht(total.toFixed(2))}</p>
        </fieldset>
      )}
    </Modal>
  );
}

function LinesTable({ lines, setLines, mode }: { lines: LineForm[]; setLines: (l: LineForm[]) => void; mode: 'po' | 'gr' }) {
  const upd = (i: number, patch: Partial<LineForm>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  if (!lines.length) return <p className="py-6 text-center text-slate-400">ยังไม่มีรายการ</p>;
  return (
    <div className="overflow-x-auto">
      <table className="table-base">
        <thead><tr><th>สินค้า</th><th>หน่วย</th><th>จำนวน</th><th>ราคา/หน่วย</th>{mode === 'gr' && <><th>ส่วนลด</th><th>ล็อต</th><th>วันผลิต</th><th>วันหมดอายุ</th></>}<th className="num">รวม</th><th /></tr></thead>
        <tbody className="divide-y">
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="min-w-[10rem]">{l.product.name}</td>
              <td><select className="input w-28" value={l.productUnitId} onChange={(e) => upd(i, { productUnitId: e.target.value })}>{l.product.units.map((u) => <option key={u.id} value={u.id}>{u.unit.name}{Number(u.factor) !== 1 ? ` (${formatQty(u.factor)})` : ''}</option>)}</select></td>
              <td><input className="input w-20" inputMode="decimal" value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></td>
              <td><input className="input w-24" inputMode="decimal" value={l.unitCost} onChange={(e) => upd(i, { unitCost: e.target.value })} /></td>
              {mode === 'gr' && <>
                <td><input className="input w-20" inputMode="decimal" value={l.lineDiscount} onChange={(e) => upd(i, { lineDiscount: e.target.value })} /></td>
                <td><input className="input w-24" value={l.lotNo} onChange={(e) => upd(i, { lotNo: e.target.value })} /></td>
                <td><input type="date" className="input w-36" value={l.mfgDate} onChange={(e) => upd(i, { mfgDate: e.target.value })} /></td>
                <td><input type="date" className={`input w-36 ${l.product.trackExpiry && !l.expDate ? 'border-red-400' : ''}`} value={l.expDate} onChange={(e) => upd(i, { expDate: e.target.value })} /></td>
              </>}
              <td className="num">{baht((Number(l.qty || 0) * Number(l.unitCost || 0) - Number(l.lineDiscount || 0)).toFixed(2))}</td>
              <td className="whitespace-nowrap">
                {mode === 'gr' && <button className="btn-ghost btn-sm" title="แยกล็อต" onClick={() => setLines([...lines.slice(0, i + 1), { ...l, qty: '', lotNo: '', expDate: '', mfgDate: '' }, ...lines.slice(i + 1)])}>+ล็อต</button>}
                <button className="btn-ghost btn-sm text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Receipts() {
  const { can } = useApp();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const list = useQuery({ queryKey: ['gr-list'], queryFn: () => get<{ items: { id: string; grNo: string; status: string; receivedDate: string; totalAmount: string; invoiceNo: string | null; supplier: { name: string }; purchaseOrder: { poNo: string } | null }[] }>('/purchasing/receipts?pageSize=200') });
  return (
    <>
      {can('purchasing.receive') && <button className="btn-primary mb-3" onClick={() => setOpen('new')}><Plus size={16} /> รับสินค้าเข้า</button>}
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.items.length}>{(d) => (
        <table className="table-base"><thead><tr><th>เลขที่</th><th>วันที่</th><th>ผู้จำหน่าย</th><th>อ้างอิง PO</th><th>เลขใบกำกับ</th><th className="num">ยอดรวม</th><th>สถานะ</th><th /></tr></thead>
          <tbody className="divide-y">{d.items.map((g) => (
            <tr key={g.id}><td className="font-mono">{g.grNo}</td><td>{fmtDateTime(g.receivedDate)}</td><td>{g.supplier.name}</td><td>{g.purchaseOrder?.poNo ?? '-'}</td><td>{g.invoiceNo ?? '-'}</td><td className="num">{baht(g.totalAmount)}</td>
              <td>{g.status === 'POSTED' ? <Badge color="green">รับเข้าแล้ว</Badge> : g.status === 'DRAFT' ? <Badge color="amber">ร่าง</Badge> : <Badge>ยกเลิก</Badge>}</td>
              <td><button className="btn-secondary btn-sm" onClick={() => setOpen(g.id)}>เปิด</button></td></tr>
          ))}</tbody></table>
      )}</QueryView></div>
      {open && <ReceiptForm id={open === 'new' ? null : open} fromPo={null} onClose={() => { setOpen(null); list.refetch(); }} />}
    </>
  );
}

function ReceiptForm({ id, fromPo, onClose }: { id: string | null; fromPo: string | null; onClose: () => void }) {
  const { can } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const suppliers = useSuppliers();
  const [grId, setGrId] = useState(id);
  const [status, setStatus] = useState('DRAFT');
  const [head, setHead] = useState({ supplierId: '', purchaseOrderId: fromPo as string | null, invoiceNo: '', dueDate: '', discountAmount: '0', freightAmount: '0', otherCostAmount: '0', vatAmount: '0', note: '' });
  const [lines, setLines] = useState<LineForm[]>([]);
  const [landed, setLanded] = useState<{ name: string; landedUnitCost: string; baseQty: string }[]>([]);
  const [loaded, setLoaded] = useState(!id && !fromPo);
  useQuery({
    queryKey: ['gr-load', id, fromPo], enabled: !loaded,
    queryFn: async () => {
      if (id) {
        const g = await get<{ status: string; supplierId: string; purchaseOrderId: string | null; invoiceNo: string | null; dueDate: string | null; discountAmount: string; freightAmount: string; otherCostAmount: string; vatAmount: string; note: string | null; items: { purchaseOrderItemId: string | null; productUnitId: string; qty: string; unitCost: string; lineDiscount: string; lotNo: string | null; mfgDate: string | null; expDate: string | null; baseQty: string; landedUnitCost: string; productUnit: { product: { id: string; name: string } } }[] }>(`/purchasing/receipts/${id}`);
        const prods = await Promise.all(g.items.map((i) => get<Product>(`/catalog/products/${i.productUnit.product.id}`)));
        setStatus(g.status);
        setHead({ supplierId: g.supplierId, purchaseOrderId: g.purchaseOrderId, invoiceNo: g.invoiceNo ?? '', dueDate: g.dueDate?.slice(0, 10) ?? '', discountAmount: String(g.discountAmount), freightAmount: String(g.freightAmount), otherCostAmount: String(g.otherCostAmount), vatAmount: String(g.vatAmount), note: g.note ?? '' });
        setLines(g.items.map((i, k) => ({ purchaseOrderItemId: i.purchaseOrderItemId, product: prods[k], productUnitId: i.productUnitId, qty: String(i.qty), unitCost: String(i.unitCost), lineDiscount: String(i.lineDiscount), lotNo: i.lotNo ?? '', mfgDate: i.mfgDate?.slice(0, 10) ?? '', expDate: i.expDate?.slice(0, 10) ?? '' })));
        setLanded(g.items.map((i, k) => ({ name: prods[k].name, landedUnitCost: String(i.landedUnitCost), baseQty: String(i.baseQty) })));
      } else if (fromPo) {
        const po = await get<{ supplierId: string; items: { id: string; productUnitId: string; qty: string; receivedQty: string; unitCost: string; productUnit: { product: { id: string } } }[] }>(`/purchasing/orders/${fromPo}`);
        const prods = await Promise.all(po.items.map((i) => get<Product>(`/catalog/products/${i.productUnit.product.id}`)));
        setHead((h) => ({ ...h, supplierId: po.supplierId }));
        setLines(po.items.map((i, k) => ({ purchaseOrderItemId: i.id, product: prods[k], productUnitId: i.productUnitId, qty: String(Number(i.qty) - Number(i.receivedQty)), unitCost: String(i.unitCost), lineDiscount: '0', lotNo: '', mfgDate: '', expDate: '' })).filter((l) => Number(l.qty) > 0));
      }
      setLoaded(true);
      return true;
    },
  });
  const editable = status === 'DRAFT' && can('purchasing.receive');
  const subtotal = lines.reduce((a, l) => a + Number(l.qty || 0) * Number(l.unitCost || 0) - Number(l.lineDiscount || 0), 0);
  const total = subtotal - Number(head.discountAmount || 0) + Number(head.freightAmount || 0) + Number(head.otherCostAmount || 0) + Number(head.vatAmount || 0);
  const save = async () => {
    const body = { ...head, dueDate: head.dueDate || null, invoiceNo: head.invoiceNo || null, note: head.note || null, items: lines.filter((l) => Number(l.qty) > 0).map((l) => ({ purchaseOrderItemId: l.purchaseOrderItemId ?? null, productUnitId: l.productUnitId, qty: l.qty, unitCost: l.unitCost || '0', lineDiscount: l.lineDiscount || '0', lotNo: l.lotNo || null, mfgDate: l.mfgDate || null, expDate: l.expDate || null })) };
    const r = grId ? await put<{ id: string }>(`/purchasing/receipts/${grId}`, body) : await post<{ id: string }>('/purchasing/receipts', body);
    setGrId(r.id);
    toast.success('บันทึกร่างแล้ว');
    return r.id;
  };
  const postGr = async () => {
    const c = await confirm({ title: 'ยืนยันรับสินค้าเข้าสต็อก', message: 'ระบบจะเพิ่มสต็อก สร้างล็อต คำนวณต้นทุนถัวเฉลี่ยใหม่ และตั้งยอดค้างจ่ายผู้จำหน่าย หลังยืนยันจะแก้ไขไม่ได้', confirmText: 'ยืนยันรับเข้า' });
    if (!c.ok) return;
    const gid = await save();
    await post(`/purchasing/receipts/${gid}/post`);
    toast.success('รับสินค้าเข้าสต็อกแล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} size="xl" title={id ? 'ใบรับสินค้า' : 'รับสินค้าเข้า'} footer={<>
      <button className="btn-secondary" onClick={onClose}>ปิด</button>
      {editable && grId && <AsyncButton className="btn-danger" onClick={async () => { await post(`/purchasing/receipts/${grId}/cancel`); onClose(); }}>ยกเลิกร่าง</AsyncButton>}
      {editable && <AsyncButton className="btn-secondary" onClick={save} disabled={!head.supplierId || !lines.length}>บันทึกร่าง</AsyncButton>}
      {editable && <AsyncButton onClick={postGr} disabled={!head.supplierId || !lines.length}>ยืนยันรับเข้าสต็อก</AsyncButton>}
    </>}>
      {!loaded ? <p>กำลังโหลด...</p> : (
        <fieldset disabled={!editable} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="ผู้จำหน่าย *"><select className="input" value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })} disabled={!!head.purchaseOrderId}><option value="">เลือก</option>{suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="เลขที่ใบกำกับ/บิลผู้ขาย"><input className="input" value={head.invoiceNo} onChange={(e) => setHead({ ...head, invoiceNo: e.target.value })} /></Field>
            <Field label="ครบกำหนดชำระ"><input type="date" className="input" value={head.dueDate} onChange={(e) => setHead({ ...head, dueDate: e.target.value })} /></Field>
            <Field label="หมายเหตุ"><input className="input" value={head.note} onChange={(e) => setHead({ ...head, note: e.target.value })} /></Field>
          </div>
          {editable && <ProductPicker onPick={(p) => setLines([...lines, { product: p, productUnitId: defaultUnit(p), qty: '1', unitCost: '', lineDiscount: '0', lotNo: '', mfgDate: '', expDate: '' }])} />}
          <LinesTable lines={lines} setLines={setLines} mode="gr" />
          <div className="ml-auto grid max-w-md grid-cols-2 gap-2 text-sm">
            <span>มูลค่าสินค้า</span><span className="text-right">{baht(subtotal.toFixed(2))}</span>
            <label>ส่วนลดท้ายบิล</label><input className="input py-1 text-right" value={head.discountAmount} onChange={(e) => setHead({ ...head, discountAmount: e.target.value })} />
            <label>ค่าขนส่ง</label><input className="input py-1 text-right" value={head.freightAmount} onChange={(e) => setHead({ ...head, freightAmount: e.target.value })} />
            <label>ค่าใช้จ่ายจัดซื้ออื่น</label><input className="input py-1 text-right" value={head.otherCostAmount} onChange={(e) => setHead({ ...head, otherCostAmount: e.target.value })} />
            <label>ภาษีซื้อ (VAT)</label><input className="input py-1 text-right" value={head.vatAmount} onChange={(e) => setHead({ ...head, vatAmount: e.target.value })} />
            <span className="font-bold">ยอดที่ต้องจ่าย</span><span className="text-right font-bold">{baht(total.toFixed(2))}</span>
          </div>
          <p className="text-xs text-slate-500">ต้นทุนสินค้า = ราคาซื้อ − ส่วนลด + ส่วนแบ่ง (ค่าขนส่ง + ค่าใช้จ่ายอื่น − ส่วนลดท้ายบิล) ตามสัดส่วนมูลค่า · VAT รวมเป็นต้นทุนเฉพาะร้านที่ไม่ได้จด VAT (ตั้งค่าในหน้าตั้งค่า)</p>
          {status === 'POSTED' && landed.length > 0 && can('products.view_cost') && (
            <div className="rounded-lg bg-slate-50 p-3 text-sm"><b>ต้นทุนรับเข้าต่อหน่วยฐาน:</b> {landed.map((l, i) => <span key={i} className="mr-3">{l.name} {baht(l.landedUnitCost)} × {formatQty(l.baseQty)}</span>)}</div>
          )}
        </fieldset>
      )}
    </Modal>
  );
}

function Payables() {
  const { can } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState('OPEN');
  const [pay, setPay] = useState<{ id: string; balance: number; supplier: string } | null>(null);
  const [f, setF] = useState({ amount: '', method: 'TRANSFER', fromCashDrawer: false, reference: '' });
  const q = useQuery({ queryKey: ['invoices', status], queryFn: () => get<{ id: string; invoiceNo: string | null; invoiceDate: string; dueDate: string | null; totalAmount: string; paidAmount: string; status: string; supplier: { name: string }; goodsReceipt: { grNo: string } | null }[]>(`/purchasing/invoices${qs({ status })}`) });
  const submit = async () => {
    await post('/purchasing/payments', { supplierInvoiceId: pay!.id, amount: f.amount, method: f.method, fromCashDrawer: f.fromCashDrawer, reference: f.reference || null });
    toast.success('บันทึกการจ่ายเงินแล้ว');
    setPay(null);
    q.refetch();
  };
  return (
    <>
      <select className="input mb-3 w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="OPEN">ค้างจ่าย</option><option value="PAID">จ่ายครบ</option><option value="ALL">ทั้งหมด</option></select>
      <div className="card overflow-x-auto"><QueryView q={q} empty={(d) => !d.length}>{(d) => (
        <table className="table-base"><thead><tr><th>ผู้จำหน่าย</th><th>ใบรับ</th><th>เลขใบกำกับ</th><th>ครบกำหนด</th><th className="num">ยอดรวม</th><th className="num">จ่ายแล้ว</th><th className="num">คงค้าง</th><th /></tr></thead>
          <tbody className="divide-y">{d.map((i) => {
            const bal = Number(i.totalAmount) - Number(i.paidAmount);
            return <tr key={i.id}><td>{i.supplier.name}</td><td>{i.goodsReceipt?.grNo}</td><td>{i.invoiceNo ?? '-'}</td><td>{fmtDate(i.dueDate)}</td><td className="num">{baht(i.totalAmount)}</td><td className="num">{baht(i.paidAmount)}</td><td className="num font-semibold">{baht(bal.toFixed(2))}</td>
              <td>{can('suppliers.pay') && bal > 0 && <button className="btn-primary btn-sm" onClick={() => { setPay({ id: i.id, balance: bal, supplier: i.supplier.name }); setF({ amount: bal.toFixed(2), method: 'TRANSFER', fromCashDrawer: false, reference: '' }); }}>จ่ายเงิน</button>}</td></tr>;
          })}</tbody></table>
      )}</QueryView></div>
      {pay && (
        <Modal open onClose={() => setPay(null)} title={`จ่ายเงิน ${pay.supplier}`} footer={<><button className="btn-secondary" onClick={() => setPay(null)}>ยกเลิก</button><AsyncButton onClick={submit}>บันทึก</AsyncButton></>}>
          <div className="space-y-3">
            <p className="text-sm">ยอดคงค้าง {baht(pay.balance.toFixed(2))} (จ่ายบางส่วนได้)</p>
            <Field label="จำนวนเงิน"><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
            <Field label="วิธีจ่าย"><select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="TRANSFER">โอน</option><option value="CASH">เงินสด</option></select></Field>
            {f.method === 'CASH' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.fromCashDrawer} onChange={(e) => setF({ ...f, fromCashDrawer: e.target.checked })} /> จ่ายจากลิ้นชักเงินสดของกะปัจจุบัน</label>}
            <Field label="อ้างอิง"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
