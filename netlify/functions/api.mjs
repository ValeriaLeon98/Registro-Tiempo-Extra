// API de Control de Horas Extra — Netlify Functions v2 (ruta /api/*).
import { HttpError, leer, actualizar, store } from '../lib/store.mjs';
import {
  iniciarSesion, crearToken, cookieSesion, cookieBorrar, usuarioDeSesion, publico, obtenerUsuarios, hashClave, validarClaveNueva,
  verificarClave, CLAVE_INICIAL, puedeVerGrupo,
} from '../lib/auth.mjs';
import {
  obtenerConfig, obtenerFeriados, obtenerColaboradores, obtenerCortes, validarCorte, cargarVarios, alertasCruzadas, hoyCR, ahoraISO,
  completarParams, validarColaborador, bitacora, paramsPara, claveDoc, cargarRegistros,
} from '../lib/datos.mjs';
import {
  crearRegistro, accionRegistros, corregirRegistro, cerrarCorte, reasignarSinCorte, sacarFueraDeRango, fueraDeRango, recalcularPendientes, buscarColaboradorPublico, consultarSolicitudes, limitarConsultas,
} from '../lib/registros.mjs';
import { generarExcel, nombreArchivo } from '../lib/excel.mjs';
import { correoConfigurado, enviarResumenDiario, construirResumenes } from '../lib/correo.mjs';
import PLANTILLA_BASE from '../lib/plantilla-base.mjs';
import { normalizarCodigo, normalizarTexto, fechaValida, DIAS_SEMANA, HOJAS_EXCEL, hhmmAMin, diffDias } from '../../public/js/calc.js';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

async function cuerpo(req) {
  const t = await req.text();
  if (t.length > 8 * 1024 * 1024) throw new HttpError(413, 'Solicitud demasiado grande.');
  if (!t) return {};
  try { return JSON.parse(t); } catch { throw new HttpError(400, 'JSON inválido.'); }
}

async function requiereUsuario(req, { admin = false } = {}) {
  const u = await usuarioDeSesion(req);
  if (!u) throw new HttpError(401, 'Sesión vencida. Ingrese de nuevo.');
  if (admin && u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
  return u;
}

async function gruposTodos(config) {
  return [...new Set(config.versiones.flatMap((v) => Object.keys(completarParams(v.params).grupos)))];
}

async function plantillaActual() {
  const st = await store();
  const subida = await st.getBytes('plantilla/actual');
  return subida || Uint8Array.from(Buffer.from(PLANTILLA_BASE, 'base64'));
}

function filtrarVisibles(u, regs) {
  return u.rol === 'admin' ? regs : regs.filter((r) => puedeVerGrupo(u, r.grupo) || puedeVerGrupo(u, r.turno));
}

function nombreCorte(inicio, fin) {
  const m = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'];
  const f = (d) => `${Number(d.slice(8, 10))} ${m[Number(d.slice(5, 7)) - 1]}`;
  return `${f(inicio)} – ${f(fin)} ${fin.slice(0, 4)}`;
}

// ---------- importación de colaboradores (texto pegado desde Excel o CSV) ----------
function parsearDiaLibre(v) {
  const t = normalizarTexto(v);
  if (!t || /SIN|VARIABLE|ROTA/.test(t)) return null;
  if (/^[0-6]$/.test(t)) return Number(t);
  const i = DIAS_SEMANA.findIndex((d) => normalizarTexto(d).startsWith(t.slice(0, 3)));
  return i >= 0 ? i : undefined;
}
function parsearImportacion(texto, grupos) {
  const lineas = String(texto || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lineas.length) throw new HttpError(400, 'No hay datos para importar.');
  const sep = lineas[0].includes('\t') ? '\t' : (lineas[0].split(';').length > lineas[0].split(',').length ? ';' : ',');
  const enc = lineas[0].split(sep).map((h) => normalizarTexto(h));
  const idx = (re) => enc.findIndex((h) => re.test(h));
  const ic = idx(/^COD/); const inom = idx(/^NOMBRE|COLABORADOR/); const ig = idx(/^GRUPO|AREA|TURNO/); const im = idx(/^MODALIDAD|PAGO/);
  const id = idx(/LIBRE|DESCANSO/); const ihi = idx(/INICIO|ENTRADA/); const ihf = idx(/FIN|SALIDA/); const ih = idx(/^HOJA/);
  if (ic < 0 || inom < 0 || ig < 0) throw new HttpError(400, 'La primera fila debe tener encabezados: Código, Nombre, Grupo (y opcional Modalidad, Día libre, Horario inicio, Horario fin, Hoja).');
  const errores = []; const lista = [];
  lineas.slice(1).forEach((l, n) => {
    const c = l.split(sep).map((x) => x.trim().replace(/^"|"$/g, ''));
    const grupoTxt = normalizarTexto(c[ig]);
    const grupo = grupos.find((g) => normalizarTexto(g) === grupoTxt) || c[ig];
    const mod = normalizarTexto(c[im] || 'QUINCENAL');
    const dl = id >= 0 ? parsearDiaLibre(c[id]) : null;
    const col = {
      codigo: normalizarCodigo(c[ic]), nombre: String(c[inom] || '').replace(/\s+/g, ' ').trim(), grupo,
      modalidad: /SEMANAL/.test(mod) && !/COMERCIAL/.test(mod) ? 'semanal' : 'quincenal',
      diaLibre: dl === undefined ? null : dl, horarioInicio: ihi >= 0 ? c[ihi] : '', horarioFin: ihf >= 0 ? c[ihf] : '',
      hoja: ih >= 0 && HOJAS_EXCEL.includes(normalizarTexto(c[ih])) ? normalizarTexto(c[ih]) : null,
    };
    if (dl === undefined) errores.push(`Fila ${n + 2}: día libre no reconocido "${c[id]}"`);
    const e = validarColaborador(col, grupos);
    if (e.length) errores.push(`Fila ${n + 2}: ${e.join(', ')}`); else lista.push(col);
  });
  return { lista, errores };
}

function validarParams(p) {
  const e = [];
  const num = ['maxDiurna', 'maxMixta', 'maxNocturna', 'semanalDiurna', 'semanalMixta', 'semanalNocturna', 'umbralNocturnaHoras', 'acumDiurna', 'acumMixta', 'acumSemanal', 'maxTotalDia', 'factorExtra', 'factorDiaLibre', 'factorExtraDiaLibre'];
  for (const k of num) if (!(Number(p[k]) > 0 && Number(p[k]) <= 100)) e.push(`Valor inválido en ${k}`);
  for (const k of ['maxDiurna', 'maxMixta', 'maxNocturna', 'acumDiurna', 'acumMixta', 'maxTotalDia', 'umbralNocturnaHoras']) if ((Number(p[k]) * 4) % 1) e.push(`${k} debe ser múltiplo de 0,25`);
  if (isNaN(hhmmAMin(p.franjaDiurnaInicio)) || isNaN(hhmmAMin(p.franjaDiurnaFin))) e.push('Franja diurna inválida');
  if (!['cercano', 'arriba', 'abajo'].includes(p.redondeo)) e.push('Redondeo inválido');
  if (!['real', 'asignado'].includes(p.clasificarPor)) e.push('Clasificación inválida');
  for (const [k, f] of Object.entries(p.feriado || {})) {
    if (!(Number(f.adicional) >= 0) || !(Number(f.extra) > 0)) e.push(`Factores de feriado inválidos (${k})`);
    if (!['EXTRAS', 'EXTRAS_FERIADO'].includes(f.columnaExtras)) e.push(`Columna de extras de feriado inválida (${k})`);
  }
  for (const [g, d] of Object.entries(p.grupos || {})) {
    if (!HOJAS_EXCEL.includes(d.hoja)) e.push(`Hoja inválida para ${g}`);
    if (!d.continua && !(Number(d.comidaMin) >= 0 && Number(d.comidaMin) <= 180)) e.push(`Minutos de comida inválidos para ${g}`);
    for (const h of d.horarios || []) if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(h)) e.push(`Horario inválido "${h}" en ${g}`);
  }
  for (const k of ['feriado', 'diaLibre']) {
    const v = Number(p.horasFijas?.[k] ?? 8);
    if (!(v >= 0 && v <= 12) || (v * 4) % 1) e.push(`Horas fijas de ${k === 'feriado' ? 'feriado' : 'día libre'}: entre 0 y 12, múltiplo de 0,25`);
  }
  if (!Object.keys(p.grupos || {}).length) e.push('Debe existir al menos un grupo');
  return e;
}

// ---------------- rutas ----------------
async function manejar(req, ip = '') {
  const url = new URL(req.url);
  const ruta = url.pathname.replace(/^\/(\.netlify\/functions\/api|api)\/?/, '').replace(/\/$/, '');
  const seg = ruta.split('/').filter(Boolean).map(decodeURIComponent);
  const m = req.method;
  const es = (metodo, patron) => {
    if (metodo !== m) return null;
    const p = patron.split('/').filter(Boolean);
    if (p.length !== seg.length) return null;
    const params = {};
    for (let i = 0; i < p.length; i++) {
      if (p[i].startsWith(':')) params[p[i].slice(1)] = seg[i];
      else if (p[i] !== seg[i]) return null;
    }
    return params;
  };
  let pr;

  // ----- públicas -----
  if (es('GET', 'public/config')) {
    const [config, feriados] = await Promise.all([obtenerConfig(), obtenerFeriados()]);
    const vig = paramsPara(config, hoyCR());
    return json({
      hoy: hoyCR(), ahora: ahoraISO(), // el formulario usa la hora del servidor para sugerir la fecha y no permitir fechas futuras
      grupos: Object.fromEntries(Object.entries(vig.params.grupos).map(([g, d]) => [g, { horarios: d.horarios || [] }])),
      motivos: vig.params.motivos,
      versiones: config.versiones.map((v) => ({ id: v.id, vigenteDesde: v.vigenteDesde, creadoEn: v.creadoEn, params: completarParams(v.params) })),
      feriados,
    });
  }
  if (es('POST', 'public/colaborador')) { // sugiere turno, horario y día libre por código (sin devolver el nombre)
    const b = await cuerpo(req);
    const c = await buscarColaboradorPublico(b.codigo);
    return json(c ? { encontrado: true, grupo: c.grupo, modalidad: c.modalidad, diaLibre: c.diaLibre, horarioInicio: c.horarioInicio, horarioFin: c.horarioFin } : { encontrado: false });
  }
  if (es('POST', 'public/consulta')) { // solo con el código: todas sus solicitudes por corte, con estado
    const b = await cuerpo(req);
    await limitarConsultas(ip);
    return json({ ok: true, ...(await consultarSolicitudes(b.codigo)) });
  }
  if (es('POST', 'public/registro')) {
    const b = await cuerpo(req);
    const r = await crearRegistro(b);
    return json({ ok: true, comprobante: r.comprobante, solicitud: r.comprobante, fecha: r.fecha, nombre: r.nombre, calc: r.calc, tardio: r.tardio, corteId: r.corteId });
  }

  // ----- sesión -----
  if (es('POST', 'login')) {
    const b = await cuerpo(req);
    const u = await iniciarSesion(b.email, b.clave);
    return json({ ok: true, usuario: publico(u) }, 200, { 'set-cookie': cookieSesion(await crearToken(u), req) });
  }
  if (es('POST', 'logout')) return json({ ok: true }, 200, { 'set-cookie': cookieBorrar() });
  if (es('GET', 'yo')) {
    const u = await usuarioDeSesion(req);
    if (!u) return json({ usuario: null });
    return json({ usuario: publico(u) });
  }
  if (es('POST', 'clave')) {
    const u = await requiereUsuario(req);
    const b = await cuerpo(req);
    if (!verificarClave(b.actual, u)) throw new HttpError(400, 'La contraseña actual no es correcta.');
    const err = validarClaveNueva(b.nueva);
    if (err) throw new HttpError(400, err);
    let actualizado;
    await actualizar('usuarios', (d) => {
      const x = d.lista.find((y) => y.email === u.email);
      Object.assign(x, hashClave(b.nueva), { debeCambiar: false, sesionVersion: (x.sesionVersion || 1) + 1, claveCambiadaEn: ahoraISO() });
      actualizado = x; return d;
    });
    await bitacora(u, 'usuario:cambiar-clave', {});
    return json({ ok: true, usuario: publico(actualizado) }, 200, { 'set-cookie': cookieSesion(await crearToken(actualizado), req) });
  }

  // ----- a partir de aquí requiere sesión -----
  const u = await requiereUsuario(req);

  if (es('GET', 'base')) {
    const [config, feriados, colaboradores, cortes] = await Promise.all([obtenerConfig(), obtenerFeriados(), obtenerColaboradores(), obtenerCortes()]);
    const grupos = await gruposTodos(config);
    const colabs = u.rol === 'admin' ? colaboradores : colaboradores.filter((c) => puedeVerGrupo(u, c.grupo));
    const res = { yo: publico(u), hoy: hoyCR(), config: { versiones: config.versiones.map((v) => ({ ...v, params: completarParams(v.params) })) }, feriados, cortes, colaboradores: colabs, grupos, correoConfigurado: correoConfigurado() };
    if (u.rol === 'admin') {
      res.usuarios = (await obtenerUsuarios()).lista.map(publico);
      res.plantillaPropia = !!(await (await store()).getBytes('plantilla/actual'));
    }
    return json(res);
  }

  if (es('GET', 'registros')) {
    const corte = url.searchParams.get('corte') || 'abiertos';
    const [cortes, config, colaboradores] = await Promise.all([obtenerCortes(), obtenerConfig(), obtenerColaboradores()]);
    let ids;
    if (corte === 'abiertos') ids = [null, ...cortes.filter((c) => c.estado === 'abierto').map((c) => c.id)];
    else if (corte === 'sin-corte') ids = [null];
    else ids = [corte];
    // contexto para alertas (corte anterior)
    const ctxIds = new Set(ids);
    for (const id of ids) {
      const c = cortes.find((x) => x.id === id);
      if (c) { const prev = cortes.filter((x) => x.fin < c.inicio).sort((a, b) => (a.fin < b.fin ? 1 : -1))[0]; if (prev) ctxIds.add(prev.id); }
    }
    const todos = await cargarVarios([...ctxIds]);
    const alertas = alertasCruzadas(todos, config, cortes, hoyCR(), colaboradores);
    const idsSet = new Set(ids.map((x) => x ?? null));
    const regs = filtrarVisibles(u, todos.filter((r) => idsSet.has(r.corteId ?? null)))
      .map((r) => ({ ...r, alertasTodas: [...(r.calc.alertas || []), ...(alertas.get(r.id) || [])] }));
    return json({ registros: regs });
  }
  if (es('POST', 'registros')) {
    const b = await cuerpo(req);
    const r = await crearRegistro(b, { usuario: u });
    return json({ ok: true, registro: r });
  }
  if (es('POST', 'registros/accion')) {
    const b = await cuerpo(req);
    return json(await accionRegistros(u, b.items, b.accion, { motivo: b.motivo, justificacion: b.justificacion }));
  }
  if (es('POST', 'registros/corregir')) {
    const b = await cuerpo(req);
    const r = await corregirRegistro(u, b.id, b.corteId || null, b.cambios || {}, b.motivo);
    return json({ ok: true, registro: r });
  }

  // ----- cortes -----
  if (es('POST', 'cortes')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    const nuevo = {
      id: `C-${String(b.inicio || '').replace(/-/g, '')}`, nombre: String(b.nombre || '').trim() || (fechaValida(b.inicio) && fechaValida(b.fin) ? nombreCorte(b.inicio, b.fin) : ''),
      inicio: b.inicio, fin: b.fin, limiteEnvio: b.limiteEnvio, limiteAprobacion: b.limiteAprobacion, fechaPago: b.fechaPago,
      estado: 'abierto', creadoPor: u.email, creadoEn: ahoraISO(),
    };
    await actualizar('cortes', (d) => {
      const e = validarCorte(nuevo, d.lista);
      // El id sale del inicio; si un corte editado ya usa ese id, se le agrega un sufijo.
      for (let k = 2, base = nuevo.id; d.lista.some((c) => c.id === nuevo.id); k++) nuevo.id = `${base}-${k}`;
      if (e.length) throw new HttpError(400, e[0], { errores: e });
      d.lista.push(nuevo); d.lista.sort((a, c) => (a.inicio < c.inicio ? -1 : 1)); return d;
    }, { lista: [] });
    const reasignados = await reasignarSinCorte();
    await bitacora(u, 'corte:crear', { id: nuevo.id, reasignados });
    return json({ ok: true, corte: nuevo, reasignados });
  }
  if ((pr = es('PUT', 'cortes/:id'))) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    let editado; let antes;
    const regsCorte = b.inicio ? await cargarRegistros(pr.id) : [];
    await actualizar('cortes', (d) => {
      const c = d.lista.find((x) => x.id === pr.id);
      if (!c) throw new HttpError(404, 'Corte no encontrado.');
      if (c.estado === 'cerrado') throw new HttpError(409, 'Un corte cerrado no se modifica.');
      // Inicio y fin del corte abierto se pueden cambiar (sin traslapar otros cortes y con MAX_DIAS_CORTE días como máximo).
      const inicio = b.inicio || c.inicio; const fin = b.fin || c.fin;
      // Si el nombre era el automático (las fechas), se actualiza con las fechas nuevas.
      const nombreAuto = c.nombre === nombreCorte(c.inicio, c.fin) && fechaValida(inicio) && fechaValida(fin) ? nombreCorte(inicio, fin) : c.nombre;
      const cambio = { ...c, nombre: String(b.nombre || nombreAuto).trim(), limiteEnvio: b.limiteEnvio || c.limiteEnvio, limiteAprobacion: b.limiteAprobacion || c.limiteAprobacion, fechaPago: b.fechaPago || c.fechaPago, inicio, fin };
      const e = validarCorte(cambio, d.lista, c.id);
      if (e.length) throw new HttpError(400, e[0], { errores: e });
      // Correr el inicio hacia adelante no puede dejar solicitudes sin corte: esos días ya no los cubre ningún corte
      // (el anterior está cerrado) y no saldrían en ningún Excel. Primero hay que corregir su fecha.
      const antesDelInicio = regsCorte.filter((r) => r.fecha < inicio && fueraDeRango(cambio, r)).sort((x, y) => (x.fecha < y.fecha ? -1 : 1));
      if (antesDelInicio.length) {
        const f = (x) => `${x.slice(8, 10)}/${x.slice(5, 7)}`;
        throw new HttpError(409, `No se puede iniciar el corte el ${f(inicio)}: hay ${antesDelInicio.length} solicitud(es) con fecha anterior (${[...new Set(antesDelInicio.map((r) => f(r.fecha)))].join(', ')}) que quedarían fuera de todo corte y no se pagarían. Corrija su fecha o elija un inicio igual o anterior al ${f(antesDelInicio[0].fecha)}.`);
      }
      antes = { inicio: c.inicio, fin: c.fin };
      Object.assign(c, cambio, { editadoPor: u.email, editadoEn: ahoraISO() }); editado = c; return d;
    }, { lista: [] });
    // Solicitudes cuya fecha ya no entra en el corte: salen a "sin corte" (o al corte abierto que cubra su fecha).
    const fuera = await sacarFueraDeRango(editado);
    const reasignados = await reasignarSinCorte();
    await bitacora(u, 'corte:editar', { id: pr.id, antes, despues: { inicio: editado.inicio, fin: editado.fin }, fuera, reasignados });
    return json({ ok: true, corte: editado, reasignados, fuera });
  }
  if ((pr = es('POST', 'cortes/:id/cerrar'))) {
    return json({ ok: true, ...(await cerrarCorte(u, pr.id)) });
  }
  if ((pr = es('POST', 'cortes/:id/reporte'))) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores descargan el reporte oficial.');
    const b = await cuerpo(req);
    const tipo = b.tipo === 'final' ? 'final' : 'borrador';
    let cortes = await obtenerCortes();
    let corte = cortes.find((c) => c.id === pr.id);
    if (!corte) throw new HttpError(404, 'Corte no encontrado.');
    if (tipo === 'final' && hoyCR() < corte.fin) throw new HttpError(409, `El reporte final se habilita el día de corte (${corte.fin}). Use el borrador mientras tanto.`);
    let cierre = null;
    if (tipo === 'final' && b.cerrar && corte.estado === 'abierto') {
      // Primero se comprueba que el Excel se puede generar: si falla, el corte NO se cierra (no queda cerrado sin Excel).
      try { await excelDeCorte(corte, tipo, u, ahoraISO()); }
      catch (e) { throw new HttpError(409, `No se cerró el corte: el Excel no se pudo generar (${e.message}).`); }
      cierre = await cerrarCorte(u, corte.id);
      cortes = await obtenerCortes(); corte = cortes.find((c) => c.id === pr.id);
    }
    const generadoEn = ahoraISO();
    const out = await excelDeCorte(corte, tipo, u, generadoEn);
    const archivo = nombreArchivo(corte, tipo);
    const headers = {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${archivo}"`, 'x-archivo': archivo, 'x-sha256': out.sha256, 'cache-control': 'no-store',
      'access-control-expose-headers': 'x-archivo, x-sha256, x-version',
    };
    if (tipo === 'final') {
      let n;
      await actualizar(`reportes-index/${corte.id}`, (d) => {
        n = (d.lista.reduce((mx, x) => Math.max(mx, x.n), 0)) + 1;
        d.lista.push({ n, archivo, creadoPor: u.email, creadoEn: generadoEn, sha256: out.sha256, registros: out.registros, resumen: out.resumen, corteEstado: corte.estado, cierre });
        return d;
      }, { lista: [] });
      await (await store()).setBytes(`reportes/${corte.id}/${n}`, out.bytes);
      headers['x-version'] = String(n);
      await bitacora(u, 'reporte:final', { corte: corte.id, n, sha256: out.sha256, registros: out.registros });
    }
    return new Response(out.bytes, { status: 200, headers });
  }
  if ((pr = es('GET', 'cortes/:id/avisos'))) {
    // Revisión previa: horas que las fórmulas de la plantilla no suman (o suman dos veces). El Excel no se modifica.
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores descargan el reporte oficial.');
    const corte = (await obtenerCortes()).find((c) => c.id === pr.id);
    if (!corte) throw new HttpError(404, 'Corte no encontrado.');
    const out = await excelDeCorte(corte, 'borrador', u, ahoraISO());
    return json({ archivo: nombreArchivo(corte, 'final'), registros: out.registros, avisos: out.resumen.avisos || [] });
  }
  if ((pr = es('GET', 'cortes/:id/reportes'))) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    return json(await leer(`reportes-index/${pr.id}`, { lista: [] }));
  }
  if ((pr = es('GET', 'cortes/:id/reportes/:n'))) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const idx = await leer(`reportes-index/${pr.id}`, { lista: [] });
    const meta = idx.lista.find((x) => String(x.n) === pr.n);
    const bytes = await (await store()).getBytes(`reportes/${pr.id}/${pr.n}`);
    if (!meta || !bytes) throw new HttpError(404, 'Copia no encontrada.');
    return new Response(bytes, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename="${meta.archivo}"`, 'x-archivo': meta.archivo, 'access-control-expose-headers': 'x-archivo' } });
  }

  // ----- colaboradores -----
  if (es('POST', 'colaboradores')) {
    const b = await cuerpo(req);
    const config = await obtenerConfig();
    const grupos = await gruposTodos(config);
    const c = {
      codigo: normalizarCodigo(b.codigo), nombre: String(b.nombre || '').replace(/\s+/g, ' ').trim().toUpperCase(), grupo: b.grupo,
      modalidad: b.modalidad, diaLibre: b.diaLibre === '' || b.diaLibre === null || b.diaLibre === undefined ? null : Number(b.diaLibre),
      horarioInicio: b.horarioInicio || '', horarioFin: b.horarioFin || '', hoja: HOJAS_EXCEL.includes(b.hoja) ? b.hoja : null, activo: b.activo !== false,
    };
    const e = validarColaborador(c, grupos);
    if (e.length) throw new HttpError(400, e[0], { errores: e });
    if (!puedeVerGrupo(u, c.grupo)) throw new HttpError(403, 'Solo puede agregar o editar colaboradores de su área.');
    let res;
    await actualizar('colaboradores', (d) => {
      const x = d.lista.find((y) => y.codigo === c.codigo);
      if (x) {
        if (b.nuevo) throw new HttpError(409, `El código ${c.codigo} ya existe (${x.nombre}).`);
        if (!puedeVerGrupo(u, x.grupo)) throw new HttpError(403, `El código ${c.codigo} pertenece a otra área.`);
        Object.assign(x, c, { actualizadoEn: ahoraISO(), actualizadoPor: u.email }); res = x;
      } else {
        res = { ...c, creadoEn: ahoraISO(), creadoPor: u.email, actualizadoEn: ahoraISO(), origen: 'panel' };
        d.lista.push(res);
      }
      return d;
    }, { lista: [] });
    await bitacora(u, b.nuevo ? 'colaborador:agregar' : 'colaborador:editar', { codigo: c.codigo, grupo: c.grupo });
    return json({ ok: true, colaborador: res });
  }
  if (es('POST', 'colaboradores/importar')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    const grupos = await gruposTodos(await obtenerConfig());
    const { lista, errores } = parsearImportacion(b.texto, grupos);
    if (errores.length && !b.ignorarErrores) return json({ ok: false, errores, validos: lista.length }, 400);
    let agregados = 0; let actualizados = 0;
    await actualizar('colaboradores', (d) => {
      for (const c of lista) {
        const x = d.lista.find((y) => y.codigo === c.codigo);
        if (x) { Object.assign(x, c, { activo: true, actualizadoEn: ahoraISO(), actualizadoPor: u.email }); actualizados++; } else { d.lista.push({ ...c, activo: true, creadoEn: ahoraISO(), creadoPor: u.email, origen: 'importación' }); agregados++; }
      }
      if (b.modo === 'reemplazar') { const cods = new Set(lista.map((c) => c.codigo)); for (const x of d.lista) if (!cods.has(x.codigo)) x.activo = false; }
      return d;
    }, { lista: [] });
    await bitacora(u, 'colaboradores:importar', { agregados, actualizados, modo: b.modo });
    return json({ ok: true, agregados, actualizados, errores });
  }

  // ----- configuración (solo admin) -----
  if (es('POST', 'config')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    if (!fechaValida(b.vigenteDesde)) throw new HttpError(400, 'Indique la fecha de vigencia.');
    const p = completarParams(b.params || {});
    const e = validarParams(p);
    if (e.length) throw new HttpError(400, e[0], { errores: e });
    const cortes = await obtenerCortes();
    const cerradoAfectado = cortes.find((c) => c.estado === 'cerrado' && c.fin >= b.vigenteDesde);
    let version;
    await actualizar('config', (d) => {
      version = { id: `v${d.versiones.length + 1}`, vigenteDesde: b.vigenteDesde, params: p, creadoPor: u.email, creadoEn: ahoraISO(), nota: String(b.nota || '').slice(0, 300) };
      d.versiones.push(version); return d;
    });
    const recalculados = await recalcularPendientes(u, b.vigenteDesde);
    await bitacora(u, 'config:nueva-version', { id: version.id, vigenteDesde: b.vigenteDesde, nota: version.nota });
    return json({ ok: true, version, recalculados, aviso: cerradoAfectado ? `La vigencia toca el corte cerrado ${cerradoAfectado.nombre}: sus registros NO se modifican.` : null });
  }
  if (es('PUT', 'feriados')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    const lista = (b.lista || []).map((f) => ({ fecha: f.fecha, nombre: String(f.nombre || '').trim(), tipo: f.tipo === 'obligatorio' ? 'obligatorio' : 'no_obligatorio' }));
    for (const f of lista) if (!fechaValida(f.fecha) || !f.nombre) throw new HttpError(400, `Feriado inválido: ${f.fecha} ${f.nombre}`);
    if (new Set(lista.map((f) => f.fecha)).size !== lista.length) throw new HttpError(400, 'Hay fechas de feriado repetidas.');
    lista.sort((a, c) => (a.fecha < c.fecha ? -1 : 1));
    await actualizar('feriados', () => ({ lista }), null);
    const recalculados = await recalcularPendientes(u);
    await bitacora(u, 'feriados:guardar', { total: lista.length });
    return json({ ok: true, lista, recalculados });
  }
  if (es('POST', 'recalcular')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    return json({ ok: true, recalculados: await recalcularPendientes(u) });
  }

  // ----- usuarios (solo admin) -----
  if (es('POST', 'usuarios')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Correo inválido.');
    const grupos = await gruposTodos(await obtenerConfig());
    const gs = (b.grupos || []).filter((g) => grupos.includes(g));
    const rol = b.rol === 'admin' ? 'admin' : 'jefatura';
    if (rol === 'jefatura' && !gs.length) throw new HttpError(400, 'Una jefatura debe tener al menos un grupo.');
    let res; let creado = false;
    await actualizar('usuarios', (d) => {
      let x = d.lista.find((y) => y.email === email);
      if (x) {
        if (x.email === u.email && (rol !== 'admin' || b.activo === false)) throw new HttpError(400, 'No puede quitarse su propio acceso de administrador.');
        Object.assign(x, { nombre: String(b.nombre || x.nombre).trim(), rol, grupos: gs, activo: b.activo !== false });
        if (b.activo === false) x.sesionVersion = (x.sesionVersion || 1) + 1;
      } else {
        x = { email, nombre: String(b.nombre || email).trim(), rol, grupos: gs, activo: true, ...hashClave(CLAVE_INICIAL), debeCambiar: false, sesionVersion: 1, creadoEn: ahoraISO(), creadoPor: u.email };
        d.lista.push(x); creado = true;
      }
      if (!d.lista.some((y) => y.rol === 'admin' && y.activo)) throw new HttpError(400, 'Debe quedar al menos un administrador activo.');
      res = x; return d;
    });
    await bitacora(u, creado ? 'usuario:crear' : 'usuario:editar', { email, rol, grupos: gs });
    return json({ ok: true, usuario: publico(res), claveInicial: creado ? CLAVE_INICIAL : null });
  }
  if (es('POST', 'usuarios/restablecer')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    await actualizar('usuarios', (d) => {
      const x = d.lista.find((y) => y.email === String(b.email).toLowerCase());
      if (!x) throw new HttpError(404, 'Usuario no encontrado.');
      Object.assign(x, hashClave(CLAVE_INICIAL), { debeCambiar: false, sesionVersion: (x.sesionVersion || 1) + 1 });
      return d;
    });
    await actualizar('seguridad/intentos', (d) => { delete d[String(b.email).toLowerCase()]; return d; }, {});
    await bitacora(u, 'usuario:restablecer', { email: b.email });
    return json({ ok: true, claveTemporal: CLAVE_INICIAL });
  }

  // ----- correo -----
  if (es('GET', 'resumen')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const r = await construirResumenes(process.env.URL || url.origin);
    return json({ configurado: correoConfigurado(), resumenes: r.map(({ para, asunto, html, total }) => ({ para, asunto, html, total })) });
  }
  if (es('POST', 'resumen/enviar')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    return json(await enviarResumenDiario(process.env.URL || url.origin, { soloPara: b.soloYo ? u.email : null }));
  }

  // ----- plantilla -----
  if (es('GET', 'plantilla')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    return new Response(await plantillaActual(), { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': 'attachment; filename="plantilla-actual.xlsx"' } });
  }
  if (es('POST', 'plantilla')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const b = await cuerpo(req);
    const bytes = Uint8Array.from(Buffer.from(String(b.base64 || ''), 'base64'));
    if (bytes.length < 1000) throw new HttpError(400, 'Archivo inválido.');
    const config = await obtenerConfig();
    try {
      await generarExcel({ plantilla: bytes, corte: { id: 'prueba', nombre: 'prueba', inicio: hoyCR(), fin: hoyCR(), fechaPago: hoyCR() }, registros: [], colaboradores: [], params: paramsPara(config, hoyCR()).params, tipo: 'borrador', generadoPor: u.email, generadoEn: ahoraISO() });
    } catch (e) { throw new HttpError(400, `La plantilla no tiene la estructura esperada: ${e.message}`); }
    await (await store()).setBytes('plantilla/actual', bytes);
    await bitacora(u, 'plantilla:subir', { bytes: bytes.length });
    return json({ ok: true });
  }
  if (es('DELETE', 'plantilla')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    await (await store()).del('plantilla/actual');
    await bitacora(u, 'plantilla:restaurar', {});
    return json({ ok: true });
  }
  if (es('GET', 'bitacora')) {
    if (u.rol !== 'admin') throw new HttpError(403, 'Solo administradores.');
    const mes = url.searchParams.get('mes') || hoyCR().slice(0, 7);
    return json(await leer(`bitacora/${mes}`, { lista: [] }));
  }
  throw new HttpError(404, 'Ruta no encontrada.');
}

/** Excel oficial de un corte con los registros APROBADOS (mismo resultado para borrador y final). */
async function excelDeCorte(corte, tipo, u, generadoEn) {
  const [config, colaboradores] = await Promise.all([obtenerConfig(), obtenerColaboradores()]);
  const regs = (await cargarVarios([corte.id])).filter((r) => r.estado === 'aprobada');
  const { params } = paramsPara(config, corte.fin);
  return generarExcel({ plantilla: await plantillaActual(), corte, registros: regs, colaboradores, params, tipo, generadoPor: u.email, generadoEn });
}

export default async (req, context) => {
  try {
    return await manejar(req, context?.ip || req.headers?.get?.('x-nf-client-connection-ip') || '');
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: 'Error interno. Intente de nuevo; si persiste, avise al administrador.' }, 500);
  }
};

export const config = { path: '/api/*' };
