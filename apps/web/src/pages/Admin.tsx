import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Plus } from 'lucide-react';
import { downloadUrl, get, post, put, qs } from '../lib/api';
import { useApp } from '../lib/context';
import { daysAgo, fmtDateTime, todayStr } from '../lib/format';
import { Page } from '../components/Layout';
import { AsyncButton, Badge, DateRange, Field, Modal, PageHeader, Pagination, QueryView, Tabs, useToast } from '../components/ui';

interface User { id: string; username: string; fullName: string; isActive: boolean; lastLoginAt: string | null; role: { id: string; code: string; name: string } }
interface RolesResp { roles: { id: string; code: string; name: string; permissions: string[] }[]; allPermissions: { code: string; description: string }[] }

export function UsersPage() {
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  return (
    <Page>
      <PageHeader title="ผู้ใช้และสิทธิ์" />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'users', label: 'ผู้ใช้' }, { value: 'roles', label: 'บทบาทและสิทธิ์' }]} />
      {tab === 'users' ? <Users /> : <Roles />}
    </Page>
  );
}

function Users() {
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<User[]>('/users') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => get<RolesResp>('/users/roles') });
  const [edit, setEdit] = useState<User | 'new' | null>(null);
  return (
    <>
      <button className="btn-primary mb-3" onClick={() => setEdit('new')}><Plus size={16} /> เพิ่มผู้ใช้</button>
      <div className="card overflow-x-auto"><QueryView q={users}>{(d) => (
        <table className="table-base"><thead><tr><th>ชื่อผู้ใช้</th><th>ชื่อ</th><th>บทบาท</th><th>เข้าระบบล่าสุด</th><th>สถานะ</th><th /></tr></thead>
          <tbody className="divide-y">{d.map((u) => <tr key={u.id}><td className="font-mono">{u.username}</td><td>{u.fullName}</td><td>{u.role.name}</td><td>{fmtDateTime(u.lastLoginAt)}</td><td>{u.isActive ? <Badge color="green">ใช้งาน</Badge> : <Badge color="red">ปิด</Badge>}</td><td><button className="btn-secondary btn-sm" onClick={() => setEdit(u)}>แก้ไข</button></td></tr>)}</tbody></table>
      )}</QueryView></div>
      {edit && <UserForm u={edit === 'new' ? null : edit} roles={roles.data?.roles ?? []} onClose={() => { setEdit(null); users.refetch(); }} />}
    </>
  );
}

function UserForm({ u, roles, onClose }: { u: User | null; roles: RolesResp['roles']; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ username: u?.username ?? '', fullName: u?.fullName ?? '', roleId: u?.role.id ?? roles.find((r) => r.code === 'CASHIER')?.id ?? '', password: '', isActive: u?.isActive ?? true });
  const save = async () => {
    if (u) await put(`/users/${u.id}`, { fullName: f.fullName, roleId: f.roleId, isActive: f.isActive, password: f.password || undefined });
    else await post('/users', f);
    toast.success('บันทึกผู้ใช้แล้ว');
    onClose();
  };
  return (
    <Modal open onClose={onClose} title={u ? 'แก้ไขผู้ใช้' : 'เพิ่มผู้ใช้'} footer={<><button className="btn-secondary" onClick={onClose}>ยกเลิก</button><AsyncButton onClick={save}>บันทึก</AsyncButton></>}>
      <div className="space-y-3">
        <Field label="ชื่อผู้ใช้ (a-z 0-9)"><input className="input" value={f.username} disabled={!!u} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
        <Field label="ชื่อ-นามสกุล"><input className="input" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label="บทบาท"><select className="input" value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Field label={u ? 'รหัสผ่านใหม่ (เว้นว่างถ้าไม่เปลี่ยน)' : 'รหัสผ่าน (อย่างน้อย 8 ตัว)'}><input type="password" autoComplete="new-password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> ใช้งาน (ปิด = ออกจากระบบทันที)</label>
      </div>
    </Modal>
  );
}

function Roles() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['roles'], queryFn: () => get<RolesResp>('/users/roles') });
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  return (
    <QueryView q={q}>{(d) => (
      <div className="card overflow-x-auto">
        <table className="table-base">
          <thead><tr><th>สิทธิ์</th>{d.roles.map((r) => <th key={r.id} className="text-center">{r.name}</th>)}</tr></thead>
          <tbody className="divide-y">{d.allPermissions.map((p) => (
            <tr key={p.code}><td>{p.description}<div className="text-xs text-slate-400">{p.code}</div></td>
              {d.roles.map((r) => {
                const cur = draft[r.id] ?? r.permissions;
                return <td key={r.id} className="text-center"><input type="checkbox" aria-label={`${r.name} ${p.description}`} checked={cur.includes(p.code)} onChange={(e) => setDraft({ ...draft, [r.id]: e.target.checked ? [...cur, p.code] : cur.filter((x) => x !== p.code) })} /></td>;
              })}</tr>
          ))}</tbody>
          <tfoot><tr><td /> {d.roles.map((r) => <td key={r.id} className="text-center">{draft[r.id] && <AsyncButton className="btn-primary btn-sm" onClick={async () => { await put(`/users/roles/${r.id}`, { permissions: draft[r.id] }); toast.success(`บันทึกสิทธิ์ ${r.name} แล้ว`); const n = { ...draft }; delete n[r.id]; setDraft(n); q.refetch(); }}>บันทึก</AsyncButton>}</td>)}</tr></tfoot>
        </table>
      </div>
    )}</QueryView>
  );
}

interface BackupLog { id: string; kind: string; status: string; filePath: string | null; sizeBytes: string | null; checksum: string | null; message: string | null; startedAt: string; finishedAt: string | null }

export function BackupsPage() {
  const toast = useToast();
  const q = useQuery({ queryKey: ['backups'], queryFn: () => get<{ logs: BackupLog[]; health: { warning: string | null }; backupDir: string; restoreTestConfigured: boolean }>('/backups') });
  const kind: Record<string, string> = { AUTO: 'อัตโนมัติ', MANUAL: 'สั่งเอง', RESTORE_TEST: 'ทดสอบกู้คืน' };
  return (
    <Page>
      <PageHeader title="สำรองและกู้คืนข้อมูล" actions={<AsyncButton onClick={async () => { await post('/backups'); toast.success('สำรองข้อมูลสำเร็จ'); q.refetch(); }}>สำรองข้อมูลตอนนี้</AsyncButton>} />
      <QueryView q={q}>{(d) => (
        <div className="space-y-4">
          {d.health.warning && <div className="rounded-lg bg-red-50 p-3 text-red-700">{d.health.warning}</div>}
          <div className="card p-4 text-sm">
            <p>เก็บไฟล์ที่: <code>{d.backupDir}</code> (ตั้งเวลา/จำนวนวันที่เก็บ/ปลายทางสำรองที่หน้า ตั้งค่า → สำรองข้อมูล)</p>
            <p className="mt-1">“ทดสอบกู้คืน” จะกู้ไฟล์ลงฐานข้อมูลทดสอบแยกต่างหากแล้วเปรียบเทียบข้อมูล — ไม่กระทบข้อมูลจริง {!d.restoreTestConfigured && <b className="text-amber-700">(ยังไม่ได้ตั้งค่า RESTORE_TEST_DATABASE_URL)</b>}</p>
            <p className="mt-1">การกู้คืนลงระบบจริงทำผ่านคำสั่งบนเครื่อง Server เท่านั้น (ดู docs/BACKUP_RESTORE_GUIDE.md) เพื่อป้องกันการเขียนทับข้อมูลโดยไม่ตั้งใจ</p>
          </div>
          <div className="card overflow-x-auto">
            <table className="table-base"><thead><tr><th>เวลา</th><th>ประเภท</th><th>สถานะ</th><th>ไฟล์</th><th className="num">ขนาด</th><th>รายละเอียด</th><th /></tr></thead>
              <tbody className="divide-y">{d.logs.map((b) => (
                <tr key={b.id}><td>{fmtDateTime(b.startedAt)}</td><td>{kind[b.kind] ?? b.kind}</td><td>{b.status === 'SUCCESS' ? <Badge color="green">สำเร็จ</Badge> : b.status === 'FAILED' ? <Badge color="red">ล้มเหลว</Badge> : <Badge color="amber">กำลังทำ</Badge>}</td>
                  <td className="max-w-xs truncate text-xs">{b.filePath?.split(/[\\/]/).pop()}</td><td className="num">{b.sizeBytes ? `${(Number(b.sizeBytes) / 1024).toFixed(0)} KB` : '-'}</td><td className="text-xs">{b.message}</td>
                  <td className="whitespace-nowrap">{b.status === 'SUCCESS' && b.kind !== 'RESTORE_TEST' && <>
                    <AsyncButton className="btn-secondary btn-sm" disabled={!d.restoreTestConfigured} onClick={async () => { await post(`/backups/${b.id}/verify`); toast.success('ทดสอบกู้คืนสำเร็จ'); q.refetch(); }}>ทดสอบกู้คืน</AsyncButton>
                    <button className="btn-ghost btn-sm" onClick={() => downloadUrl(`/backups/${b.id}/download`)}><Download size={14} /></button>
                  </>}</td></tr>
              ))}</tbody></table>
          </div>
        </div>
      )}</QueryView>
    </Page>
  );
}

export function AuditPage() {
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(todayStr());
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<{ before: unknown; after: unknown } | null>(null);
  const q = useQuery({ queryKey: ['audit', from, to, action, page], queryFn: () => get<{ total: number; items: { id: string; createdAt: string; userName: string; action: string; entityType: string; entityId: string | null; ip: string | null; before: unknown; after: unknown }[] }>(`/audit${qs({ from, to, action, page, pageSize: 100 })}`) });
  return (
    <Page>
      <PageHeader title="ประวัติการใช้งาน (Audit Log)" />
      <div className="mb-3 flex flex-wrap gap-2"><DateRange from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} /><input className="input w-48" placeholder="การกระทำ เช่น SALE_VOID" value={action} onChange={(e) => setAction(e.target.value.toUpperCase())} /></div>
      <div className="card overflow-x-auto"><QueryView q={q} empty={(d) => !d.items.length}>{(d) => (
        <>
          <table className="table-base"><thead><tr><th>เวลา</th><th>ผู้ใช้</th><th>การกระทำ</th><th>ข้อมูล</th><th>IP</th><th /></tr></thead>
            <tbody className="divide-y">{d.items.map((a) => <tr key={a.id}><td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</td><td>{a.userName || '-'}</td><td className="font-mono text-xs">{a.action}</td><td className="text-xs">{a.entityType} {a.entityId?.slice(0, 8)}</td><td className="text-xs">{a.ip}</td>
              <td>{(a.before || a.after) ? <button className="btn-ghost btn-sm" onClick={() => setOpen({ before: a.before, after: a.after })}>ดู</button> : null}</td></tr>)}</tbody></table>
          <Pagination page={page} pageSize={100} total={d.total} onChange={setPage} />
        </>
      )}</QueryView></div>
      {open && <Modal open onClose={() => setOpen(null)} size="lg" title="รายละเอียด"><div className="grid gap-2 md:grid-cols-2"><div><b>ก่อน</b><pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(open.before, null, 2)}</pre></div><div><b>หลัง</b><pre className="max-h-96 overflow-auto rounded bg-slate-50 p-2 text-xs">{JSON.stringify(open.after, null, 2)}</pre></div></div></Modal>}
    </Page>
  );
}

export function AccountPage() {
  const { me } = useApp();
  const toast = useToast();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  return (
    <Page>
      <PageHeader title="บัญชีของฉัน" subtitle={`${me?.fullName} (${me?.username}) · ${me?.roleName}`} />
      <div className="card max-w-md space-y-3 p-5">
        <h3 className="font-semibold">เปลี่ยนรหัสผ่าน</h3>
        <Field label="รหัสผ่านปัจจุบัน"><input type="password" className="input" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} /></Field>
        <Field label="รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)"><input type="password" className="input" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} /></Field>
        <Field label="ยืนยันรหัสผ่านใหม่" error={f.confirm && f.confirm !== f.newPassword ? 'รหัสผ่านไม่ตรงกัน' : null}><input type="password" className="input" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
        <AsyncButton disabled={f.newPassword.length < 8 || f.newPassword !== f.confirm} onClick={async () => { await post('/auth/change-password', { currentPassword: f.currentPassword, newPassword: f.newPassword }); toast.success('เปลี่ยนรหัสผ่านแล้ว (เครื่องอื่นจะถูกออกจากระบบ)'); setF({ currentPassword: '', newPassword: '', confirm: '' }); }}>เปลี่ยนรหัสผ่าน</AsyncButton>
      </div>
    </Page>
  );
}
