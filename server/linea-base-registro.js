'use strict';
/**
 * Líneas base REGISTRADAS (db/26, decisión del usuario del 14/12/2026).
 *
 * 1. Solo el Director OTI registra la línea base (las rutas exigen ADMIN; permisos.js niega al Jefe toda escritura
 *    de una línea base sin proyecto).
 * 2. Registrarla NO crea un proyecto: el documento se analiza (mismo lector que antes: consolidado, tablas, IA o texto)
 *    y sus requerimientos y actividades quedan guardados en `sgf.linea_base` + `sgf.linea_base_entregable` (con
 *    linea_base_id y sin proyecto). Cuando el Director registra un proyecto (o después, desde su «Línea base»),
 *    elige qué tomar: toda la línea base o parte de ella; el asistente de IA propone los requerimientos útiles para
 *    ese proyecto (sin IA, por coincidencia de palabras con sus datos). Lo elegido se COPIA a la línea base del
 *    proyecto (origen_entregable_id = la actividad registrada): el proyecto trabaja sobre su copia —asignación,
 *    cotejo, separar, corregir— y la registrada se conserva como se registró, disponible para otros proyectos.
 * 3. Cada actividad indica a qué AÑO corresponde (el año en curso o uno futuro): permite planificar a futuro
 *    (vista «Planificación por año») sin obligar a crear un proyecto.
 *
 * Funciones puras: anioDeTexto, anioSugerido, siguienteCodigo, requerimientosDe, prepararIncorporacion, seleccionSinIA.
 */

const error = (estado, mensaje) => Object.assign(new Error(mensaje), { estado });
const limpio = (v, max) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t ? t.slice(0, max) : null; };
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const vivo = (x) => x && x.activo !== 0 && x.activo !== false;
const hoyLima = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const ANIO_MIN = 2000; const ANIO_MAX = 2100;
const anioValido = (n) => Number.isInteger(n) && n >= ANIO_MIN && n <= ANIO_MAX;
const lista = (v) => { try { const x = v ? (typeof v === 'string' ? JSON.parse(v) : v) : []; return Array.isArray(x) ? x : []; } catch { return []; } };

// ---------------------------------------------------------------- funciones puras
/** El último año (2000–2100) que aparece en un texto: «… 2027 v.05 - 121226» → 2027; null si no hay. */
function anioDeTexto(texto) {
  const m = String(texto || '').match(/(?<!\d)20\d{2}(?!\d)/g);
  if (!m) return null;
  const n = Number(m[m.length - 1]);
  return anioValido(n) ? n : null;
}

/**
 * Año al que corresponde una actividad: el indicado; si no, la referencia de la línea base, salvo lo que el documento
 * TRASLADA («2027», «próximo año», «no se llegó»): va al año que nombre su estado si no es anterior a la referencia
 * («Reprogramado para 2027» en una línea base 2027 es de 2027); si no nombra año, al siguiente de la referencia cuando
 * el documento informa del año en curso o de uno pasado (lo que no se llegó a hacer), y a la referencia cuando el
 * documento ya es la planificación de un año futuro.
 */
function anioSugerido(e, referencia, anioActual = Number(hoyLima().slice(0, 4))) {
  const propio = Number(e && e.anio);
  if (anioValido(propio)) return propio;
  if (e && e.situacion_lb === 'TRASLADADO') {
    const dicho = anioDeTexto(`${e.estado_desarrollo || ''} ${e.estado_revision || ''}`);
    if (dicho && dicho >= referencia) return dicho;
    return referencia > anioActual ? referencia : referencia + 1;
  }
  return referencia;
}

/** Código de la siguiente línea base registrada del año: LB-AAAA-NNN. */
function siguienteCodigo(lineas, anio) {
  const pref = `LB-${anio}-`;
  const n = Math.max(0, ...(lineas || []).filter((l) => String(l.codigo || '').startsWith(pref)).map((l) => Number(String(l.codigo).slice(pref.length)) || 0));
  return `${pref}${String(n + 1).padStart(3, '0')}`;
}

/** Clave del requerimiento de una actividad registrada: línea base + grupo (o la propia actividad si no tiene grupo). */
const claveReq = (e) => `${e.linea_base_id}:${Number.isInteger(Number(e.requerimiento_grupo)) && e.requerimiento_grupo !== null ? Number(e.requerimiento_grupo) : `a${e.entregable_id}`}`;

/** Requerimientos (en el orden del documento) con sus actividades. */
function requerimientosDe(actividades) {
  const m = new Map();
  for (const e of actividades) {
    const k = claveReq(e);
    if (!m.has(k)) m.set(k, { clave: k, linea_base_id: e.linea_base_id, codigo: e.requerimiento_codigo || null, nombre: e.requerimiento_nombre || e.nombre, actividades: [] });
    const r = m.get(k);
    if (!r.codigo && e.requerimiento_codigo) r.codigo = e.requerimiento_codigo;
    r.actividades.push(e);
  }
  return [...m.values()];
}

// situación de la matriz → grupo (T, P, N) → estado del requerimiento (la misma regla que linea-base.js)
const GRUPO_SIT = { CONCLUIDO: 'T', POR_CONFORMIDAD: 'T', OBSERVADO: 'P', EN_DESARROLLO: 'P', POR_INICIAR: 'N', BLOQUEADO: 'N', TRASLADADO: 'N' };
const ESTADO_GRUPO = { T: 'CONCLUIDO', P: 'PENDIENTE', N: 'NO_COMPLETADO' };
const TIPOS = ['ANALISIS', 'DESARROLLO', 'AJUSTE'];

/** Siguiente EDT libre del grupo (R03.n) entre `filas` (todas las de la línea base, también las retiradas). */
function siguienteEdt(filas, grupo) {
  const pref = `R${String(grupo).padStart(2, '0')}.`;
  const usados = new Set(filas.map((e) => String(e.edt).toUpperCase()));
  let n = Math.max(0, ...filas.filter((e) => String(e.edt).toUpperCase().startsWith(pref)).map((e) => Number(String(e.edt).slice(pref.length)) || 0));
  let edt;
  do { n += 1; edt = `${pref}${n}`; } while (usados.has(edt.toUpperCase()));
  return edt;
}

/**
 * Campos de una actividad de la línea base registrada que el Director corrige o registra (valida y normaliza).
 * `nueva` exige el nombre. La situación fija también el estado del requerimiento; el avance escrito deja de ser inferido.
 */
function camposActividad(e, { nueva = false } = {}) {
  const c = {};
  const tiene = (k) => e[k] !== undefined;
  if (nueva || tiene('nombre')) { const n = limpio(e.nombre, 400); if (!n || n.length < 3) throw error(400, 'Indique la actividad (al menos 3 caracteres)'); c.nombre = n; }
  if (tiene('descripcion')) c.descripcion = limpio(e.descripcion, 1000);
  if (tiene('responsable')) c.responsable = limpio(e.responsable, 200);
  if (tiene('estado_desarrollo')) c.estado_desarrollo = limpio(e.estado_desarrollo, 100);
  if (tiene('estado_revision')) c.estado_revision = limpio(e.estado_revision, 200);
  if (tiene('tipo')) { const t = e.tipo ? String(e.tipo).toUpperCase() : null; if (t && !TIPOS.includes(t)) throw error(400, 'Tipo de actividad no válido (Análisis, Desarrollo o Ajuste)'); c.tipo = t; }
  if (nueva || tiene('situacion_lb')) {
    const s = e.situacion_lb ? String(e.situacion_lb).toUpperCase() : (nueva ? 'POR_INICIAR' : null);
    if (!GRUPO_SIT[s]) throw error(400, 'Situación no válida');
    c.situacion_lb = s; c.estado = ESTADO_GRUPO[GRUPO_SIT[s]];
  }
  if (nueva || tiene('avance_corte')) {
    const a = e.avance_corte === undefined || e.avance_corte === null || e.avance_corte === '' ? 0 : Number(e.avance_corte);
    if (!Number.isFinite(a) || a < 0 || a > 100) throw error(400, 'El avance va de 0 a 100 %');
    c.avance_corte = Math.round(a * 100) / 100; c.avance_inferido = 0;
  }
  if (tiene('tareas')) {
    const t = (Array.isArray(e.tareas) ? e.tareas : String(e.tareas || '').split(/\r?\n/)).map((x) => limpio(x, 500)).filter(Boolean);
    c.tareas = t.length ? JSON.stringify(t) : null;
  }
  if (tiene('anio') && e.anio !== null && e.anio !== '') { const a = Number(e.anio); if (!anioValido(a)) throw error(400, 'Indique un año válido'); c.anio = a; }
  return c;
}

// campos que la línea base del proyecto toma de la actividad registrada
const COPIA = ['nombre', 'descripcion', 'estado', 'realizado', 'pendiente', 'responsable', 'inicio_lb', 'fin_lb', 'avance_corte', 'fecha_corte_lb', 'situacion', 'situacion_oti',
  'requerimiento_codigo', 'requerimiento_nombre', 'tipo', 'estado_desarrollo', 'estado_revision', 'situacion_lb', 'avance_inferido', 'hallazgos', 'tareas', 'anio', 'linea_base_id', 'fuente'];

/**
 * Filas que se crean en la línea base del proyecto con las actividades elegidas. Conserva el EDT y el grupo del
 * requerimiento salvo que choquen con lo que el proyecto ya tiene (o entre dos líneas base): entonces los grupos
 * entrantes se renumeran a continuación del mayor del proyecto (R03.2 → R12.2) y un EDT repetido de otro formato pasa
 * a LB-NNN. Un requerimiento que el proyecto ya tomó antes (`yaEnProyecto`: clave del requerimiento registrado → grupo
 * en el proyecto) suma sus actividades a ese mismo grupo. Devuelve { filas, advertencias }.
 */
function prepararIncorporacion({ elegidas, delProyecto = [], yaEnProyecto = new Map() }) {
  const advertencias = [];
  const usadosEdt = new Set(delProyecto.map((e) => String(e.edt).toUpperCase()));
  const gruposProyecto = new Set(delProyecto.map((e) => Number(e.requerimiento_grupo)).filter((n) => Number.isInteger(n) && n > 0));
  const grupoDe = (e) => (Number.isInteger(Number(e.requerimiento_grupo)) && e.requerimiento_grupo !== null ? Number(e.requerimiento_grupo) : null);
  // grupo entrante por requerimiento (línea base + grupo)
  const entrantes = new Map();
  for (const e of elegidas) { const g = grupoDe(e); if (g !== null && !yaEnProyecto.has(claveReq(e)) && !entrantes.has(claveReq(e))) entrantes.set(claveReq(e), g); }
  const numeros = [...entrantes.values()];
  const choca = numeros.some((g) => gruposProyecto.has(g)) || new Set(numeros).size < numeros.length;
  const nuevoGrupo = new Map();
  if (choca) {
    let n = Math.max(0, ...gruposProyecto);
    for (const k of entrantes.keys()) nuevoGrupo.set(k, ++n);
    advertencias.push(`Los requerimientos se renumeraron a partir del grupo ${Math.max(0, ...gruposProyecto) + 1} para no repetir los que el proyecto ya tiene`);
  }
  let lbN = 0;
  const filas = elegidas.map((e) => {
    const base = Object.fromEntries(COPIA.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));
    for (const k of ['hallazgos', 'tareas']) if (Array.isArray(base[k])) base[k] = base[k].length ? JSON.stringify(base[k]) : null;
    let grupo = grupoDe(e); let edt = String(e.edt);
    const destino = yaEnProyecto.get(claveReq(e)) ?? (choca && grupo !== null ? nuevoGrupo.get(claveReq(e)) : null);
    if (destino !== null && destino !== undefined && destino !== grupo) {
      grupo = destino;
      const m = /^R\d+\.(\d+)$/i.exec(edt);
      if (m) edt = `R${String(grupo).padStart(2, '0')}.${m[1]}`;
    }
    if (usadosEdt.has(edt.toUpperCase())) {
      const antes = edt;
      do { lbN += 1; edt = `LB-${String(lbN).padStart(3, '0')}`; } while (usadosEdt.has(edt));
      advertencias.push(`El EDT ${antes} ya existe en el proyecto: «${String(e.nombre).slice(0, 60)}» quedó como ${edt}`);
    }
    usadosEdt.add(edt.toUpperCase());
    return { ...base, edt: edt.slice(0, 20), requerimiento_grupo: grupo, origen_entregable_id: e.entregable_id, consultor_id: null };
  });
  return { filas, advertencias };
}

const VACIAS = new Set(['para', 'como', 'con', 'del', 'las', 'los', 'una', 'uno', 'que', 'por', 'sus', 'este', 'esta', 'entre', 'sobre', 'desde', 'hasta', 'cada', 'todo', 'toda', 'todos', 'segun',
  'proyecto', 'servicio', 'sistema', 'aplicativo', 'modulo', 'desarrollo', 'implementacion', 'actividad', 'actividades', 'requerimiento', 'requerimientos', 'gestion', 'mejora', 'nuevo', 'nueva', 'parte', 'año']);
const palabras = (t) => new Set(sinTildes(t).split(/[^a-z0-9ñ]+/).filter((p) => p.length >= 4 && !VACIAS.has(p)));

/**
 * Propuesta sin IA: los requerimientos cuyo nombre, actividades o tareas comparten palabras con los datos del proyecto
 * (nombre, objetivo, descripción, unidad usuaria). Sin coincidencias, propone todos los que tienen algo pendiente.
 */
function seleccionSinIA({ proyecto = {}, candidatos = [], profesionales = [], marcas = new Map() }) {
  const claves = palabras([proyecto.nombre, proyecto.objetivo, proyecto.descripcion, proyecto.unidad_usuaria, ...profesionales.map((x) => x.contexto)].filter(Boolean).join(' '));
  const reqs = requerimientosDe(candidatos);
  // lo que en la línea base figura a nombre de un profesional del proyecto es suyo
  const suyos = reqs.filter((r) => r.actividades.some((e) => marcas.has(e.entregable_id)));
  const nombre = (r) => { const i = r.actividades.map((e) => marcas.get(e.entregable_id)).find((x) => x !== undefined); return (profesionales[i] || {}).nombres || 'el profesional'; };
  const deSuyos = suyos.map((r) => ({ clave: r.clave, motivo: `Figura como responsable: ${nombre(r)}`, entregables: r.actividades.map((e) => e.entregable_id) }));
  const pendiente = (r) => r.actividades.some((e) => (e.situacion_lb || e.estado) !== 'CONCLUIDO');
  const textos = reqs.map((r) => palabras([r.nombre, r.codigo, ...r.actividades.flatMap((e) => [e.nombre, ...lista(e.tareas)])].join(' ')));
  // las palabras que comparten más de la mitad de los requerimientos («forestal», «registro») no distinguen
  const comun = (p) => reqs.length >= 2 && textos.filter((x) => x.has(p)).length > reqs.length / 2;
  const puntuados = reqs.map((r, i) => ({ r, comunes: [...claves].filter((p) => textos[i].has(p) && !comun(p)) }));
  const con = puntuados.filter((x) => x.comunes.length && !suyos.includes(x.r));
  if (con.length || deSuyos.length) {
    const partes = [deSuyos.length ? `${deSuyos.length} requerimiento(s) que en la línea base figuran a nombre del profesional del proyecto` : null, con.length ? `${con.length} que comparten palabras con los datos del proyecto${profesionales.length ? ' y del profesional' : ''}` : null].filter(Boolean);
    return { origen: 'TEXTO', resumen: `Se propone${deSuyos.length + con.length > 1 ? 'n' : ''} ${partes.join(' y ')}.`,
      requerimientos: [...deSuyos, ...con.map(({ r, comunes }) => ({ clave: r.clave, motivo: `Coincide en: ${comunes.slice(0, 5).join(', ')}`, entregables: r.actividades.map((e) => e.entregable_id) }))] };
  }
  const abiertos = reqs.filter(pendiente);
  return { origen: 'TEXTO', resumen: claves.size ? 'Ningún requerimiento coincide con los datos del proyecto: se proponen todos los que tienen algo pendiente. Revise y desmarque lo que no corresponda.' : 'Sin datos del proyecto para comparar: se proponen todos los requerimientos con algo pendiente.',
    requerimientos: abiertos.map((r) => ({ clave: r.clave, motivo: 'Tiene actividades pendientes', entregables: r.actividades.map((e) => e.entregable_id) })) };
}

/** Texto compacto de los requerimientos candidatos para el asistente: sin los nombres de los responsables; solo, si coinciden
 * con un profesional del proyecto, su alias (P1, P2…). */
function candidatosATexto(candidatos, lineas, marcas = new Map()) {
  const cod = (id) => (lineas.find((l) => l.linea_base_id === id) || {}).codigo || `LB ${id}`;
  return requerimientosDe(candidatos).map((r) => {
    const sit = {}; r.actividades.forEach((e) => { const s = e.situacion_lb || e.estado || 'SIN_ESTADO'; sit[s] = (sit[s] || 0) + 1; });
    const anios = [...new Set(r.actividades.map((e) => e.anio).filter(Boolean))].join('/');
    const acts = r.actividades.map((e) => String(e.nombre).slice(0, 120)).join('; ').slice(0, 600);
    const de = [...new Set(r.actividades.map((e) => marcas.get(e.entregable_id)).filter((x) => x !== undefined))].map((i) => `P${i + 1}`);
    return `[${r.clave}] ${cod(r.linea_base_id)} · año ${anios || '—'} · ${r.codigo ? `código ${r.codigo} · ` : ''}${de.length ? `figura a nombre de ${de.join(', ')} · ` : ''}${String(r.nombre).slice(0, 200)} · situación: ${Object.entries(sit).map(([k, v]) => `${v} ${k}`).join(', ')} · actividades: ${acts}`;
  }).join('\n');
}

// ---------------------------------------------------------------- servicio
function crearRegistroLineaBase({ servicio, repo, almacen, contrataciones, normalizarEntregables, fechaDe, formatos, seleccionarConIA = null, quitarMontos = (t) => t }) {
  const op = (ctx, motivo) => ({ usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo });
  const registradas = (d) => (d.linea_base || []).filter((e) => vivo(e) && e.linea_base_id && !e.proyecto_id);
  const delRegistro = (d, id) => registradas(d).filter((e) => Number(e.linea_base_id) === Number(id));
  /** Proyectos que tomaron cada actividad registrada: { [entregable_id]: [{ proyecto_id, codigo }] }. */
  const copiasDe = (d) => {
    const m = new Map();
    for (const e of (d.linea_base || []).filter((x) => vivo(x) && x.origen_entregable_id && x.proyecto_id)) {
      const p = (d.proyectos || []).find((x) => x.proyecto_id === Number(e.proyecto_id));
      if (!p || !vivo(p)) continue;
      const k = Number(e.origen_entregable_id);
      if (!m.has(k)) m.set(k, []);
      if (!m.get(k).some((x) => x.proyecto_id === p.proyecto_id)) m.get(k).push({ proyecto_id: p.proyecto_id, codigo: p.codigo, nombre: p.nombre });
    }
    return m;
  };
  const publica = (e, copias) => ({ ...e, hallazgos: lista(e.hallazgos), tareas: lista(e.tareas), proyectos: copias.get(e.entregable_id) || [] });
  const cabecera = (d, id) => {
    const h = (d.lineas_base || []).find((x) => x.linea_base_id === Number(id) && vivo(x));
    if (!h) throw error(404, 'Línea base no encontrada');
    return h;
  };

  /**
   * Registra la línea base (sin proyecto). entrada: { nombre, descripcion, anio_referencia, documento (token),
   * entregables (la vista previa de «leer», cada uno con su `anio`), fecha_corte, formato, observacion }.
   */
  async function registrar(entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    const nombre = limpio(e.nombre, 300);
    if (!nombre || nombre.length < 5) throw error(400, 'Indique el nombre de la línea base (al menos 5 caracteres)');
    const referencia = e.anio_referencia === undefined || e.anio_referencia === null || e.anio_referencia === '' ? Number(hoyLima().slice(0, 4)) : Number(e.anio_referencia);
    if (!anioValido(referencia)) throw error(400, 'El año de la línea base no es válido');
    const { filas, advertencias } = normalizarEntregables(e.entregables);
    if (!filas.length) throw error(400, 'La línea base debe tener al menos una actividad con nombre');
    const doc = e.documento ? contrataciones.tomarTemporal(e.documento, ctx, 'el documento de línea base', { soloPdf: false }) : null;
    const codigo = siguienteCodigo(d.lineas_base, referencia);
    const corte = fechaDe(e.fecha_corte);
    const formato = ['CONSOLIDADO', 'TABLA', 'IA', 'TEXTO'].includes(e.formato) ? e.formato : null;
    const motivo = `Línea base ${codigo} registrada${doc ? ` (${doc.nombre})` : ''}`;
    const fuente = doc ? limpio(doc.nombre, 200) : `Línea base ${codigo}`;
    const r = await repo.transaccion(async (t) => {
      const h = await t.crear('linea_base', { codigo, nombre, descripcion: limpio(e.descripcion, 1000), anio_referencia: referencia, fecha_corte: corte, fuente, formato, observacion: limpio(e.observacion, 1000) }, op(ctx, motivo));
      let n = 0;
      for (const f of filas) {
        const { fila, hallazgos, tareas, ...resto } = f; // la fila del documento solo se usa en la vista previa
        await t.crear('linea_base_entregable', { ...resto, anio: anioSugerido(f, referencia), tareas: tareas && tareas.length ? JSON.stringify(tareas) : null, hallazgos: Array.isArray(hallazgos) && hallazgos.length ? JSON.stringify(hallazgos) : null,
          linea_base_id: h.linea_base_id, proyecto_id: null, consultor_id: null, fecha_corte_lb: corte, fuente }, op(ctx, motivo));
        n += 1;
      }
      return { h, n };
    });
    let documento = null; const pendientes = [];
    if (doc) {
      try {
        const g = await almacen.guardar({ tipo: 'LINEA_BASE', entidad: 'linea_base', entidad_id: r.h.linea_base_id, buffer: doc.buffer, nombre: doc.nombre, permitidos: formatos }, { usuario: ctx.usuario, origen: ctx.origen || 'UI' });
        contrataciones.liberarTemporal(e.documento);
        documento = { documento_id: g.documento_id, nombre_original: g.nombre_original };
      } catch (x) { pendientes.push(`Documento de línea base: ${x.message}`); }
    }
    return { linea_base_id: r.h.linea_base_id, codigo, nombre, anio_referencia: referencia, entregables: r.n, documento, advertencias, pendientes };
  }

  /** Líneas base registradas con sus actividades (y los proyectos que tomaron cada una), para la vista y la planificación. */
  async function listar() {
    const d = await servicio.datos(true);
    const copias = copiasDe(d);
    return (d.lineas_base || []).filter(vivo).sort((a, b) => b.linea_base_id - a.linea_base_id)
      .map((h) => ({ ...h, entregables: delRegistro(d, h.linea_base_id).map((e) => publica(e, copias)) }));
  }

  async function detalle(id) {
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const copias = copiasDe(d);
    return { ...h, entregables: delRegistro(d, h.linea_base_id).map((e) => publica(e, copias)) };
  }

  /** Datos generales de la línea base registrada (nombre, descripción, año de referencia, observación). */
  async function editar(id, entrada, ctx) {
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const e = entrada || {};
    const cambios = {};
    if (e.nombre !== undefined) { const n = limpio(e.nombre, 300); if (!n || n.length < 5) throw error(400, 'Indique el nombre de la línea base (al menos 5 caracteres)'); cambios.nombre = n; }
    if (e.descripcion !== undefined) cambios.descripcion = limpio(e.descripcion, 1000);
    if (e.observacion !== undefined) cambios.observacion = limpio(e.observacion, 1000);
    if (e.anio_referencia !== undefined) { const a = Number(e.anio_referencia); if (!anioValido(a)) throw error(400, 'El año de la línea base no es válido'); cambios.anio_referencia = a; }
    if (!Object.keys(cambios).length) throw error(400, 'No hay cambios');
    const motivo = limpio(e.motivo, 300) || `Datos de la línea base ${h.codigo}`;
    await repo.transaccion((t) => t.actualizar('linea_base', h.linea_base_id, cambios, { ...op(ctx, motivo), revision: e.revision ?? h.revision }));
    return detalle(id);
  }

  /** Programa el año de actividades de la línea base registrada. entrada: { entregables: [{ entregable_id, revision }], anio, motivo }. */
  async function programarAnio(id, entrada, ctx) {
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const anio = Number(entrada && entrada.anio);
    if (!anioValido(anio)) throw error(400, 'Indique un año válido');
    const pedidos = Array.isArray(entrada && entrada.entregables) ? entrada.entregables : [];
    if (!pedidos.length) throw error(400, 'Elija al menos una actividad');
    const propias = delRegistro(d, h.linea_base_id);
    const filas = pedidos.map((x) => {
      const fila = propias.find((e) => e.entregable_id === Number(x && (x.entregable_id ?? x)));
      if (!fila) throw error(400, 'La actividad no es de esta línea base');
      if (x && x.revision !== undefined && x.revision !== null && Number(x.revision) !== Number(fila.revision)) throw error(409, `Otro usuario modificó la actividad ${fila.edt}. Recargue y vuelva a intentar.`);
      return fila;
    });
    const motivo = limpio(entrada.motivo, 300) || `Programada para ${anio}`;
    let n = 0;
    await repo.transaccion(async (t) => {
      for (const f of filas) { if (Number(f.anio) === anio) continue; await t.actualizar('linea_base_entregable', f.entregable_id, { anio }, { ...op(ctx, `${h.codigo}: ${motivo}`), revision: f.revision }); n += 1; }
    });
    return { programadas: n, anio };
  }

  /** Baja lógica de una línea base registrada y de sus actividades (lo que ya tomaron los proyectos no cambia). */
  async function baja(id, entrada, ctx) {
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const motivo = limpio(entrada && entrada.motivo, 300);
    if (!motivo || motivo.length < 5) throw error(400, 'Indique el motivo de la baja (al menos 5 caracteres)');
    const propias = delRegistro(d, h.linea_base_id);
    await repo.transaccion(async (t) => {
      for (const e of propias) await t.actualizar('linea_base_entregable', e.entregable_id, { activo: 0 }, { ...op(ctx, `Baja de la línea base ${h.codigo}: ${motivo}`), revision: e.revision });
      await t.actualizar('linea_base', h.linea_base_id, { activo: 0 }, { ...op(ctx, `Baja de la línea base ${h.codigo}: ${motivo}`), revision: h.revision });
    });
    return { ok: true, codigo: h.codigo, actividades: propias.length };
  }

  /**
   * Propone qué tomar de las líneas base registradas para un proyecto (el que se está registrando —`proyecto` con sus
   * datos— o uno existente —`proyecto_id`—). entrada: { proyecto | proyecto_id, lineas_base: [ids] (todas si no se
   * indica), anios: [años] (todos si no se indica) }. Con IA, el asistente elige los requerimientos útiles y explica
   * por qué; sin IA, por coincidencia de palabras. No escribe nada.
   */
  async function sugerir(entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    let proyecto = e.proyecto || {};
    let yaTomadas = new Set();
    if (e.proyecto_id) {
      const p = (d.proyectos || []).find((x) => x.proyecto_id === Number(e.proyecto_id) && vivo(x));
      if (!p) throw error(404, 'Proyecto no encontrado');
      proyecto = p;
      yaTomadas = new Set((d.linea_base || []).filter((x) => vivo(x) && Number(x.proyecto_id) === p.proyecto_id && x.origen_entregable_id).map((x) => Number(x.origen_entregable_id)));
    }
    const ids = Array.isArray(e.lineas_base) && e.lineas_base.length ? new Set(e.lineas_base.map(Number)) : null;
    const anios = Array.isArray(e.anios) && e.anios.length ? new Set(e.anios.map(Number)) : null;
    const candidatos = registradas(d).filter((x) => (!ids || ids.has(Number(x.linea_base_id))) && (!anios || anios.has(Number(x.anio))) && !yaTomadas.has(x.entregable_id));
    if (!candidatos.length) return { origen: null, resumen: 'No hay actividades disponibles con esos filtros.', requerimientos: [], seleccion: [], advertencias: [] };
    const advertencias = [];
    // profesionales del proyecto (elegidos de la línea base o registrados con sus documentos): su nombre se cruza aquí con
    // los responsables de la línea base; al asistente solo van su alias, su perfil y su contexto (TDR), sin nombres
    const profesionales = (Array.isArray(e.profesionales) ? e.profesionales : []).slice(0, 20)
      .map((x) => ({ nombres: limpio(x && x.nombres, 150), perfil: limpio(x && x.perfil, 200), contexto: limpio(x && x.contexto, 1500) })).filter((x) => x.nombres || x.perfil || x.contexto);
    const { responsableEs } = require('./linea-base');
    const marcas = new Map(); // entregable_id → índice del profesional
    for (const c of candidatos) { const i = profesionales.findIndex((x) => x.nombres && c.responsable && responsableEs(c.responsable, x.nombres)); if (i >= 0) marcas.set(c.entregable_id, i); }
    const datosProyecto = { nombre: limpio(proyecto.nombre, 300), objetivo: limpio(proyecto.objetivo, 1000), descripcion: limpio(proyecto.descripcion, 1000), unidad_usuaria: limpio(proyecto.unidad_usuaria, 200), area_tecnica: limpio(proyecto.area_tecnica, 100) };
    let r = null;
    if (seleccionarConIA && (datosProyecto.nombre || datosProyecto.objetivo || datosProyecto.descripcion)) {
      try {
        const reqs = requerimientosDe(candidatos);
        const alias = profesionales.map((x, i) => ({ alias: `P${i + 1}`, perfil: x.perfil ? quitarMontos(x.perfil) : null, contexto: x.contexto ? quitarMontos(x.contexto) : null }));
        const ia = await seleccionarConIA({ proyecto: datosProyecto, candidatos: quitarMontos(candidatosATexto(candidatos, d.lineas_base || [], marcas)), profesionales: alias, usuario: { correo: ctx.usuario } });
        const validos = (ia.requerimientos || []).map((x) => ({ x, req: reqs.find((q) => q.clave === x.clave) })).filter((y) => y.req);
        const indice = (a) => { const m = /^P(\d{1,2})$/i.exec(String(a || '').trim()); const i = m ? Number(m[1]) - 1 : -1; return i >= 0 && i < profesionales.length ? i : null; };
        r = { origen: 'IA', resumen: ia.resumen || null, requerimientos: validos.map(({ x, req }) => ({ clave: req.clave, motivo: limpio(x.motivo, 300) || null, profesional: indice(x.profesional), entregables: req.actividades.map((a) => a.entregable_id) })) };
        // lo que la línea base pone a nombre de un profesional del proyecto entra siempre
        for (const req of reqs) {
          if (r.requerimientos.some((q) => q.clave === req.clave) || !req.actividades.some((a) => marcas.has(a.entregable_id))) continue;
          const i = req.actividades.map((a) => marcas.get(a.entregable_id)).find((v) => v !== undefined);
          r.requerimientos.push({ clave: req.clave, motivo: `Figura como responsable: ${profesionales[i].nombres}`, profesional: i, entregables: req.actividades.map((a) => a.entregable_id) });
        }
      } catch (x) { advertencias.push(`No se pudo usar el asistente de IA (${x.message}): la propuesta se hizo comparando palabras`); }
    }
    if (!r) r = seleccionSinIA({ proyecto: datosProyecto, candidatos, profesionales, marcas });
    // a quién se asigna cada actividad: la que figura a su nombre; si no, la que el asistente indicó para su requerimiento;
    // con un solo profesional, a él. Lo concluido es referencia: no se asigna
    const asignacion = {};
    for (const q of r.requerimientos) {
      for (const id of q.entregables) {
        const c = candidatos.find((x) => x.entregable_id === id);
        if (!c || (c.situacion_lb || c.estado) === 'CONCLUIDO') continue;
        const i = marcas.has(id) ? marcas.get(id) : Number.isInteger(q.profesional) ? q.profesional : profesionales.length === 1 ? 0 : null;
        if (i !== null && i !== undefined) asignacion[id] = i;
      }
    }
    const coincidencias = profesionales.map((x, i) => ({ indice: i, nombres: x.nombres, actividades: [...marcas.values()].filter((v) => v === i).length }));
    return { ...r, seleccion: r.requerimientos.flatMap((q) => q.entregables), asignacion, coincidencias, advertencias };
  }

  /**
   * Toma actividades de las líneas base registradas para la línea base del proyecto (copias con su origen).
   * entrada: { entregables: [ids], motivo }. Lo que el proyecto ya tomó no se repite.
   */
  async function incorporar(proyecto_id, entrada, ctx) {
    const d = await servicio.datos(true);
    const p = (d.proyectos || []).find((x) => x.proyecto_id === Number(proyecto_id) && vivo(x));
    if (!p) throw error(404, 'Proyecto no encontrado');
    if (!Number(p.con_linea_base)) throw error(409, 'El proyecto no maneja línea base: solo la tiene el proyecto que continúa uno anterior');
    const ids = [...new Set((Array.isArray(entrada && entrada.entregables) ? entrada.entregables : []).map((x) => Number(x && (x.entregable_id ?? x))))];
    if (!ids.length) throw error(400, 'Elija al menos una actividad de la línea base');
    const disponibles = registradas(d);
    const elegidas = ids.map((id) => { const e = disponibles.find((x) => x.entregable_id === id); if (!e) throw error(400, `La actividad ${id} no es de una línea base registrada`); return e; });
    const delProyecto = (d.linea_base || []).filter((x) => vivo(x) && Number(x.proyecto_id) === p.proyecto_id);
    const yaTomadas = new Set(delProyecto.map((x) => Number(x.origen_entregable_id)).filter(Boolean));
    const nuevas = elegidas.filter((e) => !yaTomadas.has(e.entregable_id));
    const advertencias = [];
    if (nuevas.length < elegidas.length) advertencias.push(`${elegidas.length - nuevas.length} actividad(es) ya estaban en la línea base del proyecto y no se repitieron`);
    if (!nuevas.length) return { incorporadas: 0, advertencias };
    // en el orden de cada línea base: requerimiento y actividad
    nuevas.sort((a, b) => a.linea_base_id - b.linea_base_id || (Number(a.requerimiento_grupo) || 0) - (Number(b.requerimiento_grupo) || 0) || a.entregable_id - b.entregable_id);
    // requerimientos que el proyecto ya tomó de una línea base registrada: sus actividades se suman a ese grupo
    const yaEnProyecto = new Map();
    for (const x of delProyecto) {
      const o = x.origen_entregable_id && (d.linea_base || []).find((y) => y.entregable_id === Number(x.origen_entregable_id));
      if (o && Number.isInteger(Number(x.requerimiento_grupo)) && x.requerimiento_grupo !== null) yaEnProyecto.set(claveReq(o), Number(x.requerimiento_grupo));
    }
    const { filas, advertencias: adv } = prepararIncorporacion({ elegidas: nuevas, delProyecto, yaEnProyecto });
    advertencias.push(...adv);
    const codigos = [...new Set(nuevas.map((e) => ((d.lineas_base || []).find((l) => l.linea_base_id === e.linea_base_id) || {}).codigo).filter(Boolean))];
    const motivo = `${limpio(entrada && entrada.motivo, 200) || 'Tomado de la línea base registrada'} (${codigos.join(', ')} → ${p.codigo})`;
    await repo.transaccion(async (t) => { for (const f of filas) await t.crear('linea_base_entregable', { ...f, proyecto_id: p.proyecto_id }, op(ctx, motivo)); });
    await servicio.recalcularYGuardar(ctx.usuario, motivo);
    return { incorporadas: filas.length, advertencias, lineas_base: codigos };
  }

  // ------------------------------------------------ correcciones de la línea base registrada (solo el Director OTI)
  const motivoDe = (e, que) => { const m = limpio(e && e.motivo, 300); if (!m || m.length < 5) throw error(400, `Indique el motivo ${que} (al menos 5 caracteres)`); return m; };
  const actividadDe = (propias, entregable_id, revision) => {
    const fila = propias.find((e) => e.entregable_id === Number(entregable_id));
    if (!fila) throw error(404, 'La actividad no es de esta línea base');
    if (revision !== undefined && revision !== null && Number(revision) !== Number(fila.revision)) throw error(409, `Otro usuario modificó la actividad ${fila.edt}. Recargue y vuelva a intentar.`);
    return fila;
  };
  // todas las filas de la línea base (también las retiradas que estén cargadas): el EDT es único por línea base
  const todasDe = (d, id) => (d.linea_base || []).filter((e) => Number(e.linea_base_id) === Number(id) && !e.proyecto_id);
  const grupoNuevo = (d, id) => Math.max(0, ...todasDe(d, id).map((e) => Number(e.requerimiento_grupo) || 0)) + 1;
  const sinCambio = (fila, cambios) => { for (const k of Object.keys(cambios)) if (String(cambios[k] ?? '') === String(fila[k] ?? '')) delete cambios[k]; return cambios; };

  /**
   * Corrige una actividad de la línea base registrada. entrada: campos de `camposActividad`, `resolver_hallazgos`,
   * `mover_a` (una actividad del requerimiento al que pasa: toma su código, nombre, grupo y un EDT del grupo), revision y motivo.
   */
  async function corregirActividad(id, entregable_id, entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const motivo = motivoDe(e, 'de la corrección');
    const propias = delRegistro(d, h.linea_base_id);
    const fila = actividadDe(propias, entregable_id, e.revision);
    const cambios = camposActividad(e);
    if (e.resolver_hallazgos && lista(fila.hallazgos).length) cambios.hallazgos = null;
    let ancla = null;
    if (e.mover_a !== undefined && e.mover_a !== null && e.mover_a !== '') {
      const destino = actividadDe(propias, e.mover_a);
      if (claveReq(destino) !== claveReq(fila)) {
        let grupo = Number.isInteger(Number(destino.requerimiento_grupo)) && destino.requerimiento_grupo !== null ? Number(destino.requerimiento_grupo) : null;
        if (grupo === null) { grupo = grupoNuevo(d, h.linea_base_id); ancla = { fila: destino, grupo }; }
        Object.assign(cambios, { requerimiento_grupo: grupo, requerimiento_codigo: destino.requerimiento_codigo || null, requerimiento_nombre: destino.requerimiento_nombre || destino.nombre, edt: siguienteEdt(todasDe(d, h.linea_base_id), grupo) });
      }
    }
    sinCambio(fila, cambios);
    if (!Object.keys(cambios).length) throw error(400, 'No hay cambios');
    await repo.transaccion(async (t) => {
      if (ancla) await t.actualizar('linea_base_entregable', ancla.fila.entregable_id, { requerimiento_grupo: ancla.grupo }, { ...op(ctx, `${h.codigo}: ${motivo}`), revision: ancla.fila.revision });
      await t.actualizar('linea_base_entregable', fila.entregable_id, cambios, { ...op(ctx, `${h.codigo} · ${fila.edt}: ${motivo}`), revision: fila.revision });
    });
    return { ok: true, edt: cambios.edt || fila.edt, cambios: Object.keys(cambios) };
  }

  /** Código y nombre de un requerimiento (todas sus actividades). entrada: { entregables: [{ entregable_id, revision }], requerimiento_codigo, requerimiento_nombre, motivo }. */
  async function editarRequerimiento(id, entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const motivo = motivoDe(e, 'de la corrección');
    const propias = delRegistro(d, h.linea_base_id);
    const pedidos = Array.isArray(e.entregables) ? e.entregables : [];
    if (!pedidos.length) throw error(400, 'Indique las actividades del requerimiento');
    const filas = pedidos.map((x) => actividadDe(propias, x && (x.entregable_id ?? x), x && x.revision));
    if (new Set(filas.map(claveReq)).size > 1) throw error(400, 'Las actividades no son del mismo requerimiento');
    const del = propias.filter((x) => claveReq(x) === claveReq(filas[0]));
    if (del.length !== filas.length) throw error(409, 'El requerimiento cambió (tiene otras actividades). Recargue y vuelva a intentar.');
    const base = {};
    if (e.requerimiento_codigo !== undefined) base.requerimiento_codigo = limpio(e.requerimiento_codigo, 40);
    if (e.requerimiento_nombre !== undefined) { const n = limpio(e.requerimiento_nombre, 400); if (!n || n.length < 3) throw error(400, 'Indique el nombre del requerimiento (al menos 3 caracteres)'); base.requerimiento_nombre = n; }
    if (!Object.keys(base).length) throw error(400, 'No hay cambios');
    let n = 0;
    await repo.transaccion(async (t) => {
      for (const f of filas) {
        const cambios = sinCambio(f, { ...base });
        if (!Object.keys(cambios).length) continue;
        await t.actualizar('linea_base_entregable', f.entregable_id, cambios, { ...op(ctx, `${h.codigo} · requerimiento ${f.requerimiento_codigo || f.edt}: ${motivo}`), revision: f.revision });
        n += 1;
      }
    });
    if (!n) throw error(400, 'No hay cambios');
    return { ok: true, actualizadas: n };
  }

  /**
   * Agrega una actividad a la línea base registrada: a un requerimiento existente (`junto_a`: una de sus actividades)
   * o a uno nuevo (`requerimiento_codigo`, `requerimiento_nombre`). entrada: además los campos de `camposActividad` y motivo.
   */
  async function agregarActividad(id, entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const motivo = motivoDe(e, 'para agregar la actividad');
    const propias = delRegistro(d, h.linea_base_id);
    const campos = camposActividad(e, { nueva: true });
    let grupo; let ancla = null; let req;
    if (e.junto_a !== undefined && e.junto_a !== null && e.junto_a !== '') {
      const destino = actividadDe(propias, e.junto_a);
      grupo = Number.isInteger(Number(destino.requerimiento_grupo)) && destino.requerimiento_grupo !== null ? Number(destino.requerimiento_grupo) : null;
      if (grupo === null) { grupo = grupoNuevo(d, h.linea_base_id); ancla = destino; }
      req = { requerimiento_codigo: destino.requerimiento_codigo || null, requerimiento_nombre: destino.requerimiento_nombre || destino.nombre };
      if (campos.anio === undefined && destino.anio) campos.anio = Number(destino.anio);
    } else {
      const nombre = limpio(e.requerimiento_nombre, 400);
      if (!nombre || nombre.length < 3) throw error(400, 'Indique el requerimiento al que pertenece o el nombre del requerimiento nuevo');
      grupo = grupoNuevo(d, h.linea_base_id);
      req = { requerimiento_codigo: limpio(e.requerimiento_codigo, 40), requerimiento_nombre: nombre };
    }
    if (campos.anio === undefined) campos.anio = Number(h.anio_referencia) || Number(hoyLima().slice(0, 4));
    const edt = siguienteEdt(todasDe(d, h.linea_base_id), grupo);
    const creada = await repo.transaccion(async (t) => {
      if (ancla) await t.actualizar('linea_base_entregable', ancla.entregable_id, { requerimiento_grupo: grupo }, { ...op(ctx, `${h.codigo}: ${motivo}`), revision: ancla.revision });
      return t.crear('linea_base_entregable', { ...campos, ...req, requerimiento_grupo: grupo, edt, linea_base_id: h.linea_base_id, proyecto_id: null, consultor_id: null,
        fecha_corte_lb: h.fecha_corte || null, fuente: h.fuente || `Línea base ${h.codigo}` }, op(ctx, `${h.codigo} · actividad ${edt} agregada: ${motivo}`));
    });
    return { ok: true, entregable_id: creada.entregable_id, edt };
  }

  /** Retira (baja lógica) una actividad de la línea base registrada; las copias que tomaron los proyectos no cambian. */
  async function quitarActividad(id, entregable_id, entrada, ctx) {
    const e = entrada || {};
    const d = await servicio.datos(true);
    const h = cabecera(d, id);
    const motivo = motivoDe(e, 'para retirar la actividad');
    const fila = actividadDe(delRegistro(d, h.linea_base_id), entregable_id, e.revision);
    // el EDT se libera (es único por línea base aunque la fila esté retirada); el original queda en la bitácora
    await repo.transaccion((t) => t.actualizar('linea_base_entregable', fila.entregable_id, { activo: 0, edt: `X${fila.entregable_id}`.slice(0, 20) }, { ...op(ctx, `${h.codigo} · actividad ${fila.edt} retirada: ${motivo}`), revision: fila.revision }));
    return { ok: true, edt: fila.edt };
  }

  return { registrar, listar, detalle, editar, programarAnio, baja, sugerir, incorporar, corregirActividad, editarRequerimiento, agregarActividad, quitarActividad };
}

module.exports = { crearRegistroLineaBase, anioDeTexto, anioSugerido, siguienteCodigo, requerimientosDe, prepararIncorporacion, seleccionSinIA, candidatosATexto, siguienteEdt, camposActividad };
