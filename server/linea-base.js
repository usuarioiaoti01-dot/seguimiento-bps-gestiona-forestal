'use strict';
/**
 * Línea base del PROYECTO CONTINUO (db/23).
 *
 * Cada elemento es un REQUERIMIENTO del proyecto anterior con su estado a la fecha: CONCLUIDO (lo trabajado),
 * PENDIENTE (pendiente por completar) o NO_COMPLETADO (no se llegó a completar), su avance, lo realizado y lo que
 * falta. Sirve para cotejar y completar los requerimientos que se asignan a cada profesional: las actividades de su
 * plan de trabajo se vinculan al requerimiento (actividad.entregable_id) y de ellas cuelgan sus subactividades y acciones.
 *
 * Un proyecto continuo (continuidad de uno anterior) se registra con un documento de línea base: los entregables del
 * proyecto anterior, que sirven de guía y control cuando se incorporan los profesionales y se formulan sus planes.
 * Al registrarlo aún no hay profesionales: los entregables quedan en el proyecto (consultor_id NULL) y se asignan a
 * cada profesional cuando se incorpora; desde entonces cuentan como su línea base (cobertura, clasificación de
 * actividades y control de cambios, como en GF2026).
 *
 * - leer: lee el documento (Excel/CSV/XML de MS Project sin IA; PDF/Word con el asistente, sin datos personales ni
 *   importes, o leyendo el texto si no hay IA) y propone los entregables. No escribe nada: el usuario revisa.
 * - registrar: crea los entregables del proyecto en una transacción (con su bitácora) y guarda el documento.
 * - asignar: asigna (o libera) entregables de la línea base del proyecto a uno de sus profesionales.
 */
const { aDia } = require('./motor/calendario');
const { crearRegistroLineaBase, anioDeTexto } = require('./linea-base-registro');

const error = (estado, mensaje) => Object.assign(new Error(mensaje), { estado });
const MAX_ENTREGABLES = 500;
const FORMATOS_LINEA_BASE = ['pdf', 'docx', 'xlsx', 'csv', 'xml'];
const limpio = (v, max) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null; };
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------------------------------------------------------------- fechas y números del documento (puras)
const MESES = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, set: 9, sep: 9, oct: 10, nov: 11, dic: 12 };
/** «2026-10-15», «15/10/2026», «15-10-26», «15 oct 2026», «jue 15/10/26» (MS Project) → '2026-10-15' o null. */
function fechaDe(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  const t = sinTildes(v).replace(/^[a-z]{2,4}\.?\s+(?=\d)/, '').trim(); // quita el día de la semana («jue 15/10/26»)
  let d; let m; let a;
  let x = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (x) [a, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t))) [d, m, a] = [Number(x[1]), Number(x[2]), Number(x[3])];
  else if ((x = /^(\d{1,2})\s*(?:de\s+)?([a-z]{3})[a-z]*\.?\s*(?:de(?:l)?\s+)?(\d{2,4})$/.exec(t)) && MESES[x[2]]) [d, m, a] = [Number(x[1]), MESES[x[2]], Number(x[3])];
  else return null;
  if (a < 100) a += 2000;
  const iso = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const f = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(f.getTime()) && f.getUTCDate() === d && f.getUTCMonth() + 1 === m ? iso : null;
}
/** «45 %», «0,45», «45» → 45 (0–100) o null. */
function avanceDe(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).replace('%', '').replace(',', '.').trim();
  let n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (n > 0 && n <= 1 && !/%/.test(String(v)) && /\./.test(s)) n *= 100; // fracción de Excel (0,45)
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

// ---------------------------------------------------------------- lectura de tablas y de texto (puras)
// columnas reconocibles (el orden importa: cada columna se usa una sola vez)
const COLUMNAS = {
  edt: /^(edt|wbs|codigo|cod\.?|item|n[°ºo.]*|numero|id|req\.?)$/,
  nombre: /(requerimiento|entregable|producto|nombre|tarea|actividad|denominacion)/,
  descripcion: /(descripcion|alcance|detalle)/,
  estado: /(estado|situacion|condicion)/,
  realizado: /(realizado|ejecutado|trabajado|logrado|logros)/,
  pendiente: /(pendiente|por completar|falta|restante)/,
  inicio: /(inicio|comienzo|start|desde)/,
  fin: /(^fin|termino|finaliza|finish|hasta|fecha fin|fin lb)/,
  responsable: /(responsable|recurso|rol|perfil|profesional|encargado|asignado)/,
  avance: /(avance|% ?completado|complet|progreso|%)/,
};
const ESTADOS = ['CONCLUIDO', 'PENDIENTE', 'NO_COMPLETADO'];
/** Estado del requerimiento a partir del texto del documento («Concluido», «En proceso», «No se llegó a completar»…). */
function estadoDe(v) {
  if (v === null || v === undefined || v === '') return null;
  const t = sinTildes(v).replace(/_/g, ' ');
  if (ESTADOS.includes(String(v).toUpperCase())) return String(v).toUpperCase();
  if (/no\s+(se\s+)?(ha\s+)?(llego|llegado|logro|logrado|complet|conclu|termin)|inconclus|incomplet|truncad|suspendid|no complet/.test(t)) return 'NO_COMPLETADO';
  if (/pendiente|en\s+(curso|proceso|desarrollo|ejecucion)|por\s+(completar|concluir|iniciar)|parcial|sin\s+iniciar|no\s+iniciad/.test(t)) return 'PENDIENTE';
  if (/conclu|complet|terminad|finaliz|culminad|hecho|entregad|cerrad|ok\b/.test(t)) return 'CONCLUIDO';
  return null;
}

/** Fila de encabezados: la primera (de las 15 primeras) con una columna de nombre y otra reconocible. */
function encabezado(filas) {
  for (let i = 0; i < Math.min(15, filas.length); i++) {
    const celdas = filas[i].map((c) => sinTildes(c).trim());
    const mapa = {};
    for (const [k, re] of Object.entries(COLUMNAS)) {
      const j = celdas.findIndex((c, idx) => c && re.test(c) && !Object.values(mapa).includes(idx));
      if (j >= 0) mapa[k] = j;
    }
    if (mapa.nombre !== undefined && Object.keys(mapa).length >= 2) return { fila: i, mapa };
  }
  return null;
}

/** Entregables de las hojas de un Excel/CSV/XML de MS Project ({ nombre, filas }). La hoja con más filas útiles. */
function lineaBaseDeTablas(hojas) {
  let mejor = [];
  for (const h of hojas || []) {
    const filas = (h.filas || []).map((f) => (Array.isArray(f) ? f : Object.values(f || {})));
    const enc = encabezado(filas);
    if (!enc) continue;
    const { mapa } = enc;
    const col = (f, k, max) => (mapa[k] !== undefined ? limpio(f[mapa[k]], max) : null);
    const lista = filas.slice(enc.fila + 1).map((f) => ({
      edt: mapa.edt !== undefined ? limpio(f[mapa.edt], 20) : null,
      nombre: limpio(f[mapa.nombre], 400),
      descripcion: col(f, 'descripcion', 1000), estado: mapa.estado !== undefined ? estadoDe(f[mapa.estado]) : null,
      realizado: col(f, 'realizado', 1000), pendiente: col(f, 'pendiente', 1000),
      inicio: mapa.inicio !== undefined ? fechaDe(f[mapa.inicio]) : null,
      fin: mapa.fin !== undefined ? fechaDe(f[mapa.fin]) : null,
      responsable: mapa.responsable !== undefined ? limpio(f[mapa.responsable], 200) : null,
      avance: mapa.avance !== undefined ? avanceDe(f[mapa.avance]) : null,
    })).filter((x) => x.nombre && x.nombre.length >= 3);
    if (lista.length > mejor.length) mejor = lista;
  }
  return mejor;
}

/** Entregables de un texto (PDF/Word sin IA): líneas «1.2 Nombre … 15/10/2026 30/11/2026». */
function lineaBaseDeTexto(texto) {
  const FECHA = String.raw`(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})`;
  const re = new RegExp(String.raw`^\s*(\d{1,2}(?:\.\d{1,3}){0,4})\.?\s+(.{3,400}?)(?:\s+${FECHA})?(?:\s+${FECHA})?\s*$`);
  return String(texto || '').split(/\r?\n/).map((l) => re.exec(l)).filter(Boolean)
    .map((m) => ({ edt: m[1], nombre: limpio(m[2], 400), inicio: fechaDe(m[3]), fin: fechaDe(m[4]), responsable: null, avance: null, estado: estadoDe(l2(m[2])) }))
    .filter((x) => x.nombre && /[a-záéíóúñ]{3}/i.test(x.nombre));
}

/**
 * Valida y completa los entregables propuestos: nombre obligatorio, EDT único dentro del proyecto (si falta, se
 * numera), fechas válidas (si el fin es anterior al inicio, se descartan con advertencia) y avance de 0 a 100.
 */
function normalizarEntregables(lista, { existentes = [] } = {}) {
  const advertencias = [];
  const usados = new Set(existentes.map((e) => String(e).toUpperCase()));
  const filas = [];
  let n = 0;
  for (const x of (Array.isArray(lista) ? lista : []).slice(0, MAX_ENTREGABLES)) {
    const nombre = limpio(x && x.nombre, 400);
    if (!nombre || nombre.length < 3) continue;
    let edt = limpio(x.edt, 20);
    if (!edt || usados.has(edt.toUpperCase())) {
      const original = edt;
      do { n += 1; edt = `LB-${String(n).padStart(3, '0')}`; } while (usados.has(edt));
      if (original) advertencias.push(`El EDT «${original}» se repite: el entregable «${nombre.slice(0, 60)}» quedó como ${edt}`);
    }
    usados.add(edt.toUpperCase());
    let inicio = fechaDe(x.inicio ?? x.inicio_lb); let fin = fechaDe(x.fin ?? x.fin_lb);
    if (inicio && fin && aDia(fin) < aDia(inicio)) { advertencias.push(`«${nombre.slice(0, 60)}»: el fin es anterior al inicio; se omitieron sus fechas`); inicio = null; fin = null; }
    // estado: el del documento; si no lo dice, se deduce del avance (100 % concluido; menos, pendiente por completar)
    let avance = avanceDe(x.avance ?? x.avance_corte);
    const situacionLb = SITUACIONES.includes(x.situacion_lb) ? x.situacion_lb : null;
    let estado = situacionLb ? ESTADO_DE_GRUPO[GRUPO_SITUACION[situacionLb]] : estadoDe(x.estado);
    if (!estado) estado = avance !== null && avance >= 100 ? 'CONCLUIDO' : 'PENDIENTE';
    if (estado === 'CONCLUIDO' && avance === null) avance = 100;
    const detalle = situacionLb ? { requerimiento_codigo: limpio(x.requerimiento_codigo, 40), requerimiento_nombre: limpio(x.requerimiento_nombre, 400), requerimiento_grupo: Number.isInteger(Number(x.requerimiento_grupo)) ? Number(x.requerimiento_grupo) : null,
      tipo: ['ANALISIS', 'DESARROLLO', 'AJUSTE'].includes(x.tipo) ? x.tipo : null, estado_desarrollo: limpio(x.estado_desarrollo, 100), estado_revision: limpio(x.estado_revision, 200), situacion_lb: situacionLb,
      avance_inferido: x.avance_inferido ? 1 : 0, hallazgos: Array.isArray(x.hallazgos) ? x.hallazgos : [], fila: x.fila ?? null } : {};
    const tareas = Array.isArray(x.tareas) ? x.tareas.map((y) => limpio(y, 1000)).filter(Boolean).slice(0, 100) : [];
    const anio = Number(x.anio); // db/26: año al que corresponde (lo elige el Director al registrar)
    filas.push({ ...detalle, ...(Number.isInteger(anio) && anio >= 2000 && anio <= 2100 ? { anio } : {}), tareas, edt, nombre, descripcion: limpio(x.descripcion, 1000), estado, realizado: limpio(x.realizado, 1000), pendiente: limpio(x.pendiente, 1000), inicio_lb: inicio, fin_lb: fin, responsable: limpio(x.responsable, 200), avance_corte: avance ?? 0 });
  }
  if ((lista || []).length > MAX_ENTREGABLES) advertencias.push(`Solo se toman los primeros ${MAX_ENTREGABLES} entregables`);
  return { filas, advertencias };
}

// ---------------------------------------------------------------- consolidado del desarrollo (db/24, puras)
// Formato del consolidado (p. ej. «CONSOLIDADO DEL DESARROLLO DEL APLICATIVO GESTIONA FORESTAL 2026»): una fila por
// ACTIVIDAD de un REQUERIMIENTO de la matriz MC-SNIFFS, con su responsable, su estado de desarrollo, su estado de
// revisión y su porcentaje. El N° agrupa el requerimiento (celdas combinadas: vacío = el de la fila anterior).
const SITUACIONES = ['CONCLUIDO', 'POR_CONFORMIDAD', 'OBSERVADO', 'EN_DESARROLLO', 'POR_INICIAR', 'BLOQUEADO', 'TRASLADADO'];
// grupo de cada situación: lo trabajado (T), pendiente por completar (P), no se llegó a completar (N)
const GRUPO_SITUACION = { CONCLUIDO: 'T', POR_CONFORMIDAD: 'T', OBSERVADO: 'P', EN_DESARROLLO: 'P', POR_INICIAR: 'N', BLOQUEADO: 'N', TRASLADADO: 'N' };
const ESTADO_DE_GRUPO = { T: 'CONCLUIDO', P: 'PENDIENTE', N: 'NO_COMPLETADO' };
const COLUMNAS_CONSOLIDADO = [
  ['grupo', 'N°', 'Agrupa el requerimiento', (c) => /^(n[°ºo.]?|nro\.?|numero|item)$/.test(c)],
  ['codigo', 'Cód. req.', 'Código (matriz MC-SNIFFS)', (c) => /^cod/.test(c) && /req/.test(c)],
  ['requerimiento', 'Requerimiento', 'Requerimiento', (c) => /^requerimiento/.test(c)],
  ['responsable', 'Desarrollador / Analista', 'Responsable', (c) => /desarrollador|analista|responsable/.test(c)],
  ['actividad', 'Actividad', 'Actividad de la línea base', (c) => /^actividad/.test(c)],
  // opcional (db/25): las tareas de la actividad, una por línea de la celda
  ['tareas', 'Tareas', 'Tareas de la actividad', (c) => /^tareas?\b/.test(c)],
  ['estado_desarrollo', 'Estado desarrollo', 'Estado de desarrollo', (c) => /^estado\s+(de\s+)?desarrollo/.test(c)],
  ['estado_revision', 'Estado', 'Estado de revisión', (c) => /^estado$/.test(c) || /^estado\s+(de\s+)?revision/.test(c)],
  ['avance', 'Porcentaje desarrollo', 'Avance al corte', (c) => /porcentaje|avance|%/.test(c)],
];
/** Tareas de una celda: una por línea (sin líneas vacías), a lo más 100 de hasta 1000 caracteres. */
const tareasDoc = (v) => String(v ?? '').split(/\r?\n/).map((l) => limpio(l, 1000)).filter((l) => l && !/^[-–—.]+$/.test(l)).slice(0, 100);
const vacioDoc = (v) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return !t || /^[-–—.]+$/.test(t) ? '' : t; };

/** Fila de encabezados del consolidado: la que tiene «Estado desarrollo», o código del requerimiento y actividad. */
function encabezadoConsolidado(filas) {
  for (let i = 0; i < Math.min(15, filas.length); i++) {
    const celdas = filas[i].map((c) => sinTildes(c).replace(/\s+/g, ' ').trim());
    const mapa = {}; const doc = {};
    for (const [k, , , prueba] of COLUMNAS_CONSOLIDADO) {
      const j = celdas.findIndex((c, idx) => c && prueba(c) && !Object.values(mapa).includes(idx));
      if (j >= 0) { mapa[k] = j; doc[k] = String(filas[i][j]).replace(/\s+/g, ' ').trim(); }
    }
    const reconocible = mapa.estado_desarrollo !== undefined || (mapa.codigo !== undefined && mapa.actividad !== undefined);
    if (reconocible && mapa.actividad !== undefined) return { fila: i, mapa, doc };
  }
  return null;
}

/** «0,7» o 0.7 → 70; 70 → 70; «50%, terminó su motor» → 50 (texto: true). null si no hay número. */
function porcentajeDoc(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.max(0, Math.min(100, Math.round((v <= 1 ? v * 100 : v) * 100) / 100));
  const s = String(v).trim();
  if (!s || /^[-–—.]+$/.test(s)) return null;
  const solo = /^(\d{1,3}(?:[.,]\d+)?)\s*%?$/.exec(s);
  if (solo) { const n = Number(solo[1].replace(',', '.')); return { valor: Math.max(0, Math.min(100, n <= 1 && !/%/.test(s) ? n * 100 : n)), texto: false }; }
  const pct = /(\d{1,3}(?:[.,]\d+)?)\s*%/.exec(s);
  return pct ? { valor: Math.max(0, Math.min(100, Number(pct[1].replace(',', '.')))), texto: true } : null;
}

/** Situación de la actividad (en este orden), a partir de sus dos estados y su avance. */
function situacionDe(estadoDesarrollo, estadoRevision, avance) {
  const ed = sinTildes(estadoDesarrollo); const t = `${ed} ${sinTildes(estadoRevision)}`;
  if (/2027|proximo ano|no se llego/.test(t)) return 'TRASLADADO';
  if (/por confirmar|pendiente de recibir/.test(t)) return 'BLOQUEADO';
  if (/validado|culminado/.test(t)) return 'CONCLUIDO';
  if (/observaciones/.test(t)) return 'OBSERVADO';
  if (/en desarrollo/.test(t) || (/^pendiente/.test(ed.trim()) && Number(avance) > 0)) return 'EN_DESARROLLO';
  if (/terminado/.test(t)) return 'POR_CONFORMIDAD';
  return 'POR_INICIAR';
}

/** Tipo de actividad: «Análisis…» o «Analizar…» → ANALISIS; contiene «ajuste» → AJUSTE; si no, DESARROLLO. */
function tipoDe(actividad) {
  const a = sinTildes(actividad).trim();
  if (/^anali[sz]/.test(a)) return 'ANALISIS';
  if (/ajuste/.test(a)) return 'AJUSTE';
  return 'DESARROLLO';
}

const baseCodigo = (c) => { const m = /(\d+)/.exec(String(c || '')); return m ? Number(m[1]) : null; };
const conCodigo = (c) => !!c && /\d/.test(c) && !/por confirmar/i.test(sinTildes(c));

/** Distancia de edición (para reconocer el mismo nombre escrito de varias formas: Álvarez, Alvarez, Alvares). */
function distancia(a, b) {
  const m = a.length; const n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/**
 * ¿El responsable que anota el documento («Yunior Montalván», «A. Sosa / J. Montalbán») es este profesional? Cada
 * palabra (3 letras o más, sin tildes) de alguno de los nombres anotados debe estar en sus nombres y apellidos, con
 * una letra distinta en palabras cortas y dos en las largas. Solo compara personas (el perfil no cuenta).
 * La misma regla usa la interfaz en «Asignar actividades» (linea-base-comun.js).
 */
function responsableEs(responsable, nombres) {
  const palabras = (s) => sinTildes(s).toLowerCase().split(/[^a-zñ]+/).filter((p) => p.length >= 3 && !['del', 'las', 'los'].includes(p));
  const suyas = palabras(nombres);
  if (!suyas.length) return false;
  const parecida = (p) => suyas.some((s) => s === p || distancia(s, p) <= (p.length <= 5 ? 1 : 2));
  return String(responsable || '').split(/\s*(?:[/,;|&+]|\s-\s|\by\b)\s*/i).some((parte) => { const ps = palabras(parte); return ps.length > 0 && ps.every(parecida); });
}

/** Actividades abiertas y sin asignar de la línea base del proyecto cuyo responsable es este profesional (por su nombre). */
function lineaBaseDelProfesional(d, proyecto_id, nombres) {
  return (d.linea_base || []).filter((e) => e.activo !== 0 && Number(e.proyecto_id) === Number(proyecto_id) && (e.consultor_id === null || e.consultor_id === undefined)
    && (e.situacion_lb || e.estado) !== 'CONCLUIDO' && responsableEs(e.responsable, nombres));
}

/**
 * Nombres de responsables: separa por coma, une las variantes de un mismo nombre (sin tildes, a lo más 2 letras de
 * diferencia, mismo nombre de pila) en la forma más frecuente y señala los nombres parecidos a otro del equipo.
 */
function resolverResponsables(filas) {
  const veces = new Map();
  for (const f of filas) for (const n of f.__responsables) veces.set(n, (veces.get(n) || 0) + 1);
  const nombres = [...veces.keys()];
  const canon = new Map();
  for (const n of nombres) {
    const pila = sinTildes(n).split(' ')[0];
    const pares = nombres.filter((o) => sinTildes(o).split(' ')[0] === pila && distancia(sinTildes(o), sinTildes(n)) <= 2);
    // la forma canónica: la más frecuente y, a igualdad, la que lleva tildes (variantes de tilde)
    canon.set(n, pares.sort((a, b) => veces.get(b) - veces.get(a) || (b.normalize('NFD').length - b.length) - (a.normalize('NFD').length - a.length))[0]);
  }
  const vecesCanon = new Map();
  for (const [n, c] of canon) vecesCanon.set(c, (vecesCanon.get(c) || 0) + veces.get(n));
  const apellido = (n) => sinTildes(n).split(' ').slice(1).join(' ');
  for (const f of filas) {
    f.responsables = [...new Set(f.__responsables.map((n) => canon.get(n)))];
    for (const n of f.__responsables) if (canon.get(n) !== n) f.hallazgos.push(`Nombre escrito de varias formas (${canon.get(n)})`);
    for (const c of f.responsables) {
      if (vecesCanon.get(c) !== 1) continue;
      const otro = [...vecesCanon.keys()].find((o) => o !== c && vecesCanon.get(o) >= 2 && apellido(o) && apellido(o) === apellido(c));
      if (otro) f.hallazgos.push(`«${c}» no figura en el equipo: ¿${otro}?`);
    }
  }
}

/**
 * Lee la hoja del consolidado: { columnas: [{ doc, app }], filas }. Cada fila es una actividad con su requerimiento
 * (código, nombre, grupo), responsable(s), tipo, estados, situación, avance (y si se dedujo) y hallazgos.
 */
function lineaBaseConsolidado(hoja) {
  const filas = (hoja.filas || []).map((f) => (Array.isArray(f) ? f : Object.values(f || {})));
  const enc = encabezadoConsolidado(filas);
  if (!enc) return null;
  const { mapa } = enc;
  const celda = (f, k) => (mapa[k] !== undefined ? f[mapa[k]] : '');
  const salida = [];
  let grupo = 0; let nAnterior = null; let baseAnterior = null; let reqAnterior = ''; let codAnterior = '';
  filas.slice(enc.fila + 1).forEach((f, i) => {
    const filaDoc = enc.fila + 2 + i; // número de fila en el documento (1 = primera)
    const n = vacioDoc(celda(f, 'grupo'));
    const codigo = vacioDoc(celda(f, 'codigo'));
    const req = vacioDoc(celda(f, 'requerimiento'));
    const actividad = vacioDoc(celda(f, 'actividad'));
    const respTexto = vacioDoc(celda(f, 'responsable'));
    const ed = vacioDoc(celda(f, 'estado_desarrollo')); const er = vacioDoc(celda(f, 'estado_revision'));
    const pctCrudo = celda(f, 'avance');
    const tareas = tareasDoc(celda(f, 'tareas'));
    if (![n, codigo, req, actividad, respTexto, ed, er, vacioDoc(pctCrudo)].some(Boolean) && !tareas.length) return; // fila vacía
    // requerimiento: un N° nuevo, o la base numérica del código cambia (con el N° heredado de la celda combinada)
    const base = conCodigo(codigo) ? baseCodigo(codigo) : null;
    // (si el N° viene, manda; si está vacío —celda combinada—, un código con otra base numérica abre otro requerimiento)
    const nuevo = grupo === 0 || (n && n !== nAnterior) || (!n && base !== null && base !== baseAnterior);
    if (nuevo) { grupo += 1; reqAnterior = ''; codAnterior = ''; }
    if (n) nAnterior = n;
    baseAnterior = base;
    const nombreReq = req || (nuevo ? '' : reqAnterior) || (conCodigo(codigo) ? `Requerimiento ${codigo}` : 'Sin código en la matriz (por confirmar)');
    reqAnterior = nombreReq;
    const cod = conCodigo(codigo) ? codigo : (codigo || codAnterior || '');
    codAnterior = cod;
    // avance: 0–1, 0–100 o texto con «NN %»; sin porcentaje y «Terminado» o «Concluido» → 100 (inferido)
    const pct = porcentajeDoc(pctCrudo);
    const valor = pct === null ? null : typeof pct === 'number' ? pct : pct.valor;
    const hallazgos = [];
    let avance = valor; let inferido = 0;
    const edN = sinTildes(ed);
    if (avance === null) { inferido = 1; avance = /terminado|concluido/.test(edN) ? 100 : 0; }
    const situacion = situacionDe(ed, er, avance);
    // hallazgos: lo que conviene aclarar antes de asignar
    if (!conCodigo(codigo)) hallazgos.push('Sin código en la matriz MC-SNIFFS');
    if (/\sy\s/i.test(codigo)) hallazgos.push(`Una fila cubre varios requerimientos (${codigo})`);
    const responsables = respTexto ? respTexto.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean) : [];
    if (responsables.length > 1) hallazgos.push('Más de un responsable en la misma fila');
    if (!respTexto && !actividad) hallazgos.push('Sin responsable ni actividad');
    if (pct && typeof pct === 'object' && pct.texto) hallazgos.push(`Avance escrito como texto: «${String(pctCrudo).trim()}»`);
    if (inferido && avance === 100) hallazgos.push('Sin porcentaje: se asume 100 % por estar «Terminado»');
    if (!ed && !er) hallazgos.push('Sin estado de desarrollo ni de revisión');
    else if (/terminado/.test(edN) && !er) hallazgos.push('Terminado sin estado de revisión');
    if (!inferido) {
      if (/en desarrollo/.test(edN) && avance >= 100) hallazgos.push('«En desarrollo» con 100 % de avance');
      else if (/^terminado$/.test(edN.trim()) && avance < 100) hallazgos.push(`«Terminado» con ${avance} % de avance`);
      else if (/^pendiente/.test(edN.trim()) && avance > 0) hallazgos.push(`«Pendiente» con ${avance} % de avance`);
      if (situacion === 'TRASLADADO' && avance >= 100) hallazgos.push(`«Terminado» al 100 % pero con estado «${er}»`);
    }
    salida.push({ fila: filaDoc, requerimiento_grupo: grupo, requerimiento_codigo: cod || null, requerimiento_nombre: nombreReq, nombre: actividad || '(sin actividad)', tareas, __responsables: responsables, hallazgos,
      tipo: tipoDe(actividad), estado_desarrollo: ed || null, estado_revision: er || null, situacion_lb: situacion, avance, avance_inferido: inferido });
  });
  resolverResponsables(salida);
  // EDT interno generado (el código del requerimiento se repite entre filas): R<grupo>.<n.° de actividad>
  const enGrupo = {};
  const filasFinales = salida.map(({ __responsables, responsables, ...x }) => {
    enGrupo[x.requerimiento_grupo] = (enGrupo[x.requerimiento_grupo] || 0) + 1;
    return { ...x, responsable: responsables.join(', ') || null, estado: ESTADO_DE_GRUPO[GRUPO_SITUACION[x.situacion_lb]], edt: `R${String(x.requerimiento_grupo).padStart(2, '0')}.${enGrupo[x.requerimiento_grupo]}` };
  });
  // la columna de tareas es opcional: solo se informa si el documento la trae
  const columnas = COLUMNAS_CONSOLIDADO.filter(([k]) => k !== 'tareas' || enc.mapa.tareas !== undefined).map(([k, doc, app]) => ({ campo: k, doc: enc.doc[k] || doc, app, reconocida: enc.mapa[k] !== undefined }));
  return { formato: 'CONSOLIDADO', hoja: hoja.nombre || null, columnas, filas: filasFinales };
}

/** Lee las hojas: el consolidado si alguna lo es; si no, las columnas genéricas. */
function leerTablasLineaBase(hojas) {
  for (const h of hojas || []) { const c = lineaBaseConsolidado(h); if (c && c.filas.length) return c; }
  return { formato: 'TABLA', hoja: null, columnas: null, filas: lineaBaseDeTablas(hojas) };
}

// ---------------------------------------------------------------- cotejo del plan con la línea base (pura)
// Acciones tipo que se sugieren para cubrir una actividad pendiente, según su situación
const SUGERENCIA = {
  POR_CONFORMIDAD: { texto: 'agregar una actividad de cierre: atender la revisión y obtener la conformidad', acciones: ['Presentar para revisión', 'Levantar comentarios', 'Obtener conformidad'] },
  OBSERVADO: { texto: 'agregar una actividad correctiva: levantar las observaciones y volver a presentar', acciones: ['Revisar las observaciones', 'Corregir', 'Volver a presentar'] },
  EN_DESARROLLO: { texto: 'continuar hasta concluir', acciones: ['Confirmar lo que falta', 'Concluir el desarrollo', 'Pruebas unitarias', 'Presentar a revisión'] },
  POR_INICIAR: { texto: 'incorporarla completa al periodo: análisis, desarrollo, pruebas y conformidad', acciones: ['Analizar', 'Desarrollar', 'Pruebas unitarias', 'Presentar a revisión'] },
  TRASLADADO: { texto: 'incorporarla como actividad del nuevo periodo', acciones: ['Analizar', 'Desarrollar', 'Pruebas unitarias', 'Presentar a revisión'] },
  BLOQUEADO: { texto: 'resolver la dependencia antes de planificarla', acciones: ['Confirmar la dependencia', 'Planificar al resolverse'] },
};

/**
 * Cotejo de las actividades de la línea base asignadas a un profesional con las de su plan de trabajo:
 *   REFERENCIA  concluida y validada: no requiere actividad en el plan
 *   CUBIERTA    una o más actividades del plan la cubren (actividad.entregable_id igual; clasificación ALINEADA)
 *   EXCLUIDA    exclusión justificada (control de cambios de tipo EXCLUSION)
 *   HUECO       pendiente sin actividad ni exclusión: con la sugerencia según su situación
 *   NUEVA       actividad del plan sin base en el documento (ni TRANSVERSAL): requiere control de cambios
 */
function cotejoPuro({ asignadas = [], actividades = [], exclusiones = [] }) {
  const filas = [];
  for (const e of asignadas) {
    const s = e.situacion_lb || ({ CONCLUIDO: 'CONCLUIDO', PENDIENTE: 'EN_DESARROLLO', NO_COMPLETADO: 'POR_INICIAR' })[e.estado] || 'POR_INICIAR';
    const cubren = actividades.filter((a) => Number(a.entregable_id) === Number(e.entregable_id));
    const excl = exclusiones.find((x) => Number(x.entregable_id) === Number(e.entregable_id));
    let tipo; let sugerencia = null;
    if (s === 'CONCLUIDO') tipo = 'REFERENCIA';
    else if (cubren.length) tipo = 'CUBIERTA';
    else if (excl) tipo = 'EXCLUIDA';
    else {
      tipo = 'HUECO';
      const base = SUGERENCIA[s] || SUGERENCIA.POR_INICIAR;
      const av = Number(e.avance_corte || 0);
      sugerencia = { ...base, texto: s === 'EN_DESARROLLO' ? (av >= 100 ? 'confirmar el avance real (el documento dice 100 %) y concluir' : `continuar el ${Math.round(100 - av)} % restante hasta concluir`) : base.texto };
    }
    filas.push({ tipo, situacion: s, entregable: e, actividades: cubren, exclusion: excl || null, sugerencia });
  }
  const conBase = new Set(asignadas.map((e) => Number(e.entregable_id)));
  for (const a of actividades) {
    if (a.entregable_id && conBase.has(Number(a.entregable_id))) continue;
    if (a.entregable_id) continue; // vinculada a otra actividad de la línea base (de otro profesional)
    if (a.clasificacion === 'TRANSVERSAL') continue;
    filas.push({ tipo: 'NUEVA', situacion: null, entregable: null, actividades: [a], exclusion: null, sugerencia: null });
  }
  const cuenta = (t) => filas.filter((f) => f.tipo === t).length;
  const abiertas = asignadas.filter((e) => (e.situacion_lb || e.estado) !== 'CONCLUIDO').length;
  return { filas, resumen: { asignadas: asignadas.length, abiertas, cubiertas: cuenta('CUBIERTA'), huecos: cuenta('HUECO'), excluidas: cuenta('EXCLUIDA'), nuevas: cuenta('NUEVA'), referencia: cuenta('REFERENCIA') } };
}

/** Hojas de un Excel/CSV/XML como texto (una fila por línea, celdas separadas por « | »), para el asistente. */
function tablasATexto(hojas, max = 60000) {
  const partes = [];
  for (const h of hojas || []) {
    partes.push(`=== HOJA: ${h.nombre || 'Hoja'} ===`);
    for (const f of h.filas || []) {
      const celdas = (Array.isArray(f) ? f : Object.values(f || {})).map((c) => String(c ?? '').replace(/\s+/g, ' ').trim());
      if (celdas.some(Boolean)) partes.push(celdas.join(' | '));
    }
  }
  return partes.join('\n').slice(0, max);
}
const l2 = (s) => String(s || '');

// ---------------------------------------------------------------- servicio
function crearLineaBase({ servicio, repo, almacen, contrataciones, leerDocumento = null, extraerConIA = null, seleccionarConIA = null, quitarMontos = (t) => t }) {
  // líneas base registradas por el Director OTI, independientes de los proyectos (db/26)
  const registro = crearRegistroLineaBase({ servicio, repo, almacen, contrataciones, normalizarEntregables, fechaDe, formatos: FORMATOS_LINEA_BASE, seleccionarConIA, quitarMontos });
  /** Lee el documento de línea base (token temporal) y propone sus entregables; nada se graba. */
  async function leer(token, ctx) {
    const t = contrataciones.tomarTemporal(token, ctx, 'el documento de línea base', { soloPdf: false });
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const advertencias = [];
    let l;
    try { l = await leerDocumento(t.buffer, t.nombre); } catch (e) { throw error(400, `No se pudo leer el documento de línea base: ${e.message}`); }
    let lista = []; let origen = null; let fechaCorte = null; let omitidos = 0;
    const conIA = async (texto) => {
      try {
        const r = await extraerConIA({ texto: quitarMontos(texto), usuario: { correo: ctx.usuario } }, 'linea_base');
        omitidos = r.omitidos || 0; fechaCorte = (r.linea_base && r.linea_base.fecha_corte) || null;
        if (r.truncado) advertencias.push('El documento es extenso: el asistente leyó solo la primera parte');
        return (r.linea_base && r.linea_base.entregables) || [];
      } catch (e) { advertencias.push(`No se pudo usar el asistente de IA (${e.message}): se leyeron las columnas o el texto del documento`); return []; }
    };
    let columnas = null; let hoja = null;
    const consolidado = l.tipo === 'tablas' ? leerTablasLineaBase(l.hojas) : null;
    if (consolidado && consolidado.formato === 'CONSOLIDADO') {
      // consolidado del desarrollo: columnas conocidas y reglas fijas de situación, tipo y hallazgos (sin IA)
      lista = consolidado.filas; origen = 'CONSOLIDADO'; columnas = consolidado.columnas; hoja = consolidado.hoja;
    } else if (l.tipo === 'tablas') {
      // con IA, la tabla se le envía como texto para que reconozca los campos aunque las columnas tengan otros nombres
      if (extraerConIA) { lista = await conIA(tablasATexto(l.hojas)); if (lista.length) origen = 'IA'; }
      if (!lista.length) { lista = lineaBaseDeTablas(l.hojas); origen = 'TABLA'; }
      if (!lista.length) advertencias.push('No se reconocieron los requerimientos del documento (se esperan, por ejemplo, columnas de código, requerimiento, estado, avance, lo realizado y lo pendiente)');
    } else {
      const texto = String(l.texto || '');
      if (texto.trim().length < 50) advertencias.push('No se pudo leer texto del documento (¿es un PDF escaneado?): adjunte el cronograma en Excel, CSV o XML de MS Project');
      else {
        if (extraerConIA) { lista = await conIA(texto); if (lista.length) origen = 'IA'; }
        if (!lista.length) { lista = lineaBaseDeTexto(texto); origen = origen || 'TEXTO'; }
        if (!lista.length) advertencias.push('No se identificaron entregables en el documento: revíselo o adjunte el cronograma en Excel, CSV o XML');
      }
    }
    const { filas, advertencias: adv } = normalizarEntregables(lista);
    // corte tomado del nombre del documento (« - 041226» = 04/12/2026) si el documento no lo dice
    if (!fechaCorte) { const m = /(\d{2})(\d{2})(\d{2})(?=\D*$)/.exec(String(t.nombre).replace(/\.[a-z0-9]+$/i, '')); if (m) fechaCorte = fechaDe(`${m[1]}/${m[2]}/20${m[3]}`); }
    // año de referencia (db/26): el que nombra el documento (« 2027 v.05 ») o el en curso
    const anioReferencia = anioDeTexto(String(t.nombre).replace(/\s*-\s*\d{6}(?=\D*$)/, '')) || Number(new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 4));
    return { documento: t.nombre, origen, hoja, columnas, fecha_corte: fechaCorte, anio_referencia: anioReferencia, entregables: filas, advertencias: [...advertencias, ...adv], datos_personales_omitidos: omitidos };
  }

  /**
   * Línea base de un proyecto continuo (db/26): siempre sale de una línea base REGISTRADA.
   *   { incorporar: [ids] }                         toma esas actividades de las líneas base registradas
   *   { documento, entregables, fecha_corte, nombre } (forma anterior) registra la línea base con lo leído y la toma
   *                                                 completa para el proyecto
   */
  async function registrar(proyecto_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const p = d.proyectos.find((x) => x.proyecto_id === Number(proyecto_id) && x.activo !== 0);
    if (!p) throw error(404, 'Proyecto no encontrado');
    if (!Number(p.con_linea_base)) throw error(409, 'El proyecto no maneja línea base: solo la tiene el proyecto que continúa uno anterior');
    const e = entrada || {};
    if (Array.isArray(e.incorporar)) {
      const r = await registro.incorporar(p.proyecto_id, { entregables: e.incorporar, motivo: e.motivo || 'Tomado al registrar el proyecto' }, ctx);
      return { entregables: r.incorporadas, documento: null, advertencias: r.advertencias, pendientes: [], lineas_base: r.lineas_base };
    }
    if (!normalizarEntregables(e.entregables).filas.length) throw error(400, 'La línea base debe tener al menos un entregable con nombre');
    const reg = await registro.registrar({ nombre: e.nombre || `Línea base del proyecto ${p.codigo}`, descripcion: e.descripcion, anio_referencia: e.anio_referencia, documento: e.documento, entregables: e.entregables, fecha_corte: e.fecha_corte, formato: e.formato }, ctx);
    const todas = (await registro.detalle(reg.linea_base_id)).entregables.map((x) => x.entregable_id);
    const inc = await registro.incorporar(p.proyecto_id, { entregables: todas, motivo: `Línea base ${reg.codigo} del proyecto` }, ctx);
    return { entregables: inc.incorporadas, documento: reg.documento, advertencias: [...reg.advertencias, ...inc.advertencias], pendientes: reg.pendientes, linea_base_id: reg.linea_base_id, codigo: reg.codigo };
  }

  /**
   * Asigna entregables de la línea base del proyecto a uno de sus profesionales (o los libera con consultor_id null).
   * `entrada`: { consultor_id, entregables: [{ entregable_id, revision }], motivo }.
   */
  async function asignar(proyecto_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const pid = Number(proyecto_id);
    const consultorId = entrada && entrada.consultor_id !== null && entrada.consultor_id !== undefined && entrada.consultor_id !== '' ? Number(entrada.consultor_id) : null;
    if (consultorId !== null) {
      const c = d.consultores.find((x) => x.consultor_id === consultorId && x.activo !== 0);
      if (!c || Number(c.proyecto_id) !== pid) throw error(400, 'El profesional no pertenece a este proyecto');
    }
    const pedidos = (entrada && Array.isArray(entrada.entregables) ? entrada.entregables : []);
    if (!pedidos.length) throw error(400, 'Elija al menos un entregable de la línea base');
    const filas = pedidos.map((x) => {
      const id = Number(x && (x.entregable_id ?? x));
      const lb = (d.linea_base || []).find((e) => e.entregable_id === id && e.activo !== 0);
      const proyectoLb = lb && (lb.proyecto_id ? Number(lb.proyecto_id) : (d.consultores.find((c) => c.consultor_id === lb.consultor_id) || {}).proyecto_id);
      if (!lb || Number(proyectoLb) !== pid) throw error(400, `El entregable ${id} no es de la línea base de este proyecto`);
      if (x && x.revision !== undefined && x.revision !== null && Number(x.revision) !== Number(lb.revision)) throw error(409, `Otro usuario modificó el entregable ${lb.edt}. Recargue y vuelva a intentar.`);
      return lb;
    });
    const c = consultorId !== null ? d.consultores.find((x) => x.consultor_id === consultorId) : null;
    const motivo = limpio(entrada && entrada.motivo, 300) || (c ? `Línea base asignada a ${c.clave}` : 'Entregable de línea base liberado (sin profesional)');
    await repo.transaccion(async (t) => {
      for (const lb of filas) {
        if ((lb.consultor_id ?? null) === consultorId) continue;
        await t.actualizar('linea_base_entregable', lb.entregable_id, { consultor_id: consultorId, proyecto_id: pid }, { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo, revision: lb.revision, consultor_id: consultorId ?? lb.consultor_id ?? null });
      }
    });
    await servicio.recalcularYGuardar(ctx.usuario, motivo);
    return { asignados: filas.length, consultor_id: consultorId };
  }

  /**
   * Separar una actividad de la línea base que trae varios requerimientos («17A y 18») o varios responsables
   * («Eduardo Ramírez, Carlos Alvarez») en una actividad por parte (Revisión de consistencia, 12/12/2026).
   * entrada: { partes: [{ requerimiento_codigo, responsable, nombre }], motivo, revision } (dos o más partes).
   * La primera parte se queda en la fila original (conserva su EDT y su vínculo con el plan); las demás son actividades
   * nuevas del mismo requerimiento, con el mismo estado, avance y tareas, y el EDT siguiente del grupo (R06.1 → R06.3).
   * Los hallazgos de «varios requerimientos» y «más de un responsable» quedan resueltos; los demás se conservan.
   */
  async function separar(entregable_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const lb = (d.linea_base || []).find((e) => e.entregable_id === Number(entregable_id) && e.activo !== 0);
    if (!lb) throw error(404, 'Actividad de la línea base no encontrada');
    if (entrada && entrada.revision !== undefined && entrada.revision !== null && Number(entrada.revision) !== Number(lb.revision)) throw error(409, `Otro usuario modificó la actividad ${lb.edt}. Recargue y vuelva a intentar.`);
    const partes = (Array.isArray(entrada && entrada.partes) ? entrada.partes : []).map((p) => ({ requerimiento_codigo: limpio(p && p.requerimiento_codigo, 40), responsable: limpio(p && p.responsable, 200), nombre: limpio(p && p.nombre, 400) }));
    if (partes.length < 2) throw error(400, 'Indique al menos dos partes para separar la actividad');
    if (partes.length > 10) throw error(400, 'Se separa en a lo más 10 partes');
    if (partes.some((p) => !p.nombre || p.nombre.length < 3)) throw error(400, 'Cada parte necesita su actividad (al menos 3 caracteres)');
    const motivo = limpio(entrada && entrada.motivo, 300);
    if (!motivo || motivo.length < 5) throw error(400, 'Indique el motivo de la separación (al menos 5 caracteres)');
    const proyecto_id = lb.proyecto_id ? Number(lb.proyecto_id) : ((d.consultores.find((c) => c.consultor_id === lb.consultor_id) || {}).proyecto_id ?? null);
    // una actividad de la línea base registrada (db/26, sin proyecto) se numera dentro de su línea base
    const registrada = !proyecto_id && lb.linea_base_id;
    const delProyecto = registrada
      ? (d.linea_base || []).filter((e) => e.activo !== 0 && !e.proyecto_id && Number(e.linea_base_id) === Number(lb.linea_base_id))
      : (d.linea_base || []).filter((e) => (e.proyecto_id ? Number(e.proyecto_id) : ((d.consultores.find((c) => c.consultor_id === e.consultor_id) || {}).proyecto_id)) === proyecto_id);
    const usados = new Set(delProyecto.map((e) => String(e.edt).toUpperCase()));
    const m = /^(.*\.)(\d+)$/.exec(String(lb.edt));
    let n = m ? Math.max(...delProyecto.filter((e) => String(e.edt).startsWith(m[1])).map((e) => Number(String(e.edt).slice(m[1].length)) || 0)) : 1;
    const siguiente = () => { let edt; do { n += 1; edt = m ? `${m[1]}${n}` : `${lb.edt}-${n}`; } while (usados.has(edt.toUpperCase())); usados.add(edt.toUpperCase()); return String(edt).slice(0, 20); };
    let hallazgos = []; try { hallazgos = lb.hallazgos ? JSON.parse(lb.hallazgos) : []; } catch { hallazgos = []; }
    const quedan = (Array.isArray(hallazgos) ? hallazgos : []).filter((h) => !/varios requerimientos|más de un responsable/i.test(h));
    const hJson = quedan.length ? JSON.stringify(quedan) : null;
    const opts = { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo: `Actividad ${lb.edt} de la línea base separada en ${partes.length}: ${motivo}`, consultor_id: lb.consultor_id ?? null };
    const COPIA = ['consultor_id', 'proyecto_id', 'linea_base_id', 'anio', 'descripcion', 'estado', 'realizado', 'pendiente', 'inicio_lb', 'fin_lb', 'avance_corte', 'fecha_corte_lb', 'situacion', 'situacion_oti', 'fuente',
      'requerimiento_nombre', 'requerimiento_grupo', 'tipo', 'estado_desarrollo', 'estado_revision', 'situacion_lb', 'avance_inferido', 'tareas'];
    const base = Object.fromEntries(COPIA.filter((k) => lb[k] !== undefined).map((k) => [k, lb[k]]));
    if (proyecto_id && !base.proyecto_id) base.proyecto_id = proyecto_id;
    const creadas = await repo.transaccion(async (tx) => {
      const [primera, ...resto] = partes;
      await tx.actualizar('linea_base_entregable', lb.entregable_id, { requerimiento_codigo: primera.requerimiento_codigo, responsable: primera.responsable, nombre: primera.nombre, hallazgos: hJson }, { ...opts, revision: lb.revision });
      const out = [];
      for (const p of resto) out.push(await tx.crear('linea_base_entregable', { ...base, edt: siguiente(), requerimiento_codigo: p.requerimiento_codigo, responsable: p.responsable, nombre: p.nombre, hallazgos: hJson }, opts));
      return out;
    });
    await servicio.recalcularYGuardar(ctx.usuario, opts.motivo);
    return { ok: true, original: lb.edt, nuevas: creadas.map((x) => x.edt) };
  }

  /** Datos del cotejo de un profesional: sus actividades de la línea base, las de su plan vigente y sus exclusiones. */
  function datosCotejo(d, consultor_id) {
    const cid = Number(consultor_id);
    const asignadas = (d.linea_base || []).filter((e) => e.consultor_id === cid && e.activo !== 0 && e.activo !== false);
    const plan = (d.planes || []).filter((p) => p.consultor_id === cid && p.activo !== 0).sort((a, b) => b.plan_id - a.plan_id)[0] || null;
    const actividades = plan ? (d.actividades || []).filter((a) => a.plan_id === plan.plan_id && a.activo !== 0 && a.activo !== false && a.estado !== 'ANULADA' && !a.es_resumen) : [];
    const exclusiones = (d.controles_cambio || []).filter((x) => x.consultor_id === cid && x.tipo === 'EXCLUSION' && x.activo !== 0 && x.estado !== 'RECHAZADO');
    return { asignadas, plan, actividades, exclusiones };
  }

  /** Cotejo del plan de trabajo de un profesional con la línea base que se le asignó (vista «Cotejo»). */
  async function cotejo(proyecto_id, consultor_id) {
    const d = await servicio.datos(true);
    const c = d.consultores.find((x) => x.consultor_id === Number(consultor_id) && x.activo !== 0);
    if (!c || Number(c.proyecto_id) !== Number(proyecto_id)) throw error(404, 'El profesional no pertenece a este proyecto');
    const { asignadas, plan, actividades, exclusiones } = datosCotejo(d, c.consultor_id);
    const r = cotejoPuro({ asignadas, actividades, exclusiones });
    const subs = (a) => { try { const x = JSON.parse(a.subactividades || '[]'); return Array.isArray(x) ? x.map((s) => ({ texto: s.t, producto: s.p || '' })) : []; } catch { return []; } };
    const act = (a) => ({ actividad_id: a.actividad_id, numero: a.numero, descripcion: a.descripcion, producto: a.producto || '', clasificacion: a.clasificacion || null, entregable_id: a.entregable_id || null, subactividades: subs(a) });
    const lbPublica = (e) => e && ({ entregable_id: e.entregable_id, edt: e.edt, revision: e.revision, requerimiento_codigo: e.requerimiento_codigo || null, requerimiento_nombre: e.requerimiento_nombre || null, nombre: e.nombre, situacion_lb: e.situacion_lb || null, estado: e.estado || null, avance_corte: Number(e.avance_corte) || 0, avance_inferido: e.avance_inferido ? 1 : 0, hallazgos: (() => { try { return e.hallazgos ? JSON.parse(e.hallazgos) : []; } catch { return []; } })(), tareas: (() => { try { return e.tareas ? JSON.parse(e.tareas) : []; } catch { return []; } })() });
    return {
      consultor: { consultor_id: c.consultor_id, clave: c.clave, nombres: c.nombres },
      plan: plan && { plan_id: plan.plan_id, estado: plan.estado, nombre: plan.nombre },
      resumen: { ...r.resumen, acciones: actividades.reduce((n, a) => n + Math.max(1, subs(a).length), 0), subactividades: actividades.reduce((n, a) => n + subs(a).length, 0), actividades_plan: actividades.length },
      filas: r.filas.map((f) => ({ tipo: f.tipo, situacion: f.situacion, entregable: lbPublica(f.entregable), actividades: f.actividades.map(act), exclusion: f.exclusion && { control_cambio_id: f.exclusion.control_cambio_id, motivo: f.exclusion.observacion, fecha: f.exclusion.fecha }, sugerencia: f.sugerencia })),
    };
  }

  /** Actividades de la línea base asignadas y pendientes que no tienen actividad en el plan ni exclusión (para aprobar). */
  function huecosDelPlan(d, consultor_id) {
    const { asignadas, actividades, exclusiones } = datosCotejo(d, consultor_id);
    // solo cuenta la línea base con situación (db/24, proyecto continuo); GF2026 no cambia
    return cotejoPuro({ asignadas: asignadas.filter((e) => e.situacion_lb), actividades, exclusiones }).filas.filter((f) => f.tipo === 'HUECO').map((f) => f.entregable);
  }

  /** Exclusión justificada de una actividad pendiente de la línea base: se guarda en el control de cambios con su motivo. */
  async function excluir(proyecto_id, consultor_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const c = d.consultores.find((x) => x.consultor_id === Number(consultor_id) && x.activo !== 0);
    if (!c || Number(c.proyecto_id) !== Number(proyecto_id)) throw error(404, 'El profesional no pertenece a este proyecto');
    const e = (d.linea_base || []).find((x) => x.entregable_id === Number(entrada && entrada.entregable_id) && x.consultor_id === c.consultor_id && x.activo !== 0);
    if (!e) throw error(400, 'La actividad no es de la línea base asignada a este profesional');
    const motivo = limpio(entrada && entrada.motivo, 1000);
    if (!motivo || motivo.length < 10) throw error(400, 'Justifique la exclusión (al menos 10 caracteres)');
    const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    const opts = { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo: `Exclusión justificada de la actividad ${e.edt} de la línea base: ${motivo}`, consultor_id: c.consultor_id };
    const fila = await repo.transaccion((t) => t.crear('control_cambio', { consultor_id: c.consultor_id, entregable_id: e.entregable_id, tipo: 'EXCLUSION', estado: 'APROBADO', fecha: hoy, titulo: `Exclusión de ${e.edt}${e.requerimiento_codigo ? ` (${e.requerimiento_codigo})` : ''}: ${String(e.nombre).slice(0, 200)}`, observacion: motivo }, opts));
    await servicio.recalcularYGuardar(ctx.usuario, opts.motivo);
    return { control_cambio_id: fila.control_cambio_id };
  }

  return { leer, registrar, asignar, separar, cotejo, excluir, huecosDelPlan, registro };
}

module.exports = { responsableEs, lineaBaseDelProfesional, cotejoPuro, lineaBaseConsolidado, leerTablasLineaBase, situacionDe, tipoDe, porcentajeDoc, SITUACIONES, GRUPO_SITUACION, crearLineaBase, normalizarEntregables, lineaBaseDeTablas, lineaBaseDeTexto, tablasATexto, estadoDe, fechaDe, avanceDe, FORMATOS_LINEA_BASE, ESTADOS };
