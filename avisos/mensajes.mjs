// Contenido de los avisos: tarjeta adaptable para Teams y correo HTML.
import { fechaLarga, fechaCorta, situacion, enRiesgo, textoDiasHabiles } from '../src/logic.js';
import { correoAutorizacion, enlaceAutorizar } from '../src/correos.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enlace = (base, a, aviso) => (aviso?.regla === 'solicitudFecha' ? enlaceAutorizar(base, aviso.solicitud.id) : a ? `${base}#/actividad/${a.id}` : base);

function hechos(aviso) {
  const a = aviso.actividad;
  if (aviso.regla === 'sobrecarga') {
    const p = aviso.persona;
    return [['Persona', p.nombre], ['Horas esta semana', `${p.horas} h`], ['Capacidad', `${p.capacidad} h`], ['Actividades abiertas', String(p.abiertas)]];
  }
  if (!a) return [];
  const f = [['Actividad', a.titulo], ['Cliente / proyecto', [a.cliente, a.proyecto].filter(Boolean).join(' · ') || '—'], ['Categoría', a.categoria || '—'],
    ['Responsable', a.responsableNombre || '—'], ['Compromiso', fechaLarga(a.fechaCompromiso)], ['Avance', `${Math.round(a.avance)}%`]];
  if (aviso.solicitud) {
    const s = aviso.solicitud;
    f.push(['Fecha propuesta', fechaLarga(s.fechaPropuesta)], ['Justificación', s.justificacion]);
    if (s.comentario) f.push(['Comentario del director', s.comentario]);
  }
  if (aviso.regla === 'accionDirector') {
    f.push(['Necesita', a.accionDetalle]);
    if (a.accionFecha) f.push(['Para', fechaLarga(a.accionFecha)]);
  }
  if (aviso.regla === 'accionRespondida') f.push(['Respuesta', a.accionRespuesta]);
  return f;
}

function textoAccion(aviso) {
  switch (aviso.regla) {
    case 'accionDirector': return 'Responder';
    case 'accionRespondida': return 'Ver respuesta';
    case 'porVencer': case 'vencida': case 'sinActualizar': return aviso.destinatario?.paraDirector ? 'Ver actividad' : 'Actualizar avance';
    case 'solicitudFecha': return 'Autorizar';
    case 'resumenSemanal': return 'Abrir el tablero';
    default: return 'Abrir en la plataforma';
  }
}

/** Estado en una palabra, igual que en el tablero. */
function estadoDe(a, hoy) {
  const s = situacion(a, hoy);
  if (s.clave === 'vencida') return `Vencida · ${textoDiasHabiles(s.dias)}`;
  if (['Bloqueada', 'En espera'].includes(a.estatus)) return a.estatus;
  if (enRiesgo(a, hoy)) return 'En riesgo';
  return a.estatus === 'Sin iniciar' ? 'Sin iniciar' : `En curso · ${Math.round(a.avance)}%`;
}

/* ───────── Resumen semanal en Teams: el tablero en una tarjeta ───────── */
const t = (text, extra = {}) => ({ type: 'TextBlock', text: String(text), wrap: true, spacing: 'Small', ...extra });
const md = (v) => String(v ?? '').replace(/[\[\]*_`]/g, ' ').replace(/\s+/g, ' ').trim();
const cifras = (pares) => ({ type: 'ColumnSet', columns: pares.map(([n, etq, color]) => ({ type: 'Column', width: 'stretch', items: [t(n, { size: 'ExtraLarge', weight: 'Bolder', color: color || 'Default', spacing: 'None' }), t(etq, { size: 'Small', isSubtle: true, spacing: 'None' })] })) });
const seccion = (titulo, renglones, tope, appUrl) => (renglones.length ? [t(titulo, { weight: 'Bolder', separator: true, spacing: 'Medium' }), ...renglones.slice(0, tope).map((x) => t(x)),
  ...(renglones.length > tope ? [t(`[Ver ${renglones.length - tope} más en la plataforma](${appUrl}#/actividades)`, { isSubtle: true })] : [])] : []);

function cuerpoResumen(aviso, appUrl, hoy) {
  const r = aviso.resumen;
  const liga = (a) => `[${md(a.titulo)}](${enlace(appUrl, a)})`;
  if (aviso.tipoResumen === 'director') {
    const k = r.kpi;
    return [
      cifras([[k.abiertas, 'Abiertas'], [k.vencidas, 'Vencidas', k.vencidas ? 'Attention' : 'Good'], [k.venceSemana, 'Vencen esta semana']]),
      cifras([[k.requierenDirector + r.solicitudes.length, 'Requieren tu acción', k.requierenDirector + r.solicitudes.length ? 'Warning' : 'Default'], [k.esperandoAreas, 'Esperan a otras áreas'], [r.completadasSemanaPasada, 'Completadas la semana pasada', 'Good']]),
      ...seccion('Requieren tu acción', [...r.solicitudes.map((x) => `[Cambio de fecha](${enlaceAutorizar(appUrl, x.id)}): ${md(x.actividad.titulo)}, ${fechaCorta(x.fechaActual)} → ${fechaCorta(x.fechaPropuesta)}`), ...r.director.map((a) => `${liga(a)}: ${md(a.accionDetalle)} (${md(a.responsableNombre)})`)], 5, appUrl),
      ...seccion('Vencidas', r.vencidas.map((a) => `${liga(a)} · ${md(a.responsableNombre)} · ${textoDiasHabiles(situacion(a, hoy).dias)}`), 6, appUrl),
      ...seccion('Próximos 7 días', r.proximas.map((a) => `${fechaCorta(a.fechaCompromiso)} · ${liga(a)} · ${md(a.responsableNombre)} · ${estadoDe(a, hoy)}`), 6, appUrl),
      ...seccion('Carga de la semana', r.carga.map((c) => `${md(c.nombre)}: **${c.horas} h** de ${c.capacidad} h${c.sobrecarga ? ' · Sobrecarga' : ''}`), 12, appUrl),
    ];
  }
  return [
    cifras([[r.mias.length, 'Abiertas'], [r.vencidas, 'Vencidas', r.vencidas ? 'Attention' : 'Good'], [r.semana, 'Vencen esta semana'], [`${r.carga?.horas ?? 0} h`, `de ${r.carga?.capacidad ?? 40} h`, r.carga?.sobrecarga ? 'Attention' : 'Default']]),
    ...seccion('Tus actividades', r.mias.map((a) => `${fechaCorta(a.fechaCompromiso)} · ${liga(a)} · ${estadoDe(a, hoy)}`), 8, appUrl),
  ];
}

export function tarjetaTeams(aviso, appUrl, hoy) {
  const color = ['vencida', 'sobrecarga'].includes(aviso.regla) || aviso.solicitud?.estatus === 'Rechazada' ? 'Attention' : 'Accent';
  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: 'Seguimiento Ingeniería', size: 'Small', isSubtle: true },
      { type: 'TextBlock', text: aviso.etiqueta, weight: 'Bolder', size: 'Small', color },
      { type: 'TextBlock', text: aviso.asunto, weight: 'Bolder', size: 'Medium', wrap: true },
      ...(aviso.tipoResumen ? cuerpoResumen(aviso, appUrl, hoy) : [{ type: 'FactSet', facts: hechos(aviso).map(([title, value]) => ({ title, value: String(value ?? '—') })) }]),
    ],
    actions: [{ type: 'Action.OpenUrl', title: textoAccion(aviso), url: enlace(appUrl, aviso.actividad, aviso) }],
  };
}

function marco(titulo, contenido, appUrl, etiqueta) {
  return `<!doctype html><html lang="es"><body style="margin:0;background:#FBF8F4;font-family:Segoe UI,Arial,sans-serif;color:#211A18">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FBF8F4"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E8DFD7;border-radius:12px">
    <tr><td style="background:#211A18;color:#FBF8F4;padding:14px 24px;border-radius:12px 12px 0 0;font-weight:700">Sipnology <span style="color:#D9CFC7;font-weight:400">· Seguimiento Ingeniería</span></td></tr>
    <tr><td style="padding:24px">
      <div style="font-size:12px;font-weight:700;letter-spacing:.1em;color:#A9391E">${esc(etiqueta)}</div>
      <h1 style="margin:6px 0 16px;font-size:20px;line-height:1.3">${esc(titulo)}</h1>
      ${contenido}
      <p style="margin:24px 0 0"><a href="${esc(appUrl)}" style="display:inline-block;background:#F2682A;color:#211A18;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">Abrir la plataforma</a></p>
    </td></tr>
    <tr><td style="padding:12px 24px;border-top:1px solid #E8DFD7;color:#695B55;font-size:12px">Aviso automático. Las reglas de aviso las configura el director en la plataforma.</td></tr>
  </table></td></tr></table></body></html>`;
}

function tablaHechos(filas) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;border-collapse:collapse">${filas.map(([t, v]) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#695B55;white-space:nowrap;vertical-align:top">${esc(t)}</td><td style="padding:6px 0;font-weight:600">${esc(v)}</td></tr>`).join('')}</table>`;
}

const h2 = (texto) => `<h2 style="font-size:16px;margin:22px 0 8px">${esc(texto)}</h2>`;

function tarjetasKpi(l) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px"><tr>${l.map(([n, etq, alerta], i) => `${i ? '<td width="8"></td>' : ''}<td width="${Math.floor(100 / l.length)}%" valign="top" style="background:${alerta ? '#FDE9DF' : '#F6EFE9'};border-radius:8px;padding:10px 12px"><div style="font-size:24px;font-weight:700;line-height:1.2;color:${alerta ? '#7C281A' : '#211A18'}">${esc(n)}</div><div style="font-size:12px;color:#695B55">${esc(etq)}</div></td>`).join('')}</tr></table>`;
}

/** Barras hechas con tablas: Outlook no muestra otra cosa de forma confiable. */
function tablaCarga(carga, previsto = []) {
  if (!carga.length) return '<p style="color:#695B55;font-size:14px;margin:0">Sin actividades con horas estimadas.</p>';
  const sig = (email) => previsto.find((p) => p.email === email)?.semanas.slice(1) || [];
  return `<table cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;border-collapse:collapse">
    <tr style="background:#1B3A5C;color:#fff;text-align:left"><th style="padding:8px">Persona</th><th style="padding:8px">Esta semana</th><th style="padding:8px" width="28%"></th>${(previsto[0]?.semanas.slice(1) || []).map((x) => `<th style="padding:8px;white-space:nowrap">${esc(fechaCorta(x.lunes))}</th>`).join('')}</tr>
    ${carga.map((c) => { const p = Math.min(100, Math.round(c.porcentaje * 100)); const color = c.sobrecarga ? '#A9391E' : c.porcentaje >= 0.85 ? '#D98324' : '#1B8F59';
      return `<tr><td style="padding:8px;font-weight:600">${esc(c.nombre)}</td><td style="padding:8px;white-space:nowrap${c.sobrecarga ? ';color:#7C281A;font-weight:700' : ''}">${c.horas} de ${c.capacidad} h</td><td style="padding:8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${p ? `<td width="${p}%" height="8" bgcolor="${color}" style="font-size:0;line-height:0">&nbsp;</td>` : ''}${p < 100 ? `<td height="8" bgcolor="#EFE8E1" style="font-size:0;line-height:0">&nbsp;</td>` : ''}</tr></table></td>${sig(c.email).map((x) => `<td style="padding:8px;${x.porcentaje > 1 ? 'color:#7C281A;font-weight:700' : ''}">${Math.round(x.horas)} h</td>`).join('')}</tr>`; }).join('')}</table>`;
}

function tablaActividades(lista, hoy, appUrl, conResponsable, vacio = 'Nada por aquí.') {
  if (!lista.length) return `<p style="color:#695B55;font-size:14px;margin:0">${esc(vacio)}</p>`;
  return `<table cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;border-collapse:collapse">
    <tr style="background:#1B3A5C;color:#fff;text-align:left"><th style="padding:8px">Actividad</th>${conResponsable ? '<th style="padding:8px">Responsable</th>' : ''}<th style="padding:8px">Compromiso</th><th style="padding:8px">Estado</th></tr>
    ${lista.map((a, i) => {
      const venc = situacion(a, hoy).clave === 'vencida';
      return `<tr style="background:${i % 2 ? '#F2F5F7' : '#fff'}"><td style="padding:8px"><a href="${esc(enlace(appUrl, a))}" style="color:#211A18;font-weight:600">${esc(a.titulo)}</a></td>
        ${conResponsable ? `<td style="padding:8px">${esc(a.responsableNombre)}</td>` : ''}
        <td style="padding:8px;${venc ? 'color:#7C281A;font-weight:700' : ''}">${esc(fechaCorta(a.fechaCompromiso))}</td><td style="padding:8px;${venc ? 'color:#7C281A;font-weight:700' : ''}">${esc(estadoDe(a, hoy))}</td></tr>`;
    }).join('')}</table>`;
}

export function correo(aviso, appUrl, hoy) {
  if (aviso.regla === 'solicitudFecha') return correoAutorizacion({ actividad: aviso.actividad, solicitud: aviso.solicitud, appUrl });
  let contenido;
  if (aviso.tipoResumen === 'director') {
    const { kpi, carga, previsto, proximas, vencidas, director, completadasSemanaPasada, solicitudes = [] } = aviso.resumen;
    const accion = kpi.requierenDirector + solicitudes.length;
    const areas = Object.entries(kpi.otrasAreas || {});
    contenido = `${tarjetasKpi([[kpi.abiertas, 'Abiertas'], [kpi.vencidas, 'Vencidas', kpi.vencidas], [kpi.venceSemana, 'Vencen esta semana']])}
      ${tarjetasKpi([[accion, 'Requieren tu acción', accion], [kpi.esperandoAreas, 'Esperan a otras áreas'], [completadasSemanaPasada, 'Completadas la semana pasada']])}
    ${accion ? `${h2('Requieren tu acción')}<ul style="font-size:14px;padding-left:18px;margin:0">${solicitudes.map((x) => `<li style="margin-bottom:6px"><a href="${esc(enlaceAutorizar(appUrl, x.id))}" style="color:#A9391E;font-weight:600">Autorizar cambio de fecha</a> · ${esc(x.actividad.titulo)} · ${esc(x.solicitanteNombre)}: ${esc(fechaCorta(x.fechaActual))} → ${esc(fechaCorta(x.fechaPropuesta))}</li>`).join('')}${director.map((a) => `<li style="margin-bottom:6px"><a href="${esc(enlace(appUrl, a))}" style="color:#A9391E;font-weight:600">${esc(a.accionDetalle || a.titulo)}</a> · ${esc(a.responsableNombre)}, ${esc(a.titulo)}</li>`).join('')}</ul>` : ''}
    ${h2('Vencidas')}${tablaActividades(vencidas, hoy, appUrl, true, 'Todo al corriente.')}
    ${h2('Próximos 7 días')}${tablaActividades(proximas, hoy, appUrl, true, 'No hay fechas compromiso en los próximos 7 días.')}
    ${h2('Carga de la semana')}${tablaCarga(carga, previsto)}
    ${areas.length ? `${h2('Esperando a otras áreas')}<ul style="font-size:14px;padding-left:18px;margin:0">${areas.flatMap(([x, l]) => l.map((a) => `<li style="margin-bottom:6px"><b>${esc(x)}</b> · ${esc(a.accionDetalle || a.titulo)} · ${esc(a.responsableNombre)}</li>`)).join('')}</ul>` : ''}`;
  } else if (aviso.tipoResumen === 'personal') {
    const { mias, carga, vencidas, semana } = aviso.resumen;
    contenido = `${tarjetasKpi([[mias.length, 'Abiertas'], [vencidas, 'Vencidas', vencidas], [semana, 'Vencen esta semana'], [`${carga?.horas ?? 0} h`, `de ${carga?.capacidad ?? 40} h`, carga?.sobrecarga]])}
      <p style="font-size:14px">Si algo cambió, actualízalo para que el equipo lo vea.</p>
      ${tablaActividades(mias, hoy, appUrl, false)}`;
  } else {
    contenido = tablaHechos(hechos(aviso))
      + (aviso.actividad ? `<p style="margin:16px 0 0"><a href="${esc(enlace(appUrl, aviso.actividad, aviso))}" style="color:#A9391E;font-weight:700">${esc(textoAccion(aviso))} →</a></p>` : '');
  }
  return { asunto: aviso.asunto, html: marco(aviso.asunto, contenido, appUrl, aviso.etiqueta) };
}
