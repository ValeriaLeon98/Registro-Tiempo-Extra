// Panel: cortes y reportes, colaboradores, configuración, usuarios y cuenta.
import { api, $, $$, esc, toast, h2, fechaLarga, fechaCorta, fechaHora, abrirModal, descargarRespuesta } from './comun.js';
import { DIAS_SEMANA, HOJAS_EXCEL, sumarDias, diffDias, normalizarTexto, fechaValida, MAX_DIAS_CORTE } from './calc.js';
import { S, esAdmin, cargarBase, gruposPropios, opcionesGrupo, versionHoy, excelDeCorte } from './panel-estado.js';

const MODALIDAD_TXT = { semanal: 'Semanal', quincenal: 'Quincenal / mensual' };
const finDeMes = (f) => { const d = new Date(Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)), 0)); return d.toISOString().slice(0, 10); };

// ===================== cortes y reportes =====================
// Pantalla simple: el corte actual con su INICIO y FIN y un botón "Cerrar este corte" que descarga el Excel final,
// archiva el corte y abre el siguiente. Debajo, el historial de cortes.
const dm = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
// Cortes de 17 o 18 días: la plantilla tiene 16 columnas de día (NOCTURNA y CEDIS) o 17 (DIURNA y MIXTA).
const AVISO_PENDIENTES = 'Más de 16 días: en el Excel, las horas de los días que no tienen columna en la hoja (NOCTURNA y CEDIS tienen 16; DIURNA y MIXTA, 17) se suman en la columna <b>Pendientes</b>, con un comentario de la fecha. El total de horas a pagar no cambia.';

/** Corte que toca gestionar: el abierto más antiguo (si el anterior sigue abierto, primero se cierra ese). */
function corteActual() { return [...S.base.cortes].filter((c) => c.estado === 'abierto').sort((a, b) => (a.inicio < b.inicio ? -1 : 1))[0] || null; }

/** Plazos que se calculan solos a partir del fin: envío al día siguiente (turno nocturno), aprobación 2 días después. */
const plazos = (fin, fechaPago) => ({ limiteEnvio: sumarDias(fin, 1), limiteAprobacion: sumarDias(fin, 2), fechaPago: fechaPago || sumarDias(fin, 5) });

export async function vistaCortes(cont) {
  await cargarBase();
  const hoy = S.base.hoy;
  const act = corteActual();
  const sug = act ? null : sugerirCorte();
  const historial = [...S.base.cortes].filter((c) => c !== act).sort((a, b) => (a.inicio < b.inicio ? 1 : -1));
  cont.innerHTML = `<div id="v-cortes"><section class="tarjeta corte-actual">
      <h2><span class="insignia verde" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span> Cortes de pago</h2>
      <p class="pequeno suave">${esAdmin()
        ? 'Cierra el período actual para archivarlo y empezar de cero: se descarga el <b>Excel final para Planillas</b> con lo aprobado y se abre el siguiente corte. Las solicitudes que sigan en validación pasan automáticamente al siguiente corte.'
        : 'Período de pago en curso. El cierre y el Excel para Planillas los hace administración.'}</p>
      ${act ? filaCorte(act, hoy, limitesCorte(act)) : filaNuevo(sug)}
    </section>
    ${historial.length ? `<section class="tarjeta"><h2>Historial de cortes</h2><div class="tabla-envoltura"><table class="tabla-cortes"><thead><tr><th>Corte</th><th>Estado</th><th>Archivo Excel</th><th>Pago</th><th></th></tr></thead><tbody>
      ${historial.map((c) => `<tr><td><b>${esc(c.nombre)}</b><div class="pequeno suave">${dm(c.inicio)} – ${dm(c.fin)}</div></td>
        <td><span class="etq ${c.estado}">${c.estado === 'cerrado' ? 'Cerrado' : c.inicio > hoy ? 'Próximo' : 'Abierto'}</span>${c.cerradoEn ? `<div class="pequeno suave">${fechaHora(c.cerradoEn)}</div>` : ''}</td>
        <td class="pequeno">${esc(excelDeCorte(c))}.xlsx</td><td class="pequeno">${fechaCorta(c.fechaPago)}</td>
        <td class="acciones" style="justify-content:flex-end;flex-wrap:nowrap">
          ${esAdmin() ? `<button class="boton claro mini" data-acc="${c.estado === 'cerrado' ? 'copia' : 'borrador'}" data-id="${esc(c.id)}">⬇ Excel</button>` : ''}
          <button class="boton claro mini" data-acc="ver" data-id="${esc(c.id)}">Registros</button>
          ${esAdmin() ? `<button class="boton claro mini" data-acc="copias" data-id="${esc(c.id)}" title="Copias guardadas del Excel final">🗂</button>` : ''}</td></tr>
        <tr class="fila-copias"><td colspan="5"><div class="copias" data-copias="${esc(c.id)}"></div></td></tr>`).join('')}
    </tbody></table></div></section>` : ''}</div>`;
  enlazarCortes($('#v-cortes'), act);
}

/** Límites para editar el corte abierto: no puede traslapar el corte anterior ni el siguiente. */
function limitesCorte(c) {
  const otros = S.base.cortes.filter((x) => x.id !== c.id);
  const prev = otros.filter((x) => x.fin < c.inicio).sort((a, b) => (a.fin < b.fin ? 1 : -1))[0] || null;
  const sig = otros.filter((x) => x.inicio > c.fin).sort((a, b) => (a.inicio < b.inicio ? -1 : 1))[0] || null;
  return { prev, sig, minIni: prev ? sumarDias(prev.fin, 1) : '', maxFin: sig ? sumarDias(sig.inicio, -1) : '' };
}

function filaCorte(c, hoy, lim) {
  const diaCorte = hoy >= c.fin;
  const dias = diffDias(c.inicio, c.fin) + 1;
  if (!esAdmin()) {
    return `<div class="corte-fila"><span class="mini-etq">Inicio del corte</span><b>${fechaLarga(c.inicio)}</b><span class="mini-etq">Fin del corte</span><b>${fechaLarga(c.fin)}</b>
      <button class="boton claro mini" data-acc="ver" data-id="${esc(c.id)}">Ver registros</button></div>`;
  }
  return `<form class="corte-fila" id="f-corte-actual" novalidate>
      <label class="mini-etq" for="ca-inicio">Inicio del corte</label>
      <input type="date" id="ca-inicio" value="${esc(c.inicio)}" ${lim.minIni ? `min="${esc(lim.minIni)}"` : ''} max="${esc(c.fin)}">
      <label class="mini-etq" for="ca-fin">Fin del corte</label>
      <input type="date" id="ca-fin" value="${esc(c.fin)}" min="${esc(c.inicio)}" ${lim.maxFin ? `max="${esc(lim.maxFin)}"` : ''}>
      <button type="submit" class="boton" id="ca-guardar" style="display:none">Guardar fechas</button>
      <button type="button" class="boton claro" id="ca-deshacer" style="display:none">Deshacer</button>
      <button type="button" class="boton verde" data-acc="cerrar-corte" data-id="${esc(c.id)}" ${diaCorte ? '' : 'disabled'}>Cerrar este corte</button>
    </form>
    <div id="ca-cambio" class="pequeno" style="display:none;margin-top:6px"></div>
    <div class="corte-info pequeno">
      <span><b>${dias} días</b> · ${esc(c.nombre)}${hoy >= c.inicio && hoy <= c.fin ? ' · <span class="etq tardio">En curso</span>' : hoy > c.fin ? ' · <span class="etq pendiente">Listo para cerrar</span>' : ''}</span>
      <span>Excel: <b>${esc(excelDeCorte(c))}.xlsx</b></span>
      <span>Pago: <b>${fechaCorta(c.fechaPago)}</b> <button type="button" class="enlace" data-acc="pago" data-id="${esc(c.id)}">cambiar</button></span>
      <span id="ca-resumen" class="suave">Calculando…</span>
    </div>
    ${dias > 16 ? `<div class="aviso info pequeno" style="margin-top:8px">${AVISO_PENDIENTES}</div>` : ''}
    ${diaCorte ? '' : `<div class="pequeno suave" style="margin-top:6px">“Cerrar este corte” se habilita el ${fechaLarga(c.fin)} (fin del corte). Para cambiar las fechas, edite el inicio o el fin y toque <b>Guardar fechas</b>.</div>`}
    <div class="acciones" style="margin-top:10px">
      <button class="boton claro mini" data-acc="borrador" data-id="${esc(c.id)}" title="Mismo formato de Planillas con lo aprobado hasta ahora">⬇ Descargar Excel (avance)</button>
      <button class="boton claro mini" data-acc="ver" data-id="${esc(c.id)}">Ver registros</button>
      <button class="boton claro mini" data-acc="copias" data-id="${esc(c.id)}">🗂 Copias guardadas</button>
    </div>
    <div class="copias" data-copias="${esc(c.id)}"></div>`;
}

function filaNuevo(v) {
  if (!esAdmin()) return '<div class="aviso amarillo">No hay un corte abierto. Administración debe abrirlo.</div>';
  return `<div class="aviso amarillo" style="margin-bottom:10px">No hay un corte abierto: las solicitudes quedan "sin corte" hasta abrir uno.</div>
    <form class="corte-fila" id="f-corte-nuevo" novalidate>
      <label class="mini-etq" for="cn-inicio">Inicio del corte</label><input type="date" id="cn-inicio" value="${esc(v.inicio)}">
      <label class="mini-etq" for="cn-fin">Fin del corte</label><input type="date" id="cn-fin" value="${esc(v.fin)}">
      <button class="boton verde" type="submit">Abrir corte</button>
    </form><div id="cn-info" class="pequeno suave" style="margin-top:6px"></div>`;
}

function enlazarCortes(raiz, act) {
  // Resumen del corte actual: aprobadas, en validación y horas extra
  if (act && esAdmin()) {
    api('registros?corte=' + encodeURIComponent(act.id)).then((r) => {
      const ap = r.registros.filter((x) => x.estado === 'aprobada'); const pe = r.registros.filter((x) => x.estado === 'pendiente');
      const ext = ap.reduce((s, x) => s + x.calc.horas.extras + x.calc.horas.extrasFeriado + x.calc.horas.extrasDiaLibre, 0);
      const el = $('#ca-resumen'); if (el) el.innerHTML = `<b>${ap.length}</b> aprobada(s) · ${h2(ext)} h extra · <b>${pe.length}</b> en validación`;
    }).catch(() => { const el = $('#ca-resumen'); if (el) el.textContent = ''; });
  }
  // Editar inicio y fin del corte abierto: se valida al escribir y se guarda con "Guardar fechas".
  if (act && esAdmin() && $('#f-corte-actual')) enlazarEdicionCorte(act);
  // Abrir el primer corte (o uno nuevo si no hay ninguno abierto)
  const infoNuevo = () => {
    const i = $('#cn-inicio')?.value; const f = $('#cn-fin')?.value; const el = $('#cn-info'); if (!el || !fechaValida(i) || !fechaValida(f)) return;
    const n = diffDias(i, f) + 1;
    el.textContent = n > MAX_DIAS_CORTE ? `${n} días: un corte puede tener como máximo ${MAX_DIAS_CORTE} días.` : n < 1 ? 'El fin debe ser posterior al inicio.' : `${n} días · Excel ${excelDeCorte({ fin: f })}.xlsx`;
  };
  $('#f-corte-nuevo')?.addEventListener('input', infoNuevo); infoNuevo();
  $('#f-corte-nuevo')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inicio = $('#cn-inicio').value; const fin = $('#cn-fin').value;
    try {
      const r = await api('cortes', { metodo: 'POST', cuerpo: { inicio, fin, ...plazos(fin) } });
      toast(`Corte abierto: ${r.corte.nombre}${r.reasignados ? ` · ${r.reasignados} solicitud(es) asignada(s)` : ''}.`);
      await vistaCortes($('#vista'));
    } catch (err) { toast(err.message, true, 7000); }
  });
  raiz.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-acc]'); if (!b) return;
    const c = S.base.cortes.find((x) => x.id === b.dataset.id); if (!c) return;
    const acc = b.dataset.acc;
    if (acc === 'ver') { S.corteSel = c.id; location.hash = 'registros'; }
    if (acc === 'borrador') await descargarReporte(c, 'borrador', false, b);
    if (acc === 'copia') await descargarUltimaCopia(c, b);
    if (acc === 'cerrar-corte') await modalCerrar(c);
    if (acc === 'pago') await cambiarPago(c);
    if (acc === 'copias') await verCopias(c, raiz.querySelector(`[data-copias="${CSS.escape(c.id)}"]`));
  });
}

/** Edición de las fechas del corte abierto (inicio y fin). Los plazos y la fecha de pago se corren con el fin. */
function enlazarEdicionCorte(act) {
  const lim = limitesCorte(act);
  const fIni = $('#ca-inicio'); const fFin = $('#ca-fin'); const info = $('#ca-cambio');
  const bGuardar = $('#ca-guardar'); const bDeshacer = $('#ca-deshacer');
  const corta = (f) => fechaLarga(f).replace(/^[^,]*, /, '');
  // La fecha de pago se mantiene si sigue siendo posterior al fin; si no, se corre con el fin (se puede cambiar aparte).
  const pagoPara = (fin) => (act.fechaPago > fin ? act.fechaPago : sumarDias(fin, Math.max(1, diffDias(act.fin, act.fechaPago))));
  const revisar = () => {
    const inicio = fIni.value; const fin = fFin.value;
    fFin.min = inicio || act.inicio; fIni.max = fin || act.fin;
    const cambio = inicio !== act.inicio || fin !== act.fin;
    let error = ''; let nota = '';
    if (!fechaValida(inicio) || !fechaValida(fin)) error = 'Escriba las dos fechas.';
    else if (fin < inicio) error = 'El fin debe ser igual o posterior al inicio.';
    else if (lim.minIni && inicio < lim.minIni) error = `Se traslapa con el corte anterior (${lim.prev.nombre}${lim.prev.estado === 'cerrado' ? ', ya cerrado' : ''}). El inicio puede ser desde el ${corta(lim.minIni)}.`;
    else if (lim.maxFin && fin > lim.maxFin) error = `Se traslapa con el corte ${lim.sig.nombre}. El fin puede ser hasta el ${corta(lim.maxFin)}.`;
    else if (diffDias(inicio, fin) + 1 > MAX_DIAS_CORTE) error = `${diffDias(inicio, fin) + 1} días: un corte puede tener como máximo ${MAX_DIAS_CORTE} días.`;
    else {
      nota = `Nuevo corte: <b>${diffDias(inicio, fin) + 1} días</b> · ${esc(corta(inicio))} – ${esc(corta(fin))} · Excel <b>${esc(excelDeCorte({ fin }))}.xlsx</b> · Pago: <b>${esc(fechaCorta(pagoPara(fin)))}</b>`;
      if (diffDias(inicio, fin) + 1 > 16) nota += `<div class="aviso info" style="margin-top:6px">${AVISO_PENDIENTES}</div>`;
      if (lim.minIni && inicio > lim.minIni) {
        const hueco = inicio === sumarDias(lim.minIni, 1) ? `El ${corta(lim.minIni)}` : `Del ${corta(lim.minIni)} al ${corta(sumarDias(inicio, -1))}`;
        nota += `<div class="aviso amarillo" style="margin-top:6px">${esc(hueco)} no queda en ningún corte: lo que se registre con esa fecha no saldrá en ningún Excel.</div>`;
      }
    }
    info.style.display = cambio ? '' : 'none';
    info.innerHTML = error ? `<span style="color:var(--rojo);font-weight:600">${esc(error)}</span>` : nota;
    bGuardar.style.display = cambio && !error ? '' : 'none';
    bDeshacer.style.display = cambio ? '' : 'none';
    return { inicio, fin, ok: cambio && !error };
  };
  fIni.addEventListener('input', revisar); fFin.addEventListener('input', revisar);
  fIni.addEventListener('change', revisar); fFin.addEventListener('change', revisar);
  bDeshacer.addEventListener('click', () => { fIni.value = act.inicio; fFin.value = act.fin; revisar(); });
  $('#f-corte-actual').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { inicio, fin, ok } = revisar(); if (!ok) return;
    bGuardar.disabled = true;
    try {
      // Antes de guardar: ¿qué solicitudes quedan fuera de las fechas nuevas?
      const regs = (await api('registros?corte=' + encodeURIComponent(act.id))).registros;
      const propias = regs.filter((r) => !(r.tardio && r.corteOriginalId && r.corteOriginalId !== act.id));
      const antes = propias.filter((r) => r.fecha < inicio);
      if (antes.length) {
        toast(`Hay ${antes.length} solicitud(es) con fecha anterior al ${corta(inicio)}: quedarían fuera de todo corte y no se pagarían. Corrija su fecha o elija otro inicio.`, true, 9000);
        return;
      }
      const despues = propias.filter((r) => r.fecha > fin);
      if (despues.length && !confirm(`${despues.length} solicitud(es) con fecha posterior al ${corta(fin)} salen de este corte.\n\nNo se pierden: pasan al siguiente corte cuando se abra (al cerrar este).\n\n¿Guardar las fechas nuevas?`)) return;
      const cuerpo = { inicio, fin };
      if (fin !== act.fin) Object.assign(cuerpo, plazos(fin, pagoPara(fin)));
      const r = await api('cortes/' + encodeURIComponent(act.id), { metodo: 'PUT', cuerpo });
      const extra = [r.reasignados ? `${r.reasignados} solicitud(es) asignada(s)` : '', r.fuera ? `${r.fuera} pasan al siguiente corte` : ''].filter(Boolean).join(' · ');
      toast(`Corte actualizado: ${corta(inicio)} – ${corta(fin)}${extra ? ' · ' + extra : ''}.`, false, 6000);
      await vistaCortes($('#vista'));
    } catch (err) { toast(err.message, true, 9000); }
    finally { bGuardar.disabled = false; }
  });
}

/** Siguiente corte: quincenas si así se viene trabajando; si no, el mismo largo (ciclo de 14 días de la plantilla). */
function siguienteCorte(ult) {
  const quincenal = ['01', '16'].includes(ult.inicio.slice(8)) && (ult.fin.slice(8) === '15' || ult.fin === finDeMes(ult.fin));
  const inicio = sumarDias(ult.fin, 1);
  const fin = quincenal ? (inicio.slice(8) === '01' ? inicio.slice(0, 8) + '15' : finDeMes(inicio)) : sumarDias(inicio, Math.min(diffDias(ult.inicio, ult.fin), MAX_DIAS_CORTE - 1));
  return { inicio, fin };
}

function sugerirCorte() {
  const ult = [...S.base.cortes].sort((a, b) => (a.fin < b.fin ? 1 : -1))[0];
  if (ult) return siguienteCorte(ult);
  // Ciclo de la plantilla de Planillas: 14 días de lunes a domingo (23 nov – 6 dic 2026, 7 – 20 dic, …)
  const ancla = '2026-11-23';
  const inicio = sumarDias(ancla, Math.floor(diffDias(ancla, S.base.hoy) / 14) * 14);
  return { inicio, fin: sumarDias(inicio, 13) };
}

async function cambiarPago(c) {
  const m = abrirModal(`<div class="cabeza"><h2>Fecha de pago · ${esc(c.nombre)}</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <p class="pequeno suave">Sale en el encabezado del Excel ("Quincena correspondiente de pago").</p>
    <form id="f-pago" novalidate><div class="campo"><label for="k-pago">Fecha de pago</label><input type="date" id="k-pago" value="${esc(c.fechaPago)}" min="${esc(c.fin)}"></div>
    <div class="acciones fin"><button type="button" class="boton claro" data-cerrar>Cancelar</button><button class="boton" type="submit">Guardar</button></div></form>`, { ancho: 420 });
  m.raiz.querySelector('#f-pago').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('cortes/' + encodeURIComponent(c.id), { metodo: 'PUT', cuerpo: { fechaPago: m.raiz.querySelector('#k-pago').value } }); m.cerrar(); toast('Fecha de pago guardada.'); await vistaCortes($('#vista')); } catch (err) { toast(err.message, true, 6000); }
  });
}

async function descargarReporte(c, tipo, cerrarCorte, boton) {
  const t = boton?.textContent; if (boton) { boton.disabled = true; boton.textContent = 'Generando…'; }
  try {
    const resp = await api(`cortes/${encodeURIComponent(c.id)}/reporte`, { metodo: 'POST', cuerpo: { tipo, cerrar: cerrarCorte }, binario: true });
    const nombre = await descargarRespuesta(resp, `${excelDeCorte(c)}.xlsx`);
    toast(tipo === 'final' ? `Excel final v${resp.headers.get('x-version') || ''} descargado y guardado (${nombre}).` : `Excel descargado (${nombre}).`, false, 6000);
    if (tipo === 'borrador') revisarAvisos(c).then((av) => { if (av.length) mostrarAvisos(c, av); }).catch(() => {});
    return true;
  } catch (e) { toast(e.message, true, 7000); return false; }
  finally { if (boton) { boton.disabled = false; boton.textContent = t; } }
}

// Horas que las fórmulas de la plantilla de Planillas no suman (o suman dos veces). El Excel NO se modifica:
// Planillas rechaza documentos con fórmulas alteradas, así que se avisa para que lo coordinen con ellos.
async function revisarAvisos(c) { return (await api(`cortes/${encodeURIComponent(c.id)}/avisos`)).avisos || []; }
function htmlAvisos(av) {
  return `<div class="aviso amarillo"><b>Revise antes de enviar a Planillas:</b> la plantilla oficial tiene fórmulas de total que no suman algunas casillas. El Excel sale idéntico a la plantilla (no se cambian sus fórmulas); avise a Planillas de estas horas o pídales corregir la plantilla.
    <ul class="lista-avisos">${av.slice(0, 30).map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul>${av.length > 30 ? `<div class="pequeno">… y ${av.length - 30} más.</div>` : ''}</div>`;
}
function mostrarAvisos(c, av) {
  abrirModal(`<div class="cabeza"><h2>${esc(excelDeCorte(c))}: revisar totales</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    ${htmlAvisos(av)}<div class="acciones fin"><button class="boton" data-cerrar>Entendido</button></div>`, { ancho: 680 });
}

/** Cerrar este corte: abre el siguiente, descarga y guarda el Excel final y archiva el corte (queda inmutable). */
async function modalCerrar(c) {
  let pend = 0; let aprob = 0; let ext = 0; let av = [];
  try { av = await revisarAvisos(c); } catch { /* continúa */ }
  try {
    const r = await api('registros?corte=' + encodeURIComponent(c.id));
    pend = r.registros.filter((x) => x.estado === 'pendiente').length;
    const ap = r.registros.filter((x) => x.estado === 'aprobada'); aprob = ap.length;
    ext = ap.reduce((s, x) => s + (x.calc.horas.extras + x.calc.horas.extrasFeriado + x.calc.horas.extrasDiaLibre), 0);
  } catch { /* continúa */ }
  const existente = [...S.base.cortes].filter((x) => x.inicio > c.fin).sort((a, b) => (a.inicio < b.inicio ? -1 : 1))[0];
  const sig = existente || siguienteCorte(c);
  const m = abrirModal(`<div class="cabeza"><h2>Cerrar el corte ${esc(c.nombre)}</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <ol class="pasos-cierre">
      <li>Se descarga <b>${esc(excelDeCorte(c))}.xlsx</b> (formato exacto de Planillas) con las <b>${aprob} solicitud(es) aprobada(s)</b> · ${h2(ext)} h extra. Queda una copia guardada con su huella SHA-256.</li>
      <li>El corte queda <b>cerrado</b>: ya no se aprueban, rechazan ni corrigen sus solicitudes.</li>
      <li>${existente ? 'Sigue el corte' : 'Se abre el siguiente corte'}: <b>${fechaLarga(sig.inicio)} – ${fechaLarga(sig.fin)}</b> (${diffDias(sig.inicio, sig.fin) + 1} días).</li>
    </ol>
    ${pend ? `<div class="aviso amarillo"><b>${pend} solicitud(es) siguen en validación</b>: no entran en este Excel y pasan al siguiente corte, en el bloque "Pendientes".</div>` : '<div class="aviso ok">No hay solicitudes en validación en este corte.</div>'}
    ${av.length ? htmlAvisos(av) : ''}
    <div class="acciones fin"><button class="boton claro" data-cerrar>Cancelar</button><button class="boton verde" id="cierre-ok">Cerrar y descargar Excel final</button></div>`, { ancho: 640 });
  m.raiz.querySelector('#cierre-ok').onclick = async (e) => {
    const b = e.target; b.disabled = true;
    try {
      if (!existente) await api('cortes', { metodo: 'POST', cuerpo: { inicio: sig.inicio, fin: sig.fin, ...plazos(sig.fin) } });
    } catch (err) { toast(err.message, true, 8000); b.disabled = false; return; }
    if (await descargarReporte(c, 'final', true, b)) {
      m.cerrar();
      toast(`Corte ${c.nombre} cerrado y Excel final descargado. Corte actual: ${nombreCorte(sig)}.`, false, 8000);
      await vistaCortes($('#vista'));
    } else b.disabled = false;
  };
}
const nombreCorte = (x) => x.nombre || `${fechaCorta(x.inicio)} – ${fechaCorta(x.fin)}`;

/** Corte cerrado: baja la última copia guardada del Excel final (o lo genera si no hay copia). */
async function descargarUltimaCopia(c, boton) {
  try {
    const r = await api(`cortes/${encodeURIComponent(c.id)}/reportes`);
    const ult = r.lista.at(-1);
    if (!ult) { await descargarReporte(c, 'final', false, boton); return; }
    await descargarRespuesta(await api(`cortes/${encodeURIComponent(c.id)}/reportes/${ult.n}`, { binario: true }), ult.archivo || `${excelDeCorte(c)}.xlsx`);
  } catch (err) { toast(err.message, true); }
}

async function verCopias(c, caja) {
  try {
    const r = await api(`cortes/${encodeURIComponent(c.id)}/reportes`);
    if (!r.lista.length) { caja.innerHTML = '<div class="aviso info">Todavía no se ha descargado ningún reporte final de este corte.</div>'; return; }
    caja.innerHTML = `<div class="tabla-envoltura" style="margin-top:10px"><table><thead><tr><th>Versión</th><th>Archivo</th><th>Generado</th><th class="num">Registros</th><th>SHA-256</th><th></th></tr></thead><tbody>
      ${[...r.lista].reverse().map((x) => `<tr><td>v${x.n}</td><td class="pequeno">${esc(x.archivo)}</td><td class="pequeno">${fechaHora(x.creadoEn)}<br>${esc(x.creadoPor)}</td><td class="num">${x.registros}</td><td class="pequeno" title="${esc(x.sha256)}">${esc(String(x.sha256).slice(0, 12))}…</td><td><button class="boton claro mini" data-copia="${x.n}">⬇</button></td></tr>`).join('')}
    </tbody></table></div>`;
    caja.onclick = async (e) => {
      const n = e.target.closest('[data-copia]')?.dataset.copia; if (!n) return;
      try { await descargarRespuesta(await api(`cortes/${encodeURIComponent(c.id)}/reportes/${n}`, { binario: true }), `copia_${c.id}_v${n}.xlsx`); } catch (err) { toast(err.message, true); }
    };
  } catch (e) { toast(e.message, true); }
}

// ===================== colaboradores =====================
const estCol = { texto: '', grupo: 'Todos', estado: 'activos', incompletos: false };

export async function vistaColaboradores(cont) {
  await cargarBase();
  const grupos = gruposPropios();
  cont.innerHTML = `<section class="tarjeta">
      <div class="acciones" style="justify-content:space-between"><h2 style="margin:0">Colaboradores</h2>
        <div class="acciones"><button class="boton rojo" id="btn-agregar">+ Agregar colaborador</button>${esAdmin() ? '<button class="boton claro" id="btn-importar">Importar lista</button>' : ''}</div></div>
      <p class="pequeno suave">El formulario valida el código y el nombre contra esta lista. ${esAdmin() ? '' : `Puede agregar y editar colaboradores de: <b>${esc(grupos.join(', '))}</b>.`}</p>
      <div id="col-aviso"></div>
      <div class="filtros" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
        <div class="campo"><label for="k-texto">Buscar</label><input id="k-texto" type="search" placeholder="Nombre o código" value="${esc(estCol.texto)}"></div>
        <div class="campo"><label for="k-grupo">Grupo</label><select id="k-grupo"><option>Todos</option>${opcionesGrupo(estCol.grupo, esAdmin() ? S.base.grupos : grupos)}</select></div>
        <div class="campo"><label for="k-estado">Estado</label><select id="k-estado"><option value="activos">Activos</option><option value="inactivos">Inactivos</option><option value="todos">Todos</option></select></div>
        <div class="campo"><label>&nbsp;</label><label class="casillas" style="min-height:40px;align-items:center"><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="k-incomp" ${estCol.incompletos ? 'checked' : ''}> Solo sin día libre</span></label></div>
      </div>
    </section>
    <div id="col-lista"></div>`;
  $('#k-grupo').value = estCol.grupo; $('#k-estado').value = estCol.estado;
  $('#k-texto').oninput = (e) => { estCol.texto = e.target.value; pintarColaboradores(); };
  $('#k-grupo').onchange = (e) => { estCol.grupo = e.target.value; pintarColaboradores(); };
  $('#k-estado').onchange = (e) => { estCol.estado = e.target.value; pintarColaboradores(); };
  $('#k-incomp').onchange = (e) => { estCol.incompletos = e.target.checked; pintarColaboradores(); };
  $('#btn-agregar').onclick = () => modalColaborador(null);
  $('#btn-importar')?.addEventListener('click', modalImportar);
  pintarColaboradores();
}

function pintarColaboradores() {
  const t = normalizarTexto(estCol.texto);
  const todos = S.base.colaboradores;
  const sinLibre = todos.filter((c) => c.activo !== false && (c.diaLibre === null || c.diaLibre === undefined)).length;
  $('#col-aviso').innerHTML = sinLibre ? `<div class="aviso amarillo">${sinLibre} colaborador(es) activos sin día libre registrado: no se puede validar automáticamente el trabajo en día libre ni detectar declaraciones erróneas. Complete el dato (Editar).</div>` : '';
  const lista = todos.filter((c) => (estCol.grupo === 'Todos' || c.grupo === estCol.grupo)
    && (estCol.estado === 'todos' || (estCol.estado === 'activos' ? c.activo !== false : c.activo === false))
    && (!estCol.incompletos || c.diaLibre === null || c.diaLibre === undefined)
    && (!t || normalizarTexto(c.nombre).includes(t) || normalizarTexto(c.codigo).includes(t)))
    .sort((a, b) => a.grupo.localeCompare(b.grupo) || a.nombre.localeCompare(b.nombre));
  $('#col-lista').innerHTML = !lista.length ? '<div class="tarjeta centro suave">Sin resultados.</div>' : `<div class="tabla-envoltura"><table>
    <thead><tr><th>Código</th><th>Nombre</th><th>Grupo</th><th class="solo-escritorio">Modalidad</th><th>Día libre</th><th class="solo-escritorio">Horario</th><th class="solo-escritorio">Hoja Excel</th><th></th></tr></thead>
    <tbody>${lista.map((c) => `<tr ${c.activo === false ? 'style="opacity:.55"' : ''}>
      <td>${esc(c.codigo)}</td><td><b>${esc(c.nombre)}</b>${c.activo === false ? ' <span class="etq cerrado">Inactivo</span>' : ''}</td><td>${esc(c.grupo)}</td>
      <td class="solo-escritorio">${esc(MODALIDAD_TXT[c.modalidad] || c.modalidad)}</td>
      <td>${c.diaLibre === null || c.diaLibre === undefined ? '<span class="etq alerta-amarilla">Sin definir</span>' : esc(DIAS_SEMANA[c.diaLibre])}</td>
      <td class="solo-escritorio">${esc(c.horarioInicio || '')}–${esc(c.horarioFin || '')}</td>
      <td class="solo-escritorio">${esc(c.hoja || '(del grupo)')}</td>
      <td><button class="boton claro mini" data-editar="${esc(c.codigo)}">Editar</button></td></tr>`).join('')}</tbody></table></div>
    <p class="pequeno suave">${lista.length} colaborador(es).</p>`;
  $('#col-lista').onclick = (e) => { const cod = e.target.closest('[data-editar]')?.dataset.editar; if (cod) modalColaborador(S.base.colaboradores.find((c) => c.codigo === cod)); };
}

function horariosDe(grupo) { return versionHoy()?.params?.grupos?.[grupo]?.horarios || []; }

function modalColaborador(c) {
  const nuevo = !c;
  const grupos = gruposPropios();
  const v = c || { codigo: '', nombre: '', grupo: estCol.grupo !== 'Todos' && grupos.includes(estCol.grupo) ? estCol.grupo : grupos[0], modalidad: 'quincenal', diaLibre: null, horarioInicio: '', horarioFin: '', hoja: null, activo: true };
  if (nuevo) { const h = (horariosDe(v.grupo)[0] || '-').split('-'); v.horarioInicio = h[0]; v.horarioFin = h[1]; }
  const m = abrirModal(`<div class="cabeza"><h2>${nuevo ? 'Agregar colaborador' : 'Editar colaborador'}</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <form id="f-col" novalidate>
      <div class="rejilla dos">
        <div class="campo"><label>Código <span class="req">*</span></label><input id="o-codigo" value="${esc(v.codigo)}" ${nuevo ? '' : 'readonly'} maxlength="20" inputmode="numeric"></div>
        <div class="campo"><label>Nombre completo (como en planilla) <span class="req">*</span></label><input id="o-nombre" value="${esc(v.nombre)}" maxlength="120"></div>
        <div class="campo"><label>Grupo <span class="req">*</span></label><select id="o-grupo">${opcionesGrupo(v.grupo, grupos.includes(v.grupo) ? grupos : [v.grupo, ...grupos])}</select></div>
        <div class="campo"><label>Modalidad de pago <span class="req">*</span></label><select id="o-modalidad"><option value="quincenal">Quincenal / mensual</option><option value="semanal">Semanal</option></select>
          <div class="ayuda">Define el pago de feriados: semanal (no comercial) paga doble el feriado obligatorio.</div></div>
        <div class="campo"><label>Día libre (descanso semanal)</label><select id="o-dialibre"><option value="">Sin definir / rotativo</option>${DIAS_SEMANA.map((d, i) => `<option value="${i}">${d}</option>`).join('')}</select></div>
        <div class="campo"><label>Hoja del Excel oficial</label><select id="o-hoja"><option value="">Según el grupo</option>${HOJAS_EXCEL.map((h) => `<option>${h}</option>`).join('')}</select></div>
        <div class="campo"><label>Horario asignado: inicio</label><input type="time" id="o-hi" value="${esc(v.horarioInicio || '')}"></div>
        <div class="campo"><label>Horario asignado: fin</label><input type="time" id="o-hf" value="${esc(v.horarioFin || '')}"></div>
      </div>
      <div class="chips" id="o-chips"></div>
      ${nuevo ? '' : `<label class="casillas" style="margin:12px 0"><span style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="o-activo" ${v.activo !== false ? 'checked' : ''}> Activo (si lo desmarca, ya no podrá registrar horas)</span></label>`}
      <div class="acciones fin" style="margin-top:12px"><button type="button" class="boton claro" data-cerrar>Cancelar</button><button class="boton" type="submit">${nuevo ? 'Agregar' : 'Guardar cambios'}</button></div>
    </form>`, { ancho: 720 });
  const q = (s) => m.raiz.querySelector(s);
  q('#o-modalidad').value = v.modalidad || 'quincenal';
  q('#o-dialibre').value = v.diaLibre === null || v.diaLibre === undefined ? '' : String(v.diaLibre);
  q('#o-hoja').value = v.hoja || '';
  const chips = () => { q('#o-chips').innerHTML = horariosDe(q('#o-grupo').value).map((h) => `<button type="button" class="chip" data-h="${esc(h)}">${esc(h.replace('-', ' a '))}</button>`).join(''); };
  chips();
  q('#o-grupo').onchange = () => { chips(); const h = horariosDe(q('#o-grupo').value)[0]; if (h && nuevo) { const [a, b] = h.split('-'); q('#o-hi').value = a; q('#o-hf').value = b; } };
  q('#o-chips').onclick = (e) => { const h = e.target.closest('[data-h]')?.dataset.h; if (h) { const [a, b] = h.split('-'); q('#o-hi').value = a; q('#o-hf').value = b; } };
  q('#f-col').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cuerpo = { nuevo, codigo: q('#o-codigo').value.trim(), nombre: q('#o-nombre').value.trim(), grupo: q('#o-grupo').value, modalidad: q('#o-modalidad').value, diaLibre: q('#o-dialibre').value, hoja: q('#o-hoja').value || null, horarioInicio: q('#o-hi').value, horarioFin: q('#o-hf').value, activo: nuevo ? true : q('#o-activo').checked };
    for (const [id, ok] of [['#o-codigo', cuerpo.codigo], ['#o-nombre', cuerpo.nombre.split(/\s+/).length >= 2]]) q(id).classList.toggle('invalido', !ok);
    if (!cuerpo.codigo || cuerpo.nombre.split(/\s+/).length < 2) { toast('Indique el código y el nombre completo (nombre y apellidos).', true); return; }
    const b = e.submitter; b.disabled = true;
    try {
      const r = await api('colaboradores', { metodo: 'POST', cuerpo });
      m.cerrar(); toast(`${nuevo ? 'Colaborador agregado' : 'Cambios guardados'}: ${r.colaborador.nombre}.`);
      await vistaColaboradores($('#vista'));
    } catch (err) { toast(err.message, true, 6000); b.disabled = false; }
  });
}

function modalImportar() {
  const m = abrirModal(`<div class="cabeza"><h2>Importar lista de colaboradores</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <p class="pequeno">Copie desde Excel las columnas con encabezados en la primera fila: <b>Código, Nombre, Grupo</b> y opcionalmente <b>Modalidad</b> (semanal/quincenal), <b>Día libre</b> (lunes…domingo), <b>Horario inicio, Horario fin, Hoja</b>. Pegue aquí:</p>
    <textarea id="i-texto" style="min-height:200px;font-family:monospace;font-size:.8rem" placeholder="Código&#9;Nombre&#9;Grupo&#9;Modalidad&#9;Día libre&#10;1234&#9;PÉREZ MORA JUAN&#9;Turno A&#9;quincenal&#9;domingo"></textarea>
    <div class="campo" style="margin-top:8px"><label>Modo</label><select id="i-modo"><option value="actualizar">Agregar nuevos y actualizar existentes</option><option value="reemplazar">Reemplazar: desactivar a quien no esté en la lista</option></select></div>
    <div id="i-err"></div>
    <div class="acciones fin"><button class="boton claro" data-cerrar>Cancelar</button><button class="boton" id="i-ok">Importar</button></div>`, { ancho: 760 });
  const q = (s) => m.raiz.querySelector(s);
  let ignorar = false;
  q('#i-ok').onclick = async () => {
    if (q('#i-modo').value === 'reemplazar' && !confirm('Los colaboradores que no estén en la lista quedarán inactivos. ¿Continuar?')) return;
    try {
      const r = await api('colaboradores/importar', { metodo: 'POST', cuerpo: { texto: q('#i-texto').value, modo: q('#i-modo').value, ignorarErrores: ignorar } });
      m.cerrar(); toast(`${r.agregados} agregados, ${r.actualizados} actualizados${r.errores?.length ? `, ${r.errores.length} filas omitidas` : ''}.`, false, 6000);
      await vistaColaboradores($('#vista'));
    } catch (e) {
      const errs = e.data?.errores || [];
      q('#i-err').innerHTML = `<div class="aviso rojo">${esc(e.message)}${errs.length ? `<ul class="pequeno">${errs.slice(0, 15).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${errs.length > 15 ? `… y ${errs.length - 15} más` : ''}` : ''}</div>`;
      if (errs.length && e.data?.validos) { ignorar = true; q('#i-ok').textContent = `Importar las ${e.data.validos} filas válidas`; }
    }
  };
}

// ===================== configuración (administración) =====================
const num = (id, v, paso = 0.25, ayuda = '') => `<div class="campo"><label for="${id}">${ayuda}</label><input type="number" id="${id}" value="${esc(v)}" step="${paso}" min="0"></div>`;

export async function vistaConfig(cont) {
  await cargarBase();
  const vig = versionHoy();
  const p = structuredClone(vig.params);
  const versiones = [...S.base.config.versiones].sort((a, b) => (a.vigenteDesde < b.vigenteDesde ? 1 : -1));
  const ferKeys = [['semanalObligatorio', 'Semanal · feriado obligatorio'], ['semanalNoObligatorio', 'Semanal · feriado no obligatorio'], ['quincenal', 'Quincenal/mensual · cualquier feriado']];
  cont.innerHTML = `
  <section class="tarjeta"><h2>Parámetros legales y de cálculo</h2>
    <p class="pequeno suave">Vigente hoy: <b>${esc(vig.id)}</b> desde ${fechaLarga(vig.vigenteDesde)}${vig.nota ? ` — ${esc(vig.nota)}` : ''}. Un cambio crea una <b>nueva versión con fecha de vigencia</b>: se aplica a jornadas desde esa fecha, recalcula solo pendientes y <b>nunca</b> altera cortes cerrados ni registros aprobados.</p>
    <form id="f-cfg" novalidate>
      <h3>Franjas y jornadas máximas (arts. 135–138)</h3>
      <div class="rejilla cuatro">
        <div class="campo"><label>Inicio franja diurna</label><input type="time" id="p-fdi" value="${esc(p.franjaDiurnaInicio)}"></div>
        <div class="campo"><label>Fin franja diurna</label><input type="time" id="p-fdf" value="${esc(p.franjaDiurnaFin)}"></div>
        ${num('p-umbral', p.umbralNocturnaHoras, 0.25, 'Mixta → nocturna desde (h noct.)')}
        ${num('p-max12', p.maxTotalDia, 0.25, 'Máx. ordinarias + extras (h/día)')}
        ${num('p-maxd', p.maxDiurna, 0.25, 'Máx. diurna (h/día)')}${num('p-maxm', p.maxMixta, 0.25, 'Máx. mixta (h/día)')}${num('p-maxn', p.maxNocturna, 0.25, 'Máx. nocturna (h/día)')}
        ${num('p-semd', p.semanalDiurna, 1, 'Semanal diurna')}${num('p-semm', p.semanalMixta, 1, 'Semanal mixta')}${num('p-semn', p.semanalNocturna, 1, 'Semanal nocturna')}
        ${num('p-acd', p.acumDiurna, 0.25, 'Acumulativa diurna (h/día)')}${num('p-acm', p.acumMixta, 0.25, 'Acumulativa mixta (h/día)')}${num('p-acs', p.acumSemanal, 1, 'Acumulativa semanal')}
      </div>
      <h3>Factores de pago</h3>
      <div class="rejilla cuatro">${num('p-fe', p.factorExtra, 0.05, 'Hora extra (art. 139)')}${num('p-fdl', p.factorDiaLibre, 0.05, 'Día libre trabajado (art. 152)')}${num('p-fedl', p.factorExtraDiaLibre, 0.05, 'Extra en día libre')}</div>
      <div class="rejilla cuatro">${num('p-hff', p.horasFijas?.feriado ?? 8, 0.25, 'Horas fijas por feriado trabajado (HRS FERIADO)')}${num('p-hfl', p.horasFijas?.diaLibre ?? 8, 0.25, 'Horas fijas por día libre trabajado (HRS DÍA LIBRE)')}</div>
      <div class="ayuda" style="margin-top:-4px">Con 8, el Excel pone 8 en HRS FERIADO / HRS DÍA LIBRE aunque la jornada sea más corta (queda alerta si no completó una jornada ordinaria). Con 0 se reportan las horas ordinarias reales. Las extras siempre se cuentan desde el límite legal.</div>
      <div class="tabla-envoltura"><table><thead><tr><th>Feriado</th><th>Adicional por hora</th><th>Factor de extras</th><th>Columna de extras en Excel</th></tr></thead><tbody>
        ${ferKeys.map(([k, t]) => `<tr><td>${t}</td><td><input type="number" step="0.05" min="0" data-fer="${k}" data-c="adicional" value="${esc(p.feriado[k].adicional)}"></td><td><input type="number" step="0.05" min="0" data-fer="${k}" data-c="extra" value="${esc(p.feriado[k].extra)}"></td>
          <td><select data-fer="${k}" data-c="columnaExtras"><option value="EXTRAS_FERIADO" ${p.feriado[k].columnaExtras === 'EXTRAS_FERIADO' ? 'selected' : ''}>EXTRAS FERIADO</option><option value="EXTRAS" ${p.feriado[k].columnaExtras === 'EXTRAS' ? 'selected' : ''}>EXTRAS (1,5)</option></select></td></tr>`).join('')}
      </tbody></table></div>
      <h3 style="margin-top:14px">Cálculo y reporte</h3>
      <div class="rejilla tres">
        <div class="campo"><label>Redondeo a 0,25 h</label><select id="p-red"><option value="cercano">Al cuarto más cercano</option><option value="abajo">Hacia abajo</option><option value="arriba">Hacia arriba</option></select></div>
        <div class="campo"><label>Clasificar jornada por</label><select id="p-clas"><option value="real">Horas reales trabajadas</option><option value="asignado">Horario asignado</option></select></div>
        <div class="campo"><label>¿Jefaturas pueden aprobar?</label><select id="p-jefap"><option value="1">Sí</option><option value="0">No, solo administración</option></select></div>
        <div class="campo"><label>Día libre en Excel</label><select id="p-xdl"><option value="reales">Horas reales (Planillas aplica el doble)</option><option value="x2">Horas × 2 (como la plantilla: 8 h → 16)</option></select></div>
        <div class="campo"><label>Extras en día libre → columna</label><select id="p-xedl"><option value="EXTRAS">EXTRAS</option><option value="DIA_LIBRE">DÍA LIBRE</option></select></div>
        <div class="campo"><label>Incluir en Excel personas sin horas</label><select id="p-xsin"><option value="1">Sí (como la plantilla)</option><option value="0">No</option></select></div>
        <div class="campo"><label>Hoja "Detalle App" al final del Excel</label><select id="p-xdet"><option value="0">No: 100% igual a la plantilla (recomendado)</option><option value="1">Sí: agrega una hoja de auditoría por solicitud</option></select></div>
      </div>
      <h3>Alertas</h3>
      <div class="rejilla cuatro">${num('p-av', p.alertas.ventanaFrecuentesDias, 1, 'Ventana extras frecuentes (días)')}${num('p-au', p.alertas.umbralFrecuentes, 1, 'Días con extras para alertar')}${num('p-ad', p.alertas.diasConsecutivosSinDescanso, 1, 'Días seguidos sin descanso')}${num('p-at', p.alertas.toleranciaExtrasDeclaradas, 0.25, 'Tolerancia declaradas vs calculadas (h)')}${num('p-arp', p.alertas.diasRegistroPosterior ?? 3, 1, 'Alertar si se registra ≥ N días después')}</div>
      <div class="campo"><label>Motivos (uno por línea)</label><textarea id="p-motivos">${esc(p.motivos.join('\n'))}</textarea></div>
      <h3>Grupos</h3>
      <div id="p-grupos">${Object.entries(p.grupos).map(([g, d]) => htmlGrupo(g, d)).join('')}</div>
      <div class="acciones"><input id="p-nuevo-grupo" placeholder="Nombre de un grupo nuevo" style="max-width:280px"><button type="button" class="boton claro" id="p-agregar-grupo">+ Agregar grupo</button></div>
      <div class="rejilla dos" style="margin-top:14px">
        <div class="campo"><label>Vigente desde <span class="req">*</span></label><input type="date" id="p-vig" value="${esc(S.base.hoy)}"></div>
        <div class="campo"><label>Nota del cambio</label><input id="p-nota" maxlength="300" placeholder="Ej.: Turno B pasa a jornada no continua"></div>
      </div>
      <div class="acciones fin"><button class="boton verde" type="submit">Guardar nueva versión</button></div>
    </form>
    <details style="margin-top:10px"><summary class="pequeno">Historial de versiones (${versiones.length})</summary>
      <div class="tabla-envoltura"><table><thead><tr><th>Versión</th><th>Vigente desde</th><th>Creada</th><th>Nota</th></tr></thead><tbody>
      ${versiones.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.vigenteDesde)}</td><td class="pequeno">${fechaHora(x.creadoEn)} ${esc(x.creadoPor || '')}</td><td>${esc(x.nota || '')}</td></tr>`).join('')}
      </tbody></table></div></details>
  </section>
  <div class="columnas-2">
    <section class="tarjeta" id="sec-feriados"></section>
    <div>
      <section class="tarjeta"><h2>Plantilla oficial de Excel</h2>
        <p class="pequeno">En uso: <b>${S.base.plantillaPropia ? 'plantilla cargada por administración' : 'plantilla original adjunta'}</b>. Si cambia la plantilla, debe conservar las mismas hojas y columnas.</p>
        <div class="acciones"><button class="boton claro" id="pl-bajar">⬇ Descargar plantilla</button><label class="boton claro" style="margin:0">⬆ Subir nueva<input type="file" id="pl-subir" accept=".xlsx" class="oculto"></label>${S.base.plantillaPropia ? '<button class="boton claro" id="pl-restaurar">Restaurar original</button>' : ''}</div>
      </section>
      <section class="tarjeta"><h2>Resumen diario por correo</h2>
        <p class="pequeno">${S.base.correoConfigurado ? '✅ Correo configurado. Se envía todos los días a las 7:00 a. m. a cada jefatura (sus grupos) y a administración (todo).' : '⚠️ Falta configurar el servidor de correo (variables SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM en Netlify). Mientras tanto puede ver la vista previa.'}</p>
        <div class="acciones"><button class="boton claro" id="co-ver">Vista previa</button>${S.base.correoConfigurado ? '<button class="boton claro" id="co-probar">Enviarme una prueba</button>' : ''}</div>
      </section>
      <section class="tarjeta"><h2>Mantenimiento</h2>
        <p class="pequeno">Recalcula los registros <b>pendientes</b> con la configuración, feriados y datos de colaboradores vigentes (no toca aprobados ni cortes cerrados).</p>
        <button class="boton claro" id="mt-recalc">Recalcular pendientes</button>
      </section>
    </div>
  </div>
  <section class="tarjeta"><div class="acciones" style="justify-content:space-between"><h2 style="margin:0">Bitácora de auditoría</h2><input type="month" id="bt-mes" value="${esc(S.base.hoy.slice(0, 7))}" style="max-width:200px"></div><div id="bt-lista" style="margin-top:10px"></div></section>`;

  const sel = (id, v) => { $(id).value = v; };
  sel('#p-red', p.redondeo); sel('#p-clas', p.clasificarPor); sel('#p-jefap', p.jefaturasPuedenAprobar ? '1' : '0');
  sel('#p-xdl', p.excel.diaLibreFormato); sel('#p-xedl', p.excel.extrasDiaLibreColumna); sel('#p-xsin', p.excel.incluirSinHoras ? '1' : '0'); sel('#p-xdet', p.excel.hojaDetalle === true ? '1' : '0');
  $('#p-agregar-grupo').onclick = () => {
    const g = $('#p-nuevo-grupo').value.trim();
    if (!g || $$('#p-grupos [data-grupo]').some((x) => x.dataset.grupo === g)) { toast('Indique un nombre de grupo nuevo.', true); return; }
    $('#p-grupos').insertAdjacentHTML('beforeend', htmlGrupo(g, { continua: true, comidaMin: 0, acumulativa: false, peligroso: false, bloquearExtras: false, hoja: 'DIURNA', departamento: g, horarios: ['08:00-16:00'] }));
    $('#p-nuevo-grupo').value = '';
  };
  $('#f-cfg').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = (id) => Number($(id).value);
    const np = {
      ...p, franjaDiurnaInicio: $('#p-fdi').value, franjaDiurnaFin: $('#p-fdf').value, umbralNocturnaHoras: n('#p-umbral'), maxTotalDia: n('#p-max12'),
      maxDiurna: n('#p-maxd'), maxMixta: n('#p-maxm'), maxNocturna: n('#p-maxn'), semanalDiurna: n('#p-semd'), semanalMixta: n('#p-semm'), semanalNocturna: n('#p-semn'),
      acumDiurna: n('#p-acd'), acumMixta: n('#p-acm'), acumSemanal: n('#p-acs'), factorExtra: n('#p-fe'), factorDiaLibre: n('#p-fdl'), factorExtraDiaLibre: n('#p-fedl'),
      redondeo: $('#p-red').value, clasificarPor: $('#p-clas').value, jefaturasPuedenAprobar: $('#p-jefap').value === '1',
      excel: { diaLibreFormato: $('#p-xdl').value, extrasDiaLibreColumna: $('#p-xedl').value, incluirSinHoras: $('#p-xsin').value === '1', hojaDetalle: $('#p-xdet').value === '1' },
      horasFijas: { feriado: n('#p-hff'), diaLibre: n('#p-hfl') },
      alertas: { ventanaFrecuentesDias: n('#p-av'), umbralFrecuentes: n('#p-au'), diasConsecutivosSinDescanso: n('#p-ad'), toleranciaExtrasDeclaradas: n('#p-at'), diasRegistroPosterior: n('#p-arp') },
      motivos: $('#p-motivos').value.split('\n').map((x) => x.trim()).filter(Boolean),
      feriado: structuredClone(p.feriado), grupos: {},
    };
    for (const i of $$('[data-fer]')) np.feriado[i.dataset.fer][i.dataset.c] = i.dataset.c === 'columnaExtras' ? i.value : Number(i.value);
    for (const caja of $$('#p-grupos [data-grupo]')) {
      const q = (s) => caja.querySelector(s);
      np.grupos[caja.dataset.grupo] = {
        continua: q('[data-k=continua]').checked, comidaMin: Number(q('[data-k=comidaMin]').value) || 0, acumulativa: q('[data-k=acumulativa]').checked,
        peligroso: q('[data-k=peligroso]').checked, bloquearExtras: q('[data-k=bloquearExtras]').checked, hoja: q('[data-k=hoja]').value,
        departamento: q('[data-k=departamento]').value.trim(), horarios: q('[data-k=horarios]').value.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean),
      };
    }
    if (!confirm(`Se creará una nueva versión vigente desde ${$('#p-vig').value}. Los registros pendientes desde esa fecha se recalcularán. ¿Continuar?`)) return;
    try {
      const r = await api('config', { metodo: 'POST', cuerpo: { vigenteDesde: $('#p-vig').value, nota: $('#p-nota').value, params: np } });
      toast(`Versión ${r.version.id} guardada · ${r.recalculados} pendiente(s) recalculados.${r.aviso ? ' ' + r.aviso : ''}`, false, 8000);
      await vistaConfig(cont);
    } catch (err) { toast(err.message, true, 8000); }
  });

  pintarFeriados();
  $('#pl-bajar').onclick = async () => { try { await descargarRespuesta(await api('plantilla', { binario: true }), 'plantilla.xlsx'); } catch (e) { toast(e.message, true); } };
  $('#pl-subir').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
    try { await api('plantilla', { metodo: 'POST', cuerpo: { base64: b64 } }); toast('Plantilla actualizada y verificada.'); await vistaConfig(cont); } catch (err) { toast(err.message, true, 8000); }
  };
  $('#pl-restaurar')?.addEventListener('click', async () => { if (!confirm('¿Volver a la plantilla original?')) return; await api('plantilla', { metodo: 'DELETE' }); toast('Plantilla original restaurada.'); await vistaConfig(cont); });
  $('#co-ver').onclick = vistaPreviaCorreo;
  $('#co-probar')?.addEventListener('click', async () => { try { const r = await api('resumen/enviar', { metodo: 'POST', cuerpo: { soloYo: true } }); toast(r.enviados ? 'Correo de prueba enviado.' : 'No hay nada que enviar o no se pudo enviar.', !r.enviados); } catch (e) { toast(e.message, true); } });
  $('#mt-recalc').onclick = async () => { try { const r = await api('recalcular', { metodo: 'POST' }); toast(`${r.recalculados} registro(s) pendientes recalculados.`); } catch (e) { toast(e.message, true); } };
  $('#bt-mes').onchange = pintarBitacora; pintarBitacora();
}

function htmlGrupo(g, d) {
  const ck = (k, t) => `<label><input type="checkbox" data-k="${k}" ${d[k] ? 'checked' : ''}> ${t}</label>`;
  return `<div class="grupo-config" data-grupo="${esc(g)}"><h3>${esc(g)}</h3>
    <div class="casillas">${ck('continua', 'Jornada continua (la comida cuenta como trabajada)')}${ck('acumulativa', 'Jornada acumulativa')}${ck('peligroso', 'Puesto peligroso / insalubre')}${ck('bloquearExtras', 'Bloquear horas extra')}</div>
    <div class="rejilla cuatro" style="margin-top:8px">
      <div class="campo"><label>Comida a restar (min, si no es continua)</label><input type="number" min="0" max="180" step="5" data-k="comidaMin" value="${esc(d.comidaMin || 0)}"></div>
      <div class="campo"><label>Hoja Excel</label><select data-k="hoja">${HOJAS_EXCEL.map((h) => `<option ${h === d.hoja ? 'selected' : ''}>${h}</option>`).join('')}</select></div>
      <div class="campo"><label>Departamento (Excel)</label><input data-k="departamento" value="${esc(d.departamento || '')}"></div>
      <div class="campo"><label>Horarios (HH:MM-HH:MM, separados por coma)</label><input data-k="horarios" value="${esc((d.horarios || []).join(', '))}"></div>
    </div></div>`;
}

function pintarFeriados() {
  const sec = $('#sec-feriados');
  const lista = structuredClone(S.base.feriados);
  const pintar = () => {
    lista.sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
    sec.innerHTML = `<h2>Feriados</h2><p class="pequeno suave">Determinan el pago según la modalidad del colaborador. Guardar recalcula los pendientes.</p>
      <div class="tabla-envoltura" style="max-height:420px"><table><thead><tr><th>Fecha</th><th>Nombre</th><th>Tipo</th><th></th></tr></thead><tbody>
      ${lista.map((f, i) => `<tr><td><input type="date" data-i="${i}" data-c="fecha" value="${esc(f.fecha)}" style="min-height:36px;padding:4px 6px"></td><td><input data-i="${i}" data-c="nombre" value="${esc(f.nombre)}" style="min-height:36px;padding:4px 6px"></td>
        <td><select data-i="${i}" data-c="tipo" style="min-height:36px;padding:4px 6px"><option value="obligatorio" ${f.tipo === 'obligatorio' ? 'selected' : ''}>Obligatorio</option><option value="no_obligatorio" ${f.tipo !== 'obligatorio' ? 'selected' : ''}>No obligatorio</option></select></td>
        <td><button class="boton claro mini" data-quitar="${i}" aria-label="Quitar">×</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="acciones" style="margin-top:8px"><button class="boton claro" id="fe-agregar">+ Agregar feriado</button><span style="flex:1"></span><button class="boton verde" id="fe-guardar">Guardar feriados</button></div>`;
  };
  pintar();
  sec.oninput = sec.onchange = (e) => { const i = e.target.dataset?.i; if (i !== undefined) lista[i][e.target.dataset.c] = e.target.value; };
  sec.onclick = async (e) => {
    if (e.target.dataset.quitar !== undefined) { lista.splice(Number(e.target.dataset.quitar), 1); pintar(); }
    if (e.target.id === 'fe-agregar') { lista.push({ fecha: S.base.hoy, nombre: '', tipo: 'obligatorio' }); pintar(); }
    if (e.target.id === 'fe-guardar') {
      try { const r = await api('feriados', { metodo: 'PUT', cuerpo: { lista } }); S.base.feriados = r.lista; toast(`Feriados guardados · ${r.recalculados} pendiente(s) recalculados.`); } catch (err) { toast(err.message, true, 6000); }
    }
  };
}

async function vistaPreviaCorreo() {
  try {
    const r = await api('resumen');
    const m = abrirModal(`<div class="cabeza"><h2>Vista previa del resumen diario</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
      ${r.resumenes.length ? `<select id="pv-sel">${r.resumenes.map((x, i) => `<option value="${i}">${esc(x.para)} — ${x.total} pendiente(s)</option>`).join('')}</select><p class="pequeno suave" id="pv-asunto"></p><iframe id="pv-html" style="width:100%;height:60vh;border:1px solid var(--borde);border-radius:8px" sandbox=""></iframe>` : '<div class="aviso ok">No hay registros pendientes: hoy no se enviaría ningún correo.</div>'}`, { ancho: 900 });
    const sel = m.raiz.querySelector('#pv-sel');
    if (sel) { const ver = () => { const x = r.resumenes[sel.value]; m.raiz.querySelector('#pv-asunto').textContent = 'Asunto: ' + x.asunto; m.raiz.querySelector('#pv-html').srcdoc = x.html; }; sel.onchange = ver; ver(); }
  } catch (e) { toast(e.message, true); }
}

async function pintarBitacora() {
  const caja = $('#bt-lista');
  try {
    const r = await api('bitacora?mes=' + encodeURIComponent($('#bt-mes').value));
    caja.innerHTML = !r.lista.length ? '<p class="suave pequeno">Sin movimientos en el mes.</p>' : `<div class="tabla-envoltura" style="max-height:420px"><table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Detalle</th></tr></thead><tbody>
      ${[...r.lista].reverse().slice(0, 500).map((x) => `<tr><td class="pequeno">${fechaHora(x.en)}</td><td class="pequeno">${esc(x.por)}</td><td>${esc(x.accion)}</td><td class="pequeno" style="max-width:420px;word-break:break-word">${esc(JSON.stringify(x.detalle))}</td></tr>`).join('')}
    </tbody></table></div>`;
  } catch (e) { caja.innerHTML = `<div class="aviso rojo">${esc(e.message)}</div>`; }
}

// ===================== usuarios (administración) =====================
export async function vistaUsuarios(cont) {
  await cargarBase();
  const us = [...S.base.usuarios].sort((a, b) => (a.rol === b.rol ? a.nombre.localeCompare(b.nombre) : a.rol === 'admin' ? -1 : 1));
  const cubiertos = new Set(us.filter((u) => u.activo !== false && u.rol === 'jefatura').flatMap((u) => u.grupos || []));
  const sinJefatura = S.base.grupos.filter((g) => !cubiertos.has(g));
  cont.innerHTML = `<section class="tarjeta"><div class="acciones" style="justify-content:space-between"><h2 style="margin:0">Usuarios</h2><button class="boton rojo" id="btn-nuevo-u">+ Nuevo usuario</button></div>
    <p class="pequeno suave">Las jefaturas ven, registran y aprueban solo sus grupos; administración ve todo. Todos los usuarios entran con la misma contraseña inicial; cambiarla en <i>Mi cuenta</i> es opcional.</p>
    ${sinJefatura.length ? `<div class="aviso amarillo">Grupos sin jefatura asignada (solo administración los aprueba): <b>${esc(sinJefatura.join(', '))}</b>.</div>` : ''}
    <div class="tabla-envoltura"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th><th>Grupos</th><th>Estado</th><th></th></tr></thead><tbody>
    ${us.map((u) => `<tr ${u.activo === false ? 'style="opacity:.55"' : ''}><td><b>${esc(u.nombre)}</b></td><td>${esc(u.email)}</td><td>${u.rol === 'admin' ? 'Administración' : 'Jefatura'}</td><td>${esc((u.grupos || []).join(', ') || (u.rol === 'admin' ? 'Todos' : ''))}</td>
      <td>${u.activo === false ? '<span class="etq cerrado">Inactivo</span>' : '<span class="etq aprobada">Activo</span>'}</td>
      <td class="acciones"><button class="boton claro mini" data-ed="${esc(u.email)}">Editar</button><button class="boton claro mini" data-rst="${esc(u.email)}">Restablecer clave</button></td></tr>`).join('')}
    </tbody></table></div></section>`;
  $('#btn-nuevo-u').onclick = () => modalUsuario(null);
  cont.querySelector('table').onclick = async (e) => {
    const ed = e.target.closest('[data-ed]')?.dataset.ed; const rst = e.target.closest('[data-rst]')?.dataset.rst;
    if (ed) modalUsuario(S.base.usuarios.find((u) => u.email === ed));
    if (rst && confirm(`¿Restablecer la contraseña de ${rst}? Volverá a la contraseña inicial.`)) {
      try { const r = await api('usuarios/restablecer', { metodo: 'POST', cuerpo: { email: rst } }); toast(`Contraseña restablecida a la inicial (${r.claveTemporal}). Comuníquela por un canal seguro.`, false, 8000); await vistaUsuarios(cont); } catch (err) { toast(err.message, true); }
    }
  };
}

function modalUsuario(u) {
  const nuevo = !u;
  const v = u || { email: '', nombre: '', rol: 'jefatura', grupos: [], activo: true };
  const m = abrirModal(`<div class="cabeza"><h2>${nuevo ? 'Nuevo usuario' : 'Editar usuario'}</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <form id="f-u" novalidate>
      <div class="rejilla dos">
        <div class="campo"><label>Correo</label><input id="u-email" type="email" value="${esc(v.email)}" ${nuevo ? '' : 'readonly'}></div>
        <div class="campo"><label>Nombre</label><input id="u-nombre" value="${esc(v.nombre)}"></div>
        <div class="campo"><label>Rol</label><select id="u-rol"><option value="jefatura">Jefatura</option><option value="admin">Administración</option></select></div>
        ${nuevo ? '' : `<div class="campo"><label>Estado</label><select id="u-activo"><option value="1">Activo</option><option value="0">Inactivo (sin acceso)</option></select></div>`}
      </div>
      <div class="campo"><label>Grupos a cargo</label><div class="casillas">${S.base.grupos.map((g) => `<label><input type="checkbox" value="${esc(g)}" ${(v.grupos || []).includes(g) ? 'checked' : ''}> ${esc(g)}</label>`).join('')}</div>
        <div class="ayuda">Obligatorio para jefaturas. En administración es informativo (ve todos los grupos).</div></div>
      <div class="acciones fin"><button type="button" class="boton claro" data-cerrar>Cancelar</button><button class="boton" type="submit">Guardar</button></div>
    </form>`, { ancho: 640 });
  const q = (s) => m.raiz.querySelector(s);
  q('#u-rol').value = v.rol; if (!nuevo) q('#u-activo').value = v.activo === false ? '0' : '1';
  q('#f-u').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cuerpo = { email: q('#u-email').value.trim(), nombre: q('#u-nombre').value.trim(), rol: q('#u-rol').value, grupos: $$('.casillas input:checked', m.raiz).map((x) => x.value), activo: nuevo ? true : q('#u-activo').value === '1' };
    try {
      const r = await api('usuarios', { metodo: 'POST', cuerpo });
      m.cerrar(); toast(r.claveInicial ? `Usuario creado. Contraseña: ${r.claveInicial}` : 'Usuario actualizado.', false, 8000);
      await vistaUsuarios($('#vista'));
    } catch (err) { toast(err.message, true, 6000); }
  });
}

// ===================== mi cuenta =====================
export async function vistaCuenta(cont) {
  const u = S.base.yo;
  cont.innerHTML = `<section class="tarjeta" style="max-width:560px"><h2>Mi cuenta</h2>
    <div class="datos" style="grid-template-columns:1fr 1fr"><div><span>Nombre</span>${esc(u.nombre)}</div><div><span>Correo</span>${esc(u.email)}</div><div><span>Rol</span>${u.rol === 'admin' ? 'Administración' : 'Jefatura'}</div><div><span>Grupos</span>${esc((u.grupos || []).join(', ') || 'Todos')}</div></div>
    <h3 style="margin-top:16px">Cambiar contraseña (opcional)</h3>
    <form id="f-clave" novalidate>
      <div class="campo"><label>Contraseña actual</label><input type="password" id="m-actual" autocomplete="current-password"></div>
      <div class="campo"><label>Nueva contraseña</label><input type="password" id="m-nueva" autocomplete="new-password"><div class="ayuda">Mínimo 8 caracteres, con letras y números.</div></div>
      <div class="campo"><label>Repita la nueva contraseña</label><input type="password" id="m-nueva2" autocomplete="new-password"></div>
      <button class="boton" type="submit">Cambiar contraseña</button>
    </form></section>`;
  $('#f-clave').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#m-nueva').value !== $('#m-nueva2').value) { toast('Las contraseñas nuevas no coinciden.', true); return; }
    try { await api('clave', { metodo: 'POST', cuerpo: { actual: $('#m-actual').value, nueva: $('#m-nueva').value } }); toast('Contraseña actualizada.'); e.target.reset(); } catch (err) { toast(err.message, true); }
  });
}
