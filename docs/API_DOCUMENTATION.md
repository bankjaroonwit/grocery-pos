# API Documentation

Base URL: `/api` · รูปแบบ JSON · เงิน/จำนวนส่งเป็น **string** (เช่น `"12.50"`) เพื่อไม่ผ่าน float

## ข้อกำหนดทั่วไป
- **Authentication**: cookie `gpos_session` (httpOnly) จาก `POST /api/auth/login`
- **CSRF**: คำขอที่ไม่ใช่ GET ต้องมี header `X-Requested-With: grocery-pos`
- **ข้อผิดพลาด**: `{ "error": { "code": "...", "message": "ข้อความภาษาไทย", "details": ... } }`
  - 400 ข้อมูลไม่ถูกต้อง · 401 ยังไม่ login · 403 ไม่มีสิทธิ์/CSRF · 404 ไม่พบ · 409 ขัดกับกฎ (เช่น `INSUFFICIENT_STOCK`, `EXPIRED_STOCK`, `PRICE_CHANGED`, `NO_OPEN_SESSION`, `CREDIT_LIMIT_EXCEEDED`, `DUPLICATE_BARCODE`, `PROMOTION_OVERLAP`, `RETURN_EXCEEDS`, `OVER_RECEIPT`)
- Export: endpoint รายงานรับ `?format=csv|xlsx`
- แบ่งหน้า: `?page=1&pageSize=50&q=คำค้น`

## Endpoints (สิทธิ์ที่ต้องมีในวงเล็บ)

### ระบบ/ผู้ใช้
| Method | Path | หมายเหตุ |
|---|---|---|
| GET | `/health` | สถานะ server/DB, `needsSetup` (ไม่ต้อง login) |
| POST | `/setup/admin` | สร้าง Admin คนแรก — ใช้ได้เฉพาะเมื่อยังไม่มีผู้ใช้ |
| POST | `/auth/login` · `/auth/logout` · `/auth/change-password` | login จำกัด 20 ครั้ง/15 นาที/IP |
| GET | `/auth/me` | ผู้ใช้ + permissions |
| GET/POST/PUT | `/users`, `/users/:id` (users.manage) | |
| GET/PUT | `/users/roles`, `/users/roles/:id` (users.manage) | แก้สิทธิ์ของบทบาท |
| GET | `/settings/public` | ชื่อร้าน/โลโก้ (หน้า login) |
| GET / PUT | `/settings` · `/settings/:key` (settings.manage) | key = shop, tax, printing, inventory, backup, offline |
| POST | `/settings/logo` (multipart `logo`) | |
| GET | `/audit` (audit.view) | |

### สินค้า (`/catalog`)
| Method | Path | |
|---|---|---|
| GET/POST/PUT | `/catalog/categories`, `/catalog/units`, `/catalog/brands` | |
| GET | `/catalog/products?q&categoryId&status&stock=low\|out` | ต้นทุนแสดงเฉพาะผู้มี products.view_cost |
| GET | `/catalog/products/lookup?code=` | ค้นจากบาร์โค้ด/SKU |
| GET | `/catalog/products/:id` · `/:id/price-history` | รวมล็อตคงเหลือ |
| POST | `/catalog/products` | body: `{name, sku?, categoryId?, units:[{unitId, factor, isBase, barcodes[], generateBarcode, prices:[{tier,minQty,price}]}], openingStock?}` |
| PUT | `/catalog/products/:id` · POST `/:id/status` `{isActive}` | |
| POST | `/catalog/products/:id/barcodes` `{productUnitId, code?}` · DELETE `/catalog/barcodes/:id` | code ว่าง = สร้าง EAN-13 ภายในร้าน |
| POST | `/catalog/products/:id/image` (multipart `image`) | |
| POST | `/catalog/products/import` (multipart `file` .csv/.xlsx) · GET `/catalog/products/export?format=` | |
| POST | `/catalog/products/:id/opening-stock` (inventory.adjust) | |
| GET | `/catalog/pos/catalog` (pos.sell) | สินค้า+ราคา+โปรโมชั่นสำหรับ POS/offline |

### ขาย
| Method | Path | |
|---|---|---|
| POST | `/sales/quote` | คำนวณราคา (server) |
| POST | `/sales` (pos.sell) | ดูตัวอย่างด้านล่าง; 201 = สร้างใหม่, 200 + `duplicate:true` = เคยบันทึกแล้ว |
| GET | `/sales?from&to&q&status&customerId` · `/sales/:id` | |
| POST | `/sales/:id/void` `{reason}` (sales.void) · `/sales/:id/reprint` (sales.reprint) | |
| POST | `/returns` (sales.return) · GET `/returns` | `{idempotencyKey, saleId, reason, refundMethod, items:[{saleItemId, qty, disposition:RESTOCK\|DAMAGED}]}` |

```json
POST /api/sales
{
  "idempotencyKey": "sale-4c2f…",          // สร้างใหม่ต่อบิล ใช้ซ้ำเมื่อส่งซ้ำ
  "customerId": null,
  "priceTier": "RETAIL",
  "lines": [{ "productUnitId": "…", "qty": "2" }, { "productUnitId": "…", "qty": "1", "manualDiscount": "5.00" }],
  "billDiscount": "0",
  "cashTendered": "500.00",
  "transfers": [{ "amount": "100.00", "reference": "slip-123", "verified": true }],
  "allowCredit": false,
  "expectedTotal": "203.00"
}
```

### ลูกค้า/ลูกหนี้
| Method | Path | |
|---|---|---|
| GET/POST/PUT | `/customers`, `/customers/:id` | รายละเอียดรวมประวัติซื้อ/ลูกหนี้/การชำระ |
| GET | `/receivables?status&overdue&customerId` | |
| POST | `/receivables/collect` `{customerId, amount, method, verified, reference?, receivableIds?}` | ไม่สร้างยอดขาย |
| GET | `/receivables/receipts/:paymentId` | ใบเสร็จรับชำระหนี้ |

### สต็อก/จัดซื้อ
| Method | Path | |
|---|---|---|
| GET | `/inventory/movements` · `/inventory/lots?mode=near\|expired\|all` · `/inventory/integrity` | |
| POST | `/inventory/adjustments` `{type, reason, items:[{productId, qty, lotId?, unitCost?, expDate?}]}` | |
| POST | `/inventory/lots/:id/status` `{status: ACTIVE\|QUARANTINED}` | |
| GET/POST | `/inventory/counts` · GET/PUT `/inventory/counts/:id` · POST `/:id/post` · `/:id/cancel` | |
| GET/POST/PUT | `/purchasing/suppliers` | |
| GET/POST/PUT | `/purchasing/orders` · POST `/orders/:id/status` | |
| GET/POST/PUT | `/purchasing/receipts` · POST `/receipts/:id/post` · `/receipts/:id/cancel` | |
| GET | `/purchasing/invoices` · POST `/purchasing/payments` | |

### เงินสด/รายจ่าย/โปรโมชั่น
| Method | Path | |
|---|---|---|
| GET | `/cash/current` · `/cash/sessions` · `/cash/sessions/:id` | |
| POST | `/cash/open` `{openingFloat}` · `/cash/movement` `{type: PAY_IN\|PAY_OUT, amount, note}` · `/cash/close` `{countedCash}` | |
| GET/POST | `/expenses` (multipart: `data` JSON + `attachment`) · `/expenses/categories` · POST `/expenses/:id/void` | |
| GET/POST/PUT | `/promotions` | 409 `PROMOTION_OVERLAP` → ส่ง `confirmOverlap:true` |

### รายงาน (`/reports`)
`dashboard`, `profit?period=day|month|year`, `sales`, `sales-by-product`, `sales-by-category`, `sales-by-cashier`, `payments`, `inventory`, `low-stock`, `expiry`, `movers?kind=fast|slow`, `receivables?overdue`, `expenses`, `payables`, `cash-sessions` — ทุกตัวรับ `from`, `to` (YYYY-MM-DD เวลาไทย) และ `format`

### Backup/พิมพ์/ซิงก์
| Method | Path | |
|---|---|---|
| GET / POST | `/backups` (backup.manage) | สร้าง backup ทันที |
| POST | `/backups/:id/verify` | ทดสอบกู้คืนลงฐานข้อมูลทดสอบ |
| GET | `/backups/:id/download` | |
| POST | `/print/raw` `{data: base64}` | ส่ง ESC/POS ไปเครื่องพิมพ์ (NETWORK/AGENT) |
| GET | `/sync/history` | ประวัติการรับรายการจากคิว offline |
