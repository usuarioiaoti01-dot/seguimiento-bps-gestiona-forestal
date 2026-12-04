'use strict';
/**
 * Línea base del PROYECTO CONTINUO (db/23).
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
const COLUMNAS = {
  edt: /^(edt|wbs|codigo|cod\.?|item|n[°ºo.]*|numero|id)$/,
  nombre: /(nombre|entregable|producto|tarea|actividad|descripcion|denominacion)/,
  inicio: /(inicio|comienzo|start|desde)/,
  fin: /(^fin|termino|finaliza|finish|hasta|fecha fin|fin lb)/,
  responsable: /(responsable|recurso|rol|perfil|profesional|encargado|asignado)/,
  avance: /(avance|% ?completado|complet|progreso|%)/,
};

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
    const lista = filas.slice(enc.fila + 1).map((f) => ({
      edt: mapa.edt !== undefined ? limpio(f[mapa.edt], 20) : null,
      nombre: limpio(f[mapa.nombre], 400),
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
    .map((m) => ({ edt: m[1], nombre: limpio(m[2], 400), inicio: fechaDe(m[3]), fin: fechaDe(m[4]), responsable: null, avance: null }))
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
    filas.push({ edt, nombre, inicio_lb: inicio, fin_lb: fin, responsable: limpio(x.responsable, 200), avance_corte: avanceDe(x.avance ?? x.avance_corte) ?? 0 });
  }
  if ((lista || []).length > MAX_ENTREGABLES) advertencias.push(`Solo se toman los primeros ${MAX_ENTREGABLES} entregables`);
  return { filas, advertencias };
}

// ---------------------------------------------------------------- servicio
function crearLineaBase({ servicio, repo, almacen, contrataciones, leerDocumento = null, extraerConIA = null, quitarMontos = (t) => t }) {
  /** Lee el documento de línea base (token temporal) y propone sus entregables; nada se graba. */
  async function leer(token, ctx) {
    const t = contrataciones.tomarTemporal(token, ctx, 'el documento de línea base', { soloPdf: false });
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const advertencias = [];
    let l;
    try { l = await leerDocumento(t.buffer, t.nombre); } catch (e) { throw error(400, `No se pudo leer el documento de línea base: ${e.message}`); }
    let lista = []; let origen = null; let fechaCorte = null; let omitidos = 0;
    if (l.tipo === 'tablas') {
      lista = lineaBaseDeTablas(l.hojas); origen = 'TABLA';
      if (!lista.length) advertencias.push('No se reconocieron las columnas del documento (se esperan, por ejemplo, EDT, Entregable o Nombre, Inicio, Fin, Responsable y Avance)');
    } else {
      const texto = String(l.texto || '');
      if (texto.trim().length < 50) advertencias.push('No se pudo leer texto del documento (¿es un PDF escaneado?): adjunte el cronograma en Excel, CSV o XML de MS Project');
      else {
        if (extraerConIA) {
          try {
            const r = await extraerConIA({ texto: quitarMontos(texto), usuario: { correo: ctx.usuario } }, 'linea_base');
            lista = (r.linea_base && r.linea_base.entregables) || []; fechaCorte = (r.linea_base && r.linea_base.fecha_corte) || null; omitidos = r.omitidos || 0; origen = 'IA';
            if (r.truncado) advertencias.push('El documento es extenso: el asistente leyó solo la primera parte');
          } catch (e) { advertencias.push(`No se pudo usar el asistente de IA (${e.message}): los entregables se tomaron del texto`); }
        }
        if (!lista.length) { lista = lineaBaseDeTexto(texto); origen = origen || 'TEXTO'; }
        if (!lista.length) advertencias.push('No se identificaron entregables en el documento: revíselo o adjunte el cronograma en Excel, CSV o XML');
      }
    }
    const { filas, advertencias: adv } = normalizarEntregables(lista);
    return { documento: t.nombre, origen, fecha_corte: fechaCorte, entregables: filas, advertencias: [...advertencias, ...adv], datos_personales_omitidos: omitidos };
  }

  /**
   * Crea los entregables de la línea base del proyecto (sin profesional asignado) en una sola transacción y guarda el
   * documento en el almacén. `entrada`: { documento: token, entregables: [...], fecha_corte }.
   */
  async function registrar(proyecto_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const p = d.proyectos.find((x) => x.proyecto_id === Number(proyecto_id) && x.activo !== 0);
    if (!p) throw error(404, 'Proyecto no encontrado');
    if (!Number(p.con_linea_base)) throw error(409, 'El proyecto no maneja línea base: solo la tiene el proyecto que continúa uno anterior');
    const existentes = (d.linea_base || []).filter((e) => Number(e.proyecto_id) === p.proyecto_id || (e.consultor_id && (d.consultores.find((c) => c.consultor_id === e.consultor_id) || {}).proyecto_id === p.proyecto_id)).map((e) => e.edt);
    const { filas, advertencias } = normalizarEntregables(entrada && entrada.entregables, { existentes });
    if (!filas.length) throw error(400, 'La línea base debe tener al menos un entregable con nombre');
    const doc = entrada && entrada.documento ? contrataciones.tomarTemporal(entrada.documento, ctx, 'el documento de línea base', { soloPdf: false }) : null;
    const corte = fechaDe(entrada && entrada.fecha_corte);
    const opts = { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo: `Línea base del proyecto ${p.codigo}${doc ? ` (${doc.nombre})` : ''}` };
    const creados = await repo.transaccion(async (t) => {
      const r = [];
      for (const f of filas) r.push(await t.crear('linea_base_entregable', { ...f, proyecto_id: p.proyecto_id, consultor_id: null, fecha_corte_lb: corte, fuente: doc ? limpio(doc.nombre, 200) : 'Registro del proyecto continuo' }, opts));
      return r;
    });
    let documento = null; const pendientes = [];
    if (doc) {
      try {
        const g = await almacen.guardar({ tipo: 'LINEA_BASE', entidad: 'proyecto', entidad_id: p.proyecto_id, proyecto_id: p.proyecto_id, buffer: doc.buffer, nombre: doc.nombre, permitidos: FORMATOS_LINEA_BASE }, { usuario: ctx.usuario, origen: ctx.origen || 'UI' });
        contrataciones.liberarTemporal(entrada.documento);
        documento = { documento_id: g.documento_id, nombre_original: g.nombre_original };
      } catch (e) { pendientes.push(`Documento de línea base: ${e.message}`); }
    }
    await servicio.recalcularYGuardar(ctx.usuario, `Línea base del proyecto ${p.codigo}`);
    return { entregables: creados.length, documento, advertencias, pendientes };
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

  return { leer, registrar, asignar };
}

module.exports = { crearLineaBase, normalizarEntregables, lineaBaseDeTablas, lineaBaseDeTexto, fechaDe, avanceDe, FORMATOS_LINEA_BASE };
