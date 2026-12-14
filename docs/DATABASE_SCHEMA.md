# โครงสร้างฐานข้อมูล (Database Schema)

- ไฟล์ต้นฉบับ: `apps/server/prisma/schema.prisma` · Migration: `apps/server/prisma/migrations/`
- PostgreSQL 17, encoding UTF8, Primary key = UUID ทุกตาราง (ยกเว้นตารางเชื่อม/ตั้งค่า)
- เงิน `NUMERIC(14,2)`, ต้นทุนต่อหน่วย `NUMERIC(18,6)`, จำนวน `NUMERIC(18,4)` (รองรับทศนิยม เช่น กิโลกรัม) — **ไม่มี float**
- เวลา `TIMESTAMPTZ` (เก็บ UTC แสดงผลเป็น Asia/Bangkok), วันหมดอายุ/วันครบกำหนด `DATE`
- Soft delete (`deleted_at` / `is_active`) สำหรับ users, products, categories, customers, suppliers; ข้อมูลการเงินไม่ลบ — ใช้สถานะ (VOIDED/CANCELLED) และรายการปรับปรุง

## ตาราง

| กลุ่ม | ตาราง | หมายเหตุ |
|---|---|---|
| ผู้ใช้/สิทธิ์ | `users`, `roles`, `permissions`, `role_permissions`, `auth_sessions` | session เก็บ SHA-256 ของ token |
| สินค้า | `categories` (มี parent), `units`, `brands`, `products`, `product_units` (factor), `barcodes` (unique), `product_prices` (tier, min_qty, effective_from/to) | |
| สต็อก | `inventory_balances` (**qty_on_hand, average_cost**), `stock_lots`, `stock_movements`, `stock_adjustments`(+items), `stock_counts`(+items) | |
| จัดซื้อ | `suppliers`, `purchase_orders`, `purchase_items`, `goods_receipts`, `goods_receipt_items` (landed_unit_cost, lot/exp), `supplier_invoices`, `supplier_payments` | |
| ขาย | `sales`, `sale_items` (unit_cost_snapshot, returned_base_qty), `sale_item_lot_allocations`, `payments`, `receivables`, `receivable_transactions`, `sale_returns`, `sale_return_items`, `refunds` | |
| ลูกค้า | `customers` (type, credit_limit, credit_days) | |
| รายจ่าย | `expense_categories`, `expenses` (attachment_path, void) | |
| โปรโมชั่น | `promotions`, `promotion_products`, `promotion_categories` | |
| เงินสด | `cash_sessions`, `cash_movements` | |
| ระบบ | `audit_logs`, `app_settings` (JSON ต่อหมวด), `document_sequences`, `sync_queue`, `backup_logs` | |

> ตาราง `refunds` ใช้แทน "refunds" ในข้อกำหนด; `receivable_transactions` ครอบคลุม "ประวัติการชำระหนี้"; ไม่มีตาราง `sync_queue` ฝั่ง client ใน PostgreSQL — คิวจริงอยู่ใน IndexedDB ส่วนตารางนี้เก็บ "ประวัติการรับจากคิว"

## Constraints สำคัญ (migration `..._init` ส่วนท้าย)

| Constraint | ป้องกัน |
|---|---|
| `chk_balance_qty_nonneg` | สต็อกติดลบ |
| `chk_lot_remaining` | ล็อตคงเหลือ < 0 หรือ > ที่รับเข้า |
| `chk_sale_balanced` | `paid_amount + credit_amount = total` |
| `chk_sale_item`, `chk_alloc` | คืนเกินจำนวนที่ขาย |
| `chk_receivable` | หนี้คงเหลือ < 0 หรือ > ยอดเดิม |
| `chk_supplier_invoice` | จ่ายเกินยอดใบแจ้งหนี้ |
| `uq_one_open_cash_session` | เปิดกะซ้อน |
| `uq_current_price` | ราคาปัจจุบันซ้ำ (หน่วย+ระดับ+ขั้นจำนวน) |
| `uq_product_base_unit` | หน่วยฐานมากกว่า 1 หน่วย |
| `sales.idempotency_key` UNIQUE | บันทึกการขายซ้ำ |
| `barcodes.code` UNIQUE | บาร์โค้ดซ้ำ |

## Indexes
นอกจาก PK/FK/unique: `products(name)` + **GIN trigram** สำหรับค้นหาชื่อ, `stock_lots(product_id,status,exp_date)`, `stock_movements(product_id,created_at)`, `sales(sold_at)`, `sales(status,sold_at)`, `sales(cashier_id,sold_at)`, `receivables(status,due_date)`, `payments(kind,created_at)`, `audit_logs(entity_type,entity_id)` ฯลฯ

## การเปลี่ยน Schema (ต้องใช้ Migration ทุกครั้ง)
```powershell
cd apps/server
npx prisma migrate dev --create-only --name <ชื่อ>   # สร้างไฟล์ SQL (ตรวจ/เพิ่ม CHECK เอง)
npx prisma migrate deploy                             # นำไปใช้
```
ห้ามแก้ไฟล์ migration ที่ถูก deploy แล้ว ให้สร้าง migration ใหม่เสมอ
