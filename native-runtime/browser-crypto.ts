import { digest as digestOf, CryptoDigestAlgorithm } from 'expo-crypto';

/**
 * `crypto.subtle`, for what the phone's own hashes do: digests, and HMAC keys that sign and check. Everything else a
 * browser has there fails as it does in a browser that lacks it.
 */

type Bytes = ArrayBuffer | ArrayBufferView;
type Hash = string | { name: string };

export interface HmacKey {
  readonly type: 'secret';
  readonly extractable: boolean;
  readonly algorithm: { name: 'HMAC'; hash: { name: string }; length: number };
  readonly usages: readonly string[];
}

/** The hashes both sides have, with the bytes they take at a time. */
const HASHES: Readonly<Record<string, { by: CryptoDigestAlgorithm; block: number }>> = {
  'SHA-1': { by: CryptoDigestAlgorithm.SHA1, block: 64 },
  'SHA-256': { by: CryptoDigestAlgorithm.SHA256, block: 64 },
  'SHA-384': { by: CryptoDigestAlgorithm.SHA384, block: 128 },
  'SHA-512': { by: CryptoDigestAlgorithm.SHA512, block: 128 },
};

/** The bytes of a key are for `sign` alone: nothing else finds them on it. */
const secrets = new WeakMap<HmacKey, Uint8Array>();

function failure(name: string, message: string): Error {
  return Object.assign(new Error(message), { name });
}

const nameOf = (hash: Hash): string => (typeof hash === 'string' ? hash : hash.name).toUpperCase();

function hashOf(hash: Hash): { by: CryptoDigestAlgorithm; block: number } {
  const found = HASHES[nameOf(hash)];
  if (!found) throw failure('NotSupportedError', `Unrecognized hash name ${nameOf(hash)}`);
  return found;
}

/** A copy, so that what the caller does with its bytes later changes nothing here. */
const bytesOf = (data: Bytes): Uint8Array<ArrayBuffer> => new Uint8Array(ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data.slice(0)) as Uint8Array<ArrayBuffer>;

const join = (a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> => {
  const both = new Uint8Array(a.length + b.length);
  both.set(a);
  both.set(b, a.length);
  return both;
};

const hash = async (by: CryptoDigestAlgorithm, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array> => new Uint8Array(await digestOf(by, data));

/** RFC 2104. */
async function hmac(key: HmacKey, data: Bytes): Promise<ArrayBuffer> {
  const { by, block } = hashOf(key.algorithm.hash);
  const message = bytesOf(data);
  const secret = secrets.get(key) ?? new Uint8Array();
  const padded = new Uint8Array(block);
  padded.set(secret.length > block ? await hash(by, bytesOf(secret)) : secret);
  const inner = await hash(by, join(padded.map((byte) => byte ^ 0x36), message));
  return digestOf(by, join(padded.map((byte) => byte ^ 0x5c), inner));
}

function check(key: HmacKey, algorithm: Hash, usage: string): void {
  if (nameOf(algorithm) !== 'HMAC' || !secrets.has(key)) throw failure('InvalidAccessError', 'key.algorithm does not match that of operation');
  if (!key.usages.includes(usage)) throw failure('InvalidAccessError', `key.usages does not permit this operation`);
}

export const subtle = {
  async digest(algorithm: Hash, data: Bytes): Promise<ArrayBuffer> {
    return digestOf(hashOf(algorithm).by, bytesOf(data));
  },

  async importKey(format: string, data: Bytes, algorithm: { name: string; hash?: Hash } | string, extractable: boolean, usages: readonly string[]): Promise<HmacKey> {
    if (format !== 'raw' || typeof algorithm === 'string' || nameOf(algorithm) !== 'HMAC' || !algorithm.hash) throw failure('NotSupportedError', 'A phone takes raw keys for HMAC only');
    const { hash: by } = algorithm;
    hashOf(by);
    const secret = bytesOf(data);
    if (!secret.length) throw failure('DataError', 'HMAC key data must not be empty');
    if (!usages.length || usages.some((one) => one !== 'sign' && one !== 'verify')) throw failure('SyntaxError', 'Cannot create a key using the specified key usages');
    const key: HmacKey = { type: 'secret', extractable, algorithm: { name: 'HMAC', hash: { name: nameOf(by) }, length: secret.length * 8 }, usages: [...usages] };
    secrets.set(key, secret);
    return key;
  },

  async sign(algorithm: Hash, key: HmacKey, data: Bytes): Promise<ArrayBuffer> {
    check(key, algorithm, 'sign');
    return hmac(key, data);
  },

  /** Every byte is compared, so that how long it takes tells nothing. */
  async verify(algorithm: Hash, key: HmacKey, signature: Bytes, data: Bytes): Promise<boolean> {
    check(key, algorithm, 'verify');
    const [given, own] = [bytesOf(signature), new Uint8Array(await hmac(key, data))];
    let differs = given.length ^ own.length;
    for (const [i, byte] of own.entries()) differs |= byte ^ (given[i] ?? 0);
    return differs === 0;
  },
};
