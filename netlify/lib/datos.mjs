// Datos del dominio: configuración versionada, feriados, colaboradores, cortes y registros.
import { randomUUID } from 'node:crypto';
import { leer, actualizar, HttpError } from './store.mjs';
import {
  DEFAULT_PARAMS, calcularJornada, versionVigente, sumarDias, fechaValida, hhmmAMin, normalizarCodigo, diffDias, GRUPOS_BASE, nombreCoincide, MAX_DIAS_CORTE,
} from '../../public/js/calc.js';
import SEMILLA_COLABORADORES from './seed-colaboradores.mjs';

export const TZ_OFFSET_H = -6; // Costa Rica, sin horario de verano

// Reloj del sistema. Solo las pruebas automáticas lo fijan con la variable HE_AHORA (fecha y hora ISO); en producción es la hora real.
export function ahora() { const f = globalThis.process?.env?.HE_AHORA; return f ? new Date(f) : new Date(); }
export function ahoraISO() { return ahora().toISOString(); }
export function hoyCR(d = ahora()) { return new Date(d.getTime() + TZ_OFFSET_H * 3600e3).toISOString().slice(0, 10); }
/** Minutos transcurridos del día en Costa Rica (0–1439). */
export function minutosCR(d = ahora()) { const x = new Date(d.getTime() + TZ_OFFSET_H * 3600e3); return x.getUTCHours() * 60 + x.getUTCMinutes(); }
/** Instante (ms) en que termina la jornada de un registro. */
export function finDeJornada(r) {
  const iv = r.calc?.intervalo; if (!iv || !fechaValida(r.fecha)) return null;
  return Date.parse(r.fecha + 'T00:00:00Z') - TZ_OFFSET_H * 3600e3 + iv[1] * 60e3;
}

// ---------------- Configuración ----------------
export const FERIADOS_INICIALES = [
  { fecha: '2026-12-01', nombre: 'Abolición del Ejército', tipo: 'no_obligatorio' },
  { fecha: '2026-12-25', nombre: 'Navidad', tipo: 'obligatorio' },
  { fecha: '2027-01-01', nombre: 'Año Nuevo', tipo: 'obligatorio' },
  { fecha: '2027-03-25', nombre: 'Jueves Santo', tipo: 'obligatorio' },
  { fecha: '2027-03-26', nombre: 'Viernes Santo', tipo: 'obligatorio' },
  { fecha: '2027-04-11', nombre: 'Día de Juan Santamaría', tipo: 'obligatorio' },
  { fecha: '2027-05-01', nombre: 'Día Internacional del Trabajo', tipo: 'obligatorio' },
  { fecha: '2027-07-25', nombre: 'Anexión del Partido de Nicoya', tipo: 'obligatorio' },
  { fecha: '2027-08-02', nombre: 'Virgen de los Ángeles', tipo: 'no_obligatorio' },
  { fecha: '2027-08-15', nombre: 'Día de la Madre', tipo: 'obligatorio' },
  { fecha: '2027-08-31', nombre: 'Día de la Persona Negra y la Cultura Afrocostarricense', tipo: 'no_obligatorio' },
  { fecha: '2027-09-15', nombre: 'Día de la Independencia', tipo: 'obligatorio' },
  { fecha: '2027-12-01', nombre: 'Abolición del Ejército', tipo: 'no_obligatorio' },
  { fecha: '2027-12-25', nombre: 'Navidad', tipo: 'obligatorio' },
];

export async function obtenerConfig() {
  const d = await leer('config');
  if (d?.versiones?.length) return d;
  return actualizar('config', (x) => (x?.versiones?.length ? undefined : {
    versiones: [{ id: 'v1', vigenteDesde: '2026-01-01', params: structuredClone(DEFAULT_PARAMS), creadoPor: 'sistema', creadoEn: ahoraISO(), nota: 'Configuración inicial' }],
  }), null);
}

export function paramsPara(config, fecha) {
  const v = versionVigente(config.versiones, fecha);
  return { version: v, params: completarParams(v.params) };
}

// Garantiza que una versión vieja tenga todas las claves nuevas.
export function completarParams(p) {
  const base = structuredClone(DEFAULT_PARAMS);
  const r = { ...base, ...p };
  r.feriado = { ...base.feriado, ...(p.feriado || {}) };
  for (const k of Object.keys(base.feriado)) r.feriado[k] = { ...base.feriado[k], ...(p.feriado?.[k] || {}) };
  r.alertas = { ...base.alertas, ...(p.alertas || {}) };
  r.excel = { ...base.excel, ...(p.excel || {}) };
  r.horasFijas = { ...base.horasFijas, ...(p.horasFijas || {}) };
  r.grupos = {};
  const nombres = new Set([...Object.keys(p.grupos || {}), ...(p.grupos ? [] : Object.keys(base.grupos))]);
  for (const g of nombres) r.grupos[g] = { ...(base.grupos[g] || base.grupos['Turno A']), ...(p.grupos?.[g] || {}) };
  return r;
}

export async function obtenerFeriados() {
  const d = await leer('feriados');
  if (d?.lista) return d.lista;
  const r = await actualizar('feriados', (x) => (x?.lista ? undefined : { lista: FERIADOS_INICIALES }), null);
  return r.lista;
}

// ---------------- Colaboradores ----------------
export async function obtenerColaboradores() {
  const d = await leer('colaboradores');
  if (d?.lista) return d.lista;
  const cfg = await obtenerConfig();
  const p = completarParams(cfg.versiones[0].params);
  const r = await actualizar('colaboradores', (x) => (x?.lista ? undefined : {
    lista: SEMILLA_COLABORADORES.map((c) => {
      const h = (p.grupos[c.grupo]?.horarios?.[0] || '06:00-14:00').split('-');
      return {
        codigo: normalizarCodigo(c.codigo), nombre: c.nombre, grupo: c.grupo, modalidad: 'quincenal', diaLibre: null,
        horarioInicio: h[0], horarioFin: h[1], hoja: c.hoja || null, activo: true, origen: 'plantilla', actualizadoEn: ahoraISO(),
      };
    }),
  }), null);
  return r.lista;
}

export function validarColaborador(c, grupos) {
  const errores = [];
  if (!normalizarCodigo(c.codigo)) errores.push('Código requerido');
  if (!String(c.nombre || '').trim()) errores.push('Nombre requerido');
  if (!grupos.includes(c.grupo)) errores.push(`Grupo inválido: ${c.grupo}`);
  if (!['semanal', 'quincenal'].includes(c.modalidad)) errores.push('Modalidad debe ser semanal o quincenal');
  if (c.diaLibre !== null && c.diaLibre !== '' && !(Number(c.diaLibre) >= 0 && Number(c.diaLibre) <= 6)) errores.push('Día libre inválido');
  if (c.horarioInicio && isNaN(hhmmAMin(c.horarioInicio))) errores.push('Horario de inicio inválido');
  if (c.horarioFin && isNaN(hhmmAMin(c.horarioFin))) errores.push('Horario de fin inválido');
  return errores;
}

// ---------------- Cortes ----------------
export async function obtenerCortes() {
  return (await leer('cortes', { lista: [] })).lista || [];
}

export function validarCorte(c, lista, idPropio = null) {
  const e = [];
  for (const k of ['inicio', 'fin', 'limiteEnvio', 'limiteAprobacion', 'fechaPago']) if (!fechaValida(c[k])) e.push(`Fecha inválida: ${k}`);
  if (e.length) return e;
  if (c.fin < c.inicio) e.push('El fin debe ser posterior al inicio.');
  const dias = diffDias(c.inicio, c.fin) + 1;
  if (dias > MAX_DIAS_CORTE) e.push(`Un corte puede tener como máximo ${MAX_DIAS_CORTE} días.`);
  if (c.limiteEnvio < c.fin) e.push('El límite de envío no puede ser antes del fin del corte.');
  if (c.limiteAprobacion < c.limiteEnvio) e.push('El límite de aprobación no puede ser antes del límite de envío.');
  for (const o of lista) {
    if (o.id === idPropio) continue;
    if (!(c.fin < o.inicio || c.inicio > o.fin)) e.push(`Se traslapa con el corte ${o.nombre}.`);
  }
  return e;
}

export function corteDeFecha(cortes, fecha) {
  return cortes.find((c) => c.inicio <= fecha && fecha <= c.fin) || null;
}

/** Asigna un registro a un corte según su fecha trabajada y el momento de envío. */
export function asignarCorte(cortes, fecha, enviadoEn) {
  const hoy = hoyCR(new Date(enviadoEn));
  const c = corteDeFecha(cortes, fecha);
  if (!c) return { corteId: null, tardio: false, corteOriginalId: null };
  if (c.estado === 'abierto' && hoy <= c.limiteEnvio) return { corteId: c.id, tardio: false, corteOriginalId: c.id };
  const sig = cortes.filter((x) => x.estado === 'abierto' && x.inicio > c.fin).sort((a, b) => (a.inicio < b.inicio ? -1 : 1))[0];
  return { corteId: sig ? sig.id : null, tardio: true, corteOriginalId: c.id };
}

export const claveDoc = (corteId) => (corteId ? `reg/${corteId}` : 'reg/sin-corte');

export async function cargarRegistros(corteId) {
  return (await leer(claveDoc(corteId), { registros: [] })).registros || [];
}

export async function cargarVarios(corteIds) {
  const ids = [...new Set(corteIds)];
  const docs = await Promise.all(ids.map((id) => cargarRegistros(id)));
  return docs.flat();
}

export function corteEditable(cortes, corteId) {
  if (!corteId) return true;
  const c = cortes.find((x) => x.id === corteId);
  return !c || c.estado === 'abierto';
}

// ---------------- Cálculo de un registro ----------------
export function entradaCalculo(r, colab, feriados) {
  return {
    fecha: r.fecha, entrada: r.entrada, salida: r.salida, horarioInicio: r.horarioInicio, horarioFin: r.horarioFin,
    grupo: r.turno || r.grupo, modalidad: colab?.modalidad || r.modalidad || 'quincenal',
    diaLibre: colab ? colab.diaLibre : r.diaLibre, feriados,
    declaradoFeriado: r.declaradoFeriado, horasFeriadoDeclaradas: r.horasFeriadoDeclaradas,
    declaradoDiaLibre: r.declaradoDiaLibre, horasDiaLibreDeclaradas: r.horasDiaLibreDeclaradas,
    extrasDeclaradas: r.extrasDeclaradas,
  };
}

export function calcularRegistro(r, colab, feriados, config) {
  const { version, params } = paramsPara(config, r.fecha);
  const calc = calcularJornada(entradaCalculo(r, colab, feriados), params);
  return { calc, configVersionId: version.id, params };
}

function minutosAbs(r) {
  const base = diffDias('2020-01-01', r.fecha) * 1440;
  return [base + r.calc.intervalo[0], base + r.calc.intervalo[1]];
}

/** Devuelve un mensaje si el registro choca con otro del mismo colaborador. */
export function conflictoRegistro(nuevo, existentes) {
  const [a, b] = minutosAbs(nuevo);
  for (const r of existentes) {
    if (r.id === nuevo.id || r.codigo !== nuevo.codigo || r.estado === 'rechazada' || !r.calc?.intervalo) continue;
    if (r.fecha === nuevo.fecha && r.entrada === nuevo.entrada && r.salida === nuevo.salida) {
      return `Registro duplicado: ya existe la solicitud ${r.comprobante} para ${r.fecha} (${r.entrada}–${r.salida}).`;
    }
    const [c, d] = minutosAbs(r);
    if (a < d && c < b) return `El horario se traslapa con la solicitud ${r.comprobante} (${r.fecha} ${r.entrada}–${r.salida}).`;
  }
  return null;
}

export function idsCortesVecinos(cortes, fecha) {
  const ids = new Set([null]);
  for (const f of [sumarDias(fecha, -1), fecha, sumarDias(fecha, 1)]) { const c = corteDeFecha(cortes, f); if (c) ids.add(c.id); }
  for (const c of cortes) if (c.estado === 'abierto') ids.add(c.id);
  return [...ids];
}

// ---------------- Alertas entre registros ----------------
export function alertasCruzadas(registros, config, cortes, hoy = hoyCR(), colaboradores = null) {
  const porCodigoLista = colaboradores ? new Map(colaboradores.map((c) => [c.codigo, c])) : null;
  const porCodigo = new Map();
  for (const r of registros) {
    if (r.estado === 'rechazada') continue;
    if (!porCodigo.has(r.codigo)) porCodigo.set(r.codigo, []);
    porCodigo.get(r.codigo).push(r);
  }
  const res = new Map();
  for (const r of registros) {
    const { params } = paramsPara(config, r.fecha);
    const al = [];
    const propios = porCodigo.get(r.codigo) || [];
    const fechas = new Set(propios.map((x) => x.fecha));
    const nDesc = params.alertas.diasConsecutivosSinDescanso || 7;
    let seguidos = true;
    for (let i = 0; i < nDesc; i++) if (!fechas.has(sumarDias(r.fecha, -i))) { seguidos = false; break; }
    if (seguidos) al.push({ codigo: 'SIN_DESCANSO', nivel: 'rojo', mensaje: `Tiene registros ${nDesc} días seguidos hasta ${r.fecha}: falta de día de descanso.` });
    if (r.calc?.categoria === 'DIA_LIBRE') al.push({ codigo: 'TRABAJO_DIA_LIBRE', nivel: 'amarillo', mensaje: 'Trabajó su día de descanso (art. 152).' });
    const ventana = params.alertas.ventanaFrecuentesDias || 7;
    const desde = sumarDias(r.fecha, -(ventana - 1));
    const diasExtra = new Set(propios.filter((x) => x.fecha >= desde && x.fecha <= r.fecha && (x.calc?.extras || 0) > 0).map((x) => x.fecha));
    if (diasExtra.size >= (params.alertas.umbralFrecuentes || 5)) {
      al.push({ codigo: 'EXTRAS_FRECUENTES', nivel: 'amarillo', mensaje: `${diasExtra.size} días con extras en ${ventana} días: las extras deben ser ocasionales (art. 140).` });
    }
    const fin = finDeJornada(r); const env = Date.parse(r.enviadoEn || '');
    if (r.origen === 'formulario' && fin && env < fin - 30 * 60e3) {
      const hora = new Date(env + TZ_OFFSET_H * 3600e3).toISOString().slice(11, 16);
      al.push({ codigo: 'REGISTRO_ANTICIPADO', nivel: 'amarillo', mensaje: `Se registró a las ${hora}, antes de la hora de salida (${r.salida}). Confirme que esas horas sí se trabajaron.` });
    }
    const nPost = params.alertas.diasRegistroPosterior ?? 3;
    const diasDespues = fin && env ? Math.floor((env - fin) / 864e5) : 0;
    if (r.origen === 'formulario' && nPost > 0 && diasDespues >= nPost) {
      al.push({ codigo: 'REGISTRO_POSTERIOR', nivel: 'amarillo', mensaje: `Se registró ${diasDespues} días después de terminar la jornada. Confirme que esas horas sí se trabajaron.` });
    }
    if (r.tardio) al.push({ codigo: 'TARDIO', nivel: 'amarillo', mensaje: `Envío tardío: pertenece al corte ${r.corteOriginalId || 'sin definir'} y se pagará en este corte conservando su fecha real.` });
    const c = cortes.find((x) => x.id === r.corteId);
    if (r.estado === 'pendiente' && c && hoy > c.limiteAprobacion) al.push({ codigo: 'FUERA_PLAZO_APROBACION', nivel: 'amarillo', mensaje: `Venció el plazo de aprobación (${c.limiteAprobacion}).` });
    if (porCodigoLista && r.estado !== 'rechazada') {
      const c = porCodigoLista.get(r.codigo);
      if (!c) al.push({ codigo: 'CODIGO_NUEVO', nivel: 'rojo', mensaje: `El código ${r.codigo} no está en la lista de colaboradores. Verifique que esté bien escrito y agréguelo en Colaboradores; si se aprueba así, sale en el Excel con el nombre escrito.` });
      else if (c.activo === false) al.push({ codigo: 'COLABORADOR_INACTIVO', nivel: 'rojo', mensaje: `El código ${r.codigo} corresponde a un colaborador inactivo (${c.nombre}).` });
      else if (r.nombreIngresado && !nombreCoincide(r.nombreIngresado, c.nombre)) al.push({ codigo: 'NOMBRE_DISTINTO', nivel: 'amarillo', mensaje: `Escribió "${r.nombreIngresado}"; en la lista el código ${r.codigo} es de ${c.nombre}. Confirme que el código sea el correcto.` });
    }
    if (!r.corteId) al.push({ codigo: 'SIN_CORTE', nivel: 'amarillo', mensaje: 'No hay un corte abierto para esta fecha: se asignará al crear el corte.' });
    res.set(r.id, al);
  }
  return res;
}

// ---------------- Comprobante y bitácora ----------------
export async function siguienteComprobante() {
  const anio = hoyCR().slice(0, 4);
  const d = await actualizar(`contador/${anio}`, (x) => ({ n: (x?.n || 0) + 1 }), null);
  return `HE-${anio}-${String(d.n).padStart(5, '0')}`;
}

export async function bitacora(usuario, accion, detalle) {
  const mes = hoyCR().slice(0, 7);
  try {
    await actualizar(`bitacora/${mes}`, (d) => {
      d.lista.push({ en: ahoraISO(), por: usuario?.email || usuario || 'sistema', accion, detalle });
      return d;
    }, { lista: [] });
  } catch { /* la bitácora no debe bloquear la operación */ }
}

export function nuevoId() { return randomUUID(); }

export function gruposDe(config) {
  const v = config.versiones[config.versiones.length - 1];
  return Object.keys(completarParams(v.params).grupos);
}

export { HttpError, GRUPOS_BASE };
