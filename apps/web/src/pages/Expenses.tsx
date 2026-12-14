import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Paperclip, Plus } from 'lucide-react';
import { get, post, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDate, monthStartStr, todayStr } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, DateRange, Field, Modal, PageHeader, QueryView, useConfirm, useToast } from '../components/ui';
import { uploadUrl } from '../lib/demo';

interface Expense { id: string; expenseNo: string; description: string; amount: string; paidDate: string; method: string; fromCashDrawer: boolean; attachmentPath: string | null; voidedAt: string | null; voidReason: string | null; category: { name: string } }

export function ExpensesPage() {
  const { can } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const [from, setFrom] = useState(monthStartStr());
  const [to, setTo] = useState(todayStr());
  const [categoryId, setCat] = useState('');
  const [showVoided, setShowVoided] = useState(false);
  const [open, setOpen] = useState(false);
  const cats = useQuery({ queryKey: ['expense-cats'], queryFn: () => get<{ id: string; name: string; isActive: boolean }[]>('/expenses/categories') });
  const list = useQuery({ queryKey: ['expenses', from, to, categoryId, showVoided], queryFn: () => get<{ items: Expense[]; totalAmount: string }>(`/expenses${qs({ from, to, categoryId, includeVoided: showVoided ? 'true' : 'false', pageSize: 500 })}`) });
  const voidIt = async (e: Expense) => {
    const c = await confirm({ title: `ยกเลิกรายจ่าย ${e.expenseNo}`, message: e.fromCashDrawer ? 'เงินจะถูกบันทึกคืนเข้าลิ้นชักกะปัจจุบัน' : undefined, danger: true, requireReason: true, confirmText: 'ยกเลิกรายการ' });
    if (!c.ok) return;
    try { await post(`/expenses/${e.id}/void`, { reason: c.reason }); toast.success('ยกเลิกแล้ว'); list.refetch(); } catch (er) { toast.error(er); }
  };
  return (
    <Page>
      <PageHeader title="รายจ่ายร้าน" actions={can('expenses.manage') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus size={16} /> บันทึกรายจ่าย</button>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />
        <select className="input w-44" value={categoryId} onChange={(e) => setCat(e.target.value)}><option value="">ทุกหมวด</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> แสดงรายการที่ยกเลิก</label>
      </div>
      <div className="card overflow-x-auto"><QueryView q={list} empty={(d) => !d.items.length}>{(d) => (
        <>
          <table className="table-base"><thead><tr><th>วันที่</th><th>เลขที่</th><th>หมวด</th><th>รายละเอียด</th><th>วิธีจ่าย</th><th className="num">จำนวนเงิน</th><th /></tr></thead>
            <tbody className="divide-y">{d.items.map((e) => (
              <tr key={e.id} className={e.voidedAt ? 'text-slate-400 line-through' : ''}><td>{fmtDate(e.paidDate.slice(0, 10))}</td><td className="font-mono text-xs">{e.expenseNo}</td><td>{e.category.name}</td>
                <td>{e.description}{e.attachmentPath && <a href={uploadUrl(e.attachmentPath)} target="_blank" rel="noreferrer" className="ml-2 inline-flex text-sky-600"><Paperclip size={14} /></a>}{e.voidedAt && <div className="text-xs no-underline">ยกเลิก: {e.voidReason}</div>}</td>
                <td>{e.method === 'CASH' ? 'เงินสด' : e.method === 'TRANSFER' ? 'โอน' : 'อื่น ๆ'}{e.fromCashDrawer && <Badge color="amber">จากลิ้นชัก</Badge>}</td><td className="num">{baht(e.amount)}</td>
                <td>{can('expenses.manage') && !e.voidedAt && <button className="btn-ghost btn-sm text-red-600" onClick={() => voidIt(e)}>ยกเลิก</button>}</td></tr>
            ))}</tbody></table>
          <p className="p-3 text-right font-bold">รวม {baht(d.totalAmount)}</p>
        </>
      )}</QueryView></div>
      {open && <ExpenseForm cats={cats.data ?? []} onClose={() => { setOpen(false); list.refetch(); cats.refetch(); }} />}
    </Page>
  );
}

function ExpenseForm({ cats, onClose }: { cats: { id: string; name: string; isActive: boolean }[]; onClose: () => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ categoryId: '', description: '', amount: '', paidDate: todayStr(), method: 'CASH', fromCashDrawer: false });
  const [newCat, setNewCat] = useState('');
  const save = async () => {
    let categoryId = f.categoryId;
    if (!categoryId && newCat.trim()) categoryId = (await post<{ id: string }>('/expenses/categories', { name: newCat.trim() })).id;
    const fd = new FormData();
    fd.append('data', JSON.stringify({ ...f, categoryId }));
    const att = file.current?.files?.[0];
    if (att) fd.append('attachment', att);
    await post('/expenses', fd);
    toast.success('บันทึกรายจ่ายแล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title="บันทึกรายจ่าย" footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={save} disabled={(!f.categoryId && !newCat.trim()) || !f.description.trim() || !Number(f.amount)}>บันทึก</AsyncButton></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="หมวดค่าใช้จ่าย *"><select className="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">เลือก / เพิ่มใหม่ด้านล่าง</option>{cats.filter((c) => c.isActive).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        {!f.categoryId && <Field label="หรือหมวดใหม่"><input className="input" value={newCat} onChange={(e) => setNewCat(e.target.value)} /></Field>}
        <Field label="รายละเอียด *" className="sm:col-span-2"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="จำนวนเงิน *"><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="วันที่จ่าย"><input type="date" className="input" value={f.paidDate} onChange={(e) => setF({ ...f, paidDate: e.target.value })} /></Field>
        <Field label="วิธีชำระ"><select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}><option value="CASH">เงินสด</option><option value="TRANSFER">โอน</option><option value="OTHER">อื่น ๆ</option></select></Field>
        {f.method === 'CASH' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.fromCashDrawer} onChange={(e) => setF({ ...f, fromCashDrawer: e.target.checked })} /> หยิบเงินจากลิ้นชัก POS</label>}
        <Field label="แนบหลักฐาน (รูป/PDF ไม่เกิน 5MB)" className="sm:col-span-2"><input ref={file} type="file" accept="image/*,application/pdf" className="input" /></Field>
      </div>
    </Modal>
  );
}
