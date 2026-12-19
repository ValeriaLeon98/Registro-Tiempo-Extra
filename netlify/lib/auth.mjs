// Autenticación: contraseñas con scrypt, sesión firmada con HMAC en cookie HttpOnly.
import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';
import { leer, actualizar, HttpError } from './store.mjs';

// Contraseña inicial: en Netlify puede definirse la variable CLAVE_INICIAL ANTES del primer uso para no depender de la del código.
export const CLAVE_INICIAL = String(globalThis.process?.env?.CLAVE_INICIAL || '').trim() || 'Noma27';
const DURACION_SESION_H = 12;
const MAX_INTENTOS = 5;
const BLOQUEO_MIN = 15;

export const USUARIOS_INICIALES = [
  { email: 'fcastro@gruponoma.com', nombre: 'Fabio Castro', rol: 'admin', grupos: [] },
  { email: 'fgutierrez@gruponoma.com', nombre: 'Fanny Gutiérrez', rol: 'admin', grupos: ['Turno A'] },
  { email: 'asalazar@gruponoma.com', nombre: 'Alejandra Salazar', rol: 'admin', grupos: [] },
  { email: 'gacuna@gruponoma.com', nombre: 'Graychel Acuña', rol: 'jefatura', grupos: ['Turno C'] },
  { email: 'bruiz@gruponoma.com', nombre: 'Betzabe Ruiz', rol: 'jefatura', grupos: ['Turno B'] },
  { email: 'vleon@gruponoma.com', nombre: 'V. León', rol: 'admin', grupos: [] },
];

export function hashClave(clave, sal = randomBytes(16).toString('hex')) {
  const h = scryptSync(String(clave), sal, 64).toString('hex');
  return { sal, hash: h };
}

export function verificarClave(clave, u) {
  if (!u?.hash || !u?.sal) return false;
  const h = scryptSync(String(clave), u.sal, 64);
  const esperado = Buffer.from(u.hash, 'hex');
  return esperado.length === h.length && timingSafeEqual(h, esperado);
}

export function claveTemporal() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const b = randomBytes(10);
  return Array.from(b, (x) => abc[x % abc.length]).join('');
}

export function validarClaveNueva(clave) {
  const c = String(clave || '');
  if (c.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (c.toLowerCase() === CLAVE_INICIAL.toLowerCase()) return 'No puede usar la contraseña inicial.';
  if (!/[A-Za-z]/.test(c) || !/\d/.test(c)) return 'Use letras y números.';
  return null;
}

// Todos los usuarios usan la misma contraseña inicial y no se les obliga a cambiarla (decisión del cliente).
const usuarioSemilla = (u) => ({ ...u, ...hashClave(CLAVE_INICIAL), activo: true, debeCambiar: false, sesionVersion: 1, creadoEn: new Date().toISOString() });
export function usuariosSemilla() {
  return { lista: USUARIOS_INICIALES.map(usuarioSemilla) };
}

// Agrega los usuarios iniciales que falten (p. ej. uno nuevo en USUARIOS_INICIALES) sin tocar a los existentes.
const necesitaMigrar = (d) => !d?.lista || USUARIOS_INICIALES.some((s) => !d.lista.some((u) => u.email === s.email)) || d.lista.some((u) => u.debeCambiar);
export async function obtenerUsuarios() {
  const d = await leer('usuarios', null);
  if (d && !necesitaMigrar(d)) return d;
  return actualizar('usuarios', (x) => {
    if (!x?.lista) return usuariosSemilla();
    if (!necesitaMigrar(x)) return undefined;
    for (const s of USUARIOS_INICIALES) if (!x.lista.some((u) => u.email === s.email)) x.lista.push(usuarioSemilla(s));
    for (const u of x.lista) u.debeCambiar = false;
    return x;
  }, null);
}

async function secreto() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const d = await leer('seguridad/secreto');
  if (d?.valor) return d.valor;
  const r = await actualizar('seguridad/secreto', (x) => (x?.valor ? undefined : { valor: randomBytes(32).toString('hex') }), null);
  return r.valor;
}

const b64 = (s) => Buffer.from(s).toString('base64url');

export async function crearToken(u) {
  const cuerpo = b64(JSON.stringify({ e: u.email, v: u.sesionVersion || 1, exp: Date.now() + DURACION_SESION_H * 3600e3 }));
  const firma = createHmac('sha256', await secreto()).update(cuerpo).digest('base64url');
  return `${cuerpo}.${firma}`;
}

export function cookieSesion(token, req) {
  const seguro = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  return `he_sesion=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DURACION_SESION_H * 3600}${seguro}`;
}
export function cookieBorrar() { return 'he_sesion=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'; }

function leerCookie(req, nombre) {
  const c = req.headers.get('cookie') || '';
  for (const p of c.split(';')) {
    const [k, ...v] = p.trim().split('=');
    if (k === nombre) return v.join('=');
  }
  return null;
}

export async function usuarioDeSesion(req) {
  const t = leerCookie(req, 'he_sesion');
  if (!t || !t.includes('.')) return null;
  const [cuerpo, firma] = t.split('.');
  const esperada = createHmac('sha256', await secreto()).update(cuerpo).digest('base64url');
  if (firma.length !== esperada.length || !timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  let datos;
  try { datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')); } catch { return null; }
  if (!datos.exp || datos.exp < Date.now()) return null;
  const usuarios = await obtenerUsuarios();
  const u = usuarios.lista.find((x) => x.email === datos.e);
  if (!u || !u.activo || (u.sesionVersion || 1) !== datos.v) return null;
  return u;
}

export function publico(u) {
  if (!u) return null;
  const { hash, sal, ...resto } = u;
  return resto;
}

export async function iniciarSesion(email, clave) {
  const e = String(email || '').trim().toLowerCase();
  const usuarios = await obtenerUsuarios();
  const u = usuarios.lista.find((x) => x.email === e);
  const intentos = (await leer('seguridad/intentos', {})) || {};
  const reg = intentos[e];
  if (reg?.hasta && reg.hasta > Date.now()) {
    const min = Math.ceil((reg.hasta - Date.now()) / 60000);
    throw new HttpError(429, `Demasiados intentos fallidos. Intente de nuevo en ${min} minuto(s).`);
  }
  if (!u || !u.activo || !verificarClave(clave, u)) {
    await actualizar('seguridad/intentos', (d) => {
      const r = d[e] && (!d[e].hasta || d[e].hasta < Date.now()) ? d[e] : { n: 0 };
      r.n = (r.n || 0) + 1; delete r.hasta;
      if (r.n >= MAX_INTENTOS) { r.hasta = Date.now() + BLOQUEO_MIN * 60000; r.n = 0; }
      d[e] = r; return d;
    }, {});
    throw new HttpError(401, 'Correo o contraseña incorrectos.');
  }
  if (reg) await actualizar('seguridad/intentos', (d) => { delete d[e]; return d; }, {});
  return u;
}

export function puedeVerGrupo(u, grupo) {
  return u.rol === 'admin' || (u.grupos || []).includes(grupo);
}
