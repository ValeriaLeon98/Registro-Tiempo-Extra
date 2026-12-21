// Genera prueba-horas-extra.html: la aplicación completa en un solo archivo, sin servidor ni publicación.
// Uso: npm run prueba
// Con --final (npm run final) genera docs/index.html e index.html (raíz): la misma aplicación, sin barra ni guía de prueba y sin datos de ejemplo.
import * as esbuild from 'esbuild';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(RAIZ, 'public');
const SHIMS = path.join(RAIZ, 'demo', 'shims');
const FINAL = process.argv.includes('--final');
const SALIDA = FINAL ? path.join(RAIZ, 'docs', 'index.html') : path.join(RAIZ, 'prueba-horas-extra.html');

const sinCierreScript = (js) => js.replace(/<\/script/gi, '<\\/script');

// ---------- servidor (API real) para el navegador ----------
const pluginServidor = {
  name: 'servidor-en-navegador',
  setup(b) {
    b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: path.join(SHIMS, 'crypto.mjs') }));
    b.onResolve({ filter: /^(node:fs|node:path|@netlify\/blobs|nodemailer)$/ }, () => ({ path: path.join(SHIMS, 'vacio.mjs') }));
    b.onLoad({ filter: /netlify[\\/]lib[\\/]store\.mjs$/ }, async (a) => {
      const src = await fs.readFile(a.path, 'utf8');
      const linea = 'if (!_store) _store = process.env.HE_LOCAL_STORE ? fileStore(process.env.HE_LOCAL_STORE) : await blobsStore();';
      if (!src.includes(linea)) throw new Error('store.mjs cambió: actualice demo/construir.mjs');
      return { contents: src.replace(linea, 'if (!_store) _store = globalThis.__HE_STORE__;'), loader: 'js' };
    });
  },
};
const servidor = await esbuild.build({
  entryPoints: [path.join(RAIZ, 'demo', 'backend.mjs')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2020', minify: true,
  define: { 'process.env': 'globalThis.__DEMO_ENV__', Response: '__DemoResponse', global: 'globalThis', ...(FINAL ? { __HE_FINAL__: 'true' } : {}) },
  inject: [path.join(SHIMS, 'buffer.mjs')], plugins: [pluginServidor], logLevel: 'warning',
  banner: { js: await fs.readFile(path.join(RAIZ, 'demo', 'banner.js'), 'utf8') },
});
const jsServidor = servidor.outputFiles[0].text;

// ---------- páginas ----------
const pluginRutas = {
  name: 'rutas-publicas',
  setup(b) { b.onResolve({ filter: /^\/js\// }, (a) => ({ path: path.join(PUB, a.path) })); },
};
// hash: en inicio y registro, location.hash viene de la URL simulada (#jefatura, #consultar); el panel usa su propio hash.
async function empaquetar({ hash = false, ...opciones }) {
  const r = await esbuild.build({ bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', minify: true, plugins: [pluginRutas], logLevel: 'warning', ...opciones });
  let js = r.outputFiles[0].text;
  let n = 0;
  js = js.replace(/location\.href\s*=\s*("[^"]*"|'[^']*'|`[^`]*`|[A-Za-z_$][\w$]*(?![\w$.(\[]))/g, (_, u) => { n++; return `__nav(${u})`; });
  js = js.replace(/location\.search/g, () => { n++; return '__demoSearch'; });
  if (hash) js = js.replace(/location\.hash/g, () => { n++; return '__demoHash'; });
  if (/location\.href\s*=/.test(js)) throw new Error('Quedó una navegación sin adaptar');
  return { js: sinCierreScript(js), n };
}

const css = await fs.readFile(path.join(PUB, 'css', 'app.css'), 'utf8');
const imagenes = {};
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
for (const f of await fs.readdir(path.join(PUB, 'img'))) imagenes[f] = `data:${MIME[f.split('.').pop().toLowerCase()] || 'application/octet-stream'};base64,${(await fs.readFile(path.join(PUB, 'img', f))).toString('base64')}`;

const PRELUDIO = `<script>(function(){var P=window.parent;window.__demoSearch=%%SEARCH%%;window.__demoHash=%%HASH%%;window.__nav=function(u){P.__demoNav(String(u));};
var f0=window.fetch.bind(window);window.fetch=async function(u,i){var s=String(u);if(s.indexOf('/api/')===0){var r=await P.__demoApi(s,i||{});var b=r.body==null?null:(typeof r.body==='string'?r.body:new Uint8Array(r.body));return new Response(b,{status:r.status,headers:r.headers});}return f0(u,i);};
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');if(h&&h.charAt(0)==='/'){e.preventDefault();window.__nav(h);}},true);})();</script>`;

async function pagina(archivo, entrada) {
  let html = await fs.readFile(path.join(PUB, archivo), 'utf8');
  html = html.replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n?/g, '');
  html = html.replace('<link rel="stylesheet" href="/css/app.css">', () => `<style>${css}</style>`);
  html = html.replace(/src="\/img\/([^"]+)"/g, (_, f) => { if (!imagenes[f]) throw new Error('Falta imagen ' + f); return `src="${imagenes[f]}"`; });
  let paquete;
  if (entrada) {
    paquete = await empaquetar({ entryPoints: [path.join(PUB, 'js', entrada)], hash: entrada === 'registro.js' });
    html = html.replace(`<script type="module" src="/js/${entrada}"></script>`, () => `<script type="module">${paquete.js}</script>`);
  } else {
    const m = /<script type="module">([\s\S]*?)<\/script>/.exec(html);
    paquete = await empaquetar({ hash: true, stdin: { contents: m[1], resolveDir: path.join(PUB, 'js'), loader: 'js', sourcefile: 'inicio.js' } });
    html = html.replace(m[0], () => `<script type="module">${paquete.js}</script>`);
  }
  if (/src="\/|href="\/(css|js)/.test(html)) throw new Error(`Quedan rutas sin incrustar en ${archivo}`);
  html = html.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">${PRELUDIO}`);
  return { html, n: paquete.n };
}
const paginas = { inicio: await pagina('index.html'), registro: await pagina('registro.html', 'registro.js'), panel: await pagina('panel.html', 'panel.js') };
const PAGINAS = Object.fromEntries(Object.entries(paginas).map(([k, v]) => [k, v.html]));
const jsonSeguro = (o) => JSON.stringify(o).replace(/<\//g, '<\\/').replace(/<!--/g, '<\\!--');

const shell = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PRUEBA · Control de Horas Extra - Ópticas Jiménez</title>
<link rel="icon" href="${imagenes['icono-32.png']}">
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%}body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#e9edf3;color:#1b2333;display:flex;flex-direction:column}
#barra{background:#fff8e1;border-bottom:3px solid #f0a400;padding:8px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:14px}
#barra b{color:#6b4300}#barra .sp{flex:1}
#barra button{font:inherit;border:1px solid #d9c38f;background:#fff;color:#12284a;border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:600}
#barra button.activo{background:#12284a;color:#fff;border-color:#12284a}
#guia{background:#fff;border-bottom:1px solid #dde3ec;padding:12px 16px;font-size:14px;max-height:55vh;overflow:auto;line-height:1.45}
#guia h3{margin:12px 0 4px;color:#12284a;font-size:15px}#guia code{background:#eef2f8;padding:1px 5px;border-radius:4px}
#guia table{border-collapse:collapse;font-size:13px}#guia td,#guia th{border:1px solid #dde3ec;padding:4px 8px;text-align:left}
#guia ol{margin:4px 0;padding-left:20px}#guia li{margin:3px 0}
#escenario{flex:1;min-height:0;display:flex;justify-content:center;align-items:flex-start;overflow:auto}
#marco{width:100%;height:100%}#marco iframe{width:100%;height:100%;border:0;display:block;background:#f3f5f9}
#marco.movil{width:390px;height:min(844px,calc(100% - 24px));margin:12px auto;border:10px solid #1b2333;border-radius:34px;overflow:hidden;box-shadow:0 10px 40px rgba(0,0,0,.25);flex:none}
#cargando{padding:40px;text-align:center;color:#5b6578}
@media (max-width:600px){#marco.movil{width:100%;height:100%;margin:0;border:0;border-radius:0}.solo-pc{display:none}}
</style>
</head>
<body>
<div id="barra">
  <b>🧪 PÁGINA DE PRUEBA</b><span class="solo-pc">Nada se publica: los datos quedan solo en este navegador.</span><span class="sp"></span>
  <button data-ir="/">Inicio</button><button data-ir="/registro">Formulario colaborador</button><button data-ir="/registro#consultar">Consultar horas</button><button data-ir="/panel">Panel</button>
  <span class="solo-pc">|</span>
  <button data-vista="movil" class="solo-pc">📱 Celular</button><button data-vista="pc" class="solo-pc">🖥 Computadora</button>
  <button id="b-guia">📋 Guía de prueba</button><button id="b-reiniciar">↺ Reiniciar datos</button>
</div>
<div id="guia" hidden></div>
<div id="escenario"><div id="marco"><div id="cargando">Preparando datos de ejemplo…</div></div></div>
<script>${sinCierreScript(jsServidor)}</script>
<script>
(function(){
var PAGINAS=${jsonSeguro(PAGINAS)};
var marco=document.getElementById('marco');
function clave(p){return p==='/registro'||p==='/registro.html'?'registro':p==='/panel'||p==='/panel.html'?'panel':'inicio';}
function ir(u){var url=new URL(u,'https://prueba.local');var k=clave(url.pathname);
  var f=document.createElement('iframe');f.title='Aplicación';f.srcdoc=PAGINAS[k].replace('%%SEARCH%%',JSON.stringify(url.search)).replace('%%HASH%%',JSON.stringify(url.hash));
  marco.innerHTML='';marco.appendChild(f);
  document.querySelectorAll('[data-ir]').forEach(function(b){b.classList.toggle('activo',b.dataset.ir===url.pathname+url.hash||(clave(b.dataset.ir)===k&&b.dataset.ir.indexOf('#')<0&&!url.hash));});
  try{sessionStorage.setItem('he-prueba-pagina',url.pathname+url.search+url.hash);}catch(e){}}
window.__demoNav=ir;
function vista(v){marco.classList.toggle('movil',v==='movil');document.querySelectorAll('[data-vista]').forEach(function(b){b.classList.toggle('activo',b.dataset.vista===v);});try{sessionStorage.setItem('he-prueba-vista',v);}catch(e){}}
document.querySelectorAll('[data-ir]').forEach(function(b){b.onclick=function(){ir(b.dataset.ir);};});
document.querySelectorAll('[data-vista]').forEach(function(b){b.onclick=function(){vista(b.dataset.vista);};});
var guia=document.getElementById('guia');
document.getElementById('b-guia').onclick=function(){guia.hidden=!guia.hidden;};
function f(d){return new Date(d+'T12:00:00Z').toLocaleDateString('es-CR',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});}
function pintarGuia(i){guia.innerHTML='<b>Esta página ejecuta la aplicación real completa</b> (mismo cálculo, mismas validaciones y mismo Excel oficial) dentro de su navegador. No se publica nada: los datos quedan solo en este navegador y con <b>Reiniciar datos</b> vuelve al ejemplo inicial. El correo diario no se envía (en Configuración puede ver la vista previa).'+
'<h3>1. Usuarios: todos entran con la contraseña <code>Noma27</code></h3>En el inicio toque el círculo <b>Jefatura de Producción</b>.<table><tr><th>Correo</th><th>Rol</th></tr><tr><td>fcastro@gruponoma.com</td><td>Administración (ve todo)</td></tr><tr><td>vleon@gruponoma.com</td><td>Administración (ve y edita todo)</td></tr><tr><td>fgutierrez@gruponoma.com</td><td>Administración + Turno A</td></tr><tr><td>asalazar@gruponoma.com</td><td>Administración</td></tr><tr><td>bruiz@gruponoma.com</td><td>Jefatura Turno B (solo ve Turno B)</td></tr><tr><td>gacuna@gruponoma.com</td><td>Jefatura Turno C (solo ve Turno C)</td></tr></table>'+
'<h3>2. Colaboradores para probar el formulario</h3>El nombre es campo abierto. Si el código no está en la lista o el nombre no coincide, igual se envía y la jefatura ve una alerta al revisar.<table><tr><th>Código</th><th>Nombre completo</th><th>Grupo</th></tr><tr><td>112736</td><td>Adelita Sequeira Perez</td><td>Turno B</td></tr><tr><td>112705</td><td>Adriana Gabriela Barboza Aguilar</td><td>Turno A</td></tr><tr><td>112549</td><td>Andrea Maria Ramirez Brenes</td><td>Turno C (semanal)</td></tr><tr><td>111568</td><td>Jose Angulo Lara</td><td>CEDIS</td></tr></table>'+
'<h3>3. Datos de ejemplo cargados</h3>Los cortes siguen el ciclo de la plantilla de Planillas (14 días, de lunes a domingo). Corte anterior <b>'+i.anterior.nombre+'</b>: su día de corte ya pasó, así que puede descargar el <b>Excel final</b> y cerrarlo. Corte actual <b>'+i.actual.nombre+'</b> (en curso). Hay solicitudes aprobadas, en validación, una rechazada, uno de más de 12 h, uno en día libre'+(i.feriado?' y uno en feriado ('+f(i.feriado.fecha)+')':'')+'.'+
'<h3>4. Recorrido sugerido (≈15 min)</h3><ol>'+
'<li><b>Colaborador</b> en vista 📱: la <b>fecha es abierta</b> (sugiere hoy; no deja elegir días futuros y, si elige un día de hace 2 o más, avisa que la jefatura lo verá). Ya no hay sección de bono. Registre a Adelita (112736) en Turno B: al escribir entrada 14:00 y salida 22:00, el punto 2 muestra solo <b>1,00 h de tiempo extra</b>. Marque “¿Trabajó su día libre? Sí” → desaparece el horario asignado y el punto 2 muestra <b>8,00 h en día libre</b> (van a HRS DÍA LIBRE). Elija el 25/12 o marque “¿Trabajó un día feriado? Sí” → <b>8,00 h en HRS FERIADO</b>. En Motivo está <b>Vacaciones</b>. Al enviar recibe un <b>número de solicitud</b>; si envía la misma jornada otra vez, la bloquea por traslape. Pruebe también Turno C 21:30 a 06:00: si lo registra en la madrugada, sugiere la fecha de entrada (ayer).</li>'+
'<li><b>Consultar horas extra</b>: solo se escribe el <b>código</b>. Pruebe 112549 o 112736: aparecen todas sus horas <b>aprobadas</b>, agrupadas por corte con su fecha de pago, y un aviso si tiene solicitudes en validación.</li>'+
'<li><b>Panel · Registros</b>: arriba, tres tarjetas (<b>En validación</b>, <b>Aprobadas</b>, <b>Rechazadas</b>) con solicitudes y horas, y el avance de aprobación. Debajo, la tabla <b>Por área y turno</b>: toque cualquier número y la lista muestra exactamente eso, agrupada por área.</li>'+
'<li><b>Jefatura de Producción</b> (bruiz): solo ve Turno B. Apruebe la solicitud de Adelita y agregue un colaborador en <i>Colaboradores</i>.</li>'+
'<li><b>Administración</b> (fcastro): apruebe el registro de más de 12 h (pide justificación), corrija uno (queda el original en el historial) y rechace otro (exige motivo).</li>'+
'<li><b>Cortes y reportes</b>: arriba está el corte que toca cerrar, con <b>Inicio del corte</b>, <b>Fin del corte</b> y <b>Cerrar este corte</b>. Al cerrar, se descarga el Excel final para Planillas (formato exacto, solo lo <b>aprobado</b>, cada hora en la columna de su día), el corte queda archivado y empieza el siguiente; lo que siga en validación pasa al siguiente corte. Primero se cierra el corte anterior y luego queda el actual <b>'+i.actual.nombre+'</b>, donde <b>Descargar Excel (avance)</b> trae lo aprobado hasta hoy.</li>'+
'<li><b>Totales</b>: horas por grupo, persona, tipo de jornada y Pareto de motivos.</li>'+
'<li><b>Configuración</b>: cambie, por ejemplo, la comida de Turno B a no continua con 30 min y fecha de vigencia de hoy → vea cómo se recalculan las solicitudes en validación.</li></ol>';}
async function iniciar(){var i=await window.__demoListo;pintarGuia(i);var v='pc';try{v=sessionStorage.getItem('he-prueba-vista')||(innerWidth<600?'pc':'movil');}catch(e){}vista(v);
  var p='/';try{p=sessionStorage.getItem('he-prueba-pagina')||'/';}catch(e){}ir(p);
  try{if(!sessionStorage.getItem('he-prueba-guia')){guia.hidden=false;sessionStorage.setItem('he-prueba-guia','1');}}catch(e){guia.hidden=false;}}
document.getElementById('b-reiniciar').onclick=async function(){if(!confirm('¿Borrar todo lo hecho en la prueba y volver a los datos de ejemplo?'))return;marco.innerHTML='<div id="cargando">Reiniciando…</div>';var i=await window.__demoReiniciar();pintarGuia(i);ir('/');};
iniciar().catch(function(e){marco.innerHTML='<div id="cargando">No se pudo iniciar la prueba: '+e.message+'</div>';});
})();
</script>
</body>
</html>`;
const shellFinal = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#12284a">
<title>Control de Horas Extra · Ópticas Jiménez</title>
<link rel="icon" href="${imagenes['icono-32.png']}">
<style>
html,body{margin:0;height:100%}body{background:#f3f5f9;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
#marco,#marco iframe{width:100%;height:100%;border:0;display:block}
#cargando{padding:40px;text-align:center;color:#5b6578}
</style>
</head>
<body>
<div id="marco"><div id="cargando">Cargando…</div></div>
<script>${sinCierreScript(jsServidor)}</script>
<script>
(function(){
var PAGINAS=${jsonSeguro(PAGINAS)};
var marco=document.getElementById('marco');
function clave(p){return p==='/registro'||p==='/registro.html'?'registro':p==='/panel'||p==='/panel.html'?'panel':'inicio';}
function normal(u){var url=new URL(u,'https://app.local');return clave(url.pathname)==='inicio'?'/'+url.search+url.hash:url.pathname.replace('.html','')+url.search+url.hash;}
function ruta(){var h=location.hash.slice(1);return h&&h.charAt(0)==='/'?h:'/';}
function mostrar(r){var url=new URL(r,'https://app.local');var k=clave(url.pathname);
  var f=document.createElement('iframe');f.title='Control de Horas Extra';
  f.srcdoc=PAGINAS[k].replace('%%SEARCH%%',JSON.stringify(url.search)).replace('%%HASH%%',JSON.stringify(url.hash));
  f.onload=function(){try{document.title=f.contentDocument.title||document.title;}catch(e){}};
  marco.innerHTML='';marco.appendChild(f);}
window.__demoNav=function(u){var r=normal(String(u));if(ruta()!==r)history.pushState(null,'','#'+r);mostrar(r);};
window.addEventListener('popstate',function(){mostrar(ruta());});
window.__demoListo.then(function(){mostrar(ruta());}).catch(function(e){marco.innerHTML='<div id="cargando">No se pudo iniciar: '+e.message+'</div>';});
})();
</script>
</body>
</html>`;
await fs.mkdir(path.dirname(SALIDA), { recursive: true });
await fs.writeFile(SALIDA, FINAL ? shellFinal : shell);
// GitHub Pages: la misma aplicación también en la raíz, para que la dirección no lleve /docs/ (sirve con Pages en "/ (root)" o en "/docs").
if (FINAL) await fs.writeFile(path.join(RAIZ, 'index.html'), shellFinal);
const kb = Math.round(Buffer.byteLength(FINAL ? shellFinal : shell) / 1024);
console.log(`Generado ${path.relative(RAIZ, SALIDA)}${FINAL ? ' e index.html' : ''} (${kb} KB) · navegaciones adaptadas: ${Object.entries(paginas).map(([k, v]) => `${k}=${v.n}`).join(', ')}`);
