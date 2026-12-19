// Módulos de servidor que no existen en el navegador (no se usan en la página de prueba).
const noDisponible = () => { throw new Error('No disponible en la página de prueba.'); };
export const promises = {};
export const getStore = noDisponible;
export const createTransport = noDisponible;
export default { join: noDisponible, createTransport: noDisponible };
