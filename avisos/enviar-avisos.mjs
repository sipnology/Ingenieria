#!/usr/bin/env node
// Motor de avisos. Lo corre GitHub Actions (ver .github/workflows/avisos.yml).
//
//   node avisos/enviar-avisos.mjs --modo=auto|eventos|mediodia|diario|semanal [--simular] [--demo]
//
//   auto       lo que usa el horario programado: decide por la hora local qué toca y qué quedó pendiente
//   --simular  evalúa y muestra los avisos sin enviarlos ni registrarlos
//   --demo     usa los datos de ejemplo (no se conecta a Microsoft 365); implica --simular
//
// Variables de entorno (en GitHub: Settings → Secrets and variables → Actions):
//   AVISOS_TENANT_ID, AVISOS_CLIENT_ID   app "Seguimiento Ingeniería (avisos)" con credencial federada
//   SP_HOSTNAME, SP_RUTA                 sitio de SharePoint (p. ej. sipnology.sharepoint.com, /sites/Ingenieria)
//   APP_URL                              URL de la app en GitHub Pages
//
// El motor no envía nada directamente: deja cada aviso en la lista Notificaciones (cola) y un flujo de
// Power Automate con conectores estándar lo entrega por Teams y correo. Solo necesita Sites.Selected.

import { crearGraph } from '../src/graph.js';
import { crearSharePoint } from '../src/sharepoint.js';
import { fechaLocal, configuracionEfectiva, MODOS } from '../src/logic.js';
import { cargarDatos, avisosPendientes, enviarAvisos, horaLocal, MAX_AVISOS } from '../src/motor.js';
import { semillaDemo } from '../src/demo-data.js';
import { crearProveedorToken } from './token.mjs';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const MODO = args.modo || 'diario';
const DEMO = !!args.demo;
const SIMULAR = DEMO || !!args.simular;
const TZ = 'America/Mexico_City';
const env = (k, requerido = true) => {
  const v = process.env[k];
  if (requerido && !v) throw new Error(`Falta la variable de entorno ${k}`);
  return v;
};

if (!MODOS.includes(MODO)) {
  console.error(`Modo inválido "${MODO}". Usa ${MODOS.join(', ')}.`);
  process.exit(2);
}

async function principal() {
  const hoy = fechaLocal(new Date(), TZ);
  let datos, sp, graph;
  if (DEMO) {
    const sd = semillaDemo(hoy);
    datos = { actividades: sd.actividades, equipo: sd.equipo, solicitudes: sd.solicitudes.map((x) => ({ ...x, correoEnviado: false })), config: configuracionEfectiva(sd.config), enviados: new Set() };
  } else {
    graph = crearGraph(crearProveedorToken({ tenantId: env('AVISOS_TENANT_ID'), clientId: env('AVISOS_CLIENT_ID') }));
    sp = crearSharePoint(graph, { hostname: env('SP_HOSTNAME'), ruta: env('SP_RUTA') });
    datos = await cargarDatos(sp, TZ);
  }

  const hora = horaLocal(TZ);
  const { modos, avisos } = avisosPendientes(datos, { modo: MODO, hoy, hora });
  console.log(`[${new Date().toISOString()}] modo=${MODO}${MODO === 'auto' ? `(${modos.join('+') || 'fuera de horario'})` : ''} hoy=${hoy} hora=${hora} actividades=${datos.actividades.length} avisos=${avisos.length}${SIMULAR ? ' (simulación)' : ''}`);
  if (avisos.length > MAX_AVISOS) console.warn(`Hay ${avisos.length} avisos; solo se envían ${MAX_AVISOS} en esta corrida.`);

  if (SIMULAR) {
    for (const a of avisos) console.log(`  · ${a.regla.padEnd(24)} ${a.canal.padEnd(7)} → ${a.destinatario.email.padEnd(40)} ${a.asunto}`);
    return 0;
  }

  const { enviados, fallidos } = await enviarAvisos(sp, avisos, datos, { appUrl: env('APP_URL'), hoy, origen: 'github' });
  console.log(`Listo: ${enviados} avisos en la cola, ${fallidos} con error.`);
  return fallidos ? 1 : 0;
}

principal().then((codigo) => process.exit(codigo)).catch((e) => {
  console.error(`Error: ${e.message}`);
  if (e.status === 403) console.error('Revisa que la app de avisos tenga permiso "write" sobre el sitio (Sites.Selected).');
  process.exit(1);
});
