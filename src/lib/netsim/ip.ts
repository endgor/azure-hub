/**
 * Minimal IPv4/CIDR helpers for the network simulator.
 * All values are unsigned 32-bit integers.
 */

export interface Cidr {
  /** Network address (host bits cleared). */
  base: number;
  prefix: number;
  /** Original text, normalised. */
  text: string;
}

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function parseIp(value: string): number | null {
  const match = IPV4_RE.exec(value.trim());
  if (!match) return null;
  let result = 0;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(match[i]);
    if (octet > 255) return null;
    result = result * 256 + octet;
  }
  return result >>> 0;
}

export function formatIp(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

export function maskOf(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

/** Parses `a.b.c.d/n`. A bare IP is treated as /32. Host bits are cleared. */
export function parseCidr(value: string): Cidr | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const [ipPart, prefixPart, ...rest] = trimmed.split('/');
  if (rest.length > 0) return null;
  const ip = parseIp(ipPart);
  if (ip === null) return null;
  let prefix = 32;
  if (prefixPart !== undefined) {
    if (!/^\d{1,2}$/.test(prefixPart)) return null;
    prefix = Number(prefixPart);
    if (prefix > 32) return null;
  }
  const base = (ip & maskOf(prefix)) >>> 0;
  return { base, prefix, text: `${formatIp(base)}/${prefix}` };
}

/** True when the CIDR text has host bits set (e.g. 10.0.0.1/24). */
export function hasHostBits(value: string): boolean {
  const [ipPart] = value.trim().split('/');
  const ip = parseIp(ipPart);
  const cidr = parseCidr(value);
  return ip !== null && cidr !== null && ip !== cidr.base;
}

export function cidrContainsIp(cidr: Cidr, ip: number): boolean {
  return ((ip & maskOf(cidr.prefix)) >>> 0) === cidr.base;
}

export function cidrContainsCidr(outer: Cidr, inner: Cidr): boolean {
  return inner.prefix >= outer.prefix && cidrContainsIp(outer, inner.base);
}

export function cidrsOverlap(a: Cidr, b: Cidr): boolean {
  return cidrContainsCidr(a, b) || cidrContainsCidr(b, a);
}

export function cidrSize(cidr: Cidr): number {
  return 2 ** (32 - cidr.prefix);
}

export function cidrLast(cidr: Cidr): number {
  return (cidr.base + cidrSize(cidr) - 1) >>> 0;
}

const PRIVATE_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'].map(
  (text) => parseCidr(text) as Cidr
);

/** RFC1918 + RFC6598 (shared address space), which Azure treats as private. */
export function isPrivateIp(ip: number): boolean {
  return PRIVATE_RANGES.some((range) => cidrContainsIp(range, ip));
}

/**
 * Azure reserves the first four addresses and the last address of every subnet.
 * Returns the first usable host address, or null for subnets too small to host anything.
 */
export function firstUsableAzureIp(cidr: Cidr): number | null {
  if (cidr.prefix > 29) return null;
  return (cidr.base + 4) >>> 0;
}

export function isReservedAzureIp(cidr: Cidr, ip: number): boolean {
  const offset = ip - cidr.base;
  return offset < 4 || ip === cidrLast(cidr);
}

/** Picks the next free usable IP in a subnet, skipping `taken`. */
export function nextFreeIp(cidr: Cidr, taken: Iterable<number>): number | null {
  const first = firstUsableAzureIp(cidr);
  if (first === null) return null;
  const used = new Set(taken);
  const last = cidrLast(cidr) - 1;
  for (let ip = first; ip <= last; ip++) {
    if (!used.has(ip >>> 0)) return ip >>> 0;
  }
  return null;
}
