import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularJornada, DEFAULT_PARAMS, nombreCoincide, redondearCuarto, versionVigente, fechaDeRegistro } from '../public/js/calc.js';

const FERIADOS = [
  { fecha: '2026-12-25', nombre: 'Navidad', tipo: 'obligatorio' },
  { fecha: '2027-01-01', nombre: 'Año Nuevo', tipo: 'obligatorio' },
  { fecha: '2027-08-02', nombre: 'Virgen de los Ángeles', tipo: 'no_obligatorio' },
];
const P = structuredClone(DEFAULT_PARAMS);
const base = { fecha: '2026-12-07', grupo: 'Turno A', modalidad: 'quincenal', diaLibre: 0, feriados: FERIADOS };
const calc = (o, p = P) => calcularJornada({ ...base, ...o }, p);

// ---------- Pruebas obligatorias del enunciado ----------
test('F1: 06:00–16:00 con jornada ordinaria de 8 h → diurna, 2 extras', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00' });
  assert.equal(r.tipoJornada, 'DIURNA'); assert.equal(r.ordinarias, 8); assert.equal(r.extras, 2);
  assert.equal(r.horas.extras, 2);
});
test('F2: 14:00–22:00 → mixta (3 h nocturnas), 1 extra', () => {
  const r = calc({ grupo: 'Turno B', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '22:00' });
  assert.equal(r.horasNocturnas, 3); assert.equal(r.tipoJornada, 'MIXTA'); assert.equal(r.ordinarias, 7); assert.equal(r.extras, 1);
});
test('F3: 14:00–22:30 → nocturna (3,5 h nocturnas), 2,5 extras', () => {
  const r = calc({ grupo: 'Turno B', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '22:30' });
  assert.equal(r.horasNocturnas, 3.5); assert.equal(r.tipoJornada, 'NOCTURNA'); assert.equal(r.ordinarias, 6); assert.equal(r.extras, 2.5);
});
test('F4: 22:00–06:00 → nocturna cruzando medianoche, 2 extras', () => {
  const r = calc({ grupo: 'Turno C', horarioInicio: '21:30', horarioFin: '03:30', entrada: '22:00', salida: '06:00' });
  assert.equal(r.cruzaMedianoche, true); assert.equal(r.tipoJornada, 'NOCTURNA');
  assert.equal(r.horasTrabajadas, 8); assert.equal(r.ordinarias, 6); assert.equal(r.extras, 2);
});

// ---------- Turnos reales de la operación ----------
test('Turno A normal 06:00–14:00 → 0 extras', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:00' });
  assert.equal(r.tipoJornada, 'DIURNA'); assert.equal(r.extras, 0);
});
test('Turno A entra antes: 05:00–14:00 → 1 extra (05:00 ya es franja diurna)', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '05:00', salida: '14:00' });
  assert.equal(r.tipoJornada, 'DIURNA'); assert.equal(r.extras, 1);
});
test('Turno A entra a las 04:00 → pasa a mixta por minutos reales: límite 7 h, 3 extras', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '04:00', salida: '14:00' });
  assert.equal(r.tipoJornada, 'MIXTA'); assert.equal(r.ordinarias, 7); assert.equal(r.extras, 3);
  assert.equal(r.horas.nocturnas, 1);
});
test('Turno A entra a las 04:00 con clasificación por horario asignado → diurna, 2 extras', () => {
  const p = structuredClone(P); p.clasificarPor = 'asignado';
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '04:00', salida: '14:00' }, p);
  assert.equal(r.tipoJornada, 'DIURNA'); assert.equal(r.extras, 2);
});
test('Turno B 14:00–21:30 (7,5 h mixta) → ya genera 0,5 extra; con +30 min (22:00) → 1 extra', () => {
  const r1 = calc({ grupo: 'Turno B', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '21:30' });
  assert.equal(r1.tipoJornada, 'MIXTA'); assert.equal(r1.ordinarias, 7); assert.equal(r1.extras, 0.5);
  const r2 = calc({ grupo: 'Turno B', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '22:00' });
  assert.equal(r2.extras, 1);
});
test('Turno B con comida no continua de 30 min → 14:00–22:00 da 0,5 extra', () => {
  const p = structuredClone(P); p.grupos['Turno B'].continua = false; p.grupos['Turno B'].comidaMin = 30;
  const r = calc({ grupo: 'Turno B', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '22:00' }, p);
  assert.equal(r.horasTrabajadas, 7.5); assert.equal(r.ordinarias, 7); assert.equal(r.extras, 0.5);
});
test('Turno C 21:30–03:30 normal → 0 extras; extendido a 06:00 → 2,5 extras', () => {
  const r1 = calc({ grupo: 'Turno C', horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '03:30' });
  assert.equal(r1.tipoJornada, 'NOCTURNA'); assert.equal(r1.extras, 0);
  const r2 = calc({ grupo: 'Turno C', horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '06:00' });
  assert.equal(r2.tipoJornada, 'NOCTURNA'); assert.equal(r2.horasTrabajadas, 8.5); assert.equal(r2.ordinarias, 6); assert.equal(r2.extras, 2.5);
  assert.equal(r2.horas.nocturnas, 0, 'Turno C no reporta HRS NOCT adicionales en su propia franja... salvo lo que exceda');
});
test('CEDI 09:00–18:00 con 60 min de comida → 8 h, 0 extras; hasta 19:00 → 1 extra', () => {
  const r1 = calc({ grupo: 'CEDIS', horarioInicio: '09:00', horarioFin: '18:00', entrada: '09:00', salida: '18:00' });
  assert.equal(r1.horasTrabajadas, 8); assert.equal(r1.extras, 0);
  const r2 = calc({ grupo: 'CEDIS', horarioInicio: '09:00', horarioFin: '18:00', entrada: '09:00', salida: '19:00' });
  assert.equal(r2.tipoJornada, 'DIURNA'); assert.equal(r2.extras, 1);
});
test('CEDI si fuera jornada continua: 09:00–18:00 = 9 h → 1 extra diaria', () => {
  const p = structuredClone(P); p.grupos.CEDIS.continua = true; p.grupos.CEDIS.comidaMin = 0;
  const r = calc({ grupo: 'CEDIS', horarioInicio: '09:00', horarioFin: '18:00', entrada: '09:00', salida: '18:00' }, p);
  assert.equal(r.limitePactado, 9); assert.equal(r.limite, 8); assert.equal(r.extras, 1);
});

// ---------- Feriados: obligatorio / no obligatorio × semanal / quincenal ----------
const turnoAFeriado = (fecha, modalidad) => calc({ fecha, modalidad, horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00', declaradoFeriado: true, horasFeriadoDeclaradas: 10 });
test('Feriado obligatorio, semanal → feriado 8 h (adicional doble), extras 2 a triple', () => {
  const r = turnoAFeriado('2027-01-01', 'semanal');
  assert.equal(r.categoria, 'FERIADO'); assert.equal(r.horas.feriado, 8); assert.equal(r.horas.extrasFeriado, 2); assert.equal(r.horas.extras, 0);
  assert.equal(r.factores.feriado, 2); assert.equal(r.factores.extrasFeriado, 3);
  assert.equal(r.equivalentes, 8 * 2 + 2 * 3);
});
test('Feriado no obligatorio, semanal → feriado 8 h (adicional sencillo), extras 2 a 1,5', () => {
  const r = turnoAFeriado('2027-08-02', 'semanal');
  assert.equal(r.horas.feriado, 8); assert.equal(r.horas.extrasFeriado, 0); assert.equal(r.horas.extras, 2);
  assert.equal(r.factores.feriado, 1); assert.equal(r.factores.extras, 1.5);
  assert.equal(r.equivalentes, 8 + 3);
});
test('Feriado obligatorio, quincenal → adicional sencillo (completa doble), extras triple', () => {
  const r = turnoAFeriado('2027-01-01', 'quincenal');
  assert.equal(r.horas.feriado, 8); assert.equal(r.horas.extrasFeriado, 2); assert.equal(r.factores.feriado, 1); assert.equal(r.factores.extrasFeriado, 3);
});
test('Feriado no obligatorio, quincenal → adicional sencillo, extras triple', () => {
  const r = turnoAFeriado('2027-08-02', 'quincenal');
  assert.equal(r.horas.feriado, 8); assert.equal(r.horas.extrasFeriado, 2); assert.equal(r.factores.extrasFeriado, 3);
  assert.equal(r.alertas.length, 0);
});
test('Feriado declarado que no está en calendario → cuenta como feriado (8 h) con alerta roja para revisar', () => {
  const r = calc({ fecha: '2026-12-08', horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:00', declaradoFeriado: true });
  assert.equal(r.categoria, 'FERIADO'); assert.equal(r.horas.feriado, 8); assert.equal(r.feriado.declarado, true);
  const a = r.alertas.find((x) => x.codigo === 'FERIADO_NO_COINCIDE');
  assert.ok(a); assert.equal(a.nivel, 'rojo');
});
test('Turno C que inicia 24-dic y entra al feriado del 25 → alerta CRUZA_FERIADO', () => {
  const r = calc({ grupo: 'Turno C', fecha: '2026-12-24', horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '06:00' });
  assert.ok(r.alertas.some((a) => a.codigo === 'CRUZA_FERIADO'));
});

// ---------- Día libre ----------
test('Día libre trabajado 06:00–16:00 → 8 h día libre + 2 extras de día libre, total 10 h (sin doble conteo)', () => {
  const r = calc({ fecha: '2026-12-06' /* domingo */, horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00', declaradoDiaLibre: true, horasDiaLibreDeclaradas: 10 });
  assert.equal(r.categoria, 'DIA_LIBRE'); assert.equal(r.horas.diaLibre, 8); assert.equal(r.horas.extrasDiaLibre, 2); assert.equal(r.horas.extras, 0);
  assert.equal(r.horas.diaLibre + r.horas.extrasDiaLibre, r.horasTrabajadas);
  assert.equal(r.equivalentes, 8 * 2 + 2 * 3);
  assert.equal(r.alertas.length, 0);
});
test('Día libre: manda lo declarado, aunque la lista diga otro día libre (sin alerta; la jefatura aprueba o rechaza)', () => {
  const r = calc({ fecha: '2026-12-07' /* lunes; día libre registrado: domingo */, horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:00', declaradoDiaLibre: true });
  assert.equal(r.categoria, 'DIA_LIBRE'); assert.ok(!r.alertas.some((a) => /^LIBRE_/.test(a.codigo)));
});
test('Sin declarar día libre no se marca solo, aunque la fecha caiga en el día libre registrado', () => {
  const r = calc({ fecha: '2026-12-06' /* domingo */, horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00' });
  assert.equal(r.categoria, 'NORMAL'); assert.equal(r.horas.extras, 2);
});
test('Día libre sin horario asignado: límite legal (8 h diurna) y lo que exceda es extra de día libre', () => {
  const r = calc({ diaLibre: null, horarioInicio: '', horarioFin: '', entrada: '05:00', salida: '15:30', declaradoDiaLibre: true });
  assert.equal(r.ok, true); assert.equal(r.categoria, 'DIA_LIBRE');
  assert.equal(r.horas.diaLibre, 8); assert.equal(r.horas.extrasDiaLibre, 2.5); assert.equal(r.horas.nocturnas, 0);
});
// ---------- 8 h fijas en feriado y día libre (política de la empresa) ----------
test('8 h fijas: Turno B (mixta) en día libre 14:00–21:30 → 8 h en HRS DÍA LIBRE y 0,5 extra (límite legal mixta 7 h)', () => {
  const r = calc({ grupo: 'Turno B', fecha: '2026-12-06', horarioInicio: '', horarioFin: '', entrada: '14:00', salida: '21:30', declaradoDiaLibre: true });
  assert.equal(r.categoria, 'DIA_LIBRE'); assert.equal(r.horas.diaLibre, 8); assert.equal(r.horas.extrasDiaLibre, 0.5);
  assert.ok(!r.alertas.some((a) => a.codigo === 'HORAS_FIJAS'), 'completó una jornada ordinaria mixta: sin alerta');
});
test('8 h fijas: Turno C (nocturna) en feriado 21:30–03:30 (6 h) → 8 h en HRS FERIADO, sin extras', () => {
  const r = calc({ grupo: 'Turno C', fecha: '2026-12-25', horarioInicio: '21:30', horarioFin: '03:30', entrada: '21:30', salida: '03:30', declaradoFeriado: true });
  assert.equal(r.categoria, 'FERIADO'); assert.equal(r.horas.feriado, 8); assert.equal(r.horas.extrasFeriado + r.horas.extras, 0);
});
test('8 h fijas: jornada corta en feriado (06:00–10:00) → 8 h y alerta HORAS_FIJAS para la jefatura', () => {
  const r = calc({ fecha: '2026-12-25', horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '10:00', declaradoFeriado: true });
  assert.equal(r.horas.feriado, 8); assert.equal(r.horasTrabajadas, 4);
  assert.ok(r.alertas.some((a) => a.codigo === 'HORAS_FIJAS' && a.nivel === 'amarillo'));
});
test('8 h fijas configurables: 0 = horas ordinarias reales; 7,5 = valor de la plantilla mixta', () => {
  const p0 = structuredClone(P); p0.horasFijas = { feriado: 0, diaLibre: 0 };
  const r0 = calc({ grupo: 'Turno B', fecha: '2026-12-06', horarioInicio: '', horarioFin: '', entrada: '14:00', salida: '21:30', declaradoDiaLibre: true }, p0);
  assert.equal(r0.horas.diaLibre, 7); assert.equal(r0.horas.extrasDiaLibre, 0.5);
  const p75 = structuredClone(P); p75.horasFijas = { feriado: 7.5, diaLibre: 8 };
  const r75 = calc({ grupo: 'Turno B', fecha: '2026-12-25', horarioInicio: '14:00', horarioFin: '21:30', entrada: '14:00', salida: '21:30', declaradoFeriado: true }, p75);
  assert.equal(r75.horas.feriado, 7.5);
  const sinParam = structuredClone(P); delete sinParam.horasFijas;
  assert.equal(calc({ fecha: '2026-12-06', horarioInicio: '', horarioFin: '', entrada: '06:00', salida: '12:00', declaradoDiaLibre: true }, sinParam).horas.diaLibre, 8, 'versiones viejas sin el parámetro usan 8');
});
test('Sin día libre, el horario asignado sigue siendo obligatorio', () => {
  const r = calc({ horarioInicio: '', horarioFin: '', entrada: '06:00', salida: '16:00' });
  assert.equal(r.ok, false);
});

// ---------- Registro el mismo día ----------
test('Fecha del registro: hoy; turno nocturno que registra al salir usa la fecha de entrada', () => {
  const H = '2026-12-09';
  assert.equal(fechaDeRegistro(H, 14 * 60, '06:00', '16:00'), H, 'diurno registrado en la tarde');
  assert.equal(fechaDeRegistro(H, 6 * 60 + 10, '21:30', '06:00'), '2026-12-08', 'nocturno que registra a las 06:10');
  assert.equal(fechaDeRegistro(H, 14 * 60, '21:30', '06:00'), '2026-12-08', 'nocturno que registra en la tarde del día que salió');
  assert.equal(fechaDeRegistro(H, 23 * 60, '21:30', '06:00'), H, 'nocturno que registra ya dentro del turno de hoy');
  assert.equal(fechaDeRegistro(H, 2, '14:00', '23:50'), '2026-12-08', 'registro justo después de medianoche');
  assert.equal(fechaDeRegistro(H, 5 * 60 + 30, '06:00', '16:00'), H, 'antes de entrar: sigue siendo hoy');
});

// ---------- Topes, bloqueos, redondeo, acumulativa ----------
test('Más de 12 h → alerta roja EXCESO_12', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '05:00', salida: '18:30' });
  assert.equal(r.horasTrabajadas, 13.5); assert.equal(r.exceso12, true); assert.ok(r.alertas.some((a) => a.codigo === 'EXCESO_12' && a.nivel === 'rojo'));
});
test('Puesto peligroso con bloqueo → no permite extras', () => {
  const p = structuredClone(P); p.grupos.Mantenimiento.peligroso = true; p.grupos.Mantenimiento.bloquearExtras = true;
  const r = calc({ grupo: 'Mantenimiento', horarioInicio: '07:00', horarioFin: '15:00', entrada: '07:00', salida: '16:00' }, p);
  assert.ok(r.bloqueo);
});
test('Jornada acumulativa diurna (10 h) → 06:00–16:00 sin extras', () => {
  const p = structuredClone(P); p.grupos['Bodega Picking'].acumulativa = true;
  const r = calc({ grupo: 'Bodega Picking', horarioInicio: '06:00', horarioFin: '16:00', entrada: '06:00', salida: '16:00' }, p);
  assert.equal(r.limite, 10); assert.equal(r.extras, 0);
});
test('Acumulativa no aplica si el puesto es peligroso', () => {
  const p = structuredClone(P); p.grupos['Bodega Picking'].acumulativa = true; p.grupos['Bodega Picking'].peligroso = true;
  const r = calc({ grupo: 'Bodega Picking', horarioInicio: '06:00', horarioFin: '16:00', entrada: '06:00', salida: '16:00' }, p);
  assert.equal(r.limite, 8); assert.equal(r.extras, 2);
});
test('Redondeo al cuarto más cercano: 7 min → 0, 8 min → 0,25, 22 min → 0,25, 23 min → 0,5', () => {
  assert.equal(redondearCuarto(7), 0); assert.equal(redondearCuarto(8), 0.25); assert.equal(redondearCuarto(22), 0.25); assert.equal(redondearCuarto(23), 0.5);
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:08' });
  assert.equal(r.extras, 0.25);
});
test('Extras declaradas distintas al cálculo → alerta', () => {
  const r = calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '16:00', extrasDeclaradas: 3 });
  assert.ok(r.alertas.some((a) => a.codigo === 'EXTRAS_DECLARADAS_DIFIEREN'));
});
test('Datos inválidos → errores', () => {
  assert.equal(calc({ horarioInicio: '06:00', horarioFin: '14:00', entrada: '25:00', salida: '14:00' }).ok, false);
  assert.equal(calc({ fecha: '2026-02-30', horarioInicio: '06:00', horarioFin: '14:00', entrada: '06:00', salida: '14:00' }).ok, false);
});

// ---------- Utilidades ----------
test('Coincidencia de nombre ignora tildes, orden y mayúsculas', () => {
  assert.ok(nombreCoincide('Graychell Acuña Aguilar', 'ACUÑA AGUILAR GRAYCHELL SARAY'));
  assert.ok(!nombreCoincide('Graychell Acuña', 'ACUÑA AGUILAR GRAYCHELL SARAY'));
  assert.ok(!nombreCoincide('Pedro Acuña Aguilar', 'ACUÑA AGUILAR GRAYCHELL SARAY'));
});
test('Versión de configuración vigente por fecha', () => {
  const v = [{ id: 'a', vigenteDesde: '2026-01-01', creadoEn: '1' }, { id: 'b', vigenteDesde: '2027-01-01', creadoEn: '2' }];
  assert.equal(versionVigente(v, '2026-12-31').id, 'a');
  assert.equal(versionVigente(v, '2027-01-01').id, 'b');
});
