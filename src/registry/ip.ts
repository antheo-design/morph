import { isIP } from 'node:net';

/**
 * Where an address points, for the registry fetcher's SSRF guard (v0.3 Milestone B): `public` may be fetched,
 * `loopback` only with the test-only allow-loopback option, `blocked` never. An IPv6 address that carries an IPv4
 * address (IPv4-mapped `::ffff:a.b.c.d`, IPv4-compatible `::a.b.c.d`, NAT64 `64:ff9b::/96` and `64:ff9b:1::/48`, 6to4
 * `2002::/16`) is judged by the IPv4 address it carries.
 */
export type AddressKind = { kind: 'public' } | { kind: 'loopback' } | { kind: 'blocked'; reason: string };

const V4_BLOCKED: [string, number, string][] = [
  ['0.0.0.0', 8, 'unspecified or "this network" (0.0.0.0/8)'],
  ['10.0.0.0', 8, 'private (10.0.0.0/8)'],
  ['100.64.0.0', 10, 'shared carrier-grade NAT (100.64.0.0/10)'],
  ['169.254.0.0', 16, 'link-local, cloud metadata (169.254.0.0/16)'],
  ['172.16.0.0', 12, 'private (172.16.0.0/12)'],
  ['192.0.0.0', 24, 'IETF protocol assignments (192.0.0.0/24)'],
  ['192.0.2.0', 24, 'documentation (192.0.2.0/24)'],
  ['192.88.99.0', 24, '6to4 relay anycast (192.88.99.0/24)'],
  ['192.168.0.0', 16, 'private (192.168.0.0/16)'],
  ['198.18.0.0', 15, 'benchmarking (198.18.0.0/15)'],
  ['198.51.100.0', 24, 'documentation (198.51.100.0/24)'],
  ['203.0.113.0', 24, 'documentation (203.0.113.0/24)'],
  ['224.0.0.0', 4, 'multicast (224.0.0.0/4)'],
  ['240.0.0.0', 4, 'reserved or broadcast (240.0.0.0/4)'],
];

function v4ToInt(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inV4(ip: number, base: string, bits: number): boolean {
  const b = v4ToInt(base) ?? 0;
  const size = 2 ** (32 - bits);
  return Math.floor(ip / size) === Math.floor(b / size);
}

function classifyV4(address: string): AddressKind {
  const ip = v4ToInt(address);
  if (ip === null) return { kind: 'blocked', reason: `"${address}" is not an IPv4 address` };
  if (inV4(ip, '127.0.0.0', 8)) return { kind: 'loopback' };
  for (const [base, bits, reason] of V4_BLOCKED) if (inV4(ip, base, bits)) return { kind: 'blocked', reason };
  return { kind: 'public' };
}

/** The eight 16-bit groups of an IPv6 address (an embedded IPv4 tail is read too), or null. */
export function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  if (text.includes('%')) return null;
  // an IPv4 tail (`::ffff:127.0.0.1`) becomes its two hex groups (`::ffff:7f00:1`)
  const lastColon = text.lastIndexOf(':');
  const last = text.slice(lastColon + 1);
  if (last.includes('.')) {
    const v4 = v4ToInt(last);
    if (v4 === null) return null;
    text = `${text.slice(0, lastColon + 1)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const read = (s: string): number[] | null => {
    if (!s) return [];
    const out: number[] = [];
    for (const g of s.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = read(halves[0] ?? '');
  const rest = halves.length === 2 ? read(halves[1] ?? '') : [];
  if (!head || !rest) return null;
  const known = head.length + rest.length;
  if (halves.length === 1) {
    if (known !== 8) return null;
    return head;
  }
  if (known > 7) return null;
  return [...head, ...new Array<number>(8 - known).fill(0), ...rest];
}

const v4Of = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

function classifyV6(address: string): AddressKind {
  if (address.includes('%')) return { kind: 'blocked', reason: 'an IPv6 address with a zone (link-scoped)' };
  const g = ipv6Groups(address);
  if (!g) return { kind: 'blocked', reason: `"${address}" is not an IPv6 address` };
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const zeroTo = (n: number): boolean => g.slice(0, n).every((x) => x === 0);
  if (zeroTo(8)) return { kind: 'blocked', reason: 'unspecified (::)' };
  if (zeroTo(7) && g7 === 1) return { kind: 'loopback' };
  // an IPv4 address carried in IPv6: judged as that IPv4 address
  const carried = (v4: string, form: string): AddressKind => {
    const inner = classifyV4(v4);
    return inner.kind === 'blocked' ? { kind: 'blocked', reason: `${form} of ${v4}: ${inner.reason}` } : inner;
  };
  if (zeroTo(5) && g5 === 0xffff) return carried(v4Of(g6, g7), 'IPv4-mapped IPv6');
  if (zeroTo(6)) return carried(v4Of(g6, g7), 'IPv4-compatible IPv6');
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return carried(v4Of(g6, g7), 'NAT64 (64:ff9b::/96)');
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 1) return { kind: 'blocked', reason: 'local-use NAT64 (64:ff9b:1::/48)' };
  if (g0 === 0x2002) return carried(v4Of(g1, g2), '6to4 (2002::/16)');
  if (g0 === 0x2001 && g1 === 0) return { kind: 'blocked', reason: 'Teredo tunnel (2001::/32)' };
  if (g0 === 0x2001 && g1 === 0xdb8) return { kind: 'blocked', reason: 'documentation (2001:db8::/32)' };
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x10) return { kind: 'blocked', reason: 'ORCHID (2001:10::/28)' };
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x20) return { kind: 'blocked', reason: 'ORCHIDv2 (2001:20::/28)' };
  if (g0 === 0x100 && g1 === 0 && g2 === 0 && g3 === 0) return { kind: 'blocked', reason: 'discard-only (100::/64)' };
  if ((g0 & 0xfff0) === 0x3ff0 && g0 <= 0x3fff) return { kind: 'blocked', reason: 'documentation (3fff::/20)' };
  if ((g0 & 0xfe00) === 0xfc00) return { kind: 'blocked', reason: 'unique-local (fc00::/7)' };
  if ((g0 & 0xffc0) === 0xfe80) return { kind: 'blocked', reason: 'link-local (fe80::/10)' };
  if ((g0 & 0xffc0) === 0xfec0) return { kind: 'blocked', reason: 'site-local (fec0::/10)' };
  if ((g0 & 0xff00) === 0xff00) return { kind: 'blocked', reason: 'multicast (ff00::/8)' };
  // only global unicast (2000::/3) is public
  if ((g0 & 0xe000) !== 0x2000) return { kind: 'blocked', reason: 'outside global unicast (2000::/3)' };
  return { kind: 'public' };
}

/** Classifies an IP address (IPv4 dotted, or IPv6 with or without brackets); anything else is `blocked`. */
export function classifyAddress(address: string): AddressKind {
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const family = isIP(bare.split('%')[0] ?? '');
  if (family === 4) return classifyV4(bare);
  if (family === 6) return classifyV6(bare);
  return { kind: 'blocked', reason: `"${address.slice(0, 64)}" is not an IP address` };
}
