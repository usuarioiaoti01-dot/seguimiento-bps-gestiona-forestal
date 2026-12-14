// Punto de entrada: sesión, estructura (menú lateral + cabecera, OTI Visual v2), enrutador y asistente.
import { api, estado, esc, ff, ffc, aviso, fallo, ICONOS, modal, esProfesional, NOMBRE_PERFIL, perfilActual, semInfo, accionesCabecera } from './util.js';
import { vistaTablero } from './vistas/tablero.js';
import { vistaConsultor } from './vistas/consultor.js';
import { vistaSeguimiento } from './vistas/seguimiento.js';
import { vistaAdendas } from './vistas/adendas.js';
import { vistaFormular } from './vistas/formulacion.js';
import { vistaLineaBase } from './vistas/lineabase.js';
import { vistaCotejo } from './vistas/cotejo.js';
import { vistaBitacora } from './vistas/bitacora.js';
import { vistaLineasBase } from './vistas/lineas-base.js';
import { vistaConfiguracion } from './vistas/configuracion.js';
import { vistaProyectos, cargarProyectos, fijarProyecto, pintarSelectorProyecto } from './vistas/proyectos.js';
import { vistaActualizarArchivo } from './vistas/actualizar-archivo.js';
import { vistaSupervision } from './vistas/supervision.js';
import { vistaPortafolio } from './vistas/portafolio.js';
import { vistaExpediente } from './vistas/expediente.js';
import { abrirAsistente } from './vistas/asistente.js';
import { vistaAcciones } from './vistas/acciones.js';
import { vistaInicioProfesional } from './vistas/inicio-profesional.js';

const raiz = document.getElementById('app');
export const NOMBRE_APP = 'Seguimiento de Proyectos OTI';
export const AREA_APP = 'Oficina de Tecnologías de la Información';
const LOGO = '<img src="img/serfor.png" alt="SERFOR – Servicio Nacional Forestal y de Fauna Silvestre" width="265" height="60">';

const RUTAS = [
  { patron: /^#?\/?$/, vista: vistaPortafolio, menu: 'portafolio' }, // tablero general: todos los proyectos (Etapa 4)
  { patron: /^#\/plazos$/, vista: vistaTablero, menu: 'tablero' }, // tablero del proyecto elegido (Adendas - Plazos / Plazos - Vencimientos)
  { patron: /^#\/seguimiento(?:\/(atrasadas|exceden))?$/, vista: vistaSeguimiento, menu: 'seguimiento' },
  { patron: /^#\/consultor\/(\d+)$/, vista: vistaConsultor, menu: 'seguimiento' },
  { patron: /^#\/contrato\/(\d+)$/, vista: (el, [id]) => vistaConsultor(el, [id], 'contrato'), menu: 'adendas' }, // ficha desde Contratos y adendas: sin plan de trabajo
  { patron: /^#\/adendas$/, vista: vistaAdendas, menu: 'adendas' },
  { patron: /^#\/formular(?:\/(\d+))?$/, vista: vistaFormular, menu: 'formular' },
  { patron: /^#\/linea-base$/, vista: vistaLineaBase, menu: 'lb' },
  { patron: /^#\/proyectos\/(\d+)\/cotejo\/(\d+)$/, vista: vistaCotejo, menu: 'lb' }, // cotejo del plan de un profesional con su línea base
  { patron: /^#\/proyectos$/, vista: vistaProyectos, menu: 'proyectos' },
  { patron: /^#\/actualizar-archivo$/, vista: vistaActualizarArchivo, menu: 'actualizar' },
  { patron: /^#\/supervision$/, vista: vistaSupervision, menu: 'supervision' },
  { patron: /^#\/expediente$/, vista: vistaExpediente, menu: 'expediente' }, // todos los documentos del proyecto (§8 del plan)
  { patron: /^#\/lineas-base(?:\/(\d+))?$/, vista: vistaLineasBase, menu: 'lineas-base' }, // líneas base registradas por el Director OTI (db/26)
  { patron: /^#\/bitacora$/, vista: vistaBitacora, menu: 'bitacora' },
  { patron: /^#\/bitacora\/(proyecto)$/, vista: vistaBitacora, menu: 'bitacora-proy' }, // la misma, filtrada por el proyecto elegido
  { patron: /^#\/configuracion$/, vista: vistaConfiguracion, menu: 'config' },
  { patron: /^#\/inicio$/, vista: vistaInicioProfesional, menu: 'inicio' }, // inicio del profesional (antes de su proyecto en ejecución)
  { patron: /^#\/acciones$/, vista: vistaAcciones, menu: 'acciones' }, // el profesional registra las acciones ejecutadas de sus actividades
];

// Foto institucional de la pantalla de ingreso (banco del Sistema de Diseño SERFOR). El crédito es obligatorio
// (Manual de Identidad Gráfica, numeral 1.5): al cambiar la foto, cambie también su autor.
const FOTO_INGRESO = { archivo: 'fauna-mono-choro.jpg', alt: 'Mono choro en el bosque', credito: 'Álvaro García Alva' };

const figuraIngreso = () => `<figure class="ingreso-foto">
      <img src="img/fotos/${FOTO_INGRESO.archivo}" alt="${FOTO_INGRESO.alt}">
      <div class="ingreso-lema"><b>Comprometidos con nuestros bosques y fauna silvestre</b><span>Servicio Nacional Forestal y de Fauna Silvestre</span></div>
      <figcaption class="ingreso-credito">Foto: ${FOTO_INGRESO.credito}</figcaption>
    </figure>`;

function pantallaIngreso() {
  raiz.innerHTML = `<div class="ingreso con-foto">
    ${figuraIngreso()}
    <form class="tarjeta" id="f-ingreso">
    <div class="logo logo-ingreso"><div class="lat-logo">${LOGO}</div><div><b>${NOMBRE_APP}</b><small>${AREA_APP} – SERFOR</small></div></div>
    <div class="campo"><label for="correo">Correo electrónico</label><input id="correo" name="correo" type="email" autocomplete="username" required></div>
    <div class="campo"><label for="clave">Clave</label><input id="clave" name="clave" type="password" autocomplete="current-password" required></div>
    <button class="btn prim" type="submit">Ingresar</button>
    <div id="sso" hidden><div class="separador-sso"><span>o</span></div><a class="btn" id="b-google" href="/api/auth/google">Ingresar con Google</a></div>
    <p class="mut2" style="margin:0">Acceso restringido al personal autorizado. Las acciones quedan registradas en la bitácora.</p>
  </form></div>`;
  // Ingreso con Google Workspace (si está configurado) y el motivo si el regreso de Google no prosperó
  fetch('/api/auth/opciones', { credentials: 'same-origin' }).then((r) => r.json()).then((o) => {
    if (!o.google) return;
    document.getElementById('sso').hidden = false;
    document.getElementById('b-google').textContent = `Ingresar con Google (@${o.dominio})`;
  }).catch(() => { /* sin opciones: solo clave */ });
  const error = new URLSearchParams(location.search).get('sso_error');
  if (error) {
    const MENSAJES = {
      no_registrado: 'Su cuenta de Google no está registrada en la aplicación. Pida al Administrador que la cree.',
      inactivo: 'Su cuenta está desactivada. Comuníquese con el Administrador.',
      dominio: 'Use su cuenta institucional de Google Workspace.', correo: 'Google no confirmó el correo de la cuenta.',
      cancelado: 'Se canceló el ingreso con Google.', estado: 'El ingreso con Google expiró. Intente de nuevo.',
      desactivado: 'El ingreso con Google no está habilitado.',
    };
    aviso(MENSAJES[error] || 'No se pudo completar el ingreso con Google. Intente de nuevo o use su clave.', 'error');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  document.getElementById('f-ingreso').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await api('POST', '/auth/ingresar', { correo: f.correo.value, clave: f.clave.value });
      estado.usuario = r.usuario;
      try { sessionStorage.removeItem('sgf-alertas-vistas'); } catch { /* sin almacenamiento: se mostrará al entrar */ }
      iniciar();
    } catch (err) { fallo(err); }
  };
}

// Cuentas con más de un perfil (Director OTI y Administrador, el mismo correo): al ingresar se elige con cuál se accede.
// Ambos tienen hoy los mismos permisos; el elegido se muestra en la tarjeta de la cuenta y queda en la bitácora.
const PERFIL_INFO = {
  DIRECTOR_OTI: { glifo: 'D', texto: 'Dirección de la Oficina de Tecnologías de la Información: conduce los proyectos, sigue su avance y aprueba los planes de trabajo.' },
  ADMIN: { glifo: 'A', texto: 'Administración de la aplicación: usuarios, perfiles, proyectos y configuración.' },
};
const CLAVE_ULTIMO_PERFIL = 'sgf_ultimo_perfil';
async function entrarConPerfil(perfil) {
  const r = await api('POST', '/auth/perfil', { perfil });
  try { localStorage.setItem(CLAVE_ULTIMO_PERFIL, perfil); } catch { /* sin almacenamiento */ }
  estado.usuario = { ...estado.usuario, ...r.usuario };
}
function pantallaElegirPerfil() {
  const u = estado.usuario;
  let ultimo = ''; try { ultimo = localStorage.getItem(CLAVE_ULTIMO_PERFIL) || ''; } catch { /* sin almacenamiento */ }
  raiz.innerHTML = `<div class="ingreso con-foto">
    ${figuraIngreso()}
    <div class="tarjeta elegir-perfil" role="group" aria-labelledby="t-perfil">
      <div class="logo logo-ingreso"><div class="lat-logo">${LOGO}</div><div><b>${NOMBRE_APP}</b><small>${AREA_APP} – SERFOR</small></div></div>
      <div class="ep-cab"><h1 id="t-perfil">¿Con qué perfil ingresa?</h1><p class="mut">${esc(u.nombre)}, su cuenta tiene ${u.perfiles.length} perfiles. Elija con cuál accederá en esta sesión.</p></div>
      <div class="ep-opciones">${u.perfiles.map((p) => `<button type="button" class="ep-op" data-perfil="${p}">
        <span class="ep-glifo" aria-hidden="true">${(PERFIL_INFO[p] || {}).glifo || '·'}</span>
        <span class="ep-txt"><b>${esc(NOMBRE_PERFIL[p] || p)}${p === ultimo ? ' <span class="badge b-azul">Último usado</span>' : ''}</b><small>${esc((PERFIL_INFO[p] || {}).texto || '')}</small></span>
        <span class="ep-flecha" aria-hidden="true">›</span></button>`).join('')}</div>
      <p class="mut2" style="margin:0">Ambos perfiles tienen los mismos permisos. Puede cambiar de perfil desde el menú de su cuenta (⋮); el perfil elegido queda registrado en la bitácora.</p>
      <button type="button" class="enlace ep-salir" id="b-salir-perfil">Cerrar sesión</button>
    </div></div>`;
  const ops = [...raiz.querySelectorAll('.ep-op')];
  (ops.find((b) => b.dataset.perfil === ultimo) || ops[0])?.focus();
  ops.forEach((b) => {
    b.onclick = async () => {
      ops.forEach((x) => { x.disabled = true; });
      try { await entrarConPerfil(b.dataset.perfil); iniciar(); } catch (err) { ops.forEach((x) => { x.disabled = false; }); fallo(err); }
    };
  });
  document.getElementById('b-salir-perfil').onclick = async () => { await api('POST', '/auth/salir').catch(() => {}); estado.usuario = null; pantallaIngreso(); };
}

async function pantallaCambioClave(obligatorio = true) {
  const r = await modal({
    titulo: obligatorio ? 'Defina su clave personal' : 'Cambiar clave',
    contenido: `${obligatorio ? '<p class="mut" style="margin:0">Por seguridad, reemplace la clave temporal antes de continuar.</p>' : ''}
      <div class="form"><div class="campo"><label>Clave actual</label><input name="actual" type="password" autocomplete="current-password"></div>
      <div class="campo"><label>Nueva clave (mín. 10, letras y números)</label><input name="nueva" type="password" autocomplete="new-password"></div>
      <div class="campo"><label>Repita la nueva clave</label><input name="repite" type="password" autocomplete="new-password"></div></div>`,
    botones: [...(obligatorio ? [] : [{ texto: 'Cancelar', valor: null }]), { texto: 'Guardar', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor !== 'ok') { if (obligatorio) return pantallaCambioClave(true); return; }
  if (r.datos.nueva !== r.datos.repite) { aviso('Las claves no coinciden', 'error'); return pantallaCambioClave(obligatorio); }
  try {
    await api('POST', '/auth/cambiar-clave', { actual: r.datos.actual, nueva: r.datos.nueva });
    estado.usuario.cambiarClave = false;
    aviso('Clave actualizada', 'exito');
    if (obligatorio) iniciar();
  } catch (err) { fallo(err); return pantallaCambioClave(obligatorio); }
}

/** Opciones de cada proyecto, agrupadas (Contratación · Planificación · Ejecución · Registro). [ruta, menú, texto] */
const GRUPOS_PROYECTO = [
  ['Contratación', [['#/adendas', 'adendas', 'Contratos y adendas'], ['#/plazos', 'tablero', 'Adendas – plazos']]],
  ['Planificación', [['#/formular', 'formular', 'Formular plan de trabajo'], ['#/linea-base', 'lb', 'Línea base'], ['#/actualizar-archivo', 'actualizar', 'Actualizar desde archivo']]],
  ['Ejecución', [['#/seguimiento', 'seguimiento', 'Seguimiento de actividades'], ['#/supervision', 'supervision', 'Supervisión diaria']]],
  ['Registro', [['#/expediente', 'expediente', 'Expediente'], ['#/bitacora/proyecto', 'bitacora-proy', 'Bitácora']]],
];
/** Las opciones dependen de lo que el proyecto maneja (profesionales, adendas, línea base); no se crean vistas nuevas. */
function opcionesDe(p, menu) {
  if (p.con_profesionales === 0) return ['expediente', 'bitacora-proy'].includes(menu);
  if (menu === 'actualizar') return !!p.escribe;
  if (menu === 'adendas') return p.con_adendas !== 0;
  if (menu === 'lb') return p.con_linea_base !== 0;
  return true;
}
const textoOpcion = (p, menu, texto) => (menu === 'tablero' && p.con_adendas === 0 ? 'Plazos – vencimientos' : texto);
let abierto; // proyecto desplegado en el menú (solo uno a la vez)

/** Glifo de semáforo del proyecto en el menú (▲ ● ✓ –), con su texto para lectores de pantalla. */
function glifoProyecto(id) {
  const s = (estado.semaforos || {})[id];
  if (!s) return '<span class="glifo g-none" aria-label="Sin dato de seguimiento">–</span>';
  if (s.terminado) return '<span class="glifo g-ok" aria-label="Terminado">✓</span>';
  const x = semInfo(s.semaforo);
  return `<span class="glifo g-${x.nivel}" aria-label="${esc(x.texto)}">${x.glifo}</span>`;
}

/**
 * Tarjeta del proyecto desplegado en el menú (Administrador y Jefes): nombre, avance, semáforo, próximo entregable y
 * alertas altas, del tablero general. Sin cifras del tablero, no se muestra.
 */
function resumenProyecto(p, f) {
  if (!f) return '';
  const x = f.terminado ? { nivel: 'ok', glifo: '✓', texto: 'Terminado' } : semInfo(f.semaforo);
  const pe = f.proximo_entregable;
  return `<a href="#/seguimiento" class="proy-tarj estatica" data-proy="${p.proyecto_id}" data-menu="seguimiento-tarj" title="Seguimiento de actividades del proyecto">
    <span class="pt-nom">${esc(p.nombre)}</span>
    ${f.avance !== null && f.avance !== undefined ? `<span class="pt-pista" role="img" aria-label="Avance ${coma(f.avance)} %"><i style="width:${acotar(f.avance)}%"></i></span>` : ''}
    <span class="pt-pie"><span title="Avance del proyecto">${f.avance !== null && f.avance !== undefined ? `${coma(f.avance)} %` : 'Sin avance'}</span><span class="glifo-t g-${x.nivel}">${x.glifo} ${esc(x.texto)}</span></span>
    ${pe ? `<span class="pt-sub">${pe.subsanacion ? 'Por subsanar' : 'Próximo'}: entregable ${pe.numero} · ${ffc(pe.fecha_limite)} (${pe.dias < 0 ? `<span class="n-risk">vencido hace ${-pe.dias} d</span>` : pe.dias === 0 ? 'hoy' : `${pe.dias} d`})</span>` : ''}
    ${f.conformidad_pendiente ? `<span class="pt-sub">Por dar conformidad: ${f.conformidad_pendiente.cantidad}${f.conformidad_pendiente.vencidas ? ` (<span class="n-risk">${f.conformidad_pendiente.vencidas} fuera de plazo</span>)` : ''}</span>` : ''}
    ${f.alertas && f.alertas.altas ? `<span class="pt-sub"><span class="n-risk">▲ ${f.alertas.altas} alerta${f.alertas.altas === 1 ? '' : 's'} alta${f.alertas.altas === 1 ? '' : 's'}</span></span>` : ''}</a>`;
}
/** Estado de cada etapa de la ruta de trabajo del proyecto (del tablero general). */
function notaGrupo(g, f) {
  if (!f) return '';
  if (g === 'Contratación') {
    if (f.os_sin_notificar) return `<small class="n-warn">● ${f.os_sin_notificar} OS sin notificar</small>`;
    if (f.os_en_ejecucion) return `<small>${f.os_en_ejecucion} OS en ejecución</small>`;
  }
  if (g === 'Ejecución') {
    const ent = f.entregables || {};
    if (ent.vencidos) return `<small class="n-risk">▲ ${ent.vencidos} entregable${ent.vencidos === 1 ? '' : 's'} vencido${ent.vencidos === 1 ? '' : 's'}</small>`;
    if (ent.observados) return `<small class="n-risk">▲ ${ent.observados} entregable${ent.observados === 1 ? '' : 's'} observado${ent.observados === 1 ? '' : 's'}</small>`;
    if (f.sin_parte) return `<small class="n-warn">● Sin parte diario hace ${f.dias_sin_parte} d háb.</small>`;
    if (f.ultimo_parte) return `<small>Último parte ${ffc(f.ultimo_parte)}</small>`;
  }
  return '';
}

/** Menú «Proyectos»: un ítem por proyecto; solo el activo se despliega con su submenú agrupado. */
function pintarMenuProyectos() {
  const cont = document.getElementById('menu-proy');
  if (!cont) return;
  if (abierto === undefined) abierto = estado.proyecto_id || null;
  const lista = estado.proyectos || [];
  cont.innerHTML = `<div class="menu-cab"><span class="ov">Proyectos</span><a href="#/?situacion=todos">Ver todos ›</a></div>
    ${lista.map((p) => {
      const exp = abierto === p.proyecto_id;
      const grupos = GRUPOS_PROYECTO.map(([g, ops]) => [g, ops.filter(([, m]) => opcionesDe(p, m))]).filter(([, ops]) => ops.length);
      const f = (estado.portafolio || {})[p.proyecto_id];
      const conAvance = f && f.avance !== null && f.avance !== undefined;
      return `<button type="button" class="proy-item" data-abrir="${p.proyecto_id}" aria-expanded="${exp}" title="${esc(p.codigo)} · ${esc(p.nombre)}">${exp ? ICONOS.abajo : ICONOS.derecha}${glifoProyecto(p.proyecto_id)}<span class="proy-txt"><span class="proy-lin"><b>${esc(p.codigo)}</b><span class="proy-nom">${esc(p.nombre)}</span></span>${conAvance && !exp ? `<span class="proy-pista" aria-hidden="true"><i style="width:${acotar(f.avance)}%"></i></span>` : ''}</span></button>
      ${exp ? `<div class="proy-sub">${resumenProyecto(p, f)}${grupos.map(([g, ops], i) => `<div class="sub-grupo paso-grupo"><span class="ruta-n" aria-hidden="true">${i + 1}</span><span>${g}${notaGrupo(g, f)}</span></div>${ops.map(([href, menu, texto]) => `<a href="${href}" class="sub2" data-menu="${menu}" data-proy="${p.proyecto_id}">${esc(textoOpcion(p, menu, texto))}</a>`).join('')}`).join('')}</div>` : ''}`;
    }).join('') || '<span class="vacio-menu">Aún no hay proyectos</span>'}`;
  cont.querySelectorAll('[data-abrir]').forEach((b) => {
    b.onclick = () => { const id = Number(b.dataset.abrir); abierto = abierto === id ? null : id; pintarMenuProyectos(); };
  });
  cont.querySelectorAll('a[data-proy]').forEach((a) => {
    a.addEventListener('click', () => {
      if (estado.proyecto_id !== Number(a.dataset.proy)) { fijarProyecto(a.dataset.proy); pintarSelectorProyecto(); }
      if (location.hash === a.getAttribute('href')) enrutar(); // mismo destino: no hay cambio de hash
    });
  });
  marcarMenu(rutaActual);
}
let rutaActual = '';
function marcarMenu(menu) {
  rutaActual = menu;
  document.querySelectorAll('.menu a[data-menu]').forEach((a) => {
    const deProyecto = a.dataset.proy !== undefined;
    const activo = a.dataset.menu === menu && (!deProyecto || Number(a.dataset.proy) === estado.proyecto_id);
    a.classList.toggle('activo', activo);
    if (activo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}
window.sgfPintarMenu = () => { if (estado.proyecto_id) abierto = estado.proyecto_id; pintarMenuProyectos(); };

/** Semáforo de cada proyecto para el menú (del tablero general; solo Administrador y Jefes). */
async function cargarSemaforos() {
  if (esProfesional()) return;
  try { guardarSemaforos(await api('GET', '/portafolio')); } catch { /* el menú queda con «–» */ }
}
// El avance y el semáforo del menú se vuelven a leer al navegar (cada 15 s como máximo) y al instante cuando una acción
// refresca la aplicación (p. ej., aprobar el plan): antes se leían una sola vez al ingresar y quedaban desactualizados.
let semaforosLeidos = 0;
function refrescarSemaforos(forzar = false) {
  if (esProfesional() || (!forzar && Date.now() - semaforosLeidos < 15000)) return;
  semaforosLeidos = Date.now();
  cargarSemaforos();
}
function guardarSemaforos(portafolio) {
  semaforosLeidos = Date.now();
  estado.semaforos = Object.fromEntries((portafolio.proyectos || []).map((p) => [p.proyecto_id, { semaforo: p.semaforo, terminado: p.terminado }]));
  estado.portafolio = Object.fromEntries((portafolio.proyectos || []).map((p) => [p.proyecto_id, p])); // tarjeta y etapas del proyecto en el menú
  pintarMenuProyectos();
}
window.sgfGuardarSemaforos = guardarSemaforos;

/** «Corte al dd/mm/aaaa»: botón que abre el selector de fecha (solo consulta; no cambia el parámetro del sistema). */
function pintarCorte() {
  const i = document.getElementById('corte'); const t = document.getElementById('corte-txt');
  if (i && t) t.textContent = i.value ? `Corte al ${ff(i.value)}` : 'Corte al día';
}
window.sgfPintarCorte = pintarCorte;

/** Variante del menú lateral (§5.1): institucional (por defecto) o clara; se recuerda en este navegador. */
const leerVariante = () => { try { return localStorage.getItem('sgf_menu_variante') === 'claro' ? 'claro' : 'institucional'; } catch { return 'institucional'; } };
const iniciales = (n) => String(n || '').replace(/\(.*?\)/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || '—';

function estructura() {
  const u = estado.usuario;
  raiz.innerHTML = `<div class="marco">
    <aside class="lateral ${leerVariante() === 'claro' ? 'claro' : ''}" id="lateral" aria-label="Menú principal">
      <div class="lat-logo">${LOGO}</div>
      <div class="lat-app"><b>${NOMBRE_APP}</b><small>${AREA_APP}</small></div>
      ${esProfesional() ? `<nav class="menu" aria-label="Inicio">
        <a href="#/inicio" data-menu="inicio" title="Inicio: lo que toca hoy">${ICONOS.casa}<span class="txt-menu">Inicio</span></a></nav>
      <nav class="menu menu-prof" aria-label="Mi proyecto y ruta de trabajo" id="menu-prof">${franjaProfesional(null)}</nav>` : `
      <nav class="menu" aria-label="Seguimiento">
        <a href="#/" data-menu="portafolio" title="Inicio: tablero general de los proyectos">${ICONOS.casa}<span class="txt-menu">Inicio<small>Tablero general</small></span></a>
        <a href="#/bitacora" data-menu="bitacora" title="Bitácora general">${ICONOS.libro}<span class="txt-menu">Bitácora general</span></a>
        <a href="#/lineas-base" data-menu="lineas-base" title="Líneas base registradas y planificación por año">${ICONOS.lb}<span class="txt-menu">Líneas base<small>Planificación por año</small></span></a>
      </nav>
      <nav class="menu" aria-label="Proyectos" id="menu-proy"></nav>
      <nav class="menu" aria-label="Administración"><div class="ov">Administración</div>
        <a href="#/proyectos" data-menu="proyectos" title="Administrar proyectos">${ICONOS.editar}<span class="txt-menu">Administrar proyectos</span></a>
        <a href="#/configuracion" data-menu="config" title="Configuración">${ICONOS.ajustes}<span class="txt-menu">Configuración</span></a>
      </nav>`}
      <div class="lat-pie">
        ${estado.modo === 'memoria' ? '<div class="chip-demo">Modo demostración · datos en memoria</div>' : ''}
        <div class="usuario"><div class="usuario-ini" aria-hidden="true">${esc(iniciales(u.nombre))}</div>
          <div class="usuario-txt"><b>${esc(u.nombre)}</b><small>${esc(NOMBRE_PERFIL[perfilActual()] || perfilActual())}</small></div>
          <button type="button" class="btn-icono" id="b-cuenta" aria-label="Opciones de cuenta: ${(u.perfiles || []).length > 1 ? 'cambiar de perfil, ' : ''}cambiar clave, cerrar sesión" aria-haspopup="menu" aria-expanded="false">${ICONOS.mas}</button>
          <div class="menu-usuario" id="menu-usuario" role="menu" hidden><small>${esc(u.correo)}</small>
            ${(u.perfiles || []).filter((p) => p !== perfilActual()).map((p) => `<button type="button" role="menuitem" data-cambiar-perfil="${p}">Ingresar como ${esc(NOMBRE_PERFIL[p] || p)}</button>`).join('')}
            <button type="button" role="menuitem" id="b-clave">Cambiar clave</button><button type="button" role="menuitem" id="b-variante">${leerVariante() === 'claro' ? 'Menú institucional (verde)' : 'Menú claro'}</button><button type="button" role="menuitem" id="b-salir">Cerrar sesión</button></div>
        </div>
      </div>
    </aside>
    <div class="velo-menu" id="velo-menu"></div>
    <main class="principal">
      <header class="barra">
        <button type="button" class="btn-icono hamburguesa" id="b-menu" aria-label="Abrir el menú" aria-controls="lateral" aria-expanded="false">${ICONOS.menu}</button>
        <div class="titulo" id="titulo"></div>
        <div class="cab-acciones"><span id="cab-extra" class="cab-acciones"></span>
          <button type="button" class="btn corte-btn" id="b-corte" title="Ver las cifras a otra fecha de corte (solo consulta; no cambia el parámetro del sistema)">${ICONOS.calendario}<span id="corte-txt" class="num">Corte al día</span></button>
          <input type="date" id="corte" class="visual-oculto" aria-label="Fecha de corte" tabindex="-1">
          <button type="button" class="btn contorno" id="b-ia-cab">${ICONOS.ia}Asistente IA</button>
        </div>
      </header>
      <section class="contenido" id="vista"></section>
    </main>
  </div>`;
  // cuenta: menú ⋮
  const bc = document.getElementById('b-cuenta'); const mu = document.getElementById('menu-usuario');
  const cerrarCuenta = () => { mu.hidden = true; bc.setAttribute('aria-expanded', 'false'); };
  bc.onclick = (e) => { e.stopPropagation(); mu.hidden = !mu.hidden; bc.setAttribute('aria-expanded', String(!mu.hidden)); if (!mu.hidden) mu.querySelector('button').focus(); };
  document.addEventListener('click', (e) => { if (!mu.hidden && !mu.contains(e.target)) cerrarCuenta(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!mu.hidden) { cerrarCuenta(); bc.focus(); } cerrarCajon(); } });
  document.getElementById('b-salir').onclick = async () => { await api('POST', '/auth/salir').catch(() => {}); location.hash = '#/'; location.reload(); };
  document.getElementById('b-clave').onclick = () => { cerrarCuenta(); pantallaCambioClave(false); };
  mu.querySelectorAll('[data-cambiar-perfil]').forEach((b) => {
    b.onclick = async () => {
      cerrarCuenta();
      try { await entrarConPerfil(b.dataset.cambiarPerfil); await iniciar(); aviso(`Ingresó con el perfil ${NOMBRE_PERFIL[b.dataset.cambiarPerfil]}`, 'exito'); } catch (err) { fallo(err); }
    };
  });
  document.getElementById('b-variante').onclick = (e) => {
    const nueva = leerVariante() === 'claro' ? 'institucional' : 'claro';
    try { localStorage.setItem('sgf_menu_variante', nueva); } catch { /* sin almacenamiento */ }
    document.getElementById('lateral').classList.toggle('claro', nueva === 'claro');
    e.currentTarget.textContent = nueva === 'claro' ? 'Menú institucional (verde)' : 'Menú claro';
    cerrarCuenta();
  };
  // menú como cajón en pantallas angostas
  const bm = document.getElementById('b-menu');
  bm.onclick = () => { const a = !document.body.classList.contains('menu-abierto'); document.body.classList.toggle('menu-abierto', a); bm.setAttribute('aria-expanded', String(a)); };
  document.getElementById('velo-menu').onclick = cerrarCajon;
  // fecha de corte
  const corte = document.getElementById('corte');
  corte.value = estado.corte || '';
  document.getElementById('b-corte').onclick = () => { try { corte.showPicker(); } catch { corte.focus(); corte.click(); } };
  corte.onchange = () => { estado.corte = corte.value; pintarCorte(); enrutar(); };
  pintarCorte();
  document.getElementById('b-ia-cab').onclick = () => abrirAsistente({});
  if (!esProfesional()) { cargarProyectos().then(pintarSelectorProyecto); cargarSemaforos(); }
}
function cerrarCajon() { document.body.classList.remove('menu-abierto'); const b = document.getElementById('b-menu'); if (b) b.setAttribute('aria-expanded', 'false'); }

// ---------------------------------------------------------------- franja izquierda del profesional (rediseño 02/12/2026)
const PRESENTADOS = ['PRESENTADO', 'EN_REVISION', 'SUBSANADO', 'CONFORME', 'OBSERVADO'];
const coma = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');
const acotar = (n) => Math.min(100, Math.max(0, Number(n) || 0));
const hoyLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

/** Texto y nivel del estado de la holgura (del semáforo de vigencia que calcula el servidor). */
function estadoHolgura(v) {
  const h = v.holgura_dias;
  if (v.semaforo === 'ROJO') return ['risk', '▲', h !== null && h !== undefined && h < 0 ? `Excede la vigencia ${h * -1} d` : 'En riesgo'];
  if (v.semaforo === 'AMBAR') return ['warn', '●', h !== null && h !== undefined ? `Holgura de ${h} d` : 'Requiere atención'];
  if (v.semaforo === 'VERDE' || v.semaforo === 'AZUL') return ['ok', '✓', 'En plazo'];
  return ['none', '–', 'Sin seguimiento'];
}

/**
 * «Mi proyecto» (tarjeta con avance frente a lo esperado, días que quedan y holgura) y «Ruta de trabajo» (formular,
 * registrar acciones, seguimiento) con el estado de cada paso. Sin datos (`d` nulo) pinta solo los enlaces.
 */
function franjaProfesional(d) {
  const id = estado.usuario.consultor_id;
  const paso = (n, href, menu, texto, nota = '', clase = '') => `<a href="${href}" class="ruta-paso ${clase}" data-menu="${menu}" title="${esc(texto)}"><span class="ruta-n" aria-hidden="true">${clase.includes('hecho') ? '✓' : n}</span><span class="ruta-t">${esc(texto)}${nota ? `<small>${nota}</small>` : ''}</span></a>`;
  if (!d) {
    return `<div class="ov">Mi proyecto</div><a href="#/consultor/${id}" class="proy-tarj" data-menu="seguimiento"><span class="pt-nom">Proyecto en ejecución</span><span class="pt-ir">Ingresar al proyecto →</span></a>
      <div class="ov">Ruta de trabajo</div>${paso(1, '#/formular', 'formular', 'Formular plan de trabajo')}${paso(2, '#/acciones', 'acciones', 'Registrar acciones ejecutadas')}${paso(3, `#/consultor/${id}`, 'seguimiento', 'Seguimiento y entregables')}`;
  }
  const p = d.pronostico; const v = d.vigencia || {}; const k = d.contrato || {};
  const [nivel, glifo, txtH] = estadoHolgura(v);
  const dr = v.dias_restantes;
  const ents = (d.entregables || []).filter((e) => e.contrato_id === k.contrato_id && e.estado !== 'ANULADO');
  const observado = ents.find((e) => e.estado === 'OBSERVADO');
  // paso 1: plan
  const est = d.plan ? d.plan.estado : 'POR_REGISTRAR';
  const enSeg = !!d.plan && !['POR_REGISTRAR', 'EN_FORMULACION', 'EN_REVISION_JEFE', 'EN_REVISION_ADMIN', 'OBSERVADO'].includes(est);
  const devuelto = est === 'EN_FORMULACION' && d.plan && d.plan.observacion_revision;
  const nota1 = est === 'APROBADO' ? `Aprobado ${d.plan.fecha_aprobacion ? ff(d.plan.fecha_aprobacion) : ''}` : devuelto ? '<span class="n-warn">● Devuelto: ajústelo</span>'
    : est === 'OBSERVADO' ? '<span class="n-warn">● Observado</span>' : est.startsWith('EN_REVISION') ? 'En revisión' : enSeg ? 'En seguimiento' : '<span class="n-warn">● Por formular y enviar</span>';
  // paso 2: acciones del día (hoy en Lima, no la fecha de corte)
  const hoy = hoyLima();
  const acciones = Object.values(d.acciones || {}).flat();
  const enMarcha = d.actividades.filter((a) => !a.es_resumen && !['CONCLUIDA', 'ANULADA'].includes(a.estado) && (a.estado === 'EN_CURSO' || String(a.inicio_plan).slice(0, 10) <= hoy));
  const nota2 = !enSeg ? 'Desde la aprobación del plan' : acciones.some((x) => String(x.fecha).slice(0, 10) === hoy) ? '<span class="n-ok">● Registrada hoy</span>'
    : enMarcha.length ? '<span class="n-warn">● Pendiente hoy</span>' : 'Sin actividades en marcha';
  // paso 3: entregables
  const nota3 = observado ? `<span class="n-risk">▲ Entregable ${observado.numero} observado</span>` : ents.length ? `${ents.filter((e) => PRESENTADOS.includes(e.estado)).length} de ${ents.length} entregables presentados` : p ? `Avance ${coma(p.avance_ponderado)} %` : '';
  return `<div class="ov">Mi proyecto</div>
    <a href="#/consultor/${id}" class="proy-tarj" data-menu="seguimiento" title="Ingresar al proyecto en ejecución">
      <span class="pt-nom">${esc((d.proyecto && d.proyecto.nombre) || 'Proyecto en ejecución')}</span>
      <span class="pt-sub">${k.numero ? `${k.tipo_documento === 'ORDEN_SERVICIO' ? 'OS' : 'Contrato'} N.° ${esc(k.numero)}` : ''}${dr !== null && dr !== undefined ? ` · ${dr < 0 ? 'vencida' : dr === 0 ? 'vence hoy' : `vence en ${dr} d`}` : ''}</span>
      ${p ? `<span class="pt-pista" role="img" aria-label="Avance ${coma(p.avance_ponderado)} %, esperado ${coma(p.avance_esperado)} %"><i style="width:${acotar(p.avance_ponderado)}%"></i><u style="left:${acotar(p.avance_esperado)}%"></u></span>
      <span class="pt-pie"><span>${coma(p.avance_ponderado)} % avance</span><span class="glifo-t g-${nivel}">${glifo} ${esc(txtH)}</span></span>` : ''}
      <span class="pt-ir">Ingresar al proyecto <span aria-hidden="true">→</span></span></a>
    <div class="ov">Ruta de trabajo</div>
    ${paso(1, '#/formular', 'formular', 'Formular plan de trabajo', nota1, est === 'APROBADO' ? 'hecho' : '')}
    ${paso(2, '#/acciones', 'acciones', 'Registrar acciones ejecutadas', nota2)}
    ${paso(3, `#/consultor/${id}`, 'seguimiento', 'Seguimiento y entregables', nota3)}`;
}

/** Lee la ficha del profesional (sin fecha de corte: la franja muestra el día de hoy) y repinta su franja. */
async function cargarFranjaProfesional() {
  if (!esProfesional() || !estado.usuario.consultor_id) return;
  try {
    const d = await api('GET', `/consultores/${estado.usuario.consultor_id}`);
    const cont = document.getElementById('menu-prof');
    if (cont) { cont.innerHTML = franjaProfesional(d); marcarMenu(rutaActual); }
  } catch { /* la franja queda con solo los enlaces */ }
}

const RUTAS_PROFESIONAL = ['#/inicio', '#/formular', '#/acciones']; // además de su ficha; #/inicio es su entrada
async function enrutar() {
  const hash = location.hash || '#/';
  if (esProfesional()) { // el Profesional solo ve su propia ficha (el servidor también lo exige)
    const propia = `#/consultor/${estado.usuario.consultor_id}`;
    if (hash !== propia && !RUTAS_PROFESIONAL.includes(hash)) { location.hash = '#/inicio'; return; }
  }
  const ruta0 = hash.split('?')[0]; // los filtros del tablero viajan en la URL (#/?situacion=…)
  const ruta = RUTAS.find((r) => r.patron.test(ruta0)) || RUTAS[0];
  const m = ruta0.match(ruta.patron);
  marcarMenu(ruta.menu);
  cerrarCajon();
  accionesCabecera('');
  const vista = document.getElementById('vista');
  vista.innerHTML = '<div class="esqueleto" aria-label="Cargando"><i></i><i></i><i></i></div>';
  try {
    await ruta.vista(vista, m ? m.slice(1) : []);
  } catch (err) {
    vista.innerHTML = `<div class="tarjeta"><div class="vacio">No se pudo cargar la vista: ${esc(err.message)}</div></div>`;
  }
  pintarCorte();
  cargarFranjaProfesional();
  refrescarSemaforos();
}
window.sgfRefrescar = () => { refrescarSemaforos(true); return enrutar(); };

async function iniciar() {
  try {
    const r = await api('GET', '/auth/yo');
    Object.assign(estado, { usuario: r.usuario, ia: r.ia, modo: r.modo });
  } catch { pantallaIngreso(); return; }
  if (estado.usuario.cambiarClave) { raiz.innerHTML = '<div class="ingreso"></div>'; await pantallaCambioClave(true); return; }
  if (estado.usuario.elegirPerfil) { pantallaElegirPerfil(); return; }
  estructura();
  if (esProfesional() && location.hash !== `#/consultor/${estado.usuario.consultor_id}` && !RUTAS_PROFESIONAL.includes(location.hash)) { location.hash = '#/inicio'; return; }
  enrutar();
}

let ultimaRuta = (location.hash || '#/').split('?')[0];
window.addEventListener('hashchange', () => {
  if (!estado.usuario || !document.getElementById('vista')) return;
  const r = (location.hash || '#/').split('?')[0];
  // en el tablero, cambiar solo los filtros de la URL no recarga la vista (los aplica el propio tablero)
  if (r === ultimaRuta && /^#?\/?$/.test(r) && window.sgfFiltrosDesdeUrl) { window.sgfFiltrosDesdeUrl(); return; }
  ultimaRuta = r;
  enrutar();
});
window.addEventListener('sgf:sesion-expirada', () => { estado.usuario = null; pantallaIngreso(); });
window.addEventListener('sgf:cambiar-clave', () => pantallaCambioClave(true));
iniciar();
