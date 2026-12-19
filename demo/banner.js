globalThis.__DEMO_ENV__ = {};
globalThis.__DemoResponse = class {
  constructor(cuerpo, init = {}) {
    this.cuerpo = cuerpo; this.status = init.status ?? 200;
    const m = new Map(); for (const [k, v] of Object.entries(init.headers || {})) m.set(k.toLowerCase(), String(v));
    this.headers = { get: (k) => (m.has(k.toLowerCase()) ? m.get(k.toLowerCase()) : null), forEach: (fn) => m.forEach((v, k) => fn(v, k)) };
  }
};
