'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-asist-'));
process.env.MODO_DATOS = 'memoria';
process.env.ARCHIVO_DEMO = path.join(tmp, 'demo.json');
process.env.DOCUMENTOS_RAIZ = path.join(tmp, 'almacen');
const { crearRepositorio } = require('../server/datos');
const { crearServicio } = require('../server/servicio');
const { crearFormulacion } = require('../server/formulacion');
const { crearActividadDocs } = require('../server/actividad-docs');
const { crearPlanesPdf } = require('../server/planes-pdf');
const { leer } = require('../server/documentos/lector');
const { componerPlan, dictaminar, pedidos, ventanasEntregables } = require('../server/documentos/asistente-plan');

const rechaza = async (promesa, estado, patron) => {
  await assert.rejects(promesa, (e) => { assert.equal(e.estado, estado, e.message); if (patron) assert.match(e.message, patron); return true; });
};

test('asistente de formulación (puro): un plan elaborado manda sobre lo derivado del TDR; días estimados con el plazo del entregable', () => {
  const entregables = [{ entregable_servicio_id: 11, numero: 1, nombre: 'Diagnóstico', plazo_dias: 30 }, { entregable_servicio_id: 12, numero: 2, nombre: 'Módulo', plazo_dias: 60 }];
  const periodo = { inicio: '2026-09-01', dias_habiles: 80 };
  const v = ventanasEntregables(entregables, periodo.inicio);
  assert.deepEqual([v.get(1).desde, v.get(1).hasta, v.get(1).dias], ['2026-09-01', '2026-09-30', 22]);
  assert.deepEqual([v.get(2).desde, v.get(2).hasta, v.get(2).dias], ['2026-10-01', '2026-10-30', 22]);

  const derivado = { archivo: 'tdr.pdf', tipo: 'DERIVADO', plan: { actividades: [
    { descripcion: 'Levantar información', producto: 'Diagnóstico', dias: null, subactividades: [], advertencias: [], entregable_numero: 1 },
    { descripcion: 'Analizar arquitectura', producto: 'Diagnóstico', dias: null, subactividades: [], advertencias: [], entregable_numero: 1 },
    { descripcion: 'Desarrollar el módulo', producto: 'Módulo desplegado', dias: 10, subactividades: [], advertencias: [], entregable_numero: 2 },
  ] } };
  const p = componerPlan({ fuentes: [derivado], entregables, periodo });
  assert.equal(p.base, 'DERIVADO');
  assert.deepEqual(p.actividades.map((a) => a.dias), [11, 11, 10], 'los 22 días del entregable 1 se reparten entre sus dos actividades sin días');
  assert.deepEqual(p.actividades.map((a) => a.estimada), [true, true, false]);
  assert.deepEqual(p.actividades.map((a) => a.entregable_servicio_id), [11, 11, 12]);
  assert.match(p.actividades[0].advertencias[0], /HITO 1 - PRIMER ENTREGABLE \(22 días hábiles del 01\/09\/2026 al 30\/09\/2026\)/);
  assert.deepEqual(p.actividades.map((a) => a.hito_numero), [1, 1, 2], 'cada actividad en el hito de su entregable');

  const elaborado = { archivo: 'plan.xlsx', tipo: 'PLAN', plan: { actividades: [{ descripcion: 'Análisis', producto: 'Informe', dias: 5, subactividades: [], advertencias: [] }] } };
  const q = componerPlan({ fuentes: [derivado, elaborado], entregables, periodo });
  assert.equal(q.base, 'PLAN');
  assert.equal(q.actividades[0].origen, 'DOCUMENTO');

  assert.deepEqual(componerPlan({ fuentes: [] }).actividades, []);
  assert.equal(dictaminar([]), 'INSUFICIENTE');
  assert.equal(dictaminar([{ valida: true }, { valida: true }]), 'COMPLETO');
  assert.equal(dictaminar([{ valida: true }, { valida: false }]), 'PARCIAL');
  const sinDias = componerPlan({ fuentes: [{ archivo: 'x', tipo: 'PLAN', plan: { actividades: [{ descripcion: 'A', producto: '', dias: null, subactividades: [], advertencias: [] }] } }] });
  assert.deepEqual(sinDias.actividades[0].faltantes, ['dias', 'producto']);
  assert.deepEqual(pedidos({ actividades: sinDias.actividades, faltantesIA: ['Adjunte el TDR'], diasPeriodo: 10 }), ['Indique los días hábiles de 1 actividad', 'Indique el producto o evidencia verificable de 1 actividad', 'Adjunte el TDR']);
});

test('asistente de formulación: completo se genera, parcial pide lo faltante, insuficiente remite a la formulación manual', async () => {
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  let respuestaIA = null; let llamadaIA = null;
  const f = crearFormulacion({
    servicio, repo, docs: crearActividadDocs({ dir: path.join(tmp, 'docs') }), planesPdf: crearPlanesPdf({ dir: path.join(tmp, 'planes') }), dirOrigen: path.join(tmp, 'origen'),
    // los PDF de prueba se «leen» como texto; el resto, con el lector real
    leerDocumento: async (buf, nombre) => (/\.pdf$/i.test(nombre) ? { tipo: 'texto', texto: buf.toString('utf8') } : leer(buf, nombre)),
    extraerPlanConIA: async (a) => { llamadaIA = a; return { formulacion: respuestaIA } },
  });
  await f.reiniciarPlanes('prueba');
  const it = (await servicio.estado()).consultores.find((c) => c.vigencia.adenda_vigente);
  const id = it.consultor.consultor_id;
  const prof = { usuario: 'p@serfor.gob.pe', nombre: 'Profesional', rol: 'PROFESIONAL', consultor_id: id };
  const otro = { ...prof, consultor_id: id + 1000 };
  const nl = String.fromCharCode(10);

  const ctx = await f.asistenteContexto(id, prof);
  assert.equal(ctx.ia, true);
  assert.equal(ctx.existentes, 0);
  await rechaza(f.asistenteContexto(id, otro), 403);
  await rechaza(f.asistenteAnalizar(id, { usar_tdr: false }, prof), 400, /Suba al menos un documento/);
  await rechaza(f.asistenteSubir(id, { buffer: Buffer.from('x'), nombre: 'foto.jpg' }, prof), 400, /Formato no admitido/);

  // INSUFICIENTE: un Excel/CSV sin tabla de actividades y un PDF que la IA no puede convertir en plan
  respuestaIA = { base: 'NINGUNA', actividades: [], documentos: [{ archivo: 'oficio.pdf', tipo: 'OTRO' }], faltantes: ['Adjunte el TDR con sus actividades y entregables'], observaciones: 'El documento es un oficio.' };
  let s = await f.asistenteSubir(id, { buffer: Buffer.from(['Nombre;Cargo', 'Ana;Analista', ''].join(nl)), nombre: 'personal.csv' }, prof);
  s = await f.asistenteSubir(id, { buffer: Buffer.from('Oficio N.° 123-2026 remitido a la OTI sobre el servicio de desarrollo.'), nombre: 'oficio.pdf', sesion_id: s.sesion_id }, prof);
  assert.equal(s.archivos.length, 2);
  let r = await f.asistenteAnalizar(id, { sesion_id: s.sesion_id }, prof);
  assert.equal(r.dictamen, 'INSUFICIENTE');
  assert.deepEqual(r.faltantes, ['Adjunte el TDR con sus actividades y entregables']);
  assert.match(r.documentos.find((x) => x.archivo === 'personal.csv').nota, /tabla de actividades/);
  assert.equal(r.documentos.find((x) => x.archivo === 'oficio.pdf').tipo, 'OTRO');
  assert.equal(llamadaIA.modo, 'formular_plan');
  assert.match(llamadaIA.texto, /<<<DOCUMENTO «oficio\.pdf»/);
  assert.match(llamadaIA.contexto, /Periodo del plan/);

  // PARCIAL: lo derivado del TDR sin días ni producto en una actividad; se completa y se genera
  respuestaIA = { base: 'DERIVADO', documentos: [{ archivo: 'tdr.pdf', tipo: 'TDR' }], faltantes: ['Indique los días de la actividad 2'], actividades: [
    { descripcion: 'Levantar los requerimientos', producto: 'Documento de requerimientos', dias: 4 },
    { descripcion: 'Desarrollar el módulo de reportes' },
  ] };
  s = await f.asistenteSubir(id, { buffer: Buffer.from('TÉRMINOS DE REFERENCIA. Actividades: levantar requerimientos; desarrollar el módulo de reportes. Monto S/ 30 000,00'), nombre: 'tdr.pdf' }, prof);
  r = await f.asistenteAnalizar(id, { sesion_id: s.sesion_id }, prof);
  assert.equal(r.dictamen, 'PARCIAL');
  assert.equal(r.base, 'DERIVADO');
  assert.deepEqual(r.plan.actividades.map((a) => a.valida), [true, false]);
  assert.deepEqual(r.plan.actividades[1].faltantes, ['dias', 'producto']);
  assert.ok(r.faltantes.includes('Indique los días hábiles de 1 actividad'));
  assert.doesNotMatch(llamadaIA.texto, /30 000/, 'los importes no llegan al modelo');
  assert.equal((await f.detalle(id, prof)).actividades.length, 0, 'analizar no cambia nada');
  await rechaza(f.asistenteGenerar(id, { sesion_id: s.sesion_id, actividades: [] }, prof), 400);
  await rechaza(f.asistenteGenerar(id, { sesion_id: s.sesion_id, actividades: [{ descripcion: 'x', producto: 'y', dias: 2 }] }, otro), 403);
  const completadas = r.plan.actividades.map((a, i) => (i === 1 ? { ...a, dias: 6, producto: 'Módulo de reportes desplegado' } : a));
  let g = await f.asistenteGenerar(id, { sesion_id: s.sesion_id, actividades: completadas }, prof);
  assert.equal(g.creadas.length, 2);
  assert.equal(g.fallidas.length, 0);
  let det = await f.detalle(id, prof);
  assert.deepEqual(det.actividades.map((a) => a.dias_habiles), [4, 6]);
  assert.equal(det.plan.documento_origen, 'tdr.pdf');
  const bit = await repo.listarBitacora({ entidad: 'actividad', limite: 20 });
  assert.ok(bit.some((b) => b.origen === 'IA' && /Asistente de formulación/.test(b.motivo)), 'queda en la bitácora con origen IA');

  // COMPLETO: un plan elaborado en Excel/CSV, sin IA; se suma a lo que ya tiene el plan
  llamadaIA = null;
  const csv = Buffer.from(['N.°;Actividad;Producto / evidencia;Días', '1;Pruebas integrales;Acta de pruebas;3', '2;Pase a producción;Acta de pase;2', ''].join(nl));
  s = await f.asistenteSubir(id, { buffer: csv, nombre: 'plan.csv' }, prof);
  r = await f.asistenteAnalizar(id, { sesion_id: s.sesion_id }, prof);
  assert.equal(r.dictamen, 'COMPLETO');
  assert.equal(r.base, 'PLAN');
  assert.equal(r.existentes, 2);
  assert.equal(llamadaIA, null, 'una tabla no necesita al modelo');
  g = await f.asistenteGenerar(id, { sesion_id: s.sesion_id, actividades: r.plan.actividades }, prof);
  assert.equal(g.creadas.length, 2);
  det = await f.detalle(id, prof);
  assert.deepEqual(det.actividades.map((a) => a.numero), ['1', '2', '3', '4']);
  await rechaza(f.asistenteGenerar(id, { sesion_id: s.sesion_id, actividades: r.plan.actividades }, prof), 404, /venció/);

  // REEMPLAZAR: el plan ya tiene 4 actividades; el nuevo análisis las sustituye (baja lógica) si lo elegido cabe en el periodo
  s = await f.asistenteSubir(id, { buffer: csv, nombre: 'plan.csv' }, prof);
  r = await f.asistenteAnalizar(id, { sesion_id: s.sesion_id }, prof);
  assert.equal(r.existentes, 4);
  assert.ok(r.plan.actividades.every((a) => a.valida), 'lo ya registrado no invalida cada actividad: el tope se mide en la ventana');
  await rechaza(f.asistenteGenerar(id, { sesion_id: s.sesion_id, reemplazar: true, actividades: r.plan.actividades.map((a) => ({ ...a, dias: 99 })) }, prof), 400, /ajústelas/);
  assert.equal((await f.detalle(id, prof)).actividades.length, 4, 'si no cabe, no se retira nada');
  g = await f.asistenteGenerar(id, { sesion_id: s.sesion_id, reemplazar: true, actividades: r.plan.actividades }, prof);
  assert.deepEqual([g.reemplazadas, g.creadas.length, g.fallidas.length], [4, 2, 0]);
  det = await f.detalle(id, prof);
  assert.deepEqual(det.actividades.map((a) => [a.numero, a.descripcion]), [['1', 'Pruebas integrales'], ['2', 'Pase a producción']]);
  const bajas = await repo.listarBitacora({ entidad: 'actividad', limite: 50 });
  assert.ok(bajas.some((b) => /Reemplazada por el plan del Asistente/.test(b.motivo)), 'las reemplazadas quedan en la bitácora');
});

test('asistente de formulación (puro): la ventana del entregable descuenta feriados; no se piden fechas ni días ya resueltos', () => {
  const ents = [{ entregable_servicio_id: 1, numero: 1, nombre: 'E1', plazo_dias: 30 }];
  assert.equal(ventanasEntregables(ents, '2026-09-01').get(1).dias, 22);
  assert.equal(ventanasEntregables(ents, '2026-09-01', [{ fecha: '2026-09-15' }]).get(1).dias, 21, 'el feriado no cuenta');
  const listas = [{ descripcion: 'A', producto: 'P', dias: 3, subactividades: [], faltantes: [] }];
  assert.deepEqual(pedidos({ actividades: listas, faltantesIA: ['Confirme las fechas de inicio y fin', 'Indique los días hábiles de cada actividad', 'Adjunte el cronograma'] }), ['Adjunte el cronograma']);
});
