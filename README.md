# Control de Horas Extra — Laboratorio Óptico Ópticas Jiménez

Aplicación web (celular y computadora) para registrar, aprobar y reportar horas extra según el Código de Trabajo de Costa Rica (arts. 135–152).

| Enlace | Para quién |
|---|---|
| `/` | Inicio con foto del laboratorio y dos círculos: **Colaborador** (abre el formulario con una transición circular) y **Jefatura de Producción** (el círculo se transforma en la tarjeta de ingreso; correo y contraseña, también para administración; `/#jefatura` la abre directo) |
| `/registro` | Formulario del colaborador, con la pestaña *Consultar horas extra* (compártalo por WhatsApp o con un código QR) |
| `/registro#consultar` | Consulta directa de todas sus solicitudes y su estado (solo con el código) |
| `/panel` | Panel de jefaturas y administración |

## Publicación en GitHub Pages
La aplicación en un solo archivo (`index.html` en la raíz, con una copia idéntica en `docs/index.html`) se publica en **https://produccionvl.github.io/Registro-Tiempo-Extra/** (*Settings → Pages → Deploy from a branch → main*; funciona con la carpeta "/ (root)" o "/docs"). Formulario: `…/Registro-Tiempo-Extra/#/registro`.
- Formulario del colaborador: `…/Registro-Tiempo-Extra/#/registro` · Panel: `…/#/panel`
- En GitHub Pages los datos quedan **en el navegador del equipo donde se usa** (no se comparten entre celulares). Úsela en un equipo fijo del laboratorio y descargue el Excel de cada corte como respaldo. Para que cada operario registre desde su celular, conecte este mismo repositorio a Netlify (sección 1, opción A).

## 1. Publicar en Netlify (una sola vez, unos 15 minutos)

> **Netlify Drop (arrastrar la carpeta) no sirve**: no ejecuta las funciones del servidor. Use uno de estos dos caminos.

### Opción A — Con GitHub (recomendada: cada cambio se publica solo)
1. Cree un repositorio **privado** en GitHub y suba esta carpeta completa (sin `node_modules`).
2. En Netlify: **Add new site → Import an existing project → GitHub** y elija el repositorio.
3. Deje la configuración que Netlify detecta (viene en `netlify.toml`: publica `public/`, funciones en `netlify/functions/`). Pulse **Deploy**.

### Opción B — Con Netlify CLI desde su computadora
```bash
npm install
```
```bash
npx netlify-cli login
```
```bash
npx netlify-cli init
```
```bash
npx netlify-cli deploy --prod
```

### Opción C — Solo GitHub Pages con `docs/index.html` (NO recomendada para operar)
`index.html` (raíz) y `docs/index.html` son la aplicación completa en **un solo archivo**, idénticos, sin la barra ni la guía de prueba y sin datos de ejemplo (se regeneran con `npm run final`). En GitHub: *Settings → Pages → Branch: main*, carpeta "/ (root)" (la dirección queda sin `/docs/`) o "/docs".
Limitaciones que debe aceptar antes de usarla:
- **No es multiusuario**: GitHub Pages no ejecuta el servidor. Los datos quedan en el navegador de cada equipo; lo que un operario registra en su celular **no le llega** a la jefatura. Solo sirve en **un único equipo compartido** (p. ej. una computadora del laboratorio).
- **Sin seguridad real**: las contraseñas y aprobaciones se validan dentro del mismo navegador; quien sepa usar las herramientas del navegador puede alterar los datos.
- **Sin respaldo**: si se borra la caché del navegador se pierden los registros. Descargue el Excel de cada corte.
- **Datos personales públicos**: en el plan gratuito, Pages exige repositorio público, y el archivo incluye la lista de 79 colaboradores (nombre y código). Eso choca con la Ley 8968 de Protección de Datos.

### Variables de entorno (Netlify → Site configuration → Environment variables)
| Variable | Obligatoria | Uso |
|---|---|---|
| `SESSION_SECRET` | Recomendada | Firma de las sesiones. Use una cadena aleatoria de 40+ caracteres. Si falta, el sistema genera una y la guarda. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Para el correo diario | Servidor de correo. Microsoft 365: `smtp.office365.com`, puerto `587` (la cuenta debe tener *SMTP AUTH* habilitado). Gmail: `smtp.gmail.com`, `587`, con contraseña de aplicación. |
| `CLAVE_INICIAL` | Recomendada si el repositorio no es privado | Contraseña con la que se crean los usuarios. Defínala **antes del primer uso**; si falta, es `Noma27` (está escrita en el código). |
| `MAIL_FROM` | Opcional | Remitente, p. ej. `Horas Extra <horasextra@gruponoma.com>` |

El resumen diario de pendientes sale a las **7:00 a. m. (hora de Costa Rica)** a cada jefatura (sus grupos) y a administración (todo). Sin SMTP, el resto de la aplicación funciona igual; en *Configuración → Resumen diario* puede ver la vista previa.

Los datos se guardan en **Netlify Blobs** (incluido en Netlify, no requiere base de datos externa).

## 2. Primer uso (lista de verificación)
1. **Todos los usuarios** entran con la misma contraseña, `Noma27`, y no se les obliga a cambiarla (cada uno puede hacerlo en *Mi cuenta* si quiere). Tras 5 intentos fallidos el usuario se bloquea 15 minutos. Administración: fcastro, fgutierrez, asalazar y vleon (@gruponoma.com); jefaturas: gacuna (Turno C) y bruiz (Turno B). Corrija el nombre completo de vleon en *Usuarios*.
2. **Abra el primer corte** en *Cortes y reportes → Cortes de pago → Abrir corte*. Sugiere el ciclo de la plantilla de Planillas: **14 días de lunes a domingo** (23 nov – 6 dic, 7 dic – 20 dic, …); si usted usa quincenas 1–15 / 16–fin de mes, sugiere esas. Máximo 16 días por corte, por las columnas de la plantilla. Después ya no hace falta crear cortes a mano: **Cerrar este corte** abre el siguiente.
3. Revise la **modalidad de pago** en *Colaboradores* (todos quedaron *quincenal/mensual*; cambie a *semanal* a quien corresponda): define cómo se pagan los feriados. El día libre ya no hay que cargarlo: lo declara el colaborador y lo aprueba la jefatura.
4. **Asigne jefaturas** a CEDIS, Bodega Picking, Servicio Interno y Mantenimiento en *Usuarios*; mientras tanto solo administración los aprueba.
5. **Confirme con Planillas las 8 h fijas** (*Configuración → Horas fijas por feriado / día libre*). La app pone **8** en *HRS FERIADO* y en *HRS DÍA LIBRE*, como se pidió. La plantilla de ejemplo trae 7,5 (mixta) y 6 (nocturna) en feriado, y 16/15/12 en día libre (ya ×2, porque su leyenda dice que esa columna se paga "a horas sencillas"). Si Planillas necesita el doble, cambie *Día libre en Excel* a *Horas × 2* (8 → 16); si quiere las horas reales, ponga 0 en horas fijas.
6. **Si ya tenía solicitudes en validación** antes de esta versión, pulse *Configuración → Mantenimiento → Recalcular pendientes* para que tomen las 8 h fijas. Las ya aprobadas y los cortes cerrados no cambian.
7. Revise en *Configuración* los grupos: si la jornada es **continua** (la comida cuenta como trabajada) o cuántos minutos de comida se restan, horarios sugeridos y hoja del Excel.

## 3. Cómo funciona
- **Formulario**: el colaborador escribe su código y su **nombre completo** (campo abierto, con recordatorio), elige su turno e indica si trabajó su día libre, horario asignado, hora real de entrada y salida, motivo (incluye **Vacaciones**) y feriado (ya no se pide bono). Si el código está en la lista, la app sugiere turno y horario. Ve un resumen antes de enviar y recibe un **número de solicitud** `HE-AAAA-00000`. Se bloquean duplicados y traslapes.
  - **Fecha abierta**: el colaborador elige el día que trabajó. Se sugiere hoy (o ayer si el Turno C registra en la madrugada) con la hora de Costa Rica del servidor. No acepta fechas futuras ni de más de 120 días, y si se registra **3 o más días después** de terminar la jornada, la jefatura ve la alerta amarilla *Registro posterior* (los días se cambian en *Configuración → Alertas*).
  - La jefatura también puede registrar desde el panel con **+ Nuevo registro**.
  - **Tiempo extra automático**: al poner la entrada y la salida, el punto 2 muestra *Tiempo extra realizado* (p. ej. 14:00–22:00 en jornada mixta → 1,00 h). Ya no se escriben horas a mano.
  - **Día libre**: el colaborador solo marca *Sí*; no se pide horario asignado. Se reportan **8 h fijas en HRS DÍA LIBRE** de ese día; lo que pase del máximo legal de la jornada (diurna 8 h, mixta 7 h, nocturna 6 h) es extra. La jefatura ve la alerta *Trabajó día libre* y aprueba o rechaza.
  - **Feriado**: si marca *Sí* (o la fecha está en el calendario), se reportan **8 h fijas en HRS FERIADO** y la fecha en *DÍA FERIADO*; las extras siguen el máximo legal. Si declara feriado y la fecha **no** está en el calendario, igual se reporta como feriado pero con **alerta roja** para que la jefatura lo verifique.
  - Si trabajó menos de una jornada ordinaria y se reportan las 8 h fijas, queda la alerta amarilla *Horas fijas* para que la jefatura confirme.
  - Si se registra más de 30 minutos antes de la hora de salida, queda la alerta *Registro anticipado* para que la jefatura confirme que esas horas sí se trabajaron.
  - Un código que no está en la lista o un nombre que no coincide **no bloquean el envío**: la jefatura ve una alerta (roja si el código no existe) antes de aprobar. Si se aprueba un código fuera de lista, sale en el Excel con el nombre escrito y el comentario "Código no registrado"; lo correcto es agregarlo en *Colaboradores*.
- **Consultar horas extra**: el colaborador escribe **solo su código** y ve **todas sus solicitudes**, agrupadas por corte (fecha de pago y Excel donde van): **aprobadas**, **en validación** y **no aprobadas** (con el motivo que escribió la jefatura). Cada una muestra el día, el horario registrado (entrada–salida), las horas registradas, las horas extra (y día libre, feriado o nocturnas), el número de solicitud y cuándo se envió. El total grande suma solo lo aprobado; lo que sigue en validación se muestra aparte.
- **Resumen en el formulario**: al escribir el código en *Registrar horas extra*, el colaborador ve sus 3 solicitudes más recientes con su estado y el enlace *Ver todas mis solicitudes*; así no registra dos veces el mismo día.
  - Privacidad: cualquiera que conozca un código puede ver las solicitudes de esa persona. Por eso se muestra solo el primer nombre con iniciales y hay un límite de 100 consultas cada 10 minutos por conexión, para impedir que se recorran los códigos uno tras otro. Si RR. HH. considera sensibles esas horas, agregue un segundo dato (p. ej. últimos 4 dígitos de la cédula).
- **Cálculo** (todo configurable con fecha de vigencia en *Configuración*):
  - Franja diurna 05:00–19:00, nocturna 19:00–05:00; jornada nocturna si 3,5 h o más caen en la noche.
  - Máximos diarios: diurna 8 h, mixta 7 h y nocturna 6 h; la jornada acumulativa es configurable por grupo.
  - Extras = exceso sobre el menor entre el máximo legal y la jornada pactada, a 1,5, por día. Se redondea al cuarto de hora más cercano.
  - Más de 12 h entre ordinarias y extras queda en rojo y solo administración lo aprueba con justificación.
  - Feriado semanal obligatorio: adicional doble y extras triples. Semanal no obligatorio: sencillo y 1,5. Quincenal/mensual: sencillo y extras triples.
  - Día libre: horas reales con factor doble, y el factor de sus extras es editable. Una misma hora no se cuenta dos veces.
- **Panel · Registros**, ordenado en tres niveles:
  1. **Estado**: tarjetas *En validación*, *Aprobadas* y *Rechazadas* con solicitudes, horas y personas, más el **avance de aprobación** (% aprobado) y la fecha límite para aprobar.
  2. **Por área y turno**: tabla CEDIS, Turno A, B, C, Bodega Picking, Servicio Interno y Mantenimiento × estado. Cada número es un filtro: un toque y la lista muestra exactamente esas solicitudes. Un punto ámbar marca las áreas con pendientes.
  3. **Lista** agrupada por área con subtotales, aprobación o rechazo individual o masivo (el rechazo exige motivo). Administración puede corregir; el original y el historial quedan guardados.
  - Las fechas del filtro solo pueden estar dentro del corte elegido, y los filtros activos se ven arriba con *Quitar filtros*, para que nada quede oculto sin darse cuenta.
  - Alertas: más de 12 h, falta de día de descanso, día libre trabajado, feriado fuera del calendario, horas fijas con jornada corta, registro anticipado, registro posterior (3+ días), extras frecuentes, envíos tardíos y vencimiento del plazo de aprobación.
  - *Totales*: por persona, grupo, tipo de jornada y tipo de hora, más un Pareto de motivos y descarga en CSV.
- **Cortes de pago** (*Cortes y reportes*): una sola tarjeta con **Inicio del corte** y **Fin del corte** (los dos editables por administración: se cambian las fechas y se toca **Guardar fechas**; el nombre del Excel y los límites de envío y aprobación se ajustan solos, y la fecha de pago se mantiene si sigue siendo posterior al fin) y el botón **Cerrar este corte**, que se activa el día del fin. Reglas: máximo 18 días (la plantilla tiene 16 columnas de día en NOCTURNA y CEDIS y 17 en DIURNA y MIXTA: las horas de los días que no tienen columna se suman en **Pendientes**, que entra en *Horas a pagar*, con un comentario de la fecha), sin traslapar otro corte, y el inicio no se puede correr más allá de una solicitud ya registrada (quedaría sin corte y no se pagaría). Si se acorta el fin, las solicitudes posteriores pasan al siguiente corte al abrirlo.
  - *Cerrar este corte* hace tres cosas: descarga y guarda el **Excel final para Planillas**, cierra el corte (queda inmutable) y abre el siguiente con la misma duración. Lo que siga en validación pasa al siguiente corte como tardío, conservando su fecha real.
  - Debajo queda el *Historial de cortes* con el Excel, los registros y las copias guardadas de cada uno.
  - Cada registro se asigna por su fecha trabajada.
- **Reporte oficial (.xlsx)** sobre la plantilla original, **100 % igual**: mismas hojas, columnas, formato por fila, logos y fórmulas copiadas tal cual. Se llama como lo pide Planillas, `Extras_al_DD_de_Mes.xlsx` (p. ej. `Extras_al_20_de_Dic.xlsx`), y lleva solo registros **aprobados**. **No omite ningún dato de la plantilla**: cada persona queda en su misma fila, con sucursal, código y nombre tal cual, incluidas las 6 personas que en la plantilla no tienen código (se ubican por nombre) y las 2 que comparten el código 112609 (se ubican por el nombre de la solicitud). Solo se escriben las horas; una persona que no está en la plantilla se agrega al final de su hoja. La hoja extra *Detalle App* (auditoría) está **apagada** por defecto; se enciende en *Configuración*.
  - Una prueba automática carga las horas del EJEMPLO de Planillas en la app y compara el Excel generado celda por celda (valor, fórmula y estilo) en **todas** las filas de personas de las 4 hojas, en la misma posición.
  - Si una persona sin código o con código repetido lleva horas, el aviso del corte lo indica para que Planillas corrija la plantilla.
  - Las fórmulas de total de la plantilla **no se modifican**. Algunas omiten días o suman una celda dos veces (DIURNA *Total día libre*, NOCTURNA y CEDIS *Total día libre*, *Total nocturnas* sin fórmula); cuando una solicitud aprobada cae en una de esas celdas, la app lo **avisa** al descargar (persona, día y horas) para que Planillas lo revise. Lo correcto es que Planillas corrija su plantilla; al subirla en *Configuración*, la app la sigue.
  - En ROTATIVO, *Horario* es el rango real trabajado (como en la plantilla: "9:30 pm a 6 am" = 8,5 h) y *Comentarios* lleva el número de solicitud y el horario asignado.
  - *Descargar Excel* (borrador): disponible en cualquier momento, con el mismo contenido que el final; solo cambia el nombre (`…_BORRADOR.xlsx`).
  - Al aprobar, el aviso indica en qué Excel queda la solicitud (p. ej. una del 8 de diciembre va en `Extras_al_20_de_Dic`, corte 7–20 dic).
  - **Cada hora cae en el día del corte que le corresponde**: si el miércoles 9 hicieron 3 h extra, van en la columna *HRS EXTRAS* del miércoles 9. Las horas de día libre y las nocturnas van en sus propias columnas, y **TOTAL EXTRAS suma solo las columnas de HRS EXTRAS** (así viene la fórmula de la plantilla; hay una prueba automática con ese ejemplo).
  - *Excel final para Planillas*: se habilita el día de corte; cada descarga final guarda una copia con su huella SHA-256 en *Copias guardadas*.
  - Si se revierte una aprobación, el registro sale del siguiente reporte.
- **Plantilla**: puede reemplazarse en *Configuración* si conserva la estructura; el sistema la verifica antes de aceptarla.

## 4. Desarrollo y pruebas
```bash
npm install
```
```bash
npm test
```
```bash
npm run dev
```
```bash
npm run prueba
```
`npm run final` genera `docs/index.html` e `index.html` (raíz, idéntico): la misma aplicación en un solo archivo, sin barra ni guía de prueba y sin datos de ejemplo (vea la *Opción C*).

`npm run prueba` genera `prueba-horas-extra.html`: un solo archivo que corre la aplicación completa en el navegador (Chrome o Edge), con datos de ejemplo guardados solo en ese navegador. Sirve para probar pantallas, cálculos y descargas antes de publicar; no reemplaza a la versión en Netlify (no es multiusuario ni envía correos).

`npm run dev` levanta `http://localhost:8888` con almacenamiento en la carpeta `.datos-locales`. Para probar la fecha sugerida a otra hora, `HE_AHORA=2026-12-09T12:10:00Z npm run dev` fija el reloj del servidor (solo para pruebas; no lo defina en Netlify). Las 65 pruebas automáticas incluyen todos los casos obligatorios (06–16 con 8 h → 2 extras; 14–22 mixta → 1; 14–22:30 nocturna → 2,5; 22–06 cruzando medianoche; feriados en ambas modalidades; día libre sin doble conteo; turnos reales A, B, C y CEDI) y el flujo completo de la API, el formulario abierto, la fecha abierta (no futura, alerta de registro posterior, Turno C que cruza la medianoche), las 8 h fijas de feriado y día libre (también en las celdas del Excel) y la consulta de solicitudes, más la fidelidad del Excel frente a la plantilla (estilos, imágenes, fórmulas, listado y ROTATIVO).

## 5. Estructura
```
public/                 Sitio (HTML, CSS, JS, logos, tabla de fracciones)
  js/calc.js            Motor de cálculo legal (lo usan el navegador y el servidor)
netlify/functions/      api.mjs (API /api/*) y resumen-diario.mjs (correo 7:00 a. m.)
netlify/lib/            Reglas de negocio, autenticación, Excel, correo, almacenamiento
tests/                  Pruebas automáticas
demo/                   Generador de la página de prueba (npm run prueba)
docs/index.html         Aplicación en un solo archivo, sin página de prueba (npm run final)
index.html              Copia idéntica en la raíz, para GitHub Pages sin /docs/ en la dirección
```
