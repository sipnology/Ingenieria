// Respaldo de avisos desde la plataforma, con SharePoint en memoria (sin red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correrRespaldo, tocaRespaldo } from '../src/motor.js';
import { LISTAS } from '../src/schema.js';

const TZ = 'America/Mexico_City';
const director = { id: '1', fields: { Title: 'Dir', Email: 'dir@x.mx', Rol: 'Director', Activo: true } };
function spMemoria(cfg = []) {
  const l = Object.fromEntries(Object.values(LISTAS).map((n) => [n, []]));
  l[LISTAS.equipo].push(director);
  let n = 100;
  for (const [k, v] of cfg) l[LISTAS.configuracion].push({ id: String(++n), fields: { Title: k, Valor: JSON.stringify(v) } });
  return { l,
    items: async (x) => structuredClone(l[x]),
    crear: async (x, fields) => { const i = { id: String(++n), fields: { ...fields } }; l[x].push(i); return i; },
    actualizar: async (x, id, f) => Object.assign(l[x].find((i) => i.id === id).fields, f) };
}
const callado = { log() {}, warn() {}, error() {} };
const enHora = async (iso, fn) => {
  const R = Date; const t = R.parse(iso), t0 = R.now();
  globalThis.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(t + R.now() - t0); } static now() { return t + R.now() - t0; } };
  try { return await fn(); } finally { globalThis.Date = R; }
};
const opc = { tz: TZ, appUrl: 'https://x/y/', espera: 30, log: callado };

test('toca solo en horario hábil y tras una hora sin corridas', () => {
  const ahora = Date.parse('2026-12-30T19:00:00Z');
  const b = { hoy: '2026-12-30', hora: 13, ahora };
  assert.equal(tocaRespaldo({ ...b, ultima: { cuando: '2026-12-30T18:30:00Z' } }), false);
  assert.equal(tocaRespaldo({ ...b, ultima: { cuando: '2026-12-30T17:30:00Z' } }), true);
  assert.equal(tocaRespaldo({ ...b, ultima: null }), true);
  assert.equal(tocaRespaldo({ ...b, hora: 22, ultima: null }), false);
  assert.equal(tocaRespaldo({ ...b, hoy: '2027-01-02', ultima: null }), false);
});
test('envía lo pendiente, registra el origen y no repite', () => enHora('2026-12-30T19:00:00Z', async () => {
  const sp = spMemoria([['ultimaCorrida', { cuando: '2026-12-25T19:32:00Z' }]]);
  const r = await correrRespaldo(sp, opc);
  assert.equal(r.fallidos, 0);
  assert.equal(r.enviados, 1); // resumen semanal del director
  assert.equal(r.corrida.origen, 'plataforma');
  assert.equal(r.corrida.auto, '2026-12-25T19:32:00Z'); // sigue visible que el proceso automático está detenido
  assert.equal(await correrRespaldo(sp, opc), null);
  assert.equal(sp.l[LISTAS.notificaciones].length, 1);
}));
test('dos pestañas a la vez: solo una envía', () => enHora('2026-12-30T19:00:00Z', async () => {
  const sp = spMemoria([['ultimaCorrida', { cuando: '2026-12-25T19:32:00Z' }], ['turnoRespaldo', { id: 'viejo', cuando: '2026-12-25T00:00:00Z' }]]);
  const r = await Promise.all([correrRespaldo(sp, opc), correrRespaldo(sp, opc)]);
  assert.equal(r.filter(Boolean).length, 1);
  assert.equal(sp.l[LISTAS.notificaciones].length, 1);
}));
