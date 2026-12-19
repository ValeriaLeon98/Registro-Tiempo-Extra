// Panel de jefaturas y administración: registros, aprobación y totales.
import { api, $, $$, esc, toast, h2, fechaLarga, fechaCorta, fechaHora, colones, TIPO_TXT, CAT_TXT, ESTADO_TXT, ESTADO_PLURAL, etiquetaTipo, abrirModal, pedirTexto, opcionesFraccion } from './comun.js';
import { calcularJornada, normalizarTexto } from './calc.js';
import { S, esAdmin, cargarBase, cargarRegistros, paramsPara, gruposPropios, nombreCorte, corteAbierto, horasDe, corte, excelDeCorte } from './panel-estado.js';
import { vistaCortes, vistaColaboradores, vistaConfig, vistaUsuarios, vistaCuenta } from './panel-gestion.js';

const VISTAS = { registros: vistaRegistros, totales: vistaTotales, cortes: vistaCortes, colaboradores: vistaColaboradores, config: vistaConfig, usuarios: vistaUsuarios, cuenta: vistaCuenta };

// ===================== arranque =====================
async function iniciar() {
  let r;
  try { r = await api('yo'); } catch { r = { usuario: null }; }
  if (!r.usuario) { location.href = '/'; return; }
  try { await cargarBase(); } catch (e) { $('#vista').innerHTML = `<div class="aviso rojo">${esc(e.message)}</div>`; return; }
  const u = S.base.yo;
  $('#yo-nombre').innerHTML = `${esc(u.nombre)} · <span class="suave">${u.rol === 'admin' ? 'Administración' : 'Jefatura ' + esc((u.grupos || []).join(', '))}</span>`;
  if (!esAdmin()) $$('#nav [data-admin]').forEach((b) => b.remove());
  if (!esAdmin() && (u.grupos || []).length === 1) S.filtro.grupo = u.grupos[0];
  $('#nav').addEventListener('click', (e) => { const b = e.target.closest('[data-vista]'); if (b) location.hash = b.dataset.vista; });
  window.addEventListener('hashchange', mostrarVista);
  $('#btn-salir').onclick = async () => { await api('logout', { metodo: 'POST' }).catch(() => {}); location.href = '/'; };
  mostrarVista();
}

export async function mostrarVista() {
  let v = location.hash.slice(1) || 'registros';
  if (!VISTAS[v] || (!esAdmin() && (v === 'config' || v === 'usuarios'))) v = 'registros';
  $$('#nav [data-vista]').forEach((b) => b.classList.toggle('activo', b.dataset.vista === v));
  $('#nav [data-vista].activo')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const cont = $('#vista');
  cont.classList.add('cargando');
  try { await VISTAS[v](cont); } catch (e) { cont.innerHTML = `<div class="aviso rojo">${esc(e.message)}</div>`; if (e.status === 401) location.href = '/'; }
  finally { cont.classList.remove('cargando'); }
}

// ===================== utilidades de registros =====================
const alertasRojas = (r) => (r.alertasTodas || []).filter((a) => a.nivel === 'rojo');
const alertasAmar = (r) => (r.alertasTodas || []).filter((a) => a.nivel !== 'rojo');

function etqAlertas(r) {
  const ro = alertasRojas(r); const am = alertasAmar(r);
  return [
    ro.length ? `<span class="etq alerta-roja" title="${esc(ro.map((a) => a.mensaje).join('\n'))}">⛔ ${ro.length}</span>` : '',
    am.length ? `<span class="etq alerta-amarilla" title="${esc(am.map((a) => a.mensaje).join('\n'))}">⚠ ${am.length}</span>` : '',
  ].join(' ');
}
function etqOtras(r) {
  const h = horasDe(r); const p = [];
  if (r.calc.categoria === 'FERIADO') p.push(`<span class="etq feriado">Feriado ${h2(h.feriado)}${h.extrasFeriado ? ` + ${h2(h.extrasFeriado)} ext.` : ''}</span>`);
  if (r.calc.categoria === 'DIA_LIBRE') p.push(`<span class="etq libre">Libre ${h2(h.diaLibre)}${h.extrasDiaLibre ? ` + ${h2(h.extrasDiaLibre)} ext.` : ''}</span>`);
  if (h.nocturnas) p.push(`<span class="etq nocturna">Noct. ${h2(h.nocturnas)}</span>`);
  if (r.tardio) p.push('<span class="etq tardio">Tardío</span>');
  if (r.corregido) p.push('<span class="etq tardio">Corregido</span>');
  if (r.bono?.tiene) p.push(`<span class="etq tardio">Bono ${colones(r.bono.monto)}</span>`);
  return p.join(' ');
}

function filtrados({ ignorarGrupo = false, ignorarEstado = false } = {}) {
  const f = S.filtro; const t = normalizarTexto(f.texto);
  return S.registros.filter((r) => (ignorarGrupo || f.grupo === 'Todos' || r.grupo === f.grupo)
    && (ignorarEstado || r.estado === f.estado)
    && (!f.desde || r.fecha >= f.desde) && (!f.hasta || r.fecha <= f.hasta)
    && (!t || normalizarTexto(r.nombre).includes(t) || normalizarTexto(r.codigo).includes(t))
    && (!f.soloAlertas || (r.alertasTodas || []).length))
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.nombre.localeCompare(b.nombre)));
}

function gruposTabs() { return esAdmin() ? S.base.grupos : gruposPropios(); }

export function opcionesCorte(sel, { conAbiertos = true } = {}) {
  const cs = [...S.base.cortes].sort((a, b) => (a.inicio < b.inicio ? 1 : -1));
  return [
    conAbiertos ? `<option value="abiertos" ${sel === 'abiertos' ? 'selected' : ''}>Cortes abiertos</option>` : '',
    ...cs.map((c) => `<option value="${esc(c.id)}" ${sel === c.id ? 'selected' : ''}>${esc(c.nombre)} — ${c.estado === 'cerrado' ? 'cerrado' : 'abierto'}</option>`),
    `<option value="sin-corte" ${sel === 'sin-corte' ? 'selected' : ''}>Sin corte asignado</option>`,
  ].join('');
}

// ===================== vista: registros =====================
// Tablero visual: 1) estado del corte (en validación / aprobadas / rechazadas), 2) matriz por área y turno,
// 3) lista agrupada por área. Cada número del tablero es un filtro: un clic y la lista muestra exactamente eso.
const ESTADOS = ['pendiente', 'aprobada', 'rechazada'];
const ESTADO_TILE = {
  pendiente: { icono: '⏳', sub: 'Por aprobar' },
  aprobada: { icono: '✓', sub: 'Van al Excel del corte' },
  rechazada: { icono: '✕', sub: 'No se pagan' },
};
async function vistaRegistros(cont) {
  await cargarRegistros();
  const f = S.filtro;
  const c = corte(S.corteSel);
  cont.innerHTML = `
  <section class="tarjeta filtros-tarjeta">
    <div class="filtros">
      <div class="campo"><label for="f-corte">Corte</label><select id="f-corte">${opcionesCorte(S.corteSel)}</select></div>
      <div class="campo"><label for="f-texto">Colaborador o código</label><input id="f-texto" type="search" placeholder="Nombre o código" value="${esc(f.texto)}"></div>
      <div class="campo filtro-extra"><label for="f-desde">Fecha desde</label><input type="date" id="f-desde" value="${esc(f.desde)}" ${c ? `min="${c.inicio}" max="${c.fin}"` : ''}></div>
      <div class="campo filtro-extra"><label for="f-hasta">Fecha hasta</label><input type="date" id="f-hasta" value="${esc(f.hasta)}" ${c ? `min="${c.inicio}" max="${c.fin}"` : ''}></div>
      <div class="campo filtro-extra"><label for="f-alertas">Mostrar</label><select id="f-alertas"><option value="">Todos</option><option value="1" ${f.soloAlertas ? 'selected' : ''}>Solo con alertas</option></select></div>
      <button type="button" class="boton claro mas-filtros" id="btn-mas-filtros">Más filtros</button>
      <a class="boton rojo" href="/registro?modo=jefatura">+ Nuevo registro</a>
    </div>
    <div id="info-corte" class="info-corte"></div>
  </section>
  <section id="tablero" class="tablero" aria-label="Estado de las solicitudes"></section>
  <section id="por-area" class="tarjeta por-area" aria-label="Solicitudes por área y turno"></section>
  <div id="lista-cabeza" class="lista-cabeza"></div>
  <div id="lista"></div>
  <div id="barra" class="barra-masiva oculto"></div>`;

  // Si el filtro de fechas quedó fuera del corte elegido, se ajusta para no ocultar registros sin avisar
  if (c) { if (f.desde && (f.desde < c.inicio || f.desde > c.fin)) f.desde = ''; if (f.hasta && (f.hasta < c.inicio || f.hasta > c.fin)) f.hasta = ''; $('#f-desde').value = f.desde; $('#f-hasta').value = f.hasta; }
  if (f.desde || f.hasta || f.soloAlertas) $('.filtros').classList.add('abiertos');
  $('#btn-mas-filtros').textContent = $('.filtros').classList.contains('abiertos') ? 'Menos filtros' : 'Más filtros';
  $('#btn-mas-filtros').onclick = (e) => { const f2 = e.target.closest('.filtros'); f2.classList.toggle('abiertos'); e.target.textContent = f2.classList.contains('abiertos') ? 'Menos filtros' : 'Más filtros'; };
  $('#f-corte').onchange = async (e) => { S.corteSel = e.target.value; S.seleccion.clear(); await vistaRegistros(cont); };
  $('#f-desde').onchange = (e) => { f.desde = e.target.value; pintarRegistros(); };
  $('#f-hasta').onchange = (e) => { f.hasta = e.target.value; pintarRegistros(); };
  $('#f-texto').oninput = (e) => { f.texto = e.target.value; pintarRegistros(); };
  $('#f-alertas').onchange = (e) => { f.soloAlertas = !!e.target.value; pintarRegistros(); };
  const elegir = (grupo, estado) => { if (grupo) f.grupo = grupo; if (estado) f.estado = estado; S.seleccion.clear(); pintarRegistros(); };
  $('#tablero').onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) elegir(null, b.dataset.e); };
  $('#por-area').onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) elegir(b.dataset.g, b.dataset.e || null); };
  $('#info-corte').onclick = (e) => {
    if (!e.target.closest('[data-limpiar]')) return;
    Object.assign(f, { desde: '', hasta: '', texto: '', soloAlertas: false });
    for (const id of ['#f-desde', '#f-hasta', '#f-texto']) $(id).value = '';
    $('#f-alertas').value = ''; pintarRegistros();
  };
  pintarRegistros();
}

const resumir = (regs) => ({ n: regs.length, h: regs.reduce((t, r) => t + horasDe(r).totalExtras, 0), personas: new Set(regs.map((r) => r.codigo)).size });

function pintarRegistros() {
  const f = S.filtro;
  const c = corte(S.corteSel);
  const activos = [
    f.desde || f.hasta ? `Fechas ${f.desde ? fechaCorta(f.desde) : '…'} – ${f.hasta ? fechaCorta(f.hasta) : '…'}` : '',
    f.texto ? `«${esc(f.texto)}»` : '', f.soloAlertas ? 'Solo con alertas' : '',
  ].filter(Boolean);
  $('#info-corte').innerHTML = (c
    ? `<span><b>${esc(c.nombre)}</b> · ${fechaLarga(c.inicio)} al ${fechaLarga(c.fin)}</span><span>Envío hasta ${fechaCorta(c.limiteEnvio)} · Aprobación hasta <b>${fechaCorta(c.limiteAprobacion)}</b></span><span class="etq ${c.estado}">${c.estado === 'cerrado' ? 'Cerrado · solo lectura' : 'Abierto'}</span>`
    : S.corteSel === 'abiertos' ? `<span>Cortes abiertos y registros sin corte${S.base.cortes.some((x) => x.estado === 'abierto') ? '' : ' — <b>no hay cortes abiertos: ábralo en "Cortes y reportes"</b>'}</span>` : '<span>Registros cuya fecha no cae en ningún corte.</span>')
    + (activos.length ? `<span class="filtros-activos">Filtros: ${activos.join(' · ')} <button type="button" class="enlace" data-limpiar>Quitar filtros</button></span>` : '');

  // Grupos que ve este usuario y estado elegido
  const grupos = gruposTabs();
  const opciones = (esAdmin() || grupos.length > 1 ? ['Todos'] : []).concat(grupos);
  if (!opciones.includes(f.grupo)) f.grupo = opciones[0];
  const base = filtrados({ ignorarGrupo: true, ignorarEstado: true });
  const enGrupo = filtrados({ ignorarEstado: true });

  // 1) Tablero por estado (del grupo elegido)
  const porEstado = Object.fromEntries(ESTADOS.map((e) => [e, resumir(enGrupo.filter((r) => r.estado === e))]));
  const decididas = porEstado.aprobada.n + porEstado.pendiente.n;
  const avance = decididas ? Math.round((porEstado.aprobada.n / decididas) * 100) : 0;
  const vence = c && c.estado !== 'cerrado' && porEstado.pendiente.n ? `Aprobar antes del ${fechaCorta(c.limiteAprobacion)}` : '';
  $('#tablero').innerHTML = ESTADOS.map((e) => `
    <button type="button" class="tile ${e} ${f.estado === e ? 'activo' : ''}" data-e="${e}" aria-pressed="${f.estado === e}">
      <span class="tile-titulo"><i aria-hidden="true">${ESTADO_TILE[e].icono}</i>${ESTADO_PLURAL[e]}</span>
      <b>${porEstado[e].n}</b>
      <span class="tile-horas">${h2(porEstado[e].h)} h extra · ${porEstado[e].personas} persona${porEstado[e].personas === 1 ? '' : 's'}</span>
      <span class="tile-sub">${e === 'pendiente' && vence ? vence : ESTADO_TILE[e].sub}</span>
    </button>`).join('')
    + `<div class="tile avance-tile"><span class="tile-titulo">Avance de aprobación${f.grupo !== 'Todos' ? ` · ${esc(f.grupo)}` : ''}</span><b>${avance}%</b>
       <div class="barra-avance" role="img" aria-label="${avance}% aprobado"><span style="width:${avance}%"></span></div>
       <span class="tile-sub">${porEstado.aprobada.n} de ${decididas} solicitud${decididas === 1 ? '' : 'es'} aprobada${decididas === 1 ? '' : 's'}</span></div>`;

  // 2) Matriz por área y turno: cada celda filtra la lista
  const celda = (g, e, regs) => {
    const x = resumir(regs);
    return `<td class="celda-estado ${e} ${x.n ? '' : 'cero'} ${f.grupo === g && f.estado === e ? 'activa' : ''}" data-g="${esc(g)}" data-e="${e}" role="button" tabindex="0">
      <b>${x.n}</b>${x.n ? `<span>${h2(x.h)} h</span>` : ''}</td>`;
  };
  const filaArea = (g, regs, total = false) => {
    const ap = regs.filter((r) => r.estado === 'aprobada').length; const pe = regs.filter((r) => r.estado === 'pendiente').length;
    const pc = ap + pe ? Math.round((ap / (ap + pe)) * 100) : null;
    return `<tr class="${total ? 'total' : ''} ${f.grupo === g ? 'activa' : ''}">
      <th scope="row" data-g="${esc(g)}" role="button" tabindex="0">${total ? 'Todas las áreas' : esc(g)}${pe && !total ? ' <span class="punto-pend" title="Tiene solicitudes por aprobar"></span>' : ''}</th>
      ${ESTADOS.map((e) => celda(g, e, regs.filter((r) => r.estado === e))).join('')}
      <td class="col-avance">${pc === null ? '<span class="suave pequeno">Sin solicitudes</span>' : `<div class="barra-avance chica"><span style="width:${pc}%"></span></div><span class="pequeno">${pc}%</span>`}</td>
    </tr>`;
  };
  const conDatos = grupos.filter((g) => base.some((r) => r.grupo === g));
  const sinDatos = grupos.filter((g) => !conDatos.includes(g));
  $('#por-area').innerHTML = `
    <div class="por-area-cabeza"><h3>Por área y turno</h3><span class="pequeno suave">Toque un número para ver esas solicitudes.</span></div>
    <div class="tabla-envoltura"><table class="matriz">
      <thead><tr><th>Área / turno</th><th class="pendiente"><span class="largo">En validación</span><span class="corto">Por aprobar</span></th><th class="aprobada"><span class="largo">Aprobadas</span><span class="corto">Aprob.</span></th><th class="rechazada"><span class="largo">Rechazadas</span><span class="corto">Rech.</span></th><th>Avance</th></tr></thead>
      <tbody>${[...conDatos, ...sinDatos].map((g) => filaArea(g, base.filter((r) => r.grupo === g))).join('')}</tbody>
      ${opciones.includes('Todos') ? `<tfoot>${filaArea('Todos', base, true)}</tfoot>` : ''}
    </table></div>`;
  $('#por-area').onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-g]')) { e.preventDefault(); e.target.click(); } };

  // 3) Lista: encabezado con lo que se está viendo y registros agrupados por área
  const lista = filtrados();
  const orden = new Map(grupos.map((g, i) => [g, i]));
  lista.sort((a, b) => ((orden.get(a.grupo) ?? 99) - (orden.get(b.grupo) ?? 99)) || (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.nombre.localeCompare(b.nombre)));
  const tot = resumir(lista);
  const rojas = lista.filter((r) => alertasRojas(r).length).length;
  $('#lista-cabeza').innerHTML = `<h3><span class="etq ${f.estado}">${ESTADO_PLURAL[f.estado]}</span> ${f.grupo === 'Todos' ? 'Todas las áreas' : esc(f.grupo)}</h3>
    <span class="pequeno suave">${tot.n} solicitud${tot.n === 1 ? '' : 'es'} · <b>${h2(tot.h)} h extra</b> · ${tot.personas} colaborador${tot.personas === 1 ? '' : 'es'}${rojas ? ` · <span class="txt-rojo">⛔ ${rojas} con alerta roja</span>` : ''}</span>`;

  if (!lista.length) {
    const msg = { pendiente: 'No hay solicitudes por aprobar aquí. ✓', aprobada: 'Todavía no hay solicitudes aprobadas aquí.', rechazada: 'No hay solicitudes rechazadas aquí.' }[f.estado];
    $('#lista').innerHTML = `<div class="tarjeta centro suave">${msg}${activos.length ? ' Revise los filtros activos.' : ''}</div>`;
    pintarBarra(); return;
  }
  const agrupar = f.grupo === 'Todos' && new Set(lista.map((r) => r.grupo)).size > 1;
  const subtotal = (g) => resumir(lista.filter((r) => r.grupo === g));
  const sel = (r) => (corteAbierto(r.corteId) ? `<input type="checkbox" data-sel="${r.id}" ${S.seleccion.has(r.id) ? 'checked' : ''} aria-label="Seleccionar ${esc(r.nombre)}">` : '🔒');
  const clase = (r) => (alertasRojas(r).length ? 'fila-roja' : alertasAmar(r).length ? 'fila-amarilla' : '');
  let filas = ''; let tarjetas = ''; let grupoActual = null;
  for (const r of lista) {
    if (agrupar && r.grupo !== grupoActual) {
      grupoActual = r.grupo; const st = subtotal(r.grupo);
      const cab = `<b>${esc(r.grupo)}</b><span>${st.n} solicitud${st.n === 1 ? '' : 'es'} · ${h2(st.h)} h extra</span>`;
      filas += `<tr class="fila-grupo"><td colspan="10"><div>${cab}</div></td></tr>`;
      tarjetas += `<div class="grupo-titulo">${cab}</div>`;
    }
    const h = horasDe(r);
    filas += `<tr class="clic ${clase(r)}" data-id="${r.id}">
      <td onclick="event.stopPropagation()">${sel(r)}</td>
      <td>${fechaCorta(r.fecha)}<div class="pequeno suave">${esc(r.comprobante)}</div></td>
      <td><b>${esc(r.nombre)}</b><div class="pequeno suave">${esc(r.codigo)}${agrupar ? '' : ` · ${esc(r.grupo)}`}${r.turno !== r.grupo ? ` · turno ${esc(r.turno)}` : ''}</div></td>
      <td class="pequeno">${r.horarioInicio ? `${esc(r.horarioInicio)}–${esc(r.horarioFin)}` : 'Día libre'}<div><b>${esc(r.entrada)}–${esc(r.salida)}</b>${r.calc.cruzaMedianoche ? ' <span title="Termina al día siguiente">🌙</span>' : ''}</div></td>
      <td>${etiquetaTipo(r.calc.tipoJornada)}</td>
      <td class="num">${h2(h.trabajadas)}</td>
      <td class="num"><b>${h2(h.totalExtras)}</b></td>
      <td>${etqOtras(r)}</td>
      <td>${etqAlertas(r)}</td>
      <td><span class="etq ${r.estado}">${ESTADO_TXT[r.estado]}</span></td>
    </tr>`;
    tarjetas += `<div class="reg-tarjeta ${alertasRojas(r).length ? 'roja' : alertasAmar(r).length ? 'amarilla' : ''}" data-id="${r.id}">
      <div onclick="event.stopPropagation()">${sel(r)}</div>
      <div><div class="nombre">${esc(r.nombre)}</div>
        <div class="pequeno suave">${esc(r.codigo)}${agrupar ? '' : ` · ${esc(r.grupo)}`} · ${fechaCorta(r.fecha)}</div>
        <div class="pequeno">Real <b>${esc(r.entrada)}–${esc(r.salida)}</b> (${r.horarioInicio ? `asignado ${esc(r.horarioInicio)}–${esc(r.horarioFin)}` : 'día libre'}) ${etiquetaTipo(r.calc.tipoJornada)}</div>
        <div style="margin-top:4px">${etqOtras(r)} ${etqAlertas(r)}</div></div>
      <div class="extras">${h2(h.totalExtras)}<div class="pequeno suave" style="font-weight:400">h extra</div></div>
    </div>`;
  }
  const sum = (k) => lista.reduce((t, r) => t + horasDe(r)[k], 0);
  const todosSel = lista.filter((r) => corteAbierto(r.corteId)).every((r) => S.seleccion.has(r.id));
  $('#lista').innerHTML = `
    <div class="tabla-envoltura solo-escritorio"><table class="tabla-registros">
      <thead><tr><th><input type="checkbox" id="sel-todos" ${todosSel ? 'checked' : ''} aria-label="Seleccionar todos"></th><th>Fecha</th><th>Colaborador</th><th>Horario / Real</th><th>Jornada</th><th class="num">Trab.</th><th class="num">Extras</th><th>Detalle</th><th>Alertas</th><th>Estado</th></tr></thead>
      <tbody>${filas}</tbody>
      <tfoot><tr><td></td><td colspan="4">Total (${lista.length})</td><td class="num">${h2(sum('trabajadas'))}</td><td class="num">${h2(sum('totalExtras'))}</td><td colspan="3"></td></tr></tfoot>
    </table></div>
    <div class="lista-movil">
      <label class="pequeno" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="sel-todos-m" ${todosSel ? 'checked' : ''}> Seleccionar todos (${lista.length})</label>
      ${tarjetas}
    </div>`;
  const marcarTodos = (v) => { for (const r of lista) if (corteAbierto(r.corteId)) { if (v) S.seleccion.add(r.id); else S.seleccion.delete(r.id); } pintarRegistros(); };
  $('#sel-todos').onchange = (e) => marcarTodos(e.target.checked);
  $('#sel-todos-m').onchange = (e) => marcarTodos(e.target.checked);
  $('#lista').onchange = (e) => { const id = e.target.dataset?.sel; if (!id) return; if (e.target.checked) S.seleccion.add(id); else S.seleccion.delete(id); pintarBarra(); };
  $('#lista').onclick = (e) => { if (e.target.closest('input')) return; const fila = e.target.closest('[data-id]'); if (fila) abrirDetalle(fila.dataset.id); };
  pintarBarra();
}

function seleccionados() { return S.registros.filter((r) => S.seleccion.has(r.id)); }

function pintarBarra() {
  const b = $('#barra'); if (!b) return;
  const s = seleccionados();
  if (!s.length) { b.classList.add('oculto'); return; }
  const ext = s.reduce((t, r) => t + horasDe(r).totalExtras, 0);
  const hayPend = s.some((r) => r.estado !== 'aprobada');
  const hayNoPend = s.some((r) => r.estado !== 'pendiente');
  b.innerHTML = `<b>${s.length} seleccionado(s)</b><span class="pequeno">${h2(ext)} h extra</span><span style="flex:1"></span>
    ${hayPend ? '<button class="boton verde mini" data-acc="aprobar">✓ Aprobar</button>' : ''}
    ${s.some((r) => r.estado === 'pendiente') ? '<button class="boton rojo mini" data-acc="rechazar">✗ Rechazar</button>' : ''}
    ${esAdmin() && hayNoPend ? '<button class="boton claro mini" data-acc="revertir">↺ Volver a validación</button>' : ''}
    <button class="boton claro mini" data-acc="limpiar">Quitar selección</button>`;
  b.classList.remove('oculto');
  b.onclick = async (e) => {
    const acc = e.target.closest('[data-acc]')?.dataset.acc; if (!acc) return;
    if (acc === 'limpiar') { S.seleccion.clear(); pintarRegistros(); return; }
    await ejecutarAccion(acc, seleccionados());
  };
}

/** Aprueba, rechaza o revierte uno o varios registros. */
async function ejecutarAccion(accion, regs) {
  let lista = regs;
  if (accion === 'aprobar') lista = regs.filter((r) => r.estado !== 'aprobada');
  if (accion === 'rechazar') lista = regs.filter((r) => r.estado === 'pendiente');
  if (accion === 'revertir') lista = regs.filter((r) => r.estado !== 'pendiente');
  let justificacion = '';
  if (accion === 'aprobar') {
    const mas12 = lista.filter((r) => r.calc.exceso12);
    if (mas12.length && !esAdmin()) {
      lista = lista.filter((r) => !r.calc.exceso12);
      toast(`${mas12.length} registro(s) superan 12 h: solo un administrador puede aprobarlos con justificación.`, true, 6000);
      if (!lista.length) return;
    } else if (mas12.length) {
      justificacion = await pedirTexto(`Justificación para aprobar ${mas12.length} registro(s) de más de 12 h`, { etiqueta: 'Justificación (queda en el historial)', minimo: 10, boton: 'Aprobar', claseBoton: 'verde', ayuda: 'Art. 140: la jornada ordinaria más extraordinaria no debe superar 12 h. Explique la causa excepcional.' });
      if (!justificacion) return;
    }
    const conRojas = lista.filter((r) => alertasRojas(r).length && !r.calc.exceso12);
    if (conRojas.length && !confirm(`${conRojas.length} registro(s) tienen alertas rojas (p. ej. sin día de descanso). ¿Aprobar de todos modos?`)) return;
  }
  let motivo = '';
  if (accion === 'rechazar') { motivo = await pedirTexto(`Rechazar ${lista.length} registro(s)`, { etiqueta: 'Motivo del rechazo (el colaborador lo verá al consultar su solicitud)', boton: 'Rechazar' }); if (!motivo) return; }
  if (accion === 'revertir') { motivo = await pedirTexto(`Volver a validación ${lista.length} registro(s)`, { etiqueta: 'Motivo de la reversión', boton: 'Revertir', claseBoton: '', ayuda: 'Si estaba aprobado, sale del reporte oficial hasta que se apruebe de nuevo.' }); if (!motivo) return; }
  if (!lista.length) { toast('No hay registros aplicables a esa acción.', true); return; }
  try {
    const r = await api('registros/accion', { metodo: 'POST', cuerpo: { items: lista.map((x) => ({ id: x.id, corteId: x.corteId || null })), accion, motivo, justificacion } });
    const txt = { aprobar: 'aprobado(s)', rechazar: 'rechazado(s)', revertir: 'devuelto(s) a validación' }[accion];
    // Al aprobar se dice en qué Excel queda cada solicitud (el del corte de su fecha trabajada)
    let destino = '';
    if (accion === 'aprobar' && r.procesados) {
      const omit = new Set(r.omitidos.map((o) => String(o).split(':')[0]));
      const ids = [...new Set(lista.filter((x) => !omit.has(x.comprobante)).map((x) => x.corteId || ''))];
      destino = ` Ya ${r.procesados === 1 ? 'aparece' : 'aparecen'} en el Excel ${ids.map((id) => (id && corte(id) ? `${excelDeCorte(corte(id))} (corte ${nombreCorte(id)})` : 'del corte que se cree para esa fecha')).join(' y ')}.`;
    }
    toast(`${r.procesados} ${txt}${r.omitidos.length ? ` · ${r.omitidos.length} omitido(s)` : ''}.${destino}`, false, destino ? 7000 : undefined);
    S.seleccion.clear();
    await cargarRegistros(); pintarRegistros();
    return true;
  } catch (e) { toast(e.message, true, 6000); return false; }
}

// ===================== detalle de un registro =====================
const ACCION_TXT = { creado: 'Creado', aprobado: 'Aprobado', rechazado: 'Rechazado', corregido: 'Corregido' };
const CAMPO_TXT = { fecha: 'Fecha', turno: 'Turno', horarioInicio: 'Inicio horario', horarioFin: 'Fin horario', entrada: 'Entrada', salida: 'Salida', motivoCategoria: 'Categoría motivo', motivo: 'Motivo', declaradoFeriado: 'Feriado declarado', horasFeriadoDeclaradas: 'Horas feriado', declaradoDiaLibre: 'Día libre declarado', horasDiaLibreDeclaradas: 'Horas día libre', extrasDeclaradas: 'Extras declaradas', bono: 'Bono' };
const valTxt = (v) => (v === true ? 'Sí' : v === false ? 'No' : v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? (v.tiene ? `${v.tipo} ${colones(v.monto)}` : 'Sin bono') : String(v));

function htmlDetalle(r) {
  const c = r.calc; const h = horasDe(r);
  const editable = corteAbierto(r.corteId);
  const filasHoras = [
    ['Horas extra', h.extras, c.factores?.extras], ['Feriado (adicional)', h.feriado, c.factores?.feriado], ['Extras en feriado', h.extrasFeriado, c.factores?.extrasFeriado],
    ['Día libre', h.diaLibre, c.factores?.diaLibre], ['Extras en día libre', h.extrasDiaLibre, c.factores?.extrasDiaLibre], ['Horas nocturnas adicionales', h.nocturnas, null],
  ].filter(([, v]) => v > 0).map(([k, v, fac]) => `<tr><td>${k}</td><td class="num">${h2(v)}</td><td class="num">${fac ? '×' + h2(fac) : ''}</td><td class="num">${fac ? h2(v * fac) : ''}</td></tr>`).join('');
  const original = r.original ? `<h3 style="margin-top:14px">Valores originales (antes de corrección)</h3>
    <div class="datos"><div><span>Fecha</span>${esc(r.original.fecha)}</div><div><span>Real</span>${esc(r.original.entrada)}–${esc(r.original.salida)}</div>
    <div><span>Horario</span>${esc(r.original.horarioInicio)}–${esc(r.original.horarioFin)}</div><div><span>Extras calculadas</span>${h2(r.original.calc?.extras)} (${esc(TIPO_TXT[r.original.calc?.tipoJornada] || '')})</div></div>` : '';
  const hist = (r.historial || []).map((x) => `<li><b>${esc(ACCION_TXT[x.accion] || x.accion)}</b> · ${fechaHora(x.en)} · ${esc(x.por)}${x.detalle ? `<div class="suave">${esc(x.detalle)}</div>` : ''}${x.cambios ? `<div class="pequeno">${Object.entries(x.cambios).map(([k, [a, b]]) => `${esc(CAMPO_TXT[k] || k)}: ${esc(valTxt(a))} → <b>${esc(valTxt(b))}</b>`).join('<br>')}</div>` : ''}</li>`).join('');
  const botones = [];
  if (editable) {
    if (r.estado !== 'aprobada') {
      const bloqueado = r.calc.exceso12 && !esAdmin();
      botones.push(`<button class="boton verde" data-acc="aprobar" ${bloqueado ? 'disabled title="Supera 12 h: requiere administrador"' : ''}>✓ Aprobar${r.calc.exceso12 ? ' con justificación' : ''}</button>`);
    }
    if (r.estado === 'pendiente') botones.push('<button class="boton rojo" data-acc="rechazar">✗ Rechazar</button>');
    if (esAdmin() && r.estado !== 'pendiente') botones.push('<button class="boton claro" data-acc="revertir">↺ Volver a validación</button>');
    if (esAdmin()) botones.push('<button class="boton claro" data-acc="corregir">✎ Corregir</button>');
  }
  return `<div class="cabeza"><div><h2>${esc(r.nombre)}</h2><div class="suave pequeno">Solicitud ${esc(r.comprobante)} · ${esc(r.codigo)} · ${esc(r.grupo)} · <span class="etq ${r.estado}">${ESTADO_TXT[r.estado]}</span></div></div><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    ${r.calc.exceso12 ? `<div class="aviso rojo">⛔ Ordinarias + extras = ${h2(c.horasTrabajadas)} h: supera el máximo de ${h2(paramsPara(r.fecha).maxTotalDia)} h diarias (art. 140). Solo un administrador puede aprobarlo con justificación.</div>` : ''}
    ${(r.alertasTodas || []).filter((a) => a.codigo !== 'EXCESO_12').map((a) => `<div class="aviso ${a.nivel === 'rojo' ? 'rojo' : 'amarillo'}">${a.nivel === 'rojo' ? '⛔' : '⚠️'} ${esc(a.mensaje)}</div>`).join('')}
    ${r.motivoRechazo && r.estado === 'rechazada' ? `<div class="aviso rojo"><b>Motivo de rechazo:</b> ${esc(r.motivoRechazo)}</div>` : ''}
    ${r.justificacion12 ? `<div class="aviso info"><b>Justificación >12 h:</b> ${esc(r.justificacion12.texto)} (${esc(r.justificacion12.por)})</div>` : ''}
    <div class="datos">
      <div><span>Fecha de la jornada</span>${fechaLarga(r.fecha)}</div>
      <div><span>Corte / Excel</span>${esc(nombreCorte(r.corteId))}${corte(r.corteId) ? ` · ${esc(excelDeCorte(corte(r.corteId)))}` : ''}${r.tardio ? ' <span class="etq tardio">Tardío</span>' : ''}</div>
      <div><span>Turno / modalidad</span>${esc(r.turno)} · ${esc(r.modalidad || '')}</div>
      <div><span>Horario asignado</span>${r.horarioInicio ? `${esc(r.horarioInicio)}–${esc(r.horarioFin)}` : 'No aplica (día libre)'}</div>
      <div><span>Entrada – salida real</span><b>${esc(r.entrada)}–${esc(r.salida)}</b>${c.cruzaMedianoche ? ' (día siguiente)' : ''}</div>
      <div><span>Extras declaradas</span>${r.extrasDeclaradas === null ? '—' : h2(r.extrasDeclaradas)}</div>
      <div><span>Feriado declarado</span>${r.declaradoFeriado ? `Sí · ${h2(r.calc?.horas?.feriado || 0)} h en HRS FERIADO` : 'No'}</div>
      <div><span>Día libre declarado</span>${r.declaradoDiaLibre ? `Sí · ${h2(r.calc?.horas?.diaLibre || 0)} h en HRS DÍA LIBRE` : 'No'}</div>
      <div style="grid-column:1/-1"><span>Motivo</span>${esc(r.motivoCategoria)}: ${esc(r.motivo)}</div>
      ${r.bono?.tiene ? `<div style="grid-column:1/-1"><span>Bono por horario</span>${esc(r.bono.tipo)} · ${colones(r.bono.monto)}${r.bono.detalle ? ' · ' + esc(r.bono.detalle) : ''}</div>` : ''}
      <div><span>Origen</span>${r.origen === 'jefatura' ? 'Registrado por ' + esc(r.registradoPor) : 'Formulario del colaborador'}</div>
      <div><span>Enviado</span>${fechaHora(r.enviadoEn)}</div>
    </div>
    <div class="resumen-grid">
      <div class="kpi"><span>Trabajadas</span><b>${h2(c.horasTrabajadas)}</b></div>
      <div class="kpi"><span>Ordinarias (límite ${h2(c.limite)})</span><b>${h2(c.ordinarias)}</b></div>
      <div class="kpi destacado"><span>Extras</span><b>${h2(h.totalExtras)}</b></div>
      <div class="kpi"><span>Jornada</span><b style="font-size:1rem;margin-top:4px">${etiquetaTipo(c.tipoJornada)} ${c.categoria !== 'NORMAL' ? `<span class="etq ${c.categoria === 'FERIADO' ? 'feriado' : 'libre'}">${CAT_TXT[c.categoria]}</span>` : ''}</b></div>
    </div>
    <p class="pequeno suave">${h2(c.horasDiurnas)} h diurnas y ${h2(c.horasNocturnas)} h nocturnas · límite legal ${h2(c.limiteLegal)} h, pactado ${h2(c.limitePactado)} h${c.minutosComida ? ` · se restaron ${c.minutosComida} min de comida` : ''} · configuración ${esc(r.configVersionId || '')}</p>
    ${filasHoras ? `<div class="tabla-envoltura"><table><thead><tr><th>Tipo de hora</th><th class="num">Horas</th><th class="num">Factor</th><th class="num">Equivalentes</th></tr></thead><tbody>${filasHoras}</tbody></table></div>` : ''}
    ${original}
    <h3 style="margin-top:14px">Historial</h3><ul class="linea-tiempo">${hist}</ul>
    ${editable ? '' : '<div class="aviso info">El corte está cerrado: el registro es de solo lectura.</div>'}
    <div class="acciones fin" style="margin-top:12px">${botones.join('')}<button class="boton claro" data-cerrar>Cerrar</button></div>`;
}

function abrirDetalle(id) {
  const r = S.registros.find((x) => x.id === id); if (!r) return;
  const m = abrirModal(htmlDetalle(r), { ancho: 860 });
  m.raiz.addEventListener('click', async (e) => {
    const acc = e.target.closest('[data-acc]')?.dataset.acc; if (!acc) return;
    if (acc === 'corregir') { m.cerrar(); abrirCorreccion(r); return; }
    m.cerrar();
    await ejecutarAccion(acc, [r]);
  });
}

// ===================== corrección (solo administración) =====================
function abrirCorreccion(r) {
  const p = paramsPara(r.fecha);
  const sn = (n, v) => `<div class="si-no"><label><input type="radio" name="${n}" value="no" ${!v ? 'checked' : ''}> No</label><label><input type="radio" name="${n}" value="si" ${v ? 'checked' : ''}> Sí</label></div>`;
  const m = abrirModal(`<div class="cabeza"><div><h2>Corregir registro</h2><div class="suave pequeno">${esc(r.comprobante)} · ${esc(r.nombre)} · los valores originales quedan guardados</div></div><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
    <form id="f-corr" novalidate>
      <div class="rejilla tres">
        <div class="campo"><label>Fecha</label><input type="date" id="c-fecha" value="${esc(r.fecha)}" max="${esc(S.base.hoy)}"></div>
        <div class="campo"><label>Turno</label><select id="c-turno">${S.base.grupos.map((g) => `<option ${g === r.turno ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></div>
        <div class="campo"><label>Extras declaradas</label><select id="c-extras"><option value="">—</option>${opcionesFraccion(r.extrasDeclaradas ?? '', true)}</select></div>
      </div>
      <div class="rejilla cuatro">
        <div class="campo"><label>Inicio horario</label><input type="time" id="c-hi" value="${esc(r.horarioInicio)}"></div>
        <div class="campo"><label>Fin horario</label><input type="time" id="c-hf" value="${esc(r.horarioFin)}"></div>
        <div class="campo"><label>Entrada real</label><input type="time" id="c-ent" value="${esc(r.entrada)}"></div>
        <div class="campo"><label>Salida real</label><input type="time" id="c-sal" value="${esc(r.salida)}"></div>
      </div>
      <div class="rejilla dos">
        <div class="campo"><label>Categoría del motivo</label><select id="c-mcat">${p.motivos.map((x) => `<option ${x === r.motivoCategoria ? 'selected' : ''}>${esc(x)}</option>`).join('')}${p.motivos.includes(r.motivoCategoria) ? '' : `<option selected>${esc(r.motivoCategoria)}</option>`}</select></div>
        <div class="campo"><label>Motivo</label><input id="c-motivo" value="${esc(r.motivo)}" maxlength="500"></div>
      </div>
      <div class="rejilla dos">
        <div class="campo"><label>¿Feriado?</label>${sn('c-fer', r.declaradoFeriado)}<select id="c-hfer" style="margin-top:6px"><option value="">Horas…</option>${opcionesFraccion(r.horasFeriadoDeclaradas ?? '')}</select></div>
        <div class="campo"><label>¿Día libre?</label>${sn('c-lib', r.declaradoDiaLibre)}<select id="c-hlib" style="margin-top:6px"><option value="">Horas…</option>${opcionesFraccion(r.horasDiaLibreDeclaradas ?? '')}</select></div>
      </div>
      <div id="c-prev" class="aviso info"></div>
      <div class="campo"><label>Motivo de la corrección <span class="req">*</span></label><textarea id="c-razon" maxlength="300" placeholder="Ej.: la hora de salida según marca del reloj fue 16:30"></textarea></div>
      <div class="acciones fin"><button type="button" class="boton claro" data-cerrar>Cancelar</button><button class="boton" type="submit">Guardar corrección</button></div>
    </form>`, { ancho: 860 });
  const q = (s) => m.raiz.querySelector(s);
  const rad = (n) => m.raiz.querySelector(`input[name=${n}]:checked`).value === 'si';
  const datos = () => ({
    fecha: q('#c-fecha').value, turno: q('#c-turno').value, horarioInicio: q('#c-hi').value, horarioFin: q('#c-hf').value, entrada: q('#c-ent').value, salida: q('#c-sal').value,
    motivoCategoria: q('#c-mcat').value, motivo: q('#c-motivo').value.trim(), extrasDeclaradas: q('#c-extras').value === '' ? null : Number(q('#c-extras').value),
    declaradoFeriado: rad('c-fer'), horasFeriadoDeclaradas: rad('c-fer') ? Number(q('#c-hfer').value) || null : null,
    declaradoDiaLibre: rad('c-lib'), horasDiaLibreDeclaradas: rad('c-lib') ? Number(q('#c-hlib').value) || null : null,
  });
  const previa = () => {
    q('#c-hfer').classList.toggle('oculto', !rad('c-fer')); q('#c-hlib').classList.toggle('oculto', !rad('c-lib'));
    const d = datos();
    const col = S.base.colaboradores.find((x) => x.codigo === r.codigo) || r;
    const c = calcularJornada({ ...d, grupo: r.grupo, modalidad: col.modalidad, diaLibre: col.diaLibre, feriados: S.base.feriados }, paramsPara(d.fecha));
    q('#c-prev').className = 'aviso ' + (c.ok && !c.bloqueo ? (c.exceso12 ? 'rojo' : 'info') : 'rojo');
    q('#c-prev').innerHTML = c.ok
      ? `Resultado: <b>${h2(c.horasTrabajadas)} h</b> trabajadas · ${TIPO_TXT[c.tipoJornada]} · ordinarias ${h2(c.ordinarias)} · <b>${h2(c.extras)} h extra</b> · ${CAT_TXT[c.categoria]} (antes: ${h2(r.calc.extras)} h extra)${c.bloqueo ? `<br>${esc(c.bloqueo)}` : ''}${c.exceso12 ? '<br>Supera 12 h: volverá a validación si estaba aprobado.' : ''}`
      : esc(c.errores[0]);
  };
  m.raiz.addEventListener('input', previa); m.raiz.addEventListener('change', previa); previa();
  q('#f-corr').addEventListener('submit', async (e) => {
    e.preventDefault();
    const razon = q('#c-razon').value.trim();
    if (razon.length < 5) { q('#c-razon').classList.add('invalido'); toast('Indique el motivo de la corrección.', true); return; }
    const b = e.submitter; b.disabled = true;
    try {
      await api('registros/corregir', { metodo: 'POST', cuerpo: { id: r.id, corteId: r.corteId || null, cambios: datos(), motivo: razon } });
      m.cerrar(); toast('Corrección guardada. El original queda en el historial.');
      await cargarRegistros(); pintarRegistros(); abrirDetalle(r.id);
    } catch (err) { toast(err.message, true, 6000); b.disabled = false; }
  });
}

// ===================== vista: totales =====================
let estTot = { estados: 'aprobada', grupo: 'Todos' };

async function vistaTotales(cont) {
  await cargarRegistros();
  const grupos = gruposTabs();
  if (!['Todos', ...grupos].includes(estTot.grupo)) estTot.grupo = 'Todos';
  cont.innerHTML = `<section class="tarjeta"><div class="filtros" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">
      <div class="campo"><label for="t-corte">Corte</label><select id="t-corte">${opcionesCorte(S.corteSel)}</select></div>
      <div class="campo"><label for="t-estado">Registros</label><select id="t-estado">
        <option value="aprobada">Solo aprobados (lo que se paga)</option><option value="aprobada,pendiente">Aprobados + en validación (proyección)</option><option value="pendiente">Solo en validación</option></select></div>
      <div class="campo"><label for="t-grupo">Grupo</label><select id="t-grupo"><option>Todos</option>${grupos.map((g) => `<option>${esc(g)}</option>`).join('')}</select></div>
      <div class="campo"><label>&nbsp;</label><button class="boton claro" id="t-csv" type="button">⬇ CSV por colaborador</button></div>
    </div></section><div id="t-cuerpo"></div>`;
  $('#t-estado').value = estTot.estados; $('#t-grupo').value = estTot.grupo;
  $('#t-corte').onchange = async (e) => { S.corteSel = e.target.value; await vistaTotales(cont); };
  $('#t-estado').onchange = (e) => { estTot.estados = e.target.value; pintarTotales(); };
  $('#t-grupo').onchange = (e) => { estTot.grupo = e.target.value; pintarTotales(); };
  $('#t-csv').onclick = descargarCsv;
  pintarTotales();
}

function registrosTotales() {
  const est = estTot.estados.split(',');
  return S.registros.filter((r) => est.includes(r.estado) && (estTot.grupo === 'Todos' || r.grupo === estTot.grupo));
}

const CLAVES = ['extras', 'extrasFeriado', 'feriado', 'diaLibre', 'extrasDiaLibre', 'nocturnas', 'totalExtras', 'trabajadas', 'equivalentes'];
function acumular(regs, clave) {
  const m = new Map();
  for (const r of regs) {
    const k = clave(r);
    if (!m.has(k)) m.set(k, { n: 0, dias: new Set(), personas: new Set(), ...Object.fromEntries(CLAVES.map((x) => [x, 0])) });
    const a = m.get(k); const h = horasDe(r);
    a.n++; a.dias.add(r.fecha); a.personas.add(r.codigo);
    for (const x of CLAVES) a[x] += h[x];
  }
  return m;
}

const pct = (x) => x.toLocaleString('es-CR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function pintarTotales() {
  const regs = registrosTotales();
  const t = acumular(regs, () => 'total').get('total') || { n: 0, personas: new Set(), ...Object.fromEntries(CLAVES.map((x) => [x, 0])) };
  // por tipo de hora con su factor real (puede variar por feriado/modalidad)
  const tipos = [['extras', 'Horas extra'], ['extrasFeriado', 'Extras en feriado'], ['feriado', 'Feriado trabajado (adicional)'], ['diaLibre', 'Día libre trabajado'], ['extrasDiaLibre', 'Extras en día libre']];
  const porTipo = tipos.map(([k, txt]) => {
    let horas = 0; let eq = 0; const factores = new Set();
    for (const r of regs) { const v = r.calc.horas?.[k] || 0; if (!v) continue; const f = r.calc.factores?.[k] ?? 0; horas += v; eq += v * f; factores.add(f); }
    return { txt, horas, eq, factores: [...factores] };
  });
  const porJornada = acumular(regs, (r) => r.calc.tipoJornada);
  const porGrupo = acumular(regs, (r) => r.grupo);
  const porPersona = acumular(regs, (r) => r.codigo);
  const nombres = new Map(regs.map((r) => [r.codigo, { nombre: r.nombre, grupo: r.grupo }]));
  const motivos = [...acumular(regs, (r) => r.motivoCategoria || 'Sin categoría')].sort((a, b) => b[1].totalExtras - a[1].totalExtras);
  const totM = motivos.reduce((s, [, a]) => s + a.totalExtras, 0) || 1;
  let acum = 0;
  const filaNums = (a) => `<td class="num">${h2(a.extras)}</td><td class="num">${h2(a.extrasFeriado)}</td><td class="num">${h2(a.feriado)}</td><td class="num">${h2(a.diaLibre)}</td><td class="num">${h2(a.extrasDiaLibre)}</td><td class="num">${h2(a.nocturnas)}</td><td class="num"><b>${h2(a.equivalentes)}</b></td>`;
  const cabNums = '<th class="num">Extras</th><th class="num">Ext. feriado</th><th class="num">Feriado</th><th class="num">Día libre</th><th class="num">Ext. día libre</th><th class="num">Noct.</th><th class="num" title="Horas multiplicadas por su factor de pago">Equivalentes</th>';
  $('#t-cuerpo').innerHTML = !regs.length ? '<div class="tarjeta centro suave">No hay registros para estos filtros.</div>' : `
    <div class="resumen-grid">
      <div class="kpi destacado"><span>Horas extra totales</span><b>${h2(t.totalExtras)}</b></div>
      <div class="kpi"><span>Horas equivalentes a pagar</span><b>${h2(t.equivalentes)}</b></div>
      <div class="kpi"><span>Colaboradores</span><b>${t.personas.size}</b></div>
      <div class="kpi"><span>Registros</span><b>${t.n}</b></div>
    </div>
    <div class="columnas-2">
      <section class="tarjeta"><h2>Por tipo de hora</h2><div class="tabla-envoltura"><table><thead><tr><th>Tipo</th><th class="num">Horas</th><th class="num">Factor</th><th class="num">Equivalentes</th></tr></thead><tbody>
        ${porTipo.filter((x) => x.horas).map((x) => `<tr><td>${x.txt}</td><td class="num">${h2(x.horas)}</td><td class="num">${x.factores.map((f) => '×' + h2(f)).join(' / ')}</td><td class="num">${h2(x.eq)}</td></tr>`).join('')}
        <tr><td>Horas nocturnas adicionales (HRS NOCT)</td><td class="num">${h2(t.nocturnas)}</td><td class="num suave">informativo</td><td></td></tr>
      </tbody></table></div></section>
      <section class="tarjeta"><h2>Por tipo de jornada</h2><div class="tabla-envoltura"><table><thead><tr><th>Jornada</th><th class="num">Registros</th><th class="num">Trabajadas</th><th class="num">Extras</th></tr></thead><tbody>
        ${['DIURNA', 'MIXTA', 'NOCTURNA'].filter((k) => porJornada.has(k)).map((k) => { const a = porJornada.get(k); return `<tr><td>${etiquetaTipo(k)}</td><td class="num">${a.n}</td><td class="num">${h2(a.trabajadas)}</td><td class="num">${h2(a.totalExtras)}</td></tr>`; }).join('')}
      </tbody></table></div></section>
    </div>
    <section class="tarjeta"><h2>Por grupo</h2><div class="tabla-envoltura"><table><thead><tr><th>Grupo</th><th class="num">Personas</th><th class="num">Registros</th>${cabNums}</tr></thead><tbody>
      ${[...porGrupo].sort((a, b) => b[1].totalExtras - a[1].totalExtras).map(([g, a]) => `<tr><td>${esc(g)}</td><td class="num">${a.personas.size}</td><td class="num">${a.n}</td>${filaNums(a)}</tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="num">${t.personas.size}</td><td class="num">${t.n}</td>${filaNums(t)}</tr></tfoot></table></div></section>
    <section class="tarjeta"><h2>Pareto de motivos (horas extra)</h2><p class="pequeno suave">Ataque primero las causas que suman el 80 %: son las que más reducen el gasto en extras.</p>
      <div class="tabla-envoltura"><table><thead><tr><th>Motivo</th><th class="num">Horas extra</th><th class="num">%</th><th class="num">% acum.</th><th style="width:30%"></th></tr></thead><tbody>
      ${motivos.map(([k, a]) => { acum += a.totalExtras; const pc = (a.totalExtras / totM) * 100; return `<tr><td>${esc(k)}</td><td class="num">${h2(a.totalExtras)}</td><td class="num">${pct(pc)}</td><td class="num">${pct((acum / totM) * 100)}</td><td><div class="barra-pareto" style="width:${pc}%;${acum / totM > 0.8 && acum - a.totalExtras >= 0.8 * totM ? 'background:#9aa6b8' : ''}"></div></td></tr>`; }).join('')}
      </tbody></table></div></section>
    <section class="tarjeta"><h2>Por colaborador</h2><div class="tabla-envoltura"><table><thead><tr><th>Código</th><th>Colaborador</th><th>Grupo</th><th class="num">Días</th>${cabNums}</tr></thead><tbody>
      ${[...porPersona].sort((a, b) => b[1].totalExtras - a[1].totalExtras).map(([cod, a]) => `<tr><td>${esc(cod)}</td><td>${esc(nombres.get(cod).nombre)}</td><td>${esc(nombres.get(cod).grupo)}</td><td class="num">${a.dias.size}</td>${filaNums(a)}</tr>`).join('')}
    </tbody></table></div></section>`;
}

function descargarCsv() {
  const regs = registrosTotales();
  const porPersona = acumular(regs, (r) => r.codigo);
  const nombres = new Map(regs.map((r) => [r.codigo, r]));
  const n = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
  const filas = [['Código', 'Colaborador', 'Grupo', 'Días', 'Extras', 'Extras feriado', 'Feriado', 'Día libre', 'Extras día libre', 'Nocturnas', 'Equivalentes']];
  for (const [cod, a] of porPersona) filas.push([cod, nombres.get(cod).nombre, nombres.get(cod).grupo, a.dias.size, n(a.extras), n(a.extrasFeriado), n(a.feriado), n(a.diaLibre), n(a.extrasDiaLibre), n(a.nocturnas), n(a.equivalentes)]);
  const csv = '﻿' + filas.map((f) => f.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `totales_${S.corteSel}_${estTot.estados.replace(',', '-')}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

iniciar();
