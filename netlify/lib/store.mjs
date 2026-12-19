// Capa de almacenamiento: Netlify Blobs en producción, carpeta local para pruebas.
// Todas las escrituras de documentos usan control de concurrencia optimista (ETag).
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

function sha(s) { return createHash('sha1').update(s).digest('hex'); }

function fileStore(dir) {
  const ruta = (k) => path.join(dir, encodeURIComponent(k));
  const leer = async (k) => { try { return await fs.readFile(ruta(k)); } catch { return null; } };
  let cola = Promise.resolve();
  const exclusivo = (fn) => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };
  return {
    async getJSON(k) {
      const b = await leer(k); if (!b) return null;
      return { data: JSON.parse(b.toString('utf8')), etag: sha(b) };
    },
    setJSON(k, data, opts = {}) {
      return exclusivo(async () => {
        await fs.mkdir(dir, { recursive: true });
        const actual = await leer(k);
        if (opts.onlyIfNew && actual) return { modified: false };
        if (opts.onlyIfMatch && (!actual || sha(actual) !== opts.onlyIfMatch)) return { modified: false };
        const buf = Buffer.from(JSON.stringify(data));
        await fs.writeFile(ruta(k), buf);
        return { modified: true, etag: sha(buf) };
      });
    },
    async getBytes(k) { const b = await leer(k); return b ? new Uint8Array(b) : null; },
    async setBytes(k, bytes) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(ruta(k), Buffer.from(bytes)); },
    async del(k) { try { await fs.unlink(ruta(k)); } catch { /* no existe */ } },
  };
}

async function blobsStore() {
  const { getStore } = await import('@netlify/blobs');
  const st = getStore({ name: 'horas-extra', consistency: 'strong' });
  return {
    async getJSON(k) {
      const r = await st.getWithMetadata(k, { type: 'json' });
      return r ? { data: r.data, etag: r.etag } : null;
    },
    async setJSON(k, data, opts = {}) {
      const o = {};
      if (opts.onlyIfMatch) o.onlyIfMatch = opts.onlyIfMatch; else if (opts.onlyIfNew) o.onlyIfNew = true;
      return st.setJSON(k, data, o);
    },
    async getBytes(k) { const r = await st.get(k, { type: 'arrayBuffer' }); return r ? new Uint8Array(r) : null; },
    async setBytes(k, bytes) { await st.set(k, bytes); },
    async del(k) { await st.delete(k); },
  };
}

let _store;
export async function store() {
  if (!_store) _store = process.env.HE_LOCAL_STORE ? fileStore(process.env.HE_LOCAL_STORE) : await blobsStore();
  return _store;
}

export async function leer(clave, porDefecto = null) {
  const r = await (await store()).getJSON(clave);
  return r ? r.data : (typeof porDefecto === 'function' ? porDefecto() : porDefecto);
}

/**
 * Lee-modifica-escribe con reintentos. `fn(actual)` recibe una copia del documento (o el valor por defecto)
 * y devuelve el documento nuevo. Si lanza HttpError, se aborta sin escribir.
 */
export async function actualizar(clave, fn, porDefecto = null) {
  const st = await store();
  for (let intento = 0; intento < 10; intento++) {
    const r = await st.getJSON(clave);
    const actual = r ? structuredClone(r.data) : (typeof porDefecto === 'function' ? porDefecto() : structuredClone(porDefecto));
    const nuevo = await fn(actual);
    if (nuevo === undefined) return actual;
    const w = await st.setJSON(clave, nuevo, r ? { onlyIfMatch: r.etag } : { onlyIfNew: true });
    if (w.modified) return nuevo;
    await new Promise((res) => setTimeout(res, 30 + Math.random() * 120 * (intento + 1)));
  }
  throw new HttpError(409, 'Otro usuario modificó la información al mismo tiempo. Intente de nuevo.');
}
