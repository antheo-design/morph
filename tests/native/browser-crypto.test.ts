import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** `crypto.subtle` on a phone, held against the one of Node. */

type Subtle = typeof webcrypto.subtle;

const phone = async (): Promise<Subtle> => {
  const CryptoDigestAlgorithm = { SHA1: 'sha1', SHA256: 'sha256', SHA384: 'sha384', SHA512: 'sha512' };
  const digest = async (by: string, data: Uint8Array): Promise<ArrayBuffer> => new Uint8Array(createHash(by).update(data).digest()).buffer;
  return (await loadNativeHelper<{ subtle: Subtle }>('browser-crypto.ts', { 'expo-crypto': { digest, CryptoDigestAlgorithm } })).subtle;
};

const bytes = (length: number): Uint8Array<ArrayBuffer> => Uint8Array.from({ length }, (_, i) => (i * 37 + 11) % 256);
const hex = (data: ArrayBuffer): string => Buffer.from(data).toString('hex');

test('a hash and a signature are those of a browser, for every hash and for keys shorter and longer than its block', needsKit, async () => {
  const subtle = await phone();
  for (const hash of ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512']) {
    assert.equal(hex(await subtle.digest(hash, bytes(100))), hex(await webcrypto.subtle.digest(hash, bytes(100))), hash);
    for (const length of [1, 20, 64, 65, 128, 129, 300]) {
      const sign = async (by: Subtle): Promise<string> => hex(await by.sign('HMAC', await by.importKey('raw', bytes(length), { name: 'HMAC', hash }, false, ['sign']), bytes(50)));
      assert.equal(await sign(subtle), await sign(webcrypto.subtle), `${hash} with a key of ${length}`);
    }
  }
});

test('a signature is checked, a key does only what it was made for, and what a phone cannot do is refused', needsKit, async () => {
  const subtle = await phone();
  const key = await subtle.importKey('raw', bytes(20), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  const signature = await subtle.sign('HMAC', key, bytes(9));
  assert.equal(await subtle.verify('HMAC', key, signature, bytes(9)), true);
  assert.equal(await subtle.verify('HMAC', key, signature, bytes(8)), false);
  assert.equal(await subtle.verify('HMAC', key, signature.slice(0, 31), bytes(9)), false);
  assert.equal(await subtle.verify('HMAC', key, new ArrayBuffer(0), bytes(9)), false);
  const signs = await subtle.importKey('raw', bytes(20), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  await assert.rejects(subtle.verify('HMAC', signs, signature, bytes(9)), { name: 'InvalidAccessError' });
  await assert.rejects(subtle.importKey('raw', bytes(16), 'AES-GCM', false, ['encrypt']), { name: 'NotSupportedError' });
  await assert.rejects(subtle.digest('MD5', bytes(1)), { name: 'NotSupportedError' });
  // the key does not change with the bytes it was made of, and does not show them
  const secret = bytes(20);
  const own = await subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const before = hex(await subtle.sign('HMAC', own, bytes(3)));
  secret.fill(0);
  assert.equal(hex(await subtle.sign('HMAC', own, bytes(3))), before);
  assert.ok(!JSON.stringify(own).includes('11,48'));
});

test('hashes are taken over in the code of a component, and encryption is still said to be missing', async () => {
  const said = async (call: string): Promise<string[]> => {
    const { files } = await toNative({ 'src.tsx': `import { useState } from 'react';
    export default function Sum() { const [sum, setSum] = useState(''); return <button onClick={async () => { const made = await ${call}; setSum(String(made)); }}>{sum}</button>; }` }, 'src.tsx', { webViews: false });
    return checkNative(files, { types: true }).findings.map((f) => f.message);
  };
  assert.deepEqual(await said("crypto.subtle.digest('SHA-256', new Uint8Array(4))"), []);
  assert.ok((await said("crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])")).join().includes('crypto does not exist'));
});
