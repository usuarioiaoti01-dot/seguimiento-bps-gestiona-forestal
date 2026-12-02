'use strict';
/**
 * Supervisión diaria y conformidad de entregables (Etapa 3 de PLAN_DE_MEJORAS.md; db/18).
 *
 * Parte diario (P4, R-PD1): el equipo del proyecto registra qué hizo el profesional, incidencias, riesgos, el avance de
 * las actividades del plan APROBADO y sus evidencias. Es de solo inserción: se corrige con otro parte que lo rectifica.
 * El parte, sus ítems y el avance de las actividades van en UNA transacción con su bitácora (C4); las evidencias, al
 * almacén documental (tipo EVIDENCIA). Todas las lecturas se hacen ANTES de abrir la transacción (en SQL Server una
 * lectura completa dentro de ella esperaría a sus propios bloqueos).
 *
 * Entregables (P5, R-OS7): PENDIENTE → PRESENTADO → OBSERVADO → SUBSANADO → CONFORME. La presentación exige el documento
 * del entregable. Conforme el último entregable, la OS pasa a CULMINADA (y el profesional a CULMINADO si no tiene otra
 * OS abierta); cuando todas las OS del proyecto culminan, el proyecto pasa a CONCLUIDO (R-PY2; origen SISTEMA).
 */
const { aDia, aFecha, hoyLima, crearCalendario } = require('./motor/calendario');
const { esFecha } = require('./motor/plazos');
const { parametro } = require('./motor/estado');
const { filtrarColumnas } = require('./datos/entidades');

const error = (estado, mensaje, extra = {}) => Object.assign(new Error(mensaje), { estado, ...extra });
const vivo = (x) => x && x.activo !== 0 && x.activo !== false;
const ff = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
const ESTADOS_REPORTABLES = ['PENDIENTE', 'EN_CURSO', 'CONCLUIDA', 'SUSPENDIDA'];
const SIN_SEGUIMIENTO = ['EN_FORMULACION', 'EN_REVISION_JEFE', 'EN_REVISION_ADMIN', 'OBSERVADO', 'POR_REGISTRAR'];
const MAX_EVIDENCIAS = 10;

function exigirRevision(enviada, actual, que) {
  if (enviada === undefined || enviada === null || enviada === '') throw error(409, `Falta la revisión ${que}. Recargue y vuelva a intentar.`);
  if (Number(enviada) !== Number(actual)) throw error(409, `Otro usuario modificó ${que}. Recargue y vuelva a intentar.`);
}

function crearSupervision({ servicio, repo, almacen, contrataciones }) {
  const ultimoContrato = (d, consultorId) => d.contratos.filter((k) => k.consultor_id === consultorId && vivo(k) && k.estado_contratacion !== 'ANULADA').sort((a, b) => a.contrato_id - b.contrato_id).pop() || null;

  // ================================================================ partes diarios
  /**
   * entrada: { consultor_id, fecha, descripcion, incidencias?, riesgos?, justificacion?, rectifica_parte_id?,
   *            motivo_rectificacion? (obligatorio al rectificar: queda en la bitácora), items: [{ actividad_id, subactividad_indice?, avance, estado?, comentario? }], evidencias: [token] }
   */
  async function registrarParte(proyecto_id, entrada, ctx, interno = {}) {
    const e = entrada || {};
    // corrección de una acción (solo desde corregirAccion, nunca desde el cuerpo de la petición):
    // { avance_anterior, aplicar, sin_tardio, fechas }
    const corr = interno.correccion || null;
    const d = await servicio.datos(true);
    const proy = d.proyectos.find((p) => p.proyecto_id === Number(proyecto_id) && vivo(p));
    if (!proy) throw error(404, 'Proyecto no encontrado');
    if (proy.estado !== 'EN_EJECUCION') throw error(409, 'Solo se registran partes diarios de proyectos en ejecución');
    const c = d.consultores.find((x) => x.consultor_id === Number(e.consultor_id) && vivo(x));
    if (!c || c.proyecto_id !== proy.proyecto_id) throw error(400, 'Elija un profesional del proyecto');
    const k = ultimoContrato(d, c.consultor_id);
    if (k && k.estado_contratacion === 'REGISTRADA' && !d.contratos.some((x) => x.consultor_id === c.consultor_id && x.estado_contratacion === 'EN_EJECUCION')) throw error(409, 'La Orden de Servicio del profesional aún no se notifica: el servicio no ha empezado');
    const hoy = hoyLima();
    if (!esFecha(e.fecha)) throw error(400, 'Indique la fecha del parte (AAAA-MM-DD)');
    if (e.fecha > hoy) throw error(400, 'La fecha del parte no puede ser posterior a hoy');
    const vigente = d.contratos.filter((x) => x.consultor_id === c.consultor_id && x.estado_contratacion === 'EN_EJECUCION' && x.fecha_inicio).sort((a, b) => b.contrato_id - a.contrato_id)[0];
    if (vigente && e.fecha < vigente.fecha_inicio && !d.contratos.some((x) => x.consultor_id === c.consultor_id && x.fecha_inicio && x.fecha_inicio <= e.fecha)) throw error(400, `La fecha es anterior al inicio del servicio (${ff(vigente.fecha_inicio)})`);
    const atras = Number(parametro(d, 'PARTE_DIAS_ATRAS', 3));
    const cal = crearCalendario({ tipo: 'HABILES', feriados: (d.feriados || []).map((f) => f.fecha) });
    const habiles = Math.max(0, cal.duracion(aDia(e.fecha), aDia(hoy)) - 1);
    const justificacion = String(e.justificacion || '').trim();
    if (habiles > atras && justificacion.length < 10 && !(corr && corr.sin_tardio)) throw error(400, `El parte es de hace ${habiles} días hábiles (más de ${atras}): justifique el registro tardío (mínimo 10 caracteres)`, { requiereJustificacion: true });
    const descripcion = String(e.descripcion || '').trim();
    if (descripcion.length < 10 || descripcion.length > 2000) throw error(400, 'Describa lo realizado (de 10 a 2000 caracteres)');
    for (const [kk, n] of [['incidencias', 'Las incidencias'], ['riesgos', 'Los riesgos']]) if (e[kk] && String(e[kk]).length > 1000) throw error(400, `${n} admiten hasta 1000 caracteres`);
    let rectifica = null;
    if (e.rectifica_parte_id) {
      [rectifica] = await repo.listarPartes({ consultor_id: c.consultor_id, limite: 1000 }).then((l) => l.filter((x) => x.parte_id === Number(e.rectifica_parte_id)));
      if (!rectifica) throw error(400, 'El parte que se rectifica no es de este profesional');
    }
    const motivoRect = String(e.motivo_rectificacion || '').trim().slice(0, 300);
    if (rectifica && !corr && motivoRect.length < 5) throw error(400, 'Indique el motivo de la rectificación (mínimo 5 caracteres)', { requiereMotivo: true });

    // Avance de actividades: solo del plan aprobado (el motor ignora los demás)
    const items = Array.isArray(e.items) ? e.items : [];
    const plan = d.planes.filter((p) => p.consultor_id === c.consultor_id && vivo(p)).sort((a, b) => b.plan_id - a.plan_id)[0] || null;
    if (items.length && (!plan || SIN_SEGUIMIENTO.includes(plan.estado))) throw error(409, 'El plan de trabajo del profesional aún no está aprobado: registre el parte solo con la descripción');
    const vistos = new Set(); const porActividad = new Map(); const filas = [];
    for (const it of items) {
      const a = d.actividades.find((x) => x.actividad_id === Number(it.actividad_id) && vivo(x));
      if (!a || a.plan_id !== plan.plan_id) throw error(400, 'Una de las actividades no pertenece al plan aprobado del profesional');
      if (a.es_resumen || a.estado === 'ANULADA') throw error(400, `La actividad ${a.numero} no admite avance directo`);
      { const cf = servicio.conformidadDeActividad(d, a); if (cf) throw error(409, `Actividad ${a.numero}: ${servicio.textoConformidad(cf)}`); }
      const subs = servicio.subsDe(a);
      const idx = it.subactividad_indice === undefined || it.subactividad_indice === null || it.subactividad_indice === '' ? null : Number(it.subactividad_indice);
      if (subs.length && idx === null) throw error(400, `La actividad ${a.numero} tiene subactividades: el avance se reporta por subactividad`);
      if (idx !== null && !(Number.isInteger(idx) && idx >= 0 && idx < subs.length)) throw error(400, `Subactividad no válida en la actividad ${a.numero}`);
      const clave = `${a.actividad_id}|${idx}`;
      if (vistos.has(clave)) throw error(400, `La actividad ${a.numero}${idx !== null ? `.${idx + 1}` : ''} está repetida en el parte`);
      vistos.add(clave);
      const avance = Number(it.avance);
      if (it.avance === '' || it.avance === null || it.avance === undefined || !Number.isFinite(avance) || avance < 0 || avance > 100) throw error(400, `Indique el avance de la actividad ${a.numero} (0 a 100)`);
      const actual = idx !== null ? Number(subs[idx].a) || 0 : Number(a.avance) || 0;
      const comentario = String(it.comentario || '').trim().slice(0, 500);
      if (avance < actual && comentario.length < 5) throw error(400, `El avance de la actividad ${a.numero}${idx !== null ? `.${idx + 1}` : ''} baja de ${actual} % a ${avance} %: explique el motivo en el comentario`);
      if (it.estado && !ESTADOS_REPORTABLES.includes(it.estado)) throw error(400, `Estado no válido para la actividad ${a.numero}`);
      if (!porActividad.has(a.actividad_id)) porActividad.set(a.actividad_id, { previa: a, subs: subs.map((s) => ({ ...s })), cambios: {} });
      const g = porActividad.get(a.actividad_id);
      if (!corr || corr.aplicar) {
        if (idx !== null) g.subs[idx].a = Math.round(avance * 100) / 100;
        else g.cambios.avance = avance;
      }
      if (it.estado) g.cambios.estado = it.estado;
      filas.push({ actividad_id: a.actividad_id, subactividad_indice: idx, avance_anterior: corr ? corr.avance_anterior : actual, avance_reportado: Math.round(avance * 100) / 100, estado_reportado: it.estado || null, comentario: comentario || null });
    }
    // reglas de consistencia de la actividad (avance → estado y fechas reales), calculadas antes de escribir
    const cambiosPorActividad = [];
    for (const g of porActividad.values()) {
      const cambios = { ...g.cambios };
      if (g.subs.length) { cambios.subactividades = JSON.stringify(g.subs); cambios.avance = servicio.avanceDeSubs(g.subs); }
      // fechas reales: las del parte en que empezó (avance > 0) o terminó (100 %), si aún no tenía
      const av = Number(cambios.avance ?? g.previa.avance) || 0;
      // (un parte con fecha anterior al inicio real registrado lo adelanta: se registró después, pero ocurrió antes)
      if (av > 0 && (!g.previa.inicio_real || e.fecha < String(g.previa.inicio_real).slice(0, 10))) cambios.inicio_real = e.fecha;
      if (av >= 100 && !g.previa.fin_real) cambios.fin_real = e.fecha;
      if (corr && corr.fechas) Object.assign(cambios, corr.fechas); // la corrección recalcula las fechas que salían de la acción corregida
      const { cambios: finales } = servicio.consolidarActividad(g.previa, filtrarColumnas('actividad', cambios), hoy, null);
      delete finales.plan_id;
      cambiosPorActividad.push({ a: g.previa, cambios: finales });
    }
    const evidencias = (Array.isArray(e.evidencias) ? e.evidencias : []).slice(0, MAX_EVIDENCIAS + 1);
    if (evidencias.length > MAX_EVIDENCIAS) throw error(400, `Cada parte admite hasta ${MAX_EVIDENCIAS} evidencias`);
    const archivos = evidencias.map((t) => contrataciones.tomarTemporal(t, ctx, 'la evidencia', { soloPdf: false }));

    const motivoBase = `Parte diario del ${ff(e.fecha)} de ${c.clave}${rectifica ? ` (rectifica el N.° ${rectifica.parte_id} del ${ff(rectifica.fecha)}${corr && corr.motivo ? `: ${corr.motivo}` : motivoRect ? `: ${motivoRect}` : ''})` : ''}`;
    const base = { usuario: ctx.usuario, origen: ctx.origen || 'UI', consultor_id: c.consultor_id };
    const parte = await repo.transaccion(async (t) => {
      const p = await t.crear('parte_diario', filtrarColumnas('parte_diario', {
        proyecto_id: proy.proyecto_id, consultor_id: c.consultor_id, contrato_id: (vigente || k || {}).contrato_id || null, fecha: e.fecha, descripcion,
        incidencias: e.incidencias ? String(e.incidencias).trim() : null, riesgos: e.riesgos ? String(e.riesgos).trim() : null, justificacion: justificacion || null, rectifica_parte_id: rectifica ? rectifica.parte_id : null,
      }), { ...base, motivo: motivoBase });
      for (const { a, cambios } of cambiosPorActividad) {
        await t.actualizar('actividad', a.actividad_id, cambios, { ...base, revision: a.revision, motivo: `${motivoBase} (parte N.° ${p.parte_id}): avance de la actividad ${a.numero}` });
      }
      const its = [];
      for (const f of filas) its.push(await t.crear('parte_diario_item', filtrarColumnas('parte_diario_item', { ...f, parte_id: p.parte_id }), { ...base, motivo: `Ítem del parte N.° ${p.parte_id}` }));
      return { ...p, items: its };
    });
    const guardadas = []; const pendientes = [];
    for (const [i, f] of archivos.entries()) {
      try {
        const g = await almacen.guardar({ tipo: 'EVIDENCIA', entidad: 'parte_diario', entidad_id: parte.parte_id, consultor_id: c.consultor_id, proyecto_id: proy.proyecto_id, buffer: f.buffer, nombre: f.nombre, permitidos: contrataciones.FORMATOS_EVIDENCIA, reemplazar: false }, { ...base, motivo: `Evidencia del parte N.° ${parte.parte_id}` });
        guardadas.push({ documento_id: g.documento_id, nombre: g.nombre_original });
      } catch (err) { pendientes.push(`${f.nombre}: ${err.message}`); }
      contrataciones.liberarTemporal(evidencias[i]);
    }
    if (cambiosPorActividad.length) await servicio.recalcularYGuardar(ctx.usuario, motivoBase); else servicio.invalidar();
    return { ...parte, evidencias: guardadas, evidencias_pendientes: pendientes };
  }

  /** Partes del proyecto (o de un profesional), con sus ítems, evidencias y quién los rectificó. */
  async function listarPartes(proyecto_id, { consultor_id, desde, hasta, limite } = {}) {
    const d = await servicio.datos();
    const partes = await repo.listarPartes({ proyecto_id, consultor_id, desde, hasta, limite });
    const act = new Map(d.actividades.map((a) => [a.actividad_id, a]));
    const cons = new Map(d.consultores.map((c) => [c.consultor_id, c]));
    return partes.map((p) => ({
      ...p, clave: (cons.get(p.consultor_id) || {}).clave, nombres: (cons.get(p.consultor_id) || {}).nombres,
      rectificado_por: partes.filter((x) => x.rectifica_parte_id === p.parte_id).map((x) => x.parte_id),
      items: p.items.map((i) => { const a = act.get(i.actividad_id) || {}; const s = i.subactividad_indice !== null && i.subactividad_indice !== undefined ? (servicio.subsDe(a)[i.subactividad_indice] || {}) : null; return { ...i, numero: a.numero ? `${a.numero}${s ? `.${i.subactividad_indice + 1}` : ''}` : '?', descripcion: s ? s.t : a.descripcion }; }),
      evidencias: almacen.deEntidad('parte_diario', p.parte_id).map((x) => ({ documento_id: x.documento_id, nombre: x.nombre_original, tipo_mime: x.tipo_mime, bytes: x.bytes })),
    }));
  }

  // ================================================================ entregables
  async function contextoEntregable(id) {
    const d = await servicio.datos(true);
    const e = (d.entregables_servicio || []).find((x) => x.entregable_servicio_id === Number(id) && vivo(x));
    if (!e) throw error(404, 'Entregable no encontrado');
    const k = d.contratos.find((x) => x.contrato_id === e.contrato_id);
    const c = k && d.consultores.find((x) => x.consultor_id === k.consultor_id);
    const proy = c && d.proyectos.find((p) => p.proyecto_id === c.proyecto_id);
    if (!k || k.estado_contratacion !== 'EN_EJECUCION') throw error(409, 'La Orden de Servicio no está en ejecución (se notifica antes de recibir entregables)');
    return { d, e, k, c, proy };
  }
  const nombreE = (e) => `Entregable ${e.numero} (${String(e.nombre).slice(0, 60)})`;
  function fechaValida(f, { desde, rotulo }) {
    if (!esFecha(f)) throw error(400, `Indique la fecha de ${rotulo} (AAAA-MM-DD)`);
    if (f > hoyLima()) throw error(400, `La fecha de ${rotulo} no puede ser posterior a hoy`);
    if (desde && f < desde) throw error(400, `La fecha de ${rotulo} no puede ser anterior al ${ff(desde)}`);
  }

  /** Guarda un documento del entregable desde un archivo temporal; si la escritura posterior falla, se retira. */
  async function conDocumento(token, { tipo, e, c, rotulo, obligatorio, soloPdf }, ctx, escribir) {
    let doc = null;
    if (token) {
      const f = contrataciones.tomarTemporal(token, ctx, rotulo, { soloPdf });
      doc = await almacen.guardar({ tipo, entidad: 'entregable_servicio', entidad_id: e.entregable_servicio_id, consultor_id: c.consultor_id, buffer: f.buffer, nombre: f.nombre, permitidos: soloPdf ? ['pdf'] : contrataciones.FORMATOS_EVIDENCIA, reemplazar: false }, { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo: `${rotulo[0].toUpperCase()}${rotulo.slice(1)}: ${nombreE(e)}` });
      contrataciones.liberarTemporal(token);
    } else if (obligatorio) throw error(400, `Adjunte ${rotulo}`);
    try { return await escribir(doc); } catch (err) {
      if (doc) { try { await almacen.retirar(doc.documento_id, { usuario: ctx.usuario, motivo: 'Operación no registrada: se retira su documento' }); } catch { /* queda registrado */ } }
      throw err;
    }
  }

  /** entrada: { fecha, documento (token: PDF, Word, Excel o imagen), observacion?, revision } — presentación o subsanación. */
  async function presentar(id, entrada, ctx) {
    const x = entrada || {};
    const { d, e, k, c } = await contextoEntregable(id);
    if (!['PENDIENTE', 'OBSERVADO'].includes(e.estado)) throw error(409, `${nombreE(e)} está ${e.estado.toLowerCase()}: no se puede presentar`);
    const subsana = e.estado === 'OBSERVADO';
    // con el plan en seguimiento, presentar el entregable concluye las actividades de su hito que seguían pendientes
    const cierres = subsana ? [] : servicio.cierresPorPresentacion(d, c.consultor_id, e, x.fecha);
    fechaValida(x.fecha, { desde: subsana ? e.fecha_observacion : k.fecha_inicio, rotulo: subsana ? 'subsanación' : 'presentación' });
    exigirRevision(x.revision, e.revision, 'el entregable');
    const obs = x.observacion ? String(x.observacion).trim().slice(0, 1000) : undefined;
    const r = await conDocumento(x.documento, { tipo: 'ENTREGABLE', e, c, rotulo: subsana ? 'el documento de la subsanación' : 'el documento del entregable', obligatorio: true, soloPdf: false }, ctx, () => repo.transaccion(async (tx) => {
      const fila = await tx.actualizar('entregable_servicio', e.entregable_servicio_id, subsana ? { estado: 'SUBSANADO', fecha_subsanacion: x.fecha, ...(obs ? { observacion: obs } : {}) } : { estado: 'PRESENTADO', fecha_presentacion: x.fecha, ...(obs ? { observacion: obs } : {}) },
        { revision: x.revision, usuario: ctx.usuario, origen: ctx.origen || 'UI', consultor_id: c.consultor_id, motivo: `${subsana ? 'Subsanación' : 'Presentación'} del ${nombreE(e)} el ${ff(x.fecha)}${!subsana && e.fecha_limite && x.fecha > e.fecha_limite ? ` (${aDia(x.fecha) - aDia(e.fecha_limite)} día(s) después de la fecha límite)` : ''}` });
      for (const o of cierres) await tx.actualizar('actividad', o.actividad_id, o.cambios, { revision: o.revision, usuario: ctx.usuario, origen: 'SISTEMA', consultor_id: c.consultor_id, motivo: o.motivo });
      return { ...fila, actividades_concluidas: cierres.map((o) => o.numero) };
    }));
    await servicio.recalcularYGuardar(ctx.usuario, `${subsana ? 'Subsanación' : 'Presentación'} del ${nombreE(e)}`);
    return r;
  }

  /** entrada: { fecha, observacion, plazo_subsanacion_dias?, documento? (PDF), revision } */
  async function observar(id, entrada, ctx) {
    const x = entrada || {};
    const { d, e, c } = await contextoEntregable(id);
    if (!['PRESENTADO', 'SUBSANADO', 'EN_REVISION'].includes(e.estado)) throw error(409, `${nombreE(e)} no está presentado: no se puede observar`);
    fechaValida(x.fecha, { desde: e.fecha_subsanacion || e.fecha_presentacion, rotulo: 'observación' });
    const texto = String(x.observacion || '').trim();
    if (texto.length < 10 || texto.length > 1000) throw error(400, 'Detalle la observación (de 10 a 1000 caracteres)');
    const plazo = x.plazo_subsanacion_dias === undefined || x.plazo_subsanacion_dias === '' || x.plazo_subsanacion_dias === null ? Number(parametro(d, 'PLAZO_SUBSANACION_DIAS', 5)) : Number(x.plazo_subsanacion_dias);
    if (!Number.isInteger(plazo) || plazo < 1 || plazo > 60) throw error(400, 'El plazo de subsanación es un número entero de 1 a 60 días');
    exigirRevision(x.revision, e.revision, 'el entregable');
    const limite = aFecha(aDia(x.fecha) + plazo);
    const r = await conDocumento(x.documento, { tipo: 'OBSERVACION', e, c, rotulo: 'el documento de la observación', obligatorio: false, soloPdf: true }, ctx, () =>
      repo.actualizar('entregable_servicio', e.entregable_servicio_id, { estado: 'OBSERVADO', fecha_observacion: x.fecha, plazo_subsanacion_dias: plazo, fecha_limite_subsanacion: limite, observacion: texto },
        { revision: x.revision, usuario: ctx.usuario, origen: ctx.origen || 'UI', consultor_id: c.consultor_id, motivo: `Observación del ${nombreE(e)}: subsanar hasta el ${ff(limite)}` }));
    await servicio.recalcularYGuardar(ctx.usuario, `Observación del ${nombreE(e)}`);
    return { ...r, fecha_limite_subsanacion: limite };
  }

  /** entrada: { fecha, conformidad_ref (documento de conformidad), documento? (PDF), revision } */
  async function conformidad(id, entrada, ctx) {
    const x = entrada || {};
    const { d, e, k, c, proy } = await contextoEntregable(id);
    if (!['PRESENTADO', 'SUBSANADO', 'EN_REVISION'].includes(e.estado)) throw error(409, `${nombreE(e)} no está presentado: no se puede dar la conformidad`);
    fechaValida(x.fecha, { desde: e.fecha_subsanacion || e.fecha_presentacion, rotulo: 'conformidad' });
    const ref = String(x.conformidad_ref || '').trim();
    if (ref.length < 5 || ref.length > 300) throw error(400, 'Indique el documento de conformidad (de 5 a 300 caracteres; p. ej. «Informe N.° 012-2026-OTI»)');
    exigirRevision(x.revision, e.revision, 'el entregable');
    // las actividades de su hito que aún no estaban concluidas terminan con la conformidad (después quedan cerradas)
    const cierres = servicio.cierresPorConformidad(d, c.consultor_id, e, x.fecha);
    // ¿Con esta conformidad culmina la OS? ¿Y el proyecto? (se decide con los datos leídos antes de escribir)
    const otros = (d.entregables_servicio || []).filter((y) => y.contrato_id === k.contrato_id && vivo(y) && y.entregable_servicio_id !== e.entregable_servicio_id);
    const culmina = otros.every((y) => ['CONFORME', 'ANULADO'].includes(y.estado));
    const otraAbierta = d.contratos.some((y) => y.consultor_id === c.consultor_id && y.contrato_id !== k.contrato_id && vivo(y) && ['REGISTRADA', 'EN_EJECUCION'].includes(y.estado_contratacion));
    const abiertasProyecto = d.contratos.filter((y) => vivo(y) && y.contrato_id !== k.contrato_id && ['REGISTRADA', 'EN_EJECUCION'].includes(y.estado_contratacion)
      && d.consultores.some((z) => z.consultor_id === y.consultor_id && z.proyecto_id === proy.proyecto_id));
    const concluye = culmina && proy.estado === 'EN_EJECUCION' && !abiertasProyecto.length;
    const base = { usuario: ctx.usuario, origen: ctx.origen || 'UI', consultor_id: c.consultor_id };
    const r = await conDocumento(x.documento, { tipo: 'CONFORMIDAD', e, c, rotulo: 'el documento de conformidad', obligatorio: false, soloPdf: true }, ctx, () => repo.transaccion(async (t) => {
      const fila = await t.actualizar('entregable_servicio', e.entregable_servicio_id, { estado: 'CONFORME', fecha_conformidad: x.fecha, conformidad_ref: ref }, { ...base, revision: x.revision, motivo: `Conformidad del ${nombreE(e)}: ${ref}` });
      for (const o of cierres) await t.actualizar('actividad', o.actividad_id, o.cambios, { revision: o.revision, usuario: ctx.usuario, origen: 'SISTEMA', consultor_id: c.consultor_id, motivo: o.motivo });
      if (culmina) {
        await t.actualizar('contrato', k.contrato_id, { estado_contratacion: 'CULMINADA', fecha_culminacion: x.fecha }, { ...base, motivo: `Orden de Servicio N.° ${k.numero} culminada: todos sus entregables tienen conformidad` });
        if (!otraAbierta && c.estado === 'ACTIVO') await t.actualizar('consultor', c.consultor_id, { estado: 'CULMINADO' }, { ...base, motivo: `Servicio culminado (Orden de Servicio N.° ${k.numero})` });
      }
      if (concluye) await t.actualizar('proyecto', proy.proyecto_id, { estado: 'CONCLUIDO' }, { ...base, consultor_id: null, origen: 'SISTEMA', motivo: 'Proyecto concluido: todas sus Órdenes de Servicio culminaron' });
      return { ...fila, actividades_concluidas: cierres.map((o) => o.numero) };
    }));
    await servicio.recalcularYGuardar(ctx.usuario, `Conformidad del ${nombreE(e)}`);
    return { ...r, os_culminada: culmina, proyecto_concluido: concluye };
  }

  // ================================================================ acciones ejecutadas por actividad
  /**
   * Ritmo de una actividad (o subactividad): cuántos días tiene en el plan, cuánto vale un día de trabajo en
   * porcentaje (100 / días) y cuánto se esperaría tener a la fecha. Días hábiles (el plan se formula en hábiles).
   */
  function ritmo(cal, inicio, fin, avance, hoy) {
    const ini = aDia(inicio); const f = aDia(fin); const h = aDia(hoy);
    const dias = Math.max(1, cal.duracion(ini, f));
    const transcurridos = h < ini ? 0 : cal.duracion(ini, Math.min(h, f));
    const porDia = Math.round((100 / dias) * 100) / 100;
    return { dias, por_dia: porDia, transcurridos, esperado: Math.min(100, Math.round((transcurridos * 100 / dias) * 100) / 100), avance: Number(avance) || 0 };
  }

  /**
   * Acciones registradas de un profesional, agrupadas por actividad ({ actividad_id: [acción, …] }), de la más reciente
   * a la más antigua. Cada acción es un ítem de un parte diario: fecha, lo hecho, avance anterior → alcanzado y documentos.
   * Una acción corregida se reemplaza por su corrección (otro parte que la rectifica: los partes no se modifican), que
   * conserva los documentos de la original. Con `ctx`, cada acción dice si ese usuario la puede editar
   * (`puede_editar`) y si su avance se puede cambiar (`edita_avance`: solo el último registro de la actividad o subactividad).
   */
  async function accionesDeConsultor(proyecto_id, consultor_id, ctx = null) {
    const partes = await listarPartes(proyecto_id, { consultor_id, limite: 1000 });
    const porId = new Map(partes.map((p) => [p.parte_id, p]));
    const raiz = (p) => { let x = p; const vistos = new Set(); while (x.rectifica_parte_id && porId.has(x.rectifica_parte_id) && !vistos.has(x.parte_id)) { vistos.add(x.parte_id); x = porId.get(x.rectifica_parte_id); } return x; };
    const cadena = (p) => { const l = []; let x = p; const vistos = new Set(); while (x && !vistos.has(x.parte_id)) { vistos.add(x.parte_id); l.push(x); x = x.rectifica_parte_id ? porId.get(x.rectifica_parte_id) : null; } return l; };
    const vigentes = partes.filter((p) => !p.rectificado_por.length); // las corregidas quedan solo en el historial
    const porActividad = {};
    for (const p of vigentes) {
      const r = raiz(p);
      const evidencias = cadena(p).flatMap((x) => x.evidencias);
      for (const i of p.items) {
        const corregida = !!p.rectifica_parte_id;
        (porActividad[i.actividad_id] = porActividad[i.actividad_id] || []).push({
          parte_id: p.parte_id, fecha: p.fecha, descripcion: p.descripcion, justificacion: p.justificacion || null, registrado_por: p.modificado_por, registrado_en: p.registrado_en,
          subactividad_indice: i.subactividad_indice ?? null, numero: i.numero, avance_anterior: i.avance_anterior === null || i.avance_anterior === undefined ? null : Number(i.avance_anterior), avance: Number(i.avance_reportado),
          comentario: corregida ? null : i.comentario || null, corregida, motivo_correccion: corregida ? i.comentario || null : null, registrado_original_por: corregida ? r.modificado_por : null,
          varias_actividades: p.items.length > 1, orden: r.parte_id, evidencias,
        });
      }
    }
    for (const lista of Object.values(porActividad)) {
      // el avance vigente lo fija el último registro (en el orden en que se registraron; la corrección conserva el lugar de la original)
      const ultimo = new Map();
      for (const x of lista) { const k = String(x.subactividad_indice); if (!ultimo.has(k) || x.orden > ultimo.get(k).orden) ultimo.set(k, x); }
      for (const x of lista) {
        x.edita_avance = ultimo.get(String(x.subactividad_indice)) === x;
        const autor = x.registrado_original_por || x.registrado_por;
        x.puede_editar = !!ctx && !x.varias_actividades && (['ADMIN', 'JEFE_PROYECTO'].includes(ctx.rol) || (ctx.rol === 'PROFESIONAL' && autor === ctx.usuario));
      }
      lista.sort((x, y) => String(y.fecha).slice(0, 10).localeCompare(String(x.fecha).slice(0, 10)) || y.orden - x.orden);
    }
    return porActividad;
  }

  /** Actividad con su plan, su profesional y su proyecto; el PROFESIONAL solo las suyas. */
  async function contextoActividad(actividad_id, ctx) {
    const d = await servicio.datos(true);
    const a = d.actividades.find((x) => x.actividad_id === Number(actividad_id) && vivo(x));
    if (!a) throw error(404, 'Actividad no encontrada');
    const plan = d.planes.find((p) => p.plan_id === a.plan_id);
    const c = plan && d.consultores.find((x) => x.consultor_id === plan.consultor_id);
    if (!c) throw error(404, 'Actividad no encontrada');
    if (ctx.rol === 'PROFESIONAL' && Number(ctx.consultor_id) !== c.consultor_id) throw error(403, 'Solo puede registrar acciones de sus propias actividades');
    const proy = d.proyectos.find((p) => p.proyecto_id === c.proyecto_id) || null;
    return { d, a, plan, c, proy };
  }

  /**
   * Acciones ejecutadas de una actividad: cada registro es un parte diario con esa actividad (lo que se hizo, el
   * avance que alcanzó y sus documentos). Trae el ritmo (cuánto vale un día de trabajo) de la actividad y de cada
   * subactividad, y si se puede registrar.
   */
  async function accionesDeActividad(actividad_id, ctx) {
    const { d, a, plan, c, proy } = await contextoActividad(actividad_id, ctx);
    const hoy = hoyLima();
    const cal = crearCalendario({ tipo: 'HABILES', feriados: (d.feriados || []).map((f) => f.fecha) });
    const subs = servicio.subsDe(a);
    let cursor = aDia(a.inicio_plan);
    const subactividades = subs.map((s, i) => {
      const ini = cal.siguienteLaborable(cursor); const fin = cal.finDesde(ini, s.d || 1); cursor = fin + 1;
      return { indice: i, texto: s.t, avance: Number(s.a) || 0, inicio_plan: aFecha(ini), fin_plan: aFecha(fin), ritmo: ritmo(cal, aFecha(ini), aFecha(fin), s.a, hoy) };
    });
    const acciones = proy ? ((await accionesDeConsultor(proy.proyecto_id, c.consultor_id, ctx))[a.actividad_id] || []) : [];
    let motivo_no = null;
    if (!plan || SIN_SEGUIMIENTO.includes(plan.estado)) motivo_no = 'El plan de trabajo aún no está aprobado: las acciones se registran desde su aprobación';
    else if (a.es_resumen || a.estado === 'ANULADA') motivo_no = 'Esta actividad no admite registro de avance';
    else if (a.cierre_entregable === 'REGULARIZACION' && ctx.rol === 'PROFESIONAL') motivo_no = 'Concluida por la presentación de su entregable (regularización): no admite nuevos registros';
    else if (servicio.conformidadDeActividad(d, a)) motivo_no = `${servicio.textoConformidad(servicio.conformidadDeActividad(d, a))}: no admite nuevos registros`;
    else if (!proy || proy.estado !== 'EN_EJECUCION') motivo_no = 'El proyecto no está en ejecución';
    if (motivo_no) for (const x of acciones) x.puede_editar = false;
    return {
      actividad: { actividad_id: a.actividad_id, numero: a.numero, descripcion: a.descripcion, producto: a.producto || '', estado: a.estado, avance: Number(a.avance) || 0, inicio_plan: a.inicio_plan, fin_plan: a.fin_plan, inicio_real: a.inicio_real, fin_real: a.fin_real, hito_numero: a.hito_numero ?? null, revision: a.revision },
      ritmo: ritmo(cal, a.inicio_plan, a.fin_plan, a.avance, hoy), subactividades, acciones, hoy,
      parte_dias_atras: Number(parametro(d, 'PARTE_DIAS_ATRAS', 3)),
      puede_registrar: !motivo_no, motivo_no,
    };
  }

  /**
   * Registra una acción ejecutada: qué se hizo (descripción), el avance alcanzado (de la actividad o de una de sus
   * subactividades) y sus documentos (PDF, Word o imagen). Queda como parte diario con una sola actividad: el avance se
   * aplica en la misma transacción, con su bitácora, y el equipo lo ve también en Supervisión diaria.
   *   entrada: { fecha, descripcion, avance, subactividad_indice?, motivo_baja?, justificacion?, evidencias: [token] }
   */
  async function registrarAccion(actividad_id, entrada, ctx) {
    const e = entrada || {};
    const info = await accionesDeActividad(actividad_id, ctx);
    if (!info.puede_registrar) throw error(409, info.motivo_no);
    const { c, proy } = await contextoActividad(actividad_id, ctx);
    return registrarParte(proy.proyecto_id, {
      consultor_id: c.consultor_id, fecha: e.fecha, descripcion: e.descripcion, justificacion: e.justificacion,
      items: [{ actividad_id: Number(actividad_id), subactividad_indice: e.subactividad_indice, avance: e.avance, comentario: e.motivo_baja }],
      evidencias: e.evidencias,
    }, ctx);
  }

  /**
   * Edita una acción ya registrada. Los partes son de solo inserción: la edición queda como otro parte que rectifica al
   * original (rectifica_parte_id), con el motivo de la corrección; la original ya no se lista como acción, pero sigue en
   * la base, en la bitácora y en Supervisión diaria. Se puede cambiar la fecha, lo realizado, el avance (solo en el último
   * registro de la actividad o subactividad: es el que fija el avance vigente), agregar documentos y retirar los que tenía
   * (baja lógica). El PROFESIONAL edita solo lo que él registró.
   *   entrada: { motivo, fecha?, descripcion?, avance?, justificacion?, evidencias?: [token], quitar?: [documento_id] }
   */
  async function corregirAccion(actividad_id, parte_id, entrada, ctx) {
    const e = entrada || {};
    const info = await accionesDeActividad(actividad_id, ctx);
    if (!info.puede_registrar) throw error(409, info.motivo_no);
    const x = info.acciones.find((y) => y.parte_id === Number(parte_id));
    if (!x) throw error(404, 'La acción no existe en esta actividad o ya fue corregida: recargue la ventana');
    if (x.varias_actividades) throw error(409, 'Este registro es un parte diario con varias actividades: corríjalo en Supervisión diaria');
    if (!x.puede_editar) throw error(403, 'Solo puede editar las acciones que usted registró');
    const motivo = String(e.motivo || '').trim();
    if (motivo.length < 5 || motivo.length > 500) throw error(400, 'Indique el motivo de la corrección (de 5 a 500 caracteres)', { requiereMotivo: true });
    const dia = (s) => String(s || '').slice(0, 10);
    const fecha = e.fecha ? String(e.fecha) : dia(x.fecha);
    const avance = e.avance === undefined || e.avance === null || e.avance === '' ? x.avance : Number(e.avance);
    if (!x.edita_avance && Math.abs(avance - x.avance) > 0.001) throw error(400, 'Solo se corrige el avance del último registro de la actividad (es el que fija su avance vigente); en este registro puede corregir la fecha, lo realizado y los documentos');
    const quitar = [...new Set((Array.isArray(e.quitar) ? e.quitar : []).map(Number))];
    for (const id of quitar) if (!x.evidencias.some((v) => v.documento_id === id)) throw error(400, 'Uno de los documentos que quiere retirar no es de esta acción');
    const nuevos = Array.isArray(e.evidencias) ? e.evidencias.length : 0;
    if (x.evidencias.length - quitar.length + nuevos > MAX_EVIDENCIAS) throw error(400, `Cada acción admite hasta ${MAX_EVIDENCIAS} documentos`);

    // fechas reales que salían de la acción corregida: se recalculan con las demás acciones vigentes y la corregida
    const a = info.actividad;
    const otras = info.acciones.filter((y) => y.parte_id !== x.parte_id);
    const fechas = {};
    if (a.inicio_real && dia(a.inicio_real) === dia(x.fecha) && fecha > dia(x.fecha)) {
      const candidatas = [...otras.filter((y) => y.avance > 0).map((y) => dia(y.fecha)), ...(avance > 0 ? [fecha] : [])].sort();
      if (candidatas.length) fechas.inicio_real = candidatas[0];
    }
    if (a.fin_real && dia(a.fin_real) === dia(x.fecha) && x.avance >= 100 && avance >= 100 && fecha !== dia(x.fecha)) fechas.fin_real = fecha;

    const { c, proy } = await contextoActividad(actividad_id, ctx);
    const r = await registrarParte(proy.proyecto_id, {
      consultor_id: c.consultor_id, fecha, descripcion: e.descripcion === undefined ? x.descripcion : e.descripcion,
      justificacion: e.justificacion === undefined || e.justificacion === null || e.justificacion === '' ? x.justificacion : e.justificacion,
      rectifica_parte_id: x.parte_id,
      items: [{ actividad_id: Number(actividad_id), subactividad_indice: x.subactividad_indice, avance, comentario: motivo }],
      evidencias: e.evidencias,
    }, ctx, { correccion: { avance_anterior: x.avance_anterior, aplicar: x.edita_avance, sin_tardio: fecha >= dia(x.fecha), fechas, motivo } });
    const retirados = [];
    for (const id of quitar) {
      const doc = x.evidencias.find((v) => v.documento_id === id);
      await almacen.retirar(id, { ...ctx, motivo: `Retirado al corregir la acción del ${ff(x.fecha)} (parte N.° ${r.parte_id}): ${motivo}` });
      retirados.push(doc.nombre);
    }
    return { ...r, retirados };
  }

  return { registrarParte, listarPartes, presentar, observar, conformidad, accionesDeActividad, accionesDeConsultor, registrarAccion, corregirAccion };
}

module.exports = { crearSupervision };
