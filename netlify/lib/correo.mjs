// Resumen diario por correo de registros pendientes (SMTP configurable por variables de entorno).
import { obtenerUsuarios } from './auth.mjs';
import { obtenerCortes, cargarVarios, hoyCR, obtenerConfig, alertasCruzadas, obtenerColaboradores } from './datos.mjs';

export function correoConfigurado() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

async function enviar({ para, asunto, html, texto }) {
  const nodemailer = (await import('nodemailer')).default;
  const t = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT || 587) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: para, subject: asunto, html, text: texto });
}

const escH = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function construirResumenes(baseUrl) {
  const [usuarios, cortes, config, colaboradores] = await Promise.all([obtenerUsuarios(), obtenerCortes(), obtenerConfig(), obtenerColaboradores()]);
  const ids = [null, ...cortes.filter((c) => c.estado === 'abierto').map((c) => c.id)];
  const regs = await cargarVarios(ids);
  const alertas = alertasCruzadas(regs, config, cortes, hoyCR(), colaboradores);
  const pendientes = regs.filter((r) => r.estado === 'pendiente');
  const hoy = hoyCR();
  const salida = [];
  for (const u of usuarios.lista.filter((x) => x.activo)) {
    const visibles = pendientes.filter((r) => u.rol === 'admin' || (u.grupos || []).includes(r.grupo) || (u.grupos || []).includes(r.turno));
    if (!visibles.length) continue;
    const porGrupo = {};
    for (const r of visibles) {
      const g = (porGrupo[r.grupo] ||= { n: 0, extras: 0, rojas: 0, masAntiguo: r.fecha });
      g.n++; g.extras += r.calc.extras; if (r.fecha < g.masAntiguo) g.masAntiguo = r.fecha;
      if ([...(r.calc.alertas || []), ...(alertas.get(r.id) || [])].some((a) => a.nivel === 'rojo')) g.rojas++;
    }
    const filas = Object.entries(porGrupo).sort().map(([g, d]) => `<tr><td>${escH(g)}</td><td style="text-align:right">${d.n}</td><td style="text-align:right">${d.extras.toFixed(2)}</td><td>${d.masAntiguo}</td><td style="text-align:right;color:${d.rojas ? '#c00' : '#333'}">${d.rojas}</td></tr>`).join('');
    const total = visibles.length;
    const html = `<div style="font-family:Arial,sans-serif;color:#1d2b4a">
      <h2 style="color:#c8102e;margin:0 0 8px">Control de Horas Extra — Ópticas Jiménez</h2>
      <p>Hola ${escH(u.nombre)}, al ${hoy} hay <b>${total}</b> solicitud(es) de horas extra en validación${u.rol === 'admin' ? '' : ' en sus grupos'}.</p>
      <table cellpadding="6" style="border-collapse:collapse;border:1px solid #ccd" border="1">
        <tr style="background:#1d2b4a;color:#fff"><th>Grupo</th><th>En validación</th><th>Horas extra</th><th>Más antiguo</th><th>Alertas rojas</th></tr>${filas}
      </table>
      <p><a href="${escH(baseUrl)}/panel.html" style="background:#c8102e;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">Abrir panel</a></p>
      <p style="font-size:12px;color:#667">Mensaje automático diario. No responda este correo.</p></div>`;
    const texto = `Hay ${total} solicitud(es) en validación. ` + Object.entries(porGrupo).map(([g, d]) => `${g}: ${d.n}`).join(', ') + `. Panel: ${baseUrl}/panel.html`;
    salida.push({ para: u.email, nombre: u.nombre, asunto: `Horas extra: ${total} solicitud(es) en validación — ${hoy}`, html, texto, total });
  }
  return salida;
}

export async function enviarResumenDiario(baseUrl, { soloPara = null } = {}) {
  const resumenes = (await construirResumenes(baseUrl)).filter((r) => !soloPara || r.para === soloPara);
  if (!correoConfigurado()) return { enviados: 0, configurado: false, resumenes: resumenes.map(({ para, total }) => ({ para, total })) };
  let enviados = 0; const errores = [];
  for (const r of resumenes) {
    try { await enviar(r); enviados++; } catch (e) { errores.push(`${r.para}: ${e.message}`); }
  }
  return { enviados, configurado: true, errores, resumenes: resumenes.map(({ para, total }) => ({ para, total })) };
}
