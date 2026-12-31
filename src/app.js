// Punto de entrada: sesión, carga de datos, barra de navegación y enrutador por hash.
import { CONFIG, esDemo } from './config.js';
import { fechaLocal, esLaPersona } from './logic.js';
import { crearGraph } from './graph.js';
import { crearSharePoint } from './sharepoint.js';
import { repoSharePoint, repoDemo } from './data.js';
import { esc, iniciales, toast, mensajeError, icono, fijarFeriados } from './ui.js';
import { accionPendiente, situacion } from './logic.js';
import { vistaTablero } from './vistas/tablero.js';
import { vistaActividades } from './vistas/actividades.js';
import { vistaFormulario } from './vistas/formulario.js';
import { vistaDetalle } from './vistas/detalle.js';
import { vistaAlertas } from './vistas/alertas.js';
import { vistaEquipo } from './vistas/equipo.js';
import { vistaConfiguracion } from './vistas/configuracion.js';
import { vistaCatalogos } from './vistas/catalogos.js';
import { vistaIndicadores } from './vistas/indicadores.js';
import { vistaAutorizar } from './vistas/autorizar.js';

const raiz = document.getElementById('app');
const estado = {
  usuario: null, yo: null, rol: 'Invitado', esDirector: false, esAdmin: false, administra: false, registra: true, demo: false,
  datos: null, hoy: fechaLocal(new Date(), CONFIG.zonaHoraria), tz: CONFIG.zonaHoraria,
  filtros: { texto: '', area: '', responsable: '', cliente: '', categoria: '', situacion: 'abiertas', vista: 'tablero' },
  areaTablero: '', modoTablero: null, errorCarga: null, sucio: false, cargadoEn: 0,
};
let repo = null;
let main = null;

/** Pruebas y registros del diagnóstico compartido (portal/diagnostico.js). Lo ven los directores y los administradores de las plataformas. */
let tokenGraph = null;
const diagnostico = () => ({
  sitio: CONFIG.sitio.ruta, token: () => tokenGraph(), ve: estado.administra || undefined,
  pruebas: [
    { n: 'Actividades y equipo', f: async () => { if (estado.errorCarga) throw new Error('No se pudieron leer las listas de SharePoint.'); return `${estado.datos.actividades.length} actividades y ${estado.datos.equipo.length} personas leídas.`; } },
    { n: 'Revisión automática de avisos', f: async () => {
      const c = estado.datos.config?.ultimaCorrida; if (!c?.cuando) return ['av', 'Todavía no hay ninguna revisión registrada.'];
      const min = Math.round((Date.now() - new Date(c.cuando)) / 6e4), h = new Date().getHours(), d = new Date().getDay(), habil = d > 0 && d < 6 && h >= 8 && h < 21;
      const t = `Última: ${new Date(c.cuando).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}.`;
      return habil && min > 60 ? ['mal', `${t} Lleva más de una hora detenida. Revisa en Power Automate «Seguimiento Ingenieria - Motor de avisos».`] : t;
    } },
  ],
});

/** Respaldo de los avisos: con el director dentro, la plataforma manda lo pendiente si el proceso automático lleva más de una hora sin correr. */
async function respaldarAvisos() {
  if (estado.demo || !estado.esDirector || estado.errorCarga) return;
  try {
    const r = await repo.respaldoAvisos();
    if (!r) return;
    if (estado.datos.config) estado.datos.config.ultimaCorrida = r.corrida;
    if (r.enviados) toast(r.enviados === 1 ? 'Se envió 1 aviso pendiente' : `Se enviaron ${r.enviados} avisos pendientes`);
  } catch (e) { console.warn('Respaldo de avisos:', e); }
}

const RUTAS = {
  '': vistaTablero,
  actividades: vistaActividades,
  nueva: vistaFormulario,
  editar: vistaFormulario,
  duplicar: vistaFormulario,
  actividad: vistaDetalle,
  alertas: vistaAlertas,
  equipo: vistaEquipo,
  configuracion: vistaConfiguracion,
  catalogos: vistaCatalogos,
  indicadores: vistaIndicadores,
  autorizar: vistaAutorizar,
};
const SOLO_ADMINISTRA = new Set(['alertas', 'equipo']);
// Catálogos: todo el equipo (clientes y oportunidades); categorías y bajas, director y líderes
const DEL_EQUIPO = new Set(['catalogos']);

function navegar(hash) {
  if (location.hash === hash) enrutar();
  else location.hash = hash;
}

/** Los nombres vienen del catálogo (por ID): si se renombra una categoría o cliente, se ve al instante. */
function normalizarNombres(d) {
  const mapa = (l) => new Map(l.map((x) => [x.id, x.nombre]));
  const cat = mapa(d.categorias), cli = mapa(d.clientes), pro = mapa(d.proyectos);
  for (const a of d.actividades) {
    if (a.categoriaId && cat.has(a.categoriaId)) a.categoria = cat.get(a.categoriaId);
    if (a.clienteId && cli.has(a.clienteId)) a.cliente = cli.get(a.clienteId);
    if (a.proyectoId && pro.has(a.proyectoId)) a.proyecto = pro.get(a.proyectoId);
  }
}

async function recargar() {
  estado.hoy = fechaLocal(new Date(), estado.tz);
  try {
    estado.datos = await repo.cargar();
    estado.errorCarga = null;
    normalizarNombres(estado.datos);
    fijarFeriados(estado.datos.config?.diasFeriados);
    estado.cargadoEn = Date.now();
  } catch (e) {
    estado.datos = { actividades: [], equipo: [], categorias: [], clientes: [], proyectos: [], solicitudes: [], config: null };
    estado.errorCarga = e;
  }
  const cuenta = estado.usuario.upn || estado.usuario.email;
  estado.yo = estado.datos.equipo.find((p) => esLaPersona(p, cuenta)) || null;
  // El correo de la lista Equipo es el que identifica al dueño de las actividades
  if (estado.yo?.email) estado.usuario.email = estado.yo.email;
  // Administrar la plataforma y ser director son cosas distintas: el director (lista Equipo) atiende peticiones y recibe avisos;
  // el administrador (lista Accesos) entra a Equipo, Alertas y Catálogos, y no recibe nada
  if (!estado.demo) {
    const l = await repo.administradores().catch((e) => { console.warn('administradores', e); return null; });
    estado.usuario.admin = !!l?.some((p) => p.email === String(cuenta).toLowerCase());
  }
  const esAdmin = !!estado.usuario.admin;
  estado.esAdmin = esAdmin; // solo ellos cambian la lista Equipo; SharePoint lo hace cumplir
  estado.rol = estado.yo?.rol || (esAdmin ? 'Administrador' : 'Invitado');
  estado.esDirector = estado.rol === 'Director';
  estado.administra = estado.esDirector || esAdmin;
  estado.registra = !estado.esDirector && !(esAdmin && !estado.yo);
}

/** Lo que espera a quien entró: peticiones y autorizaciones para el director; vencidas propias para los demás. */
function pendientes() {
  const D = estado.datos;
  if (estado.esDirector) return D.actividades.filter((a) => accionPendiente(a) && a.accionDe === 'Director').length + D.solicitudes.filter((s) => s.estatus === 'Pendiente').length;
  return D.actividades.filter((a) => a.responsableEmail === estado.usuario.email && situacion(a, estado.hoy).clave === 'vencida').length;
}

async function actualizar(silencioso = false) {
  const b = raiz.querySelector('[data-actualizar]');
  if (b) b.disabled = true;
  await recargar();
  dibujarMarco();
  await enrutar();
  if (!silencioso && !estado.errorCarga) toast('Datos actualizados');
}

function dibujarMarco() {
  const u = estado.usuario;
  const n = pendientes();
  const enl = (r, ico, t, num = 0) => `<a href="#/${r}" data-ruta="${r}">${icono(ico)}<span>${t}</span>${num ? `<em title="${estado.esDirector ? 'Requieren tu acción' : 'Tus actividades vencidas'}">${num}</em>` : ''}</a>`;
  const marca = '<img src="assets/logo.png" alt=""><div><b>SIPNOLOGY</b><small>INGENIERÍA</small></div>';
  const perfil = estado.yo ? `${estado.rol}${estado.yo.area ? ` · ${estado.yo.area}` : ''}` : estado.administra ? 'Administrador' : 'Fuera de la lista Equipo';
  raiz.innerHTML = `
    <a class="oculto-visual" href="#contenido">Saltar al contenido</a>
    <aside class="lado"><div class="marca">${marca}</div>
      <nav class="nav" aria-label="Principal">
        ${enl('', 'tablero', 'Tablero', n)}${enl('actividades', 'actividades', 'Actividades')}${!estado.registra ? '' : enl('nueva', 'nueva', 'Nueva actividad')}
        <span class="nav__gr">Consulta</span>${enl('indicadores', 'indicadores', 'Indicadores')}${estado.yo || estado.administra ? enl('catalogos', 'catalogos', 'Catálogos') : ''}
        ${estado.administra ? `<span class="nav__gr">Administración</span>${enl('equipo', 'equipo', 'Equipo')}${enl('alertas', 'alertas', 'Alertas')}` : ''}
      </nav>
      <a class="lado__portal" href="/portal/">${icono('portal')}Ir al portal</a>
    </aside>
    <div class="velo" data-menu></div>
    <header class="barra"><span class="barra__marca"><img src="assets/logo.png" alt="Sipnology"></span>
      <button type="button" class="ib" data-actualizar aria-label="Actualizar datos" title="Actualizar datos">${icono('actualizar')}</button>
      <button type="button" class="ib" data-tema aria-label="Cambiar tema claro u oscuro" title="Cambiar tema claro u oscuro">${icono('tema')}</button>
      <div class="usuario"><span class="avatar" aria-hidden="true">${esc(iniciales(u.nombre))}</span>
        <span class="usuario__datos"><b>${esc(u.nombre)}</b><small>${esc(perfil)}</small></span></div>
      ${estado.demo ? '' : '<button type="button" class="btn" data-salir>Salir</button>'}
    </header>
    <div class="cuerpo">${estado.demo ? `<div class="banner-demo"><span>Modo demostración: datos de ejemplo que viven solo en esta pestaña.</span>
      <span>Ver como: <a href="?demo=director">Director</a> · <a href="?demo=ingeniero">Ingeniero</a></span></div>` : ''}
      <main class="contenido" id="contenido" tabindex="-1"></main></div>
    <nav class="abajo" aria-label="Principal"><a href="#/" data-ruta="">${icono('tablero')}Tablero</a><a href="#/actividades" data-ruta="actividades">${icono('actividades')}Actividades</a>
      ${!estado.registra ? `<a href="#/indicadores" data-ruta="indicadores">${icono('indicadores')}Indicadores</a>` : `<a href="#/nueva" data-ruta="nueva">${icono('nueva')}Nueva</a>`}<button type="button" data-menu>${icono('mas')}Más</button></nav>`;
  main = raiz.querySelector('main');
  if (!estado.demo) (window.SIPV = window.SIPV || []).push({ app: 'ingenieria', cuenta: u.upn || u.email, nombre: u.nombre, rol: estado.rol, jefe: estado.administra || estado.rol === 'Líder', el: raiz.querySelector('.usuario'), oculta: [raiz.querySelector('[data-salir]')], salir: () => raiz.querySelector('[data-salir]').click(), diag: diagnostico() });
  raiz.querySelector('[data-salir]')?.addEventListener('click', async () => (await import('./auth.js')).cerrarSesion());
  raiz.querySelector('[data-actualizar]').addEventListener('click', () => {
    if (estado.sucio && !window.confirm('Tienes cambios sin guardar. ¿Actualizar de todos modos?')) return;
    estado.sucio = false;
    actualizar();
  });
  raiz.querySelector('[data-tema]').addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem('sip_ing_tema', t); } catch { /* sin almacenamiento: solo esta visita */ }
  });
  for (const b of raiz.querySelectorAll('[data-menu]')) b.addEventListener('click', () => document.body.classList.toggle('menu-abierto'));
}

function marcarNav(ruta) {
  for (const a of raiz.querySelectorAll('.nav a, .abajo a')) {
    if (a.dataset.ruta === ruta || (['actividad', 'editar', 'autorizar'].includes(ruta) && a.dataset.ruta === 'actividades') || (ruta === 'duplicar' && a.dataset.ruta === 'nueva')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

let hashActual = location.hash;
async function enrutar() {
  // Salir de un formulario con cambios pide confirmación
  if (estado.sucio && location.hash !== hashActual) {
    if (!window.confirm('Tienes cambios sin guardar. ¿Salir de todos modos?')) { history.replaceState(null, '', hashActual || '#/'); return; }
  }
  estado.sucio = false;
  hashActual = location.hash;
  document.body.classList.remove('menu-abierto');
  const partes = (location.hash.replace(/^#\/?/, '') || '').split('/');
  let ruta = partes[0] || '';
  const param = partes[1];

  if (estado.errorCarga?.codigo === 'listaNoExiste' && ruta !== 'configuracion') ruta = 'configuracion';
  if (SOLO_ADMINISTRA.has(ruta) && !estado.administra) ruta = '';
  if ((ruta === 'nueva' || ruta === 'duplicar') && !estado.registra) ruta = 'actividades'; // el director y el administrador no registran actividades
  if (DEL_EQUIPO.has(ruta) && !estado.yo && !estado.administra) ruta = '';
  const vista = RUTAS[ruta] || vistaTablero;

  marcarNav(ruta);
  // Contenedor nuevo en cada vista: así no se acumulan los manejadores de eventos de la vista anterior
  const nuevo = main.cloneNode(false);
  main.replaceWith(nuevo);
  main = nuevo;
  main.innerHTML = '<div class="cargando">Cargando…</div>';
  window.scrollTo(0, 0);
  try {
    if (estado.errorCarga && estado.errorCarga.codigo !== 'listaNoExiste' && ruta !== 'configuracion') {
      const sinAcceso = estado.errorCarga.status === 403 || estado.errorCarga.status === 401;
      main.innerHTML = `<div class="aviso aviso--error">${sinAcceso ? '<b>Tu cuenta todavía no tiene acceso a Ingeniería.</b><br>Pide a un administrador que te agregue desde la pantalla Equipo.' : `<b>No se pudieron leer los datos de SharePoint.</b><br>${esc(mensajeError(estado.errorCarga))}`}</div>
        <div class="acciones"><button class="btn btn--oscuro" type="button" data-reintentar>Reintentar</button></div>`;
      main.querySelector('[data-reintentar]').addEventListener('click', async () => { await recargar(); dibujarMarco(); enrutar(); });
      return;
    }
    await vista({ estado, repo, main, param, ruta, navegar, recargar: async () => { await recargar(); }, refrescar: () => enrutar() });
    const h1 = main.querySelector('h1');
    if (h1) document.title = `${h1.textContent} · Ingeniería Sipnology`;
  } catch (e) {
    console.error(e);
    main.innerHTML = `<div class="aviso aviso--error">${esc(mensajeError(e))}</div>`;
  }
}

async function arrancar() {
  estado.demo = esDemo();
  if (estado.demo) {
    const modo = new URLSearchParams(location.search).get('demo');
    estado.usuario = modo === 'ingeniero'
      ? { nombre: 'Luis M.', email: 'luis.m@sipnology.com.mx', upn: 'luis.m@sipnology.com.mx' }
      : { nombre: 'Fernando Fernández', email: 'fernando.fernandez@sipnology.com.mx', upn: 'fernando.fernandez@sipnology.com.mx', admin: true };
    repo = repoDemo(estado.hoy, estado.usuario);
  } else {
    const auth = await import('./auth.js');
    estado.usuario = await auth.iniciar();
    if (!estado.usuario) return; // redirigiendo a Entra ID
    tokenGraph = () => auth.obtenerToken();
    const sp = crearSharePoint(crearGraph((scopes) => auth.obtenerToken(scopes)), CONFIG.sitio);
    const spConfiguracion = crearSharePoint(crearGraph(() => auth.obtenerToken(auth.SCOPES_CONFIGURACION)), CONFIG.sitio);
    const graphDirectorio = crearGraph(() => auth.obtenerToken(auth.SCOPES_DIRECTORIO));
    repo = repoSharePoint({ sp, tz: CONFIG.zonaHoraria, spConfiguracion, graphDirectorio });
  }
  await recargar();
  dibujarMarco();
  window.addEventListener('beforeunload', (e) => { if (estado.sucio) e.preventDefault(); });
  // Al volver a la pestaña después de 5 minutos se traen los datos del equipo, si no se está capturando nada
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || estado.demo || Date.now() - estado.cargadoEn < 5 * 60000) return;
    if (estado.sucio || document.querySelector('dialog[open]') || [...document.querySelectorAll('main textarea')].some((t) => t.value.trim())) return;
    if (['nueva', 'editar', 'duplicar', 'alertas'].includes(location.hash.split('/')[1])) return;
    actualizar(true);
  });
  window.addEventListener('hashchange', enrutar);
  await enrutar();
  respaldarAvisos();
  setInterval(respaldarAvisos, 15 * 60000);
}

// La confirmación silenciosa de la sesión abre esta misma página en un marco oculto: ahí no se arranca nada
if (window.parent === window) arrancar().catch((e) => {
  console.error(e);
  raiz.innerHTML = `<main class="contenido"><div class="aviso aviso--error"><b>No se pudo iniciar la aplicación.</b><br>${esc(mensajeError(e))}</div></main>`;
  toast('No se pudo iniciar la aplicación', { error: true });
});
