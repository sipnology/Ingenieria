// Actividades de todo el equipo: filtros + vista de tablero (columnas por estatus) o lista.
import { AREAS } from '../schema.js';
import { estaAbierta, accionPendiente, sumarDias, finSemana, inicioSemana, diaSemana, diasSinActualizar, esHabil } from '../logic.js';
import { esc, pillEstado, etqArea, textoFecha, situacion, enRiesgo } from '../ui.js';
import { avanceRapido, descargarCsv } from './comun.js';

const SITUACIONES = [
  ['abiertas', 'Abiertas'],
  ['vencidas', 'Vencidas'],
  ['riesgo', 'En riesgo'],
  ['accion', 'Requieren acción'],
  ['estaSemana', 'Vencen esta semana'],
  ['semana', 'Vencen en 7 días'],
  ['quietas', 'Sin actualizar (5+ días)'],
  ['cerradas', 'Cerradas (30 días)'],
  ['todas', 'Todas'],
];

const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function filtrar(estado) {
  const f = estado.filtros;
  const { hoy } = estado;
  const q = norm(f.texto);
  const hace30 = sumarDias(hoy, -30);
  const feriados = estado.datos.config?.diasFeriados || [];
  const folio = /^#?(\d+)$/.exec(q);
  return estado.datos.actividades.filter((a) => {
    if (f.area && a.area !== f.area) return false;
    if (f.responsable && a.responsableEmail !== f.responsable && !a.colaboradores.includes(f.responsable)) return false;
    if (f.cliente && a.cliente !== f.cliente) return false;
    if (f.categoria && a.categoria !== f.categoria) return false;
    if (folio && a.id === Number(folio[1])) return true;
    if (q && !norm(`${a.titulo} ${a.cliente} ${a.proyecto} ${a.categoria} ${a.responsableNombre} ${a.accionDetalle}`).includes(q)) return false;
    switch (f.situacion) {
      case 'abiertas': return estaAbierta(a);
      case 'vencidas': return situacion(a, hoy).clave === 'vencida';
      case 'riesgo': return enRiesgo(a, hoy);
      case 'accion': return accionPendiente(a);
      case 'estaSemana': return estaAbierta(a) && a.fechaCompromiso && a.fechaCompromiso >= hoy && a.fechaCompromiso <= finSemana(hoy);
      case 'quietas': return diasSinActualizar(a, hoy, feriados, estado.tz) >= 5;
      case 'semana': return estaAbierta(a) && a.fechaCompromiso && a.fechaCompromiso <= sumarDias(hoy, 7);
      case 'cerradas': return !estaAbierta(a) && (a.fechaCompletada || a.fechaCompromiso || '') >= hace30;
      default: return true;
    }
  }).sort((a, b) => (a.fechaCompromiso || '9999').localeCompare(b.fechaCompromiso || '9999'));
}

function tarjeta(a, estado) {
  const { hoy } = estado;
  const quieta = diasSinActualizar(a, hoy, estado.datos.config?.diasFeriados, estado.tz);
  const movible = estaAbierta(a) && (a.responsableEmail === estado.usuario.email || a.colaboradores.includes(estado.usuario.email));
  const s = situacion(a, hoy);
  const alerta = s.clave === 'vencida' || enRiesgo(a, hoy) || accionPendiente(a);
  const accion = accionPendiente(a) ? `<div class="tact__accion">Espera a: ${esc(a.accionDe)} · ${esc(a.accionDetalle)}</div>` : '';
  const respondida = a.requiereAccion && a.accionResuelta ? `<div class="tact__meta">Respuesta de ${esc(a.accionDe)} recibida</div>` : '';
  return `<a class="tact ${alerta ? 'tact--alerta' : ''}" href="#/actividad/${a.id}" data-id="${a.id}" draggable="${movible}">
    <div class="fila-meta">${etqArea(a.area)}${pillEstado(a, hoy)}${a.prioridad === 'Alta' ? '<span class="etq etq--prio-alta">Alta</span>' : ''}</div>
    <h3>${esc(a.titulo)}</h3>
    <div class="tact__meta">${esc(a.categoria)}</div>
    <div class="tact__meta">${esc([a.cliente, a.proyecto].filter(Boolean).join(' · ') || 'Sin cliente')}${a.horasEstimadas ? ` · ${a.horasEstimadas} h` : ''}${estaAbierta(a) ? ` · ${Math.round(a.avance)}%` : ''}</div>
    ${estaAbierta(a) && a.avance > 0 ? `<div class="progreso" aria-hidden="true"><div style="width:${Math.min(100, a.avance)}%"></div></div>` : ''}
    ${accion}${respondida}${quieta >= 5 ? `<div class="tact__meta">${quieta} días hábiles sin actualizar</div>` : ''}
    <div class="tact__pie"><span>${esc(a.responsableNombre || '—')}${a.colaboradores.length ? ` +${a.colaboradores.length}` : ''}</span><span>${textoFecha(a, hoy)}</span></div>
  </a>`;
}

function kanban(lista, estado) {
  const columnas = [
    ['Sin iniciar', (a) => a.estatus === 'Sin iniciar', 'Sin iniciar'],
    ['En curso', (a) => a.estatus === 'En curso', 'En curso'],
    ['En espera / bloqueada', (a) => a.estatus === 'En espera' || a.estatus === 'Bloqueada', 'En espera'],
    ['Cerradas', (a) => !estaAbierta(a), 'Completada'],
  ];
  return `<div class="kanban">${columnas.map(([titulo, pred, destino]) => {
    const items = lista.filter(pred);
    if (titulo === 'Cerradas' && !items.length) return '';
    return `<section class="columna" aria-label="${esc(titulo)}" data-destino="${esc(destino)}">
      <div class="columna__cab"><h2>${esc(titulo)}</h2><span>${items.length}</span></div>
      ${items.length ? items.map((a) => tarjeta(a, estado)).join('') : '<p class="vacio">Nada aquí.</p>'}
    </section>`;
  }).join('')}</div>`;
}

function lista(items, hoy) {
  if (!items.length) return '<p class="vacio">No hay actividades con estos filtros.</p>';
  return `<div class="tarjeta" style="padding:0;overflow:hidden"><div class="tabla-caja"><table class="tabla">
    <thead><tr><th scope="col">Actividad</th><th scope="col">Área</th><th scope="col">Cliente / proyecto</th><th scope="col">Responsable</th><th scope="col">Compromiso</th><th scope="col">Avance</th><th scope="col">Estado</th><th scope="col">Espera a</th></tr></thead>
    <tbody>${items.map((a) => `<tr>
      <td><a href="#/actividad/${a.id}">${esc(a.titulo)}</a><br><span class="tarjeta__nota">${esc(a.categoria)}</span></td>
      <td>${etqArea(a.area)}</td><td>${esc(a.cliente || '—')}<br><span class="tarjeta__nota">${esc(a.proyecto)}</span></td><td>${esc(a.responsableNombre || '—')}</td>
      <td>${textoFecha(a, hoy)}</td><td>${Math.round(a.avance)}%</td><td>${pillEstado(a, hoy)}</td>
      <td>${accionPendiente(a) ? `<b>${esc(a.accionDe)}</b>` : '—'}</td></tr>`).join('')}</tbody></table></div></div>`;
}

/** Mes completo por fecha compromiso. */
function calendario(items, estado) {
  const { hoy } = estado;
  const mes = estado.mesCalendario || hoy.slice(0, 7);
  const [y, m] = mes.split('-').map(Number);
  const primero = `${mes}-01`;
  const ultimo = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const nombre = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const porDia = new Map();
  for (const a of items) if (a.fechaCompromiso) porDia.set(a.fechaCompromiso, [...(porDia.get(a.fechaCompromiso) || []), a]);
  let celdas = '';
  for (let d = inicioSemana(primero); d <= finSemana(ultimo); d = sumarDias(d, 1)) {
    const l = porDia.get(d) || [];
    celdas += `<div class="dia${d.slice(0, 7) === mes ? '' : ' dia--fuera'}${d === hoy ? ' dia--hoy' : ''}${esHabil(d, estado.datos.config?.diasFeriados) ? '' : ' dia--inhabil'}${l.length ? '' : ' dia--vacio'}">
      <span class="dia__n">${Number(d.slice(8))}<i>${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][diaSemana(d)]}</i></span>${l.map((a) => `<a class="ev ev--${!estaAbierta(a) ? 'cerrada' : situacion(a, hoy).clave === 'vencida' ? 'vencida' : enRiesgo(a, hoy) ? 'riesgo' : 'bien'}" href="#/actividad/${a.id}" title="${esc(`${a.titulo} · ${a.responsableNombre}`)}">${esc(a.titulo)}<small>${esc(a.responsableNombre)}</small></a>`).join('')}</div>`;
  }
  const sinFecha = items.filter((a) => !a.fechaCompromiso).length;
  return `<div class="tarjeta"><div class="tarjeta__cab"><h2>${esc(nombre[0].toUpperCase() + nombre.slice(1))}</h2><div class="acciones"><button type="button" class="btn" data-mes="-1" aria-label="Mes anterior">‹</button><button type="button" class="btn" data-mes="0">Hoy</button><button type="button" class="btn" data-mes="1" aria-label="Mes siguiente">›</button></div></div>
    <div class="mes"><div class="mes__cab">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((x) => `<span>${x}</span>`).join('')}</div>${celdas}</div>${sinFecha ? `<p class="tarjeta__nota" style="margin:0">${sinFecha} sin fecha compromiso no aparece${sinFecha === 1 ? '' : 'n'} aquí.</p>` : ''}</div>`;
}

export async function vistaActividades(ctx) {
  const { estado, main } = ctx;
  const f = estado.filtros;
  // El director no registra actividades: solo aparece si alguna quedó a su nombre
  const conActividades = new Set(estado.datos.actividades.map((a) => a.responsableEmail));
  const personas = [...new Map(estado.datos.equipo.filter((p) => p.activo && (p.rol !== 'Director' || conActividades.has(p.email))).map((p) => [p.email, p.nombre])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const clientes = [...new Set(estado.datos.actividades.map((a) => a.cliente).filter(Boolean))].sort();
  const categorias = [...new Set(estado.datos.actividades.filter((a) => !f.area || a.area === f.area).map((a) => a.categoria).filter(Boolean))].sort();
  const opt = (v, t, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`;

  main.innerHTML = `
    <div class="encabezado">
      <div class="encabezado__txt"><h1>Actividades</h1>
        <p class="sub">Todos ven todo; cada quien actualiza lo suyo.</p></div>
      <div class="acciones"><button type="button" class="btn" data-csv>Descargar CSV</button>${estado.esDirector ? '' : '<a class="btn btn--primario" href="#/nueva">+ Nueva actividad</a>'}</div>
    </div>
    <form class="filtros" role="search" data-filtros>
      <div class="campo campo--ancho"><label for="f-q">Buscar</label><input id="f-q" name="texto" type="search" value="${esc(f.texto)}" placeholder="Actividad, número, cliente, proyecto o persona"></div>
      <div class="campo"><label for="f-sit">Mostrar</label><select id="f-sit" name="situacion">${SITUACIONES.map(([v, t]) => opt(v, t, f.situacion)).join('')}</select></div>
      <button type="button" class="btn solo-tel" data-mas-filtros aria-expanded="false">Más filtros</button>
      <div class="campo mas"><label for="f-area">Área</label><select id="f-area" name="area">${opt('', 'Todas', f.area)}${AREAS.map((x) => opt(x, x, f.area)).join('')}</select></div>
      <div class="campo mas"><label for="f-resp">Persona</label><select id="f-resp" name="responsable">${opt('', 'Todas', f.responsable)}${personas.map(([e, n]) => opt(e, n, f.responsable)).join('')}</select></div>
      <div class="campo mas"><label for="f-cat">Categoría</label><select id="f-cat" name="categoria">${opt('', 'Todas', f.categoria)}${categorias.map((c) => opt(c, c, f.categoria)).join('')}</select></div>
      <div class="campo mas"><label for="f-cli">Cliente</label><select id="f-cli" name="cliente">${opt('', 'Todos', f.cliente)}${clientes.map((c) => opt(c, c, f.cliente)).join('')}</select></div>
      <div class="segmentado" role="group" aria-label="Vista">
        <button type="button" data-vista="tablero" aria-pressed="${f.vista === 'tablero'}">Tablero</button>
        <button type="button" data-vista="lista" aria-pressed="${f.vista === 'lista'}">Lista</button>
        <button type="button" data-vista="calendario" aria-pressed="${f.vista === 'calendario'}">Calendario</button>
      </div>
      ${estado.esDirector ? '' : `<button type="button" class="chip" data-mias aria-pressed="${f.responsable === estado.usuario.email}">Solo las mías</button>`}
    </form>
    <p class="tarjeta__nota" style="margin:0" data-conteo aria-live="polite"></p>
    <div data-resultados></div>`;

  const res = main.querySelector('[data-resultados]');
  const conteo = main.querySelector('[data-conteo]');
  const pintar = () => {
    const items = filtrar(estado);
    conteo.textContent = `${items.length} actividad${items.length === 1 ? '' : 'es'}`;
    res.innerHTML = f.vista === 'lista' ? lista(items, estado.hoy) : f.vista === 'calendario' ? calendario(items, estado) : (items.length ? kanban(items, estado) : '<p class="vacio">No hay actividades con estos filtros.</p>');
  };
  const form = main.querySelector('[data-filtros]');
  form.addEventListener('input', () => {
    Object.assign(f, { texto: form.texto.value, situacion: form.situacion.value, area: form.area.value, responsable: form.responsable.value, cliente: form.cliente.value, categoria: form.categoria.value });
    pintar();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  main.querySelector('[data-csv]').addEventListener('click', () => descargarCsv(filtrar(estado), `actividades-ingenieria-${estado.hoy}.csv`));
  res.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mes]');
    if (!b) return;
    const [y, m] = (estado.mesCalendario || estado.hoy.slice(0, 7)).split('-').map(Number);
    estado.mesCalendario = b.dataset.mes === '0' ? null : new Date(Date.UTC(y, m - 1 + Number(b.dataset.mes), 1)).toISOString().slice(0, 7);
    pintar();
  });
  // Arrastrar una tarjeta propia a otra columna abre "Registrar avance" con el estatus ya elegido
  let arrastrada = null;
  res.addEventListener('dragstart', (e) => { const t = e.target.closest('.tact[draggable="true"]'); arrastrada = t ? Number(t.dataset.id) : null; t?.classList.add('tact--mueve'); });
  res.addEventListener('dragend', () => { arrastrada = null; for (const x of res.querySelectorAll('.tact--mueve, .columna--sobre')) x.classList.remove('tact--mueve', 'columna--sobre'); });
  res.addEventListener('dragover', (e) => { const c = e.target.closest('.columna'); if (!c || !arrastrada) return; e.preventDefault(); for (const x of res.querySelectorAll('.columna')) x.classList.toggle('columna--sobre', x === c); });
  res.addEventListener('drop', async (e) => {
    const c = e.target.closest('.columna');
    const a = estado.datos.actividades.find((x) => x.id === arrastrada);
    if (!c || !a) return;
    e.preventDefault();
    if (e.target.closest(`[data-id="${a.id}"]`) || c.querySelector(`[data-id="${a.id}"]`)) return;
    if (await avanceRapido(ctx, a, c.dataset.destino)) { await ctx.recargar(); ctx.refrescar(); }
  });
  form.addEventListener('click', (e) => {
    const mas = e.target.closest('[data-mas-filtros]');
    if (mas) { mas.setAttribute('aria-expanded', String(form.classList.toggle('filtros--todos'))); return; }
    if (e.target.closest('[data-mias]')) { form.responsable.value = f.responsable === estado.usuario.email ? '' : estado.usuario.email; f.responsable = form.responsable.value; form.querySelector('[data-mias]').setAttribute('aria-pressed', String(!!f.responsable)); pintar(); return; }
    const b = e.target.closest('[data-vista]');
    if (!b) return;
    f.vista = b.dataset.vista;
    for (const x of form.querySelectorAll('[data-vista]')) x.setAttribute('aria-pressed', String(x === b));
    pintar();
  });
  pintar();
}

