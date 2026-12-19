// Utilidades compartidas de la interfaz.
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

export class ErrorApi extends Error { constructor(msg, status, data) { super(msg); this.status = status; this.data = data; } }

export async function api(ruta, { metodo = 'GET', cuerpo, binario = false } = {}) {
  const r = await fetch('/api/' + ruta, {
    method: metodo, credentials: 'same-origin',
    headers: cuerpo ? { 'content-type': 'application/json' } : {},
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  if (binario && r.ok) return r;
  let data = {};
  try { data = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) throw new ErrorApi(data.error || `Error ${r.status}`, r.status, data);
  return data;
}

let tToast;
export function toast(msg, error = false, ms = 3800) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.classList.toggle('error', !!error); t.classList.remove('oculto');
  clearTimeout(tToast); tToast = setTimeout(() => t.classList.add('oculto'), ms);
}

export const h2 = (x) => (Math.round((Number(x) || 0) * 100) / 100).toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fechaLarga = (f) => { if (!f) return ''; const d = new Date(f + 'T12:00:00Z'); return d.toLocaleDateString('es-CR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
export const fechaCorta = (f) => { if (!f) return ''; const d = new Date(f + 'T12:00:00Z'); return d.toLocaleDateString('es-CR', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' }); };
export const fechaHora = (iso) => (iso ? new Date(iso).toLocaleString('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'short', timeStyle: 'short' }) : '');
export const colones = (n) => '₡' + (Number(n) || 0).toLocaleString('es-CR');

export const TIPO_TXT = { DIURNA: 'Diurna', MIXTA: 'Mixta', NOCTURNA: 'Nocturna' };
export const CAT_TXT = { NORMAL: 'Día normal', FERIADO: 'Feriado', DIA_LIBRE: 'Día libre' };
export const ESTADO_TXT = { pendiente: 'En validación', aprobada: 'Aprobada', rechazada: 'Rechazada' };
export const ESTADO_PLURAL = { pendiente: 'En validación', aprobada: 'Aprobadas', rechazada: 'Rechazadas' };

export function etiquetaTipo(t) { return `<span class="etq ${String(t).toLowerCase()}">${esc(TIPO_TXT[t] || t)}</span>`; }

export function abrirModal(html, { ancho } = {}) {
  const fondo = document.createElement('div');
  fondo.className = 'modal-fondo';
  fondo.innerHTML = `<div class="modal" role="dialog" aria-modal="true" ${ancho ? `style="max-width:${ancho}px"` : ''}>${html}</div>`;
  const cerrar = () => { fondo.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape') cerrar(); };
  fondo.addEventListener('click', (e) => { if (e.target === fondo || e.target.closest('[data-cerrar]')) cerrar(); });
  document.addEventListener('keydown', tecla);
  document.body.appendChild(fondo);
  const primero = fondo.querySelector('input,select,textarea,button:not(.cerrar)');
  if (primero) setTimeout(() => primero.focus({ preventScroll: true }), 30);
  return { raiz: fondo.querySelector('.modal'), cerrar };
}

export function pedirTexto(titulo, { etiqueta = 'Motivo', minimo = 5, boton = 'Confirmar', claseBoton = 'rojo', ayuda = '' } = {}) {
  return new Promise((resolve) => {
    const m = abrirModal(`<div class="cabeza"><h2>${esc(titulo)}</h2><button class="cerrar" data-cerrar aria-label="Cerrar">×</button></div>
      <div class="campo"><label>${esc(etiqueta)} <span class="req">*</span></label><textarea id="pt-texto" maxlength="500"></textarea>${ayuda ? `<div class="ayuda">${esc(ayuda)}</div>` : ''}</div>
      <div class="acciones fin"><button class="boton claro" data-cerrar>Cancelar</button><button class="boton ${claseBoton}" id="pt-ok">${esc(boton)}</button></div>`, { ancho: 520 });
    let listo = false;
    m.raiz.querySelector('#pt-ok').onclick = () => {
      const v = m.raiz.querySelector('#pt-texto').value.trim();
      if (v.length < minimo) { m.raiz.querySelector('#pt-texto').classList.add('invalido'); toast(`Escriba al menos ${minimo} caracteres.`, true); return; }
      listo = true; m.cerrar(); resolve(v);
    };
    const obs = new MutationObserver(() => { if (!document.body.contains(m.raiz)) { obs.disconnect(); if (!listo) resolve(null); } });
    obs.observe(document.body, { childList: true });
  });
}

export async function descargarRespuesta(resp, nombrePorDefecto) {
  const nombre = resp.headers.get('x-archivo') || nombrePorDefecto;
  const blob = await resp.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return nombre;
}

export function opcionesFraccion(seleccion = '', conCero = false) {
  const ops = [];
  if (conCero) ops.push(`<option value="0" ${Number(seleccion) === 0 && seleccion !== '' ? 'selected' : ''}>0.00 — sin horas extra</option>`);
  for (let i = 1; i <= 48; i++) {
    const v = i * 0.25; const h = Math.floor(v); const m = Math.round((v - h) * 60);
    const txt = [h ? (h === 1 ? '1 hora' : `${h} horas`) : '', m ? `${m} minutos` : ''].filter(Boolean).join(' y ');
    ops.push(`<option value="${v}" ${Math.abs(Number(seleccion) - v) < 1e-9 && seleccion !== '' ? 'selected' : ''}>${v.toFixed(2)} — ${txt}</option>`);
  }
  return ops.join('');
}
