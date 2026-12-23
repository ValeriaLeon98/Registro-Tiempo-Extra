// Reglas de negocio sobre los registros de horas extra.
import { createHash } from 'node:crypto';
import { actualizar, HttpError } from './store.mjs';
import { nombreArchivo } from './excel.mjs';
import {
  obtenerConfig, obtenerFeriados, obtenerColaboradores, obtenerCortes, asignarCorte, claveDoc, cargarVarios, cargarRegistros,
  calcularRegistro, conflictoRegistro, idsCortesVecinos, siguienteComprobante, nuevoId, ahoraISO, hoyCR, corteEditable,
  completarParams, bitacora, paramsPara, ahora,
} from './datos.mjs';
import { fechaValida, hhmmAMin, normalizarCodigo, FRACCIONES, diffDias } from '../../public/js/calc.js';
import { puedeVerGrupo } from './auth.mjs';

const CAMPOS_EDITABLES = ['fecha', 'turno', 'horarioInicio', 'horarioFin', 'entrada', 'salida', 'motivoCategoria', 'motivo',
  'declaradoFeriado', 'horasFeriadoDeclaradas', 'declaradoDiaLibre', 'horasDiaLibreDeclaradas', 'extrasDeclaradas', 'bono'];

const esFraccion = (v) => FRACCIONES.some((f) => Math.abs(f - Number(v)) < 1e-9);
const bool = (v) => v === true || v === 'true' || v === 'si' || v === 'sí' || v === 1 || v === '1';

export function limpiarEntrada(b, grupos) {
  const e = [];
  const r = {
    codigo: normalizarCodigo(b.codigo),
    nombreIngresado: String(b.nombre || '').trim().slice(0, 120),
    turno: String(b.turno || '').trim(),
    fecha: String(b.fecha || '').trim(),
    horarioInicio: String(b.horarioInicio || '').trim(),
    horarioFin: String(b.horarioFin || '').trim(),
    entrada: String(b.entrada || '').trim(),
    salida: String(b.salida || '').trim(),
    motivoCategoria: String(b.motivoCategoria || '').trim().slice(0, 80),
    motivo: String(b.motivo || '').trim().slice(0, 500),
    declaradoFeriado: bool(b.declaradoFeriado),
    horasFeriadoDeclaradas: bool(b.declaradoFeriado) ? Number(b.horasFeriadoDeclaradas) : null,
    declaradoDiaLibre: bool(b.declaradoDiaLibre),
    horasDiaLibreDeclaradas: bool(b.declaradoDiaLibre) ? Number(b.horasDiaLibreDeclaradas) : null,
    extrasDeclaradas: b.extrasDeclaradas === '' || b.extrasDeclaradas == null ? null : Number(b.extrasDeclaradas),
    bono: bool(b.bono?.tiene ?? b.tieneBono)
      ? { tiene: true, tipo: String(b.bono?.tipo ?? b.bonoTipo ?? '').trim().slice(0, 80), detalle: String(b.bono?.detalle ?? b.bonoDetalle ?? '').trim().slice(0, 200), monto: Number(b.bono?.monto ?? b.bonoMonto) }
      : { tiene: false },
  };
  if (!r.codigo) e.push('El código de colaborador es obligatorio.');
  if (!r.nombreIngresado) e.push('El nombre completo es obligatorio.');
  else if (r.nombreIngresado.split(/\s+/).length < 2) e.push('Escriba su nombre completo: nombre y apellidos.');
  if (!grupos.includes(r.turno)) e.push('Seleccione un turno válido.');
  if (!fechaValida(r.fecha)) e.push('La fecha de inicio de la jornada es inválida.');
  else {
    if (r.fecha > hoyCR()) e.push('La fecha no puede ser futura.');
    if (diffDias(r.fecha, hoyCR()) > 120) e.push('La fecha tiene más de 120 días: contacte a su jefatura.');
  }
  // En día libre no se usa horario asignado (todas las horas cuentan como día libre; la jefatura aprueba o rechaza).
  if (r.declaradoDiaLibre) { r.horarioInicio = ''; r.horarioFin = ''; }
  for (const k of r.declaradoDiaLibre ? ['entrada', 'salida'] : ['horarioInicio', 'horarioFin', 'entrada', 'salida']) if (isNaN(hhmmAMin(r[k]))) e.push(`Hora inválida en ${k === 'horarioInicio' ? 'inicio del horario asignado' : k === 'horarioFin' ? 'fin del horario asignado' : k === 'entrada' ? 'hora real de entrada' : 'hora real de salida'}.`);
  if (r.motivo.length < 5) e.push('El motivo de la hora extra es obligatorio (mínimo 5 caracteres).');
  // Las horas en feriado y en día libre se calculan con la entrada y la salida; si llegan declaradas, deben ser fracción de 0,25.
  for (const k of ['horasFeriadoDeclaradas', 'horasDiaLibreDeclaradas']) {
    if (r[k] !== null && (b[k] === '' || b[k] == null)) r[k] = null;
    if (r[k] !== null && !esFraccion(r[k])) e.push('Las horas declaradas en feriado o día libre deben ser una fracción de 0,25.');
  }
  if (r.extrasDeclaradas !== null && !(r.extrasDeclaradas === 0 || esFraccion(r.extrasDeclaradas))) e.push('Las horas extra declaradas deben ser una fracción de 0,25.');
  if (r.bono.tiene) {
    if (!r.bono.tipo) e.push('Indique el tipo de bono.');
    if (!(r.bono.monto >= 0) || r.bono.monto > 10000000) e.push('Indique un monto de bono válido en colones.');
  }
  return { r, errores: e };
}

async function contexto() {
  const [config, feriados, colaboradores, cortes] = await Promise.all([obtenerConfig(), obtenerFeriados(), obtenerColaboradores(), obtenerCortes()]);
  const grupos = [...new Set(config.versiones.flatMap((v) => Object.keys(completarParams(v.params).grupos)))];
  return { config, feriados, colaboradores, cortes, grupos };
}

/** Busca un colaborador por código para sugerir turno y horario en el formulario. No devuelve el nombre. */
export async function buscarColaboradorPublico(codigo) {
  const colaboradores = await obtenerColaboradores();
  return colaboradores.find((x) => x.activo !== false && x.codigo === normalizarCodigo(codigo)) || null;
}

/** Normaliza un número de solicitud: "he-2026-14", "HE 2026 00014" o "14" (año en curso) → HE-2026-00014. */
export function normalizarSolicitud(v) {
  const t = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let m = /^(?:HE)?(20\d{2})(\d{1,5})$/.exec(t);
  if (m) return `HE-${m[1]}-${m[2].padStart(5, '0')}`;
  m = /^(?:HE)?(\d{1,5})$/.exec(t);
  return m ? `HE-${hoyCR().slice(0, 4)}-${m[1].padStart(5, '0')}` : null;
}

/** Nombre para mostrar en la consulta pública: primer nombre e iniciales (no expone el nombre completo de nadie). */
export function nombreCorto(nombre) {
  const p = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '';
  const primero = p[0].charAt(0).toUpperCase() + p[0].slice(1).toLowerCase();
  return [primero, ...p.slice(1).map((x) => x.charAt(0).toUpperCase() + '.')].join(' ');
}

/** Límite de consultas públicas por conexión (protege contra recorrer códigos uno tras otro). */
export async function limitarConsultas(ip, max = 100, ventanaMin = 10) {
  const k = createHash('sha256').update(String(ip || 'sin-ip')).digest('hex').slice(0, 16);
  const w = Math.floor(ahora().getTime() / (ventanaMin * 60e3));
  let n = 0;
  await actualizar('seguridad/consultas', (d) => {
    for (const [x, v] of Object.entries(d)) if (v.w !== w) delete d[x];
    const v = d[k] || { w, n: 0 }; v.n += 1; d[k] = v; n = v.n; return d;
  }, {});
  if (n > max) throw new HttpError(429, 'Demasiadas consultas seguidas desde esta conexión. Intente de nuevo en unos minutos.');
}

/**
 * Consulta pública: con solo el código del colaborador, TODAS sus solicitudes (aprobadas, en validación y no aprobadas),
 * agrupadas por corte (el más reciente primero), con día, horario registrado, horas y estado.
 * `totales` suma solo lo aprobado (lo que se paga); `totalesValidacion` suma lo que sigue en validación.
 */
export async function consultarSolicitudes(codigo) {
  const c = normalizarCodigo(codigo);
  if (!c) throw new HttpError(400, 'Escriba su código de colaborador.');
  const [cortes, colaboradores] = await Promise.all([obtenerCortes(), obtenerColaboradores()]);
  const suyos = (await cargarVarios([null, ...cortes.map((x) => x.id)])).filter((r) => r.codigo === c);
  const colab = colaboradores.find((x) => x.codigo === c);
  if (!colab && !suyos.length) throw new HttpError(404, 'No encontramos ese código de colaborador. Revíselo e intente de nuevo.');
  const sumar = (lista) => {
    const t = { extras: 0, diaLibre: 0, feriado: 0, extrasFeriado: 0, nocturnas: 0 };
    for (const r of lista) {
      const h = r.horas;
      t.extras += (h.extras || 0) + (h.extrasDiaLibre || 0); t.diaLibre += h.diaLibre || 0; t.feriado += h.feriado || 0;
      t.extrasFeriado += h.extrasFeriado || 0; t.nocturnas += h.nocturnas || 0;
    }
    for (const k of Object.keys(t)) t[k] = Math.round(t[k] * 100) / 100;
    return t;
  };
  const de = (lista, estado) => lista.filter((x) => x.estado === estado);
  const porCorte = new Map();
  for (const r of suyos) {
    const h = r.calc?.horas || {};
    const item = {
      solicitud: r.comprobante, estado: r.estado, fecha: r.fecha, entrada: r.entrada, salida: r.salida, turno: r.turno, motivo: r.motivoCategoria || '',
      tipoJornada: r.calc?.tipoJornada, categoria: r.calc?.categoria, horasTrabajadas: r.calc?.horasTrabajadas ?? null,
      enviadoEn: r.enviadoEn || null, aprobadoEn: r.aprobadoEn || null, tardio: !!r.tardio, corregido: !!r.corregido,
      ...(r.estado === 'rechazada' ? { motivoRechazo: r.motivoRechazo || '' } : {}),
      horas: { extras: h.extras || 0, extrasDiaLibre: h.extrasDiaLibre || 0, diaLibre: h.diaLibre || 0, feriado: h.feriado || 0, extrasFeriado: h.extrasFeriado || 0, nocturnas: h.nocturnas || 0 },
    };
    if (!porCorte.has(r.corteId || '')) porCorte.set(r.corteId || '', []);
    porCorte.get(r.corteId || '').push(item);
  }
  const grupos = [...porCorte].map(([id, lista]) => {
    const k = cortes.find((x) => x.id === id);
    lista.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : (b.entrada || '').localeCompare(a.entrada || '')));
    return {
      corte: k ? { nombre: k.nombre, inicio: k.inicio, fin: k.fin, fechaPago: k.fechaPago, estado: k.estado, archivo: nombreArchivo(k, 'final') } : null,
      registros: lista, totales: sumar(de(lista, 'aprobada')), totalesValidacion: sumar(de(lista, 'pendiente')),
    };
  }).sort((a, b) => ((b.corte?.fin || '9999') > (a.corte?.fin || '9999') ? 1 : -1));
  const todos = grupos.flatMap((g) => g.registros);
  return {
    codigo: c, nombre: nombreCorto(colab?.nombre || suyos[0]?.nombre),
    cortes: grupos, solicitudes: todos.length,
    totales: sumar(de(todos, 'aprobada')), totalesValidacion: sumar(de(todos, 'pendiente')),
    aprobadas: de(todos, 'aprobada').length, enValidacion: de(todos, 'pendiente').length, rechazadas: de(todos, 'rechazada').length,
  };
}
/** Nombre anterior, se conserva por compatibilidad. */
export const consultarHorasAprobadas = consultarSolicitudes;

/**
 * Crea un registro (formulario público o jefatura). La fecha es abierta: el colaborador elige el día que trabajó
 * (no puede ser futura ni de más de 120 días). Si registra varios días después, la jefatura ve la alerta REGISTRO_POSTERIOR.
 * @param {object} opciones usuario: jefatura o administración que registra.
 */
export async function crearRegistro(body, { usuario = null } = {}) {
  const ctx = await contexto();
  const { r, errores } = limpiarEntrada(body, ctx.grupos);
  if (errores.length) throw new HttpError(400, errores[0], { errores });
  // Formulario abierto: el código y el nombre no se bloquean. Si el código está en la lista, manda la lista (grupo, modalidad,
  // día libre y nombre oficial para el Excel); si no está o el nombre no coincide, la jefatura ve una alerta al revisar.
  const colab = ctx.colaboradores.find((x) => x.activo !== false && x.codigo === r.codigo) || null;
  const grupo = colab?.grupo || r.turno;
  if (usuario && !puedeVerGrupo(usuario, grupo) && !puedeVerGrupo(usuario, r.turno)) {
    throw new HttpError(403, 'Solo puede registrar colaboradores de su área.');
  }
  const reg = {
    id: nuevoId(), estado: 'pendiente', ...r,
    nombre: colab ? colab.nombre : r.nombreIngresado, grupo, modalidad: colab?.modalidad || 'quincenal', diaLibre: colab ? colab.diaLibre : null,
    origen: usuario ? 'jefatura' : 'formulario', registradoPor: usuario?.email || null, enviadoEn: ahoraISO(),
    historial: [],
  };
  const { calc, configVersionId } = calcularRegistro(reg, colab, ctx.feriados, ctx.config);
  if (!calc.ok) throw new HttpError(400, calc.errores[0], { errores: calc.errores });
  if (calc.bloqueo) throw new HttpError(400, calc.bloqueo);
  reg.calc = calc; reg.configVersionId = configVersionId;
  Object.assign(reg, asignarCorte(ctx.cortes, reg.fecha, reg.enviadoEn));

  const existentes = await cargarVarios([...idsCortesVecinos(ctx.cortes, reg.fecha), reg.corteId]);
  const choque = conflictoRegistro(reg, existentes);
  if (choque) throw new HttpError(409, choque);

  reg.comprobante = await siguienteComprobante();
  reg.historial.push({ en: reg.enviadoEn, por: usuario?.email || `colaborador ${reg.codigo}`, accion: 'creado', detalle: reg.tardio ? 'Envío tardío' : '' });
  await actualizar(claveDoc(reg.corteId), (d) => {
    const ch = conflictoRegistro(reg, d.registros);
    if (ch) throw new HttpError(409, ch);
    d.registros.push(reg);
    return d;
  }, { registros: [] });
  return reg;
}

function verificarPermisoAccion(u, r, accion, params) {
  if (u.rol === 'admin') return;
  if (accion === 'revertir' || accion === 'corregir') throw new HttpError(403, 'Solo un administrador puede hacer esta acción.');
  if (!params.jefaturasPuedenAprobar) throw new HttpError(403, 'La aprobación está reservada a administradores.');
  if (!puedeVerGrupo(u, r.grupo) && !puedeVerGrupo(u, r.turno)) throw new HttpError(403, `No tiene acceso al grupo ${r.grupo}.`);
  if (accion === 'aprobar' && r.calc?.exceso12) throw new HttpError(403, `${r.comprobante}: supera 12 h y solo un administrador puede aprobarlo con justificación.`);
}

/** Aprobar / rechazar / revertir uno o varios registros. items: [{id, corteId}] */
export async function accionRegistros(u, items, accion, { motivo = '', justificacion = '' } = {}) {
  if (!['aprobar', 'rechazar', 'revertir'].includes(accion)) throw new HttpError(400, 'Acción inválida.');
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Seleccione al menos un registro.');
  if ((accion === 'rechazar' || accion === 'revertir') && String(motivo).trim().length < 5) throw new HttpError(400, 'Indique el motivo (mínimo 5 caracteres).');
  const ctx = await contexto();
  const porDoc = new Map();
  for (const it of items) {
    const k = it.corteId || null;
    if (!corteEditable(ctx.cortes, k)) throw new HttpError(409, 'El corte está cerrado: sus registros no se pueden modificar.');
    if (!porDoc.has(k)) porDoc.set(k, new Set());
    porDoc.get(k).add(it.id);
  }
  const resultado = { procesados: 0, omitidos: [] };
  for (const [corteId, ids] of porDoc) {
    await actualizar(claveDoc(corteId), (d) => {
      for (const r of d.registros) {
        if (!ids.has(r.id)) continue;
        const { params } = paramsPara(ctx.config, r.fecha);
        verificarPermisoAccion(u, r, accion, params);
        const en = ahoraISO();
        if (accion === 'aprobar') {
          if (r.estado === 'aprobada') { resultado.omitidos.push(`${r.comprobante}: ya estaba aprobado`); continue; }
          if (r.calc?.exceso12) {
            const j = String(justificacion || '').trim();
            if (j.length < 10) throw new HttpError(400, `${r.comprobante} supera 12 h: escriba la justificación del administrador (mínimo 10 caracteres).`);
            r.justificacion12 = { texto: j, por: u.email, en };
          }
          r.estado = 'aprobada'; r.aprobadoPor = u.email; r.aprobadoEn = en; delete r.motivoRechazo;
          r.historial.push({ en, por: u.email, accion: 'aprobado', detalle: r.justificacion12?.en === en ? `Justificación >12 h: ${r.justificacion12.texto}` : '' });
        } else if (accion === 'rechazar') {
          if (r.estado === 'rechazada') { resultado.omitidos.push(`${r.comprobante}: ya estaba rechazado`); continue; }
          if (r.estado === 'aprobada' && u.rol !== 'admin') throw new HttpError(403, `${r.comprobante} ya está aprobado: solo un administrador puede revertirlo.`);
          r.estado = 'rechazada'; r.rechazadoPor = u.email; r.rechazadoEn = en; r.motivoRechazo = String(motivo).trim();
          r.historial.push({ en, por: u.email, accion: 'rechazado', detalle: r.motivoRechazo });
        } else {
          if (r.estado === 'pendiente') { resultado.omitidos.push(`${r.comprobante}: ya estaba en validación`); continue; }
          const antes = r.estado;
          r.estado = 'pendiente';
          r.historial.push({ en, por: u.email, accion: `reversión (${antes} → pendiente)`, detalle: String(motivo).trim() });
          delete r.aprobadoPor; delete r.aprobadoEn; delete r.rechazadoPor; delete r.rechazadoEn; delete r.motivoRechazo; delete r.justificacion12;
        }
        resultado.procesados++;
      }
      return d;
    }, { registros: [] });
  }
  await bitacora(u, `registros:${accion}`, { items: items.length, procesados: resultado.procesados, motivo });
  return resultado;
}

async function moverRegistro(r, desde, hacia) {
  await actualizar(claveDoc(hacia), (d) => {
    if (d.registros.some((x) => x.id === r.id)) return undefined;
    d.registros.push(r); return d;
  }, { registros: [] });
  await actualizar(claveDoc(desde), (d) => {
    const n = d.registros.length;
    d.registros = d.registros.filter((x) => x.id !== r.id);
    return d.registros.length === n ? undefined : d;
  }, { registros: [] });
}

/** Corrección administrativa: guarda el valor original y el historial. */
export async function corregirRegistro(u, id, corteId, cambios, motivo) {
  if (u.rol !== 'admin') throw new HttpError(403, 'Solo un administrador puede corregir registros.');
  if (String(motivo || '').trim().length < 5) throw new HttpError(400, 'Indique el motivo de la corrección.');
  const ctx = await contexto();
  if (!corteEditable(ctx.cortes, corteId)) throw new HttpError(409, 'El corte está cerrado: no se puede corregir.');
  const actuales = await cargarRegistros(corteId);
  const r0 = actuales.find((x) => x.id === id);
  if (!r0) throw new HttpError(404, 'Registro no encontrado.');
  const base = { ...r0, nombre: r0.nombreIngresado };
  for (const k of CAMPOS_EDITABLES) if (k in cambios) base[k] = cambios[k];
  if ('bono' in cambios) base.tieneBono = cambios.bono?.tiene;
  const { r: limpio, errores } = limpiarEntrada({ ...base, nombre: r0.nombre }, ctx.grupos);
  if (errores.length) throw new HttpError(400, errores[0], { errores });
  const colab = ctx.colaboradores.find((x) => x.codigo === r0.codigo);
  const nuevo = structuredClone(r0);
  const diffs = {};
  for (const k of CAMPOS_EDITABLES) {
    if (JSON.stringify(r0[k]) !== JSON.stringify(limpio[k])) { diffs[k] = [r0[k], limpio[k]]; nuevo[k] = limpio[k]; }
  }
  if (!Object.keys(diffs).length) throw new HttpError(400, 'No hay cambios que guardar.');
  const { calc, configVersionId } = calcularRegistro(nuevo, colab, ctx.feriados, ctx.config);
  if (!calc.ok) throw new HttpError(400, calc.errores[0]);
  if (calc.bloqueo) throw new HttpError(400, calc.bloqueo);
  if (!nuevo.original) {
    nuevo.original = { ...Object.fromEntries(CAMPOS_EDITABLES.map((k) => [k, r0[k]])), calc: { horas: r0.calc.horas, ordinarias: r0.calc.ordinarias, extras: r0.calc.extras, tipoJornada: r0.calc.tipoJornada } };
  }
  nuevo.calc = calc; nuevo.configVersionId = configVersionId;
  nuevo.corregido = true;
  const en = ahoraISO();
  if (calc.exceso12 && nuevo.estado === 'aprobada' && !nuevo.justificacion12) {
    nuevo.estado = 'pendiente';
    nuevo.historial.push({ en, por: u.email, accion: 'vuelve a pendiente', detalle: 'La corrección supera 12 h y requiere justificación.' });
  }
  nuevo.historial.push({ en, por: u.email, accion: 'corregido', detalle: String(motivo).trim(), cambios: diffs });
  let destino = corteId;
  if (diffs.fecha) Object.assign(nuevo, asignarCorte(ctx.cortes, nuevo.fecha, nuevo.enviadoEn)), destino = nuevo.corteId;
  if (!corteEditable(ctx.cortes, destino)) throw new HttpError(409, 'La nueva fecha cae en un corte cerrado sin corte abierto posterior.');
  const existentes = await cargarVarios([...idsCortesVecinos(ctx.cortes, nuevo.fecha), destino]);
  const choque = conflictoRegistro(nuevo, existentes);
  if (choque) throw new HttpError(409, choque);
  if (destino === corteId) {
    await actualizar(claveDoc(corteId), (d) => {
      const i = d.registros.findIndex((x) => x.id === id);
      if (i < 0) throw new HttpError(404, 'Registro no encontrado.');
      d.registros[i] = nuevo; return d;
    }, { registros: [] });
  } else {
    await moverRegistro(nuevo, corteId, destino);
  }
  await bitacora(u, 'registro:corregir', { comprobante: nuevo.comprobante, cambios: Object.keys(diffs) });
  return nuevo;
}

/** Cierra un corte: los pendientes pasan como tardíos al siguiente corte abierto. */
export async function cerrarCorte(u, id) {
  if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
  const cortes = await obtenerCortes();
  const c = cortes.find((x) => x.id === id);
  if (!c) throw new HttpError(404, 'Corte no encontrado.');
  if (c.estado === 'cerrado') throw new HttpError(409, 'El corte ya está cerrado.');
  const regs = await cargarRegistros(id);
  const pendientes = regs.filter((r) => r.estado === 'pendiente');
  const sig = cortes.filter((x) => x.estado === 'abierto' && x.inicio > c.fin).sort((a, b) => (a.inicio < b.inicio ? -1 : 1))[0];
  if (pendientes.length && !sig) throw new HttpError(409, `Hay ${pendientes.length} registro(s) pendiente(s). Cree el siguiente corte para trasladarlos como tardíos, o apruebe o rechace esos registros antes de cerrar.`);
  for (const r of pendientes) {
    const m = structuredClone(r);
    m.corteId = sig.id; m.tardio = true; m.corteOriginalId = m.corteOriginalId || id;
    m.historial.push({ en: ahoraISO(), por: u.email, accion: 'trasladado', detalle: `Pendiente al cierre del corte ${c.nombre}: pasa a ${sig.nombre} como tardío.` });
    await moverRegistro(m, id, sig.id);
  }
  await actualizar('cortes', (d) => {
    const x = d.lista.find((y) => y.id === id);
    if (!x || x.estado === 'cerrado') return undefined;
    x.estado = 'cerrado'; x.cerradoPor = u.email; x.cerradoEn = ahoraISO();
    return d;
  }, { lista: [] });
  await bitacora(u, 'corte:cerrar', { id, trasladados: pendientes.length });
  return { trasladados: pendientes.length, destino: sig?.nombre || null };
}

/** Fuera de rango: tras cambiar el inicio o el fin de un corte, sus solicitudes con fecha fuera de las nuevas fechas
 * salen a "sin corte" (reasignarSinCorte las lleva luego al corte abierto que cubra su fecha, si existe).
 * Las tardías que vinieron de un corte anterior ya cerrado se quedan: su fecha nunca estuvo en este corte. */
export const fueraDeRango = (c, r) => (r.fecha < c.inicio || r.fecha > c.fin) && !(r.tardio && r.corteOriginalId && r.corteOriginalId !== c.id);

export async function sacarFueraDeRango(c) {
  const regs = await cargarRegistros(c.id);
  let n = 0;
  for (const r of regs) {
    if (!fueraDeRango(c, r)) continue;
    const m = { ...structuredClone(r), corteId: null, tardio: false, corteOriginalId: null };
    m.historial.push({ en: ahoraISO(), por: 'sistema', accion: 'fuera del corte', detalle: `${c.id}: la fecha ya no entra en ${c.inicio} – ${c.fin}` });
    await moverRegistro(m, c.id, null);
    n++;
  }
  return n;
}

/** Reasigna los registros que no tenían corte (se llama al crear o editar cortes). */
export async function reasignarSinCorte() {
  const cortes = await obtenerCortes();
  const regs = await cargarRegistros(null);
  let n = 0;
  for (const r of regs) {
    const a = asignarCorte(cortes, r.fecha, r.enviadoEn);
    if (!a.corteId) continue;
    const m = { ...structuredClone(r), ...a };
    m.historial.push({ en: ahoraISO(), por: 'sistema', accion: 'asignado a corte', detalle: a.corteId + (a.tardio ? ' (tardío)' : '') });
    await moverRegistro(m, null, a.corteId);
    n++;
  }
  return n;
}

/** Recalcula los pendientes de cortes abiertos con la configuración y datos actuales. */
export async function recalcularPendientes(u, desde = '0000-01-01') {
  const ctx = await contexto();
  const docs = [null, ...ctx.cortes.filter((c) => c.estado === 'abierto').map((c) => c.id)];
  let n = 0;
  for (const corteId of docs) {
    await actualizar(claveDoc(corteId), (d) => {
      let cambio = false;
      for (const r of d.registros) {
        if (r.estado !== 'pendiente' || r.fecha < desde) continue;
        const colab = ctx.colaboradores.find((x) => x.codigo === r.codigo);
        const { calc, configVersionId } = calcularRegistro(r, colab, ctx.feriados, ctx.config);
        if (!calc.ok) continue;
        if (JSON.stringify(calc) !== JSON.stringify(r.calc) || configVersionId !== r.configVersionId) {
          r.calc = calc; r.configVersionId = configVersionId;
          if (colab) { r.modalidad = colab.modalidad; r.diaLibre = colab.diaLibre; r.grupo = colab.grupo; }
          r.historial.push({ en: ahoraISO(), por: u?.email || 'sistema', accion: 'recalculado', detalle: `Configuración ${configVersionId}` });
          cambio = true; n++;
        }
      }
      return cambio ? d : undefined;
    }, { registros: [] });
  }
  return n;
}
