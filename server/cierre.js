'use strict';
/**
 * Cierre formal del proyecto (P9 y R-PY2 de PLAN_DE_MEJORAS.md; Etapa 5).
 * CERRADO exige: ninguna Orden de Servicio abierta (registrada o en ejecución), todos los entregables con conformidad o
 * anulados (los de una OS resuelta se anulan con su motivo), ningún profesional ACTIVO, el informe de cierre (PDF)
 * y las lecciones aprendidas. Lo hace solo el Director OTI (rol ADMIN; la ruta lo exige); el equipo consulta los requisitos.
 * El cambio de estado a CERRADO ya no se hace editando el proyecto: solo por aquí.
 */
const { hoyLima } = require('./motor/calendario');
const { esFecha } = require('./motor/plazos');
const { configDe } = require('./modalidades');

const error = (estado, mensaje, extra = {}) => Object.assign(new Error(mensaje), { estado, ...extra });
const vivo = (x) => x && x.activo !== 0 && x.activo !== false;
const ff = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');

function crearCierre({ servicio, repo, almacen, contrataciones }) {
  /** Requisitos del cierre, con su detalle (no escribe). */
  async function evaluar(proyecto_id, forzar = false) {
    const d = await servicio.datos(forzar);
    const p = d.proyectos.find((x) => x.proyecto_id === Number(proyecto_id) && vivo(x));
    if (!p) throw error(404, 'Proyecto no encontrado');
    const consultores = d.consultores.filter((c) => c.proyecto_id === p.proyecto_id && vivo(c));
    const ids = new Set(consultores.map((c) => c.consultor_id));
    const contratos = d.contratos.filter((k) => ids.has(k.consultor_id) && vivo(k));
    const abiertas = contratos.filter((k) => ['REGISTRADA', 'EN_EJECUCION'].includes(k.estado_contratacion) && k.tipo_documento === 'ORDEN_SERVICIO');
    const kids = new Set(contratos.map((k) => k.contrato_id));
    const sinConformidad = (d.entregables_servicio || []).filter((e) => kids.has(e.contrato_id) && vivo(e) && !['CONFORME', 'ANULADO'].includes(e.estado));
    const activos = consultores.filter((c) => c.estado === 'ACTIVO');
    const os = configDe(p).entregables;
    const requisitos = [
      { codigo: 'ESTADO', texto: 'El proyecto no está cerrado ni anulado', cumple: !['CERRADO', 'ANULADO'].includes(p.estado), detalle: `Estado actual: ${p.estado}` },
      ...(os ? [
        { codigo: 'OS_ABIERTAS', texto: 'Ninguna Orden de Servicio abierta (registrada o en ejecución)', cumple: !abiertas.length, detalle: abiertas.length ? `Abiertas: ${abiertas.map((k) => `${k.numero} (${k.estado_contratacion === 'REGISTRADA' ? 'sin notificar' : 'en ejecución'})`).join(', ')}. Culmínelas con la conformidad de sus entregables, resuélvalas o anúlelas.` : 'Todas culminadas, resueltas o anuladas' },
        { codigo: 'ENTREGABLES', texto: 'Todos los entregables con conformidad (o anulados por resolución)', cumple: !sinConformidad.length, detalle: sinConformidad.length ? `${sinConformidad.length} entregable(s) sin conformidad` : 'Completos' },
      ] : []),
      { codigo: 'PROFESIONALES', texto: 'Ningún profesional ACTIVO', cumple: !activos.length, detalle: activos.length ? `Activos: ${activos.map((c) => c.nombres).join(', ')} (cámbielos a CULMINADO o NO_RENOVADO)` : `${consultores.length} profesional(es), ninguno activo` },
    ];
    return {
      proyecto: { proyecto_id: p.proyecto_id, codigo: p.codigo, nombre: p.nombre, estado: p.estado, revision: p.revision, fecha_cierre: p.fecha_cierre || null, lecciones_aprendidas: p.lecciones_aprendidas || null },
      requisitos, puede_cerrar: requisitos.every((r) => r.cumple),
      informe: (() => { const f = almacen.vigente('INFORME_CIERRE', 'proyecto', p.proyecto_id); return f ? { documento_id: f.documento_id, nombre: f.nombre_original, subido_en: f.subido_en } : null; })(),
    };
  }

  /** entrada: { informe (token PDF), lecciones_aprendidas, fecha_cierre? (hoy por defecto), revision } */
  async function cerrar(proyecto_id, entrada, ctx) {
    const e = entrada || {};
    const ev = await evaluar(proyecto_id, true);
    const faltan = ev.requisitos.filter((r) => !r.cumple);
    if (faltan.length) throw error(409, `No se puede cerrar el proyecto: ${faltan.map((r) => `${r.texto} — ${r.detalle}`).join('; ')}`, { requisitos: ev.requisitos });
    if (e.revision === undefined || e.revision === null || Number(e.revision) !== Number(ev.proyecto.revision)) throw error(409, 'Otro usuario modificó el proyecto. Recargue y vuelva a intentar.');
    const lecciones = String(e.lecciones_aprendidas || '').trim();
    if (lecciones.length < 30 || lecciones.length > 2000) throw error(400, 'Registre las lecciones aprendidas (de 30 a 2000 caracteres)');
    const fecha = e.fecha_cierre || hoyLima();
    if (!esFecha(fecha) || fecha > hoyLima()) throw error(400, 'La fecha de cierre debe tener formato AAAA-MM-DD y no ser posterior a hoy');
    const pdf = contrataciones.tomarTemporal(e.informe, ctx, 'el informe de cierre');
    const p = ev.proyecto;
    const motivo = `Cierre del proyecto ${p.codigo} el ${ff(fecha)}`;
    const doc = await almacen.guardar({ tipo: 'INFORME_CIERRE', entidad: 'proyecto', entidad_id: p.proyecto_id, proyecto_id: p.proyecto_id, buffer: pdf.buffer, nombre: pdf.nombre }, { usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo: `Informe de cierre del proyecto ${p.codigo}` });
    let r;
    try {
      r = await repo.actualizar('proyecto', p.proyecto_id, { estado: 'CERRADO', fecha_cierre: fecha, lecciones_aprendidas: lecciones }, { revision: e.revision, usuario: ctx.usuario, origen: ctx.origen || 'UI', motivo, operacion: 'CIERRE' });
    } catch (err) {
      // solo si el cierre NO quedó registrado se retira el informe
      try { await almacen.retirar(doc.documento_id, { usuario: ctx.usuario, motivo: 'Cierre no registrado: se retira el informe' }); } catch { /* queda registrado */ }
      throw err;
    }
    contrataciones.liberarTemporal(e.informe);
    await servicio.recalcularYGuardar(ctx.usuario, motivo);
    return { ...r, informe: { documento_id: doc.documento_id } };
  }

  /**
   * Eliminación del proyecto (distinta del cierre): para un proyecto registrado por error, de prueba o que no se
   * ejecutará. Es una baja lógica (regla 2): el proyecto pasa a ANULADO con activo = 0 y salen con él sus
   * profesionales, contrataciones, adendas, planes, entregables, la copia de su línea base y su equipo; las cuentas
   * de sus profesionales se desactivan. Nada se borra: queda en la base, en el almacén documental y en la bitácora.
   * No se elimina un proyecto CERRADO (su cierre es un acto formal que se conserva) ni el proyecto inicial GF2026.
   * Lo hace solo el Director OTI o el Administrador (la ruta lo exige).
   */
  async function evaluarEliminacion(proyecto_id, forzar = false) {
    const d = await servicio.datos(forzar);
    const p = d.proyectos.find((x) => x.proyecto_id === Number(proyecto_id) && vivo(x));
    if (!p) throw error(404, 'Proyecto no encontrado');
    const consultores = d.consultores.filter((c) => c.proyecto_id === p.proyecto_id && vivo(c));
    const ids = new Set(consultores.map((c) => c.consultor_id));
    const contratos = d.contratos.filter((k) => ids.has(k.consultor_id) && vivo(k));
    const kids = new Set(contratos.map((k) => k.contrato_id));
    const adendas = d.adendas.filter((a) => kids.has(a.contrato_id) && vivo(a));
    const planes = d.planes.filter((x) => ids.has(x.consultor_id) && vivo(x));
    const pids = new Set(planes.map((x) => x.plan_id));
    const actividades = d.actividades.filter((a) => pids.has(a.plan_id) && vivo(a) && a.estado !== 'ANULADA');
    const entregables = (d.entregables_servicio || []).filter((e) => kids.has(e.contrato_id) && vivo(e));
    const presentados = entregables.filter((e) => e.fecha_presentacion || ['PRESENTADO', 'EN_REVISION', 'OBSERVADO', 'SUBSANADO', 'CONFORME'].includes(e.estado));
    const conPartes = consultores.filter((c) => (d.ultimos_partes || []).some((x) => x.consultor_id === c.consultor_id));
    const enEjecucion = contratos.filter((k) => k.estado_contratacion === 'EN_EJECUCION');
    const lineaBase = (d.linea_base || []).filter((x) => Number(x.proyecto_id) === p.proyecto_id && vivo(x));
    const miembros = (d.miembros || []).filter((m) => m.proyecto_id === p.proyecto_id && vivo(m));
    const cuentas = ids.size ? (await repo.listarUsuarios()).filter((u) => ids.has(u.consultor_id) && vivo(u)) : [];
    const documentos = almacen.deProyecto(p.proyecto_id).filter(vivo).length;
    const impedimentos = [
      ...(p.codigo === 'GF2026' ? ['GF2026 es el proyecto inicial (caso atípico del contrato con adendas): no se elimina'] : []),
      ...(p.estado === 'CERRADO' ? ['El proyecto está cerrado: su cierre es un acto formal que se conserva'] : []),
    ];
    // trabajo ya realizado: no impide eliminar, pero se advierte y se pide confirmarlo expresamente
    const trabajo = [
      enEjecucion.length ? `${enEjecucion.length} Orden(es) de Servicio en ejecución` : '',
      presentados.length ? `${presentados.length} entregable(s) presentado(s)` : '',
      conPartes.length ? `partes diarios o acciones de ${conPartes.length} profesional(es)` : '',
      actividades.some((a) => Number(a.avance) > 0) ? 'actividades con avance registrado' : '',
    ].filter(Boolean);
    return {
      proyecto: { proyecto_id: p.proyecto_id, codigo: p.codigo, nombre: p.nombre, estado: p.estado, revision: p.revision },
      puede_eliminar: !impedimentos.length, impedimentos, trabajo,
      impacto: { profesionales: consultores.length, contrataciones: contratos.length, adendas: adendas.length, planes: planes.length, actividades: actividades.length, entregables: entregables.length, linea_base: lineaBase.length, equipo: miembros.length, cuentas: cuentas.length, documentos },
      _filas: { consultores, contratos, adendas, planes, entregables, lineaBase, miembros, cuentas, p },
    };
  }

  /** entrada: { motivo (≥ 10), confirmar_codigo (el código del proyecto), confirmar_trabajo (si hubo trabajo), revision } */
  async function eliminar(proyecto_id, entrada, ctx) {
    const e = entrada || {};
    const motivo = String(e.motivo || '').trim();
    if (motivo.length < 10 || motivo.length > 500) throw error(400, 'Indique el motivo de la eliminación (de 10 a 500 caracteres)', { requiereMotivo: true });
    const ev = await evaluarEliminacion(proyecto_id, true);
    if (!ev.puede_eliminar) throw error(409, `No se puede eliminar el proyecto: ${ev.impedimentos.join('; ')}`);
    if (e.revision === undefined || e.revision === null || Number(e.revision) !== Number(ev.proyecto.revision)) throw error(409, 'Otro usuario modificó el proyecto. Recargue y vuelva a intentar.');
    if (String(e.confirmar_codigo || '').trim().toUpperCase() !== String(ev.proyecto.codigo).toUpperCase()) throw error(400, `Para confirmar, escriba el código del proyecto (${ev.proyecto.codigo})`);
    if (ev.trabajo.length && !e.confirmar_trabajo) throw error(400, `El proyecto tiene trabajo registrado (${ev.trabajo.join(', ')}): confirme que desea eliminarlo de todos modos`);
    const { consultores, contratos, adendas, planes, entregables, lineaBase, miembros, cuentas, p } = ev._filas;
    const hoy = hoyLima();
    const texto = `Eliminación del proyecto ${p.codigo}: ${motivo}`;
    const base = { usuario: ctx.usuario, motivo: texto, origen: ctx.origen || 'UI', accion: 'ANULAR' };
    const delConsultor = new Map(contratos.map((k) => [k.contrato_id, k.consultor_id]));
    await repo.transaccion(async (t) => {
      for (const x of lineaBase) await t.actualizar('linea_base_entregable', x.entregable_id, { activo: 0 }, { ...base, revision: x.revision, consultor_id: x.consultor_id || null });
      for (const x of entregables) await t.actualizar('entregable_servicio', x.entregable_servicio_id, { activo: 0 }, { ...base, revision: x.revision, consultor_id: delConsultor.get(x.contrato_id) || null });
      for (const a of adendas) await t.actualizar('adenda', a.adenda_id, { activo: 0 }, { ...base, revision: a.revision, consultor_id: delConsultor.get(a.contrato_id) || null });
      for (const x of planes) await t.actualizar('plan_trabajo', x.plan_id, { activo: 0 }, { ...base, revision: x.revision, consultor_id: x.consultor_id });
      for (const k of contratos) {
        // el número queda marcado para que el índice único permita registrarlo de nuevo (el original, en la bitácora)
        const marca = `[ELIMINADO ${k.consultor_id}]`;
        await t.actualizar('contrato', k.contrato_id, { numero: `${String(k.numero).slice(0, 60 - marca.length - 1)} ${marca}`, activo: 0 }, { ...base, revision: k.revision, consultor_id: k.consultor_id });
      }
      for (const c of consultores) {
        const obs = `Proyecto ${p.codigo} eliminado el ${ff(hoy)} (clave original ${c.clave}): ${motivo}`;
        await t.actualizar('consultor', c.consultor_id, { clave: `X${c.consultor_id}`.slice(0, 5), activo: 0, observacion: [c.observacion, obs].filter(Boolean).join(' · ').slice(0, 500) }, { ...base, revision: c.revision, consultor_id: c.consultor_id });
      }
      for (const m of miembros) await t.actualizar('proyecto_miembro', m.miembro_id, { activo: 0, hasta: hoy }, { ...base, revision: m.revision });
      await t.actualizar('proyecto', p.proyecto_id, { estado: 'ANULADO', activo: 0 }, { ...base, revision: e.revision });
    });
    for (const u of cuentas) {
      await repo.actualizarUsuario(u.usuario_id, { activo: 0, consultor_id: null });
      await repo.registrarBitacora({ usuario: ctx.usuario, entidad: 'usuario', entidad_id: u.usuario_id, accion: 'MODIFICAR', motivo: `Cuenta desactivada al eliminar el proyecto ${p.codigo}: ${motivo}`, origen: ctx.origen || 'UI', cambios_json: { correo: u.correo, activo: 0, consultor_id: null } });
    }
    await servicio.recalcularYGuardar(ctx.usuario, texto);
    return { ok: true, codigo: p.codigo, nombre: p.nombre, ...ev.impacto };
  }

  const sinFilas = ({ _filas, ...r }) => r;
  return { evaluar, cerrar, evaluarEliminacion: async (id) => sinFilas(await evaluarEliminacion(id)), eliminar };
}

module.exports = { crearCierre };
