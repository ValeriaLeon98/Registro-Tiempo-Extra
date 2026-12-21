import { api, $, $$, esc, toast, h2, fechaLarga, fechaCorta, fechaHora, abrirModal, TIPO_TXT, CAT_TXT, ESTADO_TXT } from './comun.js';
import { calcularJornada, versionVigente, fechaDeRegistro, textoFraccion } from './calc.js';

// colab: datos de la lista para el código escrito (turno, horario) o null si no está en la lista.
const estado = { cfg: null, colab: null, usuario: null, tocado: { feriado: false, turno: false, horario: false, fecha: false }, calc: null };
const modoJefatura = new URLSearchParams(location.search).get('modo') === 'jefatura';

// Reloj: se usa la hora del servidor (Costa Rica, UTC-6 sin horario de verano), no la del teléfono:
// sugiere la fecha de la jornada y no deja elegir fechas futuras.
const reloj = { desfase: 0 };
const ahoraCR = () => new Date(Date.now() + reloj.desfase - 6 * 3600e3);
const hoyCR = () => ahoraCR().toISOString().slice(0, 10);
const minutosAhora = () => { const d = ahoraCR(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const radio = (n) => $(`input[name=${n}]:checked`).value === 'si';
const setRadio = (n, si) => { $(`input[name=${n}][value=${si ? 'si' : 'no'}]`).checked = true; };

async function iniciar() {
  try {
    estado.cfg = await api('public/config');
  } catch (e) {
    $('#errores').textContent = 'No se pudo cargar la configuración. Revise su conexión e intente de nuevo.'; $('#errores').classList.remove('oculto');
    return;
  }
  const cfg = estado.cfg;
  if (cfg.ahora) reloj.desfase = Date.parse(cfg.ahora) - Date.now();
  $('#turno').innerHTML = '<option value="">Seleccione su turno…</option>' + Object.keys(cfg.grupos).map((g) => `<option>${esc(g)}</option>`).join('');
  $('#motivoCategoria').innerHTML = '<option value="">Seleccione…</option>' + cfg.motivos.map((m) => `<option>${esc(m)}</option>`).join('');
  sugerirFecha();
  if (modoJefatura) {
    try {
      const r = await api('yo');
      if (r.usuario) {
        estado.usuario = r.usuario;
        const a = $('#aviso-jefatura');
        a.innerHTML = `Registrando como <b>${esc(r.usuario.nombre)}</b> (${r.usuario.rol === 'admin' ? 'administración' : 'jefatura'}). <a href="/panel">Volver al panel</a>`;
        a.classList.remove('oculto');
      }
    } catch { /* continúa como formulario público */ }
  }
  recalcular();
  setInterval(recalcular, 60e3); // si el formulario queda abierto al pasar la medianoche, la fecha sugerida se actualiza
}

// Busca el código en la lista solo para sugerir turno y horario. No bloquea: el formulario es abierto.
let ultimoCodigo = null;
async function buscarCodigo() {
  const codigo = $('#codigo').value.trim();
  if (codigo === ultimoCodigo) return;
  ultimoCodigo = codigo; estado.colab = null; $('#info-codigo').textContent = '';
  misSolicitudes(codigo);
  if (!codigo) { recalcular(); return; }
  try {
    const r = await api('public/colaborador', { metodo: 'POST', cuerpo: { codigo } });
    if (codigo !== $('#codigo').value.trim()) return;
    if (r.encontrado) {
      estado.colab = r;
      if (!estado.tocado.turno && [...$('#turno').options].some((o) => o.value === r.grupo)) { $('#turno').value = r.grupo; ponerChips(); }
      if (!estado.tocado.horario && r.horarioInicio && r.horarioFin) { $('#horarioInicio').value = r.horarioInicio; $('#horarioFin').value = r.horarioFin; }
      $('#info-codigo').innerHTML = `✓ Código registrado · turno sugerido: <b>${esc(r.grupo)}</b> (puede cambiarlo).`;
    } else {
      $('#info-codigo').textContent = 'Este código no está en la lista: puede enviar igual y su jefatura lo verificará. Revise que esté bien escrito.';
    }
  } catch { /* sin conexión: se valida al enviar */ }
  recalcular();
}

function horariosGrupo() { return estado.cfg.grupos[$('#turno').value]?.horarios || []; }
function ponerChips() {
  $('#chips-horario').innerHTML = horariosGrupo().map((h) => `<button type="button" class="chip" data-h="${esc(h)}">${esc(h.replace('-', ' a '))}</button>`).join('');
}
function usarPrimerHorario() { const h = horariosGrupo()[0]; if (h) { const [a, b] = h.split('-'); $('#horarioInicio').value = a; $('#horarioFin').value = b; } }
const palabras = (t) => t.trim().split(/\s+/).filter(Boolean).length;

function paramsPara(fecha) {
  const v = versionVigente(estado.cfg.versiones, fecha || hoyCR());
  return v.params;
}

/**
 * Fecha abierta: el colaborador elige el día que trabajó (no puede ser futura). Mientras no la cambie, se sugiere hoy,
 * o ayer si la jornada empezó ayer y cruzó la medianoche.
 */
function sugerirFecha() {
  const f = $('#fecha');
  f.max = hoyCR();
  if (!estado.tocado.fecha) f.value = fechaDeRegistro(hoyCR(), minutosAhora(), $('#entrada').value, $('#salida').value);
}
function fechaJornada() { return $('#fecha').value; }

function datosFormulario() {
  const libre = radio('libre');
  return {
    codigo: $('#codigo').value.trim(), nombre: $('#nombre').value.trim(), turno: $('#turno').value, fecha: fechaJornada(),
    horarioInicio: libre ? '' : $('#horarioInicio').value, horarioFin: libre ? '' : $('#horarioFin').value, entrada: $('#entrada').value, salida: $('#salida').value,
    motivoCategoria: $('#motivoCategoria').value, motivo: $('#motivo').value.trim(),
    // Las horas (extra, feriado y día libre) las calcula el sistema con la entrada y la salida.
    declaradoFeriado: radio('feriado'), horasFeriadoDeclaradas: null,
    declaradoDiaLibre: libre, horasDiaLibreDeclaradas: null,
    extrasDeclaradas: null,
  };
}

function pintarFecha(f) {
  const hoy = hoyCR();
  const dias = f && f <= hoy ? Math.round((Date.parse(hoy) - Date.parse(f)) / 864e5) : 0;
  const ayuda = $('#ayuda-fecha');
  ayuda.classList.toggle('alerta-fecha', !!f && (f > hoy || dias >= 2));
  ayuda.innerHTML = !f ? 'Elija el día que trabajó.'
    : f > hoy ? 'La fecha no puede ser futura.'
      : dias === 0 ? `${fechaLarga(f)} (hoy). Si su jornada pasó la medianoche, use la fecha en que <b>entró</b>.`
        : dias === 1 ? `${fechaLarga(f)} (ayer).`
          : `${fechaLarga(f)}: hace ${dias} días. Registre sus horas lo antes posible; su jefatura verá que se registró después.`;
}

function pintarResultado(c, d) {
  const caja = $('#resultado-auto');
  const pon = (titulo, valor, detalle, vacio = false) => {
    caja.classList.toggle('vacio', vacio);
    caja.querySelector('.res-titulo').textContent = titulo;
    caja.querySelector('.res-valor').innerHTML = valor;
    caja.querySelector('.res-detalle').innerHTML = detalle;
  };
  if (!d.turno) return pon('Tiempo extra realizado', '—', 'Seleccione su turno (punto 1) y escriba su hora de entrada y de salida.', true);
  if (!d.entrada || !d.salida) return pon('Tiempo extra realizado', '—', 'Escriba su hora real de entrada y de salida: el tiempo extra se calcula solo.', true);
  if (!d.declaradoDiaLibre && (!d.horarioInicio || !d.horarioFin)) return pon('Tiempo extra realizado', '—', 'Indique su horario asignado.', true);
  if (!c || !c.ok) return pon('Tiempo extra realizado', '—', esc(c?.errores?.[0] || 'Revise la hora de entrada y de salida.'), true);
  const h = c.horas;
  const extra = h.extras + h.extrasDiaLibre + h.extrasFeriado;
  const base = `${h2(c.horasTrabajadas)} h trabajadas · jornada ${TIPO_TXT[c.tipoJornada].toLowerCase()}${c.minutosComida ? ` · se restaron ${c.minutosComida} min de comida` : ''}`;
  if (c.categoria === 'DIA_LIBRE') {
    return pon('Día libre trabajado', `${h2(h.diaLibre)} h <small>en día libre</small>${extra ? ` + ${h2(extra)} h <small>extra</small>` : ''}`,
      `${base}. Se reportan ${h2(h.diaLibre)} h en HRS DÍA LIBRE. Su jefatura revisa y aprueba o no el día libre.`);
  }
  if (c.categoria === 'FERIADO') {
    return pon(`Feriado: ${esc(c.feriado.nombre)}`, `${h2(h.feriado)} h <small>en feriado</small>${extra ? ` + ${h2(extra)} h <small>extra</small>` : ''}`,
      `${base}. Se reportan ${h2(h.feriado)} h en HRS FERIADO.`);
  }
  pon('Tiempo extra realizado', `${h2(extra)} h <small>${extra ? `(${textoFraccion(extra)})` : ''}</small>`,
    extra ? `${base} · ${h2(c.ordinarias)} h ordinarias (máx. ${h2(c.limite)} h).` : `${base}: no supera su jornada ordinaria de ${h2(c.limite)} h, así que no hay tiempo extra.`);
}

function recalcular() {
  if (!estado.cfg) return;
  sugerirFecha();
  const d = datosFormulario();
  pintarFecha(d.fecha);
  const fer = estado.cfg.feriados.find((f) => f.fecha === d.fecha);
  // El feriado se sugiere con el calendario (el colaborador puede cambiarlo; si no coincide, queda para revisión)
  if (!estado.tocado.feriado && d.fecha) setRadio('feriado', !!fer);
  const fijas = paramsPara(d.fecha).horasFijas || {};
  const nFer = Number(fijas.feriado) || 0;
  $('#fijas-libre').textContent = h2(Number(fijas.diaLibre) || 8);
  $('#info-feriado').innerHTML = (d.fecha ? (fer ? `📅 El ${fechaLarga(d.fecha)} es feriado <b>${fer.tipo === 'obligatorio' ? 'obligatorio' : 'no obligatorio'}</b>: ${esc(fer.nombre)}.` : 'La fecha no está en el calendario de feriados: si marca Sí, su jefatura lo verificará.') : '')
    + (nFer ? ` Si trabajó el feriado se reportan <b>${h2(nFer)} h</b> en HRS FERIADO.` : '');
  $('#caja-horario').classList.toggle('oculto', d.declaradoDiaLibre);
  $('#aviso-medianoche').classList.toggle('oculto', !(d.entrada && d.salida && d.salida <= d.entrada));
  const okHoras = d.turno && d.entrada && d.salida && d.fecha && (d.declaradoDiaLibre || (d.horarioInicio && d.horarioFin));
  if (!okHoras) { estado.calc = null; pintarResultado(null, d); return; }
  const c = calcularJornada({ ...d, grupo: d.turno, modalidad: estado.colab?.modalidad || 'quincenal', feriados: estado.cfg.feriados }, paramsPara(d.fecha));
  estado.calc = c;
  pintarResultado(c, d);
}

function validarLocal(d) {
  const e = [];
  const marcar = (id, cond) => { $(id).classList.toggle('invalido', cond); if (cond) e.push(id); };
  marcar('#codigo', !d.codigo); marcar('#nombre', palabras(d.nombre) < 2); marcar('#turno', !d.turno);
  marcar('#fecha', !d.fecha || d.fecha > hoyCR());
  marcar('#horarioInicio', !d.declaradoDiaLibre && !d.horarioInicio); marcar('#horarioFin', !d.declaradoDiaLibre && !d.horarioFin);
  marcar('#entrada', !d.entrada); marcar('#salida', !d.salida);
  marcar('#motivoCategoria', !d.motivoCategoria); marcar('#motivo', d.motivo.length < 5);
  return e;
}

function htmlResumen(c, d) {
  const cat = c.categoria === 'FERIADO' ? `<span class="etq feriado">Feriado ${c.feriado.tipo === 'obligatorio' ? 'obligatorio' : 'no obligatorio'}</span>` : c.categoria === 'DIA_LIBRE' ? '<span class="etq libre">Día libre</span>' : '';
  const alertas = c.alertas.map((a) => `<div class="aviso ${a.nivel === 'rojo' ? 'rojo' : 'amarillo'}">${a.nivel === 'rojo' ? '⛔' : '⚠️'} ${esc(a.mensaje)}${a.nivel === 'amarillo' ? ' <i>(quedará marcado para revisión)</i>' : ''}</div>`).join('');
  const filasHoras = [
    ['Horas extra (1,5)', c.horas.extras], ['Día libre', c.horas.diaLibre], ['Extras en día libre', c.horas.extrasDiaLibre],
    ['Feriado', c.horas.feriado], ['Extras en feriado', c.horas.extrasFeriado], ['Horas nocturnas adicionales', c.horas.nocturnas],
  ].filter(([, v]) => v > 0).map(([k, v]) => `<tr><td>${k}</td><td class="num">${h2(v)}</td></tr>`).join('');
  return `<div class="cabeza"><h2>Resumen antes de enviar</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <p><b>${esc(d.nombre)}</b> · Código ${esc(d.codigo)} · ${esc(d.turno)}<br>${fechaLarga(d.fecha)} · ${d.declaradoDiaLibre ? 'Día libre' : `Horario ${esc(d.horarioInicio)}–${esc(d.horarioFin)}`} · Real ${esc(d.entrada)}–${esc(d.salida)}${c.cruzaMedianoche ? ' (día siguiente)' : ''}</p>
    <div>Tipo de jornada: <span class="etq ${c.tipoJornada.toLowerCase()}">${TIPO_TXT[c.tipoJornada]}</span> ${cat}</div>
    <div class="resumen-grid">
      <div class="kpi"><span>Trabajadas</span><b>${h2(c.horasTrabajadas)}</b></div>
      <div class="kpi"><span>Ordinarias</span><b>${h2(c.ordinarias)}</b></div>
      <div class="kpi destacado"><span>Extras</span><b>${h2(c.extras)}</b></div>
      <div class="kpi"><span>En franja nocturna</span><b>${h2(c.horasNocturnas)}</b></div>
    </div>
    ${filasHoras ? `<table><tbody>${filasHoras}</tbody></table>` : ''}
    <p class="pequeno suave">Límite ordinario aplicado: ${h2(c.limite)} h (legal ${h2(c.limiteLegal)} h${d.declaradoDiaLibre ? '' : `, pactado ${h2(c.limitePactado)} h`})${c.minutosComida ? ` · Se restaron ${c.minutosComida} min de comida (jornada no continua)` : ''}.</p>
    ${alertas}
    ${c.bloqueo ? `<div class="aviso rojo">${esc(c.bloqueo)}</div>` : ''}
    <div class="acciones fin" style="margin-top:12px"><button class="boton claro" data-cerrar>Corregir datos</button><button class="boton rojo" id="btn-enviar" ${c.bloqueo ? 'disabled' : ''}>Confirmar y enviar</button></div>`;
}

async function enviar(d, modal) {
  const b = modal.raiz.querySelector('#btn-enviar'); b.disabled = true; b.textContent = 'Enviando…';
  try {
    const ruta = estado.usuario ? 'registros' : 'public/registro';
    const r = await api(ruta, { metodo: 'POST', cuerpo: d });
    const reg = r.registro || r;
    modal.cerrar();
    $('#formulario').classList.add('oculto');
    const ex = $('#exito');
    ex.innerHTML = `<div style="font-size:2.4rem">✅</div><h2>Solicitud enviada</h2><p>Su número de solicitud es:</p>
      <div class="comprobante">${esc(reg.comprobante)}</div>
      <p><span class="etq pendiente">${ESTADO_TXT.pendiente}</span></p>
      <p class="suave">${esc(reg.nombre)} · ${fechaLarga(reg.fecha)}<br>${h2(reg.calc.extras)} h extra · jornada ${TIPO_TXT[reg.calc.tipoJornada].toLowerCase()} · ${CAT_TXT[reg.calc.categoria]}</p>
      ${reg.tardio ? '<div class="aviso amarillo">Se envió después del límite del corte: se pagará en el siguiente corte conservando la fecha real.</div>' : ''}
      <p class="pequeno suave">Su jefatura o administración la revisará. Desde ya puede verla, con todas sus solicitudes, en <b>Consultar horas extra</b> con solo su código.</p>
      <div class="acciones" style="justify-content:center"><button class="boton" id="otra">Registrar otra jornada</button><button class="boton claro" id="ver-estado">Ver mis solicitudes</button>${estado.usuario ? '<a class="boton claro" href="/panel">Volver al panel</a>' : ''}</div>`;
    ex.classList.remove('oculto');
    ex.scrollIntoView({ behavior: 'smooth' });
    $('#ver-estado').onclick = () => { $('#q-codigo').value = d.codigo; mostrarPestana('consultar'); consultar(); };
    $('#otra').onclick = () => {
      ex.classList.add('oculto'); $('#formulario').classList.remove('oculto');
      for (const id of ['#entrada', '#salida', '#motivo']) $(id).value = '';
      estado.tocado.feriado = false; estado.tocado.fecha = false;
      setRadio('libre', false);
      ultimoCodigo = null; buscarCodigo();
      recalcular(); window.scrollTo({ top: 0, behavior: 'smooth' });
    };
  } catch (e) {
    b.disabled = false; b.textContent = 'Confirmar y enviar';
    toast(e.message, true, 6000);
    if (e.status === 409) modal.cerrar();
  }
}

// ---------- eventos ----------
$('#codigo').addEventListener('change', buscarCodigo);
$('#codigo').addEventListener('blur', buscarCodigo);
$('#codigo').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#nombre').focus(); } });
$('#nombre').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#turno').focus(); } });
$('#turno').addEventListener('change', () => { estado.tocado.turno = true; ponerChips(); if (!estado.tocado.horario) usarPrimerHorario(); recalcular(); });
$('#chips-horario').addEventListener('click', (e) => { const c = e.target.closest('[data-h]'); if (!c) return; const [a, b] = c.dataset.h.split('-'); $('#horarioInicio').value = a; $('#horarioFin').value = b; estado.tocado.horario = true; recalcular(); });
for (const id of ['#horarioInicio', '#horarioFin']) $(id).addEventListener('change', () => { estado.tocado.horario = true; });
$$('input[name=feriado]').forEach((x) => x.addEventListener('change', () => { estado.tocado.feriado = true; recalcular(); }));
$$('input[name=libre]').forEach((x) => x.addEventListener('change', recalcular));
for (const ev of ['input', 'change']) $('#fecha').addEventListener(ev, () => { estado.tocado.fecha = true; estado.tocado.feriado = false; });
for (const id of ['#fecha', '#horarioInicio', '#horarioFin', '#entrada', '#salida']) { $(id).addEventListener('input', recalcular); $(id).addEventListener('change', recalcular); }

$('#formulario').addEventListener('submit', (e) => {
  e.preventDefault();
  recalcular();
  const d = datosFormulario();
  const errs = validarLocal(d);
  const caja = $('#errores');
  if (errs.length) {
    caja.textContent = 'Complete los campos marcados en rojo.'; caja.classList.remove('oculto');
    $(errs[0]).scrollIntoView({ behavior: 'smooth', block: 'center' }); $(errs[0]).focus();
    return;
  }
  caja.classList.add('oculto');
  if (!estado.calc || !estado.calc.ok) { caja.textContent = estado.calc?.errores?.[0] || 'Revise las horas.'; caja.classList.remove('oculto'); return; }
  const m = abrirModal(htmlResumen(estado.calc, d), { ancho: 640 });
  m.raiz.querySelector('#btn-enviar').onclick = () => enviar(d, m);
});

// ---------- pestañas: registrar / consultar ----------
function mostrarPestana(cual) {
  const consultarActiva = cual === 'consultar';
  $('#vista-registrar').classList.toggle('oculto', consultarActiva); $('#vista-consultar').classList.toggle('oculto', !consultarActiva);
  $('#tab-registrar').classList.toggle('activo', !consultarActiva); $('#tab-consultar').classList.toggle('activo', consultarActiva);
  $('#tab-registrar').setAttribute('aria-selected', String(!consultarActiva)); $('#tab-consultar').setAttribute('aria-selected', String(consultarActiva));
  try { history.replaceState(null, '', consultarActiva ? '#consultar' : location.pathname + location.search); } catch { /* vista previa */ }
  if (consultarActiva && !$('#q-codigo').value) $('#q-codigo').focus();
}
$('#tab-registrar').onclick = () => mostrarPestana('registrar');
$('#tab-consultar').onclick = () => mostrarPestana('consultar');

// ---------- consulta por código: todas las solicitudes por corte, con su estado ----------
const ESTADO_CORTE = { abierto: ['En curso', 'abierto'], cerrado: ['Cerrado', 'cerrado'] };
const ESTADO_COLAB = { aprobada: ['Aprobada', 'aprobada'], pendiente: ['En validación', 'pendiente'], rechazada: ['No aprobada', 'rechazada'] };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
function detalleHoras(h) {
  return [
    h.extrasDiaLibre && `${h2(h.extrasDiaLibre)} h extra en día libre`,
    h.diaLibre && `${h2(h.diaLibre)} h día libre`,
    h.feriado && `${h2(h.feriado)} h feriado`,
    h.extrasFeriado && `${h2(h.extrasFeriado)} h extra en feriado`,
    h.nocturnas && `${h2(h.nocturnas)} h nocturnas`,
  ].filter(Boolean);
}
function htmlTotales(t, chico = false, titulo = 'Horas extra aprobadas') {
  const items = [[titulo, t.extras, true], ['Día libre', t.diaLibre], ['Feriado', t.feriado], ['Extras en feriado', t.extrasFeriado]]
    .filter(([, v, siempre]) => siempre || v > 0);
  return `<div class="totales-consulta${chico ? ' chico' : ''}">${items.map(([k, v]) => `<div><b>${h2(v)}</b><span>${k}</span></div>`).join('')}</div>`;
}
function resumenValidacion(t) {
  const partes = [`${h2(t.extras)} h extra`, t.diaLibre && `${h2(t.diaLibre)} h día libre`, t.feriado && `${h2(t.feriado)} h feriado`, t.extrasFeriado && `${h2(t.extrasFeriado)} h extra en feriado`].filter(Boolean);
  return partes.join(' · ');
}
function conteos(d) {
  return [
    d.aprobadas && `<span class="etq aprobada">✓ ${plural(d.aprobadas, 'aprobada', 'aprobadas')}</span>`,
    d.enValidacion && `<span class="etq pendiente">⏳ ${d.enValidacion} en validación</span>`,
    d.rechazadas && `<span class="etq rechazada">✕ ${plural(d.rechazadas, 'no aprobada', 'no aprobadas')}</span>`,
  ].filter(Boolean).join(' ');
}
function lineaSolicitud(r) {
  const [txtEstado, claseEstado] = ESTADO_COLAB[r.estado] || [r.estado, 'gris'];
  const extra = r.horas.extras + r.horas.extrasDiaLibre;
  const otros = detalleHoras({ ...r.horas, extrasDiaLibre: r.horas.extras ? r.horas.extrasDiaLibre : 0 });
  const tipo = r.categoria && r.categoria !== 'NORMAL' ? ` · ${esc(CAT_TXT[r.categoria])}` : '';
  const trabajadas = r.horasTrabajadas != null ? ` · ${h2(r.horasTrabajadas)} h registradas` : '';
  return `<li class="linea-hora estado-${claseEstado}">
    <div class="lh-fecha"><b>${esc(fechaCorta(r.fecha))}</b><span>${esc(r.entrada)}–${esc(r.salida)}</span></div>
    <div class="lh-detalle">
      <span><span class="etq ${claseEstado}">${txtEstado}</span>${trabajadas}${tipo}</span>
      ${otros.length ? `<span>${otros.map(esc).join(' · ')}</span>` : ''}
      ${r.estado === 'rechazada' && r.motivoRechazo ? `<span class="motivo-rechazo">Motivo: ${esc(r.motivoRechazo)}</span>` : ''}
      ${r.tardio ? '<span class="etq tardio">Enviada tarde: se paga en este corte</span>' : ''}
      <span class="pequeno suave">${esc(r.solicitud)}${r.motivo ? ` · ${esc(r.motivo)}` : ''}${r.enviadoEn ? ` · enviada ${esc(fechaHora(r.enviadoEn))}` : ''}</span>
    </div>
    <div class="lh-horas"><b>${h2(extra)}</b><span>h extra</span></div>
  </li>`;
}
function htmlConsulta(d) {
  const notas = [
    d.enValidacion && `<div class="aviso amarillo">⏳ ${d.enValidacion === 1 ? 'Tiene 1 solicitud en validación' : `Tiene ${d.enValidacion} solicitudes en validación`}: <b>${resumenValidacion(d.totalesValidacion)}</b>. Se suman a sus horas aprobadas cuando su jefatura las apruebe.</div>`,
    d.rechazadas && `<div class="aviso rojo">✕ ${d.rechazadas === 1 ? '1 solicitud no fue aprobada' : `${d.rechazadas} solicitudes no fueron aprobadas`}: vea el motivo abajo. Si tiene dudas, consulte a su jefatura.</div>`,
  ].filter(Boolean).join('');
  const cabeza = `<div class="tarjeta consulta-cabeza">
      <div class="consulta-quien"><span class="insignia verde" aria-hidden="true">✓</span><div><b>${esc(d.nombre || 'Colaborador')}</b><div class="pequeno suave">Código ${esc(d.codigo)} · ${plural(d.solicitudes, 'solicitud registrada', 'solicitudes registradas')}</div></div></div>
      ${d.solicitudes ? `<div class="conteos-consulta">${conteos(d)}</div>${htmlTotales(d.totales)}` : '<p class="suave" style="margin:12px 0 0">Todavía no tiene solicitudes de horas extra registradas.</p>'}
      ${notas}
    </div>`;
  const cortes = d.cortes.map((g) => {
    const c = g.corte; const [txtEstado, claseEstado] = ESTADO_CORTE[c?.estado] || ['', 'gris'];
    const val = g.totalesValidacion || {};
    const hayVal = g.registros.some((r) => r.estado === 'pendiente');
    return `<section class="tarjeta corte-consulta">
      <div class="cc-cabeza">
        <div><h3>${c ? `Corte ${esc(c.nombre)}` : 'Sin corte asignado'}</h3>
          ${c ? `<div class="pequeno suave">Pago: <b>${esc(fechaLarga(c.fechaPago))}</b> · Excel ${esc(c.archivo.replace(/\.xlsx$/, ''))}</div>` : ''}</div>
        ${txtEstado ? `<span class="etq ${claseEstado}">${txtEstado}</span>` : ''}
      </div>
      ${htmlTotales(g.totales, true, 'h extra aprobadas')}
      ${hayVal ? `<div class="pequeno cc-validacion">⏳ En validación: <b>${resumenValidacion(val)}</b></div>` : ''}
      <ul class="lista-horas">${g.registros.map(lineaSolicitud).join('')}</ul>
    </section>`;
  }).join('');
  return cabeza + cortes;
}
// Resumen en el formulario: al escribir el código se ven sus solicitudes recientes (evita registrar dos veces el mismo día).
async function misSolicitudes(codigo) {
  const caja = $('#mis-solicitudes');
  caja.innerHTML = ''; caja.classList.add('oculto');
  if (!codigo || estado.usuario) return;
  try {
    const d = await api('public/consulta', { metodo: 'POST', cuerpo: { codigo } });
    if (codigo !== $('#codigo').value.trim() || !d.solicitudes) return;
    const recientes = d.cortes.flatMap((g) => g.registros).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)).slice(0, 3);
    caja.innerHTML = `<div class="ms-cabeza"><b>Sus solicitudes (${d.solicitudes})</b> ${conteos(d)}</div>
      <ul>${recientes.map((r) => { const [t, cl] = ESTADO_COLAB[r.estado] || [r.estado, 'gris']; return `<li><span class="ms-fecha">${esc(fechaCorta(r.fecha))}</span> ${esc(r.entrada)}–${esc(r.salida)} · ${h2(r.horas.extras + r.horas.extrasDiaLibre)} h extra <span class="etq ${cl}">${t}</span></li>`; }).join('')}</ul>
      <button type="button" class="enlace" id="ver-mis-solicitudes">Ver todas mis solicitudes</button>`;
    caja.classList.remove('oculto');
    $('#ver-mis-solicitudes').onclick = () => { $('#q-codigo').value = codigo; mostrarPestana('consultar'); consultar(); };
  } catch { /* sin datos o sin conexión: no se muestra */ }
}
async function consultar() {
  const codigo = $('#q-codigo').value.trim();
  $('#q-codigo').classList.toggle('invalido', !codigo);
  const res = $('#resultado-consulta');
  if (!codigo) { res.innerHTML = '<div class="aviso rojo">Escriba su código de colaborador.</div>'; return; }
  const b = $('#f-consulta button[type=submit]'); b.disabled = true; b.textContent = 'Consultando…';
  try {
    const r = await api('public/consulta', { metodo: 'POST', cuerpo: { codigo } });
    res.innerHTML = htmlConsulta(r);
  } catch (e) { res.innerHTML = `<div class="aviso rojo">${esc(e.message)}</div>`; }
  finally { b.disabled = false; b.textContent = 'Consultar'; }
}
$('#f-consulta').addEventListener('submit', (e) => { e.preventDefault(); consultar(); });

if (location.hash === '#consultar') mostrarPestana('consultar');
iniciar();
