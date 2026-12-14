// Línea base del proyecto continuo (db/24): situaciones, grupos y tipos, compartidos por el paso 2 del registro, la
// vista «Línea base» y el cotejo con el plan. Colores solo desde tokens (tokens.css: claro y oscuro).
import { esc } from '../util.js';

// Las 7 situaciones de una actividad de la línea base, su grupo y lo que implica para el plan de trabajo
export const SIT = {
  CONCLUIDO: { l: 'Concluido y validado', corto: 'Concluido · referencia', g: 'T', fg: 'var(--on-inst)', bg: 'var(--sidebar-inst)', dot: 'var(--sidebar-inst)', imp: 'Solo referencia: no requiere actividad en el plan' },
  POR_CONFORMIDAD: { l: 'Terminado, por conformidad', corto: 'Por conformidad', g: 'T', fg: 'var(--today)', bg: 'var(--today-fill)', dot: 'var(--today)', imp: 'Actividad de cierre: atender la revisión y obtener la conformidad' },
  OBSERVADO: { l: 'Con observaciones', corto: 'Con observaciones', g: 'P', fg: 'var(--warn-ink)', bg: 'var(--warn-fill)', dot: 'var(--warn)', imp: 'Actividad correctiva: levantar observaciones y volver a presentar' },
  EN_DESARROLLO: { l: 'En desarrollo', corto: 'En desarrollo', g: 'P', fg: 'var(--ok-ink)', bg: 'var(--bar-fill)', dot: 'var(--progress)', imp: 'Continuar desde el avance declarado hasta concluir' },
  POR_INICIAR: { l: 'Por iniciar', corto: 'Por iniciar', g: 'N', fg: 'var(--ink-muted)', bg: 'var(--neutral-fill)', dot: 'var(--none)', imp: 'Planificar completa: análisis, desarrollo, pruebas y conformidad' },
  BLOQUEADO: { l: 'Bloqueada, por confirmar', corto: 'Bloqueada', g: 'N', fg: 'var(--risk-ink)', bg: 'var(--risk-fill)', dot: 'var(--risk)', imp: 'Resolver la dependencia antes de planificar' },
  TRASLADADO: { l: 'Pasa al nuevo periodo', corto: 'Pasa al nuevo periodo', g: 'N', fg: 'var(--pending)', bg: 'var(--ingreso-crema)', dot: 'var(--pending)', imp: 'Incorporar como actividad del nuevo periodo' },
};
export const ORDEN_SIT = ['CONCLUIDO', 'POR_CONFORMIDAD', 'OBSERVADO', 'EN_DESARROLLO', 'POR_INICIAR', 'BLOQUEADO', 'TRASLADADO'];
export const GRUPOS_SIT = [
  { k: 'T', t: 'Lo trabajado', d: 'Terminado al corte del documento' },
  { k: 'P', t: 'Pendiente por completar', d: 'Empezado y aún sin cerrar' },
  { k: 'N', t: 'No se llegó a completar', d: 'Sin iniciar, bloqueado o trasladado al nuevo periodo' },
];
export const TIPO = { ANALISIS: ['Análisis', 'var(--today-fill)', 'var(--today)'], DESARROLLO: ['Desarrollo', 'var(--brand-soft)', 'var(--brand-ink)'], AJUSTE: ['Ajuste', 'var(--ingreso-crema)', 'var(--pending)'] };

/** Situación de una actividad (la del consolidado o, en otros formatos, la que corresponde a su estado). */
export const sitDe = (e) => e.situacion_lb || ({ CONCLUIDO: 'CONCLUIDO', PENDIENTE: 'EN_DESARROLLO', NO_COMPLETADO: 'POR_INICIAR' })[e.estado] || 'POR_INICIAR';
export const estiloSit = (s) => `background:${SIT[s].bg};color:${SIT[s].fg}`;
export const insigniaSit = (s, corto = false) => `<span class="badge" style="${estiloSit(s)}">${esc(corto ? SIT[s].corto : SIT[s].l)}</span>`;
/** Tareas de la actividad (db/25), plegadas: «N tareas» y al abrir la lista en el orden del documento (cada tarea conserva su numeración). */
export function listaTareas(e, abierta = false) {
  const t = Array.isArray(e && e.tareas) ? e.tareas : [];
  if (!t.length) return '';
  return `<details class="lb-tareas"${abierta ? ' open' : ''} style="font-size:12px;line-height:17px"><summary style="cursor:pointer;color:var(--brand-ink);font-weight:600">${t.length} ${t.length === 1 ? 'tarea' : 'tareas'}</summary>
    <ul style="margin:4px 0 0;padding-left:18px;list-style:disc;display:flex;flex-direction:column;gap:3px;color:var(--ink)">${t.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>`;
}
export const insigniaTipo = (t) => { const x = TIPO[t] || TIPO.DESARROLLO; return `<span class="badge" style="background:${x[1]};color:${x[2]}">${x[0]}</span>`; };

/** Qué implica la actividad para el plan de trabajo del profesional. */
export function implica(e) {
  const s = sitDe(e); const av = Number(e.avance_corte ?? e.avance ?? 0);
  if (s === 'EN_DESARROLLO') return av >= 100 ? 'Continuar: el documento dice 100 %, confirmar el avance real' : `Continuar: falta ${Math.round(100 - av)} % para concluir`;
  return SIT[s].imp;
}

/** Barra apilada por situación ({ situación: cantidad }). */
export function barraSit(cuenta, alto = 14) {
  const partes = ORDEN_SIT.filter((k) => cuenta[k]).map((k) => `<div style="flex:${cuenta[k]} 1 0;background:${SIT[k].dot}" title="${esc(SIT[k].l)}: ${cuenta[k]}"></div>`).join('');
  return `<div aria-hidden="true" style="display:flex;height:${alto}px;border-radius:${alto / 2}px;overflow:hidden;gap:2px">${partes}</div>`;
}
export const contarSit = (lista) => { const c = {}; ORDEN_SIT.forEach((k) => { c[k] = 0; }); lista.forEach((e) => { c[sitDe(e)] += 1; }); return c; };
export const enGrupo = (lista, g) => lista.filter((e) => SIT[sitDe(e)].g === g);

/** Agrupa las actividades por requerimiento (N° del documento; sin él, cada actividad es su propio requerimiento). */
export function porRequerimiento(lista) {
  const grupos = new Map();
  lista.forEach((e, i) => {
    // en las líneas base registradas (db/26, sin proyecto) el grupo es de cada línea base: no se mezclan
    const lb = e.linea_base_id && !e.proyecto_id ? `l${e.linea_base_id}` : '';
    const k = e.requerimiento_grupo != null ? `${lb}g${e.requerimiento_grupo}` : `a${e.entregable_id ?? i}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  });
  return [...grupos.values()].map((acts) => ({
    acts, codigos: [...new Set(acts.map((a) => a.requerimiento_codigo || a.edt).filter(Boolean))].join(' · ') || '—',
    nombre: acts[0].requerimiento_nombre || acts[0].nombre,
  }));
}

// ---------------------------------------------------------------- ¿la actividad es de este profesional?
const palabras = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-zñ]+/).filter((p) => p.length >= 3 && !['del', 'las', 'los'].includes(p));
function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/**
 * El responsable que indica el documento («Jenrry Montalbán», «A. Sosa / E. Villanueva») es el profesional si cada
 * palabra de alguno de los nombres anotados está en sus nombres y apellidos (sin tildes; admite una letra distinta en
 * palabras cortas y dos en las largas). Solo compara personas: el perfil no cuenta.
 */
export function responsableEs(responsable, nombres) {
  const suyas = palabras(nombres);
  if (!suyas.length) return false;
  const parecida = (p) => suyas.some((s) => s === p || distancia(s, p) <= (p.length <= 5 ? 1 : 2));
  return String(responsable || '').split(/\s*(?:[/,;|&+]|\s-\s|\by\b)\s*/i).some((parte) => {
    const ps = palabras(parte);
    return ps.length > 0 && ps.every(parecida);
  });
}

// ---------------------------------------------------------------- años de la línea base registrada (db/26)
/**
 * Año sugerido para una actividad leída (la misma regla que anioSugerido del servidor): lo indicado; lo trasladado, el
 * año que nombre su estado si no es anterior a la referencia o, sin año nombrado, el siguiente cuando la línea base
 * informa del año en curso o de uno pasado; si no, la referencia.
 */
export function anioPorDefecto(e, ref) {
  if (Number.isInteger(Number(e.anio)) && e.anio) return Number(e.anio);
  if (e.situacion_lb !== 'TRASLADADO') return ref;
  const m = String(`${e.estado_desarrollo || ''} ${e.estado_revision || ''}`).match(/(?<!\d)20\d{2}(?!\d)/g);
  const dicho = m ? Number(m[m.length - 1]) : null;
  if (dicho && dicho >= ref) return dicho;
  return ref > new Date().getFullYear() ? ref : ref + 1;
}
/** Años que se ofrecen al programar: desde uno antes de la referencia hasta cinco después. */
export const aniosOfrecidos = (ref) => Array.from({ length: 7 }, (_, i) => ref - 1 + i);
/** Insignia del año (el en curso en verde; los futuros en azul andino; los pasados en gris). */
export const insigniaAnio = (a) => { const hoy = new Date().getFullYear(); const n = Number(a); const est = !n ? 'background:var(--neutral-fill);color:var(--ink-muted)' : n === hoy ? 'background:var(--brand-soft);color:var(--brand-ink)' : n > hoy ? 'background:var(--today-fill);color:var(--today)' : 'background:var(--neutral-fill);color:var(--ink-muted)'; return `<span class="badge" style="${est}">${n || 'Sin año'}</span>`; };
