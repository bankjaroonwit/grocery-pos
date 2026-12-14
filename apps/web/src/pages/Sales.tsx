import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, RotateCcw, Ban } from 'lucide-react';
import { get, post, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, daysAgo, fmtDateTime, formatQty, todayStr } from '../lib/format';
import { printLines, saleReceiptLines, type ReceiptSale } from '../lib/receipt';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, DateRange, Modal, PageHeader, Pagination, QueryView, Tabs, useConfirm, useToast } from '../components/ui';

interface SaleRow { id: string; saleNo: string; status: string; soldAt: string; total: string; paidAmount: string; creditAmount: string; source: string; customer: { name: string } | null; _count: { items: number; returns: number } }
interface SaleItem { id: string; productName: string; unitName: string; qty: string; factor: string; baseQty: string; returnedBaseQty: string; unitPrice: string; lineDiscount: string; lineTotal: string; netAmount: string; promotionName: string | null; unitCostSnapshot?: string }
export interface SaleDetail extends ReceiptSale { id: string; status: string; cashierName: string; items: SaleItem[]; voidReason: string | null; totalCost?: string; returns: { id: string; returnNo: string; amount: string; refundAmount: string; creditApplied: string; reason: string; createdAt: string }[]; payments: { id: string; method: string; amount: string; reference: string | null; voidedAt: string | null; verifiedAt: string | null }[] }

export function SalesPage() {
  const [tab, setTab] = useState<'sales' | 'returns'>('sales');
  return (
    <Page>
      <PageHeader title="ประวัติการขาย" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'sales', label: 'บิลขาย' }, { value: 'returns', label: 'การคืนสินค้า' }]} />
      {tab === 'sales' ? <SalesList /> : <ReturnsList />}
    </Page>
  );
}

function SalesList() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayStr());
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['sales', from, to, q, status, page], queryFn: () => get<{ total: number; items: SaleRow[]; pageSize: number }>(`/sales${qs({ from, to, q, status, page, pageSize: 50 })}`) });
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); setPage(1); }} />
        <input className="input w-56" placeholder="เลขที่บิล / ชื่อลูกค้า" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">ทุกสถานะ</option><option value="COMPLETED">สำเร็จ</option><option value="VOIDED">ยกเลิก</option></select>
      </div>
      <div className="card overflow-x-auto">
        <QueryView q={list} empty={(d) => d.items.length === 0}>
          {(d) => (
            <>
              <table className="table-base">
                <thead><tr><th>เลขที่</th><th>วันเวลา</th><th>ลูกค้า</th><th className="num">รายการ</th><th className="num">ยอดรวม</th><th className="num">ค้างชำระ</th><th>สถานะ</th></tr></thead>
                <tbody className="divide-y">
                  {d.items.map((s) => (
                    <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setOpenId(s.id)}>
                      <td className="font-mono">{s.saleNo}</td><td>{fmtDateTime(s.soldAt)}</td><td>{s.customer?.name ?? '-'}</td>
                      <td className="num">{s._count.items}</td><td className="num">{baht(s.total)}</td>
                      <td className="num">{Number(s.creditAmount) > 0 ? baht(s.creditAmount) : '-'}</td>
                      <td className="space-x-1">{s.status === 'VOIDED' ? <Badge color="red">ยกเลิก</Badge> : <Badge color="green">สำเร็จ</Badge>}{s._count.returns > 0 && <Badge color="amber">มีคืน</Badge>}{s.source === 'OFFLINE_SYNC' && <Badge color="blue">offline</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={page} pageSize={d.pageSize} total={d.total} onChange={setPage} />
            </>
          )}
        </QueryView>
      </div>
      {openId && <SaleDetailModal id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

export function SaleDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { can, settings } = useApp();
  const confirm = useConfirm();
  const toast = useToast();
  const qc = useQueryClient();
  const [returning, setReturning] = useState(false);
  const q = useQuery({ queryKey: ['sale', id], queryFn: () => get<SaleDetail>(`/sales/${id}`) });
  const reprint = async () => {
    const s = await post<SaleDetail>(`/sales/${id}/reprint`);
    await printLines(saleReceiptLines(s, settings!, { copy: true }), settings!);
  };
  const doVoid = async () => {
    const r = await confirm({ title: 'ยกเลิกบิล', message: 'สินค้าจะถูกคืนเข้าสต็อก เงินสดจะถูกหักออกจากกะปัจจุบัน (เงินโอนต้องโอนคืนลูกค้าเอง) การยกเลิกจะถูกบันทึกในประวัติ', danger: true, confirmText: 'ยกเลิกบิล', requireReason: true });
    if (!r.ok) return;
    try {
      await post(`/sales/${id}/void`, { reason: r.reason });
      toast.success('ยกเลิกบิลแล้ว');
      q.refetch();
      qc.invalidateQueries({ queryKey: ['sales'] });
    } catch (e) { toast.error(e); }
  };
  return (
    <Modal open onClose={onClose} size="lg" title={q.data ? `บิล ${q.data.saleNo}` : 'รายละเอียดบิล'}
      footer={q.data && <>
        {can('sales.reprint') && <AsyncButton className="btn-secondary" onClick={reprint}><Printer size={16} /> พิมพ์ซ้ำ</AsyncButton>}
        {can('sales.return') && q.data.status === 'COMPLETED' && <button className="btn-secondary" onClick={() => setReturning(true)}><RotateCcw size={16} /> คืนสินค้า</button>}
        {can('sales.void') && q.data.status === 'COMPLETED' && <button className="btn-danger" onClick={doVoid}><Ban size={16} /> ยกเลิกบิล</button>}
      </>}>
      <QueryView q={q}>
        {(s) => (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div>วันเวลา: {fmtDateTime(s.soldAt)}</div><div>พนักงาน: {s.cashierName}</div>
              <div>ลูกค้า: {s.customer?.name ?? 'ทั่วไป'}</div><div>สถานะ: {s.status === 'VOIDED' ? <Badge color="red">ยกเลิก — {s.voidReason}</Badge> : <Badge color="green">สำเร็จ</Badge>}</div>
            </div>
            <table className="table-base">
              <thead><tr><th>สินค้า</th><th className="num">จำนวน</th><th className="num">ราคา</th><th className="num">ส่วนลด</th><th className="num">สุทธิ</th>{s.items[0]?.unitCostSnapshot !== undefined && <th className="num">ต้นทุน/หน่วยฐาน</th>}</tr></thead>
              <tbody className="divide-y">
                {s.items.map((i) => (
                  <tr key={i.id}>
                    <td>{i.productName}{i.promotionName && <div className="text-xs text-pink-600">{i.promotionName}</div>}{Number(i.returnedBaseQty) > 0 && <div className="text-xs text-amber-700">คืนแล้ว {formatQty(Number(i.returnedBaseQty) / Number(i.factor))} {i.unitName}</div>}</td>
                    <td className="num">{formatQty(i.qty)} {i.unitName}</td><td className="num">{baht(i.unitPrice)}</td><td className="num">{Number(i.lineDiscount) ? baht(i.lineDiscount) : '-'}</td><td className="num">{baht(i.netAmount)}</td>
                    {i.unitCostSnapshot !== undefined && <td className="num">{baht(i.unitCostSnapshot)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="ml-auto max-w-xs space-y-1">
              <div className="flex justify-between"><span>รวม</span><span>{baht(s.subtotal)}</span></div>
              <div className="flex justify-between"><span>ส่วนลด</span><span>-{baht(Number(s.lineDiscountTotal) + Number(s.billDiscount))}</span></div>
              <div className="flex justify-between text-lg font-bold"><span>ยอดสุทธิ</span><span>{baht(s.total)}</span></div>
              {s.payments.map((p) => <div key={p.id} className={`flex justify-between ${p.voidedAt ? 'line-through text-slate-400' : ''}`}><span>{p.method === 'CASH' ? 'เงินสด' : `โอน ${p.reference ?? ''}`}</span><span>{baht(p.amount)}</span></div>)}
              {Number(s.creditAmount) > 0 && <div className="flex justify-between text-amber-700"><span>ขายเชื่อ</span><span>{baht(s.creditAmount)}</span></div>}
              {s.totalCost !== undefined && <div className="flex justify-between text-slate-500"><span>ต้นทุนรวม</span><span>{baht(s.totalCost)}</span></div>}
            </div>
            {s.returns.length > 0 && (
              <div><h4 className="font-semibold">ประวัติการคืน</h4>
                {s.returns.map((r) => <div key={r.id} className="flex justify-between border-b py-1"><span>{r.returnNo} · {fmtDateTime(r.createdAt)} · {r.reason}</span><span>{baht(r.amount)} (คืนเงิน {baht(r.refundAmount)}{Number(r.creditApplied) ? `, ลดหนี้ ${baht(r.creditApplied)}` : ''})</span></div>)}
              </div>
            )}
            {returning && <ReturnForm sale={s} onClose={() => setReturning(false)} onDone={() => { setReturning(false); q.refetch(); }} />}
          </div>
        )}
      </QueryView>
    </Modal>
  );
}

function ReturnForm({ sale, onClose, onDone }: { sale: SaleDetail; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [key] = useState(() => `ret-${crypto.randomUUID()}`);
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [ref, setRef] = useState('');
  const [rows, setRows] = useState<Record<string, { qty: string; disposition: 'RESTOCK' | 'DAMAGED' }>>({});
  const items = sale.items.map((i) => ({ ...i, remaining: (Number(i.baseQty) - Number(i.returnedBaseQty)) / Number(i.factor) })).filter((i) => i.remaining > 0);
  const selected = Object.entries(rows).filter(([, v]) => Number(v.qty) > 0);
  const estimate = selected.reduce((a, [id, v]) => { const it = sale.items.find((x) => x.id === id)!; return a + (Number(it.netAmount) * Number(v.qty)) / Number(it.qty); }, 0);
  const submit = async () => {
    await post('/returns', { idempotencyKey: key, saleId: sale.id, reason, refundMethod: method, refundReference: ref || null, items: selected.map(([saleItemId, v]) => ({ saleItemId, qty: v.qty, disposition: v.disposition })) });
    toast.success('บันทึกการคืนสินค้าแล้ว');
    onDone();
  };
  return (
    <Modal open onClose={onClose} title={`คืนสินค้า — บิล ${sale.saleNo}`} size="lg" footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={submit} disabled={!selected.length || !reason.trim()}>ยืนยันการคืน</AsyncButton></>}>
      <table className="table-base">
        <thead><tr><th>สินค้า</th><th className="num">คืนได้</th><th>จำนวนคืน</th><th>สภาพสินค้า</th></tr></thead>
        <tbody className="divide-y">
          {items.map((i) => (
            <tr key={i.id}>
              <td>{i.productName}</td><td className="num">{formatQty(i.remaining)} {i.unitName}</td>
              <td><input className="input w-24" type="number" min={0} max={i.remaining} step="any" value={rows[i.id]?.qty ?? ''} onChange={(e) => setRows({ ...rows, [i.id]: { disposition: rows[i.id]?.disposition ?? 'RESTOCK', qty: e.target.value } })} /></td>
              <td><select className="input" value={rows[i.id]?.disposition ?? 'RESTOCK'} onChange={(e) => setRows({ ...rows, [i.id]: { qty: rows[i.id]?.qty ?? '', disposition: e.target.value as 'RESTOCK' } })}><option value="RESTOCK">ดี — คืนเข้าสต็อก</option><option value="DAMAGED">เสียหาย — ตัดทิ้ง</option></select></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div><label className="label">เหตุผล *</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div><label className="label">คืนเงินด้วย</label><select className="input" value={method} onChange={(e) => setMethod(e.target.value as 'CASH')}><option value="CASH">เงินสด (จากลิ้นชัก)</option><option value="TRANSFER">โอนคืน</option></select></div>
        {method === 'TRANSFER' && <div><label className="label">อ้างอิงการโอนคืน</label><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></div>}
      </div>
      <p className="mt-3 text-sm">มูลค่าคืนโดยประมาณ <b>{baht(estimate.toFixed(2))}</b> {Number(sale.creditAmount) > 0 && '(บิลขายเชื่อ: จะหักหนี้ค้างก่อน ส่วนเกินจึงคืนเป็นเงิน)'}</p>
    </Modal>
  );
}

function ReturnsList() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(todayStr());
  const q = useQuery({ queryKey: ['returns', from, to], queryFn: () => get<{ items: { id: string; returnNo: string; createdAt: string; reason: string; amount: string; refundAmount: string; creditApplied: string; sale: { saleNo: string }; items: { id: string; qty: string; disposition: string; saleItem: { productName: string; unitName: string } }[] }[] }>(`/returns${qs({ from, to, pageSize: 200 })}`) });
  return (
    <>
      <div className="mb-3"><DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} /></div>
      <div className="card overflow-x-auto">
        <QueryView q={q} empty={(d) => !d.items.length}>
          {(d) => (
            <table className="table-base">
              <thead><tr><th>เลขที่</th><th>วันเวลา</th><th>บิลเดิม</th><th>สินค้า</th><th>เหตุผล</th><th className="num">มูลค่า</th><th className="num">คืนเงิน</th></tr></thead>
              <tbody className="divide-y">
                {d.items.map((r) => (
                  <tr key={r.id}><td className="font-mono">{r.returnNo}</td><td>{fmtDateTime(r.createdAt)}</td><td className="font-mono">{r.sale.saleNo}</td>
                    <td>{r.items.map((i) => <div key={i.id}>{i.saleItem.productName} x{formatQty(i.qty)} {i.saleItem.unitName} {i.disposition === 'DAMAGED' && <Badge color="red">เสียหาย</Badge>}</div>)}</td>
                    <td>{r.reason}</td><td className="num">{baht(r.amount)}</td><td className="num">{baht(r.refundAmount)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryView>
      </div>
    </>
  );
}
