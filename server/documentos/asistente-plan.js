'use strict';
/**
 * Asistente de formulación del plan de trabajo (funciones puras).
 *
 * Reúne lo que se leyó de los documentos (un plan ya elaborado en Excel/CSV, o lo que el asistente de IA encontró en
 * PDF/Word: un plan, o las actividades y los entregables del TDR) y arma la propuesta del plan:
 *   - `componerPlan({ fuentes, entregables, periodo })` elige la mejor base (un plan elaborado antes que actividades
 *     derivadas del TDR), vincula cada actividad con su entregable y, si faltan los días de una actividad que aporta a
 *     un entregable, los estima con la ventana del entregable (días hábiles entre el plazo del anterior y el suyo).
 *   - `dictaminar(actividades)`: COMPLETO (todo listo para generar el plan), PARCIAL (sirve una parte: se muestra y se
 *     pide lo faltante) o INSUFICIENTE (no hay con qué: se formula a mano con las opciones de la vista).
 * Los días son hábiles (1 a 99); las fechas las calcula la formulación, no el documento.
 */
const { aDia, crearCalendario } = require('../motor/calendario');
const { claveHito, tituloHito } = require('../hitos');

const DIA = 86400000;
const sumarDias = (iso, n) => new Date(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10);

/**
 * Días hábiles de cada entregable: desde el día siguiente al plazo del entregable anterior hasta el suyo (plazos en días
 * calendario contados desde el inicio del periodo), sin contar feriados. Map numero → { dias, desde, hasta }.
 */
function ventanasEntregables(entregables, inicio, feriados = []) {
  const m = new Map();
  if (!inicio) return m;
  const cal = crearCalendario({ tipo: 'HABILES', feriados });
  let previo = 0;
  for (const e of [...(entregables || [])].filter((x) => Number(x.plazo_dias) > 0).sort((a, b) => a.plazo_dias - b.plazo_dias)) {
    const desde = sumarDias(inicio, previo);
    const hasta = sumarDias(inicio, Number(e.plazo_dias) - 1);
    const dias = cal.duracion(aDia(desde), aDia(hasta));
    if (dias) m.set(Number(e.numero), { dias, desde, hasta });
    previo = Number(e.plazo_dias);
  }
  return m;
}

const valida = (a) => !!a && a.valida;
const puntaje = (f) => (f.plan.actividades || []).reduce((t, a) => t + 1 + (a.dias ? 1 : 0) + (a.producto || (a.subactividades || []).length ? 1 : 0), 0);

/**
 * Asigna el hito a las actividades que no lo tienen según sus días: cada una va al primer entregable cuya ventana
 * acumulada (días hábiles desde el inicio) alcanza el día en que termina. Las marca para revisión.
 */
function asignarHitosPorDias(actividades, entregables = [], periodo = null, feriados = []) {
  const ventanas = periodo ? ventanasEntregables(entregables, periodo.inicio, feriados) : new Map();
  if (!ventanas.size) return actividades;
  const cortes = []; let acum = 0;
  for (const [numero, v] of [...ventanas].sort((a, b) => a[0] - b[0])) { acum += v.dias; cortes.push({ numero, hasta: acum }); }
  const porNumero = new Map((entregables || []).map((e) => [Number(e.numero), e]));
  let usados = 0;
  for (const a of actividades) {
    usados += Number(a.dias) || 0;
    const termina = usados;
    if (a.hito_numero !== null && a.hito_numero !== undefined) continue;
    if (!a.dias) continue;
    // va al primer entregable cuyo plazo acumulado alcanza el día en que termina (el que debe cumplir)
    const c = cortes.find((x) => x.hasta >= termina) || cortes[cortes.length - 1];
    const ent = porNumero.get(c.numero);
    a.hito_numero = c.numero; a.entregable_numero = c.numero; a.entregable_servicio_id = ent ? ent.entregable_servicio_id : null;
    (a.advertencias = a.advertencias || []).push(`Hito asignado por sus días (${tituloHito(c.numero)}): revíselo`);
  }
  return actividades;
}

/**
 * Hito que el documento (o la IA) indica para una actividad (`entregable_numero`): 0 = plan de trabajo; n = el entregable
 * n de la Orden de Servicio. Sin entregables registrados (p. ej. contrato con adendas) el hito n se conserva tal cual: agrupa
 * las actividades de ese producto del TDR, sin fecha límite. Con entregables, un n que no existe queda sin hito.
 */
function hitoDeDocumento(numero, entregables = []) {
  const n = numero === null || numero === undefined || numero === '' ? NaN : Number(numero);
  const nada = { hito_numero: null, entregable_numero: null, entregable_servicio_id: null };
  if (!Number.isInteger(n) || n < 0 || n > 99) return nada;
  if (n === 0) return { hito_numero: 0, entregable_numero: null, entregable_servicio_id: null };
  const ent = (entregables || []).find((e) => Number(e.numero) === n);
  if (ent) return { hito_numero: ent.numero, entregable_numero: ent.numero, entregable_servicio_id: ent.entregable_servicio_id };
  return (entregables || []).length ? nada : { hito_numero: n, entregable_numero: n, entregable_servicio_id: null };
}

const ES_PLAN = /\b(plan de trabajo|cronograma de (trabajo|actividades))\b/i;

/**
 * @param {Array<{ archivo: string, tipo: 'PLAN'|'DERIVADO', plan: { actividades, area_usuaria?, supuestos? } }>} fuentes
 *   una por documento (o por grupo de documentos leídos juntos por la IA); `tipo` PLAN = plan ya elaborado.
 * @param {Array<{ entregable_servicio_id, numero, nombre, plazo_dias }>} entregables de la Orden de Servicio vigente
 * @param {{ inicio: string, dias_habiles: number }} periodo
 * @param {{ exigido: boolean, plazo_dias: number|null }|null} planTrabajo  si el TDR exige presentar un plan de trabajo:
 *   HITO 0 con la elaboración del plan (los días que el TDR da para presentarlo). Sin el plan presentado, lo derivado
 *   del TDR queda como provisional: el plan presentado es el que se usa para formular los hitos siguientes.
 * @returns {{ base: string|null, archivos: string[], actividades: Array, area_usuaria, supuestos, hito0 }}
 */
function componerPlan({ fuentes, entregables = [], periodo = null, feriados = [], planTrabajo = null }) {
  const conActs = (fuentes || []).filter((f) => f && f.plan && (f.plan.actividades || []).length);
  // un plan ya elaborado manda; si no lo hay, las actividades que la IA derivó del TDR
  const planes = conActs.filter((f) => f.tipo === 'PLAN').sort((a, b) => puntaje(b) - puntaje(a));
  const elegida = planes[0] || conActs.filter((f) => f.tipo !== 'PLAN').sort((a, b) => puntaje(b) - puntaje(a))[0] || null;
  const exigido = !!(planTrabajo && planTrabajo.exigido);
  if (!elegida && !exigido) return { base: null, archivos: [], actividades: [], area_usuaria: null, supuestos: null, hito0: null };
  const actividades = (elegida ? elegida.plan.actividades : []).map((a) => {
    const h = hitoDeDocumento(a.entregable_numero, entregables);
    return {
      descripcion: a.descripcion, producto: a.producto || '', dias: a.dias ?? null,
      subactividades: (a.subactividades || []).map((s) => ({ texto: s.texto, dias: s.dias ?? null, producto: s.producto || '' })),
      hito_numero: h.hito_numero, entregable_numero: h.entregable_numero, entregable_servicio_id: h.entregable_servicio_id,
      origen: elegida.tipo === 'PLAN' ? 'DOCUMENTO' : 'DERIVADA', estimada: false, provisional: false,
      advertencias: [...(a.advertencias || [])].filter((w) => !/no indica los días/.test(w)),
    };
  });
  // HITO 0 - PLAN DE TRABAJO: lo exige el TDR → la elaboración del plan, con los días que da para presentarlo
  let hito0 = null;
  if (exigido) {
    const plazo = Number(planTrabajo.plazo_dias) > 0 ? Number(planTrabajo.plazo_dias) : null;
    const cal = crearCalendario({ tipo: 'HABILES', feriados });
    const diasPlan = plazo && periodo && periodo.inicio ? Math.max(1, Math.min(99, cal.duracion(aDia(periodo.inicio), aDia(sumarDias(periodo.inicio, plazo - 1))))) : null;
    let act = actividades.find((a) => a.hito_numero === 0)
      || (elegida && elegida.tipo === 'PLAN' ? actividades.slice(0, 2).find((a) => ES_PLAN.test(a.descripcion) && /elabora|formula|presenta/i.test(a.descripcion)) : null);
    if (!act) {
      act = { descripcion: 'Elaboración y presentación del plan de trabajo', producto: 'Plan de trabajo presentado', dias: diasPlan, subactividades: [], entregable_numero: null, entregable_servicio_id: null, origen: 'TDR', estimada: false, provisional: false, advertencias: [] };
      actividades.unshift(act);
    }
    act.hito_numero = 0; act.entregable_numero = null; act.entregable_servicio_id = null;
    if (!act.dias && diasPlan) act.dias = diasPlan;
    act.advertencias.push(plazo ? `El TDR exige presentar el plan de trabajo en ${plazo} días calendario` : 'El TDR exige presentar el plan de trabajo; indique los días que da para hacerlo');
    hito0 = { plazo_dias: plazo, dias: act.dias || null, presentado: !!(elegida && elegida.tipo === 'PLAN') };
    // sin el plan presentado, lo derivado del TDR es provisional: los hitos siguientes se formulan con ese plan
    if (!hito0.presentado) for (const a of actividades) if (a !== act) { a.provisional = true; a.advertencias.push('Provisional: los hitos siguientes se formulan con el plan de trabajo que presente el profesional'); }
  }
  // días que faltan: se reparten los de la ventana del entregable entre sus actividades sin días
  // (en la primera ventana se descuentan los del HITO 0, que también corren desde el inicio)
  const ventanas = periodo ? ventanasEntregables(entregables, periodo.inicio, feriados) : new Map();
  const primera = [...ventanas.keys()].sort((a, b) => a - b)[0];
  const diasCero = actividades.filter((a) => a.hito_numero === 0).reduce((t, a) => t + (Number(a.dias) || 0), 0);
  for (const [numero, v] of ventanas) {
    const del = actividades.filter((a) => a.hito_numero === numero);
    const sin = del.filter((a) => !a.dias && !(a.subactividades || []).length);
    if (!sin.length) continue;
    const libres = v.dias - del.reduce((t, a) => t + (a.dias || 0), 0) - (numero === primera ? diasCero : 0);
    if (libres < sin.length) continue;
    const cuota = Math.floor(libres / sin.length);
    sin.forEach((a, i) => {
      a.dias = Math.min(99, cuota + (i < libres - cuota * sin.length ? 1 : 0));
      a.estimada = true;
      a.advertencias.push(`Días estimados con el plazo del ${tituloHito(numero)} (${v.dias} días hábiles del ${fechaCorta(v.desde)} al ${fechaCorta(v.hasta)}): revíselos`);
    });
  }
  for (const a of actividades) {
    const suma = (a.subactividades || []).reduce((t, s) => t + (s.dias || 0), 0);
    if ((a.subactividades || []).length && (!a.dias || a.dias < suma)) a.dias = suma || null;
  }
  // actividades sin hito (p. ej. un plan elaborado que no dice a qué entregable aporta cada una): por sus días
  if ((entregables || []).length) asignarHitosPorDias(actividades, entregables, periodo, feriados);
  // orden del plan: por hito, conservando el orden del documento dentro de cada uno
  const ordenadas = actividades.map((a, i) => ({ a, i })).sort((x, y) => claveHito(x.a) - claveHito(y.a) || x.i - y.i).map((x) => x.a);
  for (const a of ordenadas) {
    a.faltantes = faltantesDe(a);
    if ((entregables || []).length && (a.hito_numero === null || a.hito_numero === undefined)) a.faltantes.push('hito');
  }
  return {
    base: elegida ? elegida.tipo : 'TDR', archivos: elegida ? [].concat(elegida.archivo || []) : [],
    actividades: ordenadas, area_usuaria: elegida ? elegida.plan.area_usuaria || null : null, supuestos: elegida ? elegida.plan.supuestos || null : null, hito0,
  };
}

const fechaCorta = (iso) => { const [a, m, d] = String(iso).split('-'); return `${d}/${m}/${a}`; };

/** Datos que le faltan a una actividad para poder registrarla. */
function faltantesDe(a) {
  const f = [];
  if (!String(a.descripcion || '').trim()) f.push('descripcion');
  if (!a.dias) f.push('dias');
  if (!(a.subactividades || []).length && !String(a.producto || '').trim()) f.push('producto');
  for (const s of a.subactividades || []) {
    if (!s.dias && !f.includes('dias_sub')) f.push('dias_sub');
    if (!String(s.producto || '').trim() && !f.includes('producto_sub')) f.push('producto_sub');
  }
  return f;
}

/**
 * COMPLETO: todas las actividades se pueden registrar tal como están. PARCIAL: hay actividades, pero a alguna le faltan
 * datos o no cabe. INSUFICIENTE: no se identificó ninguna actividad.
 */
function dictaminar(actividades) {
  const lista = actividades || [];
  if (!lista.length) return 'INSUFICIENTE';
  // con actividades provisionales (el TDR exige un plan de trabajo que aún no se presentó) el plan no está completo
  return lista.every(valida) && !lista.some((a) => a.provisional) ? 'COMPLETO' : 'PARCIAL';
}

const ROTULO_FALTANTE = {
  descripcion: 'la descripción', dias: 'los días hábiles', producto: 'el producto o evidencia verificable',
  dias_sub: 'los días de alguna subactividad', producto_sub: 'el producto de alguna subactividad',
  hito: 'el hito (entregable)',
};

/** Lo que el asistente pide para completar el plan (sin repetir y en lenguaje llano). */
function pedidos({ actividades, faltantesIA = [], diasPeriodo = null }) {
  const out = [];
  const cuenta = {};
  for (const a of actividades || []) for (const k of a.faltantes || []) cuenta[k] = (cuenta[k] || 0) + 1;
  for (const [k, n] of Object.entries(cuenta)) out.push(`Indique ${ROTULO_FALTANTE[k] || k} de ${n} actividad${n === 1 ? '' : 'es'}`);
  const total = (actividades || []).reduce((t, a) => t + (Number(a.dias) || 0), 0);
  if (diasPeriodo && total > diasPeriodo) out.push(`Las actividades suman ${total} días hábiles y el periodo tiene ${diasPeriodo}: ajuste los días`);
  // de lo que pide la IA se omite lo que la aplicación resuelve: las fechas (se calculan con los días) y los días si ya están
  const sinDias = (actividades || []).some((a) => !a.dias);
  for (const x of faltantesIA) {
    const t = String(x || '').trim();
    if (!t || out.includes(t) || /\bfechas?\b/i.test(t) || (!sinDias && /\bd[ií]as\b/i.test(t))) continue;
    out.push(t);
  }
  return out.slice(0, 12);
}

/**
 * Reparte `total` días entre unidades con peso (los días que tienen hoy): en proporción, mínimo 1 cada una.
 * Si hay más unidades que días, cada una queda con 1 (el total resultante excede al pedido).
 */
function repartir(unidades, total) {
  if (!unidades.length) return;
  const suma0 = unidades.reduce((t, u) => t + u.w, 0) || unidades.length;
  unidades.forEach((u) => { u.v = Math.max(1, Math.floor(((u.w || 1) * total) / suma0)); });
  let suma = unidades.reduce((t, u) => t + u.v, 0);
  const orden = [...unidades].sort((x, y) => y.w - x.w);
  let vueltas = 0;
  for (let k = 0; suma > total && vueltas < orden.length * 100; k = (k + 1) % orden.length, vueltas += 1) if (orden[k].v > 1) { orden[k].v -= 1; suma -= 1; }
  for (let k = 0; suma < total; k = (k + 1) % orden.length) { orden[k].v += 1; suma += 1; }
}

/**
 * Ajusta los días del plan para que cada hito termine en la fecha límite de su entregable (función pura).
 * Las actividades van una tras otra desde el inicio del periodo; la ventana de cada entregable son los días hábiles
 * desde el día siguiente al plazo del anterior hasta el suyo, y el HITO 0 (plan de trabajo) comparte la del primero.
 * Cada hito ajustado recibe los días que faltan para llegar a su fecha límite (los que sobran o faltan en un hito
 * anterior se compensan en el siguiente), repartidos en proporción a los días que ya tenía cada actividad o
 * subactividad, con un mínimo de 1; el HITO 0 conserva sus días si dejan al menos 1 a cada actividad del HITO 1.
 * @param {object} p
 * @param {Array} p.actividades  del plan, en su orden (con `hito_numero`, `dias_plan` y `subactividades` en JSON)
 * @param {Array} p.entregables  [{ numero, plazo_dias }] (los vigentes o los que quedarían tras una corrección)
 * @param {string} p.inicio      inicio del periodo (AAAA-MM-DD)
 * @param {Array<number>|null} p.hitos  números de entregable a ajustar (null = todos)
 * @returns {{ ajustable: boolean, motivo?: string, hitos: Array, cambios: Array }}
 */
function ajustarAPlazos({ actividades = [], entregables = [], inicio, feriados = [], hitos = null }) {
  const ventanas = ventanasEntregables(entregables, inicio, feriados);
  if (!ventanas.size) return { ajustable: false, motivo: 'Los entregables no tienen plazos para calcular sus fechas límite', hitos: [], cambios: [] };
  if (actividades.some((a) => claveHito(a) === 999)) return { ajustable: false, motivo: 'Hay actividades sin hito asignado: indique a qué entregable aporta cada una', hitos: [], cambios: [] };
  const cal = crearCalendario({ tipo: 'HABILES', feriados });
  const nums = [...ventanas.keys()].sort((a, b) => a - b);
  const grupo = (a) => (claveHito(a) === 0 ? nums[0] : claveHito(a));
  const subsDe = (a) => { try { const x = JSON.parse(a.subactividades || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
  // días nuevos de cada actividad (y de sus subactividades)
  const nuevo = new Map(actividades.map((a) => [a, { dias: Number(a.dias_plan) || 1, subs: subsDe(a).map((s) => ({ ...s })) }]));
  const diasDe = (a) => Number(a.dias_plan) || 1;
  let usado = 0; let acum = 0;
  const resumen = [];
  for (const n of nums) {
    const v = ventanas.get(n);
    acum += v.dias;
    const acts = actividades.filter((a) => grupo(a) === n);
    const antes = acts.reduce((t, a) => t + diasDe(a), 0);
    const ajustar = !hitos || hitos.map(Number).includes(n);
    if (!acts.length || !ajustar) { usado += antes; resumen.push({ numero: n, ajustado: false, desde: v.desde, hasta: v.hasta, dias_ventana: v.dias, dias_antes: antes, dias: antes, actividades: acts.length }); continue; }
    const objetivo = acum - usado;
    const unidades = [];
    for (const a of acts) {
      const x = nuevo.get(a);
      if (x.subs.length) x.subs.forEach((s) => unidades.push({ a, s, w: Number(s.d) || 1, cero: claveHito(a) === 0 }));
      else unidades.push({ a, w: diasDe(a), cero: claveHito(a) === 0 });
    }
    const total = Math.max(unidades.length, objetivo);
    const ceros = unidades.filter((u) => u.cero); const resto = unidades.filter((u) => !u.cero);
    const diasCero = ceros.reduce((t, u) => t + u.w, 0);
    if (ceros.length && resto.length && total - diasCero >= resto.length) { ceros.forEach((u) => { u.v = u.w; }); repartir(resto, total - diasCero); } else repartir(unidades, total);
    for (const u of unidades) { if (u.s) u.s.d = u.v; else nuevo.get(u.a).dias = u.v; }
    for (const a of acts) { const x = nuevo.get(a); if (x.subs.length) x.dias = x.subs.reduce((t, s) => t + (Number(s.d) || 0), 0); }
    usado += total;
    resumen.push({ numero: n, ajustado: true, desde: v.desde, hasta: v.hasta, dias_ventana: v.dias, dias_antes: antes, dias: total, actividades: acts.length, excede: total > objetivo });
  }
  // fechas antes y después (una tras otra desde el inicio del periodo), para mostrar el efecto por hito
  const fechas = (diasPor) => {
    let cursor = aDia(inicio); const m = new Map();
    for (const a of actividades) { const ini = cal.siguienteLaborable(cursor); const fin = cal.finDesde(ini, diasPor(a)); m.set(a, { ini, fin }); cursor = fin + 1; }
    return m;
  };
  const f0 = fechas(diasDe); const f1 = fechas((a) => nuevo.get(a).dias);
  const iso = (n) => new Date(n * DIA).toISOString().slice(0, 10);
  for (const h of resumen) {
    const acts = actividades.filter((a) => grupo(a) === h.numero && claveHito(a) !== 0);
    const delGrupo = actividades.filter((a) => grupo(a) === h.numero);
    const ult = (m, xs) => (xs.length ? iso(Math.max(...xs.map((a) => m.get(a).fin))) : null);
    h.fin_antes = ult(f0, acts.length ? acts : delGrupo); h.fin = ult(f1, acts.length ? acts : delGrupo);
    h.fecha_limite = h.hasta;
    h.excede = !!(h.fin && h.fin > h.hasta);
  }
  const cambios = [];
  for (const a of actividades) {
    const x = nuevo.get(a);
    const subsAntes = subsDe(a);
    const cambianSubs = x.subs.some((s, i) => Number(s.d) !== Number(subsAntes[i].d));
    if (x.dias !== diasDe(a) || cambianSubs) {
      cambios.push({ actividad_id: a.actividad_id, numero: a.numero, hito: claveHito(a), descripcion: a.descripcion, dias_antes: diasDe(a), dias: x.dias,
        subactividades: x.subs.length ? x.subs : null, fin_antes: iso(f0.get(a).fin), fin: iso(f1.get(a).fin) });
    }
  }
  return { ajustable: true, hitos: resumen, cambios };
}

module.exports = { componerPlan, dictaminar, pedidos, ventanasEntregables, faltantesDe, asignarHitosPorDias, ajustarAPlazos, hitoDeDocumento };
