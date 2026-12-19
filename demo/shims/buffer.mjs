// Buffer para el navegador (paquete "buffer") con soporte de 'base64url', que usa auth.mjs.
import { Buffer as B } from 'buffer';
const from = B.from.bind(B);
B.from = (v, enc, ...r) => (typeof v === 'string' && enc === 'base64url'
  ? from(v.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
  : from(v, enc, ...r));
const aTexto = B.prototype.toString;
B.prototype.toString = function (enc, ...r) {
  if (enc === 'base64url') return aTexto.call(this, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return aTexto.call(this, enc, ...r);
};
export { B as Buffer };
