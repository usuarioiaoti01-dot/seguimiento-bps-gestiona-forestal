'use strict';
/**
 * Hitos del plan de trabajo (funciones puras). Un hito equivale a un entregable del TDR y agrupa sus actividades:
 *   HITO 0 - PLAN DE TRABAJO      solo si el TDR exige presentar un plan o cronograma (su actividad es elaborarlo).
 *   HITO n - PRIMER/SEGUNDO… ENTREGABLE  el entregable n de la Orden de Servicio.
 * `actividad.hito_numero` (db/19): null = sin hito (GF2026), 0 = plan de trabajo, n = entregable n. Sin entregables
 * registrados (contrato con adendas) el hito n puede venir del plan (columna «Hito»): agrupa sus actividades, sin fecha límite.
 */
const ORDINAL = ['', 'PRIMER', 'SEGUNDO', 'TERCER', 'CUARTO', 'QUINTO', 'SEXTO', 'SÉPTIMO', 'OCTAVO', 'NOVENO', 'DÉCIMO'];
const DIA = 86400000;

/** «HITO 0 - PLAN DE TRABAJO», «HITO 1 - PRIMER ENTREGABLE», «HITO 12 - ENTREGABLE N.° 12». */
function tituloHito(n) {
  const k = Number(n);
  if (k === 0) return 'HITO 0 - PLAN DE TRABAJO';
  return `HITO ${k} - ${ORDINAL[k] ? `${ORDINAL[k]} ENTREGABLE` : `ENTREGABLE N.° ${k}`}`;
}

/** Nombre del entregable sin el prefijo «Primer entregable:» que suele traer el TDR. */
function nombreSinPrefijo(n) {
  const s = String(n || '');
  const t = s.replace(/^\s*(?:(?:primer|primero|segundo|tercer|tercero|cuarto|quinto|sexto|s[eé]ptimo|octavo|noveno|d[eé]cimo|[uú]nico|\d{1,2}\s*[°º.]?)\s+)?(?:entregable|producto)(?:\s*(?:n[°º.o]*\s*)?\d{1,2})?\s*[:.\-–—]\s*/i, '');
  return t.trim() || s;
}

/** Clave de orden: primero el hito (0, 1, 2…), las actividades sin hito al final. */
const claveHito = (a) => (a && a.hito_numero !== null && a.hito_numero !== undefined && a.hito_numero !== '' ? Number(a.hito_numero) : 999);

const sumar = (iso, n) => new Date(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10);

/**
 * Resumen por hito para el formulario y el PDF.
 * @param {Array} actividades  filas con hito_numero, inicio_plan, fin_plan y dias_habiles (ya ordenadas)
 * @param {Array} entregables  entregables de la OS vigente ({ entregable_servicio_id, numero, nombre, plazo_dias, fecha_limite })
 * @param {{ inicio: string }|null} periodo  para la fecha límite referencial cuando la OS aún no se notificó
 * @returns {Array<{ numero, titulo, nombre, entregable_servicio_id, plazo_dias, fecha_limite, limite_referencial, actividades, dias, inicio, fin, excede }>}
 */
function resumenHitos(actividades, entregables = [], periodo = null) {
  const lista = [];
  const de = (n) => (actividades || []).filter((a) => claveHito(a) === n);
  const hayCero = de(0).length > 0;
  if (hayCero) lista.push({ numero: 0, titulo: tituloHito(0), nombre: 'Elaboración y presentación del plan de trabajo', entregable_servicio_id: null, plazo_dias: null, fecha_limite: null, limite_referencial: false });
  for (const e of [...(entregables || [])].sort((a, b) => a.numero - b.numero)) {
    const real = e.fecha_limite ? String(e.fecha_limite).slice(0, 10) : null;
    const ref = !real && periodo && periodo.inicio && e.plazo_dias ? sumar(periodo.inicio, Number(e.plazo_dias) - 1) : null;
    lista.push({ numero: e.numero, titulo: tituloHito(e.numero), nombre: nombreSinPrefijo(e.nombre), entregable_servicio_id: e.entregable_servicio_id, plazo_dias: e.plazo_dias ?? null, fecha_limite: real || ref, limite_referencial: !real && !!ref });
  }
  // sin entregables registrados (contrato con adendas), los hitos que trae el plan: agrupan sus actividades, sin fecha límite
  if (!(entregables || []).length) {
    const nums = [...new Set((actividades || []).map(claveHito).filter((n) => n > 0 && n < 999))].sort((a, b) => a - b);
    for (const n of nums) lista.push({ numero: n, titulo: tituloHito(n), nombre: `Producto ${n} del TDR`, entregable_servicio_id: null, plazo_dias: null, fecha_limite: null, limite_referencial: false });
  }
  const conHitos = (entregables || []).length || lista.some((h) => h.numero > 0);
  for (const h of lista) {
    const acts = de(h.numero);
    h.actividades = acts.length;
    h.dias = acts.reduce((t, a) => t + (Number(a.dias_habiles ?? a.dias_plan) || 0), 0);
    h.inicio = acts.length ? acts.map((a) => String(a.inicio_plan).slice(0, 10)).sort()[0] : null;
    h.fin = acts.length ? acts.map((a) => String(a.fin_plan).slice(0, 10)).sort().pop() : null;
    h.excede = !!(h.fin && h.fecha_limite && h.fin > h.fecha_limite);
  }
  const sinHito = (actividades || []).filter((a) => claveHito(a) === 999);
  if (sinHito.length && conHitos) lista.push({ numero: null, titulo: 'SIN HITO ASIGNADO', nombre: 'Indique a qué entregable aporta cada una', entregable_servicio_id: null, actividades: sinHito.length, dias: sinHito.reduce((t, a) => t + (Number(a.dias_habiles ?? a.dias_plan) || 0), 0), inicio: null, fin: null, excede: false, fecha_limite: null });
  return lista;
}

/** Qué impide enviar o aprobar el plan: actividades sin hito y hitos (entregables) sin actividades. */
function faltantesHitos(actividades, entregables = []) {
  if (!(entregables || []).length) return [];
  const out = [];
  const sin = (actividades || []).filter((a) => claveHito(a) === 999);
  if (sin.length) out.push(`Asigne el hito a la${sin.length === 1 ? '' : 's'} actividad${sin.length === 1 ? '' : 'es'} ${sin.map((a) => a.numero).join(', ')}`);
  for (const e of [...entregables].sort((a, b) => a.numero - b.numero)) {
    if (!(actividades || []).some((a) => claveHito(a) === Number(e.numero))) out.push(`El ${tituloHito(e.numero)} no tiene actividades`);
  }
  return out;
}

/** Estados en que el entregable ya fue presentado (aunque espere conformidad o tenga observaciones). */
const PRESENTADOS = ['PRESENTADO', 'EN_REVISION', 'OBSERVADO', 'SUBSANADO', 'CONFORME'];
const f10 = (v) => (v ? String(v).slice(0, 10) : null);
const subsJson = (a) => { try { const x = JSON.parse((a && a.subactividades) || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };

/**
 * Actividades que concluye la presentación de un entregable (su hito) y cómo quedan.
 *   REGULARIZACION  (el plan se aprueba con el entregable ya presentado) todas las del hito: concluidas, con fin real en
 *                   su fin del plan (o la fecha de presentación, si es anterior); el profesional ya no puede modificarlas.
 *   PRESENTACION    (el entregable se presenta con el plan en seguimiento) solo las que seguían pendientes o en curso:
 *                   concluidas en la fecha de presentación.
 * El inicio real se conserva si no es posterior al fin; si no, el inicio del plan (o el mismo fin). Las subactividades
 * quedan al 100 %. No devuelve las que ya están exactamente así (idempotente).
 * @returns {Array<{ actividad_id, numero, revision, cambios }>}
 */
function cierresPorEntregable({ actividades, plan, entregable, tipo, fecha }) {
  if (!plan || !entregable || !fecha) return [];
  const n = Number(entregable.numero);
  const delHito = (a) => (a.hito_numero !== null && a.hito_numero !== undefined && a.hito_numero !== '' ? Number(a.hito_numero) === n : a.entregable_servicio_id === entregable.entregable_servicio_id);
  const out = [];
  for (const a of (actividades || []).filter((x) => x.plan_id === plan.plan_id && x.activo !== 0 && x.activo !== false && x.estado !== 'ANULADA' && !x.es_resumen && delHito(x))) {
    const concluida = a.estado === 'CONCLUIDA';
    if (tipo === 'PRESENTACION' && concluida) continue;
    // las fechas reales que puso una regularización anterior las calculó el sistema: se vuelven a calcular
    const delSistema = a.cierre_entregable === 'REGULARIZACION' && tipo === 'REGULARIZACION';
    const finPrevio = delSistema ? null : f10(a.fin_real); const finPlan = f10(a.fin_plan);
    // no pudo terminar después de presentarse el entregable. En la regularización no se sabe el día real: se toma el fin
    // del plan si cae antes de la presentación (sin atrasos ficticios); al presentar, las pendientes terminan ese día.
    const fin = concluida && finPrevio && finPrevio <= fecha ? finPrevio
      : tipo === 'REGULARIZACION' && finPlan && finPlan < fecha ? finPlan : fecha;
    const iniPrevio = delSistema ? null : f10(a.inicio_real); const iniPlan = f10(a.inicio_plan);
    const inicio = iniPrevio && iniPrevio <= fin ? iniPrevio : iniPlan && iniPlan <= fin ? iniPlan : fin;
    const subs = subsJson(a);
    const cambios = { estado: 'CONCLUIDA', avance: 100, inicio_real: inicio, fin_real: fin, cierre_entregable: tipo };
    if (subs.length && subs.some((s) => Number(s.a) !== 100)) cambios.subactividades = JSON.stringify(subs.map((s) => ({ ...s, a: 100 })));
    const igual = concluida && Number(a.avance) === 100 && f10(a.inicio_real) === inicio && f10(a.fin_real) === fin && a.cierre_entregable === tipo && !cambios.subactividades;
    if (!igual) out.push({ actividad_id: a.actividad_id, numero: a.numero, revision: a.revision, cambios });
  }
  return out;
}

/**
 * Entregable al que aporta una actividad: el de su `entregable_servicio_id` o, si no, el de su hito (número del
 * entregable) entre los de la contratación del plan (`contrato_id`; sin ella, el de la contratación más reciente).
 * El HITO 0 (plan de trabajo) y las actividades sin hito no tienen entregable.
 */
function entregableDeActividad(a, entregables, contrato_id = null) {
  const vivos = (entregables || []).filter((e) => e.activo !== 0 && e.activo !== false);
  if (a.entregable_servicio_id) { const e = vivos.find((x) => x.entregable_servicio_id === Number(a.entregable_servicio_id)); if (e) return e; }
  if (a.hito_numero === null || a.hito_numero === undefined || a.hito_numero === '' || Number(a.hito_numero) === 0) return null;
  const n = Number(a.hito_numero);
  const cands = vivos.filter((e) => Number(e.numero) === n && (!contrato_id || e.contrato_id === Number(contrato_id)));
  return cands.sort((x, y) => y.contrato_id - x.contrato_id)[0] || null;
}

/**
 * Actividad cerrada por la conformidad de su entregable: el equipo ya dio la conformidad al producto, así que la
 * actividad queda concluida y nadie la modifica. Devuelve `{ numero, fecha, ref }` del entregable o null.
 */
function cierreConformidad(a, entregables, contrato_id = null) {
  if (!a || a.es_resumen) return null;
  const e = entregableDeActividad(a, entregables, contrato_id);
  return e && e.estado === 'CONFORME' ? { entregable_servicio_id: e.entregable_servicio_id, numero: Number(e.numero), fecha: f10(e.fecha_conformidad), ref: e.conformidad_ref || null } : null;
}

module.exports = { tituloHito, nombreSinPrefijo, claveHito, resumenHitos, faltantesHitos, cierresPorEntregable, entregableDeActividad, cierreConformidad, PRESENTADOS, ORDINAL };
