// Utilidades de interfaz: escape de HTML, pastillas, avisos y diálogos.
import { situacion as situacionDe, enRiesgo as enRiesgoDe, fechaCorta, textoDiasHabiles } from './logic.js';

// Los feriados configurados en Alertas valen para toda la pantalla, igual que en los avisos.
let FERIADOS = [];
export const fijarFeriados = (l) => { FERIADOS = l || []; };
export const situacion = (a, hoy) => situacionDe(a, hoy, FERIADOS);
export const enRiesgo = (a, hoy) => enRiesgoDe(a, hoy, FERIADOS);

const TRAZOS = {
  tablero: '<path d="M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z"/>', actividades: '<path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5"/>',
  nueva: '<path d="M12 5v14M5 12h14"/>', indicadores: '<path d="M4 20V4M4 20h16M8 16v-5M12 16V8M16 16v-7"/>', catalogos: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  equipo: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M16 5a3 3 0 010 6M18 14c2 1 3 3 3 6"/>', alertas: '<path d="M6 17V11a6 6 0 0112 0v6l2 2H4zM10 21h4"/>',
  portal: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>', tema: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  actualizar: '<path d="M20 12a8 8 0 01-14 5l-2-2M4 19v-4h4M4 12a8 8 0 0114-5l2 2M20 5v4h-4"/>', mas: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>', volver: '<path d="M15 6l-6 6 6 6"/>', salir: '<path d="M9 4H4v16h5M15 8l4 4-4 4M19 12H9"/>',
};
export const icono = (k) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${TRAZOS[k]}</svg>`;

export async function copiar(texto, listo) {
  try { await navigator.clipboard.writeText(texto); toast(listo); } catch { window.prompt('Copia el texto:', texto); }
}

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function iniciales(nombre = '') {
  const partes = nombre.replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')).toUpperCase() || '·';
}

export function claveArea(area = '') {
  return area.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function etqArea(area) {
  return area ? `<span class="etq etq--${claveArea(area)}">${esc(area)}</span>` : '';
}

/** Pastilla de estado: combina el estatus capturado con la situación de la fecha. */
export function pillEstado(a, hoy) {
  if (a.estatus === 'Completada') return '<span class="pill pill--completada">Completada</span>';
  if (a.estatus === 'Cancelada') return '<span class="pill pill--cancelada">Cancelada</span>';
  const s = situacion(a, hoy);
  if (s.clave === 'vencida') return `<span class="pill pill--vencida" title="Días hábiles de atraso: no cuentan fines de semana ni feriados">Vencida · ${textoDiasHabiles(s.dias)}</span>`;
  if (a.estatus === 'Bloqueada') return '<span class="pill pill--bloqueada">Bloqueada</span>';
  if (a.estatus === 'En espera') return '<span class="pill pill--espera">En espera</span>';
  if (enRiesgo(a, hoy)) return '<span class="pill pill--riesgo">En riesgo</span>';
  if (a.estatus === 'Sin iniciar') return '<span class="pill pill--sin">Sin iniciar</span>';
  return `<span class="pill pill--curso">En curso · ${Math.round(a.avance)}%</span>`;
}

export function textoFecha(a, hoy) {
  const s = situacion(a, hoy);
  if (s.clave === 'vencida') return `<span class="txt-vencida">${esc(fechaCorta(a.fechaCompromiso))}</span>`;
  if (s.clave === 'hoy') return '<b>Hoy</b>';
  return esc(fechaCorta(a.fechaCompromiso));
}

export function fechaHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' });
}

let contenedorToasts = null;
export function toast(mensaje, { error = false, ms = 3800 } = {}) {
  if (!contenedorToasts) {
    contenedorToasts = document.createElement('div');
    contenedorToasts.className = 'toasts';
    contenedorToasts.setAttribute('role', 'status');
    contenedorToasts.setAttribute('aria-live', 'polite');
    document.body.append(contenedorToasts);
  }
  const t = document.createElement('div');
  t.className = `toast${error ? ' toast--error' : ''}`;
  t.textContent = mensaje;
  contenedorToasts.append(t);
  setTimeout(() => t.remove(), error ? ms * 2 : ms);
}

/**
 * Abre un diálogo con un formulario. `alEnviar(form)` puede ser async; si lanza error se muestra
 * y el diálogo sigue abierto. Regresa una promesa que se resuelve al cerrar.
 */
export function dialogo({ titulo, cuerpo, enviar = 'Guardar', alEnviar, alAbrir }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    d.innerHTML = `<form class="modal__int" method="dialog" novalidate>
      <h2>${esc(titulo)}</h2>
      ${cuerpo}
      <div class="aviso aviso--error" data-error hidden></div>
      <div class="acciones acciones--fin">
        <button type="button" class="btn" data-cancelar>Cancelar</button>
        <button type="submit" class="btn btn--oscuro">${esc(enviar)}</button>
      </div>
    </form>`;
    document.body.append(d);
    const form = d.querySelector('form');
    const cerrar = (valor) => { d.close(); d.remove(); resolve(valor); };
    d.querySelector('[data-cancelar]').addEventListener('click', () => cerrar(false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); cerrar(false); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const boton = form.querySelector('[type="submit"]');
      const caja = form.querySelector('[data-error]');
      boton.disabled = true;
      caja.hidden = true;
      try {
        await alEnviar?.(form);
        cerrar(true);
      } catch (err) {
        caja.textContent = mensajeError(err);
        caja.hidden = false;
        boton.disabled = false;
      }
    });
    d.showModal();
    alAbrir?.(form);
    form.querySelector('textarea, input, select')?.focus();
  });
}

export function mensajeError(err) {
  if (!err) return 'Ocurrió un error.';
  if (err.validacion) return err.message;
  if (err.status === 403) return 'No tienes permiso para esta operación en SharePoint. Pide al dueño del sitio que te agregue como miembro.';
  if (err.status === 404) return 'No se encontró el elemento (puede que alguien lo haya borrado).';
  if (err.status === 412 || err.status === 409) return 'Alguien más modificó este elemento al mismo tiempo. Recarga e intenta de nuevo.';
  if (err.name === 'TypeError') return 'No hay conexión con Microsoft 365. Revisa tu red e intenta de nuevo.';
  return err.message || 'Ocurrió un error.';
}

export function errorValidacion(mensaje) {
  const e = new Error(mensaje);
  e.validacion = true;
  return e;
}
