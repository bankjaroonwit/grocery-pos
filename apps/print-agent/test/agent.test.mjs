import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { isPrivateIp, printBytes } from '../src/agent.mjs';

test('อนุญาตเฉพาะ IP ในวงภายใน', () => {
  assert.equal(isPrivateIp('192.168.1.10'), true);
  assert.equal(isPrivateIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIp('100.101.1.2'), true); // Tailscale
  assert.equal(isPrivateIp('8.8.8.8'), false);
});

test('ส่ง ESC/POS ไปเครื่องพิมพ์ LAN (จำลองเครื่องพิมพ์พอร์ต TCP)', async () => {
  const received = [];
  const fake = net.createServer((s) => s.on('data', (d) => received.push(d)));
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const port = fake.address().port;
  const data = Buffer.from([0x1b, 0x40, 0x41, 0x42, 0x1d, 0x56, 0x42, 0x00]);
  await printBytes(data, `tcp://127.0.0.1:${port}`);
  await new Promise((r) => setTimeout(r, 100));
  fake.close();
  assert.deepEqual(Buffer.concat(received), data);
});
