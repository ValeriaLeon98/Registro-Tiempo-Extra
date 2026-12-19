// Servidor de la aplicación ejecutándose dentro del navegador (página de prueba).
// Usa el MISMO código de netlify/ (API, cálculo, Excel); solo cambia dónde se guardan los datos.
import api from '../netlify/functions/api.mjs';
import { actualizar, leer } from '../netlify/lib/store.mjs';
import { crearRegistro, accionRegistros } from '../netlify/lib/registros.mjs';
import { obtenerColaboradores, obtenerFeriados, hoyCR, ahoraISO } from '../netlify/lib/datos.mjs';
import { sumarDias, diaSemana, diffDias } from '../public/js/calc.js';

// Versión final (index.html sin página de prueba): arranca limpia, sin datos de ejemplo, y guarda con otro prefijo.
const FINAL = typeof __HE_FINAL__ !== 'undefined' && __HE_FINAL__ === true;

// ---------- almacenamiento: localStorage (o memoria si el navegador no lo permite) ----------
const PRE = FINAL ? 'he-horas-extra:' : 'he-prueba:';
const memoria = new Map();
let ls = null;
try { ls = window.localStorage; ls.setItem(PRE + 't', '1'); ls.removeItem(PRE + 't'); } catch { ls = null; }
const lget = (k) => (memoria.has(k) ? memoria.get(k) : ls ? ls.getItem(PRE + k) : null);
const lset = (k, v) => { memoria.set(k, v); if (ls) { try { ls.setItem(PRE + k, v); } catch { /* cuota llena: queda en memoria */ } } };
const ldel = (k) => { memoria.delete(k); if (ls) ls.removeItem(PRE + k); };
const huella = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16) + '-' + s.length; };

globalThis.__HE_STORE__ = {
  async getJSON(k) { const s = lget('j:' + k); return s === null ? null : { data: JSON.parse(s), etag: huella(s) }; },
  async setJSON(k, data, o = {}) {
    const actual = lget('j:' + k);
    if (o.onlyIfNew && actual !== null) return { modified: false };
    if (o.onlyIfMatch && (actual === null || huella(actual) !== o.onlyIfMatch)) return { modified: false };
    const s = JSON.stringify(data); lset('j:' + k, s); return { modified: true, etag: huella(s) };
  },
  async getBytes(k) { const s = lget('b:' + k); return s === null ? null : new Uint8Array(Buffer.from(s, 'base64')); },
  async setBytes(k, bytes) { lset('b:' + k, Buffer.from(bytes).toString('base64')); },
  async del(k) { ldel('j:' + k); ldel('b:' + k); },
};

// ---------- cookie de sesión (el navegador no deja leer Set-Cookie: se guarda aquí) ----------
const jar = { get: () => lget('cookie'), set: (v) => lset('cookie', v), borrar: () => ldel('cookie') };

class CabecerasPrueba {
  constructor(init = {}) { this.m = new Map(); for (const [k, v] of Object.entries(init || {})) this.m.set(k.toLowerCase(), String(v)); }
  get(k) { return this.m.has(k.toLowerCase()) ? this.m.get(k.toLowerCase()) : null; }
  set(k, v) { this.m.set(k.toLowerCase(), String(v)); }
  has(k) { return this.m.has(k.toLowerCase()); }
  forEach(fn) { this.m.forEach((v, k) => fn(v, k)); }
}

/** Llamada a la API desde la página (iframe). Devuelve {status, headers, body}. */
async function llamarApi(ruta, init = {}) {
  const url = new URL(ruta, 'https://prueba.local');
  const cab = { ...(init.headers || {}) };
  const c = jar.get(); if (c) cab.cookie = 'he_sesion=' + c;
  const req = { url: url.href, method: (init.method || 'GET').toUpperCase(), headers: new CabecerasPrueba(cab), text: async () => (typeof init.body === 'string' ? init.body : '') };
  const r = await api(req);
  const sc = r.headers.get('set-cookie');
  if (sc) { const v = /^he_sesion=([^;]*)/.exec(sc)?.[1]; if (!v || /Max-Age=0/i.test(sc)) jar.borrar(); else jar.set(v); }
  const headers = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  return { status: r.status, headers, body: r.cuerpo ?? null };
}

// ---------- datos de ejemplo ----------
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'];
const nombreCorte = (i, f) => `${Number(i.slice(8))} ${MESES[Number(i.slice(5, 7)) - 1]} – ${Number(f.slice(8))} ${MESES[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}`;
const ADMIN = { email: 'fcastro@gruponoma.com', nombre: 'Fabio Castro', rol: 'admin', grupos: ['Turno A'] };

async function sembrar() {
  if (FINAL) { await obtenerColaboradores(); await obtenerFeriados(); return { final: true }; } // igual que una instalación nueva
  if (await leer('prueba/sembrado')) return leer('prueba/sembrado');
  const hoy = hoyCR();
  // Mismo ciclo que la plantilla de Planillas: 14 días de lunes a domingo (23 nov – 6 dic 2026, 7 – 20 dic, …)
  const ANCLA = '2026-11-23';
  const iniB = sumarDias(ANCLA, Math.floor(diffDias(ANCLA, hoy) / 14) * 14); const finB = sumarDias(iniB, 13);
  const finA = sumarDias(iniB, -1); const iniA = sumarDias(finA, -13);
  const fechaActual = hoy > iniB ? sumarDias(hoy, -1) : null; // solicitud de ayer, si ayer ya era del corte actual
  const corte = (inicio, fin, envio, aprob, pago) => ({ id: `C-${inicio.replace(/-/g, '')}`, nombre: nombreCorte(inicio, fin), inicio, fin, limiteEnvio: envio, limiteAprobacion: aprob, fechaPago: pago, estado: 'abierto', creadoPor: ADMIN.email, creadoEn: ahoraISO() });
  const A = corte(iniA, finA, sumarDias(hoy, 1), sumarDias(hoy, 2), sumarDias(hoy, 5));
  const B = corte(iniB, finB, sumarDias(finB, 1), sumarDias(finB, 2), sumarDias(finB, 5));
  await actualizar('cortes', () => ({ lista: [A, B] }), { lista: [] });

  await obtenerColaboradores();
  const diaLibreAdelita = sumarDias(finA, -3);
  await actualizar('colaboradores', (d) => {
    for (const c of d.lista) {
      if (c.codigo === '112736') c.diaLibre = diaSemana(diaLibreAdelita);
      if (c.codigo === '112549') c.modalidad = 'semanal';
    }
    return d;
  });
  const feriados = await obtenerFeriados();
  const fer = feriados.find((f) => f.fecha >= iniA && f.fecha <= finA && f.fecha !== diaLibreAdelita);

  const M = 'Alta demanda de producción';
  const reg = (codigo, nombre, turno, fecha, hi, hf, entrada, salida, extra = {}) => ({ codigo, nombre, turno, fecha, horarioInicio: hi, horarioFin: hf, entrada, salida, motivoCategoria: M, motivo: 'Pedidos urgentes de lentes progresivos', ...extra });
  const aprobar = []; const rechazar = [];
  const crear = async (b, destino) => { try { const r = await crearRegistro(b); if (destino) destino.push({ id: r.id, corteId: r.corteId }); } catch (e) { console.warn('Ejemplo omitido:', e.message); } };
  // Corte anterior
  await crear(reg('112736', 'Adelita Sequeira Perez', 'Turno B', sumarDias(finA, -1), '14:00', '21:30', '14:00', '22:00'), aprobar);
  await crear(reg('112736', 'Adelita Sequeira Perez', 'Turno B', diaLibreAdelita, '14:00', '21:30', '14:00', '22:00', { declaradoDiaLibre: true, horasDiaLibreDeclaradas: 8, motivo: 'Cubrir incapacidad en su día libre' }), aprobar);
  await crear(reg('112609', 'Arelis Vega Mora', 'Turno B', sumarDias(finA, -1), '14:00', '21:30', '14:00', '21:30'), aprobar);
  await crear(reg('112609', 'Arelis Vega Mora', 'Turno B', sumarDias(finA, -6), '14:00', '21:30', '14:00', '23:00'), rechazar);
  await crear(reg('112549', 'Andrea Maria Ramirez Brenes', 'Turno C', sumarDias(finA, -2), '21:30', '03:30', '21:30', '06:00'), aprobar);
  await crear(reg('112549', 'Andrea Maria Ramirez Brenes', 'Turno C', sumarDias(finA, -4), '21:30', '03:30', '21:30', '06:00'), aprobar);
  await crear(reg('112705', 'Adriana Gabriela Barboza Aguilar', 'Turno A', sumarDias(finA, -5), '06:00', '14:00', '06:00', '16:00'), aprobar);
  if (fer) await crear(reg('112705', 'Adriana Gabriela Barboza Aguilar', 'Turno A', fer.fecha, '06:00', '14:00', '06:00', '15:00', { declaradoFeriado: true, horasFeriadoDeclaradas: 9, motivo: 'Inventario en feriado' }), aprobar);
  await crear(reg('120002', 'Alexander Mendez Aguero', 'Turno A', sumarDias(finA, -1), '06:00', '14:00', '04:00', '14:00'));
  await crear(reg('111568', 'Jose Angulo Lara', 'CEDIS', sumarDias(finA, -2), '09:00', '18:00', '09:00', '19:00'), aprobar);
  await crear(reg('112763', 'Alexandro Cardozo Molina', 'Turno C', sumarDias(finA, -3), '21:30', '03:30', '21:30', '06:00'), aprobar);
  // Corte actual
  if (fechaActual) {
    await crear(reg('112736', 'Adelita Sequeira Perez', 'Turno B', fechaActual, '14:00', '21:30', '14:00', '22:00'));
    await crear(reg('112705', 'Adriana Gabriela Barboza Aguilar', 'Turno A', fechaActual, '06:00', '14:00', '06:00', '19:00', { motivo: 'Inventario de fin de año' }));
    await crear(reg('112549', 'Andrea Maria Ramirez Brenes', 'Turno C', fechaActual, '21:30', '03:30', '21:30', '06:00'));
  }
  if (aprobar.length) await accionRegistros(ADMIN, aprobar, 'aprobar');
  if (rechazar.length) await accionRegistros(ADMIN, rechazar, 'rechazar', { motivo: 'No fue autorizado previamente por la jefatura' });
  const info = { hoy, anterior: A, actual: B, feriado: fer || null };
  await actualizar('prueba/sembrado', () => info, null);
  return info;
}

async function reiniciar() {
  const claves = [];
  if (ls) for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k.startsWith(PRE)) claves.push(k); }
  claves.forEach((k) => ls.removeItem(k)); memoria.clear();
  return sembrar();
}

window.__demoApi = llamarApi;
window.__demoReiniciar = reiniciar;
window.__demoListo = sembrar();
