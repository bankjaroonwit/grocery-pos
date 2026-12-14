import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CASH_MOVEMENT_LABELS } from '@grocery-pos/shared';
import { get, post } from '../lib/api';
import { useApp } from '../lib/context';
import { baht, fmtDateTime } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, Field, Modal, PageHeader, QueryView, StatCard, useConfirm, useToast } from '../components/ui';

interface Summary { byType: Record<string, string>; expectedCash: string; transferReceived: string; salesTotal: string; creditSales: string; saleCount: number }
interface Session { id: string; sessionNo: string; status: string; openedAt: string; closedAt: string | null; openingFloat: string; expectedCash: string | null; countedCash: string | null; difference: string | null; openedByName?: string; closedByName?: string; summary?: Summary; note: string | null }

export function CashPage() {
  const { can } = useApp();
  const toast = useToast();
  const confirm = useConfirm();
  const cur = useQuery({ queryKey: ['cash-current'], queryFn: () => get<Session | null>('/cash/current') });
  const hist = useQuery({ queryKey: ['cash-sessions'], queryFn: () => get<{ items: Session[] }>('/cash/sessions?pageSize=50'), enabled: can('cash.view_all', 'reports.finance') });
  const [float, setFloat] = useState('');
  const [mv, setMv] = useState<null | 'PAY_IN' | 'PAY_OUT'>(null);
  const [mvAmt, setMvAmt] = useState('');
  const [mvNote, setMvNote] = useState('');
  const [counted, setCounted] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const refresh = () => { cur.refetch(); hist.refetch(); };

  const open = async () => { await post('/cash/open', { openingFloat: float || '0' }); toast.success('เปิดกะแล้ว'); setFloat(''); refresh(); };
  const move = async () => { await post('/cash/movement', { type: mv, amount: mvAmt, note: mvNote }); toast.success('บันทึกแล้ว'); setMv(null); setMvAmt(''); setMvNote(''); refresh(); };
  const close = async () => {
    const s = cur.data!;
    const diff = Number(counted) - Number(s.summary!.expectedCash);
    const c = await confirm({ title: 'ปิดกะเงินสด', message: <>เงินที่ควรมี {baht(s.summary!.expectedCash)} · นับได้ {baht(counted)} · ส่วนต่าง <b className={diff < 0 ? 'text-red-600' : ''}>{baht(diff.toFixed(2))}</b></>, confirmText: 'ปิดกะ' });
    if (!c.ok) return;
    await post('/cash/close', { countedCash: counted });
    toast.success('ปิดกะแล้ว');
    setCounted('');
    refresh();
  };

  return (
    <Page>
      <PageHeader title="กะเงินสด / ลิ้นชัก" />
      <QueryView q={cur}>{(s) => s ? (
        <div className="space-y-4">
          <div className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><div className="text-lg font-semibold">กะ {s.sessionNo} <Badge color="green">เปิดอยู่</Badge></div><div className="text-sm text-slate-500">เปิดเมื่อ {fmtDateTime(s.openedAt)} โดย {s.openedByName}</div></div>
              {can('cash.operate') && <div className="flex gap-2"><button className="btn-secondary" onClick={() => setMv('PAY_IN')}>นำเงินเข้า</button><button className="btn-secondary" onClick={() => setMv('PAY_OUT')}>นำเงินออก</button></div>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard label="เงินสดที่ควรมีในลิ้นชัก" value={baht(s.summary!.expectedCash)} tone="good" />
            <StatCard label="ยอดขายในกะ" value={baht(s.summary!.salesTotal)} hint={`${s.summary!.saleCount} บิล`} />
            <StatCard label="เงินโอนรับในกะ" value={baht(s.summary!.transferReceived)} />
            <StatCard label="ขายเชื่อในกะ" value={baht(s.summary!.creditSales)} />
          </div>
          <div className="card p-4">
            <h3 className="mb-2 font-semibold">แยกตามประเภทเงินสด</h3>
            <table className="table-base"><tbody className="divide-y">
              {Object.entries(s.summary!.byType).map(([k, v]) => <tr key={k}><td>{CASH_MOVEMENT_LABELS[k] ?? k}</td><td className={`num ${Number(v) < 0 ? 'text-red-600' : ''}`}>{baht(v)}</td></tr>)}
              <tr className="font-bold"><td>รวมเงินสดที่ควรมี</td><td className="num">{baht(s.summary!.expectedCash)}</td></tr>
            </tbody></table>
          </div>
          {can('cash.operate') && (
            <div className="card flex flex-wrap items-end gap-3 p-4">
              <Field label="เงินสดที่นับได้จริง"><input className="input text-xl" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
              {counted && <div className="pb-2 text-sm">ส่วนต่าง <b className={Number(counted) - Number(s.summary!.expectedCash) < 0 ? 'text-red-600' : 'text-emerald-700'}>{baht((Number(counted) - Number(s.summary!.expectedCash)).toFixed(2))}</b></div>}
              <AsyncButton className="btn-danger" onClick={close} disabled={counted === ''}>ปิดกะ</AsyncButton>
            </div>
          )}
        </div>
      ) : (
        <div className="card max-w-md space-y-3 p-6">
          <h3 className="text-lg font-semibold">ยังไม่ได้เปิดกะ</h3>
          {can('cash.operate') ? <>
            <Field label="เงินทอนตั้งต้นในลิ้นชัก"><input className="input text-xl" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} placeholder="0.00" autoFocus /></Field>
            <AsyncButton onClick={open}>เปิดกะ</AsyncButton>
          </> : <p className="text-slate-500">ไม่มีสิทธิ์เปิดกะ</p>}
        </div>
      )}</QueryView>

      {can('cash.view_all', 'reports.finance') && (
        <div className="card mt-6 overflow-x-auto">
          <h3 className="p-4 pb-0 font-semibold">ประวัติการเปิด-ปิดกะ</h3>
          <QueryView q={hist} empty={(d) => !d.items.length}>{(d) => (
            <table className="table-base"><thead><tr><th>กะ</th><th>เปิด</th><th>ปิด</th><th className="num">ตั้งต้น</th><th className="num">ควรมี</th><th className="num">นับได้</th><th className="num">ส่วนต่าง</th><th /></tr></thead>
              <tbody className="divide-y">{d.items.map((s) => <tr key={s.id}><td className="font-mono">{s.sessionNo}</td><td>{fmtDateTime(s.openedAt)}<div className="text-xs text-slate-500">{s.openedByName}</div></td><td>{s.closedAt ? fmtDateTime(s.closedAt) : <Badge color="green">เปิดอยู่</Badge>}<div className="text-xs text-slate-500">{s.closedByName}</div></td>
                <td className="num">{baht(s.openingFloat)}</td><td className="num">{s.expectedCash ? baht(s.expectedCash) : '-'}</td><td className="num">{s.countedCash ? baht(s.countedCash) : '-'}</td><td className={`num ${Number(s.difference) < 0 ? 'text-red-600' : ''}`}>{s.difference ? baht(s.difference) : '-'}</td>
                <td><button className="btn-ghost btn-sm" onClick={() => setDetail(s.id)}>รายละเอียด</button></td></tr>)}</tbody></table>
          )}</QueryView>
        </div>
      )}
      {mv && (
        <Modal open onClose={() => setMv(null)} title={mv === 'PAY_IN' ? 'นำเงินเข้าลิ้นชัก' : 'นำเงินออกจากลิ้นชัก'} footer={<><button className="btn-secondary" onClick={() => setMv(null)}>ยกเลิก</button><AsyncButton onClick={move} disabled={!Number(mvAmt) || !mvNote.trim()}>บันทึก</AsyncButton></>}>
          <div className="space-y-3"><Field label="จำนวนเงิน"><input className="input" inputMode="decimal" value={mvAmt} onChange={(e) => setMvAmt(e.target.value)} autoFocus /></Field><Field label="เหตุผล *"><input className="input" value={mvNote} onChange={(e) => setMvNote(e.target.value)} /></Field></div>
        </Modal>
      )}
      {detail && <SessionDetail id={detail} onClose={() => setDetail(null)} />}
    </Page>
  );
}

function SessionDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['cash-session', id], queryFn: () => get<Session & { movements: { id: string; type: string; amount: string; note: string | null; createdAt: string }[] }>(`/cash/sessions/${id}`) });
  return (
    <Modal open onClose={onClose} size="lg" title={`กะ ${q.data?.sessionNo ?? ''}`}>
      <QueryView q={q}>{(s) => (
        <table className="table-base"><tbody className="divide-y">{s.movements.map((m) => <tr key={m.id}><td>{fmtDateTime(m.createdAt)}</td><td>{CASH_MOVEMENT_LABELS[m.type]}</td><td className="text-xs">{m.note}</td><td className={`num ${Number(m.amount) < 0 ? 'text-red-600' : ''}`}>{baht(m.amount)}</td></tr>)}</tbody></table>
      )}</QueryView>
    </Modal>
  );
}
