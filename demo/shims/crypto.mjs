// Reemplazo mínimo de node:crypto para la página de prueba (SHA-1, SHA-256, HMAC, aleatorios).
// La "scrypt" de aquí es una derivación simple: suficiente para probar, NO para producción.
import { Buffer } from './buffer.mjs';

const ror = (x, n) => (x >>> n) | (x << (32 - n));
const enc = new TextEncoder();
const aBytes = (d) => (typeof d === 'string' ? enc.encode(d) : new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d));
const unir = (partes) => { const n = partes.reduce((s, p) => s + p.length, 0); const o = new Uint8Array(n); let i = 0; for (const p of partes) { o.set(p, i); i += p.length; } return o; };

function relleno(bytes) {
  const l = bytes.length; const p = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  p.set(bytes); p[l] = 0x80;
  const dv = new DataView(p.buffer); const bits = l * 8;
  dv.setUint32(p.length - 4, bits >>> 0); dv.setUint32(p.length - 8, Math.floor(bits / 2 ** 32));
  return { p, dv };
}
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256(bytes) {
  const { p, dv } = relleno(bytes);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let i = 0; i < p.length; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4);
    for (let t = 16; t < 64; t++) {
      const s0 = ror(w[t - 15], 7) ^ ror(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = ror(w[t - 2], 17) ^ ror(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let t = 0; t < 64; t++) {
      const t1 = (k + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K256[t] + w[t]) | 0;
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  }
  const o = new Uint8Array(32); const odv = new DataView(o.buffer); h.forEach((x, i) => odv.setUint32(i * 4, x)); return o;
}
export function sha1(bytes) {
  const { p, dv } = relleno(bytes);
  const h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const w = new Uint32Array(80);
  for (let i = 0; i < p.length; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4);
    for (let t = 16; t < 80; t++) w[t] = ror(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 31);
    let [a, b, c, d, e] = h;
    for (let t = 0; t < 80; t++) {
      const [f, k] = t < 20 ? [(b & c) | (~b & d), 0x5a827999] : t < 40 ? [b ^ c ^ d, 0x6ed9eba1] : t < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const tmp = (ror(a, 27) + f + e + k + w[t]) | 0;
      e = d; d = c; c = ror(b, 2); b = a; a = tmp;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e;
  }
  const o = new Uint8Array(20); const odv = new DataView(o.buffer); h.forEach((x, i) => odv.setUint32(i * 4, x)); return o;
}
const ALG = { sha256, sha1 };
const salida = (bytes, codif) => (codif ? Buffer.from(bytes).toString(codif) : Buffer.from(bytes));

export function createHash(alg) {
  const f = ALG[alg]; const partes = [];
  return { update(d) { partes.push(aBytes(d)); return this; }, digest(codif) { return salida(f(unir(partes)), codif); } };
}
export function createHmac(alg, clave) {
  const f = ALG[alg]; let k = aBytes(clave); if (k.length > 64) k = f(k);
  const kp = new Uint8Array(64); kp.set(k);
  const ipad = kp.map((x) => x ^ 0x36); const opad = kp.map((x) => x ^ 0x5c); const partes = [];
  return { update(d) { partes.push(aBytes(d)); return this; }, digest(codif) { return salida(f(unir([opad, f(unir([ipad, ...partes]))])), codif); } };
}
export function randomBytes(n) { return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n))); }
export function scryptSync(clave, sal, largo) {
  let h = sha256(enc.encode(`${sal}\u0000${clave}`));
  for (let i = 0; i < 500; i++) h = sha256(unir([h, enc.encode(String(clave))]));
  const partes = []; for (let i = 0; partes.length * 32 < largo; i++) partes.push(sha256(unir([h, new Uint8Array([i])])));
  return Buffer.from(unir(partes).slice(0, largo));
}
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let r = 0; for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i]; return r === 0;
}
export function randomUUID() {
  if (globalThis.crypto.randomUUID) { try { return globalThis.crypto.randomUUID(); } catch { /* sin contexto seguro */ } }
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export default { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual, randomUUID };
