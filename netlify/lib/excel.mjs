// Generador del Excel oficial a partir de la plantilla, editando el XML del .xlsx.
// Se modifican SOLO las celdas de datos: logos, comentarios, estilos, tablas, notas y hojas ocultas se conservan.
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { diffDias, sumarDias, DIAS_SEMANA } from '../../public/js/calc.js';

const HOJAS_GRILLA = ['DIURNA', 'MIXTA', 'NOCTURNA', 'CEDIS'];

// ---------------- utilidades A1 ----------------
export function colANum(c) { let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
export function numACol(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
const partir = (ref) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref); return m ? { col: m[1], row: Number(m[2]) } : null; };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function serialFecha(f) { return diffDias('1899-12-30', f); }
const dm = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;
const redondo = (x) => Math.round(x * 100) / 100;
const nf = (x) => String(redondo(Number(x) || 0)).replace('.', ',');

function leerSST(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
}

function partirHoja(xml) {
  const i = xml.indexOf('<sheetData>');
  const j = xml.indexOf('</sheetData>');
  if (i < 0) { // hoja sin datos: <sheetData/>
    const k = xml.indexOf('<sheetData/>');
    return { cabeza: xml.slice(0, k), filas: [], cola: xml.slice(k + '<sheetData/>'.length) };
  }
  const cuerpo = xml.slice(i + '<sheetData>'.length, j);
  const filas = [...cuerpo.matchAll(/<row [^>]*?(?:\/>|>[\s\S]*?<\/row>)/g)].map((m) => ({ r: Number(/<row r="(\d+)"/.exec(m[0])[1]), xml: m[0] }));
  return { cabeza: xml.slice(0, i), filas, cola: xml.slice(j + '</sheetData>'.length) };
}
const unirHoja = (h) => `${h.cabeza}<sheetData>${h.filas.map((f) => f.xml).join('')}</sheetData>${h.cola}`;

function celdas(filaXml) {
  return [...filaXml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ col: m[1], row: Number(m[2]), attrs: m[3], inner: m[4] || '' }));
}
const estiloDe = (attrs) => (/ s="(\d+)"/.exec(attrs) || [])[1];
function valorCelda(c, sst) {
  const v = (/<v>([\s\S]*?)<\/v>/.exec(c.inner) || [])[1];
  if (/t="s"/.test(c.attrs)) return v != null ? sst[Number(v)] : '';
  if (/t="inlineStr"/.test(c.attrs)) return [...c.inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('');
  const f = (/<f[^>]*>([\s\S]*?)<\/f>/.exec(c.inner) || [])[1];
  return v != null ? (isNaN(Number(v)) ? v : Number(v)) : (f ? `=${f}` : '');
}
const formulaDe = (c) => (/<f[^>]*>([\s\S]*?)<\/f>/.exec(c.inner) || [])[1] || null;

// Construcción de celdas
function celdaNum(ref, s, v) { return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${v}</v></c>`; }
function celdaTxt(ref, s, t) { return `<c r="${ref}"${s ? ` s="${s}"` : ''} t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`; }
function celdaVacia(ref, s) { return `<c r="${ref}"${s ? ` s="${s}"` : ''}/>`; }
function celdaFormula(ref, s, f, v) { return `<c r="${ref}"${s ? ` s="${s}"` : ''}><f>${f}</f><v>${v}</v></c>`; }
function celdaValor(ref, s, v) {
  if (v === null || v === undefined || v === '' || v === 0) return celdaVacia(ref, s);
  return typeof v === 'number' ? celdaNum(ref, s, v) : celdaTxt(ref, s, v);
}

/** Reemplaza (o crea) una celda en una fila. */
function ponerCelda(filaXml, col, nuevaCelda) {
  const cs = celdas(filaXml);
  const n = colANum(col);
  const existente = cs.find((c) => c.col === col);
  if (existente) {
    const re = new RegExp(`<c r="${col}${existente.row}"[^>]*?(?:/>|>[\\s\\S]*?</c>)`);
    return filaXml.replace(re, nuevaCelda);
  }
  const despues = cs.find((c) => colANum(c.col) > n);
  if (despues) {
    const re = new RegExp(`<c r="${despues.col}${despues.row}"`);
    return filaXml.replace(re, (m) => nuevaCelda + m);
  }
  return filaXml.replace(/<\/row>$/, nuevaCelda + '</row>').replace(/\/>$/, '>' + nuevaCelda + '</row>');
}

// ---------------- desplazamiento de filas ----------------
function crearMapa(inicioDatos, totalViejo, totalNuevo) {
  const delta = totalNuevo - totalViejo;
  return (row, esFin) => {
    if (row < inicioDatos) return row;
    if (row >= totalViejo) return row + delta;
    if (esFin && row === totalViejo - 1) return totalNuevo - 1;
    return Math.min(row, totalNuevo - 1);
  };
}
function mapearRef(ref, mapa) {
  if (ref.includes(':')) {
    const [a, b] = ref.split(':');
    return `${mapearRef1(a, mapa, false)}:${mapearRef1(b, mapa, true)}`;
  }
  return mapearRef1(ref, mapa, false);
}
function mapearRef1(r, mapa, esFin) {
  return r.replace(/^(\$?[A-Z]+\$?)(\d+)$/, (_, c, n) => c + mapa(Number(n), esFin));
}
const mapearSqref = (s, mapa) => s.split(/\s+/).filter(Boolean).map((r) => mapearRef(r, mapa)).join(' ');
function mapearFormula(f, mapa) {
  return f.split(/(\[[^\]]*\])/).map((seg) => (seg.startsWith('[') ? seg
    : seg.replace(/(^|[^A-Za-z0-9_$!.])(\$?[A-Z]{1,3}\$?)(\d+)(?![\d(A-Za-z_])/g, (m, pre, c, n) => pre + c + mapa(Number(n), false)))).join('');
}
/** Lleva una fórmula de la fila `de` a la fila `a` (solo referencias relativas a la misma fila; las de tabla [..] no se tocan). */
function moverFormula(f, de, a) {
  return f.split(/(\[[^\]]*\])/).map((seg) => (seg.startsWith('[') ? seg
    : seg.replace(/(^|[^A-Za-z0-9_$!.])(\$?[A-Z]{1,3})(\d+)(?![\d(A-Za-z_])/g, (m, pre, c, n) => (Number(n) === de ? pre + c + a : m)))).join('');
}
/** Columnas (número) referidas en la fila `r`, con repeticiones. */
function refsDeFila(f, r) {
  const out = [];
  f.split(/(\[[^\]]*\])/).forEach((seg) => {
    if (seg.startsWith('[')) return;
    for (const m of seg.matchAll(/(^|[^A-Za-z0-9_$!.])\$?([A-Z]{1,3})\$?(\d+)(?![\d(A-Za-z_])/g)) if (Number(m[3]) === r) out.push(colANum(m[2]));
  });
  return out;
}
/** Valor en caché de una fórmula SUM de la plantilla: suma lo que Excel sumará (incluidas omisiones o repeticiones). */
const sumaRefs = (f, r, val) => redondo(refsDeFila(f, r).reduce((s, k) => s + (Number(val[k]) || 0), 0));

function mapearAtributosHoja(xml, mapa) {
  return xml
    .replace(/(<dimension ref=")([^"]+)"/, (_, p, r) => `${p}${mapearRef(r, mapa)}"`)
    .replace(/(topLeftCell=")([^"]+)"/g, (_, p, r) => `${p}${mapearRef(r, mapa)}"`)
    .replace(/(activeCell=")([^"]+)"/g, (_, p, r) => `${p}${mapearRef(r, mapa)}"`)
    .replace(/(<selection[^>]*sqref=")([^"]+)"/g, (_, p, r) => `${p}${mapearSqref(r, mapa)}"`)
    .replace(/(<protectedRange[^>]*sqref=")([^"]+)"/g, (_, p, r) => `${p}${mapearSqref(r, mapa)}"`)
    .replace(/(<conditionalFormatting[^>]*sqref=")([^"]+)"/g, (_, p, r) => `${p}${mapearSqref(r, mapa)}"`)
    .replace(/(<dataValidation [^>]*sqref=")([^"]+)"/g, (_, p, r) => `${p}${mapearSqref(r, mapa)}"`)
    .replace(/(<hyperlink [^>]*ref=")([^"]+)"/g, (_, p, r) => `${p}${mapearRef(r, mapa)}"`)
    .replace(/(<mergeCell ref=")([^"]+)"/g, (_, p, r) => `${p}${mapearRef(r, mapa)}"`);
}
function moverFila(f, mapa) {
  const nr = mapa(f.r, false);
  if (nr === f.r) return f;
  let xml = f.xml.replace(/^<row r="\d+"/, `<row r="${nr}"`)
    .replace(/<c r="([A-Z]+)\d+"/g, (_, c) => `<c r="${c}${nr}"`)
    .replace(/<f([^>]*)>([\s\S]*?)<\/f>/g, (_, a, fx) => `<f${a.replace(/ref="([^"]+)"/, (m, r) => `ref="${mapearRef(r, mapa)}"`)}>${mapearFormula(fx, mapa)}</f>`);
  return { r: nr, xml };
}

// ---------------- rutas del paquete ----------------
async function mapaHojas(zip) {
  const wb = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const destinos = Object.fromEntries([...rels.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const hojas = {};
  [...wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].forEach((m, i) => {
    const t = destinos[m[2]].replace(/^\/?xl\//, '');
    hojas[m[1].replace(/&amp;/g, '&')] = { ruta: 'xl/' + t, indice: i };
  });
  return hojas;
}
async function tablaDeHoja(zip, rutaHoja) {
  const relRuta = rutaHoja.replace('worksheets/', 'worksheets/_rels/') + '.rels';
  const rel = zip.file(relRuta);
  if (!rel) return null;
  const x = await rel.async('string');
  const m = /Target="\.\.\/tables\/([^"]+)"/.exec(x);
  return m ? 'xl/tables/' + m[1] : null;
}

// ---------------- agregación ----------------
function hojaDeColaborador(colab, params) {
  if (colab?.hoja) return colab.hoja;
  return params.grupos?.[colab?.grupo]?.hoja || 'DIURNA';
}

function agregar(registros, corte, params) {
  const cfg = params.excel || {};
  const mult = cfg.diaLibreFormato === 'x2' ? 2 : 1;
  const porColab = new Map();
  const nDias = diffDias(corte.inicio, corte.fin) + 1;
  for (const r of [...registros].sort((a, b) => (a.fecha < b.fecha ? -1 : 1))) {
    if (!porColab.has(r.codigo)) porColab.set(r.codigo, { dias: Array.from({ length: nDias }, () => ({ ext: 0, libre: 0, noct: 0 })), pend: { ext: 0, libre: 0, noct: 0 }, feriados: [], comentarios: [], registros: [] });
    const a = porColab.get(r.codigo);
    a.registros.push(r);
    const h = r.calc.horas;
    let ext = h.extras; let libre = h.diaLibre * mult;
    if (h.extrasDiaLibre) {
      if (cfg.extrasDiaLibreColumna === 'DIA_LIBRE') libre += h.extrasDiaLibre * mult;
      else { ext += h.extrasDiaLibre; a.comentarios.push(`${dm(r.fecha)}: ${nf(h.extrasDiaLibre)} h extra en día libre (factor ${nf(r.calc.factores.extrasDiaLibre ?? params.factorExtraDiaLibre)})`); }
    }
    const idx = diffDias(corte.inicio, r.fecha);
    const destino = !r.tardio && idx >= 0 && idx < nDias ? a.dias[idx] : a.pend;
    destino.ext += ext; destino.libre += libre; destino.noct += h.nocturnas || 0;
    if (destino === a.pend && (ext || libre || h.nocturnas)) {
      a.comentarios.push(`Pendientes del ${dm(r.fecha)}${r.corteOriginalId ? ` (corte ${r.corteOriginalId})` : ''}: ${[ext && `${nf(ext)} h extra`, libre && `${nf(libre)} h día libre`, h.nocturnas && `${nf(h.nocturnas)} h noct`].filter(Boolean).join(', ')}`);
    }
    if (h.feriado || h.extrasFeriado || r.calc.feriado) {
      a.feriados.push({ fecha: r.fecha, hrs: h.feriado, ext: h.extrasFeriado, nombre: r.calc.feriado?.nombre, tardio: !!r.tardio });
    }
    if (r.bono?.tiene) a.comentarios.push(`${/^bono/i.test(r.bono.tipo) ? r.bono.tipo : 'Bono ' + r.bono.tipo}${r.bono.detalle ? ` (${r.bono.detalle})` : ''} ${dm(r.fecha)}: ₡${Number(r.bono.monto || 0).toLocaleString('es-CR')}`);
    if (r.justificacion12) a.comentarios.push(`${dm(r.fecha)} >${params.maxTotalDia} h: ${r.justificacion12.texto}`);
  }
  for (const a of porColab.values()) {
    if (a.feriados.length > 1) a.comentarios.unshift(`Feriados: ${a.feriados.map((f) => `${dm(f.fecha)} ${nf(f.hrs)} h + ${nf(f.ext)} ext${f.tardio ? ' (tardío)' : ''}`).join('; ')}`);
    else if (a.feriados[0]?.tardio) a.comentarios.unshift(`Feriado ${dm(a.feriados[0].fecha)} reportado tarde`);
  }
  return porColab;
}

// ---------------- hojas de grilla (DIURNA/MIXTA/NOCTURNA/CEDIS) ----------------
async function llenarGrilla(zip, nombreHoja, info, sst, datos) {
  const { corte, colaboradores, params, porColab } = datos;
  let xml = await zip.file(info.ruta).async('string');
  const rutaTabla = await tablaDeHoja(zip, info.ruta);
  if (!rutaTabla) return { filas: 0 };
  let tablaXml = await zip.file(rutaTabla).async('string');
  const ref = /<table [^>]*\sref="([^"]+)"/.exec(tablaXml)[1];
  const [ini, fin] = ref.split(':').map(partir);
  const conTotales = /totalsRowCount="1"/.test(tablaXml);
  const filaEnc = ini.row;
  const totalViejo = conTotales ? fin.row : fin.row + 1;
  const hoja = partirHoja(xml);
  const fila = (n) => hoja.filas.find((f) => f.r === n);
  const etiquetas = fila(filaEnc + 1) ? celdas(fila(filaEnc + 1).xml).map((c) => valorCelda(c, sst)) : [];
  const inicioDatos = etiquetas.some((t) => /c[oó]digo colaborador/i.test(String(t))) ? filaEnc + 2 : filaEnc + 1;
  const colIni = colANum(ini.col); const colFin = colANum(fin.col);

  // Fila 16 (encabezado de días) y celdas de periodo
  const filaDias = fila(filaEnc - 1);
  const csDias = celdas(filaDias.xml);
  const bloques = csDias.filter((c) => formulaDe(c) && /^\$?[A-Z]+\$?\d+(\+1)?$/.test(formulaDe(c))).map((c) => colANum(c.col)).sort((a, b) => a - b);
  const colTexto = (re) => { const c = csDias.find((x) => re.test(String(valorCelda(x, sst)))); return c ? colANum(c.col) : null; };
  const cPend = colTexto(/^pendientes$/i); const cTot = colTexto(/horas a pagar/i); const cFer = colTexto(/^feriados$/i);
  if (!bloques.length || !cPend || !cTot || !cFer) throw new Error(`La hoja ${nombreHoja} no tiene la estructura esperada (bloques de días, Pendientes, Horas a pagar, Feriados).`);
  const nDias = diffDias(corte.inicio, corte.fin) + 1;
  // Si el corte tiene más días que columnas de día en esta hoja (hasta 18 días), los que no caben se suman en Pendientes.
  const diasFuera = Math.max(0, nDias - bloques.length);
  const refInicio = formulaDe(csDias.find((c) => colANum(c.col) === bloques[0])).replace(/\$/g, '');
  const pIni = partir(refInicio);

  // Encabezado: fecha de pago, periodo, fechas de cada día
  const serIni = serialFecha(corte.inicio);
  for (const f of hoja.filas) {
    if (f.r === pIni.row) {
      const cs = celdas(f.xml).filter((c) => colANum(c.col) >= colANum(pIni.col) && /<v>/.test(c.inner) && !/t="s"/.test(c.attrs));
      if (cs[0]) f.xml = ponerCelda(f.xml, cs[0].col, celdaNum(`${cs[0].col}${f.r}`, estiloDe(cs[0].attrs), serIni));
      if (cs[1]) f.xml = ponerCelda(f.xml, cs[1].col, celdaNum(`${cs[1].col}${f.r}`, estiloDe(cs[1].attrs), serialFecha(corte.fin)));
    }
    if (f.r === pIni.row - 1) {
      const cs = celdas(f.xml).filter((c) => /<v>/.test(c.inner) && !/t="s"/.test(c.attrs) && !formulaDe(c));
      if (cs[0]) f.xml = ponerCelda(f.xml, cs[0].col, celdaNum(`${cs[0].col}${f.r}`, estiloDe(cs[0].attrs), serialFecha(corte.fechaPago)));
    }
    if (f.r === filaDias.r) {
      bloques.forEach((col, i) => {
        const c = celdas(f.xml).find((x) => colANum(x.col) === col);
        f.xml = ponerCelda(f.xml, c.col, celdaFormula(`${c.col}${f.r}`, estiloDe(c.attrs), formulaDe(c), serIni + i));
      });
    }
  }

  // TODAS las filas de la plantilla se conservan en su lugar, con sucursal, código y nombre tal cual
  // (también personas sin código o con código repetido). Solo se escriben horas; las personas nuevas van al final.
  const filasDatosPlantilla = hoja.filas.filter((f) => f.r >= inicioDatos && f.r < totalViejo);
  const compartidas = {};
  const formulaReal = (c) => {
    const m = /<f([^>]*)>([\s\S]*?)<\/f>|<f([^>]*)\/>/.exec(c.inner);
    if (!m) return null;
    const attrs = m[1] ?? m[3]; const si = (/ si="(\d+)"/.exec(attrs) || [])[1];
    if (m[2]) { if (si != null) compartidas[`${c.col}:${si}`] = { fx: m[2], r: c.row }; return m[2]; }
    const base = si != null && compartidas[`${c.col}:${si}`];
    return base ? moverFormula(base.fx, base.r, c.row) : null;
  };
  const slots = filasDatosPlantilla.map((f) => {
    const cs = celdas(f.xml);
    const formulas = new Map(cs.map((c) => [colANum(c.col), formulaReal(c)]));
    const celda = (k) => cs.find((c) => colANum(c.col) === k);
    const cod = celda(colIni + 1) ? String(valorCelda(celda(colIni + 1), sst)).trim() : '';
    const nombre = celda(colIni + 2) ? String(valorCelda(celda(colIni + 2), sst)).trim() : '';
    const originales = new Map();
    for (const k of [colIni, colIni + 1, colIni + 2]) {
      const c = celda(k);
      if (c) originales.set(k, c.inner ? `<c r="${c.col}${c.row}"${c.attrs}>${c.inner}</c>` : `<c r="${c.col}${c.row}"${c.attrs}/>`);
    }
    const estilos = Object.fromEntries(cs.map((c) => [colANum(c.col), estiloDe(c.attrs)]));
    const atrib = /^<row r="\d+"([^>]*?)\/?>/.exec(f.xml)[1];
    const fuera = cs.filter((c) => colANum(c.col) < colIni || colANum(c.col) > colFin).map((c) => ({ col: c.col, s: estiloDe(c.attrs) }));
    return { r: f.r, pf: { cod, nombre, formulas, estilos, atrib, fuera, originales }, c: null, regs: [] };
  });
  const primeraFila = slots[0] ? { r: slots[0].r, formulas: slots[0].pf.formulas } : null;

  // Ubicar a cada persona: por código; si el código está repetido en la plantilla, por nombre;
  // si su fila de la plantilla no tiene código, por nombre completo. Si no está en la plantilla, fila nueva al final.
  const palabras = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  const comunes = (a, b) => { const y = new Set(palabras(b)); return palabras(a).filter((t) => y.has(t)).length; };
  const mismoNombre = (a, b) => {
    const x = palabras(a); const y = palabras(b);
    if (!x.length || !y.length) return false;
    const [corto, largo] = x.length <= y.length ? [x, new Set(y)] : [y, new Set(x)];
    return (corto.length >= 2 || x.length === y.length) && corto.every((t) => largo.has(t));
  };
  const repetidos = new Map();
  for (const s of slots) if (s.pf.cod) repetidos.set(s.pf.cod, [...(repetidos.get(s.pf.cod) || []), s]);
  const buscarSlot = (codigo, nombre) => {
    const cod = String(codigo ?? '').trim();
    const mismos = (cod && repetidos.get(cod)) || [];
    if (mismos.length === 1) return mismos[0];
    if (mismos.length > 1) return mismos.reduce((m, s) => (comunes(s.pf.nombre, nombre) > comunes(m.pf.nombre, nombre) ? s : m));
    return slots.find((s) => !s.pf.cod && s.pf.nombre && mismoNombre(s.pf.nombre, nombre)) || null;
  };
  const colabPorCod = new Map(colaboradores.map((c) => [String(c.codigo), c]));
  const nuevosPorCod = new Map();
  const slotNuevo = (c) => { const k = String(c.codigo); if (!nuevosPorCod.has(k)) nuevosPorCod.set(k, { r: null, pf: null, c, regs: [] }); return nuevosPorCod.get(k); };
  for (const reg of datos.registros) {
    const c = colabPorCod.get(String(reg.codigo));
    if (!c || hojaDeColaborador(c, params) !== nombreHoja) continue;
    const s = buscarSlot(reg.codigo, reg.nombre || c.nombre) || slotNuevo(c);
    s.c ||= c; s.regs.push(reg);
  }
  if (params.excel?.incluirSinHoras) {
    for (const c of colaboradores) {
      if (c.activo === false || c.fueraDeLista || hojaDeColaborador(c, params) !== nombreHoja) continue;
      if (!buscarSlot(c.codigo, c.nombre)) slotNuevo(c);
    }
  }
  const nuevosSlots = [...nuevosPorCod.values()].sort((a, b) => String(a.c.nombre).localeCompare(String(b.c.nombre), 'es'));
  nuevosSlots.forEach((s, j) => { s.r = totalViejo + j; });
  const todos = [...slots, ...nuevosSlots];
  if (!todos.length) todos.push({ r: inicioDatos, pf: null, c: null, regs: [] });
  const n = (totalViejo - inicioDatos) + nuevosSlots.length || 1;
  const totalNuevo = inicioDatos + n;
  const mapa = crearMapa(inicioDatos, totalViejo, totalNuevo);

  // Formato: cada fila de la plantilla conserva su formato exacto (bordes, colores, alto de fila);
  // una persona nueva recibe el formato más común de las filas de la plantilla.
  const firma = (f) => celdas(f.xml).map((c) => `${c.col}:${estiloDe(c.attrs)}`).join() + /^<row r="\d+"([^>]*?)\/?>/.exec(f.xml)[1];
  const frecuencia = new Map(); for (const f of filasDatosPlantilla) frecuencia.set(firma(f), (frecuencia.get(firma(f)) || 0) + 1);
  const modelo = [...filasDatosPlantilla].sort((x, y) => frecuencia.get(firma(y)) - frecuencia.get(firma(x)))[0] || fila(inicioDatos);
  const estilosModelo = {}; for (const c of celdas(modelo.xml)) estilosModelo[colANum(c.col)] = estiloDe(c.attrs);
  const atribModelo = /^<row r="\d+"([^>]*?)\/?>/.exec(modelo.xml)[1];
  const L = numACol;
  const colsExt = bloques; const colsLibre = bloques.map((b) => b + 1); const colsNoct = bloques.map((b) => b + 2);
  // Totales: se copian TAL CUAL las fórmulas de la plantilla (Planillas rechaza documentos con fórmulas modificadas):
  // cada fila conserva las fórmulas de su fila en la plantilla; una persona nueva recibe las de la primera fila.
  // Si una fórmula de la plantilla omite o repite celdas, el Excel sale igual a la plantilla y la app lo avisa en pantalla.
  const filaEtiquetas = fila(filaEnc + 1);
  const titulo = (col) => { const c = filaEtiquetas && celdas(filaEtiquetas.xml).find((x) => colANum(x.col) === col); return c ? String(valorCelda(c, sst)).trim() : L(col); };
  const totales = [
    { col: cTot, esperadas: [...colsExt, cPend], categoria: 'extras' },
    { col: cTot + 1, esperadas: [...colsLibre, cPend + 1], categoria: 'día libre' },
    { col: cTot + 2, esperadas: [...colsNoct, cPend + 2], categoria: 'nocturnas' },
  ].map((t) => ({ ...t, titulo: titulo(t.col) }));
  const formulaDeFila = (sl, col) => {
    const p = sl.pf ? { r: sl.r, formulas: sl.pf.formulas } : primeraFila;
    const fx = p?.formulas.get(col);
    return fx ? moverFormula(fx, p.r, sl.r) : null;
  };
  const etiquetaCol = (k) => {
    const b = bloques.findIndex((x) => k >= x && k <= x + 2);
    return b >= 0 ? dm(sumarDias(corte.inicio, b)) : 'Pendientes';
  };
  const avisos = [];
  const nuevas = [];
  const totalesColumna = {};
  const acumular = (col, v) => { totalesColumna[col] = (totalesColumna[col] || 0) + (Number(v) || 0); };
  for (const sl of todos) {
    const { r, c, pf } = sl;
    let a = null;
    if (sl.regs.length) {
      a = agregar(sl.regs.map((x) => ({ ...x, codigo: '#' })), corte, params).get('#');
      if (c?.fueraDeLista) a.comentarios.unshift('Código no registrado en la lista de colaboradores');
    }
    const val = {};
    if (c && !pf) {
      val[colIni] = c.departamento || params.grupos?.[c.grupo]?.departamento || c.grupo;
      val[colIni + 1] = /^[1-9]\d{0,14}$/.test(c.codigo) ? Number(c.codigo) : String(c.codigo);
      val[colIni + 2] = c.nombre;
    }
    if (a && diasFuera) {
      a.dias.slice(bloques.length).forEach((d, j) => {
        if (!(d.ext || d.libre || d.noct)) return;
        a.pend.ext += d.ext; a.pend.libre += d.libre; a.pend.noct += d.noct;
        a.comentarios.push(`Pendientes del ${dm(sumarDias(corte.inicio, bloques.length + j))} (día ${bloques.length + j + 1} del corte; la hoja tiene ${bloques.length} columnas de día): ${[d.ext && `${nf(d.ext)} h extra`, d.libre && `${nf(d.libre)} h día libre`, d.noct && `${nf(d.noct)} h noct`].filter(Boolean).join(', ')}`);
      });
      a.dias = a.dias.slice(0, bloques.length);
    }
    if (a) {
      a.dias.forEach((d, k) => { val[bloques[k]] = redondo(d.ext); val[bloques[k] + 1] = redondo(d.libre); val[bloques[k] + 2] = redondo(d.noct); });
      val[cPend] = redondo(a.pend.ext); val[cPend + 1] = redondo(a.pend.libre); val[cPend + 2] = redondo(a.pend.noct);
      if (a.feriados.length) {
        val[cFer] = serialFecha(a.feriados[0].fecha);
        val[cFer + 1] = redondo(a.feriados.reduce((s, f) => s + f.hrs, 0));
        val[cFer + 2] = redondo(a.feriados.reduce((s, f) => s + f.ext, 0));
      }
      if (a.comentarios.length) val[colFin] = a.comentarios.join(' | ');
    }
    const codigo = pf ? pf.cod : c?.codigo; const nombre = pf ? pf.nombre : c?.nombre;
    const quien = `${nombre}${codigo ? ` (${codigo})` : ''}`;
    // Datos de la plantilla que Planillas debe corregir (solo cuando esa fila lleva horas)
    if (a && pf && !pf.cod) {
      avisos.push({ hoja: nombreHoja, codigo: c?.codigo, nombre, tipo: 'sinCodigo',
        texto: `${nombreHoja} · ${nombre}: en la plantilla no tiene código. Sus horas se cargaron en su fila (se ubicó por nombre; en la app usó el código ${[...new Set(sl.regs.map((x) => x.codigo))].join(', ')}). Pida a Planillas que le asigne el código.` });
    }
    if (a && pf?.cod && repetidos.get(pf.cod).length > 1) {
      avisos.push({ hoja: nombreHoja, codigo: pf.cod, nombre, tipo: 'codigoRepetido',
        texto: `${nombreHoja} · el código ${pf.cod} está repetido en la plantilla (${repetidos.get(pf.cod).map((x) => x.pf.nombre).join(' y ')}). Las horas de ${nombre} se ubicaron por el nombre de la solicitud; confirme el código con Planillas.` });
    }
    // Avisos: horas que la fórmula de la plantilla no suma, suma dos veces o que quedan sin total
    const fxTotal = new Map(totales.map((t) => [t.col, formulaDeFila(sl, t.col)]));
    if (a) {
      for (const t of totales) {
        const fx = fxTotal.get(t.col);
        if (!fx) {
          const sinTotal = redondo(t.esperadas.reduce((s2, k) => s2 + (Number(val[k]) || 0), 0));
          if (sinTotal) avisos.push({ hoja: nombreHoja, codigo, nombre, columna: t.titulo, horas: sinTotal, tipo: 'sinFormula',
            texto: `${nombreHoja} · ${quien}: la columna "${t.titulo}" no tiene fórmula en la plantilla; ${nf(sinTotal)} h de ${t.categoria} quedan en los días pero sin total.` });
          continue;
        }
        const cuenta = new Map(); for (const k of refsDeFila(fx, r)) cuenta.set(k, (cuenta.get(k) || 0) + 1);
        const om = t.esperadas.filter((k) => !cuenta.has(k) && Number(val[k]));
        const hOm = redondo(om.reduce((s2, k) => s2 + Number(val[k]), 0));
        if (hOm) avisos.push({ hoja: nombreHoja, codigo, nombre, columna: t.titulo, horas: hOm, tipo: 'omitidas',
          texto: `${nombreHoja} · ${quien}: la fórmula de la plantilla en "${t.titulo}" no suma ${nf(hOm)} h de ${t.categoria} (${om.map(etiquetaCol).join(', ')}).` });
        const rep2 = [...cuenta].filter(([k, v]) => v > 1 && t.esperadas.includes(k) && Number(val[k]));
        const hRep = redondo(rep2.reduce((s2, [k, v]) => s2 + Number(val[k]) * (v - 1), 0));
        if (hRep) avisos.push({ hoja: nombreHoja, codigo, nombre, columna: t.titulo, horas: hRep, tipo: 'repetidas',
          texto: `${nombreHoja} · ${quien}: la fórmula de la plantilla en "${t.titulo}" suma dos veces ${nf(hRep)} h de ${t.categoria} (${rep2.map(([k]) => etiquetaCol(k)).join(', ')}).` });
      }
    }
    const estilos = pf ? pf.estilos : estilosModelo;
    const partes = (pf?.fuera || []).filter((x) => colANum(x.col) < colIni).map((x) => celdaVacia(`${x.col}${r}`, x.s));
    for (let col = colIni; col <= colFin; col++) {
      const refC = `${L(col)}${r}`;
      const s = estilos[col];
      if (pf && col <= colIni + 2) { if (pf.originales.has(col)) partes.push(pf.originales.get(col)); continue; } // sucursal, código y nombre: tal cual la plantilla
      if (fxTotal.has(col)) {
        const fx = fxTotal.get(col);
        if (fx) { const v = sumaRefs(fx, r, val); partes.push(celdaFormula(refC, s, fx, v)); acumular(col, v); } else partes.push(celdaVacia(refC, s));
        continue;
      }
      partes.push(celdaValor(refC, s, val[col]));
      if (typeof val[col] === 'number' && col !== colIni + 1 && col !== cFer) acumular(col, val[col]);
    }
    for (const x of (pf?.fuera || []).filter((y) => colANum(y.col) > colFin)) partes.push(celdaVacia(`${x.col}${r}`, x.s));
    nuevas.push({ r, xml: `<row r="${r}"${pf ? pf.atrib : atribModelo}>${partes.join('')}</row>` });
  }

  // Reconstruir filas: anteriores + nuevas + posteriores desplazadas
  const antes = hoja.filas.filter((f) => f.r < inicioDatos);
  const despues = hoja.filas.filter((f) => f.r >= totalViejo).map((f) => moverFila(f, mapa));
  // Valores en caché de la fila de totales de la tabla
  if (conTotales) {
    const nombresCols = [...tablaXml.matchAll(/<tableColumn [^>]*name="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    const ft = despues.find((f) => f.r === totalNuevo);
    if (ft) {
      for (const c of celdas(ft.xml)) {
        const fx = formulaDe(c);
        const m = fx && /SUBTOTAL\(109,[^[]*\[([^\]]+)\]\)/.exec(fx);
        if (!m) continue;
        const idx = nombresCols.indexOf(m[1].replace(/&amp;/g, '&'));
        if (idx < 0) continue;
        const v = redondo(totalesColumna[colIni + idx] || 0);
        ft.xml = ponerCelda(ft.xml, c.col, `<c r="${c.col}${ft.r}"${c.attrs}><f>${fx}</f><v>${v}</v></c>`);
      }
    }
  }
  hoja.filas = [...antes, ...nuevas, ...despues];
  hoja.cabeza = mapearAtributosHoja(hoja.cabeza, mapa);
  hoja.cola = mapearAtributosHoja(hoja.cola, mapa);
  zip.file(info.ruta, unirHoja(hoja));

  // Tabla: nuevo rango y fórmulas de columna calculada corregidas
  const nuevaRef = `${ini.col}${ini.row}:${fin.col}${mapa(fin.row, true)}`;
  tablaXml = tablaXml.replace(/(<table [^>]*\sref=")[^"]+"/, `$1${nuevaRef}"`).replace(/(<autoFilter ref=")[^"]+"/, `$1${nuevaRef}"`);
  zip.file(rutaTabla, tablaXml);
  return { filas: todos.filter((x) => x.regs.length).length, mapa, avisos };
}

// ---------------- hoja ROTATIVO (un renglón por jornada) ----------------
async function llenarRotativo(zip, info, sst, datos) {
  const { colaboradores, params, porColab } = datos;
  const hoja = partirHoja(await zip.file(info.ruta).async('string'));
  const enc = hoja.filas.find((f) => f.r === 1);
  if (!enc) return { filas: 0 };
  const plantillaDatos = hoja.filas.filter((f) => f.r > 1);
  const modelo = plantillaDatos.find((f) => celdas(f.xml).some((c) => c.col === 'D' && /<v>/.test(c.inner))) || plantillaDatos[0];
  const separador = plantillaDatos.find((f) => !/<v>/.test(f.xml) && /s="/.test(f.xml));
  const est = {}; if (modelo) for (const c of celdas(modelo.xml)) est[c.col] = estiloDe(c.attrs);
  const estTurno = {};
  for (const f of plantillaDatos) for (const c of celdas(f.xml)) if (c.col === 'E') { const v = valorCelda(c, sst); if (v) estTurno[String(v).toLowerCase()] = estiloDe(c.attrs); }
  const sSep = separador ? estiloDe(celdas(separador.xml)[0]?.attrs || '') : null;
  const atrib = modelo ? /^<row r="\d+"([^>]*?)\/?>/.exec(modelo.xml)[1].replace(/ spans="[^"]*"/, ' spans="1:17"') : ' spans="1:17"';
  const lista = colaboradores.filter((c) => hojaDeColaborador(c, params) === 'ROTATIVO' && porColab.has(c.codigo)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const filas = [enc];
  const merges = [];
  let r = 2;
  const hhmm12 = (t) => { const [h, m] = t.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; const h12 = h % 12 || 12; return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''} ${ap}`; };
  const turnoTxt = { DIURNA: 'Diurno', MIXTA: 'Mixto', NOCTURNA: 'Nocturno' };
  for (const c of lista) {
    for (const reg of porColab.get(c.codigo).registros) {
      const h = reg.calc.horas;
      const tardio = !!reg.tardio;
      const t = turnoTxt[reg.calc.tipoJornada];
      const v = {
        A: /^[1-9]\d{0,14}$/.test(c.codigo) ? Number(c.codigo) : c.codigo, B: c.nombre, C: null, D: serialFecha(reg.fecha), E: t,
        F: `${hhmm12(reg.entrada)} a ${hhmm12(reg.salida)}`, G: reg.calc.horasTrabajadas, H: reg.calc.ordinarias,
        I: tardio ? 0 : h.extras + h.extrasDiaLibre, J: h.diaLibre * (params.excel?.diaLibreFormato === 'x2' ? 2 : 1), K: tardio ? h.extras + h.extrasDiaLibre : 0, L: null,
        M: h.feriado, N: h.extrasFeriado, O: reg.bono?.tiene ? Number(reg.bono.monto) || 0 : null, P: null,
        Q: [reg.comprobante, (reg.horarioInicio ? `Horario asignado ${hhmm12(reg.horarioInicio)} a ${hhmm12(reg.horarioFin)}` : 'Día libre trabajado'), tardio && 'Tardío', h.extrasDiaLibre && `${nf(h.extrasDiaLibre)} h extra en día libre`, reg.bono?.tiene && reg.bono.tipo].filter(Boolean).join(' | '),
      };
      const partes = [];
      for (let k = 1; k <= 17; k++) {
        const col = numACol(k);
        const s = col === 'E' ? (estTurno[String(t).toLowerCase()] || est.E) : est[col];
        partes.push(celdaValor(`${col}${r}`, s, v[col]));
      }
      filas.push({ r, xml: `<row r="${r}"${atrib}>${partes.join('')}</row>` });
      r++;
    }
    filas.push({ r, xml: `<row r="${r}" spans="1:17">${Array.from({ length: 17 }, (_, k) => celdaVacia(`${numACol(k + 1)}${r}`, sSep)).join('')}</row>` });
    merges.push(`A${r}:Q${r}`);
    r++;
  }
  hoja.filas = filas;
  hoja.cabeza = hoja.cabeza.replace(/<dimension ref="[^"]+"/, `<dimension ref="A1:Q${Math.max(r - 1, 1)}"`).replace(/topLeftCell="[^"]+"/, 'topLeftCell="A2"').replace(/activeCell="[^"]+" sqref="[^"]+"/, 'activeCell="A2" sqref="A2"');
  hoja.cola = hoja.cola.replace(/<mergeCells[^>]*>[\s\S]*?<\/mergeCells>/, merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '');
  zip.file(info.ruta, unirHoja(hoja));
  return { filas: lista.length };
}

// ---------------- hoja de detalle (auditoría) ----------------
function hojaDetalle(datos, estiloEnc, estiloFecha) {
  const { registros, corte, colaboradores, params, tipo, generadoPor, generadoEn } = datos;
  const enc = ['N.º solicitud', 'Fecha trabajada', 'Día', 'Código', 'Nombre', 'Grupo', 'Turno declarado', 'Hoja Excel', 'Modalidad pago', 'Horario asignado', 'Entrada real', 'Salida real',
    'Tipo jornada', 'Hrs trabajadas', 'Ordinarias', 'Extras', 'HRS EXTRAS (1,5)', 'Día libre', 'Extras día libre', 'Feriado', 'Extras feriado', 'HRS NOCT', 'Horas equivalentes',
    'Categoría', 'Tardío', 'Corte original', 'Motivo', 'Bono', 'Monto bono', 'Origen', 'Aprobado por', 'Aprobado en', 'Corregido', 'Justificación >12 h', 'Alertas'];
  const fila = (r, vals, s) => `<row r="${r}">${vals.map((v, i) => {
    const ref = `${numACol(i + 1)}${r}`;
    if (v && typeof v === 'object' && v.fecha) return celdaNum(ref, estiloFecha, serialFecha(v.fecha));
    if (v === null || v === undefined || v === '') return celdaVacia(ref, s);
    return typeof v === 'number' ? celdaNum(ref, s, v) : celdaTxt(ref, s, v);
  }).join('')}</row>`;
  const filas = [
    fila(1, [`Corte ${corte.nombre}: ${corte.inicio} a ${corte.fin} | Pago ${corte.fechaPago} | Reporte ${tipo.toUpperCase()} | Generado ${generadoEn} por ${generadoPor} | Solo registros APROBADOS`]),
    fila(2, enc, estiloEnc),
  ];
  const colabs = new Map(colaboradores.map((c) => [c.codigo, c]));
  [...registros].sort((a, b) => (a.nombre + a.fecha < b.nombre + b.fecha ? -1 : 1)).forEach((r, i) => {
    const h = r.calc.horas; const c = colabs.get(r.codigo);
    filas.push(fila(i + 3, [r.comprobante, { fecha: r.fecha }, DIAS_SEMANA[new Date(r.fecha + 'T00:00:00Z').getUTCDay()], r.codigo, r.nombre, r.grupo, r.turno, hojaDeColaborador(c || r, params),
      r.modalidad === 'semanal' ? 'Semanal no comercial' : 'Quincenal/mensual', r.horarioInicio ? `${r.horarioInicio}–${r.horarioFin}` : 'Día libre', r.entrada, r.salida,
      r.calc.tipoJornada, r.calc.horasTrabajadas, r.calc.ordinarias, r.calc.extras, h.extras, h.diaLibre, h.extrasDiaLibre, h.feriado, h.extrasFeriado, h.nocturnas, r.calc.equivalentes,
      r.calc.categoria, r.tardio ? 'Sí' : 'No', r.corteOriginalId || '', `${r.motivoCategoria ? r.motivoCategoria + ': ' : ''}${r.motivo}`,
      r.bono?.tiene ? `${r.bono.tipo}${r.bono.detalle ? ' - ' + r.bono.detalle : ''}` : '', r.bono?.tiene ? Number(r.bono.monto) || 0 : null,
      r.origen, r.aprobadoPor || '', r.aprobadoEn ? r.aprobadoEn.replace('T', ' ').slice(0, 16) + ' UTC' : '', r.corregido ? 'Sí' : 'No', r.justificacion12?.texto || '',
      (r.calc.alertas || []).map((x) => x.codigo).join(', ')]));
  });
  const ult = filas.length;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${numACol(enc.length)}${ult}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="4" width="12" customWidth="1"/><col min="5" max="5" width="40" customWidth="1"/><col min="6" max="26" width="14" customWidth="1"/><col min="27" max="27" width="50" customWidth="1"/><col min="28" max="35" width="18" customWidth="1"/></cols><sheetData>${filas.join('')}</sheetData><autoFilter ref="A2:${numACol(enc.length)}${Math.max(ult, 2)}"/><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

async function agregarHoja(zip, nombre, xmlHoja) {
  let wb = await zip.file('xl/workbook.xml').async('string');
  let rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  let ct = await zip.file('[Content_Types].xml').async('string');
  const nums = Object.keys(zip.files).map((f) => /^xl\/worksheets\/sheet(\d+)\.xml$/.exec(f)).filter(Boolean).map((m) => Number(m[1]));
  const n = Math.max(0, ...nums) + 1;
  const ids = [...rels.matchAll(/Id="rId(\d+)"/g)].map((m) => Number(m[1]));
  const rid = `rId${Math.max(0, ...ids) + 1}`;
  const sheetIds = [...wb.matchAll(/sheetId="(\d+)"/g)].map((m) => Number(m[1]));
  zip.file(`xl/worksheets/sheet${n}.xml`, xmlHoja);
  rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/></Relationships>`);
  ct = ct.replace('</Types>', `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  wb = wb.replace('</sheets>', `<sheet name="${esc(nombre)}" sheetId="${Math.max(...sheetIds) + 1}" r:id="${rid}"/></sheets>`);
  // filtro automático requiere nombre definido oculto
  const idx = [...wb.matchAll(/<sheet /g)].length - 1;
  const def = `<definedName name="_xlnm._FilterDatabase" localSheetId="${idx}" hidden="1">'${esc(nombre)}'!$A$2:$AI$2</definedName>`;
  wb = wb.includes('<definedNames>') ? wb.replace('<definedNames>', `<definedNames>${def}`) : wb.replace('</sheets>', `</sheets><definedNames>${def}</definedNames>`);
  zip.file('xl/workbook.xml', wb); zip.file('xl/_rels/workbook.xml.rels', rels); zip.file('[Content_Types].xml', ct);
}

// ---------------- API principal ----------------
/**
 * @param {object} o plantilla (Uint8Array), corte, registros (aprobados del corte), colaboradores, params (vigentes al fin del corte),
 *                   tipo ('borrador'|'final'), generadoPor, generadoEn
 */
export async function generarExcel(o) {
  const zip = await JSZip.loadAsync(o.plantilla, { createFolders: false });
  const sst = leerSST(zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '');
  const hojas = await mapaHojas(zip);
  // Códigos aprobados que no están en la lista de colaboradores (formulario abierto): se incluyen con el nombre y turno del registro
  const conocidos = new Set(o.colaboradores.map((c) => c.codigo));
  const fuera = [];
  for (const r of o.registros) if (!conocidos.has(r.codigo)) { conocidos.add(r.codigo); fuera.push({ codigo: r.codigo, nombre: r.nombre, grupo: r.grupo || r.turno, activo: true, hoja: null, fueraDeLista: true }); }
  const datos = { ...o, colaboradores: [...o.colaboradores, ...fuera], porColab: agregar(o.registros, o.corte, o.params) };
  for (const c of fuera) datos.porColab.get(c.codigo)?.comentarios.unshift('Código no registrado en la lista de colaboradores');
  const resumen = {};
  let wb = await zip.file('xl/workbook.xml').async('string');
  for (const nombre of HOJAS_GRILLA) {
    if (!hojas[nombre]) continue;
    const r = await llenarGrilla(zip, nombre, hojas[nombre], sst, datos);
    resumen[nombre] = r.filas;
    if (r.avisos?.length) (resumen.avisos ||= []).push(...r.avisos);
    if (r.mapa) {
      wb = wb.replace(new RegExp(`(<definedName [^>]*localSheetId="${hojas[nombre].indice}"[^>]*>)([^<]+)(</definedName>)`, 'g'), (m, a, ref, c) => a + ref.replace(/(\$?[A-Z]+\$?)(\d+)(?=$|[^\d])/g, (mm, col, row) => col + r.mapa(Number(row), true)) + c);
    }
  }
  if (hojas.ROTATIVO) resumen.ROTATIVO = (await llenarRotativo(zip, hojas.ROTATIVO, sst, datos)).filas;
  // Recalcular al abrir y eliminar la cadena de cálculo (las fórmulas cambiaron)
  wb = wb.replace(/<calcPr([^>]*?)\/>/, (m, a) => `<calcPr${a.replace(/ fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`);
  zip.file('xl/workbook.xml', wb);
  if (zip.file('xl/calcChain.xml')) {
    zip.remove('xl/calcChain.xml');
    const rels = (await zip.file('xl/_rels/workbook.xml.rels').async('string')).replace(/<Relationship [^>]*Target="calcChain\.xml"\/>/, '');
    zip.file('xl/_rels/workbook.xml.rels', rels);
    const ct = (await zip.file('[Content_Types].xml').async('string')).replace(/<Override PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '');
    zip.file('[Content_Types].xml', ct);
  }
  // Estilos reutilizados de la plantilla para la hoja de detalle
  let estiloEnc = null; let estiloFecha = null;
  if (hojas.ROTATIVO) {
    const h = partirHoja(await JSZip.loadAsync(o.plantilla, { createFolders: false }).then((z) => z.file(hojas.ROTATIVO.ruta).async('string')));
    const f1 = h.filas.find((f) => f.r === 1); const f2 = h.filas.find((f) => f.r === 2);
    if (f1) estiloEnc = estiloDe(celdas(f1.xml)[0]?.attrs || '');
    if (f2) estiloFecha = estiloDe((celdas(f2.xml).find((c) => c.col === 'D') || {}).attrs || '');
  }
  if (o.params.excel?.hojaDetalle === true) await agregarHoja(zip, 'Detalle App', hojaDetalle(datos, estiloEnc, estiloFecha));
  // Sin entradas de carpeta (la plantilla no las trae; JSZip las agrega al escribir archivos)
  for (const [n, f] of Object.entries(zip.files)) if (f.dir) delete zip.files[n];
  const buf = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const sha256 = createHash('sha256').update(buf).digest('hex');
  return { bytes: buf, sha256, resumen, registros: o.registros.length };
}

const MESES_CORTOS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
/** Mismo nombre que usa Planillas: "Extras_al_06_de_Dic.xlsx" (día de corte). El borrador lleva la marca solo en el nombre. */
export function nombreArchivo(corte, tipo) {
  const base = `Extras_al_${corte.fin.slice(8, 10)}_de_${MESES_CORTOS[Number(corte.fin.slice(5, 7)) - 1]}`;
  return `${base}${tipo === 'final' ? '' : '_BORRADOR'}.xlsx`;
}
