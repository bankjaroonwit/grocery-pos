import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Printer } from 'lucide-react';
import { formatBaht } from '@grocery-pos/shared';
import { downloadUrl, get, post, put, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDate, fmtDateTime } from '../lib/format';
import { debtReceiptLines, printHtml, printLines, type DebtReceipt } from '../lib/receipt';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, Field, Modal, PageHeader, Pagination, QueryView, Tabs, useToast } from '../components/ui';
import { SaleDetailModal } from './Sales';

interface Customer { id: string; code: string | null; name: string; phone: string | null; address: string | null; type: 'RETAIL' | 'WHOLESALE'; creditLimit: string; creditDays: number; note: string | null; isActive: boolean; outstanding?: string }

export function CustomersPage() {
  const { can } = useApp();
  const [tab, setTab] = useState<'customers' | 'receivables'>('customers');
  return (
    <Page>
      <PageHeader title="ลูกค้าและลูกหนี้" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'customers', label: 'ลูกค้า' }, { value: 'receivables', label: 'ลูกหนี้ค้างชำระ', hidden: !can('receivables.view') }]} />
      {tab === 'customers' ? <CustomerList /> : <Receivables />}
    </Page>
  );
}

function CustomerList() {
  const { can } = useApp();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Customer | 'new' | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['customers', q, page], queryFn: () => get<{ total: number; items: Customer[] }>(`/customers${qs({ q, page, pageSize: 50, status: 'all' })}`) });
  return (
    <>
      <div className="mb-3 flex gap-2">
        <input className="input w-64" placeholder="ค้นหาชื่อ / เบอร์โทร / รหัส" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        {can('customers.manage') && <button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} /> เพิ่มลูกค้า</button>}
      </div>
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.items.length}>{(d) => (
        <>
          <table className="table-base"><thead><tr><th>ชื่อ</th><th>โทร</th><th>ประเภท</th><th className="num">วงเงิน</th>{can('receivables.view') && <th className="num">หนี้คงค้าง</th>}<th /></tr></thead>
            <tbody className="divide-y">{d.items.map((c) => (
              <tr key={c.id}><td className="font-medium">{c.name}{!c.isActive && <Badge color="red">ปิด</Badge>}</td><td>{c.phone}</td><td>{c.type === 'WHOLESALE' ? <Badge color="blue">ส่ง</Badge> : 'ปลีก'}</td><td className="num">{baht(c.creditLimit)}</td>
                {can('receivables.view') && <td className={`num ${Number(c.outstanding) > 0 ? 'font-semibold text-amber-700' : ''}`}>{baht(c.outstanding ?? 0)}</td>}
                <td className="whitespace-nowrap"><button className="btn-ghost btn-sm" onClick={() => setDetail(c.id)}>รายละเอียด</button>{can('customers.manage') && <button className="btn-secondary btn-sm" onClick={() => setEdit(c)}>แก้ไข</button>}</td></tr>
            ))}</tbody></table>
          <Pagination page={page} pageSize={50} total={d.total} onChange={setPage} />
        </>
      )}</QueryView></div>
      {edit && <CustomerForm c={edit === 'new' ? null : edit} onClose={() => { setEdit(null); list.refetch(); }} />}
      {detail && <CustomerDetail id={detail} onClose={() => { setDetail(null); list.refetch(); }} />}
    </>
  );
}

function CustomerForm({ c, onClose }: { c: Customer | null; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ code: c?.code ?? '', name: c?.name ?? '', phone: c?.phone ?? '', address: c?.address ?? '', type: c?.type ?? 'RETAIL', creditLimit: String(c?.creditLimit ?? '0'), creditDays: c?.creditDays ?? 30, note: c?.note ?? '', isActive: c?.isActive ?? true });
  const save = async () => {
    const body = { ...f, creditDays: Number(f.creditDays) };
    if (c) await put(`/customers/${c.id}`, body);
    else await post('/customers', body);
    toast.success('บันทึกลูกค้าแล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={c ? 'แก้ไขลูกค้า' : 'เพิ่มลูกค้า'} footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={save} disabled={!f.name.trim()}>บันทึก</AsyncButton></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อลูกค้า *"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="รหัสลูกค้า"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="เบอร์โทร"><input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="ประเภทลูกค้า"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as 'RETAIL' })}><option value="RETAIL">ลูกค้าปลีก</option><option value="WHOLESALE">ลูกค้าส่ง (ใช้ราคาส่ง)</option></select></Field>
        <Field label="วงเงินเครดิต (บาท)" hint="0 = ไม่อนุญาตขายเชื่อ"><input className="input" inputMode="decimal" value={f.creditLimit} onChange={(e) => setF({ ...f, creditLimit: e.target.value })} /></Field>
        <Field label="ระยะเวลาเครดิต (วัน)"><input type="number" className="input" value={f.creditDays} onChange={(e) => setF({ ...f, creditDays: Number(e.target.value) })} /></Field>
        <Field label="ที่อยู่" className="sm:col-span-2"><textarea className="input" rows={2} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="หมายเหตุ"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> ใช้งาน</label>
      </div>
    </Modal>
  );
}

interface CustomerFull extends Customer {
  sales: { id: string; saleNo: string; soldAt: string; total: string; creditAmount: string; status: string }[];
  receivables: { id: string; status: string; originalAmount: string; balance: string; dueDate: string; sale: { saleNo: string; soldAt: string }; transactions: { id: string; type: string; amount: string; balanceAfter: string; createdAt: string; note: string | null }[] }[];
  payments: { id: string; receiptNo: string; createdAt: string; amount: string; method: string; reference: string | null }[];
}

function CustomerDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { can, settings } = useApp();
  const [collect, setCollect] = useState(false);
  const [sale, setSale] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['customer', id], queryFn: () => get<CustomerFull>(`/customers/${id}`) });
  const reprintReceipt = async (paymentId: string) => {
    const r = await get<DebtReceipt>(`/receivables/receipts/${paymentId}`);
    await printLines(debtReceiptLines(r, settings!), settings!);
  };
  const printStatement = (c: CustomerFull) => {
    const open = c.receivables.filter((r) => r.status === 'OPEN');
    const s = settings!.shop;
    const rows = open.map((r) => `<tr><td>${r.sale.saleNo}</td><td>${fmtDate(r.sale.soldAt)}</td><td>${fmtDate(r.dueDate)}</td><td style="text-align:right">${formatBaht(r.originalAmount)}</td><td style="text-align:right">${formatBaht(r.balance)}</td></tr>`).join('');
    const esc = (x: string) => x.replace(/</g, '&lt;');
    printHtml(`<style>@page{size:A4;margin:15mm}td,th{border:1px solid #999;padding:4px 6px}table{border-collapse:collapse;width:100%}</style>
      <div style="font-family:Tahoma,sans-serif;font-size:13px"><h2 style="margin:0">${esc(s.name)}</h2><div>${esc(s.address)} ${esc(s.phone)}</div><h3>ใบแจ้งหนี้ / สรุปยอดค้างชำระ</h3>
      <p>ลูกค้า: <b>${esc(c.name)}</b> ${esc(c.phone ?? '')}<br>${esc(c.address ?? '')}<br>วันที่ออก: ${fmtDate(new Date())}</p>
      <table><thead><tr><th>เลขที่บิล</th><th>วันที่ขาย</th><th>ครบกำหนด</th><th>ยอดเดิม</th><th>คงค้าง</th></tr></thead><tbody>${rows}</tbody></table>
      <p style="text-align:right;font-size:16px"><b>ยอดค้างชำระรวม ${formatBaht(c.outstanding ?? 0)} บาท</b></p>${s.promptPayId ? `<p>ชำระผ่าน PromptPay: ${esc(s.promptPayId)}</p>` : ''}</div>`);
  };
  return (
    <Modal open onClose={onClose} size="xl" title={q.data?.name ?? 'ลูกค้า'} footer={q.data && <>
      {can('receivables.view') && <button className="btn-secondary" onClick={() => printStatement(q.data!)}><Printer size={16} /> พิมพ์ใบแจ้งหนี้</button>}
      {can('receivables.collect') && Number(q.data.outstanding) > 0 && <button className="btn-primary" onClick={() => setCollect(true)}>รับชำระหนี้</button>}
    </>}>
      <QueryView q={q}>{(c) => (
        <div className="space-y-4 text-sm">
          <div className="grid gap-2 sm:grid-cols-3">
            <div>โทร: {c.phone ?? '-'}</div><div>ประเภท: {c.type === 'WHOLESALE' ? 'ลูกค้าส่ง' : 'ลูกค้าปลีก'}</div><div>วงเงิน: {baht(c.creditLimit)} / {c.creditDays} วัน</div>
            {c.outstanding !== undefined && <div className="text-lg font-bold text-amber-700">หนี้คงค้าง {baht(c.outstanding)}</div>}
          </div>
          {c.receivables.length > 0 && (
            <div><h4 className="mb-1 font-semibold">บิลขายเชื่อ</h4>
              <table className="table-base"><thead><tr><th>บิล</th><th>วันที่</th><th>ครบกำหนด</th><th className="num">ยอดเดิม</th><th className="num">คงค้าง</th><th>สถานะ</th></tr></thead>
                <tbody className="divide-y">{c.receivables.map((r) => <tr key={r.id}><td className="font-mono">{r.sale.saleNo}</td><td>{fmtDate(r.sale.soldAt)}</td><td>{fmtDate(r.dueDate)}</td><td className="num">{baht(r.originalAmount)}</td><td className="num">{baht(r.balance)}</td>
                  <td>{r.status === 'PAID' ? <Badge color="green">ชำระครบ</Badge> : r.status === 'CANCELLED' ? <Badge>ยกเลิก</Badge> : new Date(r.dueDate) < new Date() ? <Badge color="red">เกินกำหนด</Badge> : <Badge color="amber">ค้างชำระ</Badge>}</td></tr>)}</tbody></table>
            </div>
          )}
          {c.payments.length > 0 && (
            <div><h4 className="mb-1 font-semibold">ประวัติการรับชำระหนี้</h4>
              <table className="table-base"><tbody className="divide-y">{c.payments.map((p) => <tr key={p.id}><td className="font-mono">{p.receiptNo}</td><td>{fmtDateTime(p.createdAt)}</td><td>{p.method === 'CASH' ? 'เงินสด' : `โอน ${p.reference ?? ''}`}</td><td className="num">{baht(p.amount)}</td><td><AsyncButton className="btn-ghost btn-sm" onClick={() => reprintReceipt(p.id)}><Printer size={14} /></AsyncButton></td></tr>)}</tbody></table>
            </div>
          )}
          <div><h4 className="mb-1 font-semibold">ประวัติการซื้อ (100 บิลล่าสุด)</h4>
            <table className="table-base"><tbody className="divide-y">{c.sales.map((s) => <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSale(s.id)}><td className="font-mono">{s.saleNo}</td><td>{fmtDateTime(s.soldAt)}</td><td className="num">{baht(s.total)}</td><td>{s.status === 'VOIDED' && <Badge color="red">ยกเลิก</Badge>}{Number(s.creditAmount) > 0 && <Badge color="amber">เชื่อ {baht(s.creditAmount)}</Badge>}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}</QueryView>
      {collect && q.data && <CollectModal customer={q.data} onClose={() => { setCollect(false); q.refetch(); }} />}
      {sale && <SaleDetailModal id={sale} onClose={() => setSale(null)} />}
    </Modal>
  );
}

function CollectModal({ customer, onClose }: { customer: CustomerFull; onClose: () => void }) {
  const { settings } = useApp();
  const toast = useToast();
  const [amount, setAmount] = useState(String(customer.outstanding ?? ''));
  const [method, setMethod] = useState<'CASH' | 'TRANSFER'>('CASH');
  const [verified, setVerified] = useState(false);
  const [reference, setRef] = useState('');
  const [note, setNote] = useState('');
  const submit = async () => {
    const r = await post<DebtReceipt>('/receivables/collect', { customerId: customer.id, amount, method, verified, reference: reference || null, note: note || null });
    toast.success(`รับชำระแล้ว เลขที่ ${r.receiptNo}`);
    try { await printLines(debtReceiptLines(r, settings!), settings!); } catch (e) { toast.error(e); }
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={`รับชำระหนี้ — ${customer.name}`} footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={submit} disabled={!Number(amount) || (method === 'TRANSFER' && !verified)}>บันทึกรับชำระ</AsyncButton></>}>
      <div className="space-y-3">
        <p className="text-sm">หนี้คงค้าง {baht(customer.outstanding ?? 0)} — ระบบจะตัดบิลที่ครบกำหนดก่อน (การรับชำระหนี้ไม่ถือเป็นยอดขายใหม่)</p>
        <Field label="จำนวนเงิน"><input className="input text-xl" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="วิธีชำระ"><select className="input" value={method} onChange={(e) => setMethod(e.target.value as 'CASH')}><option value="CASH">เงินสด (เข้าลิ้นชักกะปัจจุบัน)</option><option value="TRANSFER">โอนเงิน</option></select></Field>
        {method === 'TRANSFER' && <>
          <Field label="อ้างอิงสลิป"><input className="input" value={reference} onChange={(e) => setRef(e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} /> ตรวจสอบยอดเงินเข้าบัญชีแล้ว</label>
        </>}
        <Field label="หมายเหตุ"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function Receivables() {
  const [overdue, setOverdue] = useState(false);
  const [q, setQ] = useState('');
  const [cust, setCust] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['receivables', overdue, q], queryFn: () => get<{ items: { id: string; balance: string; originalAmount: string; dueDate: string; customer: { id: string; name: string; phone: string | null }; sale: { saleNo: string; soldAt: string } }[]; totalBalance: string }>(`/receivables${qs({ overdue: overdue ? 'true' : undefined, q, pageSize: 500 })}`) });
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input w-60" placeholder="ชื่อลูกค้า / เลขที่บิล" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> เฉพาะเกินกำหนด</label>
        <button className="btn-secondary btn-sm" onClick={() => downloadUrl(`/reports/receivables${qs({ overdue: overdue ? 'true' : 'false', format: 'xlsx' })}`)}>Export Excel</button>
      </div>
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.items.length}>{(d) => (
        <>
          <table className="table-base"><thead><tr><th>ลูกค้า</th><th>บิล</th><th>วันที่ขาย</th><th>ครบกำหนด</th><th className="num">ยอดเดิม</th><th className="num">คงค้าง</th></tr></thead>
            <tbody className="divide-y">{d.items.map((r) => (
              <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setCust(r.customer.id)}><td>{r.customer.name}<div className="text-xs text-slate-500">{r.customer.phone}</div></td><td className="font-mono">{r.sale.saleNo}</td><td>{fmtDate(r.sale.soldAt)}</td>
                <td className={new Date(r.dueDate) < new Date() ? 'font-semibold text-red-600' : ''}>{fmtDate(r.dueDate)}</td><td className="num">{baht(r.originalAmount)}</td><td className="num font-semibold">{baht(r.balance)}</td></tr>
            ))}</tbody></table>
          <p className="p-3 text-right font-bold">รวมคงค้าง {baht(d.totalBalance)}</p>
        </>
      )}</QueryView></div>
      {cust && <CustomerDetail id={cust} onClose={() => { setCust(null); list.refetch(); }} />}
    </>
  );
}
