// Motor de cálculo de jornada y horas extra — Código de Trabajo de Costa Rica.
// Módulo compartido: lo usa el formulario (vista previa) y el servidor (cálculo oficial).
// No tiene dependencias. Todas las reglas numéricas vienen de `params` (configuración con vigencia).

export const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

export const GRUPOS_BASE = ['CEDIS', 'Turno A', 'Turno B', 'Turno C', 'Bodega Picking', 'Servicio Interno', 'Mantenimiento'];

export const HOJAS_EXCEL = ['DIURNA', 'MIXTA', 'NOCTURNA', 'CEDIS', 'ROTATIVO'];

function grupoBase(hoja, departamento, horarios) {
  return {
    continua: true,          // art. 137: jornada continua → el descanso cuenta como trabajado
    comidaMin: 0,            // minutos a restar si NO es continua
    acumulativa: false,      // art. 136: solo trabajos no peligrosos ni insalubres
    peligroso: false,        // puesto peligroso o insalubre
    bloquearExtras: false,   // art. 140: bloquea extras en puestos peligrosos/insalubres
    hoja,                    // hoja del Excel oficial
    departamento,            // texto de la columna "Sucursal o Departamento"
    horarios,                // horarios sugeridos en el formulario
  };
}

export const DEFAULT_PARAMS = {
  franjaDiurnaInicio: '05:00',   // art. 135
  franjaDiurnaFin: '19:00',
  maxDiurna: 8, maxMixta: 7, maxNocturna: 6,          // art. 136 y 138
  semanalDiurna: 48, semanalMixta: 42, semanalNocturna: 36,
  umbralNocturnaHoras: 3.5,                           // art. 138
  acumDiurna: 10, acumMixta: 8, acumSemanal: 48,      // jornada acumulativa
  maxTotalDia: 12,                                    // art. 140
  factorExtra: 1.5,                                   // art. 139
  factorDiaLibre: 2,                                  // art. 152 (pago total de la jornada)
  factorExtraDiaLibre: 3,                             // editable por RRHH
  // Horas fijas que se reportan en HRS FERIADO y HRS DÍA LIBRE cuando se trabaja un feriado o el día libre
  // (política de la empresa: 8 h). 0 = se reportan las horas ordinarias reales. Las extras siguen el límite legal.
  horasFijas: { feriado: 8, diaLibre: 8 },
  redondeo: 'cercano',                                // cercano | arriba | abajo (a 0,25 h)
  clasificarPor: 'real',                              // real | asignado (minutos usados para clasificar la jornada)
  feriado: {
    semanalObligatorio: { adicional: 2, extra: 3, columnaExtras: 'EXTRAS_FERIADO' },
    semanalNoObligatorio: { adicional: 1, extra: 1.5, columnaExtras: 'EXTRAS' },
    quincenal: { adicional: 1, extra: 3, columnaExtras: 'EXTRAS_FERIADO' },
  },
  alertas: { ventanaFrecuentesDias: 7, umbralFrecuentes: 5, diasConsecutivosSinDescanso: 7, toleranciaExtrasDeclaradas: 0.25, diasRegistroPosterior: 3 },
  excel: {
    diaLibreFormato: 'reales',          // reales | x2
    extrasDiaLibreColumna: 'EXTRAS',    // EXTRAS | DIA_LIBRE
    incluirSinHoras: true,              // la plantilla lista a todo el personal, aunque no tenga horas
    hojaDetalle: false,                 // true agrega al final la hoja "Detalle App"; apagado = 100% igual a la plantilla
  },
  jefaturasPuedenAprobar: true,
  motivos: ['Alta demanda de producción', 'Cubrir ausencia o incapacidad', 'Vacaciones', 'Pedido urgente de cliente', 'Inventario', 'Mantenimiento o reparación', 'Capacitación', 'Otro'],
  tiposBono: ['Bono por horario nocturno', 'Bono por horario especial', 'Otro'],
  grupos: {
    'CEDIS': { ...grupoBase('CEDIS', 'CEDIS', ['09:00-18:00']), continua: false, comidaMin: 60 },
    'Turno A': grupoBase('DIURNA', 'Laboratorio Diurno', ['06:00-14:00']),
    'Turno B': grupoBase('MIXTA', 'Laboratorio Mixto', ['14:00-21:30']),
    'Turno C': grupoBase('NOCTURNA', 'Laboratorio Nocturno', ['21:30-03:30']),
    'Bodega Picking': grupoBase('DIURNA', 'Bodega Picking', ['06:00-14:00', '08:00-16:00']),
    'Servicio Interno': grupoBase('DIURNA', 'Servicio Interno', ['08:00-16:00']),
    'Mantenimiento': grupoBase('DIURNA', 'Mantenimiento', ['07:00-15:00', '08:00-16:00']),
  },
};

// ---------- utilidades de fecha/hora (sin zona horaria: todo en hora local de Costa Rica) ----------

export function hhmmAMin(t) {
  if (typeof t !== 'string' || !/^\d{1,2}:\d{2}$/.test(t.trim())) return NaN;
  const [h, m] = t.trim().split(':').map(Number);
  if (h > 23 || m > 59) return NaN;
  return h * 60 + m;
}

export function minAHhmm(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

export function fechaValida(f) {
  if (typeof f !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(f + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === f;
}

export function diaSemana(fecha) {
  return new Date(fecha + 'T00:00:00Z').getUTCDay();
}

export function sumarDias(fecha, n) {
  const d = new Date(fecha + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function diffDias(a, b) { // b - a en días
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

// Minutos absolutos desde la medianoche de la fecha de inicio.
export function intervaloJornada(entrada, salida) {
  const a = hhmmAMin(entrada);
  let b = hhmmAMin(salida);
  if (isNaN(a) || isNaN(b)) return null;
  if (b <= a) b += 1440; // cruza medianoche
  return [a, b];
}

function solape(a1, b1, a2, b2) {
  return Math.max(0, Math.min(b1, b2) - Math.max(a1, a2));
}

// Minutos del intervalo [a,b] dentro de la franja nocturna (19:00–05:00 por defecto).
export function minutosNocturnos(a, b, params = DEFAULT_PARAMS) {
  const ini = hhmmAMin(params.franjaDiurnaInicio); // 05:00
  const fin = hhmmAMin(params.franjaDiurnaFin);    // 19:00
  let total = 0;
  for (let d = -1; d <= 2; d++) {
    total += solape(a, b, d * 1440 + fin, (d + 1) * 1440 + ini);
  }
  return total;
}

export function redondearCuarto(min, modo = 'cercano') {
  const q = min / 15;
  let n;
  if (modo === 'arriba') n = Math.ceil(q - 1e-9);
  else if (modo === 'abajo') n = Math.floor(q + 1e-9);
  else n = Math.floor(q + 0.5);
  return Math.max(0, n) * 0.25;
}

/** Largo máximo de un corte de pago (días). Los días que no caben en las columnas de una hoja de la plantilla
 * se suman en su columna Pendientes, que entra en el total "Horas a pagar". */
export const MAX_DIAS_CORTE = 18;

export const FRACCIONES = Array.from({ length: 48 }, (_, i) => (i + 1) * 0.25);

export function textoFraccion(h) {
  const horas = Math.floor(h + 1e-9);
  const min = Math.round((h - horas) * 60);
  const partes = [];
  if (horas) partes.push(horas === 1 ? '1 hora' : horas + ' horas');
  if (min) partes.push(min + ' minutos');
  return partes.join(' y ') || '0 minutos';
}

export function fmtH(h) {
  return (Math.round(h * 100) / 100).toFixed(2).replace(".", ","); // formato de Costa Rica: 5,00
}

export function claveFeriado(modalidad, tipo) {
  if (modalidad === 'semanal') return tipo === 'obligatorio' ? 'semanalObligatorio' : 'semanalNoObligatorio';
  return 'quincenal';
}

export function paramsGrupo(params, grupo) {
  return (params.grupos && params.grupos[grupo]) || grupoBase('DIURNA', grupo || '', []);
}

/**
 * Calcula una jornada.
 * @param {object} e
 *  fecha (YYYY-MM-DD, inicio de la jornada), entrada, salida (HH:MM reales),
 *  horarioInicio, horarioFin (HH:MM asignado), grupo (nombre), modalidad ('semanal'|'quincenal'),
 *  diaLibre (0-6 | null si no está definido), feriados [{fecha,nombre,tipo}],
 *  declaradoFeriado (bool), horasFeriadoDeclaradas, declaradoDiaLibre (bool), horasDiaLibreDeclaradas,
 *  extrasDeclaradas (opcional)
 * @param {object} params configuración vigente para la fecha
 */
export function calcularJornada(e, params = DEFAULT_PARAMS) {
  const alertas = [];
  const errores = [];
  const g = paramsGrupo(params, e.grupo);
  const modo = params.redondeo || 'cercano';

  if (!fechaValida(e.fecha)) errores.push('Fecha inválida.');
  const real = intervaloJornada(e.entrada, e.salida);
  if (!real) errores.push('Hora real de entrada o salida inválida.');
  // En día libre no hay horario asignado: se toma la jornada real (límite = máximo legal del tipo de jornada).
  const enDiaLibre = !!e.declaradoDiaLibre;
  const asignado = enDiaLibre ? real : intervaloJornada(e.horarioInicio, e.horarioFin);
  if (!asignado && !enDiaLibre) errores.push('Horario asignado inválido.');
  if (errores.length) return { ok: false, errores, alertas };

  const [a, b] = real;
  const minutosBrutos = b - a;
  const comida = g.continua ? 0 : Math.min(Number(g.comidaMin) || 0, minutosBrutos);
  const minutosTrabajados = minutosBrutos - comida;

  // Clasificación según minutos en cada franja (redondeados al cuarto, misma política).
  // Por defecto se usan los minutos REALES; RRHH puede cambiarlo a horario asignado.
  const [ha, hb] = asignado;
  const nocheMin = minutosNocturnos(a, b, params);
  const nocheAsig = minutosNocturnos(ha, hb, params);
  const porAsignado = params.clasificarPor === 'asignado';
  const nocheClasif = porAsignado ? nocheAsig : nocheMin;
  const brutoClasif = porAsignado ? hb - ha : minutosBrutos;
  const nocheH = redondearCuarto(nocheClasif, modo);
  const diaH = redondearCuarto(brutoClasif - nocheClasif, modo);
  let tipoJornada;
  if (nocheH === 0) tipoJornada = 'DIURNA';
  else if (diaH === 0 || nocheH >= params.umbralNocturnaHoras) tipoJornada = 'NOCTURNA';
  else tipoJornada = 'MIXTA';

  const acum = g.acumulativa && !g.peligroso;
  const limiteLegal = tipoJornada === 'DIURNA' ? (acum ? params.acumDiurna : params.maxDiurna)
    : tipoJornada === 'MIXTA' ? (acum ? params.acumMixta : params.maxMixta)
      : params.maxNocturna;

  const comidaAsig = g.continua ? 0 : Math.min(Number(g.comidaMin) || 0, hb - ha);
  const limitePactado = redondearCuarto(hb - ha - comidaAsig, modo);
  const limite = Math.min(limiteLegal, limitePactado > 0 ? limitePactado : limiteLegal);

  const horasTrabajadas = redondearCuarto(minutosTrabajados, modo);
  const ordinarias = Math.min(horasTrabajadas, limite);
  const extras = Math.max(0, +(horasTrabajadas - ordinarias).toFixed(2));

  // HRS NOCT: horas en franja nocturna fuera de la franja nocturna del horario asignado
  // Según la plantilla oficial solo aplica a colaboradores con horario asignado diurno o mixto.
  const nocheAsigH = redondearCuarto(nocheAsig, modo);
  const diaAsigH = redondearCuarto(hb - ha - nocheAsig, modo);
  const tipoAsignado = nocheAsigH === 0 ? 'DIURNA' : (diaAsigH === 0 || nocheAsigH >= params.umbralNocturnaHoras) ? 'NOCTURNA' : 'MIXTA';
  const nocturnasAdicionales = tipoAsignado === 'NOCTURNA' ? 0 : redondearCuarto(Math.max(0, nocheMin - nocheAsig), modo);

  // Feriado: el del calendario, o el que declara el colaborador ("¿Trabajó un día feriado? Sí").
  // Día libre: lo declara el colaborador y la jefatura lo aprueba o lo rechaza
  // (no se compara contra un día libre registrado en la lista).
  const feriados = e.feriados || [];
  const feriadoCal = feriados.find((f) => f.fecha === e.fecha) || null;
  const feriado = feriadoCal || (e.declaradoFeriado ? { fecha: e.fecha, nombre: 'Feriado declarado', tipo: 'obligatorio', declarado: true } : null);
  const esDiaLibre = enDiaLibre;

  if (feriadoCal && !e.declaradoFeriado) {
    alertas.push({ codigo: 'FERIADO_NO_COINCIDE', nivel: 'amarillo', mensaje: `La fecha es feriado (${feriadoCal.nombre}) pero no se declaró como feriado: se calculó como feriado.` });
  }
  if (!feriadoCal && e.declaradoFeriado) {
    alertas.push({ codigo: 'FERIADO_NO_COINCIDE', nivel: 'rojo', mensaje: 'Declaró que trabajó feriado, pero la fecha no está en el calendario de feriados: se reporta como feriado. Verifique antes de aprobar o corrija la fecha.' });
  }
  if (feriado && esDiaLibre) {
    alertas.push({ codigo: 'FERIADO_Y_LIBRE', nivel: 'amarillo', mensaje: 'El feriado coincide con su día libre: se calculó como feriado. Validar con RRHH.' });
  }
  if (b > 1440) {
    const fSig = sumarDias(e.fecha, 1);
    const ferSig = feriados.find((f) => f.fecha === fSig);
    if (ferSig && !feriado) alertas.push({ codigo: 'CRUZA_FERIADO', nivel: 'amarillo', mensaje: `La jornada termina dentro del feriado del ${fSig} (${ferSig.nombre}). Se asignó a la fecha de inicio; validar.` });
    if (feriado && !ferSig) alertas.push({ codigo: 'CRUZA_FERIADO', nivel: 'amarillo', mensaje: 'La jornada inicia en feriado y termina al día siguiente. Se asignó completa al feriado; validar.' });
  }

  // Reparto por tipo de hora. En feriado y día libre se reportan las horas fijas de la política (8 h) en vez de las
  // ordinarias reales; las extras se cuentan desde el límite legal de la jornada (diurna 8, mixta 7, nocturna 6).
  const fijas = { ...DEFAULT_PARAMS.horasFijas, ...(params.horasFijas || {}) };
  const fijaFeriado = Number(fijas.feriado) || 0;
  const fijaLibre = Number(fijas.diaLibre) || 0;
  const horas = { extras: 0, diaLibre: 0, extrasDiaLibre: 0, feriado: 0, extrasFeriado: 0, nocturnas: nocturnasAdicionales };
  let categoria = 'NORMAL';
  let factores = { extras: params.factorExtra };
  let claveFer = null;
  if (feriado) {
    categoria = 'FERIADO';
    claveFer = claveFeriado(e.modalidad, feriado.tipo);
    const f = params.feriado[claveFer];
    horas.feriado = fijaFeriado > 0 ? fijaFeriado : ordinarias;
    if (f.columnaExtras === 'EXTRAS') horas.extras = extras; else horas.extrasFeriado = extras;
    factores = { feriado: f.adicional, extrasFeriado: f.extra, extras: f.columnaExtras === 'EXTRAS' ? f.extra : params.factorExtra };
  } else if (esDiaLibre) {
    categoria = 'DIA_LIBRE';
    horas.diaLibre = fijaLibre > 0 ? fijaLibre : ordinarias;
    horas.extrasDiaLibre = extras;
    factores = { diaLibre: params.factorDiaLibre, extrasDiaLibre: params.factorExtraDiaLibre };
  } else {
    horas.extras = extras;
  }
  const fija = categoria === 'FERIADO' ? fijaFeriado : categoria === 'DIA_LIBRE' ? fijaLibre : 0;
  if (fija > 0 && horasTrabajadas < limiteLegal) {
    alertas.push({ codigo: 'HORAS_FIJAS', nivel: 'amarillo', mensaje: `Trabajó ${fmtH(horasTrabajadas)} h (menos de una jornada ordinaria de ${fmtH(limiteLegal)} h) y se reportan ${fmtH(fija)} h fijas de ${categoria === 'FERIADO' ? 'feriado' : 'día libre'}. Confirme antes de aprobar.` });
  }
  const equivalentes = +(
    horas.extras * (factores.extras ?? params.factorExtra)
    + horas.diaLibre * (factores.diaLibre ?? 0)
    + horas.extrasDiaLibre * (factores.extrasDiaLibre ?? 0)
    + horas.feriado * (factores.feriado ?? 0)
    + horas.extrasFeriado * (factores.extrasFeriado ?? 0)
  ).toFixed(2);

  // Verificaciones de lo declarado contra lo calculado
  const tol = params.alertas?.toleranciaExtrasDeclaradas ?? 0.25;
  if (e.declaradoFeriado && feriado && e.horasFeriadoDeclaradas != null && Math.abs(Number(e.horasFeriadoDeclaradas) - horasTrabajadas) > tol) {
    alertas.push({ codigo: 'HORAS_FERIADO_DIFIEREN', nivel: 'amarillo', mensaje: `Declaró ${fmtH(Number(e.horasFeriadoDeclaradas))} h en feriado; según entrada/salida son ${fmtH(horasTrabajadas)} h.` });
  }
  if (e.declaradoDiaLibre && esDiaLibre && e.horasDiaLibreDeclaradas != null && Math.abs(Number(e.horasDiaLibreDeclaradas) - horasTrabajadas) > tol) {
    alertas.push({ codigo: 'HORAS_LIBRE_DIFIEREN', nivel: 'amarillo', mensaje: `Declaró ${fmtH(Number(e.horasDiaLibreDeclaradas))} h en día libre; según entrada/salida son ${fmtH(horasTrabajadas)} h.` });
  }
  if (e.extrasDeclaradas != null && e.extrasDeclaradas !== '' && Math.abs(Number(e.extrasDeclaradas) - extras) > tol) {
    alertas.push({ codigo: 'EXTRAS_DECLARADAS_DIFIEREN', nivel: 'amarillo', mensaje: `Declaró ${fmtH(Number(e.extrasDeclaradas))} h extra; el cálculo da ${fmtH(extras)} h.` });
  }

  // Tope diario (art. 140)
  const exceso12 = horasTrabajadas > params.maxTotalDia;
  if (exceso12) {
    alertas.push({ codigo: 'EXCESO_12', nivel: 'rojo', mensaje: `Ordinarias + extras = ${fmtH(horasTrabajadas)} h: supera el máximo de ${params.maxTotalDia} h diarias. Requiere justificación del administrador.` });
  }

  // Bloqueo en puestos peligrosos/insalubres
  let bloqueo = null;
  if (g.bloquearExtras && extras > 0) {
    bloqueo = 'Este grupo está configurado como puesto peligroso o insalubre: no se permiten horas extra (art. 140).';
  }
  if (minutosBrutos > 20 * 60) errores.push('La jornada supera 20 horas: revise la hora de entrada y salida.');
  if (horasTrabajadas === 0) errores.push('La jornada no tiene tiempo trabajado.');

  return {
    ok: errores.length === 0,
    errores,
    alertas,
    bloqueo,
    tipoJornada,
    tipoAsignado,
    minutosBrutos,
    minutosComida: comida,
    minutosTrabajados,
    minutosNocturnos: nocheMin,
    horasNocturnas: nocheH,
    horasDiurnas: diaH,
    cruzaMedianoche: b > 1440,
    limiteLegal, limitePactado, limite,
    horasTrabajadas, ordinarias, extras,
    categoria,
    feriado: feriado ? { fecha: feriado.fecha, nombre: feriado.nombre, tipo: feriado.tipo, clave: claveFer, ...(feriado.declarado ? { declarado: true } : {}) } : null,
    esDiaLibre,
    horas,
    factores,
    equivalentes,
    exceso12,
    intervalo: [a, b],
  };
}

// ---------- registro el mismo día ----------
/**
 * Fecha de la jornada que se registra AHORA. Las horas extra se registran el mismo día, así que es hoy,
 * salvo que la jornada haya empezado ayer: cruza la medianoche y aún no llega su hora de entrada de hoy
 * (turno nocturno que registra al salir), o terminó hace menos de 2 horas (registro justo después de medianoche).
 * @param {string} hoy fecha de hoy en Costa Rica (YYYY-MM-DD)
 * @param {number} ahoraMin minutos transcurridos de hoy (0–1439)
 */
export function fechaDeRegistro(hoy, ahoraMin, entrada, salida) {
  const iv = intervaloJornada(entrada, salida);
  if (!iv) return hoy;
  const [a, b] = iv;
  if (ahoraMin < a && (b > 1440 || b - 1440 >= ahoraMin - 120)) return sumarDias(hoy, -1);
  return hoy;
}

// ---------- coincidencia de nombre ----------
export function normalizarTexto(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function nombreCoincide(ingresado, oficial) {
  const a = normalizarTexto(ingresado).split(' ').filter(Boolean);
  const b = normalizarTexto(oficial).split(' ').filter(Boolean);
  if (!a.length || !b.length) return false;
  const disponibles = [...b];
  for (const t of a) {
    const i = disponibles.indexOf(t);
    if (i < 0) return false;
    disponibles.splice(i, 1);
  }
  return a.length >= Math.min(3, b.length);
}

export function normalizarCodigo(c) {
  return String(c ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

// ---------- configuración vigente ----------
export function versionVigente(versiones, fecha) {
  const ordenadas = [...(versiones || [])].sort((x, y) => (x.vigenteDesde < y.vigenteDesde ? -1 : x.vigenteDesde > y.vigenteDesde ? 1 : (x.creadoEn < y.creadoEn ? -1 : 1)));
  let v = null;
  for (const it of ordenadas) if (it.vigenteDesde <= fecha) v = it;
  return v || ordenadas[0] || null;
}
