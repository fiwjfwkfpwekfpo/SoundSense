/* LRCLIB takes texts without an account: the sender finds a number whose SHA-256 with the given prefix is small enough. */
const K = new Int32Array(64), START = new Int32Array(8);
for (let found = 0, n = 2; found < 64; n++) {
  let prime = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
  if (!prime) continue;
  const fraction = (value: number) => ((value - Math.floor(value)) * 2 ** 32) | 0;
  if (found < 8) START[found] = fraction(Math.sqrt(n));
  K[found++] = fraction(Math.cbrt(n));
}
const W = new Int32Array(64);
/** SHA-256 of one prepared block, as words in `out`. */
function compress(block: Uint8Array, out: Int32Array) {
  for (let i = 0, at = 0; i < 16; i++, at += 4) W[i] = block[at]! << 24 | block[at + 1]! << 16 | block[at + 2]! << 8 | block[at + 3]!;
  for (let i = 16; i < 64; i++) {
    const x = W[i - 15]!, y = W[i - 2]!;
    W[i] = (W[i - 16]! + W[i - 7]! + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10)) | 0;
  }
  let a = START[0]!, b = START[1]!, c = START[2]!, d = START[3]!, e = START[4]!, f = START[5]!, g = START[6]!, h = START[7]!;
  for (let i = 0; i < 64; i++) {
    const t = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i]! + W[i]!) | 0;
    const u = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
    h = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
  }
  out[0] = a + START[0]!; out[1] = b + START[1]!; out[2] = c + START[2]!; out[3] = d + START[3]!; out[4] = e + START[4]!; out[5] = f + START[5]!; out[6] = g + START[6]!; out[7] = h + START[7]!;
}
/** Tries `from`, `from + step`, … up to `count` numbers; undefined when none of them fits. */
export function findNonce(prefix: string, target: string, from: number, step: number, count: number): number | undefined {
  const head = new TextEncoder().encode(prefix), limit = Array.from({ length: 8 }, (_, i) => parseInt(target.slice(i * 8, i * 8 + 8), 16)), out = new Int32Array(8);
  if (head.length > 39 || target.length !== 64 || limit.some(Number.isNaN)) throw new Error('Unknown challenge');
  const block = new Uint8Array(64); block.set(head);
  let digits = 0;
  for (let n = from, left = count; left > 0; left--, n += step) {
    const size = n < 10 ? 1 : Math.floor(Math.log10(n) + 1e-12) + 1;
    if (size !== digits) { digits = size; const length = head.length + size; block.fill(0, length); block[length] = 128; block[62] = length * 8 >> 8; block[63] = length * 8 & 255; }
    for (let at = head.length + size - 1, rest = n; at >= head.length; at--) { const next = Math.floor(rest / 10); block[at] = 48 + rest - next * 10; rest = next; }
    compress(block, out);
    for (let i = 0; ; i++) { if (i === 8) return n; const word = out[i]! >>> 0; if (word < limit[i]!) return n; if (word > limit[i]!) break; }
  }
  return undefined;
}
