// Prueba de oro: se cargan en la app las MISMAS horas del EJEMPLO de Planillas (assets/plantilla.xlsx)
// y el Excel generado debe quedar idéntico celda por celda: valor, fórmula, resultado en caché y formato.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import { generarExcel, colANum, numACol } from '../netlify/lib/excel.mjs';
import { DEFAULT_PARAMS, sumarDias } from '../public/js/calc.js';
import SEMILLA from '../netlify/lib/seed-colaboradores.mjs';

const plantilla = new Uint8Array(readFileSync(new URL('../assets/plantilla.xlsx', import.meta.url)));
const corte = { id: 'C-20261123', nombre: '23 nov – 6 dic 2026', inicio: '2026-11-23', fin: '2026-12-06', fechaPago: '2026-11-15' };
const HOJAS = ['DIURNA', 'MIXTA', 'NOCTURNA', 'CEDIS'];
const FILA_INICIO = 19;

async function leerLibro(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const wb = await zip.file('xl/workbook.xml').async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const sstXml = zip.file('xl/sharedStrings.xml') ? await zip.file('xl/sharedStrings.xml').async('string') : '';
  const sst = [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
  const hojas = {};
  for (const n of HOJAS) {
    const rid = new RegExp(`<sheet name="${n}"[^>]*r:id="([^"]+)"`).exec(wb)[1];
    const ruta = 'xl/' + new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)[1].replace(/^\/?xl\//, '');
    const xml = await zip.file(ruta).async('string');
    const filas = new Map();
    for (const m of xml.matchAll(/<row r="(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const celdas = new Map();
      for (const c of (m[3] || '').matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[2]; const inner = c[3] || '';
        const v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
        const f = (/<f[^>]*>([\s\S]*?)<\/f>/.exec(inner) || [])[1] || (/<f[^>]*\/>/.test(inner) ? 'COMPARTIDA' : null);
        let valor = v ?? null;
        if (/t="s"/.test(attrs)) valor = sst[Number(v)];
        else if (/t="inlineStr"/.test(attrs)) valor = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('');
        else if (v != null && !isNaN(Number(v))) valor = Number(v);
        celdas.set(colANum(c[1]), { s: (/ s="(\d+)"/.exec(attrs) || [])[1] || null, f, valor });
      }
      filas.set(Number(m[1]), { atrib: m[2].replace(/ r="\d+"/, ''), celdas });
    }
    hojas[n] = { filas, xml };
  }
  return hojas;
}

// Las fórmulas compartidas de la plantilla (<f t="shared" si="0"/>) se expanden para comparar el texto real
function expandirCompartidas(hoja) {
  const maestras = {};
  for (const m of hoja.xml.matchAll(/<c r="([A-Z]+)(\d+)"[^>]*><f t="shared" ref="[^"]+" si="(\d+)">([^<]*)<\/f>/g)) maestras[`${m[1]}:${m[3]}`] = { r: Number(m[2]), f: m[4] };
  for (const m of hoja.xml.matchAll(/<c r="([A-Z]+)(\d+)"[^>]*><f t="shared" si="(\d+)"\/>/g)) {
    const base = maestras[`${m[1]}:${m[3]}`]; const r = Number(m[2]);
    hoja.filas.get(r).celdas.get(colANum(m[1])).f = base.f.replace(new RegExp(`([A-Z]{1,3})${base.r}\\b`, 'g'), `$1${r}`);
  }
}

test('EJEMPLO de Planillas: con las mismas horas, el Excel de la app es idéntico celda por celda, sin omitir ninguna fila', async () => {
  const t = await leerLibro(plantilla);
  for (const n of HOJAS) expandirCompartidas(t[n]);
  const colaboradores = SEMILLA.map((c) => ({ ...c, activo: true }));
  const porCod = new Map(colaboradores.map((c) => [String(c.codigo), c]));
  const registros = []; let k = 0;
  const reg = (c, fecha, horas, extra = {}) => registros.push({ id: `g${++k}`, comprobante: `HE-2026-${String(k).padStart(5, '0')}`, codigo: c.codigo, nombre: c.nombre, grupo: c.grupo, turno: c.grupo, fecha,
    horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:00', motivo: 'x', origen: 'formulario', modalidad: 'quincenal', ...extra.reg,
    calc: { tipoJornada: 'DIURNA', horasTrabajadas: 0, ordinarias: 0, extras: 0, equivalentes: 0, categoria: 'NORMAL', alertas: [], factores: {}, ...extra.calc,
      horas: { extras: 0, diaLibre: 0, extrasDiaLibre: 0, feriado: 0, extrasFeriado: 0, nocturnas: 0, ...horas } } });
  const comparables = {};
  for (const n of HOJAS) {
    const f16 = t[n].filas.get(16).celdas;
    const bloques = [...f16].filter(([col, c]) => col >= 5 && c.f).map(([col]) => col).sort((a, b) => a - b);
    const cPend = [...f16].find(([, c]) => c.valor === 'Pendientes')[0];
    const cFer = [...f16].find(([, c]) => c.valor === 'FERIADOS')[0];
    const num = (fila, col) => Number(fila.celdas.get(col)?.valor) || 0;
    comparables[n] = [];
    for (let r = FILA_INICIO; t[n].filas.get(r)?.celdas.get(2)?.valor; r++) {
      const fila = t[n].filas.get(r);
      const cod = String(fila.celdas.get(3)?.valor ?? '').trim();
      const nombreT = String(fila.celdas.get(4)?.valor ?? '').trim();
      const grupoHoja = SEMILLA.find((x) => x.departamento === fila.celdas.get(2).valor)?.grupo;
      // Personas sin código en la plantilla: registran con un código que no está en la lista y su nombre.
      // Código repetido (112609 en dos personas): registran con ese código y su propio nombre.
      const c = cod && porCod.get(cod)?.nombre === nombreT ? porCod.get(cod) : { codigo: cod || `SC${r}`, nombre: nombreT, grupo: grupoHoja };
      comparables[n].push({ r, cod });
      bloques.forEach((b, i) => { const [e, l, x] = [num(fila, b), num(fila, b + 1), num(fila, b + 2)]; if (e || l || x) reg(c, sumarDias(corte.inicio, i), { extras: e, diaLibre: l, nocturnas: x }); });
      const [pe, pl, px] = [num(fila, cPend), num(fila, cPend + 1), num(fila, cPend + 2)];
      if (pe || pl || px) reg(c, '2026-11-20', { extras: pe, diaLibre: pl, nocturnas: px }, { reg: { tardio: true } });
      const fer = num(fila, cFer);
      if (fer) reg(c, sumarDias('1899-12-30', fer), { feriado: num(fila, cFer + 1), extrasFeriado: num(fila, cFer + 2) }, { calc: { feriado: { nombre: 'Feriado' } } });
    }
  }
  const out = await generarExcel({ plantilla, corte, registros, colaboradores, tipo: 'final', generadoPor: 'prueba', generadoEn: 'x', params: structuredClone(DEFAULT_PARAMS) });
  const g = await leerLibro(out.bytes);
  let comparadas = 0;
  for (const n of HOJAS) {
    const ultima = Math.max(...[...t[n].filas.get(18).celdas.keys()]); // columna Comentarios (texto libre de Planillas)
    assert.ok(comparables[n].length > 0, n);
    for (const { r } of comparables[n]) {
      const rg = r; // cada persona queda en la MISMA fila que en la plantilla
      const a = t[n].filas.get(r); const b = g[n].filas.get(rg);
      assert.equal(b.atrib.replace(/ spans="[^"]*"/, ''), a.atrib.replace(/ spans="[^"]*"/, ''), `${n} fila ${r}: alto y formato de fila`);
      for (let col = 2; col < ultima; col++) {
        const x = a.celdas.get(col) || { s: null, f: null, valor: null }; const y = b.celdas.get(col) || { s: null, f: null, valor: null };
        const ref = `${n} ${numACol(col)}${r}`;
        assert.equal(y.s, x.s, `${ref}: formato`);
        assert.equal(y.f && y.f.replace(new RegExp(`([A-Z]{1,3})${rg}\\b`, 'g'), '$1#'), x.f && x.f.replace(new RegExp(`([A-Z]{1,3})${r}\\b`, 'g'), '$1#'), `${ref}: fórmula`);
        const exacto = col <= 4; // sucursal, código y nombre: idénticos, sin recortar espacios
        const vx = typeof x.valor === 'string' && !exacto ? x.valor.trim() : x.valor; const vy = typeof y.valor === 'string' && !exacto ? y.valor.trim() : y.valor;
        if (typeof vx === 'number' || typeof vy === 'number') assert.ok(Math.abs((Number(vx) || 0) - (Number(vy) || 0)) < 1e-9, `${ref}: valor ${vx} vs ${vy}`);
        else assert.equal(vy || null, vx || null, `${ref}: valor`);
        comparadas++;
      }
    }
  }
  assert.ok(comparadas > 4000, `celdas comparadas: ${comparadas}`);
  // Mismo número de personas por hoja que la plantilla (incluidas las 6 sin código y las 2 con el código 112609)
  for (const n of HOJAS) {
    const cuenta = (h) => { let k = 0; for (let r = FILA_INICIO; h.filas.get(r)?.celdas.get(2)?.valor; r++) k++; return k; };
    assert.equal(cuenta(g[n]), cuenta(t[n]), `${n}: filas de personas`);
  }
  const avisos = out.resumen.avisos || [];
  assert.deepEqual(avisos.filter((a) => !['sinCodigo', 'codigoRepetido'].includes(a.tipo)), [], 'sin avisos de fórmulas');
  assert.deepEqual(avisos.filter((a) => a.tipo === 'sinCodigo').map((a) => a.nombre).sort(),
    ['DANIELA PATRICIA SANCHEZ GONZALEZ', 'ELIZABETH DE LA CRUZ MARTINEZ URBINA', 'ERIKA CHAVES PEREZ', 'JOSE ANDRES LOPEZ NAVARRETE', 'SEBASTIAN ZUÑIGA CESPEDES']);
  assert.equal(avisos.filter((a) => a.tipo === 'codigoRepetido').length, 2);
});
