import test from 'node:test';
import assert from 'node:assert/strict';
import { createOtpStore } from '../otpStore.js';
import { escapeHtml, buildEnquiryEmailHtml } from '../emailTemplates.js';

function memoryStore(ttlMs = 1000) {
  return createOtpStore({ getPool: () => null, isDbConnected: () => false, ttlMs });
}

test('correct OTP is accepted and wrong OTP is rejected', async () => {
  const store = memoryStore();
  await store.issue('a@school.test', '123456');
  assert.deepEqual(await store.check('a@school.test', '123456'), { ok: true });
  assert.equal((await store.check('a@school.test', '000000')).reason, 'invalid');
});

test('OTP locks after five wrong attempts, not four', async () => {
  const store = memoryStore();
  await store.issue('b@school.test', '123456');
  for (let i = 0; i < 4; i += 1) {
    assert.equal((await store.check('b@school.test', '111111')).reason, 'invalid');
  }
  assert.equal((await store.check('b@school.test', '111111')).reason, 'locked');
  assert.equal((await store.check('b@school.test', '123456')).reason, 'missing');
});

test('OTP expires', async () => {
  const store = memoryStore(5);
  await store.issue('c@school.test', '123456');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await store.check('c@school.test', '123456')).reason, 'expired');
});

test('unknown email has no OTP', async () => {
  assert.equal((await memoryStore().check('none@school.test', '123456')).reason, 'missing');
});

test('email templates escape user input', () => {
  assert.equal(escapeHtml('<script>"&'), '&lt;script&gt;&quot;&amp;');
  const html = buildEnquiryEmailHtml({
    id: 'X',
    parentName: '<img src=x onerror=alert(1)>',
    phone: '9876543210',
    grade: 'LKG',
    source: 'Test',
    message: '<b>hi</b>'
  });
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<b>hi</b>'));
  assert.ok(html.includes('&lt;b&gt;hi&lt;/b&gt;'));
});
