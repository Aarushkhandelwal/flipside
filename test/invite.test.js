import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inviteLink, readInvite } from '../public/js/parse.js';
import { qrGrid, qrPath } from '../public/js/qr.js';

const key = 'Example_Key-0123456789abcdefghijklmnop';

test('an invitation comes back out as it went in, and stays after the #', () => {
  const link = inviteLink('http://laptop.local:3000', { key, country: 'in' });
  assert.ok(new URL(link).hash.includes(key));
  assert.equal(new URL(link).search, '', 'the key must never reach a server');
  assert.deepEqual(readInvite(new URLSearchParams(link.split('?')[1])), { key, country: 'in' });
});

test('broken invitations are refused', () => {
  assert.equal(readInvite(new URLSearchParams('')), null);
  assert.equal(readInvite(new URLSearchParams('k=short')), null);
  assert.equal(readInvite(new URLSearchParams({ k: `${key}<script>` })), null);
  assert.equal(readInvite(new URLSearchParams({ k: key, c: 'nowhere' })).country, '');
});

test('QR codes match ones a separate scanner has read back', () => {
  const print = (text) => createHash('sha256').update(qrGrid(text).map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);
  const SEEN = {
    'hello': '52a7aa67e7296ede',
    'http://laptop.local:3000/#join?k=Example_Key-0123456789abcdefghijklmnop&c=in': '9151698c97f235e2',
    'https://flipside.example/#join?k=Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_Abc-9_': 'a48675d84041f4cf',
  };
  for (const [text, want] of Object.entries(SEEN)) assert.equal(print(text), want);
  assert.equal(qrPath('hello').size, 29, 'a white border of 4 on every side');
  assert.throws(() => qrGrid('x'.repeat(500)), /too long/);
});
