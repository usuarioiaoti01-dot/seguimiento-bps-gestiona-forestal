'use strict';
/**
 * Formulación del plan de trabajo (plantilla «Cronograma de actividades»).
 *
 *   POR_REGISTRAR / EN_FORMULACION  el profesional formula (cabecera y actividades se graban al registrarlas)
 *   → EN_REVISION_JEFE              el plan queda fijo para el profesional; el Jefe de Proyecto puede modificarlo y aprobarlo
 *                                   o DEVOLVERLO al profesional (con comentario) para que lo modifique o complemente
 *   → EN_REVISION_ADMIN             el Director OTI (rol ADMIN) puede modificarlo y lo aprueba, o lo observa con comentarios
 *                                   (OBSERVADO vuelve al Jefe de Proyecto)
 *   → APROBADO                      el plan queda fijo y arranca el seguimiento (fechas y actividades)
 *
 * El periodo del plan es el de la adenda vigente y no se puede modificar. Las escrituras pasan por el repositorio
 * (bitácora en la misma transacción) y cada una recalcula el estado.
 */
const { aDia, aFecha, hoyLima, crearCalendario } = require('./motor/calendario');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { generarPdfPlan } = require('./plan-trabajo-pdf');
const { planDeTablas, normalizarPlan } = require('./documentos/plan');
const { componerPlan, dictaminar, pedidos, asignarHitosPorDias, ajustarAPlazos, hitoDeDocumento } = require('./documentos/asistente-plan');
const { claveHito, resumenHitos, faltantesHitos, tituloHito } = require('./hitos');
const { cotejoPuro } = require('./linea-base');

const error = (estado, mensaje) => Object.assign(new Error(mensaje), { estado });
const esFecha = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const vivo = (x) => x.activo !== 0 && x.activo !== false;
/** Número de hito de la entrada (0 a 99) o null. */
const numeroHito = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 99 ? n : null; };
/**
 * Hitos que ofrece el asistente de formulación: el HITO 0 si lo exige el TDR o lo trae el documento, y los entregables de la
 * Orden de Servicio; sin entregables registrados (contrato con adendas), del 1 al mayor hito que indica el documento.
 */
function hitosDelAnalisis(plan, ents) {
  const cero = plan.hito0 || plan.actividades.some((a) => a.hito_numero === 0) ? [{ numero: 0, titulo: tituloHito(0), nombre: 'Elaboración y presentación del plan de trabajo' }] : [];
  if (ents.length) return [...cero, ...ents.map((e) => ({ numero: e.numero, titulo: tituloHito(e.numero), nombre: e.nombre, entregable_servicio_id: e.entregable_servicio_id }))];
  const max = Math.max(0, ...plan.actividades.map((a) => a.hito_numero).filter((n) => Number.isInteger(n) && n > 0));
  return [...cero, ...Array.from({ length: max }, (_, i) => ({ numero: i + 1, titulo: tituloHito(i + 1), nombre: `Producto ${i + 1} del TDR` }))];
}
const PROYECTO = 'Gestiona Forestal 2026 – Proyecto Bosques PI 2 (UE 003 – CUI 2455355)';
const AREA_TECNICA = 'Oficina de Tecnologías de la Información (OTI)';
const EN_FORMULACION = ['POR_REGISTRAR', 'EN_FORMULACION'];
const EN_REVISION_JEFE = ['EN_REVISION_JEFE', 'OBSERVADO'];
// descripción y producto: los límites de sgf.actividad (NVARCHAR(500) y NVARCHAR(300), db/01); pasarlos daba «Error interno»
const MAX = { area_usuaria: 300, referencia_lb: 300, supuestos: 2000, descripcion: 500, producto: 300 };
/** Con subactividades, el producto de la actividad es el resumen de sus evidencias: se recorta al largo de la columna (las completas quedan en cada subactividad). */
const resumenProducto = (subs) => { const x = subs.map((s) => s.p).filter(Boolean).join('; '); return x.length > MAX.producto ? `${x.slice(0, MAX.producto - 1).trimEnd()}…` : x; };
const MAX_SUB = { cantidad: 20, largo: 300, producto: 500, total: 20000 };

function crearFormulacion({ servicio, repo, docs = null, planesPdf = null, almacen = null, leerDocumento = null, extraerPlanConIA = null, dirOrigen = null }) {
  // Un Jefe de Proyecto solo actúa sobre los planes de los proyectos de su equipo (db/15; `contexto` lo marca).
  const jefeOAdmin = (ctx) => ctx.rol === 'ADMIN' || (ctx.rol === 'JEFE_PROYECTO' && !ctx.fueraDeEquipo);

  async function contexto(consultor_id, ctx) {
    if (ctx.rol === 'PROFESIONAL' && Number(ctx.consultor_id) !== Number(consultor_id)) throw error(403, 'Solo puede formular su propio plan de trabajo');
    const d = await servicio.datos(true);
    const consultor = d.consultores.find((c) => c.consultor_id === Number(consultor_id) && vivo(c));
    if (!consultor) throw error(404, 'Profesional no encontrado');
    if (ctx.rol === 'JEFE_PROYECTO' && Array.isArray(ctx.proyectos)) ctx.fueraDeEquipo = !ctx.proyectos.includes(consultor.proyecto_id); // lee, pero no edita ni aprueba
    const contrato = d.contratos.find((k) => k.consultor_id === consultor.consultor_id && vivo(k)) || null;
    const plan = d.planes.filter((p) => p.consultor_id === consultor.consultor_id && vivo(p)).sort((x, y) => y.plan_id - x.plan_id)[0] || null;
    const e = await servicio.estado();
    const it = e.consultores.find((x) => x.consultor.consultor_id === consultor.consultor_id);
    const adendaPlan = plan && plan.adenda_id && !EN_FORMULACION.includes(plan.estado) ? d.adendas.find((a) => a.adenda_id === plan.adenda_id) : null;
    const adenda = adendaPlan || (it && it.vigencia.adenda_vigente) || null;
    return { d, consultor, contrato, plan, adenda, corte: e.corte };
  }

  function permisos(plan, ctx, consultor_id) {
    const estado = plan ? plan.estado : 'POR_REGISTRAR';
    const dueno = ctx.rol === 'PROFESIONAL' && Number(ctx.consultor_id) === Number(consultor_id);
    // El Director OTI (rol ADMIN) puede modificar y completar el plan en toda etapa previa a la aprobación, también
    // mientras espera su propia aprobación; el Jefe de Proyecto, hasta remitirlo; el profesional, hasta enviarlo.
    const puedeEditar = (EN_FORMULACION.includes(estado) && (dueno || jefeOAdmin(ctx))) || (EN_REVISION_JEFE.includes(estado) && jefeOAdmin(ctx))
      || (estado === 'EN_REVISION_ADMIN' && ctx.rol === 'ADMIN');
    return {
      estado,
      puedeEditar,
      puedeEnviar: puedeEditar && EN_FORMULACION.includes(estado),
      puedeAprobarJefe: jefeOAdmin(ctx) && EN_REVISION_JEFE.includes(estado),
      puedeDevolver: jefeOAdmin(ctx) && EN_REVISION_JEFE.includes(estado), // vuelve al profesional para que lo modifique
      puedeRevisarAdmin: ctx.rol === 'ADMIN' && estado === 'EN_REVISION_ADMIN',
    };
  }

  /**
   * Cómo se nombra el documento que fija el periodo del plan. Orden de Servicio: «Orden de Servicio N.° 3316» (con
   * «· Ampliación N.° 01» si el periodo es una ampliación), su notificación y plazo; contrato con adendas (GF2026):
   * «Adenda N.° 01 al Contrato N.° …». `base` es la fecha desde la que se cuentan los días hasta la aprobación.
   */
  function datosContratacion(k, adenda) {
    if (!k) return null;
    const dd = (f) => (f ? String(f).slice(0, 10).split('-').reverse().join('/') : null);
    const n2 = (n) => String(n).padStart(2, '0');
    if (k.tipo_documento === 'ORDEN_SERVICIO') {
      const ampl = adenda && adenda.tipo_periodo === 'AMPLIACION';
      const notif = k.fecha_notificacion ? String(k.fecha_notificacion).slice(0, 10) : null;
      return {
        tipo: 'ORDEN_SERVICIO', rotulo: 'Orden de Servicio',
        texto: `Orden de Servicio N.° ${k.numero}${ampl ? ` · Ampliación N.° ${n2(adenda.numero)}` : ''}`,
        detalle: [notif ? `Notificada el ${dd(notif)}` : 'Sin notificar', k.plazo_dias ? `plazo de ${k.plazo_dias} días calendario` : null, k.expediente ? `expediente ${k.expediente}` : null].filter(Boolean).join(' · '),
        base: notif ? { fecha: notif, texto: 'la notificación de la Orden de Servicio' } : null,
      };
    }
    const susc = adenda && adenda.fecha_suscripcion ? String(adenda.fecha_suscripcion).slice(0, 10) : null;
    return {
      tipo: 'CONTRATO', rotulo: 'Contrato / adenda',
      texto: adenda ? `Adenda N.° ${n2(adenda.numero)} al Contrato N.° ${k.numero}` : `Contrato N.° ${k.numero}`,
      detalle: susc ? `Suscrita el ${dd(susc)}` : '',
      base: susc ? { fecha: susc, texto: 'la suscripción de la adenda' } : null,
    };
  }

  const periodo = (adenda, d) => {
    if (!adenda) return null;
    const cal = crearCalendario({ tipo: 'HABILES', feriados: d.feriados });
    const ini = aDia(adenda.fecha_inicio); const fin = aDia(adenda.fecha_fin);
    return { adenda_id: adenda.adenda_id, numero: adenda.numero, inicio: adenda.fecha_inicio, fin: adenda.fecha_fin, dias_habiles: cal.duracion(ini, fin), dias_calendario: fin - ini + 1 };
  };

  // Subactividades: JSON [{ t: texto, d: días, p: producto / evidencia }]
  const subsDe = (a) => { try { const x = JSON.parse((a && a.subactividades) || '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
  /** Cada subactividad, una tras otra dentro de la actividad (días hábiles). */
  const fechasSubs = (a, cal) => {
    let cursor = aDia(a.inicio_plan);
    return subsDe(a).map((s) => {
      const ini = cal.siguienteLaborable(cursor); const fin = cal.finDesde(ini, s.d || 1); cursor = fin + 1;
      return { texto: s.t, dias: s.d, producto: s.p || '', inicio_plan: aFecha(ini), fin_plan: aFecha(fin) };
    });
  };
  const filaActividad = (a, cal) => ({ ...a, subactividades: fechasSubs(a, cal), dias_habiles: a.dias_plan ?? cal.duracion(aDia(a.inicio_plan), aDia(a.fin_plan)), documentos: docs ? docs.listar(a.actividad_id) : [] });
  // Orden del plan: por hito (HITO 0, 1, 2…; sin hito al final) y, dentro de cada hito, por el orden de registro
  const activasDe = (d, plan) => d.actividades.filter((a) => a.plan_id === plan.plan_id && vivo(a) && a.estado !== 'ANULADA').sort((x, y) => claveHito(x) - claveHito(y) || (x.orden || 0) - (y.orden || 0));

  /** Formulario completo: datos de la plantilla, periodo de la adenda vigente, actividades, permisos e historial. */
  async function detalle(consultor_id, ctx) {
    const { d, consultor, contrato, plan, adenda } = await contexto(consultor_id, ctx);
    const cal = crearCalendario({ tipo: 'HABILES', feriados: d.feriados });
    const actividades = plan ? activasDe(d, plan).map((a) => filaActividad(a, cal)) : [];
    const per = periodo(adenda, d);
    let historial = [];
    if (plan) {
      const bit = await repo.listarBitacora({ entidad: 'plan_trabajo', entidad_id: plan.plan_id, limite: 100 });
      historial = bit.map((b) => {
        let c = b.cambios_json; try { if (typeof c === 'string') c = JSON.parse(c); } catch { c = null; }
        const despues = c && c.despues; const antes = c && c.antes;
        if (!despues || !despues.estado) return null;
        return { fecha: b.fecha, usuario: b.usuario, de: antes && antes.estado, a: despues.estado, comentario: b.motivo };
      }).filter(Boolean);
    }
    const proy = (d.proyectos || []).find((p) => p.proyecto_id === consultor.proyecto_id);
    // el documento que fija el periodo: la Orden de Servicio (modalidad estándar) o la adenda al contrato (GF2026)
    const k = (adenda && d.contratos.find((x) => x.contrato_id === adenda.contrato_id)) || contrato;
    const contratacion = datosContratacion(k, adenda);
    return {
      consultor: { consultor_id: consultor.consultor_id, clave: consultor.clave, nombres: consultor.nombres, perfil: consultor.perfil },
      // sin el monto (confidencial); contrato_id, estado y revisión permiten registrar la notificación desde aquí
      contrato: k && { contrato_id: k.contrato_id, numero: k.numero, expediente: k.expediente, tipo_documento: k.tipo_documento || 'CONTRATO', estado_contratacion: k.estado_contratacion || null, fecha_notificacion: k.fecha_notificacion || null, medio_notificacion: k.medio_notificacion || null, plazo_dias: k.plazo_dias || null, revision: k.revision },
      contratacion,
      proyecto: (proy && proy.nombre) || PROYECTO, area_tecnica: (proy && proy.area_tecnica) || AREA_TECNICA,
      periodo: per,
      resumen: { total_dias: actividades.reduce((s, a) => s + (Number(a.dias_habiles) || 0), 0), dias_periodo: per ? per.dias_habiles : null },
      aprobacion: plan && plan.fecha_aprobacion ? (() => {
        // días desde el documento que dio inicio al periodo: la notificación de la OS o la suscripción de la adenda
        const base = contratacion && contratacion.base;
        return { fecha: plan.fecha_aprobacion, suscripcion: base ? base.fecha : null, referencia: base ? base.texto : null, dias: base ? aDia(plan.fecha_aprobacion) - aDia(base.fecha) : null };
      })() : null,
      plan: plan && {
        plan_id: plan.plan_id, estado: plan.estado, revision: plan.revision, area_usuaria: plan.area_usuaria || '', referencia_lb: plan.referencia_lb || '', supuestos: plan.supuestos || '',
        fecha_envio: plan.fecha_envio || null, fecha_aprobacion_jefe: plan.fecha_aprobacion_jefe || null, aprobado_jefe_por: plan.aprobado_jefe_por || null,
        fecha_aprobacion: plan.fecha_aprobacion || null, observacion_revision: plan.observacion_revision || null,
        tiene_pdf: !!(planesPdf && planesPdf.info(plan.plan_id).existe), documento_origen: plan.documento_origen || null,
      },
      actividades, permisos: permisos(plan, ctx, consultor_id), historial,
      hitos: resumenHitos(actividades, entregablesDe({ d, consultor }), per),
      aprobacion_fechas: plan && plan.estado === 'EN_REVISION_ADMIN' ? opcionesAprobacion({ d, plan, adenda }) : null,
      entregables: entregablesDe({ d, consultor }).map((e) => ({ entregable_servicio_id: e.entregable_servicio_id, numero: e.numero, nombre: e.nombre, plazo_dias: e.plazo_dias, fecha_limite: e.fecha_limite || null })),
      // cotejo con la línea base (proyecto continuo): huecos que impiden pasar a aprobación
      cotejo: (() => { const h = huecosLineaBase({ d, consultor, plan }); return { huecos: h.length, proyecto_id: consultor.proyecto_id }; })(),
      // requerimientos de la línea base asignados al profesional y si alguna actividad del plan los cubre
      requerimientos: requerimientosDe({ d, consultor }).map((e) => ({ entregable_id: e.entregable_id, edt: e.edt, requerimiento_codigo: e.requerimiento_codigo || null, situacion_lb: e.situacion_lb || null, nombre: e.nombre, estado: e.estado || null, avance_corte: Number(e.avance_corte) || 0, pendiente: e.pendiente || null, cubierto: actividades.some((a) => a.entregable_id === e.entregable_id) })),
    };
  }

  /** Crea el plan en formulación la primera vez que el profesional graba algo (periodo = adenda vigente). */
  async function asegurarPlan(c, ctx) {
    if (!c.adenda) throw error(409, 'El profesional no tiene una adenda vigente: el plazo del plan lo fija la adenda');
    const opts = { usuario: ctx.usuario, origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id };
    if (!c.plan) {
      const nombre = c.contrato && c.contrato.estado_contratacion ? `Plan de trabajo · Orden de Servicio N.° ${c.contrato.numero}` : `Plan de trabajo · Adenda N.° ${String(c.adenda.numero).padStart(2, '0')}`;
      await repo.crear('plan_trabajo', { consultor_id: c.consultor.consultor_id, adenda_id: c.adenda.adenda_id, nombre, estado: 'EN_FORMULACION', tipo_dias: 'HABILES' }, { ...opts, motivo: 'Inicio de la formulación del plan de trabajo' });
    } else if (EN_FORMULACION.includes(c.plan.estado) && (c.plan.estado !== 'EN_FORMULACION' || c.plan.adenda_id !== c.adenda.adenda_id || c.plan.tipo_dias !== 'HABILES')) {
      await repo.actualizar('plan_trabajo', c.plan.plan_id, { estado: 'EN_FORMULACION', adenda_id: c.adenda.adenda_id, tipo_dias: 'HABILES' }, { ...opts, motivo: 'Inicio de la formulación del plan de trabajo' });
    }
    return contexto(c.consultor.consultor_id, ctx);
  }

  const exigirEdicion = (c, ctx) => {
    if (!permisos(c.plan, ctx, c.consultor.consultor_id).puedeEditar) throw error(409, 'El plan no se puede modificar en su etapa actual o con su perfil');
  };

  /** Datos generales editables de la plantilla (área usuaria, referencia de línea base, supuestos). */
  async function guardarCabecera(consultor_id, entrada, ctx) {
    let c = await contexto(consultor_id, ctx);
    if (c.plan) exigirEdicion(c, ctx); else if (ctx.rol !== 'PROFESIONAL' && !jefeOAdmin(ctx)) throw error(403, 'Sin permiso');
    const campos = {};
    for (const k of ['area_usuaria', 'referencia_lb', 'supuestos']) {
      if (entrada[k] === undefined) continue;
      const v = String(entrada[k] ?? '').trim();
      if (v.length > MAX[k]) throw error(400, `El campo admite hasta ${MAX[k]} caracteres (tiene ${v.length})`);
      campos[k] = v || null;
    }
    c = await asegurarPlan(c, ctx);
    exigirEdicion(c, ctx);
    if (Object.keys(campos).length) await repo.actualizar('plan_trabajo', c.plan.plan_id, campos, { usuario: ctx.usuario, motivo: ctx.motivo || 'Datos del plan de trabajo', origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id });
    return { ok: true };
  }

  /** Normaliza la entrada: campos de la actividad y lista de subactividades [{ t, d }]. */
  function preparar(e) {
    const crudas = Array.isArray(e.subactividades) ? e.subactividades : subsDe(e);
    const subs = crudas.map((s) => ({ t: String(s.t ?? s.texto ?? '').trim(), d: Number(s.d ?? s.dias), p: String(s.p ?? s.producto ?? '').trim() })).filter((s) => s.t || s.p || (Number.isFinite(s.d) && s.d > 0));
    return {
      subs,
      f: { descripcion: String(e.descripcion ?? '').trim(), producto: subs.length ? resumenProducto(subs) : String(e.producto ?? '').trim(), dias_plan: Number(e.dias_plan), subactividades: subs.length ? JSON.stringify(subs) : null,
        entregable_servicio_id: e.entregable_servicio_id === '' || e.entregable_servicio_id === undefined || e.entregable_servicio_id === null ? null : Number(e.entregable_servicio_id),
        // HITO 0 (plan de trabajo) o el número de hito; con entregables registrados, el hito se deriva del entregable en
        // validarActividad (sin entregables, p. ej. contrato con adendas, el hito n agrupa las actividades del producto n)
        hito_numero: numeroHito(e.hito_numero),
        // requerimiento de la línea base (proyecto continuo) que cubre la actividad
        entregable_id: e.entregable_id === '' || e.entregable_id === undefined || e.entregable_id === null ? null : Number(e.entregable_id) },
    };
  }

  /** Entregables del TDR de la Orden de Servicio vigente del profesional (a los que puede aportar una actividad). */
  const entregablesDe = (c) => {
    const ks = c.d.contratos.filter((k) => k.consultor_id === c.consultor.consultor_id && vivo(k) && ['REGISTRADA', 'EN_EJECUCION'].includes(k.estado_contratacion)).map((k) => k.contrato_id);
    return (c.d.entregables_servicio || []).filter((e) => ks.includes(e.contrato_id) && vivo(e) && e.estado !== 'ANULADO').sort((a, b) => a.contrato_id - b.contrato_id || a.numero - b.numero);
  };

  /**
   * Cotejo con la línea base del proyecto continuo (db/24): actividades pendientes asignadas al profesional que no tienen
   * actividad en el plan ni exclusión justificada. GF2026 (línea base sin situación) no se coteja.
   */
  const huecosLineaBase = (c) => {
    if (!c.plan) return [];
    const asignadas = (c.d.linea_base || []).filter((e) => e.consultor_id === c.consultor.consultor_id && vivo(e) && e.situacion_lb);
    if (!asignadas.length) return [];
    const actividades = c.d.actividades.filter((a) => a.plan_id === c.plan.plan_id && vivo(a) && a.estado !== 'ANULADA');
    const exclusiones = (c.d.controles_cambio || []).filter((x) => x.consultor_id === c.consultor.consultor_id && x.tipo === 'EXCLUSION' && vivo(x) && x.estado !== 'RECHAZADO');
    return cotejoPuro({ asignadas, actividades, exclusiones }).filas.filter((f) => f.tipo === 'HUECO').map((f) => ({ ...f.entregable, sugerencia: f.sugerencia }));
  };
  /** Regla del cotejo: el plan no pasa a aprobación mientras haya huecos sin actividad ni exclusión justificada. */
  const exigirCotejo = (c) => {
    const huecos = huecosLineaBase(c);
    if (huecos.length) {
      throw Object.assign(error(409, `El plan no pasa a aprobación: ${huecos.length} actividad(es) pendiente(s) de la línea base no tienen actividad en el plan ni exclusión justificada (${huecos.slice(0, 5).map((e) => e.requerimiento_codigo ? `${e.edt} · ${e.requerimiento_codigo}` : e.edt).join(', ')}${huecos.length > 5 ? '…' : ''}). Revise el cotejo con la línea base.`), {
        // qué corregir y dónde: cada actividad de la línea base sin actividad en el plan ni exclusión, con su sugerencia
        pendientes: { tipo: 'COTEJO', proyecto_id: c.consultor.proyecto_id, consultor_id: c.consultor.consultor_id, items: huecos.map((e) => ({ entregable_id: e.entregable_id, edt: e.edt, codigo: e.requerimiento_codigo || null, nombre: e.nombre, requerimiento: e.requerimiento_nombre || null, situacion: e.situacion_lb || null, avance: Number(e.avance_corte) || 0, sugerencia: e.sugerencia ? e.sugerencia.texto : null, acciones: e.sugerencia ? e.sugerencia.acciones || [] : [] })) },
      });
    }
  };

  /** Requerimientos de la línea base asignados al profesional (proyecto continuo o GF2026), para vincular sus actividades. */
  const requerimientosDe = (c) => (c.d.linea_base || []).filter((e) => e.consultor_id === c.consultor.consultor_id && vivo(e));

  function validarActividad(f, subs, c, otrasDias) {
    if (!f.descripcion) throw error(400, 'Indique la actividad');
    if (f.entregable_id !== null && f.entregable_id !== undefined && !requerimientosDe(c).some((e) => e.entregable_id === f.entregable_id)) throw error(400, 'El requerimiento elegido no es de la línea base asignada al profesional');
    const ents = entregablesDe(c);
    if (f.hito_numero === 0) f.entregable_servicio_id = null;
    if (f.entregable_servicio_id !== null && f.entregable_servicio_id !== undefined) {
      const ent = ents.find((e) => e.entregable_servicio_id === f.entregable_servicio_id);
      if (!ent) throw error(400, 'El entregable elegido no pertenece a la Orden de Servicio vigente del profesional');
      f.hito_numero = ent.numero; // el hito es el entregable
    } else if (f.hito_numero > 0 && ents.length) {
      // con entregables, el hito n es el entregable n
      const ent = ents.find((e) => Number(e.numero) === f.hito_numero);
      if (!ent) throw error(400, `El profesional no tiene el entregable ${f.hito_numero}: elija el hito entre los entregables de su Orden de Servicio`);
      f.entregable_servicio_id = ent.entregable_servicio_id;
    }
    if (ents.length && (f.hito_numero === null || f.hito_numero === undefined)) throw error(400, 'Indique el hito (entregable del TDR) al que pertenece la actividad');
    if (!subs.length && !f.producto) throw error(400, 'Indique el producto / evidencia verificable');
    if (f.descripcion.length > MAX.descripcion) throw error(400, `La actividad admite hasta ${MAX.descripcion} caracteres`);
    if (!subs.length && f.producto.length > MAX.producto) throw error(400, `El producto admite hasta ${MAX.producto} caracteres`);
    if (!Number.isInteger(f.dias_plan) || f.dias_plan < 1 || f.dias_plan > 99) throw error(400, 'Indique los días hábiles de la actividad (número entero de 1 a 99)');
    if (subs.length > MAX_SUB.cantidad) throw error(400, `Cada actividad admite hasta ${MAX_SUB.cantidad} subactividades`);
    for (const s of subs) {
      if (!s.t) throw error(400, 'Escriba la descripción de cada subactividad');
      if (s.t.length > MAX_SUB.largo) throw error(400, `Cada subactividad admite hasta ${MAX_SUB.largo} caracteres`);
      if (!Number.isInteger(s.d) || s.d < 1 || s.d > 99) throw error(400, `Indique los días hábiles de la subactividad «${s.t}» (entre 1 y 99)`);
      if (!s.p) throw error(400, `Indique el producto / evidencia verificable de la subactividad «${s.t}»`);
      if (s.p.length > MAX_SUB.producto) throw error(400, `El producto de cada subactividad admite hasta ${MAX_SUB.producto} caracteres`);
    }
    const suma = subs.reduce((t, s) => t + s.d, 0);
    if (suma > f.dias_plan) throw error(400, `Las subactividades suman ${suma} días y no pueden exceder los ${f.dias_plan} días de la actividad`);
    if (f.subactividades && f.subactividades.length > MAX_SUB.total) throw error(400, 'Las subactividades superan el máximo permitido');
    const per = periodo(c.adenda, c.d);
    const delPeriodo = c.contrato && c.contrato.tipo_documento === 'ORDEN_SERVICIO' ? 'el plazo de la Orden de Servicio tiene' : 'la adenda vigente tiene';
    if (otrasDias + f.dias_plan > per.dias_habiles) throw error(400, `Las actividades sumarían ${otrasDias + f.dias_plan} días hábiles y ${delPeriodo} ${per.dias_habiles}`);
  }

  /**
   * Fechas de las actividades según sus días: una tras otra, en días hábiles, desde `desde` (día numérico).
   * Van desde el inicio del periodo (adenda u Orden de Servicio); al aprobar se conservan, salvo que el Director OTI
   * elija contarlas desde la aprobación (ver `transicion`).
   */
  async function recalcularFechas(plan_id, desde, ctx, motivo) {
    const d = await servicio.datos(true);
    const plan = d.planes.find((p) => p.plan_id === Number(plan_id));
    const cal = crearCalendario({ tipo: 'HABILES', feriados: d.feriados });
    let cursor = desde;
    const acts = activasDe(d, plan);
    // numeración correlativa en el orden del plan (por hito); no toca numeraciones jerárquicas («2.1») de planes anteriores
    const renumerar = acts.every((a) => /^\d+$/.test(String(a.numero)));
    for (const [i, a] of acts.entries()) {
      const ini = cal.siguienteLaborable(cursor);
      const fin = cal.finDesde(ini, a.dias_plan || 1);
      const f = { inicio_plan: aFecha(ini), fin_plan: aFecha(fin), ...(renumerar && String(a.numero) !== String(i + 1) ? { numero: String(i + 1) } : {}) };
      if (a.inicio_plan !== f.inicio_plan || a.fin_plan !== f.fin_plan || f.numero) {
        await repo.actualizar('actividad', a.actividad_id, f, { usuario: ctx.usuario, motivo, origen: ctx.origen || 'UI', consultor_id: plan.consultor_id, accion: 'REPROGRAMAR' });
      }
      cursor = fin + 1;
    }
  }
  const motivoFechas = 'Fechas recalculadas según los días de cada actividad';

  // ---- Registrar un plan ya elaborado en un documento: vista previa → confirmación → actividades del plan
  const importaciones = new Map(); // id -> { usuario, consultor_id, nombre, buffer, plan, creada }
  const TTL_IMPORTACION = 30 * 60000;
  const limpiarImportaciones = () => { const t = Date.now(); for (const [id, x] of importaciones) if (t - x.creada > TTL_IMPORTACION) importaciones.delete(id); };

  async function previsualizarPlan(consultor_id, { buffer, nombre }, ctx) {
    limpiarImportaciones();
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const c = await contexto(consultor_id, ctx);
    if (c.plan) exigirEdicion(c, ctx); else if (ctx.rol !== 'PROFESIONAL' && !jefeOAdmin(ctx)) throw error(403, 'Sin permiso');
    if (!c.adenda) throw error(409, 'El profesional no tiene un periodo vigente: el plazo del plan lo fija su adenda u Orden de Servicio');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw error(400, 'Adjunte el documento del plan');
    const leido = await leerDocumento(buffer, nombre);
    let plan;
    if (leido.tipo === 'tablas') {
      plan = planDeTablas(leido.hojas);
      if (!plan) throw error(400, 'No se encontró la tabla de actividades. Use las columnas N.°, Actividad, Producto / evidencia y Días (o Inicio y Fin)');
    } else {
      if (!extraerPlanConIA) throw error(503, 'La lectura de PDF y Word requiere el asistente de IA, que no está configurado');
      const r = await extraerPlanConIA({ texto: leido.texto, usuario: { correo: ctx.usuario }, clave: c.consultor.clave });
      plan = normalizarPlan(r.plan);
      if (!plan.actividades.length) throw error(400, 'No se encontraron actividades en el documento. Compruebe que sea un plan de trabajo o cronograma de actividades');
    }
    // cada actividad en su hito (entregable): el que indica el documento (columna «Hito») o, si no lo dice, por sus días
    const entsDoc = entregablesDe(c);
    for (const a of plan.actividades) if (a.entregable_numero !== undefined && a.entregable_numero !== null) Object.assign(a, hitoDeDocumento(a.entregable_numero, entsDoc));
    asignarHitosPorDias(plan.actividades, entsDoc, periodo(c.adenda, c.d), c.d.feriados || []);
    const existentes = c.plan ? activasDe(c.d, c.plan) : [];
    let acumulado = existentes.reduce((t, a) => t + (Number(a.dias_plan) || 0), 0);
    for (const a of plan.actividades) {
      try {
        const { f, subs } = preparar({ descripcion: a.descripcion, producto: a.producto, dias_plan: a.dias, subactividades: a.subactividades, entregable_servicio_id: a.entregable_servicio_id, hito_numero: a.hito_numero });
        validarActividad(f, subs, c, acumulado);
        acumulado += f.dias_plan; a.valida = true;
      } catch (e) { a.valida = false; a.error = e.message; }
    }
    const per = periodo(c.adenda, c.d);
    const id = crypto.randomUUID();
    importaciones.set(id, { usuario: ctx.usuario, consultor_id: Number(consultor_id), nombre, buffer, plan, creada: Date.now() });
    return {
      importacion_id: id, archivo: nombre, existentes: existentes.length,
      resumen: { actividades: plan.actividades.length, validas: plan.actividades.filter((a) => a.valida).length, dias_total: plan.actividades.filter((a) => a.valida).reduce((t, a) => t + a.dias, 0), dias_periodo: per ? per.dias_habiles : null },
      plan,
    };
  }

  async function aplicarPlan(consultor_id, { importacion_id, indices }, ctx) {
    limpiarImportaciones();
    const imp = importaciones.get(importacion_id);
    if (!imp || imp.usuario !== ctx.usuario || imp.consultor_id !== Number(consultor_id)) throw error(404, 'La vista previa venció: suba el documento otra vez');
    const elegidas = (Array.isArray(indices) ? indices : imp.plan.actividades.map((_, i) => i)).map(Number).filter((i) => Number.isInteger(i) && imp.plan.actividades[i]);
    if (!elegidas.length) throw error(400, 'Seleccione al menos una actividad');
    const ctxAct = { ...ctx, motivo: `Plan registrado desde el documento «${imp.nombre}»` };
    const creadas = []; const fallidas = [];
    for (const i of [...new Set(elegidas)].sort((a, b) => a - b)) {
      const a = imp.plan.actividades[i];
      try {
        const fila = await agregarActividad(consultor_id, { descripcion: a.descripcion, producto: a.producto, dias_plan: a.dias, subactividades: a.subactividades, entregable_servicio_id: a.entregable_servicio_id, hito_numero: a.hito_numero }, ctxAct);
        creadas.push({ indice: i, numero: fila.numero, descripcion: a.descripcion });
      } catch (e) { fallidas.push({ indice: i, descripcion: a.descripcion, motivo: e.message }); }
    }
    if (creadas.length) await cerrarRegistro(consultor_id, imp.plan, [{ nombre: imp.nombre, buffer: imp.buffer }], ctx, `Plan registrado desde el documento «${imp.nombre}»`);
    importaciones.delete(importacion_id);
    return { creadas, fallidas };
  }

  /** Tras crear actividades desde documentos: área usuaria y supuestos (si faltan), documento de origen y su archivo. */
  async function cerrarRegistro(consultor_id, plan, archivos, ctx, motivo) {
    const c = await contexto(consultor_id, ctx);
    const cab = {};
    if (plan.area_usuaria && !c.plan.area_usuaria) cab.area_usuaria = plan.area_usuaria.slice(0, MAX.area_usuaria);
    if (plan.supuestos && !c.plan.supuestos) cab.supuestos = plan.supuestos.slice(0, MAX.supuestos);
    const nombres = archivos.map((x) => x.nombre).join(' · ');
    await repo.actualizar('plan_trabajo', c.plan.plan_id, { ...cab, ...(nombres ? { documento_origen: nombres.slice(0, 300) } : {}) }, { usuario: ctx.usuario, motivo, origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id });
    if (!dirOrigen) return;
    fs.mkdirSync(dirOrigen, { recursive: true });
    for (const x of archivos) {
      const m = x.nombre.match(/\.[a-z0-9]+$/i);
      const archivo = `plan-${c.plan.plan_id}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${m ? m[0].toLowerCase() : '.bin'}`;
      fs.writeFileSync(path.join(dirOrigen, archivo), x.buffer);
      // también en el almacén documental (db/14), en su carpeta de siempre
      if (almacen) await almacen.registrarExistente({ tipo: 'ORIGEN_PLAN', entidad: 'plan_trabajo', entidad_id: c.plan.plan_id, consultor_id: c.consultor.consultor_id, raiz: 'PLANES_ORIGEN', ruta_relativa: archivo, nombre: x.nombre, buffer: x.buffer, reemplazar: false }, { usuario: ctx.usuario, motivo: `Documento de origen del plan: «${x.nombre}»`, origen: ctx.origen || 'UI' });
    }
  }

  // ---- Asistente de formulación: analiza los documentos que se le suben (y el TDR ya registrado) y arma el plan.
  // COMPLETO → se genera con una confirmación; PARCIAL → muestra lo que sirve y pide lo faltante; INSUFICIENTE → a mano.
  const sesiones = new Map(); // id -> { usuario, consultor_id, archivos: [{ nombre, buffer }], creada, analisis }
  const TTL_SESION = 60 * 60000;
  const MAX_ARCHIVOS = 8;
  const limpiarSesiones = () => { const t = Date.now(); for (const [id, x] of sesiones) if (t - x.creada > TTL_SESION) sesiones.delete(id); };
  const sesionDe = (id, consultor_id, ctx) => {
    limpiarSesiones();
    const s = id && sesiones.get(String(id));
    if (!s || s.usuario !== ctx.usuario || s.consultor_id !== Number(consultor_id)) return null;
    return s;
  };
  const puedeFormular = (c, ctx) => {
    if (c.plan) exigirEdicion(c, ctx); else if (ctx.rol !== 'PROFESIONAL' && !jefeOAdmin(ctx)) throw error(403, 'Sin permiso');
    if (!c.adenda) throw error(409, 'El profesional no tiene un periodo vigente: el plazo del plan lo fija su adenda u Orden de Servicio');
  };

  /** TDR que ya está en el sistema: el de la Orden de Servicio vigente del profesional o, si no, el del proyecto. */
  function tdrRegistrado(c) {
    if (!almacen) return null;
    const ks = c.d.contratos.filter((k) => k.consultor_id === c.consultor.consultor_id && vivo(k) && ['REGISTRADA', 'EN_EJECUCION'].includes(k.estado_contratacion)).sort((a, b) => b.contrato_id - a.contrato_id);
    const f = ks.map((k) => almacen.vigente('TDR', 'contrato', k.contrato_id)).find(Boolean) || (c.consultor.proyecto_id ? almacen.vigente('TDR', 'proyecto', c.consultor.proyecto_id) : null);
    const ruta = f && almacen.rutaAbsoluta(f);
    return ruta && fs.existsSync(ruta) ? { nombre: f.nombre_original || 'TDR.pdf', ruta } : null;
  }

  /** Lo que el asistente ya tiene a mano: periodo, entregables y el TDR registrado. */
  async function asistenteContexto(consultor_id, ctx) {
    const c = await contexto(consultor_id, ctx);
    puedeFormular(c, ctx);
    const tdr = tdrRegistrado(c);
    return { ia: !!extraerPlanConIA, periodo: periodo(c.adenda, c.d), entregables: entregablesDe(c).length, tdr: tdr ? { nombre: tdr.nombre } : null, existentes: c.plan ? activasDe(c.d, c.plan).length : 0 };
  }

  async function asistenteSubir(consultor_id, { buffer, nombre, sesion_id }, ctx) {
    const c = await contexto(consultor_id, ctx);
    puedeFormular(c, ctx);
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw error(400, 'Adjunte el documento');
    if (!/\.(pdf|docx|xlsx|csv|xml)$/i.test(nombre)) throw error(400, 'Formato no admitido: use PDF, Word (.docx), Excel (.xlsx), CSV o XML de MS Project');
    let s = sesionDe(sesion_id, consultor_id, ctx);
    if (!s) { s = { usuario: ctx.usuario, consultor_id: Number(consultor_id), archivos: [], creada: Date.now(), analisis: null }; sesion_id = crypto.randomUUID(); sesiones.set(sesion_id, s); }
    if (s.archivos.length >= MAX_ARCHIVOS) throw error(400, `Se admiten hasta ${MAX_ARCHIVOS} documentos por análisis`);
    s.archivos.push({ nombre, buffer }); s.analisis = null; s.creada = Date.now();
    return { sesion_id, archivos: s.archivos.map((x, i) => ({ indice: i, nombre: x.nombre, tamano: x.buffer.length })) };
  }

  async function asistenteQuitar(consultor_id, { sesion_id, indice }, ctx) {
    const s = sesionDe(sesion_id, consultor_id, ctx);
    if (!s) throw error(404, 'La sesión del asistente venció: suba los documentos otra vez');
    s.archivos.splice(Number(indice), 1); s.analisis = null;
    return { sesion_id, archivos: s.archivos.map((x, i) => ({ indice: i, nombre: x.nombre, tamano: x.buffer.length })) };
  }

  async function asistenteAnalizar(consultor_id, { sesion_id, usar_tdr = true }, ctx) {
    const c = await contexto(consultor_id, ctx);
    puedeFormular(c, ctx);
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    let s = sesionDe(sesion_id, consultor_id, ctx);
    if (!s) { s = { usuario: ctx.usuario, consultor_id: Number(consultor_id), archivos: [], creada: Date.now(), analisis: null }; sesion_id = crypto.randomUUID(); sesiones.set(sesion_id, s); }
    const per = periodo(c.adenda, c.d);
    const ents = entregablesDe(c);
    const tdr = usar_tdr ? tdrRegistrado(c) : null;
    const docs = [...s.archivos.map((x) => ({ ...x, propio: true })), ...(tdr ? [{ nombre: tdr.nombre, buffer: fs.readFileSync(tdr.ruta), sistema: true }] : [])];
    if (!docs.length) throw error(400, 'Suba al menos un documento (plan, cronograma o TDR) para que el asistente lo analice');
    const fuentes = []; const leidos = []; const textos = [];
    for (const x of docs) {
      const r = { archivo: x.nombre, origen: x.sistema ? 'SISTEMA' : 'SUBIDO', tipo: null, nota: null };
      try {
        const l = await leerDocumento(x.buffer, x.nombre);
        if (l.tipo === 'tablas') {
          const p = planDeTablas(l.hojas);
          if (p) { fuentes.push({ archivo: x.nombre, tipo: 'PLAN', plan: p }); r.tipo = 'PLAN_ELABORADO'; r.nota = `${p.actividades.length} actividad(es) en la tabla`; }
          else r.nota = 'No tiene la tabla de actividades (N.°, Actividad, Producto / evidencia, Días)';
        } else if (String(l.texto || '').trim().length < 40) r.nota = 'No tiene texto legible (¿es una imagen escaneada?)';
        else textos.push({ nombre: x.nombre, texto: l.texto });
      } catch (e) { r.nota = `No se pudo leer: ${e.message}`; }
      leidos.push(r);
    }
    let ia = null;
    if (textos.length && extraerPlanConIA) {
      const { quitarMontos } = require('./proyectos');
      const contextoIA = [
        per ? `Periodo del plan: del ${per.inicio} al ${per.fin} (${per.dias_habiles} días hábiles).` : '',
        ents.length ? `Entregables de su Orden de Servicio (plazo en días calendario desde el inicio):\n${ents.map((e) => `- Entregable ${e.numero}: ${e.nombre} (${e.plazo_dias} días)`).join('\n')}` : 'No tiene entregables registrados.',
      ].filter(Boolean).join('\n');
      try {
        const r = await extraerPlanConIA({ modo: 'formular_plan', contexto: contextoIA, texto: textos.map((t) => `<<<DOCUMENTO «${t.nombre}»\n${quitarMontos(t.texto)}\nFIN DEL DOCUMENTO>>>`).join('\n\n'), usuario: { correo: ctx.usuario } });
        ia = r.formulacion || null;
      } catch (e) { for (const t of textos) leidos.find((x) => x.archivo === t.nombre).nota = `El asistente de IA no pudo analizarlo: ${e.message}`; }
      if (ia) {
        for (const d of ia.documentos || []) { const x = leidos.find((y) => y.archivo === d.archivo); if (x && !x.tipo) x.tipo = d.tipo; }
        if (ia.base !== 'NINGUNA' && ia.actividades.length) fuentes.push({ archivo: textos.map((t) => t.nombre), tipo: ia.base === 'PLAN' ? 'PLAN' : 'DERIVADO', plan: normalizarPlan(ia) });
        // normalizarPlan descarta entregable_numero: se recupera en el mismo orden
        const f = fuentes[fuentes.length - 1];
        if (f && f.plan && ia.base !== 'NINGUNA') {
          const conDesc = ia.actividades.filter((a) => String(a.descripcion || '').trim());
          f.plan.actividades.forEach((a, i) => { a.entregable_numero = conDesc[i] && conDesc[i].entregable_numero; });
        }
      }
    } else if (textos.length) for (const t of textos) leidos.find((x) => x.archivo === t.nombre).nota = 'Los PDF y Word los lee el asistente de IA, que no está configurado en este servidor';
    const plan = componerPlan({ fuentes, entregables: ents, periodo: per, feriados: c.d.feriados || [], planTrabajo: ia && ia.plan_trabajo });
    // misma validación que una actividad registrada a mano (días, producto, subactividades); el tope del periodo se mide
    // con el plan completo en la ventana (medidor), donde se puede reemplazar lo existente o ajustar los días
    const existentes = c.plan ? activasDe(c.d, c.plan) : [];
    for (const a of plan.actividades) {
      try {
        const { f, subs } = preparar({ descripcion: a.descripcion, producto: a.producto, dias_plan: a.dias, subactividades: a.subactividades, entregable_servicio_id: a.entregable_servicio_id, hito_numero: a.hito_numero });
        validarActividad(f, subs, c, 0);
        a.valida = true;
      } catch (e) { a.valida = false; a.error = e.message; }
    }
    const dictamen = dictaminar(plan.actividades);
    const faltan = pedidos({ actividades: plan.actividades, faltantesIA: ia ? ia.faltantes : [], diasPeriodo: per ? per.dias_habiles - existentes.reduce((t, a) => t + (Number(a.dias_plan) || 0), 0) : null });
    if (dictamen === 'INSUFICIENTE' && !faltan.length) faltan.push('Adjunte el plan de trabajo elaborado (Excel con la plantilla, PDF o Word) o el TDR con sus actividades y entregables');
    if (plan.hito0 && !plan.hito0.presentado) faltan.unshift(`El TDR exige presentar el plan de trabajo${plan.hito0.plazo_dias ? ` en ${plan.hito0.plazo_dias} días calendario` : ''} (${tituloHito(0)}). Cuando el profesional lo presente, súbalo: con él se formulan los hitos siguientes`);
    s.analisis = { plan, archivos: docs.filter((x) => x.propio).map((x) => ({ nombre: x.nombre, buffer: x.buffer })) };
    return {
      sesion_id, dictamen, base: plan.base, documentos: leidos, observaciones: ia ? ia.observaciones : null,
      faltantes: faltan, existentes: existentes.length,
      resumen: { actividades: plan.actividades.length, validas: plan.actividades.filter((a) => a.valida).length, estimadas: plan.actividades.filter((a) => a.estimada).length, dias_total: plan.actividades.reduce((t, a) => t + (Number(a.dias) || 0), 0), dias_periodo: per ? per.dias_habiles : null, dias_existentes: existentes.reduce((t, a) => t + (Number(a.dias_plan) || 0), 0) },
      plan: { area_usuaria: plan.area_usuaria, supuestos: plan.supuestos, actividades: plan.actividades },
      entregables: ents.map((e) => ({ entregable_servicio_id: e.entregable_servicio_id, numero: e.numero, nombre: e.nombre, plazo_dias: e.plazo_dias })),
      hito0: plan.hito0,
      hitos: hitosDelAnalisis(plan, ents),
    };
  }

  /**
   * Genera el plan con las actividades que el usuario confirmó (las del análisis, completadas por él donde faltaba).
   * Cada una pasa por la misma validación que el registro a mano; origen IA. El plan sigue en formulación.
   */
  /**
   * Crea las actividades que el usuario confirmó. Con `reemplazar`, antes retira (baja lógica, con bitácora) las que el
   * plan ya tenía, solo si lo elegido cabe en el periodo: así un plan formulado antes se sustituye por el del asistente.
   */
  async function asistenteGenerar(consultor_id, { sesion_id, actividades, reemplazar = false }, ctx) {
    const s = sesionDe(sesion_id, consultor_id, ctx);
    if (!s || !s.analisis) throw error(404, 'El análisis venció: vuelva a analizar los documentos');
    const lista = (Array.isArray(actividades) ? actividades : []).slice(0, 60);
    if (!lista.length) throw error(400, 'Seleccione al menos una actividad');
    const c = await contexto(consultor_id, ctx);
    puedeFormular(c, ctx);
    const fuentes = s.analisis.archivos.map((x) => `«${x.nombre}»`).join(', ');
    const motivo = `Plan formulado con el Asistente de formulación${fuentes ? ` (documentos: ${fuentes})` : ' (TDR registrado)'}`.slice(0, 480);
    const ctxAct = { ...ctx, origen: 'IA', motivo };
    const creadas = []; const fallidas = [];
    let reemplazadas = 0;
    const actuales = c.plan ? activasDe(c.d, c.plan) : [];
    if (reemplazar === true && actuales.length) {
      const per = periodo(c.adenda, c.d);
      const total = lista.reduce((t, a) => t + (Number(a.dias) || 0), 0);
      if (!per) throw error(409, 'El plan aún no tiene periodo: no se puede reemplazar');
      if (total > per.dias_habiles) throw error(400, `Las actividades elegidas suman ${total} días hábiles y el periodo tiene ${per.dias_habiles}: ajústelas antes de reemplazar el plan`);
      for (const a of actuales) await quitarActividad(a.actividad_id, { ...ctx, motivo: `Reemplazada por el plan del Asistente de formulación${fuentes ? ` (${fuentes})` : ''}`.slice(0, 480) });
      reemplazadas = actuales.length;
    }
    for (const a of lista) {
      const entrada = { descripcion: a.descripcion, producto: a.producto, dias_plan: a.dias === '' || a.dias === null || a.dias === undefined ? NaN : Number(a.dias), subactividades: Array.isArray(a.subactividades) ? a.subactividades : [], entregable_servicio_id: a.entregable_servicio_id || null, hito_numero: numeroHito(a.hito_numero) };
      try {
        const fila = await agregarActividad(consultor_id, entrada, ctxAct);
        creadas.push({ numero: fila.numero, descripcion: String(a.descripcion || '') });
      } catch (e) { fallidas.push({ descripcion: String(a.descripcion || ''), motivo: e.message }); }
    }
    if (creadas.length) await cerrarRegistro(consultor_id, s.analisis.plan, s.analisis.archivos, ctxAct, motivo);
    if (!fallidas.length) sesiones.delete(String(sesion_id));
    return { creadas, fallidas, reemplazadas };
  }

  /** Último documento con el que se registró el plan (para verlo o descargarlo). */
  async function rutaOrigen(consultor_id, ctx) {
    const c = await contexto(consultor_id, ctx);
    if (!c.plan || !c.plan.documento_origen || !dirOrigen) throw error(404, 'El plan no se registró desde un documento');
    const prefijo = `plan-${c.plan.plan_id}-`;
    const archivos = fs.existsSync(dirOrigen) ? fs.readdirSync(dirOrigen).filter((f) => f.startsWith(prefijo)).sort() : [];
    if (!archivos.length) throw error(404, 'El documento ya no está disponible');
    return { archivo: path.join(dirOrigen, archivos[archivos.length - 1]), nombre: c.plan.documento_origen };
  }

  /** El HITO 0 (plan de trabajo) tiene una sola actividad: la elaboración del plan. */
  const unicoHitoCero = (c, f, excluir) => {
    if (f.hito_numero !== 0 || !c.plan) return;
    if (activasDe(c.d, c.plan).some((x) => x.hito_numero === 0 && x.actividad_id !== excluir)) throw error(400, `El ${tituloHito(0)} ya tiene su actividad (la elaboración del plan)`);
  };
  /** Antes de enviar o aprobar: cada actividad en su hito y cada entregable (hito) con al menos una actividad. */
  const exigirHitos = (c) => {
    const faltan = faltantesHitos(activasDe(c.d, c.plan), entregablesDe(c));
    if (faltan.length) throw Object.assign(error(400, `Complete los hitos del plan: ${faltan.join('; ')}`), { pendientes: { tipo: 'HITOS', consultor_id: c.consultor.consultor_id, items: faltan.map((texto) => ({ texto })) } });
  };

  /** Agrega una actividad (se graba al registrarla). */
  async function agregarActividad(consultor_id, entrada, ctx) {
    let c = await contexto(consultor_id, ctx);
    if (c.plan) exigirEdicion(c, ctx); else if (ctx.rol !== 'PROFESIONAL' && !jefeOAdmin(ctx)) throw error(403, 'Sin permiso');
    c = await asegurarPlan(c, ctx);
    exigirEdicion(c, ctx);
    const { f, subs } = preparar(entrada);
    const otras = activasDe(c.d, c.plan).reduce((t, a) => t + (Number(a.dias_plan) || 0), 0);
    validarActividad(f, subs, c, otras);
    unicoHitoCero(c, f, null);
    const hermanas = c.d.actividades.filter((a) => a.plan_id === c.plan.plan_id);
    const numero = String(Math.max(0, ...hermanas.filter((a) => vivo(a) && a.estado !== 'ANULADA').map((a) => parseInt(a.numero, 10) || 0)) + 1);
    const fila = await repo.crear('actividad', { ...f, inicio_plan: c.adenda.fecha_inicio, fin_plan: c.adenda.fecha_inicio, plan_id: c.plan.plan_id, agregada_por: ctx.rol !== 'PROFESIONAL' ? ctx.rol : null, numero, orden: Math.max(0, ...hermanas.map((a) => a.orden || 0)) + 10, clasificacion: 'ALINEADA', es_resumen: 0, avance: 0, estado: 'PENDIENTE' }, { usuario: ctx.usuario, motivo: ctx.motivo || 'Actividad del plan de trabajo', origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id });
    await recalcularFechas(c.plan.plan_id, aDia(c.adenda.fecha_inicio), ctx, motivoFechas);
    await servicio.recalcularYGuardar(ctx.usuario, `Formulación del plan: actividad ${numero}`);
    return fila;
  }

  async function actividadDe(actividad_id, ctx) {
    const d = await servicio.datos(true);
    const a = d.actividades.find((x) => x.actividad_id === Number(actividad_id) && vivo(x));
    const plan = a && d.planes.find((p) => p.plan_id === a.plan_id);
    if (!plan) throw error(404, 'Actividad no encontrada');
    return { a, c: await contexto(plan.consultor_id, ctx) };
  }

  /** Modifica una actividad mientras el plan es editable (formulación o revisión del Jefe de Proyecto). */
  async function modificarActividad(actividad_id, entrada, ctx) {
    const { a, c } = await actividadDe(actividad_id, ctx);
    exigirEdicion(c, ctx);
    const { f, subs } = preparar({ ...a, ...entrada });
    const otras = activasDe(c.d, c.plan).filter((x) => x.actividad_id !== a.actividad_id).reduce((t, x) => t + (Number(x.dias_plan) || 0), 0);
    validarActividad(f, subs, c, otras);
    unicoHitoCero(c, f, a.actividad_id);
    const r = await repo.actualizar('actividad', a.actividad_id, f, { revision: entrada.revision ?? a.revision, usuario: ctx.usuario, motivo: ctx.motivo || 'Actividad del plan de trabajo', origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id });
    await recalcularFechas(c.plan.plan_id, aDia(c.adenda.fecha_inicio), ctx, motivoFechas);
    await servicio.recalcularYGuardar(ctx.usuario, `Formulación del plan: actividad ${a.numero}`);
    return r;
  }

  /** Documentos PDF de respaldo de la actividad (se pueden agregar mientras el plan es editable). */
  async function agregarDocumento(actividad_id, buf, nombre, ctx) {
    if (!docs) throw error(501, 'Los documentos de actividad no están habilitados');
    const { a, c } = await actividadDe(actividad_id, ctx);
    exigirEdicion(c, ctx);
    const r = docs.guardar(a.actividad_id, buf, { nombre, usuario: ctx.usuario });
    const motivo = `Documento agregado a la actividad ${a.numero}`;
    // queda en el almacén documental (db/14) como EVIDENCIA de la actividad (el archivo sigue en ACTIVIDADES_PDF_DIR)
    if (almacen) await almacen.registrarExistente({ tipo: 'EVIDENCIA', entidad: 'actividad', entidad_id: a.actividad_id, consultor_id: c.consultor.consultor_id, raiz: 'ACTIVIDADES_PDF', ruta_relativa: `act-${a.actividad_id}-${r.n}.pdf`, nombre: r.nombre, buffer: buf, reemplazar: false }, { usuario: ctx.usuario, motivo, origen: ctx.origen || 'UI' });
    else await repo.registrarBitacora({ usuario: ctx.usuario, entidad: 'actividad', entidad_id: a.actividad_id, consultor_id: c.consultor.consultor_id, accion: 'MODIFICAR', cambios_json: { documento_pdf: { nombre: r.nombre, bytes: r.bytes, sha256: r.sha256 } }, motivo, origen: ctx.origen || 'UI' });
    return { n: r.n, nombre: r.nombre, bytes: r.bytes };
  }

  async function quitarDocumento(actividad_id, n, ctx) {
    if (!docs) throw error(501, 'Los documentos de actividad no están habilitados');
    const { a, c } = await actividadDe(actividad_id, ctx);
    exigirEdicion(c, ctx);
    const f = docs.quitar(a.actividad_id, n, ctx.usuario);
    const reg = almacen && almacen.porUbicacion('ACTIVIDADES_PDF', `act-${a.actividad_id}-${Number(n)}.pdf`);
    if (reg) await almacen.retirar(reg.documento_id, { usuario: ctx.usuario, motivo: `Documento retirado de la actividad ${a.numero}`, origen: ctx.origen || 'UI' });
    else await repo.registrarBitacora({ usuario: ctx.usuario, entidad: 'actividad', entidad_id: a.actividad_id, consultor_id: c.consultor.consultor_id, accion: 'MODIFICAR', cambios_json: { documento_pdf_retirado: { nombre: f.nombre } }, motivo: `Documento retirado de la actividad ${a.numero}`, origen: ctx.origen || 'UI' });
    return { ok: true };
  }

  /** Ruta del PDF para mostrarlo; respeta que el profesional solo vea los suyos. */
  async function rutaDocumento(actividad_id, n, ctx) {
    if (!docs) throw error(501, 'Los documentos de actividad no están habilitados');
    const { a } = await actividadDe(actividad_id, ctx);
    const r = docs.ruta(a.actividad_id, n);
    if (!r) throw error(404, 'Documento no encontrado');
    return r;
  }

  /** Baja lógica de la actividad (nada se borra). */
  async function quitarActividad(actividad_id, ctx) {
    const { a, c } = await actividadDe(actividad_id, ctx);
    exigirEdicion(c, ctx);
    const r = await repo.actualizar('actividad', a.actividad_id, { estado: 'ANULADA' }, { usuario: ctx.usuario, motivo: ctx.motivo || 'Actividad retirada del plan de trabajo', origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id, accion: 'ANULAR' });
    await recalcularFechas(c.plan.plan_id, aDia(c.adenda.fecha_inicio), ctx, motivoFechas);
    await servicio.recalcularYGuardar(ctx.usuario, `Formulación del plan: actividad ${a.numero} retirada`);
    return r;
  }

  /**
   * Efecto de ajustar el cronograma a las fechas límite de los entregables (no escribe): cada hito termina en la fecha
   * límite de su entregable (`ajustarAPlazos`). `entregables` permite simular los que quedarían tras una corrección y
   * `hitos`, limitar el ajuste a los entregables cuyo plazo cambió. Solo para planes que aún no se aprueban: un plan en
   * seguimiento se reprograma actividad por actividad, con su motivo.
   */
  async function ajusteCronograma(consultor_id, { entregables = null, hitos = null } = {}, ctx) {
    const c = await contexto(consultor_id, ctx);
    const no = (motivo) => ({ aplicable: false, motivo, plan_estado: c.plan ? c.plan.estado : null, hitos: [], cambios: [] });
    if (!c.plan) return no('El profesional aún no tiene plan de trabajo');
    const acts = activasDe(c.d, c.plan);
    if (!acts.length) return no('El plan aún no tiene actividades');
    if (c.plan.estado === 'APROBADO') return no('El plan ya está aprobado y en seguimiento: sus fechas no se ajustan solas; reprograme las actividades que correspondan (con su motivo)');
    if (!permisos(c.plan, ctx, consultor_id).puedeEditar) return no('El plan está en una etapa de revisión en la que su perfil no puede modificarlo: el ajuste lo hace quien lo revisa, desde «Formular plan de trabajo»');
    if (!c.adenda) return no('La Orden de Servicio aún no tiene periodo (notificación): no hay fechas límite que respetar');
    const ents = (entregables || entregablesDe(c)).filter((e) => e.estado !== 'ANULADO');
    const r = ajustarAPlazos({ actividades: acts, entregables: ents, inicio: String(c.adenda.fecha_inicio).slice(0, 10), feriados: c.d.feriados || [], hitos });
    if (!r.ajustable) return no(r.motivo);
    return { aplicable: true, plan_id: c.plan.plan_id, plan_estado: c.plan.estado, hitos: r.hitos, cambios: r.cambios };
  }

  /** Aplica el ajuste: nuevos días de las actividades (y subactividades) y fechas recalculadas, con su motivo. */
  async function ajustarCronograma(consultor_id, { entregables = null, hitos = null, motivo = null } = {}, ctx) {
    const aj = await ajusteCronograma(consultor_id, { entregables, hitos }, ctx);
    if (!aj.aplicable) throw error(409, aj.motivo);
    if (!aj.cambios.length) return { ...aj, aplicado: 0 };
    const c = await contexto(consultor_id, ctx);
    const texto = motivo || 'Cronograma ajustado a las fechas límite de los entregables';
    const vigentes = new Map(c.d.actividades.map((a) => [a.actividad_id, a]));
    await repo.transaccion(async (t) => {
      for (const x of aj.cambios) {
        const a = vigentes.get(x.actividad_id);
        const campos = { dias_plan: x.dias };
        if (x.subactividades) campos.subactividades = JSON.stringify(x.subactividades);
        await t.actualizar('actividad', x.actividad_id, campos, { usuario: ctx.usuario, motivo: `${texto}: días ${x.dias_antes} → ${x.dias}`, origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id, accion: 'REPROGRAMAR', revision: a ? a.revision : undefined });
      }
    });
    await recalcularFechas(c.plan.plan_id, aDia(c.adenda.fecha_inicio), ctx, texto);
    await servicio.recalcularYGuardar(ctx.usuario, texto);
    return { ...aj, aplicado: aj.cambios.length };
  }

  /**
   * Fechas que tendría el plan si sus actividades corren una tras otra desde `desde` (día numérico), sin grabar nada.
   * Sirve para que el Director OTI elija al aprobar: conservar las del plan o contarlas desde la aprobación.
   */
  function simularFechas(c, desde) {
    const acts = c.plan ? activasDe(c.d, c.plan) : [];
    if (!acts.length) return null;
    const cal = crearCalendario({ tipo: 'HABILES', feriados: c.d.feriados });
    let cursor = desde; let inicio = null; let fin = null;
    for (const a of acts) { const i = cal.siguienteLaborable(cursor); const f = cal.finDesde(i, a.dias_plan || 1); if (inicio === null) inicio = i; fin = f; cursor = f + 1; }
    return { inicio: aFecha(inicio), fin: aFecha(fin) };
  }

  /** Las dos opciones de fechas al aprobar (y si la segunda se sale del periodo). */
  function opcionesAprobacion(c) {
    if (!c.adenda || !c.plan) return null;
    const hoy = hoyLima();
    const plan = simularFechas(c, aDia(c.adenda.fecha_inicio));
    const desdeAprobacion = simularFechas(c, aDia(hoy));
    if (!plan || !desdeAprobacion) return null;
    return {
      periodo: { inicio: c.adenda.fecha_inicio, fin: c.adenda.fecha_fin },
      plan, aprobacion: { ...desdeAprobacion, fecha: hoy, excede: desdeAprobacion.fin > String(c.adenda.fecha_fin).slice(0, 10) },
      regularizacion: hoy > String(c.adenda.fecha_inicio).slice(0, 10), // el plan se aprueba con el periodo ya iniciado
    };
  }

  /**
   * ENVIAR · APROBAR_JEFE · DEVOLVER (Jefe de Proyecto, con comentario: el plan vuelve al profesional para que lo
   * modifique o complemente; mientras tanto, enviado, no admite cambios del profesional) · OBSERVAR (Director OTI,
   * con comentario) · APROBAR (Director OTI).
   * Al APROBAR las fechas del plan se conservan (las de la formulación, desde el inicio del periodo que fijan los
   * documentos: así se regulariza un plan formulado con el periodo ya iniciado). Solo se cuentan desde la aprobación si
   * el Director OTI lo indica expresamente (`opciones.fechas === 'APROBACION'`) y el plan sigue cabiendo en el periodo.
   */
  async function transicion(consultor_id, accion, comentario, ctx, opciones = {}) {
    const c = await contexto(consultor_id, ctx);
    if (!c.plan) throw error(409, 'El plan aún no tiene datos registrados');
    const p = permisos(c.plan, ctx, c.consultor.consultor_id);
    const hoy = hoyLima();
    const texto = String(comentario || '').trim();
    let campos; let motivo;
    if (accion === 'ENVIAR') {
      if (!p.puedeEnviar) throw error(409, 'El plan no se puede enviar en su etapa actual o con su perfil');
      const acts = c.d.actividades.filter((a) => a.plan_id === c.plan.plan_id && vivo(a) && a.estado !== 'ANULADA');
      if (!acts.length) throw error(400, 'Registre al menos una actividad antes de enviar el plan');
      exigirHitos(c);
      campos = { estado: 'EN_REVISION_JEFE', fecha_envio: hoy, observacion_revision: null }; motivo = 'Plan de trabajo enviado para revisión y aprobación';
    } else if (accion === 'DEVOLVER') {
      if (!p.puedeDevolver) throw error(409, 'Solo el Jefe de Proyecto (o el Director OTI) devuelve un plan en su revisión');
      if (texto.length < 5) throw error(400, 'Indique qué debe modificar o complementar el profesional (mínimo 5 caracteres)');
      if (texto.length > 1000) throw error(400, 'El comentario admite hasta 1000 caracteres');
      campos = { estado: 'EN_FORMULACION', observacion_revision: texto, fecha_envio: null, fecha_aprobacion_jefe: null };
      motivo = `Plan devuelto al profesional para su modificación o complemento: ${texto}`;
    } else if (accion === 'APROBAR_JEFE') {
      if (!p.puedeAprobarJefe) throw error(409, 'El plan no está en revisión del Jefe de Proyecto o su perfil no lo permite');
      exigirHitos(c);
      exigirCotejo(c);
      campos = { estado: 'EN_REVISION_ADMIN', fecha_aprobacion_jefe: hoy, aprobado_jefe_por: ctx.nombre || ctx.usuario, observacion_revision: null }; motivo = texto || 'Plan aprobado por el Jefe de Proyecto; pasa a revisión del Director OTI';
    } else if (accion === 'OBSERVAR') {
      if (!p.puedeRevisarAdmin) throw error(409, 'Solo el Director OTI puede observar un plan en su revisión');
      if (texto.length < 5) throw error(400, 'Escriba el comentario de la observación (mínimo 5 caracteres)');
      if (texto.length > 1000) throw error(400, 'El comentario admite hasta 1000 caracteres');
      campos = { estado: 'OBSERVADO', observacion_revision: texto, fecha_aprobacion_jefe: null }; motivo = texto;
    } else if (accion === 'APROBAR') {
      if (!p.puedeRevisarAdmin) throw error(409, 'Solo el Director OTI puede aprobar un plan en su revisión');
      exigirHitos(c);
      exigirCotejo(c);
      const fechas = opciones.fechas === 'APROBACION' ? 'APROBACION' : 'PLAN';
      if (fechas === 'APROBACION') {
        const op = opcionesAprobacion(c);
        if (op && op.aprobacion.excede) throw error(400, `Contadas desde la aprobación, las actividades terminarían el ${op.aprobacion.fin.split('-').reverse().join('/')}, después del fin del periodo (${String(c.adenda.fecha_fin).slice(0, 10).split('-').reverse().join('/')}). Conserve las fechas del plan`);
        await recalcularFechas(c.plan.plan_id, aDia(hoy), ctx, 'Fechas del plan contadas desde su aprobación, por indicación expresa del Director OTI');
      } else {
        await recalcularFechas(c.plan.plan_id, aDia(c.adenda.fecha_inicio), ctx, 'Aprobación del plan: se conservan las fechas formuladas desde el inicio del periodo');
      }
      campos = { estado: 'APROBADO', fecha_aprobacion: hoy, observacion_revision: null, fecha_subsanacion: null };
      motivo = `${texto || 'Plan de trabajo aprobado; inicia el seguimiento'} · ${fechas === 'APROBACION' ? 'Fechas contadas desde la aprobación (indicación del Director OTI)' : 'Se conservan las fechas del plan formulado'}`;
    } else throw error(400, 'Acción no válida');
    await repo.actualizar('plan_trabajo', c.plan.plan_id, campos, { revision: c.plan.revision, usuario: ctx.usuario, motivo, origen: ctx.origen || 'UI', consultor_id: c.consultor.consultor_id });
    await servicio.recalcularYGuardar(ctx.usuario, `Plan de trabajo: ${accion}`);
    // Regularización: si al aprobarse el plan ya había entregables presentados, sus actividades quedan concluidas
    if (accion === 'APROBAR') await servicio.regularizarPorEntregables(consultor_id, ctx);
    // Al aprobar el Jefe de Proyecto se genera el PDF que se remite al Director OTI; al aprobar éste, el definitivo.
    if (accion === 'APROBAR_JEFE' || accion === 'APROBAR') await guardarPdfAutomatico(consultor_id, c.plan.plan_id, ctx, accion === 'APROBAR' ? 'PDF del plan aprobado' : 'PDF del plan remitido al Director OTI');
    return detalle(consultor_id, ctx);
  }

  /** Genera y guarda el PDF del plan como PDF vigente del plan (la versión anterior se conserva). No interrumpe la etapa si falla. */
  async function guardarPdfAutomatico(consultor_id, plan_id, ctx, motivo) {
    if (!planesPdf) return null;
    try {
      const buffer = await generarPdfPlan(await detalle(consultor_id, ctx));
      const r = await planesPdf.guardar(plan_id, buffer, { usuario: ctx.usuario, motivo, origen: ctx.origen || 'UI', consultor_id: Number(consultor_id), nombre: `plan-trabajo-${plan_id}.pdf` });
      if (!r.documento_id) await repo.registrarBitacora({ usuario: ctx.usuario, entidad: 'plan_trabajo', entidad_id: plan_id, consultor_id: Number(consultor_id), accion: 'MODIFICAR', cambios_json: { plan_pdf: { bytes: r.bytes, sha256: r.sha256, reemplaza: r.reemplaza } }, motivo, origen: ctx.origen || 'UI' });
      return r;
    } catch (err) { console.error('No se pudo generar el PDF del plan:', err.message); return null; }
  }

  /** Movimientos de etapa de todos los planes (para Configuración): quién, cuándo y con qué comentario. */
  async function historialGeneral(ctx) {
    if (!jefeOAdmin(ctx)) throw error(403, 'Sin permiso');
    const d = await servicio.datos();
    const bit = await repo.listarBitacora({ entidad: 'plan_trabajo', limite: 500 });
    const visibles = Array.isArray(ctx.proyectos) ? ctx.proyectos.map(Number) : null; // el Jefe de Proyecto: solo sus proyectos
    return bit.filter((b) => { if (!visibles) return true; const k = d.consultores.find((x) => x.consultor_id === b.consultor_id); return !!k && visibles.includes(Number(k.proyecto_id)); }).map((b) => {
      let c = b.cambios_json; try { if (typeof c === 'string') c = JSON.parse(c); } catch { c = null; }
      if (!c || !c.despues || !c.despues.estado) return null;
      const k = d.consultores.find((x) => x.consultor_id === b.consultor_id);
      return { fecha: b.fecha, consultor: k ? k.nombres : '', clave: k ? k.clave : '', usuario: b.usuario, de: c.antes && c.antes.estado, a: c.despues.estado, comentario: b.motivo, origen: b.origen };
    }).filter(Boolean);
  }

  /** PDF del plan aprobado (solo el Director OTI): se guarda como el PDF del plan y lo muestra el visor. */
  async function generarPdf(consultor_id, ctx) {
    if (ctx.rol !== 'ADMIN') throw error(403, 'Solo el Director OTI puede generar el PDF del plan');
    const det = await detalle(consultor_id, ctx);
    if (!det.plan || !['EN_REVISION_ADMIN', 'APROBADO'].includes(det.plan.estado)) throw error(409, 'El PDF se genera cuando el plan pasa a revisión del Director OTI o está aprobado');
    return { plan_id: det.plan.plan_id, consultor_id: det.consultor.consultor_id, buffer: await generarPdfPlan(det) };
  }

  /**
   * Reinicio de los planes de trabajo: baja lógica de todas las actividades y plan por registrar (nada se borra
   * físicamente; el historial y la bitácora conservan lo anterior). Origen SCRIPT.
   */
  async function reiniciarPlanes(usuario = 'script') {
    const d = await servicio.datos(true);
    let actividades = 0; let planes = 0;
    for (const p of d.planes.filter(vivo)) {
      const opts = { usuario, motivo: 'Reinicio de los planes: se formularán con el nuevo flujo de Formular Plan de Trabajo', origen: 'SCRIPT', consultor_id: p.consultor_id };
      for (const a of d.actividades.filter((x) => x.plan_id === p.plan_id && vivo(x))) { await repo.actualizar('actividad', a.actividad_id, { activo: 0 }, { ...opts, accion: 'ANULAR' }); actividades += 1; }
      await repo.actualizar('plan_trabajo', p.plan_id, { estado: 'POR_REGISTRAR', fecha_recepcion: null, fecha_aprobacion: null, fecha_subsanacion: null, observacion_revision: null, area_usuaria: null, referencia_lb: null, supuestos: null, fecha_envio: null, fecha_aprobacion_jefe: null, aprobado_jefe_por: null }, opts);
      planes += 1;
    }
    await servicio.recalcularYGuardar(usuario, 'Reinicio de los planes de trabajo');
    return { planes, actividades };
  }

  return { detalle, historialGeneral, generarPdf, agregarDocumento, quitarDocumento, rutaDocumento, guardarCabecera, agregarActividad, previsualizarPlan, aplicarPlan, ajusteCronograma, ajustarCronograma, asistenteContexto, asistenteSubir, asistenteQuitar, asistenteAnalizar, asistenteGenerar, rutaOrigen, modificarActividad, quitarActividad, transicion, reiniciarPlanes };
}

module.exports = { crearFormulacion };
