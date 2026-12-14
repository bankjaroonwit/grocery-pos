# ER Diagram

แผนภาพแยกเป็นกลุ่มเพื่อให้อ่านง่าย (Mermaid — แสดงผลได้บน GitHub/VS Code)

## 1. สินค้าและสต็อก

```mermaid
erDiagram
  categories ||--o{ categories : "parent"
  categories ||--o{ products : ""
  brands ||--o{ products : ""
  units ||--o{ products : "base_unit"
  units ||--o{ product_units : ""
  products ||--|{ product_units : "หน่วยขาย/ซื้อ"
  product_units ||--o{ barcodes : ""
  product_units ||--o{ product_prices : "ราคา+ประวัติ"
  products ||--|| inventory_balances : "คงเหลือ+ต้นทุนเฉลี่ย"
  products ||--o{ stock_lots : "ล็อต"
  products ||--o{ stock_movements : "สมุดสต็อก"
  stock_lots ||--o{ stock_movements : ""
  stock_adjustments ||--|{ stock_adjustment_items : ""
  stock_counts ||--|{ stock_count_items : ""
  goods_receipt_items ||--o{ stock_lots : "สร้างล็อต"
```

## 2. การขาย การชำระเงิน ลูกหนี้ คืนสินค้า

```mermaid
erDiagram
  customers ||--o{ sales : ""
  cash_sessions ||--o{ sales : ""
  sales ||--|{ sale_items : ""
  sale_items ||--|{ sale_item_lot_allocations : "ตัดจากล็อต"
  stock_lots ||--o{ sale_item_lot_allocations : ""
  sales ||--o{ payments : "SALE"
  customers ||--o{ payments : "DEBT_COLLECTION"
  sales ||--o| receivables : "ขายเชื่อ"
  customers ||--o{ receivables : ""
  receivables ||--|{ receivable_transactions : "CHARGE/PAYMENT/RETURN_CREDIT/VOID"
  payments ||--o{ receivable_transactions : ""
  sales ||--o{ sale_returns : ""
  sale_returns ||--|{ sale_return_items : ""
  sale_items ||--o{ sale_return_items : ""
  sale_returns ||--o{ refunds : ""
  cash_sessions ||--|{ cash_movements : ""
```

## 3. จัดซื้อและเจ้าหนี้

```mermaid
erDiagram
  suppliers ||--o{ purchase_orders : ""
  purchase_orders ||--|{ purchase_items : ""
  suppliers ||--o{ goods_receipts : ""
  purchase_orders ||--o{ goods_receipts : "รับบางส่วนได้หลายครั้ง"
  goods_receipts ||--|{ goods_receipt_items : ""
  purchase_items ||--o{ goods_receipt_items : ""
  goods_receipts ||--o| supplier_invoices : "สร้างเมื่อ POST"
  suppliers ||--o{ supplier_invoices : ""
  supplier_invoices ||--o{ supplier_payments : ""
```

## 4. ผู้ใช้ ระบบ และอื่น ๆ

```mermaid
erDiagram
  roles ||--o{ users : ""
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : ""
  users ||--o{ auth_sessions : ""
  expense_categories ||--o{ expenses : ""
  promotions ||--o{ promotion_products : ""
  promotions ||--o{ promotion_categories : ""
  products ||--o{ promotion_products : ""
  categories ||--o{ promotion_categories : ""
```

ตารางที่ไม่มีความสัมพันธ์ FK: `audit_logs` (อ้างอิงแบบ entity_type/entity_id), `app_settings`, `document_sequences`, `sync_queue`, `backup_logs`
และ `stock_movements.ref_type/ref_id` อ้างอิงเอกสารต้นทาง (SALE, SALE_RETURN, GOODS_RECEIPT, ADJUSTMENT, STOCK_COUNT, PRODUCT) แบบ polymorphic

## คำอธิบายความสัมพันธ์สำคัญ
- **products ↔ inventory_balances (1:1)** — แหล่งเดียวของจำนวนคงเหลือและต้นทุนเฉลี่ย
- **sale_items ↔ stock_lots (M:N ผ่าน sale_item_lot_allocations)** — ทุกบิลตรวจย้อนได้ว่าตัดจากล็อตไหน จำนวนเท่าไร และคืนไปแล้วเท่าไร (`returned_base_qty`)
- **sales ↔ receivables (1:0..1)** — สร้างเฉพาะเมื่อมียอดค้างชำระ
- **payments** เก็บเงินที่ "ได้รับจริง" ทั้งจากการขาย (`sale_id`) และการรับชำระหนี้ (`receivable_transactions.payment_id`) — ขายเชื่อไม่สร้าง payment
- **goods_receipts ↔ supplier_invoices (1:0..1)** — เจ้าหนี้เกิดตอนยืนยันรับสินค้าเท่านั้น
- **cash_sessions ↔ cash_movements** — ทุกเงินสดเข้า/ออกลิ้นชักมีแถวของตัวเอง
