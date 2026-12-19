// Estado compartido del panel.
import { api, esc } from './comun.js';
import { versionVigente } from './calc.js';

export const S = {
  base: null,          // respuesta de /api/base
  registros: [],       // registros del corte seleccionado
  corteSel: 'abiertos',
  filtro: { grupo: 'Todos', estado: 'pendiente', desde: '', hasta: '', texto: '', soloAlertas: false },
  seleccion: new Set(),
};

export const yo = () => S.base.yo;
export const esAdmin = () => S.base?.yo?.rol === 'admin';
export const hoy = () => S.base.hoy;

export async function cargarBase() {
  S.base = await api('base');
  return S.base;
}

export async function cargarRegistros() {
  const r = await api('registros?corte=' + encodeURIComponent(S.corteSel));
  S.registros = r.registros;
  const vivos = new Set(S.registros.map((x) => x.id));
  for (const id of [...S.seleccion]) if (!vivos.has(id)) S.seleccion.delete(id);
  return S.registros;
}

export function paramsPara(fecha) {
  return versionVigente(S.base.config.versiones, fecha || S.base.hoy)?.params;
}
export function versionHoy() { return versionVigente(S.base.config.versiones, S.base.hoy); }

/** Grupos que el usuario puede gestionar (admin: todos). */
export function gruposPropios() {
  return esAdmin() ? S.base.grupos : S.base.grupos.filter((g) => (S.base.yo.grupos || []).includes(g));
}

export function corte(id) { return S.base.cortes.find((c) => c.id === id) || null; }
export function nombreCorte(id) { if (!id) return 'Sin corte'; const c = corte(id); return c ? c.nombre : id; }
const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** Nombre del Excel de un corte, como lo usa Planillas: "Extras_al_06_de_Dic". */
export function excelDeCorte(c) { return c ? `Extras_al_${c.fin.slice(8, 10)}_de_${MESES_CORTOS[Number(c.fin.slice(5, 7)) - 1]}` : ''; }
export function corteAbierto(id) { if (!id) return true; const c = corte(id); return !c || c.estado === 'abierto'; }

export function opcionesGrupo(sel, lista = gruposPropios()) {
  return lista.map((g) => `<option ${g === sel ? 'selected' : ''}>${esc(g)}</option>`).join('');
}

/** Suma de horas por tipo de un registro (usa el cálculo guardado). */
export function horasDe(r) {
  const h = r.calc?.horas || {};
  return {
    trabajadas: r.calc?.horasTrabajadas || 0, ordinarias: r.calc?.ordinarias || 0,
    extras: h.extras || 0, feriado: h.feriado || 0, extrasFeriado: h.extrasFeriado || 0,
    diaLibre: h.diaLibre || 0, extrasDiaLibre: h.extrasDiaLibre || 0, nocturnas: h.nocturnas || 0,
    totalExtras: (h.extras || 0) + (h.extrasFeriado || 0) + (h.extrasDiaLibre || 0),
    equivalentes: r.calc?.equivalentes || 0,
  };
}
