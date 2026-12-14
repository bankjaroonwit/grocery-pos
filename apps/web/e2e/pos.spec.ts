import { expect, Page, test } from '@playwright/test';

const PASS = 'e2e-pass-1234';

async function login(page: Page, user = 'admin') {
  await page.goto('/');
  await page.getByLabel('ชื่อผู้ใช้').fill(user);
  await page.getByLabel('รหัสผ่าน').fill(PASS);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.getByText('ออนไลน์').first()).toBeVisible();
}

test.describe.serial('ขั้นตอนหลักของร้าน', () => {
  test('เปิดกะ → สแกนขาย → รับเงินสด → ทอนถูก → อยู่ในประวัติการขาย', async ({ page }) => {
    await login(page);
    await page.goto('/cash');
    await page.getByLabel('เงินทอนตั้งต้นในลิ้นชัก').fill('1000');
    await page.getByRole('button', { name: 'เปิดกะ' }).click();
    await expect(page.getByText('เปิดอยู่').first()).toBeVisible();

    await page.goto('/pos');
    await page.evaluate(() => { window.print = () => {}; });
    const search = page.getByLabel('ค้นหาสินค้า');
    await search.fill('8850999000011');
    await search.press('Enter');
    await search.fill('8850999000011');
    await search.press('Enter');
    await search.fill('8850999000042');
    await search.press('Enter');
    await expect(page.getByTestId('pos-total')).toHaveText('203.00');
    await page.keyboard.press('F9');
    await page.getByTestId('cash-input').fill('500');
    await expect(page.getByTestId('change')).toContainText('297.00');
    await page.getByTestId('confirm-payment').click();
    await expect(page.getByText('ขายสำเร็จ')).toBeVisible();
    await expect(page.getByText('ทอน ฿297.00')).toBeVisible();
    await page.keyboard.press('Enter');

    await page.goto('/sales');
    await expect(page.getByRole('cell', { name: '฿203.00' }).first()).toBeVisible();
  });

  test('ปุ่มชำระเงินกดซ้ำไม่สร้างบิลซ้ำ', async ({ page }) => {
    await login(page);
    await page.goto('/pos');
    await page.evaluate(() => { window.print = () => {}; });
    const search = page.getByLabel('ค้นหาสินค้า');
    await search.fill('8850999000059');
    await search.press('Enter');
    await page.keyboard.press('F9');
    await page.getByTestId('cash-input').fill('35');
    const btn = page.getByTestId('confirm-payment');
    // กด 3 ครั้งติดกันใน event loop เดียว (จำลองการกดรัว)
    await btn.evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click(); });
    await expect(page.getByText('ขายสำเร็จ')).toBeVisible();
    const res = await page.request.get('/api/sales?pageSize=100');
    const body = await res.json();
    expect(body.items.filter((s: { total: string }) => s.total === '35').length).toBe(1);
  });

  test('ขายเชื่อ → รับชำระหนี้บางส่วนที่หน้าลูกค้า', async ({ page }) => {
    await login(page);
    await page.goto('/pos');
    await page.evaluate(() => { window.print = () => {}; });
    await page.keyboard.press('F8');
    await page.getByRole('button', { name: /คุณสมศรี/ }).click();
    const search = page.getByLabel('ค้นหาสินค้า');
    await search.fill('8850999000066');
    await search.press('Enter');
    await page.keyboard.press('F9');
    await page.getByTestId('cash-input').fill('20');
    await page.getByText(/ขายเชื่อส่วนที่ค้าง/).click();
    await page.getByTestId('confirm-payment').click();
    await expect(page.getByText('ค้างชำระ ฿100.00')).toBeVisible();
    await page.keyboard.press('Enter');

    await page.goto('/customers');
    await page.getByRole('row', { name: /คุณสมศรี/ }).getByRole('button', { name: 'รายละเอียด' }).click();
    await expect(page.getByText('หนี้คงค้าง ฿100.00')).toBeVisible();
    await page.getByRole('button', { name: 'รับชำระหนี้' }).click();
    await page.getByLabel('จำนวนเงิน').fill('40');
    await page.getByRole('button', { name: 'บันทึกรับชำระ' }).click();
    await expect(page.getByText('หนี้คงค้าง ฿60.00')).toBeVisible();
  });

  test('บาร์โค้ดซ้ำแสดงข้อผิดพลาดที่เข้าใจได้', async ({ page }) => {
    await login(page);
    await page.goto('/products');
    await page.getByRole('button', { name: 'เพิ่มสินค้า' }).click();
    await page.getByLabel('ชื่อสินค้า *').fill('สินค้าบาร์โค้ดซ้ำ');
    await page.getByRole('button', { name: '+ เพิ่มบาร์โค้ด' }).click();
    await page.locator('input.font-mono').last().fill('8850999000011');
    await page.getByPlaceholder('ราคา').first().fill('10');
    await page.getByRole('button', { name: 'บันทึก', exact: true }).click();
    await expect(page.getByText(/ถูกใช้แล้ว/)).toBeVisible();
  });
});
