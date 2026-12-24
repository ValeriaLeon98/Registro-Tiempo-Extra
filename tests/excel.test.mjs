// Fidelidad del Excel generado frente a la plantilla oficial.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { generarExcel } from '../netlify/lib/excel.mjs';
import { DEFAULT_PARAMS } from '../public/js/calc.js';
import SEMILLA from '../netlify/lib/seed-colaboradores.mjs';

const plantilla = new Uint8Array(readFileSync(new URL('../assets/plantilla.xlsx', import.meta.url)));
const corte = { id: 'C-20261123', nombre: '23 nov – 6 dic 2026', inicio: '2026-11-23', fin: '2026-12-06', fechaPago: '2026-12-15' };
const colaboradores = SEMILLA.map((c) => ({ ...c, activo: true }));
const turnoA = colaboradores.find((c) => c.grupo === 'Turno A');
const registro = {
  id: 'r1', comprobante: 'HE-2026-00001', codigo: turnoA.codigo, nombre: turnoA.nombre, grupo: 'Turno A', turno: 'Turno A', fecha: '2026-11-25',
  horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00', motivo: 'Pedido urgente', origen: 'formulario', modalidad: 'quincenal',
  calc: { tipoJornada: 'DIURNA', horasTrabajadas: 10, ordinarias: 8, extras: 2, equivalentes: 3, categoria: 'NORMAL', alertas: [], factores: {},
    horas: { extras: 2, diaLibre: 0, extrasDiaLibre: 0, feriado: 0, extrasFeriado: 0, nocturnas: 0 } },
};
const generar = (excel = {}) => generarExcel({
  plantilla, corte, registros: [registro], colaboradores, tipo: 'final', generadoPor: 'prueba', generadoEn: '2026-12-07 08:00',
  params: { ...structuredClone(DEFAULT_PARAMS), excel: { ...DEFAULT_PARAMS.excel, ...excel } },
});
const hojaXml = async (zip, nombre) => {
  const wb = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const rid = new RegExp(`<sheet name="${nombre}"[^>]*r:id="([^"]+)"`).exec(wb)[1];
  const destino = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)[1].replace(/^\/?xl\//, '');
  return zip.file('xl/' + destino).async('string');
};
// Código de cada fila (columna C), resolviendo textos compartidos: la plantilla guarda varios códigos como texto
async function codigosPorFila(zip, xml) {
  const sx = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
  const sst = [...sx.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
  const out = new Map();
  for (const m of xml.matchAll(/<c r="C(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const v = (/<v>([^<]*)<\/v>/.exec(m[3] || '') || [])[1]; const t = (/<t[^>]*>([^<]*)<\/t>/.exec(m[3] || '') || [])[1];
    const cod = /t="s"/.test(m[2]) ? sst[Number(v)] : (t ?? v);
    if (cod != null) out.set(String(cod).trim(), Number(m[1]));
  }
  return out;
}
const formulas = (xml, col) => [...xml.matchAll(new RegExp(`<c r="${col}(\\d+)"[^>]*><f>([^<]*)</f>`, 'g'))].map((m) => m[2].replace(/\d+/g, '#')).filter((f) => f.startsWith('SUM('));

test('Excel: estilos, tema e imágenes idénticos a la plantilla y sin entradas de carpeta', async () => {
  const zt = await JSZip.loadAsync(plantilla, { createFolders: false });
  const zg = await JSZip.loadAsync((await generar()).bytes, { createFolders: false });
  for (const parte of ['xl/styles.xml', 'xl/theme/theme1.xml', ...Object.keys(zt.files).filter((n) => n.includes('/media/'))]) {
    assert.equal(await zg.file(parte).async('base64'), await zt.file(parte).async('base64'), parte);
  }
  assert.deepEqual(Object.values(zg.files).filter((f) => f.dir).map((f) => f.name), []);
});

test('Excel: las fórmulas de total y de la tabla quedan EXACTAMENTE como en la plantilla', async () => {
  const zt = await JSZip.loadAsync(plantilla);
  const zg = await JSZip.loadAsync((await generar()).bytes);
  const celdasF = (xml, col) => new Map([...xml.matchAll(new RegExp(`<c r="${col}(\\d+)"[^>]*>(?:<f[^>]*>([^<]*)</f>|<f[^>]*/>)?`, 'g'))].map((m) => [Number(m[1]), m[2] || null]));
  for (const [hoja, cols, sinFormula] of [['DIURNA', ['BG', 'BH'], 'BI'], ['MIXTA', ['BG', 'BH'], 'BI'], ['NOCTURNA', ['BD', 'BE'], null], ['CEDIS', ['BD', 'BE'], 'BF']]) {
    const t = await hojaXml(zt, hoja); const g = await hojaXml(zg, hoja);
    for (const col of cols) {
      const ft = celdasF(t, col).get(19); const fg = celdasF(g, col);
      assert.ok(ft, `${hoja} ${col}19 tiene fórmula en la plantilla`);
      for (const [r, f] of fg) if (r >= 19 && f && !f.startsWith('SUBTOTAL')) assert.equal(f, ft.replace(/([A-Z]+)19\b/g, `$1${r}`), `${hoja} ${col}${r}`);
    }
    if (sinFormula) for (const [r, f] of celdasF(g, sinFormula)) if (r >= 19 && f && !f.startsWith('SUBTOTAL')) assert.fail(`${hoja} ${sinFormula}${r} no debe tener fórmula (la plantilla no la trae)`);
  }
  // BH de DIURNA sigue sumando BE dos veces, como la plantilla
  assert.equal((await hojaXml(zg, 'DIURNA')).match(/<c r="BH19"[^>]*><f>([^<]*)<\/f>/)[1].match(/BE19/g).length, 2);
  // Tablas: mismas fórmulas de columna calculada que la plantilla
  for (const n of Object.keys(zt.files).filter((x) => /^xl\/tables\/table\d+\.xml$/.test(x))) {
    const cf = (x) => [...x.matchAll(/<calculatedColumnFormula>([^<]*)<\/calculatedColumnFormula>/g)].map((m) => m[1]);
    assert.deepEqual(cf(await zg.file(n).async('string')), cf(await zt.file(n).async('string')), n);
  }
  // Sin marca de borrador dentro de las hojas
  const b = await JSZip.loadAsync((await generarExcel({ plantilla, corte, registros: [registro], colaboradores, tipo: 'borrador', generadoPor: 'p', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) })).bytes);
  assert.doesNotMatch(await hojaXml(b, 'DIURNA'), /BORRADOR/);
});

test('Excel: avisa (sin tocar el archivo) cuando una fórmula de la plantilla no suma horas escritas', async () => {
  const cedis = colaboradores.find((c) => c.grupo === 'CEDIS');
  const libre = { ...registro, id: 'r9', comprobante: 'HE-2026-00009', codigo: cedis.codigo, nombre: cedis.nombre, grupo: 'CEDIS', turno: 'CEDIS', fecha: '2026-12-06',
    calc: { ...registro.calc, categoria: 'DIA_LIBRE', horas: { ...registro.calc.horas, extras: 0, diaLibre: 8 } } };
  const out = await generarExcel({ plantilla, corte, registros: [registro, libre], colaboradores, tipo: 'final', generadoPor: 'p', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) });
  const av = out.resumen.avisos || [];
  assert.equal(av.length, 1, JSON.stringify(av));
  assert.equal(av[0].hoja, 'CEDIS'); assert.equal(av[0].tipo, 'omitidas'); assert.equal(av[0].horas, 8); assert.match(av[0].texto, /06\/12/);
  // El valor en caché es el que Excel calculará con la fórmula de la plantilla (0), no el "correcto"
  const g = await hojaXml(await JSZip.loadAsync(out.bytes), 'CEDIS');
  const fila = [...g.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].find((m) => m[2].includes(`<v>${cedis.codigo}</v>`));
  assert.match(fila[2], /<c r="BE\d+"[^>]*><f>[^<]*<\/f><v>0<\/v><\/c>/);
  // Un registro normal no genera avisos
  assert.deepEqual((await generar()).resumen.avisos || [], []);
});

test('Excel: lista a todo el personal como la plantilla, con las mismas hojas (Detalle App solo si se activa)', async () => {
  let zip = await JSZip.loadAsync((await generar()).bytes);
  const diurna = await hojaXml(zip, 'DIURNA');
  const enDiurna = colaboradores.filter((c) => !c.hoja && ['Turno A', 'Bodega Picking', 'Servicio Interno', 'Mantenimiento'].includes(c.grupo));
  const cods = await codigosPorFila(zip, diurna);
  for (const c of enDiurna) assert.ok(cods.has(c.codigo), `${c.nombre} aparece en DIURNA`);
  const zt = await JSZip.loadAsync(plantilla);
  const hojas = async (z) => [...(await z.file('xl/workbook.xml').async('string')).matchAll(/<sheet [^>]*\/>/g)].map((m) => m[0]);
  assert.deepEqual(await hojas(zip), await hojas(zt), 'mismas hojas, mismo orden, mismos atributos');
  zip = await JSZip.loadAsync((await generar({ hojaDetalle: true })).bytes);
  assert.match(await zip.file('xl/workbook.xml').async('string'), /name="Detalle App"/);
});

test('Excel ROTATIVO: Horario es el rango real trabajado, como en la plantilla', async () => {
  const rot = colaboradores.find((c) => c.hoja === 'ROTATIVO');
  const r = { ...registro, id: 'r2', comprobante: 'HE-2026-00002', codigo: rot.codigo, nombre: rot.nombre, grupo: rot.grupo, turno: rot.grupo, horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '06:00',
    calc: { ...registro.calc, tipoJornada: 'NOCTURNA', horasTrabajadas: 8.5, ordinarias: 6, extras: 2.5, horas: { ...registro.calc.horas, extras: 2.5 } } };
  const { bytes } = await generarExcel({ plantilla, corte, registros: [r], colaboradores, tipo: 'final', generadoPor: 'prueba', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) });
  const xml = await hojaXml(await JSZip.loadAsync(bytes), 'ROTATIVO');
  assert.match(xml, /<c r="F2"[^>]*><is><t[^>]*>9:30 pm a 6 am<\/t>/);
  assert.match(xml, /<c r="G2"[^>]*><v>8\.5<\/v>/);
  assert.match(xml, /<c r="H2"[^>]*><v>6<\/v>/);
  assert.match(xml, /<c r="I2"[^>]*><v>2\.5<\/v>/);
});

test('Excel: cada hora va al día del corte (miércoles 9 dic, 3 h → columna del 09/12) y TOTAL EXTRAS suma solo extras', async () => {
  const corte2 = { id: 'C-20261207', nombre: '7 dic – 20 dic 2026', inicio: '2026-12-07', fin: '2026-12-20', fechaPago: '2026-12-25' };
  const base = (o) => ({ ...registro, ...o, calc: { ...registro.calc, ...o.calc, horas: { ...registro.calc.horas, extras: 0, ...o.calc.horas } } });
  const regs = [
    base({ id: 'm9', comprobante: 'HE-2026-00091', fecha: '2026-12-09', calc: { horas: { extras: 3 } } }),                                     // miércoles 9: 3 h extra
    base({ id: 'v11', comprobante: 'HE-2026-00092', fecha: '2026-12-11', calc: { horas: { extras: 1.5, nocturnas: 1 } } }),                  // viernes 11: 1,5 h extra + 1 h nocturna
    base({ id: 'd13', comprobante: 'HE-2026-00093', fecha: '2026-12-13', calc: { categoria: 'DIA_LIBRE', horas: { diaLibre: 8, extrasDiaLibre: 2 } } }), // domingo 13: día libre
  ];
  const out = await generarExcel({ plantilla, corte: corte2, registros: regs, colaboradores, tipo: 'final', generadoPor: 'p', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) });
  const zipOut = await JSZip.loadAsync(out.bytes);
  const xml = await hojaXml(zipOut, 'DIURNA');
  const fila = (await codigosPorFila(zipOut, xml)).get(turnoA.codigo);
  const valor = (col) => { const m = new RegExp(`<c r="${col}${fila}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`).exec(xml); return m ? Number(m[1]) : null; };
  // Bloques de 3 columnas por día desde E (lun 7): E-G 7/12, H-J 8/12, K-M 9/12, N-P 10/12, Q-S 11/12, T-V 12/12, W-Y 13/12
  assert.equal(valor('K'), 3, 'miércoles 9 → HRS EXTRAS del 09/12');
  assert.equal(valor('H'), null, 'martes 8 sin horas');
  assert.equal(valor('Q'), 1.5); assert.equal(valor('S'), 1, 'nocturnas en su columna');
  assert.equal(valor('X'), 8, 'día libre en HRS DÍA LIBRE del 13/12'); assert.equal(valor('W'), 2, 'extras del día libre en HRS EXTRAS');
  // TOTAL EXTRAS (BG): solo columnas HRS EXTRAS → 3 + 1,5 + 2 = 6,5 (no suma las 8 h de día libre ni la nocturna)
  const bg = new RegExp(`<c r="BG${fila}"[^>]*><f>([^<]*)</f><v>([^<]*)</v>`).exec(xml);
  assert.equal(Number(bg[2]), 6.5);
  const cols = bg[1].replace(/^SUM\(|\)$/g, '').split(',').map((r) => r.replace(/\d+/g, ''));
  assert.deepEqual([...new Set(cols)].sort(), ['AC', 'AF', 'AI', 'AL', 'AO', 'AR', 'AU', 'AX', 'BA', 'BD', 'E', 'H', 'K', 'N', 'Q', 'T', 'W', 'Z'].sort(), 'solo columnas HRS EXTRAS');
});

test('Excel: corte de 18 días → los días sin columna en la hoja se suman en Pendientes, con comentario de la fecha', async () => {
  const corte18 = { id: 'C-20261207', nombre: '7 dic – 24 dic 2026', inicio: '2026-12-07', fin: '2026-12-24', fechaPago: '2026-12-29' };
  const turnoC = colaboradores.find((c) => c.grupo === 'Turno C' && !c.hoja);
  const base = (o) => ({ ...registro, ...o, calc: { ...registro.calc, ...o.calc, horas: { ...registro.calc.horas, extras: 0, ...o.calc.horas } } });
  const regs = [
    base({ id: 'a17', comprobante: 'HE-2026-00171', fecha: '2026-12-23', calc: { horas: { extras: 2 } } }), // día 17: DIURNA tiene 17 columnas
    base({ id: 'a18', comprobante: 'HE-2026-00181', fecha: '2026-12-24', calc: { horas: { extras: 3 } } }), // día 18: no tiene columna → Pendientes
    base({ id: 'c17', comprobante: 'HE-2026-00172', codigo: turnoC.codigo, nombre: turnoC.nombre, grupo: 'Turno C', turno: 'Turno C', fecha: '2026-12-23', calc: { horas: { extras: 1.5 } } }), // NOCTURNA: 16 columnas
  ];
  const out = await generarExcel({ plantilla, corte: corte18, registros: regs, colaboradores, tipo: 'final', generadoPor: 'p', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) });
  const zipOut = await JSZip.loadAsync(out.bytes);
  const sx = await zipOut.file('xl/sharedStrings.xml').async('string');
  const leer = async (hoja, codigo) => {
    const xml = await hojaXml(zipOut, hoja); const fila = (await codigosPorFila(zipOut, xml)).get(codigo);
    return { xml, valor: (col) => { const m = new RegExp(`<c r="${col}${fila}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`).exec(xml); return m ? Number(m[1]) : null; } };
  };
  const d = await leer('DIURNA', turnoA.codigo);
  assert.equal(d.valor('BA'), 2, 'día 17 en la última columna de día de DIURNA');
  assert.equal(d.valor('BD'), 3, 'día 18 en Pendientes');
  assert.equal(d.valor('BG'), 5, 'Horas a pagar incluye Pendientes');
  assert.ok((d.xml + sx).includes('Pendientes del 24/12 (día 18 del corte; la hoja tiene 17 columnas de día): 3 h extra'));
  const n = await leer('NOCTURNA', turnoC.codigo);
  assert.equal(n.valor('BA'), 1.5, 'NOCTURNA: día 17 en Pendientes');
  assert.equal(n.valor('BD'), 1.5, 'NOCTURNA: Horas a pagar incluye Pendientes');
});

test('Excel: feriado trabajado → 8 en HRS FERIADO (y la fecha en DÍA FERIADO); día libre → 8 en HRS DÍA LIBRE de ese día', async () => {
  const { calcularJornada } = await import('../public/js/calc.js');
  const P = structuredClone(DEFAULT_PARAMS);
  const feriados = [{ fecha: '2026-12-25', nombre: 'Navidad', tipo: 'obligatorio' }];
  const corte3 = { id: 'C-20261221', nombre: '21 dic – 3 ene', inicio: '2026-12-21', fin: '2027-01-03', fechaPago: '2027-01-08' };
  const conCalc = (o) => {
    const reg = { ...registro, ...o };
    return { ...reg, calc: calcularJornada({ ...reg, grupo: 'Turno A', modalidad: 'quincenal', feriados }, P) };
  };
  // jornadas cortas a propósito: igual se reportan 8 h
  const fer = conCalc({ id: 'f25', comprobante: 'HE-2026-00125', fecha: '2026-12-25', entrada: '06:00', salida: '10:00', declaradoFeriado: true });
  const lib = conCalc({ id: 'l27', comprobante: 'HE-2026-00127', fecha: '2026-12-27', horarioInicio: '', horarioFin: '', entrada: '06:00', salida: '11:00', declaradoDiaLibre: true });
  assert.equal(fer.calc.horas.feriado, 8); assert.equal(lib.calc.horas.diaLibre, 8);
  const out = await generarExcel({ plantilla, corte: corte3, registros: [fer, lib], colaboradores, tipo: 'final', generadoPor: 'p', generadoEn: 'x', params: P });
  const zipOut = await JSZip.loadAsync(out.bytes);
  const xml = await hojaXml(zipOut, 'DIURNA');
  const fila = (await codigosPorFila(zipOut, xml)).get(turnoA.codigo);
  const valor = (col) => { const m = new RegExp(`<c r="${col}${fila}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`).exec(xml); return m ? Number(m[1]) : null; };
  // DIURNA: BJ DÍA FERIADO, BK HRS FERIADO, BL EXTRAS FERIADO
  const serial25 = (Date.UTC(2026, 11, 25) - Date.UTC(1899, 11, 30)) / 864e5;
  assert.equal(valor('BJ'), serial25, 'DÍA FERIADO = 25/12/2026');
  assert.equal(valor('BK'), 8, 'HRS FERIADO = 8');
  assert.equal(valor('BL'), null, 'sin extras de feriado');
  // domingo 27/12 es el día 7 del corte (21/12 lunes): bloque W-X-Y → X = HRS DÍA LIBRE
  assert.equal(valor('X'), 8, 'HRS DÍA LIBRE del 27/12 = 8');
  assert.equal(valor('W'), null, 'sin extras ese día');
});
