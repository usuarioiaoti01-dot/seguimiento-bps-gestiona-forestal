// Utilidades de interfaz: API, formato, avisos, modales y markdown seguro.

export const estado = { usuario: null, ia: false, modo: '', corte: '', proyecto_id: null, proyectos: [] };
try { const g = Number(localStorage.getItem('sgf_proyecto')); if (g) estado.proyecto_id = g; } catch { /* sin almacenamiento */ }
// Las consultas por profesional de estas rutas se acotan al proyecto elegido en el encabezado
const FILTRADAS = /^\/(estado|adendas|linea-base)(\?|$)/;

export async function api(metodo, ruta, cuerpo) {
  if (metodo === 'GET' && estado.proyecto_id && FILTRADAS.test(ruta) && !/proyecto_id=/.test(ruta)) ruta += `${ruta.includes('?') ? '&' : '?'}proyecto_id=${estado.proyecto_id}`;
  const r = await fetch(`/api${ruta}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', 'X-SGF': '1' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    credentials: 'same-origin',
    cache: 'no-store', // sin caché ni revalidación: el proxy de IIS podía devolver «304» con una respuesta vieja
  });
  let datos = null;
  try { datos = await r.json(); } catch { /* sin cuerpo */ }
  if (!r.ok) {
    const err = new Error((datos && datos.error) || `Error ${r.status}`);
    err.estado = r.status;
    err.datos = datos || {};
    if (r.status === 401 && !ruta.startsWith('/auth/')) window.dispatchEvent(new Event('sgf:sesion-expirada'));
    if (r.status === 403 && datos && datos.cambiarClave) window.dispatchEvent(new Event('sgf:cambiar-clave'));
    throw err;
  }
  return datos;
}

/** Envía y, si el servidor exige motivo (reprogramación/anulación), lo pide y reintenta. */
export async function enviarConMotivo(metodo, ruta, cuerpo, titulo = 'Motivo del cambio') {
  try {
    return await api(metodo, ruta, cuerpo);
  } catch (err) {
    if (err.estado === 400 && err.datos.requiereMotivo) {
      const motivo = await pedirTexto(titulo, err.message, 'Ej.: Reprogramado por dependencia con el módulo de sedes (acta de reunión 05/11)');
      if (!motivo) throw Object.assign(new Error('Cambio cancelado'), { cancelado: true });
      return api(metodo, ruta, { ...cuerpo, motivo });
    }
    throw err;
  }
}

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const ff = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
export const ffc = (s) => { if (!s) return '—'; const [, m, d] = String(s).slice(0, 10).split('-'); return `${d}/${m}`; };
export const fh = (s) => { if (!s) return '—'; const d = new Date(s); return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' }); };
// coma decimal en los textos (81,8 %), como el resto de la interfaz
export const pct = (n) => (n === null || n === undefined ? '—' : `${String(Math.round(Number(n) * 10) / 10).replace('.', ',')} %`);
export const dia = (s) => Math.round(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / 86400000);
// Perfiles: PROFESIONAL (1) < JEFE_PROYECTO (2) < ADMIN (3). LECTOR y EDITOR son alias de nivel (1 y 2) que usan las vistas.
const NIVEL = { PROFESIONAL: 1, LECTOR: 1, JEFE_PROYECTO: 2, EDITOR: 2, ADMIN: 3 };
export const puede = (rol) => (NIVEL[estado.usuario?.rol] || 0) >= NIVEL[rol];
export const esProfesional = () => estado.usuario?.rol === 'PROFESIONAL';
/** Alertas cuya acción es del equipo del proyecto, no del profesional (p. ej. la conformidad de un entregable ya presentado). */
export const ALERTAS_DEL_EQUIPO = ['CONFORMIDAD_FUERA_DE_PLAZO'];
export const alertaDelEquipo = (a) => ALERTAS_DEL_EQUIPO.includes(a.codigo);
/** Alertas altas que cuentan para quien mira: al profesional no se le cuentan las que debe resolver el equipo. */
export const alertasAltas = (alertas) => (alertas || []).filter((a) => a.prioridad === 'ALTA' && !(esProfesional() && alertaDelEquipo(a))).length;
export const NOMBRE_PERFIL = { DIRECTOR_OTI: 'Director OTI', ADMIN: 'Administrador', JEFE_PROYECTO: 'Jefe de Proyecto', PROFESIONAL: 'Profesional' };
/** Perfil con el que se ingresó (el Director OTI actúa con los permisos del Administrador: `rol` es ADMIN). */
export const perfilActual = () => estado.usuario?.perfil || estado.usuario?.rol;

export const ETIQ = {
  ALINEADA: ['Alineada', 'b-verde'], REASIGNADA: ['Reasignada', 'b-azul'], NUEVA: ['Nueva', 'b-ambar'], TRANSVERSAL: ['Transversal', 'b-gris'],
  PENDIENTE: ['Pendiente', 'b-gris'], EN_CURSO: ['En curso', 'b-azul'], CONCLUIDA: ['Concluida', 'b-verde'], SUSPENDIDA: ['Suspendida', 'b-ambar'], ANULADA: ['Anulada', 'b-gris'],
  ATRASADA: ['Atrasada', 'b-rojo'], SIN_INICIAR_VENCIDA: ['Sin iniciar (vencida)', 'b-rojo'], PROGRAMADA: ['Programada', 'b-gris'], EN_PLAZO: ['En plazo', 'b-verde'],
  FIRMADA: ['Firmada', 'b-verde'], ANUNCIADA: ['Anunciada', 'b-ambar'], EN_TRAMITE: ['En trámite', 'b-azul'],
  POR_REGISTRAR: ['Por registrar', 'b-ambar'], RECIBIDO: ['Recibido', 'b-azul'], OBSERVADO: ['Observado', 'b-rojo'], APROBADO: ['Aprobado', 'b-verde'],
  EN_FORMULACION: ['En formulación', 'b-ambar'], EN_REVISION_JEFE: ['En revisión del Jefe de Proyecto', 'b-azul'], EN_REVISION_ADMIN: ['En revisión del Director OTI', 'b-azul'],
  BORRADOR: ['Borrador', 'b-ambar'], RECHAZADO: ['Rechazado', 'b-rojo'],
  CONCLUIDO: ['Concluido', 'b-verde'], CUBIERTO: ['Cubierto', 'b-azul'], NO_CUBIERTO: ['No cubierto', 'b-rojo'],
  ALTA: ['Alta', 'b-rojo'], MEDIA: ['Media', 'b-ambar'], BAJA: ['Baja', 'b-gris'],
  VERDE: ['En plazo', 'b-verde'], AMBAR: ['Holgura baja', 'b-ambar'], ROJO: ['Excede vigencia', 'b-rojo'], GRIS: ['Sin plan', 'b-gris'],
};
export const badge = (k, texto) => { const [t, c] = ETIQ[k] || [k, 'b-gris']; return `<span class="badge ${c}">${esc(texto || t)}</span>`; };
export const semaforo = (s) => `<span class="punto p-${esc(s || 'GRIS')}" title="${esc((ETIQ[s] || [s])[0])}"></span>`;

export function diasBadge(n) {
  if (n === null || n === undefined) return '—';
  const c = n < 0 ? 'b-rojo' : n <= 10 ? 'b-rojo' : n <= 15 ? 'b-ambar' : 'b-gris';
  return `<span class="badge ${c} num">${n < 0 ? `vencida hace ${-n} d` : `${n} d`}</span>`;
}
export function holguraBadge(n) {
  if (n === null || n === undefined) return '<span class="mut2">—</span>';
  const c = n < 0 ? 'b-rojo' : n < 5 ? 'b-ambar' : 'b-verde';
  return `<span class="badge ${c} num">${n > 0 ? '+' : ''}${n} d</span>`;
}
export function barraAvance(real, esperado) {
  const r = Math.max(0, Math.min(100, Number(real) || 0));
  const e = Math.max(0, Math.min(100, Number(esperado) || 0));
  return `<div class="avance" title="Real ${pct(r)} · esperado ${pct(e)}"><div class="pista"><div class="real" style="width:${r}%"></div><div class="esp" style="left:${e}%"></div></div><small class="num">${pct(r)} <span class="mut2">/ esp. ${pct(e)}</span></small></div>`;
}

export function titulo(t, sub = '') {
  const el = document.getElementById('titulo');
  if (el) el.innerHTML = `<h1>${esc(t)}</h1>${sub ? `<small>${sub}</small>` : ''}`;
}
/** Botones propios de la vista en la cabecera (a la izquierda de «Corte al» y «Asistente IA»); se vacía al cambiar de vista. */
export function accionesCabecera(html = '') {
  const el = document.getElementById('cab-extra');
  if (el) el.innerHTML = html;
  return el;
}

/** Semáforo con glifo + texto (nunca solo color): nivel OTI Visual, glifo y etiqueta. */
export const SEMAFORO = {
  ROJO: { nivel: 'risk', glifo: '▲', texto: 'Atrasado o en riesgo' },
  AMBAR: { nivel: 'warn', glifo: '●', texto: 'Requiere atención' },
  VERDE: { nivel: 'ok', glifo: '✓', texto: 'En plazo' },
  AZUL: { nivel: 'ok', glifo: '✓', texto: 'En plazo' },
  GRIS: { nivel: 'none', glifo: '–', texto: 'Sin seguimiento' },
};
export const semInfo = (s) => SEMAFORO[s] || SEMAFORO.GRIS;
export const insignia = (s, texto) => { const x = semInfo(s); return `<span class="ins ins-${x.nivel}"><span aria-hidden="true">${x.glifo}</span>${esc(texto || x.texto)}</span>`; };

/** Panel lateral derecho (400 px) con velo; se cierra con Esc, con el velo o con «Cerrar». */
export function panelLateral({ titulo: t, contenido }) {
  document.querySelectorAll('.panel-lateral, .velo-panel').forEach((x) => x.remove());
  const velo = document.createElement('div'); velo.className = 'velo-panel';
  const p = document.createElement('aside'); p.className = 'panel-lateral'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-modal', 'true'); p.setAttribute('aria-label', t);
  p.innerHTML = `<div class="pl-cab"><h2>${esc(t)}</h2><button type="button" class="btn peq" data-cerrar>Cerrar</button></div><div class="pl-cuerpo">${contenido}</div>`;
  const cerrar = () => { p.remove(); velo.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape') cerrar(); };
  velo.onclick = cerrar; p.querySelector('[data-cerrar]').onclick = cerrar;
  document.addEventListener('keydown', tecla);
  document.body.append(velo, p);
  p.querySelector('[data-cerrar]').focus();
  return { cerrar, el: p };
}

export function aviso(texto, tipo = '') {
  const el = document.createElement('div');
  el.className = `aviso ${tipo}`;
  el.textContent = texto;
  document.getElementById('avisos').appendChild(el);
  setTimeout(() => el.remove(), tipo === 'error' ? 7000 : 3500);
}
export const fallo = (err) => { if (!err.cancelado) aviso(err.message, 'error'); };

/** Modal genérico. contenido: HTML; botones: [{texto, clase, valor}] ; devuelve promesa con {valor, form}. */
export function modal({ titulo, contenido, botones = [{ texto: 'Cerrar', valor: null }], ancho, cerrarTexto = true, textoCerrar = 'Cerrar' }) {
  return new Promise((resolver) => {
    const velo = document.createElement('div');
    velo.className = 'velo';
    velo.innerHTML = `<div class="modal" role="dialog" aria-modal="true" ${ancho ? `style="width:min(${ancho}px,100%)"` : ''}>
      <div class="cab"><h2>${esc(titulo)}</h2><button class="cerrar${cerrarTexto ? ' texto' : ''}" aria-label="${esc(textoCerrar)}">${cerrarTexto ? esc(textoCerrar) : '×'}</button></div>
      <form class="cuerpo" novalidate>${contenido}</form>
      ${botones.length ? `<div class="pie">${botones.map((b, i) => `<button type="button" class="btn ${b.clase || ''}" data-i="${i}">${esc(b.texto)}</button>`).join('')}</div>` : ''}</div>`;
    const cerrar = (valor) => { velo.remove(); document.removeEventListener('keydown', tecla); resolver({ valor, form: velo.querySelector('form'), datos: datosForm(velo.querySelector('form')) }); };
    const tecla = (e) => { if (e.key === 'Escape' && velo === [...document.querySelectorAll('.velo')].pop()) cerrar(null); };
    document.addEventListener('keydown', tecla);
    velo.querySelector('.cerrar').onclick = () => cerrar(null);
    velo.addEventListener('mousedown', (e) => { if (e.target === velo) cerrar(null); });
    velo.querySelectorAll('.pie button').forEach((b) => { b.onclick = () => cerrar(botones[b.dataset.i].valor); });
    velo.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); const prim = botones.find((b) => b.clase && b.clase.includes('prim')); if (prim) cerrar(prim.valor); });
    document.body.appendChild(velo);
    const primero = velo.querySelector('input, select, textarea');
    if (primero) primero.focus();
  });
}
export function datosForm(form) {
  const out = {};
  if (!form) return out;
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked ? 1 : 0;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; } // solo la opción elegida
    else out[el.name] = el.value === '' ? null : el.value;
  }
  return out;
}
export async function pedirTexto(titulo, explicacion, ejemplo = '') {
  const r = await modal({
    titulo,
    contenido: `<p class="mut" style="margin:0">${esc(explicacion)}</p><div class="campo"><label>Motivo (quedará en la bitácora)</label><textarea name="texto" placeholder="${esc(ejemplo)}" required></textarea></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Confirmar', clase: 'prim', valor: 'ok' }],
  });
  return r.valor === 'ok' ? (r.datos.texto || '').trim() : null;
}
export const opciones = (lista, actual) => lista.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(actual ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');

/** Markdown mínimo y seguro (se escapa primero): títulos, negrita, cursiva, listas, tablas, código. */
export function markdown(texto) {
  const lineas = esc(texto || '').split(/\r?\n/);
  const out = [];
  let lista = null;
  let tabla = [];
  const inline = (s) => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
  const cerrarLista = () => { if (lista) { out.push(`</${lista}>`); lista = null; } };
  const cerrarTabla = () => {
    if (!tabla.length) return;
    const filas = tabla.filter((f) => !/^\s*\|?\s*:?-{2,}/.test(f));
    const celdas = (f) => f.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => inline(c.trim()));
    out.push(`<div class="tabla-env"><table><thead><tr>${celdas(filas[0]).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${filas.slice(1).map((f) => `<tr>${celdas(f).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    tabla = [];
  };
  for (const l of lineas) {
    if (/^\s*\|.*\|\s*$/.test(l)) { cerrarLista(); tabla.push(l); continue; }
    cerrarTabla();
    let m;
    if ((m = l.match(/^\s*#{1,4}\s+(.*)$/))) { cerrarLista(); out.push(`<p><b>${inline(m[1])}</b></p>`); }
    else if ((m = l.match(/^\s*[-*•]\s+(.*)$/))) { if (lista !== 'ul') { cerrarLista(); out.push('<ul>'); lista = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { if (lista !== 'ol') { cerrarLista(); out.push('<ol>'); lista = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!l.trim()) { cerrarLista(); }
    else { cerrarLista(); out.push(`<p>${inline(l)}</p>`); }
  }
  cerrarTabla(); cerrarLista();
  return out.join('');
}

/**
 * Avatares de los asistentes de IA (misma familia: losa redondeada y el destello del ícono «ia»).
 *   general     · Asistente de seguimiento: consulta, simula y propone sobre todo el sistema (verde SERFOR).
 *   formulacion · Asistente de formulación: lee los documentos y arma el plan de trabajo (azul andino; hoja con
 *                 barras de cronograma y el destello en la esquina).
 * Solo tokens: se ven bien en claro y oscuro.
 */
export const ASISTENTES = {
  general: { nombre: 'Asistente de seguimiento', lema: 'Consulta, simula y propone sobre todo el sistema; usted aprueba' },
  formulacion: { nombre: 'Asistente de formulación', lema: 'Lee sus documentos y arma el plan de trabajo' },
};
const SVG_AVATAR = {
  general: `<rect width="48" height="48" rx="12" style="fill:var(--brand)"/>
    <circle cx="24" cy="24" r="16" fill="none" style="stroke:var(--on-brand)" stroke-opacity=".38" stroke-width="1.5" stroke-dasharray="2.5 3.5"/>
    <path d="M22 12.5L24.9 19.6L31.5 22L24.9 24.4L22 31.5L19.1 24.4L12.5 22L19.1 19.6Z" style="fill:var(--on-brand)"/>
    <path d="M33 28.8L34.3 31.7L37.2 33L34.3 34.3L33 37.2L31.7 34.3L28.8 33L31.7 31.7Z" style="fill:var(--on-brand)"/>`,
  formulacion: `<rect width="48" height="48" rx="12" style="fill:var(--today)"/>
    <rect x="10" y="13" width="23" height="25" rx="3.5" style="fill:var(--on-brand)"/>
    <rect x="16" y="10.5" width="11" height="5" rx="2" style="fill:var(--on-brand);stroke:var(--today)" stroke-width="1.5"/>
    <rect x="13.5" y="20" width="9" height="3" rx="1.5" style="fill:var(--today)"/>
    <rect x="18" y="25.5" width="10.5" height="3" rx="1.5" style="fill:var(--today)"/>
    <rect x="13.5" y="31" width="7" height="3" rx="1.5" style="fill:var(--progress)"/>
    <path d="M35.5 8.8L37.3 13.2L41.7 15L37.3 16.8L35.5 21.2L33.7 16.8L29.3 15L33.7 13.2Z" style="fill:var(--on-brand);stroke:var(--today)" stroke-width="1.6" stroke-linejoin="round"/>`,
};
/** Avatar del asistente (`general` o `formulacion`) en `tam` px; decorativo salvo que se pida `etiqueta`. */
export function avatarIA(tipo = 'general', tam = 40, etiqueta = false) {
  const a = ASISTENTES[tipo] || ASISTENTES.general;
  return `<svg class="avatar-ia avatar-ia-${tipo}" viewBox="0 0 48 48" width="${tam}" height="${tam}" ${etiqueta ? `role="img" aria-label="${esc(a.nombre)}"` : 'aria-hidden="true"'}>${SVG_AVATAR[tipo] || SVG_AVATAR.general}</svg>`;
}

export const ICONOS = {
  casa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>',
  tablero: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
  seguimiento: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3 8-8"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/></svg>',
  adendas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
  lb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h10M4 12h16M4 18h7"/><circle cx="18" cy="6" r="2"/><circle cx="15" cy="18" r="2"/></svg>',
  bitacora: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  config: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  ia: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/></svg>',
  libro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M9 9h6M9 13h6"/></svg>',
  editar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  ajustes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>',
  cuadricula: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  calendario: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>',
  ayuda: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/></svg>',
  abajo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  derecha: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  mas: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  lineas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  buscar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
};

export const puedeProyecto = (id = estado.proyecto_id) => estado.usuario?.rol === 'ADMIN' || (estado.usuario?.rol === 'JEFE_PROYECTO' && estado.proyectos.some(p => p.proyecto_id === Number(id) && p.escribe));
