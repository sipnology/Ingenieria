import test from 'node:test';
import assert from 'node:assert/strict';
import { feriadosOficiales, cargaPorSemana, horasEstaSemana, horasEnSemana, cumplimiento, diasSinActualizar } from '../src/logic.js';
import { correoRecordatorio } from '../src/correos.js';

const base = { estatus: 'En curso', avance: 0, horasEstimadas: 40, responsableEmail: 'a@x', fechaInicio: null };

test('feriados oficiales: los lunes que se recorren caen en lunes', () => {
  assert.deepEqual(feriadosOficiales(2026), ['2026-01-01', '2026-02-02', '2026-03-16', '2026-05-01', '2026-09-16', '2026-11-16', '2026-12-25']);
  assert.deepEqual(feriadosOficiales(2027), ['2027-01-01', '2027-02-01', '2027-03-15', '2027-05-01', '2027-09-16', '2027-11-15', '2027-12-25']);
});

test('carga prevista: reparte entre semanas y suma las horas pendientes', () => {
  const hoy = '2026-12-29'; // martes
  const a = { ...base, fechaCompromiso: '2027-01-15' };
  const h = [0, 1, 2, 3].map((n) => horasEnSemana(a, hoy, n));
  assert.equal(h[0], horasEstaSemana(a, hoy));
  assert.equal(Math.round(h.reduce((x, y) => x + y, 0)), 40);
  assert.equal(h[3], 0);
  const futura = { ...base, fechaInicio: '2027-01-05', fechaCompromiso: '2027-01-15' };
  assert.deepEqual([0, 1, 2, 3].map((n) => horasEnSemana(futura, hoy, n)), [0, 20, 20, 0]);
  const [p] = cargaPorSemana([a, futura], [{ email: 'a@x', nombre: 'A', activo: true, rol: 'Ingeniero', capacidadHoras: 30 }, { email: 'd@x', nombre: 'D', activo: true, rol: 'Director' }], hoy);
  assert.equal(p.semanas.length, 4);
  assert.ok(p.semanas[1].porcentaje > 1);
});

test('cumplimiento y días sin actualizar', () => {
  assert.deepEqual(cumplimiento([]), { total: 0, aTiempo: 0, porcentaje: null });
  assert.equal(cumplimiento([{ estatus: 'Completada', fechaCompletada: '2026-12-01', fechaCompromiso: '2026-12-01' }, { estatus: 'Completada', fechaCompletada: '2026-12-03', fechaCompromiso: '2026-12-01' }]).porcentaje, 50);
  const a = { ...base, ultimaActualizacion: '2026-12-24T18:00:00Z' };
  assert.equal(diasSinActualizar(a, '2026-12-29'), 3);
  assert.equal(diasSinActualizar(a, '2026-12-29', ['2026-12-25']), 2);
});

test('el recordatorio escapa el texto y liga a la actividad', () => {
  const { asunto, html } = correoRecordatorio({ actividad: { id: 7, titulo: 'A <b>', cliente: 'C', proyecto: '', fechaCompromiso: '2026-12-31', avance: 10 }, de: 'F', mensaje: '<script>', appUrl: 'https://x/y/' });
  assert.match(asunto, /F te pide un avance/);
  assert.ok(html.includes('https://x/y/#/actividad/7') && html.includes('&lt;script&gt;') && !html.includes('<script>'));
});

import { modosDebidos, evaluarAlertas } from '../src/logic.js';
import { tarjetaTeams, correo } from '../avisos/mensajes.mjs';
import { semillaDemo } from '../src/demo-data.js';

test('horario automático: decide por hora local y recupera el resumen si no salió el lunes', () => {
  const m = (hoy, hora, o = {}) => modosDebidos({ hoy, hora, ...o });
  assert.deepEqual(m('2026-12-28', 7), ['semanal', 'eventos']);
  assert.deepEqual(m('2026-12-28', 9), ['semanal', 'diario']);
  assert.deepEqual(m('2026-12-29', 13), ['semanal', 'diario', 'mediodia']);
  assert.deepEqual(m('2026-12-29', 13, { enviados: new Set(['resumen:2026-W53|a@x']) }), ['diario', 'mediodia']);
  assert.deepEqual(m('2026-12-29', 6), []);
  assert.deepEqual(m('2026-12-29', 22), []);
  assert.deepEqual(m('2026-12-27', 10), []); // domingo
  assert.deepEqual(m('2027-02-01', 10, { feriados: ['2027-02-01'] }), []); // lunes feriado: sale el martes
  assert.deepEqual(m('2027-02-02', 8, { feriados: ['2027-02-01'] }), ['semanal', 'eventos']);
});

test('resumen semanal: correo y Teams llevan el tablero, sin pasar el límite de Teams', () => {
  const hoy = '2026-12-29', d = semillaDemo(hoy);
  const avisos = evaluarAlertas({ hoy, modo: 'semanal', actividades: d.actividades, equipo: d.equipo, solicitudes: d.solicitudes, config: {} });
  const dir = avisos.find((a) => a.tipoResumen === 'director'), ing = avisos.find((a) => a.tipoResumen === 'personal');
  assert.equal(dir.canal, 'ambos');
  for (const a of [dir, ing]) {
    const c = JSON.stringify(tarjetaTeams(a, 'https://x/y/', hoy));
    assert.ok(c.length < 25000, `tarjeta de ${c.length}`);
    assert.ok(!c.includes('undefined') && !c.includes('NaN') && c.includes('Abiertas'));
    const h = correo(a, 'https://x/y/', hoy).html;
    assert.ok(!h.includes('undefined') && !h.includes('NaN'));
  }
  const h = correo(dir, 'https://x/y/', hoy).html;
  for (const x of ['Requieren tu acción', 'Vencidas', 'Próximos 7 días', 'Carga de la semana', 'Esperando a otras áreas', '#/autorizar/501']) assert.ok(h.includes(x), x);
  // Cada ingeniero solo lo suyo
  assert.ok(ing.resumen.mias.every((a) => a.responsableEmail === ing.destinatario.email));
});
