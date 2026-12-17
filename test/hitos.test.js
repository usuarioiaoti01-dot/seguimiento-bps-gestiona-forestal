'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-hitos-'));
process.env.MODO_DATOS = 'memoria';
process.env.ARCHIVO_DEMO = path.join(tmp, 'demo.json');
process.env.DOCUMENTOS_RAIZ = path.join(tmp, 'almacen');
const { crearRepositorio } = require('../server/datos');
const { crearServicio } = require('../server/servicio');
const { crearFormulacion } = require('../server/formulacion');
const { crearActividadDocs } = require('../server/actividad-docs');
const { crearPlanesPdf } = require('../server/planes-pdf');
const { generarPdfPlan } = require('../server/plan-trabajo-pdf');
const { tituloHito, resumenHitos, faltantesHitos, nombreSinPrefijo } = require('../server/hitos');
const { componerPlan, dictaminar, asignarHitosPorDias } = require('../server/documentos/asistente-plan');

const rechaza = async (promesa, estado, patron) => {
  await assert.rejects(promesa, (e) => { assert.equal(e.estado, estado, e.message); if (patron) assert.match(e.message, patron); return true; });
};

test('hitos (puro): títulos, resumen por hito con fecha límite y lo que falta para enviar el plan', () => {
  assert.equal(tituloHito(0), 'HITO 0 - PLAN DE TRABAJO');
  assert.equal(tituloHito(1), 'HITO 1 - PRIMER ENTREGABLE');
  assert.equal(tituloHito(3), 'HITO 3 - TERCER ENTREGABLE');
  assert.equal(tituloHito(12), 'HITO 12 - ENTREGABLE N.° 12');
  assert.equal(nombreSinPrefijo('Primer entregable: Diagnóstico técnico'), 'Diagnóstico técnico');
  const ents = [{ entregable_servicio_id: 7, numero: 1, nombre: 'Primer entregable: Diagnóstico', plazo_dias: 30, fecha_limite: null }, { entregable_servicio_id: 8, numero: 2, nombre: 'Módulo', plazo_dias: 60, fecha_limite: '2026-10-30' }];
  const acts = [
    { numero: '1', hito_numero: 0, inicio_plan: '2026-09-01', fin_plan: '2026-09-03', dias_habiles: 3 },
    { numero: '2', hito_numero: 1, inicio_plan: '2026-09-04', fin_plan: '2026-10-05', dias_habiles: 22 },
    { numero: '3', hito_numero: 2, inicio_plan: '2026-10-06', fin_plan: '2026-10-20', dias_habiles: 11 },
  ];
  const h = resumenHitos(acts, ents, { inicio: '2026-09-01' });
  assert.deepEqual(h.map((x) => x.titulo), ['HITO 0 - PLAN DE TRABAJO', 'HITO 1 - PRIMER ENTREGABLE', 'HITO 2 - SEGUNDO ENTREGABLE']);
  assert.deepEqual([h[1].nombre, h[1].fecha_limite, h[1].limite_referencial, h[1].excede], ['Diagnóstico', '2026-09-30', true, true], 'termina el 05/10 y el entregable vence el 30/09');
  assert.deepEqual([h[2].fecha_limite, h[2].limite_referencial, h[2].excede, h[2].dias], ['2026-10-30', false, false, 11]);
  assert.deepEqual(faltantesHitos(acts, ents), []);
  assert.deepEqual(faltantesHitos([{ numero: '1', hito_numero: null }], ents), ['Asigne el hito a la actividad 1', 'El HITO 1 - PRIMER ENTREGABLE no tiene actividades', 'El HITO 2 - SEGUNDO ENTREGABLE no tiene actividades']);
  assert.deepEqual(faltantesHitos([{ numero: '1' }], []), [], 'sin entregables (contrato con adendas) no hay hitos que exigir');
  assert.equal(resumenHitos([{ numero: '1', hito_numero: null, dias_habiles: 2 }], ents).pop().titulo, 'SIN HITO ASIGNADO');
});

test('asistente (puro): HITO 0 cuando el TDR exige el plan de trabajo; lo derivado queda provisional; hito por días', () => {
  const entregables = [{ entregable_servicio_id: 11, numero: 1, nombre: 'Diagnóstico', plazo_dias: 30 }, { entregable_servicio_id: 12, numero: 2, nombre: 'Módulo', plazo_dias: 60 }];
  const periodo = { inicio: '2026-09-01', dias_habiles: 44 };
  const derivado = { archivo: 'tdr.pdf', tipo: 'DERIVADO', plan: { actividades: [
    { descripcion: 'Levantar información', producto: 'Diagnóstico', dias: null, subactividades: [], advertencias: [], entregable_numero: 1 },
    { descripcion: 'Desarrollar el módulo', producto: 'Módulo', dias: 10, subactividades: [], advertencias: [], entregable_numero: 2 },
  ] } };
  const p = componerPlan({ fuentes: [derivado], entregables, periodo, planTrabajo: { exigido: true, plazo_dias: 5 } });
  assert.equal(p.actividades[0].descripcion, 'Elaboración y presentación del plan de trabajo');
  assert.deepEqual([p.actividades[0].hito_numero, p.actividades[0].dias], [0, 4], '5 días calendario desde el martes 01/09 = 4 días hábiles');
  assert.equal(p.actividades[1].dias, 18, 'la ventana del HITO 1 (22 días) descuenta los 4 del HITO 0');
  assert.deepEqual(p.actividades.map((a) => a.provisional), [false, true, true]);
  assert.deepEqual(p.hito0, { plazo_dias: 5, dias: 4, presentado: false });
  for (const a of p.actividades) a.valida = true;
  assert.equal(dictaminar(p.actividades), 'PARCIAL', 'sin el plan presentado no está completo');

  // con el plan presentado (base PLAN), su actividad de elaboración pasa a HITO 0 y nada es provisional
  const elaborado = { archivo: 'plan.xlsx', tipo: 'PLAN', plan: { actividades: [
    { descripcion: 'Elaboración del plan de trabajo', producto: 'Plan de trabajo', dias: 3, subactividades: [], advertencias: [] },
    { descripcion: 'Diagnóstico', producto: 'Informe', dias: 15, subactividades: [], advertencias: [] },
    { descripcion: 'Desarrollo', producto: 'Módulo', dias: 20, subactividades: [], advertencias: [] },
  ] } };
  const q = componerPlan({ fuentes: [elaborado], entregables, periodo, planTrabajo: { exigido: true, plazo_dias: 5 } });
  assert.deepEqual(q.actividades.map((a) => a.hito_numero), [0, 1, 2], 'por el día en que terminan: la que acaba el día 18 cumple el HITO 1 (22 días) y la que acaba el 38, el HITO 2');
  assert.deepEqual(q.actividades.map((a) => a.provisional), [false, false, false]);
  assert.ok(q.actividades[2].advertencias.some((w) => /Hito asignado por sus días \(HITO 2 - SEGUNDO ENTREGABLE\)/.test(w)));
  // sin plan exigido no hay HITO 0
  assert.ok(!componerPlan({ fuentes: [derivado], entregables, periodo }).actividades.some((a) => a.hito_numero === 0));
  // asignación por días: la que termina el día 27 ya es del HITO 2
  const xs = asignarHitosPorDias([{ dias: 22 }, { dias: 5 }], entregables, periodo);
  assert.deepEqual(xs.map((a) => a.hito_numero), [1, 2]);
});

test('formulación con hitos: cada actividad en su hito, HITO 0 único, orden y numeración por hito, envío exige hitos completos', async () => {
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  const f = crearFormulacion({ servicio, repo, docs: crearActividadDocs({ dir: path.join(tmp, 'docs') }), planesPdf: crearPlanesPdf({ dir: path.join(tmp, 'planes') }) });
  await f.reiniciarPlanes('prueba');
  const it = (await servicio.estado()).consultores.find((c) => c.vigencia.adenda_vigente);
  const id = it.consultor.consultor_id;
  const prof = { usuario: 'p@serfor.gob.pe', nombre: 'Profesional', rol: 'PROFESIONAL', consultor_id: id };
  // el profesional pasa a tener una Orden de Servicio en ejecución con dos entregables (dos hitos)
  const d0 = await servicio.datos(true);
  const k = d0.contratos.find((x) => x.consultor_id === id && x.activo !== 0);
  const op = { usuario: 'prueba', motivo: 'Prueba de hitos', origen: 'SCRIPT', consultor_id: id };
  await repo.actualizar('contrato', k.contrato_id, { estado_contratacion: 'EN_EJECUCION' }, op);
  const e1 = await repo.crear('entregable_servicio', { contrato_id: k.contrato_id, numero: 1, nombre: 'Primer entregable: Diagnóstico técnico', plazo_dias: 30, porcentaje_pago: 50, estado: 'PENDIENTE' }, op);
  const e2 = await repo.crear('entregable_servicio', { contrato_id: k.contrato_id, numero: 2, nombre: 'Segundo entregable: Módulo', plazo_dias: 60, porcentaje_pago: 50, estado: 'PENDIENTE' }, op);

  const act = { descripcion: 'Desarrollar el módulo', producto: 'Módulo desplegado', dias_plan: 5 };
  await rechaza(f.agregarActividad(id, act, prof), 400, /Indique el hito/);
  const a2 = await f.agregarActividad(id, { ...act, entregable_servicio_id: e2.entregable_servicio_id }, prof);
  assert.equal(a2.hito_numero, 2, 'el hito es el número del entregable');
  await f.agregarActividad(id, { descripcion: 'Elaboración y presentación del plan de trabajo', producto: 'Plan de trabajo', dias_plan: 3, hito_numero: 0, entregable_servicio_id: e1.entregable_servicio_id }, prof);
  await rechaza(f.agregarActividad(id, { descripcion: 'Otra', producto: 'x', dias_plan: 1, hito_numero: 0 }, prof), 400, /HITO 0 - PLAN DE TRABAJO ya tiene su actividad/);
  await rechaza(f.transicion(id, 'ENVIAR', '', prof), 400, /El HITO 1 - PRIMER ENTREGABLE no tiene actividades/);
  await f.agregarActividad(id, { descripcion: 'Diagnóstico', producto: 'Informe de diagnóstico', dias_plan: 4, entregable_servicio_id: e1.entregable_servicio_id }, prof);

  const det = await f.detalle(id, prof);
  assert.deepEqual(det.actividades.map((a) => [a.numero, a.hito_numero, a.descripcion]), [['1', 0, 'Elaboración y presentación del plan de trabajo'], ['2', 1, 'Diagnóstico'], ['3', 2, 'Desarrollar el módulo']], 'ordenadas y numeradas por hito');
  assert.equal(det.actividades[0].entregable_servicio_id, null, 'el HITO 0 no es un entregable');
  for (let i = 1; i < det.actividades.length; i += 1) assert.ok(det.actividades[i].inicio_plan > det.actividades[i - 1].fin_plan, 'las fechas van una tras otra en el orden de los hitos');
  assert.deepEqual(det.hitos.map((h) => [h.titulo, h.actividades]), [['HITO 0 - PLAN DE TRABAJO', 1], ['HITO 1 - PRIMER ENTREGABLE', 1], ['HITO 2 - SEGUNDO ENTREGABLE', 1]]);
  assert.equal(det.hitos[1].nombre, 'Diagnóstico técnico');
  assert.ok(det.hitos[1].fecha_limite && det.hitos[1].limite_referencial, 'sin notificación, la fecha límite es referencial');

  // cambiar el hito de una actividad la mueve de grupo
  const diag = det.actividades[1];
  await f.modificarActividad(diag.actividad_id, { entregable_servicio_id: e2.entregable_servicio_id, hito_numero: null, revision: diag.revision }, prof);
  await rechaza(f.transicion(id, 'ENVIAR', '', prof), 400, /HITO 1 - PRIMER ENTREGABLE no tiene actividades/);
  const d2 = await f.detalle(id, prof);
  await f.modificarActividad(diag.actividad_id, { entregable_servicio_id: e1.entregable_servicio_id, hito_numero: null, revision: d2.actividades.find((a) => a.actividad_id === diag.actividad_id).revision }, prof);
  const env = await f.transicion(id, 'ENVIAR', '', prof);
  assert.equal(env.plan.estado, 'EN_REVISION_JEFE');

  // aprobación con las fechas contadas desde hoy, solo si el Administrador lo indica (y si el plan cabe en el periodo)
  const jefe = { usuario: 'j@serfor.gob.pe', nombre: 'Jefe de Proyecto', rol: 'JEFE_PROYECTO' };
  const admin = { usuario: 'a@serfor.gob.pe', nombre: 'Administrador', rol: 'ADMIN' };
  await f.transicion(id, 'APROBAR_JEFE', '', jefe);
  const opciones = (await f.detalle(id, admin)).aprobacion_fechas;
  if (opciones.aprobacion.excede) {
    await rechaza(f.transicion(id, 'APROBAR', '', admin, { fechas: 'APROBACION' }), 400, /después del fin del periodo/);
  } else {
    const ap = await f.transicion(id, 'APROBAR', '', admin, { fechas: 'APROBACION' });
    assert.equal(ap.actividades[0].inicio_plan, opciones.aprobacion.inicio, 'por indicación expresa, el plan empieza el primer día hábil desde la aprobación');
    assert.equal(ap.actividades[ap.actividades.length - 1].fin_plan, opciones.aprobacion.fin);
  }

  // el PDF del plan sale agrupado por hito
  const pdf = await generarPdfPlan(await f.detalle(id, prof));
  assert.ok(Buffer.isBuffer(pdf) && pdf.length > 1000);
});

test('cierre por entregable (puro): regularización concluye todo el hito; presentación solo lo pendiente; idempotente', () => {
  const { cierresPorEntregable } = require('../server/hitos');
  const plan = { plan_id: 1 };
  const e1 = { entregable_servicio_id: 11, numero: 1 };
  const acts = [
    { actividad_id: 1, plan_id: 1, numero: '1', hito_numero: 1, estado: 'CONCLUIDA', avance: 100, inicio_plan: '2026-09-01', fin_plan: '2026-09-05', inicio_real: '2026-11-29', fin_real: '2026-11-29' },
    { actividad_id: 2, plan_id: 1, numero: '2', hito_numero: 1, estado: 'EN_CURSO', avance: 40, inicio_plan: '2026-09-08', fin_plan: '2026-09-20', subactividades: JSON.stringify([{ t: 'a', d: 2, p: 'x', a: 50 }, { t: 'b', d: 3, p: 'y', a: 0 }]) },
    { actividad_id: 3, plan_id: 1, numero: '3', hito_numero: 1, estado: 'PENDIENTE', avance: 0, inicio_plan: '2026-09-28', fin_plan: '2026-09-30' },
    { actividad_id: 4, plan_id: 1, numero: '4', hito_numero: 2, estado: 'PENDIENTE', avance: 0, inicio_plan: '2026-10-01', fin_plan: '2026-10-10' },
  ];
  const reg = cierresPorEntregable({ actividades: acts, plan, entregable: e1, tipo: 'REGULARIZACION', fecha: '2026-09-23' });
  assert.deepEqual(reg.map((o) => o.actividad_id), [1, 2, 3], 'todas las del hito 1; la del hito 2 no');
  assert.deepEqual(reg.map((o) => [o.cambios.inicio_real, o.cambios.fin_real]), [['2026-09-01', '2026-09-05'], ['2026-09-08', '2026-09-20'], ['2026-09-23', '2026-09-23']], 'el fin del plan si cae antes de la presentación (sin atrasos ficticios); nunca después de presentarse');
  assert.deepEqual(cierresPorEntregable({ actividades: acts, plan, entregable: e1, tipo: 'PRESENTACION', fecha: '2026-09-23' }).map((o) => o.cambios.fin_real), ['2026-09-23', '2026-09-23'], 'al presentar, las pendientes terminan ese día');
  assert.ok(reg.every((o) => o.cambios.estado === 'CONCLUIDA' && o.cambios.avance === 100 && o.cambios.cierre_entregable === 'REGULARIZACION'));
  assert.deepEqual(JSON.parse(reg[1].cambios.subactividades).map((s) => s.a), [100, 100]);
  const pres = cierresPorEntregable({ actividades: acts, plan, entregable: e1, tipo: 'PRESENTACION', fecha: '2026-09-23' });
  assert.deepEqual(pres.map((o) => o.actividad_id), [2, 3], 'al presentar solo se concluyen las pendientes o en curso');
  const ya = acts.map((a) => { const o = reg.find((x) => x.actividad_id === a.actividad_id); return o ? { ...a, ...o.cambios } : a; });
  assert.deepEqual(cierresPorEntregable({ actividades: ya, plan, entregable: e1, tipo: 'REGULARIZACION', fecha: '2026-09-23' }), [], 'aplicarlo otra vez no cambia nada');
});

test('regularización al aprobar: el hito del entregable ya presentado queda concluido y bloqueado para el profesional', async () => {
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  const f = crearFormulacion({ servicio, repo, docs: crearActividadDocs({ dir: path.join(tmp, 'docs3') }), planesPdf: crearPlanesPdf({ dir: path.join(tmp, 'planes3') }) });
  await f.reiniciarPlanes('prueba');
  const hoy = new Date().toISOString().slice(0, 10);
  const it = (await servicio.estado()).consultores.find((c) => c.vigencia.adenda_vigente && String(c.vigencia.adenda_vigente.fecha_inicio).slice(0, 10) <= hoy);
  const id = it.consultor.consultor_id;
  const prof = { usuario: 'p@serfor.gob.pe', nombre: 'Profesional', rol: 'PROFESIONAL', consultor_id: id };
  const jefe = { usuario: 'j@serfor.gob.pe', nombre: 'Jefe de Proyecto', rol: 'JEFE_PROYECTO' };
  const admin = { usuario: 'a@serfor.gob.pe', nombre: 'Administrador', rol: 'ADMIN' };
  const k = (await servicio.datos(true)).contratos.find((x) => x.consultor_id === id && x.activo !== 0);
  const op = { usuario: 'prueba', motivo: 'Prueba de cierre por entregable', origen: 'SCRIPT', consultor_id: id };
  await repo.actualizar('contrato', k.contrato_id, { estado_contratacion: 'EN_EJECUCION' }, op);
  const e1 = await repo.crear('entregable_servicio', { contrato_id: k.contrato_id, numero: 1, nombre: 'Diagnóstico', plazo_dias: 30, porcentaje_pago: 50, estado: 'PENDIENTE' }, op);
  const e2 = await repo.crear('entregable_servicio', { contrato_id: k.contrato_id, numero: 2, nombre: 'Módulo', plazo_dias: 60, porcentaje_pago: 50, estado: 'PENDIENTE' }, op);
  await f.agregarActividad(id, { descripcion: 'Levantamiento', producto: 'Informe', dias_plan: 2, entregable_servicio_id: e1.entregable_servicio_id }, prof);
  await f.agregarActividad(id, { descripcion: 'Diagnóstico', dias_plan: 3, entregable_servicio_id: e1.entregable_servicio_id, subactividades: [{ texto: 'Revisión', dias: 1, producto: 'Acta' }, { texto: 'Informe', dias: 2, producto: 'Informe' }] }, prof);
  await f.agregarActividad(id, { descripcion: 'Desarrollo', producto: 'Módulo', dias_plan: 4, entregable_servicio_id: e2.entregable_servicio_id }, prof);
  await f.transicion(id, 'ENVIAR', '', prof);
  await f.transicion(id, 'APROBAR_JEFE', '', jefe);
  // el entregable 1 ya se presentó antes de aprobar el plan (proyecto registrado con el servicio iniciado)
  const inicio = String(it.vigencia.adenda_vigente.fecha_inicio).slice(0, 10);
  const presentado = [new Date(Date.parse(`${inicio}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10), hoy].sort()[0];
  await repo.actualizar('entregable_servicio', e1.entregable_servicio_id, { estado: 'PRESENTADO', fecha_presentacion: presentado }, op);

  const det = await f.transicion(id, 'APROBAR', '', admin);
  const acts = (await servicio.datos(true)).actividades.filter((a) => a.plan_id === det.plan.plan_id && a.activo !== 0);
  const h1 = acts.filter((a) => a.hito_numero === 1); const h2 = acts.filter((a) => a.hito_numero === 2);
  assert.ok(h1.length === 2 && h1.every((a) => a.estado === 'CONCLUIDA' && Number(a.avance) === 100 && a.cierre_entregable === 'REGULARIZACION' && String(a.fin_real).slice(0, 10) <= presentado), 'el hito 1 queda concluido a la fecha de presentación');
  assert.deepEqual(servicio.subsDe(h1.find((a) => a.descripcion === 'Diagnóstico')).map((s) => s.a), [100, 100], 'y sus subactividades al 100 %');
  assert.ok(h2.every((a) => a.estado !== 'CONCLUIDA' && !a.cierre_entregable), 'el hito 2 (entregable pendiente) sigue abierto');
  const bit = await repo.listarBitacora({ entidad: 'actividad', limite: 30 });
  assert.ok(bit.some((b) => b.origen === 'SISTEMA' && /Concluida por la presentación del Entregable 1 .*regularización/.test(b.motivo)));

  // el profesional no puede modificarlas; el Jefe de Proyecto sí puede reabrir una (y la marca se quita)
  const lev = h1.find((a) => a.descripcion === 'Levantamiento');
  const diag = h1.find((a) => a.descripcion === 'Diagnóstico');
  await rechaza(servicio.actualizarActividad(lev.actividad_id, { avance: 50, revision: lev.revision }, { ...prof, origen: 'UI' }), 403, /regularización/);
  await rechaza(servicio.actualizarSubactividad(diag.actividad_id, 0, 10, diag.revision, { ...prof, origen: 'UI' }), 403);
  await servicio.actualizarActividad(lev.actividad_id, { avance: 50, revision: lev.revision, cierre_entregable: 'REGULARIZACION' }, { ...jefe, origen: 'UI', motivo: 'Se reabre para corregir' });
  const reabierta = (await servicio.datos(true)).actividades.find((a) => a.actividad_id === lev.actividad_id);
  assert.deepEqual([reabierta.estado, reabierta.cierre_entregable], ['EN_CURSO', null], 'reabierta, sin la marca (que solo pone el sistema)');

  // caso normal: con el plan en seguimiento, presentar el entregable 2 concluye su actividad pendiente
  const ops = servicio.cierresPorPresentacion(await servicio.datos(true), id, e2, hoy);
  assert.deepEqual(ops.map((o) => [o.numero, o.cambios.cierre_entregable, o.cambios.fin_real]), [[h2[0].numero, 'PRESENTACION', hoy]]);
  assert.match(ops[0].motivo, /Concluida por la presentación del Entregable 2/);
  // la regularización no se repite sobre lo ya cerrado: solo vuelve a cerrar la que se reabrió
  assert.deepEqual((await servicio.regularizarPorEntregables(id, admin)).cerradas, [lev.numero]);

  // conformidad del entregable 1: lo que se reabrió se concluye ese día y, desde entonces, nadie modifica el hito
  let lev2 = (await servicio.datos(true)).actividades.find((a) => a.actividad_id === lev.actividad_id);
  await servicio.actualizarActividad(lev.actividad_id, { avance: 60, revision: lev2.revision }, { ...jefe, origen: 'UI', motivo: 'Se reabre otra vez' });
  const opsConf = servicio.cierresPorConformidad(await servicio.datos(true), id, e1, hoy);
  assert.deepEqual(opsConf.map((o) => [o.numero, o.cambios.estado, o.cambios.fin_real]), [[lev.numero, 'CONCLUIDA', hoy]], 'solo la que seguía abierta');
  assert.match(opsConf[0].motivo, /conformidad del Entregable 1/);
  lev2 = (await servicio.datos(true)).actividades.find((a) => a.actividad_id === lev.actividad_id);
  for (const o of opsConf) await repo.actualizar('actividad', o.actividad_id, o.cambios, { ...op, revision: o.revision, origen: 'SISTEMA', motivo: o.motivo });
  const e1v = (await servicio.datos(true)).entregables_servicio.find((x) => x.entregable_servicio_id === e1.entregable_servicio_id);
  await repo.actualizar('entregable_servicio', e1.entregable_servicio_id, { estado: 'CONFORME', fecha_conformidad: hoy, conformidad_ref: 'Informe 001' }, { ...op, revision: e1v.revision });
  const d2 = await servicio.datos(true);
  const diag2 = d2.actividades.find((a) => a.actividad_id === diag.actividad_id);
  assert.equal(servicio.conformidadDeActividad(d2, diag2).numero, 1);
  assert.equal(servicio.conformidadDeActividad(d2, d2.actividades.find((a) => a.actividad_id === h2[0].actividad_id)), null, 'el hito 2 sigue abierto');
  for (const quien of [jefe, admin]) await rechaza(servicio.actualizarActividad(diag2.actividad_id, { observacion: 'cambio', revision: diag2.revision }, { ...quien, origen: 'UI' }), 403, /conformidad/);
  await rechaza(servicio.actualizarSubactividad(diag2.actividad_id, 0, 10, diag2.revision, { ...jefe, origen: 'UI' }), 403, /conformidad/);
  await rechaza(servicio.anularActividad(diag2.actividad_id, { ...admin, origen: 'UI', motivo: 'Anular de prueba' }), 403, /conformidad/);
  const ficha = await servicio.detalleConsultor(id);
  assert.equal(ficha.actividades.find((a) => a.actividad_id === diag.actividad_id).cierre_conformidad.numero, 1, 'la ficha sabe que está cerrada');
  assert.equal(ficha.actividades.find((a) => a.actividad_id === h2[0].actividad_id).cierre_conformidad, null);
});

test('cierre por conformidad (puro): el entregable de la actividad por su vínculo o por su hito en la contratación del plan', () => {
  const { entregableDeActividad, cierreConformidad } = require('../server/hitos');
  const ents = [
    { entregable_servicio_id: 1, contrato_id: 10, numero: 1, estado: 'CONFORME', fecha_conformidad: '2026-11-20T00:00:00', conformidad_ref: 'Acta 1' },
    { entregable_servicio_id: 2, contrato_id: 10, numero: 2, estado: 'PRESENTADO' },
    { entregable_servicio_id: 3, contrato_id: 20, numero: 1, estado: 'PENDIENTE' }, // otra OS del mismo profesional
  ];
  assert.equal(entregableDeActividad({ entregable_servicio_id: 2 }, ents).entregable_servicio_id, 2);
  assert.equal(entregableDeActividad({ hito_numero: 1 }, ents, 10).entregable_servicio_id, 1, 'por el hito, en la contratación del plan');
  assert.equal(entregableDeActividad({ hito_numero: 1 }, ents).entregable_servicio_id, 3, 'sin contratación, la más reciente');
  assert.equal(entregableDeActividad({ hito_numero: 0 }, ents, 10), null, 'el HITO 0 no tiene entregable');
  assert.equal(entregableDeActividad({ hito_numero: null }, ents, 10), null);
  assert.deepEqual(cierreConformidad({ hito_numero: 1 }, ents, 10), { entregable_servicio_id: 1, numero: 1, fecha: '2026-11-20', ref: 'Acta 1' });
  assert.equal(cierreConformidad({ hito_numero: 2 }, ents, 10), null, 'presentado sin conformidad: aún se puede corregir');
  assert.equal(cierreConformidad({ hito_numero: 1, es_resumen: 1 }, ents, 10), null);
});

// Plan con la columna «Hito» (17/12/2026): en contrato con adendas no hay entregables registrados, pero el plan trae sus
// hitos (0 = plan de trabajo, 1…n = productos del TDR); se respetan en vez de dejarlos «sin hito»
test('columna «Hito» del Excel: se lee, se respeta sin entregables registrados y con entregables manda sobre los días', async () => {
  const { planDeTablas } = require('../server/documentos/plan');
  const { hitoDeDocumento } = require('../server/documentos/asistente-plan');
  const hojas = [{ nombre: 'Plan de trabajo', filas: [
    ['PLAN DE TRABAJO'],
    ['N.°', 'Hito', 'Nivel', 'Actividad', 'Producto / evidencia', 'Días hábiles'],
    ['1', 0, 'Actividad', 'Elaboración y presentación del plan de trabajo', 'Plan de trabajo', 2],
    ['2', 1, 'Actividad', 'Análisis funcional', 'Informe de análisis', 5],
    ['3', 'Hito 2', 'Actividad', 'Prototipos', 'Prototipos', 4],
    ['3.1', 2, 'Subactividad', 'Elaborar prototipos', 'Prototipos del visor', 2],
    ['3.2', 2, 'Subactividad', 'Aprobar prototipos', 'Acta', 2],
    ['4', '', 'Actividad', 'Sin hito en el documento', 'Algo', 3],
    ['', '', '', 'TOTAL', '', 14],
  ] }];
  const plan = planDeTablas(hojas);
  assert.deepEqual(plan.actividades.map((a) => a.entregable_numero), [0, 1, 2, undefined]);
  assert.equal(plan.actividades[2].subactividades.length, 2);
  assert.deepEqual(hitoDeDocumento(3, []), { hito_numero: 3, entregable_numero: 3, entregable_servicio_id: null }, 'sin entregables, el hito del documento se conserva');
  assert.deepEqual(hitoDeDocumento(3, [{ entregable_servicio_id: 9, numero: 1 }]).hito_numero, null, 'con entregables, un hito que no existe queda sin hito');

  // sin entregables (contrato con adendas): cada actividad queda en el hito que dice el documento y nada falta
  const p = componerPlan({ fuentes: [{ archivo: 'plan.xlsx', tipo: 'PLAN', plan }], entregables: [], periodo: { inicio: '2026-12-07', dias_habiles: 104 }, planTrabajo: { exigido: true, plazo_dias: 10 } });
  assert.deepEqual(p.actividades.map((a) => a.hito_numero), [0, 1, 2, null]);
  assert.deepEqual(p.actividades.slice(0, 3).map((a) => a.faltantes), [[], [], []]);
  // con entregables, el hito del documento manda (no se asigna por días ni se pide revisarlo)
  const ents = [1, 2].map((n) => ({ entregable_servicio_id: 20 + n, numero: n, nombre: `E${n}`, plazo_dias: n * 60 }));
  const q = componerPlan({ fuentes: [{ archivo: 'plan.xlsx', tipo: 'PLAN', plan: planDeTablas(hojas) }], entregables: ents, periodo: { inicio: '2026-12-07', dias_habiles: 104 } });
  const qd = (txt) => q.actividades.find((a) => a.descripcion === txt);
  assert.deepEqual(['Elaboración y presentación del plan de trabajo', 'Análisis funcional', 'Prototipos'].map((txt) => [qd(txt).hito_numero, qd(txt).entregable_servicio_id]), [[0, null], [1, 21], [2, 22]]);
  assert.ok(!qd('Análisis funcional').advertencias.some((w) => /por sus días/.test(w)));
  assert.ok(qd('Sin hito en el documento').advertencias.some((w) => /por sus días/.test(w)), 'la que el documento no dice, por sus días');

  // resumen por hito sin entregables: HITO 0, los del plan y las que no tienen hito aparte
  const r = resumenHitos([{ numero: '1', hito_numero: 0, dias_habiles: 2 }, { numero: '2', hito_numero: 1, dias_habiles: 5 }, { numero: '3', hito_numero: 3, dias_habiles: 4 }, { numero: '4', hito_numero: null, dias_habiles: 1 }], []);
  assert.deepEqual(r.map((h) => [h.numero, h.titulo, h.actividades]), [[0, 'HITO 0 - PLAN DE TRABAJO', 1], [1, 'HITO 1 - PRIMER ENTREGABLE', 1], [3, 'HITO 3 - TERCER ENTREGABLE', 1], [null, 'SIN HITO ASIGNADO', 1]]);
  assert.equal(resumenHitos([{ numero: '1', hito_numero: null, dias_habiles: 2 }], []).length, 0, 'GF2026 (sin hitos) no cambia');

  // registro: un profesional sin entregables (contrato con adendas) guarda el hito n que se le indica
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  const f = crearFormulacion({ servicio, repo, docs: crearActividadDocs({ dir: path.join(tmp, 'docs2') }), planesPdf: crearPlanesPdf({ dir: path.join(tmp, 'planes2') }) });
  const d = await servicio.datos(true);
  const conEnt = new Set(d.entregables_servicio.filter((e) => e.activo !== 0).map((e) => d.contratos.find((k) => k.contrato_id === e.contrato_id).consultor_id));
  const it = (await servicio.estado()).consultores.find((c) => c.vigencia.adenda_vigente && !conEnt.has(c.consultor.consultor_id));
  const id = it.consultor.consultor_id;
  const admin = { usuario: 'a@serfor.gob.pe', nombre: 'Administrador', rol: 'ADMIN' };
  await f.reiniciarPlanes('prueba');
  const x2 = await f.agregarActividad(id, { descripcion: 'Prototipos', producto: 'Prototipos', dias_plan: 2, hito_numero: 2 }, admin);
  assert.equal(x2.hito_numero, 2);
  const x0 = await f.agregarActividad(id, { descripcion: 'Elaboración del plan de trabajo', producto: 'Plan', dias_plan: 1, hito_numero: '0' }, admin);
  assert.equal(x0.hito_numero, 0);
  const det = await f.detalle(id, admin);
  assert.deepEqual(det.hitos.map((h) => h.numero), [0, 2]);
  assert.deepEqual(det.actividades.map((a) => a.hito_numero), [0, 2], 'ordenadas por hito');
  const prot = det.actividades.find((a) => a.hito_numero === 2);
  await f.modificarActividad(prot.actividad_id, { descripcion: 'Prototipos aprobados', revision: prot.revision }, admin);
  assert.equal((await f.detalle(id, admin)).actividades.find((a) => a.actividad_id === prot.actividad_id).hito_numero, 2, 'editar otra cosa conserva el hito');
});
