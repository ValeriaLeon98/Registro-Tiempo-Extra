// Resumen diario por correo: todos los días a las 07:00 hora de Costa Rica (13:00 UTC).
import { enviarResumenDiario } from '../lib/correo.mjs';

export default async () => {
  const r = await enviarResumenDiario(process.env.URL || '');
  console.log('Resumen diario:', JSON.stringify(r));
  return new Response('ok');
};

export const config = { schedule: '0 13 * * *' };
