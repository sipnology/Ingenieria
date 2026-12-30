// Motor de avisos. El proceso automático vive en Power Automate (flujo «Seguimiento Ingenieria - Motor de avisos», generado
// de este mismo código con powerautomate/construir.py). Aquí queda el respaldo: si lleva más de una hora sin correr,
// la plataforma envía lo pendiente cuando el director la abre. avisos/enviar-avisos.mjs sirve para correrlo a mano en GitHub.
// Las llaves de la lista Notificaciones evitan que un aviso salga dos veces.
import { LISTAS } from './schema.js';
import {
  evaluarAlertas, modosDebidos, actividadDeItem, integranteDeItem, configuracionEfectiva, solicitudDeItem,
  categoriaDeItem, clienteDeItem, proyectoDeItem, camposDeSolicitud, camposDeAviso, fechaLocal,
} from './logic.js';
import { tarjetaTeams, correo } from './mensajes.js';

export const MAX_AVISOS = 200;
export const MINUTOS_RESPALDO = 60;

export const horaLocal = (tz, d = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));

const valorDe = (cfg, clave) => {
  const i = cfg.find((x) => x.fields.Title === clave);
  if (!i) return { id: null, valor: null };
  try { return { id: i.id, valor: JSON.parse(i.fields.Valor || 'null') }; } catch { return { id: i.id, valor: null }; }
};

export async function cargarDatos(sp, tz) {
  const desde = new Date(Date.now() - 60 * 86400000).toISOString();
  const [acts, eq, cats, clis, pros, sols, cfg, notif] = await Promise.all([
    sp.items(LISTAS.actividades), sp.items(LISTAS.equipo), sp.items(LISTAS.categorias), sp.items(LISTAS.clientes),
    sp.items(LISTAS.proyectos), sp.items(LISTAS.solicitudes), sp.items(LISTAS.configuracion),
    sp.items(LISTAS.notificaciones, { filtro: `fields/Enviado ge '${desde}'` }),
  ]);
  const guardada = {};
  for (const i of cfg) { try { guardada[i.fields.Title] = JSON.parse(i.fields.Valor || 'null'); } catch { /* se ignora */ } }
  const actividades = acts.map((i) => actividadDeItem(i, tz));
  // Nombres al día desde los catálogos (por ID)
  const mapa = (l, f) => new Map(l.map(f).map((x) => [x.id, x.nombre]));
  const cat = mapa(cats, categoriaDeItem), cli = mapa(clis, clienteDeItem), pro = mapa(pros, proyectoDeItem);
  for (const a of actividades) {
    if (cat.has(a.categoriaId)) a.categoria = cat.get(a.categoriaId);
    if (cli.has(a.clienteId)) a.cliente = cli.get(a.clienteId);
    if (pro.has(a.proyectoId)) a.proyecto = pro.get(a.proyectoId);
  }
  const corrida = valorDe(cfg, 'ultimaCorrida');
  return {
    actividades,
    equipo: eq.map(integranteDeItem),
    solicitudes: sols.map((i) => solicitudDeItem(i, tz)),
    config: configuracionEfectiva(guardada),
    enviados: new Set(notif.map((i) => i.fields.Title)),
    idCorrida: corrida.id,
    corridaAnterior: corrida.valor,
  };
}

/** Avisos que tocan ahora y que no se han mandado. */
export function avisosPendientes(datos, { modo, hoy, hora }) {
  const modos = modo === 'auto' ? modosDebidos({ hoy, hora, feriados: datos.config.diasFeriados, enviados: datos.enviados }) : [modo];
  const avisos = [];
  for (const m of modos) {
    for (const a of evaluarAlertas({ hoy, ...datos, modo: m })) {
      if (datos.enviados.has(a.llave)) continue;
      datos.enviados.add(a.llave);
      avisos.push(a);
    }
  }
  return { modos, avisos };
}

/** Deja los avisos en la cola (el flujo de Power Automate los entrega) y registra la corrida. */
export async function enviarAvisos(sp, avisos, datos, { appUrl, hoy, origen, log = console }) {
  let fallidos = 0;
  const lote = avisos.slice(0, MAX_AVISOS);
  for (const aviso of lote) {
    const canales = aviso.canal === 'ambos' ? ['teams', 'correo'] : [aviso.canal];
    try {
      const { asunto, html } = correo(aviso, appUrl, hoy);
      await sp.crear(LISTAS.notificaciones, camposDeAviso({
        llave: aviso.llave, regla: aviso.regla, actividadId: aviso.actividad?.id ?? null, destinatario: aviso.destinatario.email,
        asunto, html, tarjeta: canales.includes('teams') ? tarjetaTeams(aviso, appUrl, hoy) : null,
        enviarTeams: canales.includes('teams'), enviarCorreo: canales.includes('correo'),
      }));
      if (aviso.regla === 'solicitudFecha') await sp.actualizar(LISTAS.solicitudes, aviso.solicitud.id, camposDeSolicitud({ correoEnviado: true }));
      log.log(`  ✓ ${aviso.regla} → ${aviso.destinatario.email} (${canales.join('+')})`);
    } catch (e) {
      fallidos++;
      log.error(`  ✗ ${aviso.regla} → ${aviso.destinatario.email}: ${e.message}`);
    }
  }
  const enviados = lote.length - fallidos;
  // Marca de vida: `cuando` = última revisión de cualquiera; `auto` = última del proceso automático (para avisar si se detiene)
  const cuando = new Date().toISOString();
  const corrida = { cuando, avisos: enviados, fallidos, origen, auto: origen === 'plataforma' ? datos.corridaAnterior?.auto || datos.corridaAnterior?.cuando || null : cuando };
  try {
    const f = { Title: 'ultimaCorrida', Valor: JSON.stringify(corrida) };
    if (datos.idCorrida) await sp.actualizar(LISTAS.configuracion, datos.idCorrida, f);
    else await sp.crear(LISTAS.configuracion, f);
  } catch (e) { log.warn(`No se pudo registrar la corrida: ${e.message}`); }
  return { enviados, fallidos, corrida };
}

/** ¿Toca que la plataforma cubra al proceso automático? Solo en horario hábil y si nadie ha revisado en la última hora. */
export function tocaRespaldo({ ultima, hoy, hora, feriados = [], ahora = Date.now() }) {
  if (!modosDebidos({ hoy, hora, feriados }).length) return false;
  const t = Date.parse(ultima?.cuando || '');
  return !(ahora - t < MINUTOS_RESPALDO * 60000);
}

/**
 * Corrida de respaldo desde el navegador del director. Antes de enviar aparta el turno en Configuracion y confirma
 * que sigue siendo suyo: así dos pestañas o equipos abiertos no mandan lo mismo.
 */
export async function correrRespaldo(sp, { tz, appUrl, espera = 3000, log = console }) {
  const hoy = fechaLocal(new Date(), tz), hora = horaLocal(tz);
  const leer = async () => sp.items(LISTAS.configuracion);
  let cfg = await leer();
  const feriados = valorDe(cfg, 'diasFeriados').valor || [];
  if (!tocaRespaldo({ ultima: valorDe(cfg, 'ultimaCorrida').valor, hoy, hora, feriados })) return null;
  const turno = valorDe(cfg, 'turnoRespaldo');
  if (Date.now() - Date.parse(turno.valor?.cuando || '') < 5 * 60000) return null; // otra pestaña lo está haciendo
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const f = { Title: 'turnoRespaldo', Valor: JSON.stringify({ id, cuando: new Date().toISOString() }) };
  if (turno.id) await sp.actualizar(LISTAS.configuracion, turno.id, f);
  else await sp.crear(LISTAS.configuracion, f);
  await new Promise((r) => setTimeout(r, espera));
  cfg = await leer();
  if (valorDe(cfg, 'turnoRespaldo').valor?.id !== id) return null;
  if (!tocaRespaldo({ ultima: valorDe(cfg, 'ultimaCorrida').valor, hoy, hora, feriados })) return null;
  const datos = await cargarDatos(sp, tz);
  const { avisos } = avisosPendientes(datos, { modo: 'auto', hoy, hora });
  return enviarAvisos(sp, avisos, datos, { appUrl, hoy, origen: 'plataforma', log });
}
