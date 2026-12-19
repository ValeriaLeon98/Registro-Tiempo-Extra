// Servidor local para pruebas: sirve /public y enruta /api/* a la función (almacenamiento en carpeta local).
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
process.env.HE_LOCAL_STORE ||= path.resolve('.datos-locales');
const { default: api } = await import('./netlify/functions/api.mjs');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const puerto = Number(process.env.PORT || 8888);
http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${puerto}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await api(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
      res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    let p = url.pathname === '/' ? '/index.html' : url.pathname === '/registro' ? '/registro.html' : url.pathname === '/panel' ? '/panel.html' : url.pathname;
    const archivo = path.join(path.resolve('public'), path.normalize(p));
    if (!archivo.startsWith(path.resolve('public'))) { res.writeHead(403); res.end(); return; }
    const b = await fs.readFile(archivo);
    res.writeHead(200, { 'content-type': TIPOS[path.extname(archivo)] || 'application/octet-stream' }); res.end(b);
  } catch (e) { res.writeHead(404); res.end('No encontrado'); }
}).listen(puerto, () => console.log(`Servidor local: http://localhost:${puerto}`));
