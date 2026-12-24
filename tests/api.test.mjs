import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

process.env.HE_LOCAL_STORE = mkdtempSync(path.join(tmpdir(), 'he-test-'));
const { default: api } = await import('../netlify/functions/api.mjs');
const { hoyCR } = await import('../netlify/lib/datos.mjs');
const { sumarDias } = await import('../public/js/calc.js');

const HOY = hoyCR();
const BASE = 'http://localhost:8888/api/';
class Cliente {
  constructor() { this.cookie = ''; }
  async req(metodo, ruta, body) {
    const r = await api(new Request(BASE + ruta, { method: metodo, headers: { 'content-type': 'application/json', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined }));
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  }
}
const pub = new Cliente();
const admin = new Cliente();
const jefeB = new Cliente();

// Fechas relativas a hoy: corte anterior (ya terminó, aún recibe envíos) y corte actual.
const prevIni = sumarDias(HOY, -16); const prevFin = sumarDias(HOY, -3);
const actIni = sumarDias(HOY, -2); const actFin = sumarDias(HOY, 11);
const lunesPrev = (() => { let f = prevIni; while (new Date(f + 'T00:00:00Z').getUTCDay() !== 1) f = sumarDias(f, 1); return f; })();
const domPrev = sumarDias(lunesPrev, 6);

// Las horas extra se registran el mismo día: cada envío público de prueba se hace "al terminar la jornada",
// fijando el reloj del servidor con HE_AHORA (solo pruebas).
function finJornadaISO(b, minutosDespues = 10) {
  const [he, me] = b.entrada.split(':').map(Number); const [hs, ms] = b.salida.split(':').map(Number);
  let fin = hs * 60 + ms; if (fin <= he * 60 + me) fin += 1440;
  return new Date(Date.parse(b.fecha + 'T00:00:00-06:00') + (fin + minutosDespues) * 60e3).toISOString();
}
async function registrar(body, { a = null } = {}) {
  process.env.HE_AHORA = a || finJornadaISO(body);
  try { return await pub.req('POST', 'public/registro', body); } finally { delete process.env.HE_AHORA; }
}
const formA = (o = {}) => ({ codigo: '112705', nombre: 'Adriana Barboza Aguilar', turno: 'Turno A', fecha: lunesPrev, horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00', motivoCategoria: 'Alta demanda de producción', motivo: 'Pedido urgente de lentes', declaradoFeriado: false, declaradoDiaLibre: false, extrasDeclaradas: 2, tieneBono: false, ...o });

test('configuración pública disponible sin sesión', async () => {
  const r = await pub.req('GET', 'public/config');
  assert.equal(r.status, 200);
  assert.ok(r.data.grupos['Turno A']); assert.ok(r.data.feriados.length >= 10);
  assert.deepEqual(r.data.grupos['Turno C'].horarios, ['21:30-03:30']);
});

test('login: todos entran con Noma27 sin obligar a cambiarla; vleon es administrador', async () => {
  let r = await admin.req('POST', 'login', { email: 'fcastro@gruponoma.com', clave: 'mala' });
  assert.equal(r.status, 401);
  r = await admin.req('POST', 'login', { email: 'FCastro@gruponoma.com', clave: 'Noma27' });
  assert.equal(r.status, 200); assert.equal(r.data.usuario.debeCambiar, false);
  r = await admin.req('GET', 'base'); assert.equal(r.status, 200);
  assert.equal(r.data.colaboradores.length, 77); assert.equal(r.data.usuarios.length, 6);
  const vleon = new Cliente();
  r = await vleon.req('POST', 'login', { email: 'vleon@gruponoma.com', clave: 'Noma27' });
  assert.equal(r.status, 200); assert.equal(r.data.usuario.rol, 'admin');
  r = await vleon.req('GET', 'base'); assert.equal(r.status, 200); assert.equal(r.data.usuarios.length, 6, 've y administra usuarios');
  // cambiar la contraseña sigue siendo opcional y no puede ser la inicial
  r = await vleon.req('POST', 'clave', { actual: 'Noma27', nueva: 'Noma27' }); assert.equal(r.status, 400);
});

test('crear cortes y validar traslapes', async () => {
  let r = await admin.req('POST', 'cortes', { inicio: prevIni, fin: prevFin, limiteEnvio: sumarDias(HOY, 1), limiteAprobacion: sumarDias(HOY, 2), fechaPago: sumarDias(HOY, 5) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await admin.req('POST', 'cortes', { inicio: sumarDias(prevFin, -1), fin: actFin, limiteEnvio: actFin, limiteAprobacion: actFin, fechaPago: actFin });
  assert.equal(r.status, 400); assert.match(r.data.error, /traslapa/);
  r = await admin.req('POST', 'cortes', { inicio: actIni, fin: actFin, limiteEnvio: sumarDias(actFin, 1), limiteAprobacion: sumarDias(actFin, 2), fechaPago: sumarDias(actFin, 4) });
  assert.equal(r.status, 200);
});

let regA; let regLibre;
test('formulario: sugiere turno por código, calcula y da número de solicitud', async () => {
  let r = await pub.req('POST', 'public/colaborador', { codigo: '555123' });
  assert.equal(r.status, 200); assert.equal(r.data.encontrado, false);
  r = await pub.req('POST', 'public/colaborador', { codigo: '112705' });
  assert.equal(r.data.encontrado, true); assert.equal(r.data.grupo, 'Turno A'); assert.equal(r.data.nombre, undefined, 'no expone el nombre');
  r = await registrar(formA({ nombre: 'Adriana' }));
  assert.equal(r.status, 400); assert.match(r.data.error, /nombre completo/);
  r = await registrar(formA({ motivo: '' }));
  assert.equal(r.status, 400); assert.match(r.data.error, /motivo/);
  r = await registrar(formA());
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.match(r.data.solicitud, /^HE-\d{4}-\d{5}$/);
  assert.equal(r.data.calc.extras, 2); assert.equal(r.data.calc.tipoJornada, 'DIURNA');
  regA = r.data;
});

test('bloquea duplicados y horarios traslapados', async () => {
  let r = await registrar(formA());
  assert.equal(r.status, 409); assert.match(r.data.error, /duplicado/i);
  r = await registrar(formA({ entrada: '15:00', salida: '18:00' }));
  assert.equal(r.status, 409); assert.match(r.data.error, /traslapa/i);
});

test('día libre: solo se declara Sí (sin horario asignado ni horas) y la jefatura decide', async () => {
  const r = await registrar(formA({ fecha: domPrev, declaradoDiaLibre: true, horarioInicio: '', horarioFin: '', extrasDeclaradas: null }));
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.calc.categoria, 'DIA_LIBRE');
  assert.equal(r.data.calc.horas.diaLibre, 8); assert.equal(r.data.calc.horas.extrasDiaLibre, 2);
  assert.ok(!r.data.calc.alertas.some((a) => /^LIBRE_/.test(a.codigo)), 'no se compara contra un día libre registrado');
  regLibre = r.data;
});

test('formulario público: fecha abierta (otro día se acepta, futura no) y registro posterior con alerta', async () => {
  const ayer = sumarDias(HOY, -1);
  // otro día de la semana pasada: se acepta (fecha abierta) y la jefatura ve que se registró días después
  let r = await registrar(formA({ fecha: sumarDias(lunesPrev, 4) }), { a: new Date().toISOString() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const posterior = r.data;
  // fecha futura → rechazada
  r = await registrar(formA({ codigo: '112549', nombre: 'Andrea Maria Ramirez Brenes', fecha: sumarDias(HOY, 1) }), { a: new Date().toISOString() });
  assert.equal(r.status, 400); assert.match(r.data.error, /futura/);
  // Turno C 21:30–06:00 que entró ayer y registra hoy a las 06:10 con la fecha de entrada
  const noche = formA({ codigo: '112549', nombre: 'Andrea Maria Ramirez Brenes', turno: 'Turno C', fecha: ayer, horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '06:00', extrasDeclaradas: null });
  r = await registrar(noche, { a: `${HOY}T06:10:00-06:00` });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.fecha, ayer);
  const todos = (await admin.req('GET', 'registros?corte=abiertos')).data.registros;
  const xp = todos.find((y) => y.comprobante === posterior.solicitud);
  // lunesPrev + 4 está entre 6 y 12 días antes de hoy
  assert.ok(xp.alertasTodas.some((a) => a.codigo === 'REGISTRO_POSTERIOR'), 'registrado 3+ días después → alerta');
  assert.ok(!todos.find((y) => y.comprobante === r.data.solicitud).alertasTodas.some((a) => a.codigo === 'REGISTRO_POSTERIOR'));
  // registrar antes de la hora de salida → se acepta, con alerta para la jefatura
  r = await registrar(formA({ codigo: '120002', nombre: 'Alexander Mendez Aguero', fecha: HOY, entrada: '06:00', salida: '16:00' }), { a: `${HOY}T11:00:00-06:00` });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const anticipado = r.data;
  const lista = (await admin.req('GET', 'registros?corte=abiertos')).data.registros;
  const x = lista.find((y) => y.comprobante === anticipado.solicitud);
  assert.ok(x.alertasTodas.some((a) => a.codigo === 'REGISTRO_ANTICIPADO'));
  // la configuración pública trae la hora del servidor y el motivo Vacaciones
  const cfg = (await pub.req('GET', 'public/config')).data;
  assert.ok(cfg.ahora && cfg.hoy); assert.ok(cfg.motivos.includes('Vacaciones'));
});

test('jornada de más de 12 h: solo administrador con justificación', async () => {
  let r = await registrar(formA({ fecha: sumarDias(lunesPrev, 1), entrada: '05:00', salida: '18:30', extrasDeclaradas: '' }));
  assert.equal(r.status, 200); assert.equal(r.data.calc.exceso12, true);
  const largo = r.data;
  r = await admin.req('GET', `registros?corte=C-${prevIni.replace(/-/g, '')}`);
  const reg = r.data.registros.find((x) => x.comprobante === largo.comprobante);
  r = await admin.req('POST', 'registros/accion', { items: [{ id: reg.id, corteId: reg.corteId }], accion: 'aprobar' });
  assert.equal(r.status, 400); assert.match(r.data.error, /justificación/);
  r = await admin.req('POST', 'registros/accion', { items: [{ id: reg.id, corteId: reg.corteId }], accion: 'aprobar', justificacion: 'Inventario anual autorizado por gerencia' });
  assert.equal(r.status, 200); assert.equal(r.data.procesados, 1);
});

test('jefatura: solo ve y aprueba su grupo; puede agregar colaboradores de su área', async () => {
  let r = await jefeB.req('POST', 'login', { email: 'bruiz@gruponoma.com', clave: 'Noma27' });
  assert.equal(r.status, 200);
  r = await jefeB.req('GET', `registros?corte=C-${prevIni.replace(/-/g, '')}`);
  assert.equal(r.status, 200); assert.equal(r.data.registros.length, 0, 'no ve registros de Turno A');
  r = await jefeB.req('POST', 'registros/accion', { items: [{ id: 'x', corteId: `C-${prevIni.replace(/-/g, '')}` }], accion: 'aprobar' });
  assert.equal(r.status, 200); assert.equal(r.data.procesados, 0);
  r = await jefeB.req('POST', 'colaboradores', { nuevo: true, codigo: '999001', nombre: 'Persona Nueva Prueba', grupo: 'Turno B', modalidad: 'semanal', diaLibre: 0, horarioInicio: '14:00', horarioFin: '21:30' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await jefeB.req('POST', 'colaboradores', { nuevo: true, codigo: '999002', nombre: 'Otra Persona Prueba', grupo: 'Turno A', modalidad: 'semanal', diaLibre: 0 });
  assert.equal(r.status, 403);
  r = await jefeB.req('POST', 'colaboradores', { nuevo: true, codigo: '999001', nombre: 'Duplicado', grupo: 'Turno B', modalidad: 'semanal' });
  assert.equal(r.status, 409);
  r = await jefeB.req('GET', 'base');
  assert.ok(r.data.colaboradores.every((c) => c.grupo === 'Turno B')); assert.equal(r.data.usuarios, undefined);
  // registro de su nuevo colaborador, aprobación por jefatura
  r = await jefeB.req('POST', 'registros', { codigo: '999001', nombre: 'Persona Nueva Prueba', turno: 'Turno B', fecha: lunesPrev, horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '22:00', motivo: 'Cierre de pedidos', declaradoFeriado: false, declaradoDiaLibre: false });
  assert.equal(r.status, 200); assert.equal(r.data.registro.calc.extras, 1); assert.equal(r.data.registro.origen, 'jefatura');
  r = await jefeB.req('POST', 'registros/accion', { items: [{ id: r.data.registro.id, corteId: r.data.registro.corteId }], accion: 'aprobar' });
  assert.equal(r.data.procesados, 1);
});

test('rechazo exige motivo; corrección guarda original e historial', async () => {
  let r = await admin.req('GET', `registros?corte=C-${prevIni.replace(/-/g, '')}`);
  const libre = r.data.registros.find((x) => x.comprobante === regLibre.comprobante);
  r = await admin.req('POST', 'registros/accion', { items: [{ id: libre.id, corteId: libre.corteId }], accion: 'rechazar' });
  assert.equal(r.status, 400);
  const a = (await admin.req('GET', `registros?corte=C-${prevIni.replace(/-/g, '')}`)).data.registros.find((x) => x.comprobante === regA.comprobante);
  r = await admin.req('POST', 'registros/corregir', { id: a.id, corteId: a.corteId, cambios: { salida: '15:30' }, motivo: 'Marca del reloj indica 15:30' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.registro.calc.extras, 1.5); assert.equal(r.data.registro.original.salida, '16:00');
  assert.ok(r.data.registro.historial.some((h) => h.accion === 'corregido' && h.cambios.salida));
  r = await admin.req('POST', 'registros/accion', { items: [{ id: a.id, corteId: a.corteId }, { id: libre.id, corteId: libre.corteId }], accion: 'aprobar' });
  assert.equal(r.data.procesados, 2);
});

test('formulario abierto: código fuera de lista y nombre distinto se aceptan con alerta; consulta por código', async () => {
  const cid = `C-${prevIni.replace(/-/g, '')}`;
  let r = await registrar(formA({ codigo: '555123', nombre: 'Carlos Nuevo Ingreso', turno: 'Turno C', fecha: sumarDias(lunesPrev, 2), horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '06:00', extrasDeclaradas: '' }));
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.nombre, 'Carlos Nuevo Ingreso'); assert.equal(r.data.calc.extras, 2.5);
  const nuevo = r.data;
  r = await registrar(formA({ nombre: 'Juan Perez Mora', fecha: sumarDias(lunesPrev, 3) }));
  assert.equal(r.status, 200); assert.equal(r.data.nombre, 'ADRIANA GABRIELA BARBOZA AGUILAR', 'en el Excel manda el nombre de la lista');
  const distinto = r.data;
  r = await admin.req('GET', `registros?corte=${cid}`);
  const rn = r.data.registros.find((x) => x.comprobante === nuevo.solicitud);
  const rd = r.data.registros.find((x) => x.comprobante === distinto.solicitud);
  assert.ok(rn.alertasTodas.some((a) => a.codigo === 'CODIGO_NUEVO' && a.nivel === 'rojo'));
  assert.ok(rd.alertasTodas.some((a) => a.codigo === 'NOMBRE_DISTINTO'));
  assert.equal(rn.grupo, 'Turno C');
  // consulta: solo con el código; la solicitud en validación ya aparece con su día, horario y horas (aún no suma a lo aprobado)
  r = await pub.req('POST', 'public/consulta', { codigo: '555123' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.aprobadas, 0); assert.equal(r.data.enValidacion, 1);
  assert.equal(r.data.solicitudes, 1); assert.equal(r.data.totales.extras, 0); assert.equal(r.data.totalesValidacion.extras, 2.5);
  const enVal = r.data.cortes[0].registros[0];
  assert.equal(enVal.solicitud, nuevo.solicitud); assert.equal(enVal.estado, 'pendiente');
  assert.equal(enVal.fecha, sumarDias(lunesPrev, 2)); assert.equal(enVal.entrada, '21:30'); assert.equal(enVal.salida, '06:00');
  assert.ok(enVal.horasTrabajadas > 0); assert.equal(enVal.horas.extras, 2.5); assert.ok(enVal.enviadoEn);
  assert.equal(r.data.nombre, 'Carlos N. I.', 'solo primer nombre e iniciales');
  r = await pub.req('POST', 'public/consulta', { codigo: '' });
  assert.equal(r.status, 400);
  r = await pub.req('POST', 'public/consulta', { codigo: '999999' });
  assert.equal(r.status, 404);
  // la jefatura de Turno C no existe en esta prueba: aprueba administración; rechazo con motivo visible al colaborador
  r = await admin.req('POST', 'registros/accion', { items: [{ id: rn.id, corteId: rn.corteId }], accion: 'aprobar' });
  assert.equal(r.data.procesados, 1);
  r = await admin.req('POST', 'registros/accion', { items: [{ id: rd.id, corteId: rd.corteId }], accion: 'rechazar', motivo: 'El código no corresponde: envíe de nuevo con su código' });
  assert.equal(r.data.procesados, 1);
  r = await pub.req('POST', 'public/consulta', { codigo: ' 555123 ' });
  assert.equal(r.data.aprobadas, 1); assert.equal(r.data.enValidacion, 0);
  assert.equal(r.data.cortes.length, 1); assert.equal(r.data.cortes[0].corte.inicio, prevIni); assert.ok(r.data.cortes[0].corte.fechaPago);
  assert.equal(r.data.cortes[0].registros[0].solicitud, nuevo.solicitud); assert.equal(r.data.totales.extras, 2.5);
  assert.match(r.data.cortes[0].corte.archivo, /^Extras_al_\d{2}_de_[A-Z][a-z]{2}\.xlsx$/);
  r = await pub.req('POST', 'public/consulta', { codigo: '112705' });
  assert.ok(r.data.rechazadas >= 1);
  const rech = r.data.cortes.flatMap((g) => g.registros).find((x) => x.solicitud === distinto.solicitud);
  assert.ok(rech, 'la no aprobada también aparece en la consulta'); assert.equal(rech.estado, 'rechazada');
  assert.match(rech.motivoRechazo, /código no corresponde/);
  const aprobadasSuma = r.data.cortes.flatMap((g) => g.registros).filter((x) => x.estado === 'aprobada').reduce((s, x) => s + x.horas.extras + x.horas.extrasDiaLibre, 0);
  assert.equal(Math.round(aprobadasSuma * 100) / 100, r.data.totales.extras, 'el total solo suma lo aprobado');
  // el código fuera de lista aprobado sale en la hoja NOCTURNA del Excel
  r = await admin.req('POST', `cortes/${cid}/reporte`, { tipo: 'borrador' });
  const zip = await JSZip.loadAsync(r.data);
  const wb = await zip.file('xl/workbook.xml').async('string'); const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const rid = /<sheet name="NOCTURNA"[^>]*r:id="([^"]+)"/.exec(wb)[1];
  const hoja = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)[1].replace(/^\/?xl\//, '');
  const xml = await zip.file('xl/' + hoja).async('string');
  assert.ok(xml.includes('<v>555123</v>') && xml.includes('Carlos Nuevo Ingreso'));
});

test('reporte borrador y final: el final guarda copia; revertir saca el registro', async () => {
  const cid = `C-${prevIni.replace(/-/g, '')}`;
  let r = await admin.req('POST', `cortes/C-${actIni.replace(/-/g, '')}/reporte`, { tipo: 'final' });
  assert.equal(r.status, 409, 'final antes del día de corte no se permite');
  r = await admin.req('POST', `cortes/${cid}/reporte`, { tipo: 'borrador' });
  assert.equal(r.status, 200); assert.match(r.headers.get('x-archivo'), /^Extras_al_\d\d_de_[A-Z][a-z]{2}_BORRADOR\.xlsx$/);
  let zip = await JSZip.loadAsync(r.data);
  assert.ok(!zip.file(/sheet11\.xml$/).length, 'sin hojas extra: igual a la plantilla');
  let av = await admin.req('GET', `cortes/${cid}/avisos`);
  assert.equal(av.status, 200); assert.ok(Array.isArray(av.data.avisos));
  const aprobadosAntes = av.data.registros;
  assert.ok(aprobadosAntes > 0);
  // revertir la aprobación de A → ya no sale
  const a = (await admin.req('GET', `registros?corte=${cid}`)).data.registros.find((x) => x.comprobante === regA.comprobante);
  r = await admin.req('POST', 'registros/accion', { items: [{ id: a.id, corteId: cid }], accion: 'revertir', motivo: 'Revisión de marcas' });
  assert.equal(r.data.procesados, 1);
  r = await admin.req('POST', `cortes/${cid}/reporte`, { tipo: 'final' });
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-version'), '1');
  assert.doesNotMatch(r.headers.get('x-archivo'), /BORRADOR/);
  av = await admin.req('GET', `cortes/${cid}/avisos`);
  assert.equal(av.data.registros, aprobadosAntes - 1, 'el registro revertido ya no entra');
  r = await admin.req('GET', `cortes/${cid}/reportes`);
  assert.equal(r.data.lista.length, 1); assert.equal(r.data.lista[0].sha256.length, 64);
  r = await admin.req('GET', `cortes/${cid}/reportes/1`);
  assert.equal(r.status, 200); assert.ok(r.data.length > 10000);
  r = await jefeB.req('POST', `cortes/${cid}/reporte`, { tipo: 'borrador' });
  assert.equal(r.status, 403);
});

test('cerrar corte: pendientes pasan como tardíos al siguiente corte y el corte queda inmutable', async () => {
  const cid = `C-${prevIni.replace(/-/g, '')}`;
  let r = await admin.req('POST', `cortes/${cid}/reporte`, { tipo: 'final', cerrar: true });
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-version'), '2');
  r = await admin.req('GET', `registros?corte=C-${actIni.replace(/-/g, '')}`);
  const tard = r.data.registros.find((x) => x.comprobante === regA.comprobante);
  assert.ok(tard && tard.tardio && tard.corteOriginalId === cid);
  r = await admin.req('GET', `registros?corte=${cid}`);
  const cualquiera = r.data.registros[0];
  r = await admin.req('POST', 'registros/accion', { items: [{ id: cualquiera.id, corteId: cid }], accion: 'revertir', motivo: 'probar inmutabilidad' });
  assert.equal(r.status, 409);
  // un envío nuevo con fecha del corte cerrado entra como tardío al corte actual
  r = await registrar(formA({ fecha: sumarDias(lunesPrev, 3), entrada: '06:00', salida: '15:00', extrasDeclaradas: 1 }));
  assert.equal(r.status, 200); assert.equal(r.data.tardio, true); assert.equal(r.data.corteId, `C-${actIni.replace(/-/g, '')}`);
});

test('editar inicio y fin del corte abierto: sin traslapes y sin dejar solicitudes fuera', async () => {
  const cid = `C-${actIni.replace(/-/g, '')}`;
  const regsDe = async (id) => (await admin.req('GET', `registros?corte=${id}`)).data.registros;
  // una solicitud propia de hoy dentro del corte abierto
  const r0 = await registrar(formA({ codigo: '555777', nombre: 'Prueba Corte Editado', fecha: HOY }));
  assert.equal(r0.status, 200, JSON.stringify(r0.data)); assert.equal(r0.data.corteId, cid);
  const tardiasAntes = (await regsDe(cid)).filter((x) => x.tardio).length;
  assert.ok(tardiasAntes >= 1, 'hay tardías del corte anterior');
  // no puede traslapar el corte anterior (cerrado) ni pasar de 18 días; jefatura no edita
  let r = await admin.req('PUT', `cortes/${cid}`, { inicio: prevFin });
  assert.equal(r.status, 400); assert.match(r.data.error, /traslapa/);
  r = await admin.req('PUT', `cortes/${cid}`, { fin: sumarDias(actIni, 18) });
  assert.equal(r.status, 400); assert.match(r.data.error, /18 días/);
  r = await admin.req('PUT', `cortes/${cid}`, { fin: sumarDias(actIni, 17), limiteEnvio: sumarDias(actIni, 18), limiteAprobacion: sumarDias(actIni, 19) });
  assert.equal(r.status, 200, '18 días sí se permiten');
  r = await admin.req('PUT', `cortes/${cid}`, { fin: actFin, limiteEnvio: sumarDias(actFin, 1), limiteAprobacion: sumarDias(actFin, 2) });
  assert.equal(r.status, 200);
  r = await jefeB.req('PUT', `cortes/${cid}`, { inicio: sumarDias(actIni, 1) });
  assert.equal(r.status, 403);
  // correr el inicio un día: el nombre se actualiza y las tardías del corte anterior se quedan
  r = await admin.req('PUT', `cortes/${cid}`, { inicio: sumarDias(actIni, 1) });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.corte.inicio, sumarDias(actIni, 1)); assert.equal(r.data.fuera, 0);
  assert.equal((await regsDe(cid)).filter((x) => x.tardio).length, tardiasAntes);
  // no se puede correr el inicio más allá de una solicitud propia: quedaría sin corte y no se pagaría
  r = await admin.req('PUT', `cortes/${cid}`, { inicio: sumarDias(HOY, 1) });
  assert.equal(r.status, 409); assert.match(r.data.error, /quedarían fuera de todo corte/);
  // acortar el fin: la solicitud de hoy sale a "sin corte" y vuelve al corte al restaurar el fin
  r = await admin.req('PUT', `cortes/${cid}`, { fin: sumarDias(HOY, -1) });
  assert.equal(r.status, 200, JSON.stringify(r.data)); const fuera = r.data.fuera; assert.ok(fuera >= 1);
  assert.ok((await regsDe('sin-corte')).some((x) => x.comprobante === r0.data.solicitud));
  assert.ok((await regsDe(cid)).every((x) => x.fecha <= sumarDias(HOY, -1) || x.tardio), 'no quedan fechas fuera del corte');
  r = await admin.req('PUT', `cortes/${cid}`, { inicio: actIni, fin: actFin });
  assert.equal(r.status, 200); assert.equal(r.data.reasignados, fuera);
  const vuelta = (await regsDe(cid)).find((x) => x.comprobante === r0.data.solicitud);
  assert.ok(vuelta && !vuelta.tardio, 'regresa al corte sin marcarse tardía');
  assert.equal(r.data.corte.nombre, (await admin.req('GET', 'base')).data.cortes.find((x) => x.id === cid).nombre);
});

test('nueva versión de configuración recalcula pendientes y no toca cerrados', async () => {
  const base = (await admin.req('GET', 'base')).data;
  const p = structuredClone(base.config.versiones.at(-1).params);
  p.grupos['Turno A'].continua = false; p.grupos['Turno A'].comidaMin = 30;
  const r = await admin.req('POST', 'config', { vigenteDesde: prevIni, params: p, nota: 'Turno A con 30 min de comida' });
  assert.equal(r.status, 200, JSON.stringify(r.data)); assert.ok(r.data.recalculados >= 1); assert.match(r.data.aviso, /NO se modifican/);
  const regs = (await admin.req('GET', `registros?corte=C-${actIni.replace(/-/g, '')}`)).data.registros;
  const t = regs.find((x) => x.comprobante === regA.comprobante);
  assert.equal(t.calc.horasTrabajadas, 9); assert.equal(t.calc.limitePactado, 7.5); assert.equal(t.calc.extras, 1.5);
});

test('usuarios: crear jefatura y restablecer contraseña', async () => {
  let r = await admin.req('POST', 'usuarios', { email: 'jefe.cedis@gruponoma.com', nombre: 'Jefe CEDIS', rol: 'jefatura', grupos: ['CEDIS'] });
  assert.equal(r.status, 200); assert.equal(r.data.claveInicial, 'Noma27');
  r = await admin.req('POST', 'usuarios', { email: 'fcastro@gruponoma.com', nombre: 'Fabio Castro', rol: 'jefatura', grupos: ['CEDIS'] });
  assert.equal(r.status, 400);
  r = await admin.req('POST', 'usuarios/restablecer', { email: 'jefe.cedis@gruponoma.com' });
  assert.equal(r.status, 200);
});

test('importar colaboradores desde texto pegado de Excel', async () => {
  const texto = 'Código\tNombre\tGrupo\tModalidad\tDía libre\tHorario inicio\tHorario fin\n120139\tACUÑA AGUILAR GRAYCHELL SARAY\tTurno A\tQuincenal\tDomingo\t06:00\t14:00\n555\tPRUEBA MALA\tTurno Z\tsemanal\tlunes\t\t';
  let r = await admin.req('POST', 'colaboradores/importar', { texto });
  assert.equal(r.status, 400); assert.equal(r.data.validos, 1);
  r = await admin.req('POST', 'colaboradores/importar', { texto, ignorarErrores: true });
  assert.equal(r.status, 200); assert.equal(r.data.agregados + r.data.actualizados, 1);
});

test('bloqueo de cuenta tras 5 intentos fallidos', async () => {
  const c = new Cliente();
  for (let i = 0; i < 5; i++) await c.req('POST', 'login', { email: 'gacuna@gruponoma.com', clave: 'x' });
  const r = await c.req('POST', 'login', { email: 'gacuna@gruponoma.com', clave: 'Noma27' });
  assert.equal(r.status, 429);
});

test('resumen diario se construye por usuario', async () => {
  const r = await admin.req('GET', 'resumen');
  assert.equal(r.status, 200); assert.equal(r.data.configurado, false);
  assert.ok(r.data.resumenes.some((x) => x.para === 'fcastro@gruponoma.com'));
});

test('consulta pública: límite de consultas por conexión', async () => {
  const { limitarConsultas } = await import('../netlify/lib/registros.mjs');
  for (let i = 0; i < 3; i++) await limitarConsultas('10.0.0.9', 3);
  await assert.rejects(() => limitarConsultas('10.0.0.9', 3), /Demasiadas consultas/);
  await limitarConsultas('10.0.0.10', 3); // otra conexión no se ve afectada
});
