export const TIMEZONE = 'Asia/Bangkok';
export const CURRENCY = 'THB';

export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  OPENING: 'ยอดยกมา',
  PURCHASE_RECEIPT: 'รับสินค้าเข้า',
  SALE: 'ขาย',
  SALE_VOID: 'ยกเลิกบิล (คืนสต็อก)',
  SALE_RETURN: 'รับคืนจากลูกค้า',
  ADJUSTMENT_IN: 'ปรับเพิ่ม',
  ADJUSTMENT_OUT: 'ปรับลด',
  COUNT_ADJUSTMENT: 'ปรับจากการตรวจนับ',
  DAMAGE: 'สินค้าเสียหาย',
  LOSS: 'สินค้าสูญหาย',
  EXPIRED_WRITE_OFF: 'ตัดสินค้าหมดอายุ',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: 'เงินสด',
  TRANSFER: 'โอนเงิน',
  CREDIT: 'ขายเชื่อ',
};

export const CASH_MOVEMENT_LABELS: Record<string, string> = {
  OPENING_FLOAT: 'เงินทอนตั้งต้น',
  CASH_SALE: 'รับเงินสดจากการขาย',
  DEBT_COLLECTION: 'รับชำระหนี้',
  PAY_IN: 'นำเงินเข้าลิ้นชัก',
  PAY_OUT: 'นำเงินออกจากลิ้นชัก',
  REFUND: 'คืนเงินลูกค้า',
  EXPENSE: 'จ่ายค่าใช้จ่าย',
  SALE_VOID: 'ยกเลิกบิล (คืนเงินสด)',
  SUPPLIER_PAYMENT: 'จ่ายผู้จำหน่าย',
};
