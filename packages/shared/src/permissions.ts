/** รายการสิทธิ์ทั้งหมดของระบบ (RBAC) — แหล่งความจริงเดียว ใช้ทั้ง backend และ frontend */
export const PERMISSIONS = {
  'dashboard.view': 'ดูแดชบอร์ด',
  'pos.sell': 'ขายสินค้า (POS)',
  'pos.price_override': 'แก้ไขราคาขายในบิล',
  'pos.discount': 'ให้ส่วนลดรายชิ้น/ทั้งบิล',
  'sales.view': 'ดูประวัติการขาย',
  'sales.reprint': 'พิมพ์ใบเสร็จซ้ำ',
  'sales.void': 'ยกเลิกบิล',
  'sales.return': 'รับคืนสินค้า/คืนเงิน',
  'products.view': 'ดูสินค้า',
  'products.manage': 'เพิ่ม/แก้ไข/ปิดใช้งานสินค้า',
  'products.view_cost': 'ดูต้นทุน',
  'inventory.view': 'ดูสต็อก',
  'inventory.adjust': 'ปรับสต็อก/ตัดของเสีย',
  'inventory.count': 'ตรวจนับสต็อก',
  'purchasing.view': 'ดูการจัดซื้อ',
  'purchasing.manage': 'สร้าง/แก้ไขใบสั่งซื้อ',
  'purchasing.receive': 'รับสินค้าเข้า',
  'suppliers.manage': 'จัดการผู้จำหน่าย',
  'suppliers.pay': 'บันทึกจ่ายเงินผู้จำหน่าย',
  'customers.view': 'ดูลูกค้า',
  'customers.manage': 'เพิ่ม/แก้ไขลูกค้า/วงเงิน',
  'receivables.view': 'ดูลูกหนี้',
  'receivables.collect': 'รับชำระหนี้',
  'expenses.view': 'ดูรายจ่าย',
  'expenses.manage': 'บันทึก/ยกเลิกรายจ่าย',
  'promotions.manage': 'จัดการโปรโมชั่น',
  'cash.operate': 'เปิด/ปิดกะ นำเงินเข้า/ออกลิ้นชัก',
  'cash.view_all': 'ดูประวัติกะทั้งหมด',
  'reports.sales': 'ดูรายงานยอดขาย',
  'reports.profit': 'ดูรายงานกำไร',
  'reports.finance': 'ดูรายงานการเงิน',
  'reports.inventory': 'ดูรายงานสต็อก',
  'users.manage': 'จัดการผู้ใช้และสิทธิ์',
  'settings.manage': 'ตั้งค่าระบบ',
  'backup.manage': 'สำรอง/กู้คืนข้อมูล',
  'audit.view': 'ดูประวัติการใช้งาน (Audit Log)',
} as const;

export type PermissionCode = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionCode[];

export const ROLE_CODES = ['ADMIN', 'MANAGER', 'CASHIER', 'STAFF'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  ADMIN: ALL_PERMISSIONS,
  MANAGER: ALL_PERMISSIONS.filter((p) => !['users.manage', 'backup.manage', 'settings.manage'].includes(p)),
  CASHIER: [
    'pos.sell',
    'sales.view',
    'sales.reprint',
    'products.view',
    'inventory.view',
    'customers.view',
    'receivables.view',
    'receivables.collect',
    'cash.operate',
  ],
  STAFF: ['products.view', 'inventory.view', 'inventory.count', 'purchasing.view', 'purchasing.receive'],
};

export const ROLE_NAMES: Record<RoleCode, string> = {
  ADMIN: 'ผู้ดูแลระบบ',
  MANAGER: 'ผู้จัดการ',
  CASHIER: 'แคชเชียร์',
  STAFF: 'พนักงาน',
};
