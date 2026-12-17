'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearCalendario, aDia, aFecha } = require('../server/motor/calendario');
const { recalcularPlan, evaluarVigencia } = require('../server/motor/recalculo');
const { construirEstado } = require('../server/motor/estado');
const semilla = require('../data/semilla.json');

const plan = { plan_id: 1, tipo_dias: 'CALENDARIO' };
const act = (id, ini, fin, extra = {}) => ({ actividad_id: id, plan_id: 1, numero: String(id), descripcion: `A${id}`, inicio_plan: ini, fin_plan: fin, avance: 0, estado: 'PENDIENTE', es_resumen: 0, ...extra });

test('calendario hábil salta fin de semana y feriados', () => {
  const cal = crearCalendario({ tipo: 'HABILES', feriados: ['2026-12-08', '2026-12-09'] });
  // vie 04/12 + 1 hábil = lun 07/12; + 2 hábiles = jue 10/12 (08 y 09 feriados)
  assert.equal(aFecha(cal.desplazar(aDia('2026-12-04'), 1)), '2026-12-07');
  assert.equal(aFecha(cal.desplazar(aDia('2026-12-04'), 2)), '2026-12-10');
  assert.equal(cal.duracion(aDia('2026-12-07'), aDia('2026-12-11')), 3);
});

test('sin cambios, el plan formulado se reproduce exactamente (corte antes del inicio)', () => {
  const r = recalcularPlan({
    plan, corte: '2026-11-01',
    actividades: [act(1, '2026-11-09', '2026-11-11'), act(2, '2026-11-11', '2026-11-13')],
    dependencias: [{ actividad_id: 2, predecesora_id: 1, desfase_dias: -1 }],
  });
  assert.equal(r.actividades[1].fin_probable, '2026-11-11');
  assert.equal(r.actividades[2].inicio_probable, '2026-11-11');
  assert.equal(r.actividades[2].fin_probable, '2026-11-13');
  assert.equal(r.fin_probable, '2026-11-13');
});

test('actividad sin iniciar con inicio vencido se reprograma desde el corte y arrastra a su sucesora', () => {
  const r = recalcularPlan({
    plan, corte: '2026-11-05',
    actividades: [act(1, '2026-11-01', '2026-11-03'), act(2, '2026-11-04', '2026-11-06')],
    dependencias: [{ actividad_id: 2, predecesora_id: 1, desfase_dias: 0 }],
  });
  assert.equal(r.actividades[1].inicio_probable, '2026-11-05');
  assert.equal(r.actividades[1].fin_probable, '2026-11-07');
  assert.equal(r.actividades[1].situacion, 'SIN_INICIAR_VENCIDA');
  assert.equal(r.actividades[2].inicio_probable, '2026-11-08');
  assert.equal(r.actividades[2].fin_probable, '2026-11-10');
  assert.equal(r.actividades[2].desvio_dias, 4);
  assert.equal(r.actividades[2].critica, true);
});

test('método por rendimiento: avance bajo alarga el faltante (SPI)', () => {
  // 10 días (01–10); al corte 05 se esperaba 50 %, hay 25 % -> SPI 0,5 -> faltan 7,5/0,5 = 15 días
  const base = { plan, corte: '2026-11-05', actividades: [act(1, '2026-11-01', '2026-11-10', { avance: 25, estado: 'EN_CURSO' })] };
  const rend = recalcularPlan({ ...base, metodo: 'RENDIMIENTO', spiMinimo: 0.4 });
  const lin = recalcularPlan({ ...base, metodo: 'LINEAL' });
  assert.equal(rend.actividades[1].fin_probable, '2026-11-20');
  assert.equal(lin.actividades[1].fin_probable, '2026-11-13');
  assert.equal(rend.actividades[1].situacion, 'ATRASADA');
});

test('actividad concluida usa su fin real y libera a la sucesora', () => {
  const r = recalcularPlan({
    plan, corte: '2026-11-05',
    actividades: [act(1, '2026-11-01', '2026-11-04', { estado: 'CONCLUIDA', avance: 100, fin_real: '2026-11-06' }), act(2, '2026-11-05', '2026-11-06')],
    dependencias: [{ actividad_id: 2, predecesora_id: 1, desfase_dias: 0 }],
  });
  assert.equal(r.actividades[1].fin_probable, '2026-11-06');
  assert.equal(r.actividades[2].inicio_probable, '2026-11-07');
});

test('las actividades de resumen toman fechas y avance de sus hijas', () => {
  const r = recalcularPlan({
    plan, corte: '2026-10-01',
    actividades: [act(10, '2026-11-01', '2026-11-20', { numero: '2', es_resumen: 1 }), act(11, '2026-11-01', '2026-11-10', { numero: '2.1' }), act(12, '2026-11-11', '2026-11-20', { numero: '2.2' })],
  });
  assert.equal(r.actividades[10].inicio_probable, '2026-11-01');
  assert.equal(r.actividades[10].fin_probable, '2026-11-20');
  assert.equal(r.numero_actividades, 2);
});

test('un ciclo de dependencias se rechaza', () => {
  assert.throws(() => recalcularPlan({
    plan, corte: '2026-11-01',
    actividades: [act(1, '2026-11-01', '2026-11-02'), act(2, '2026-11-03', '2026-11-04')],
    dependencias: [{ actividad_id: 2, predecesora_id: 1 }, { actividad_id: 1, predecesora_id: 2 }],
  }), /ciclo/);
});

test('vigencia: holgura negativa es ROJO y la adenda anunciada se informa como potencial', () => {
  const v = evaluarVigencia({
    corte: '2026-11-03',
    pronostico: { fin_probable: '2026-11-20' },
    adendas: [{ numero: 3, estado: 'FIRMADA', fecha_inicio: '2026-10-15', fecha_fin: '2026-11-13' }, { numero: 4, estado: 'ANUNCIADA', fecha_inicio: '2026-11-14', fecha_fin: '2026-12-31' }],
  });
  assert.equal(v.fin_vigencia, '2026-11-13');
  assert.equal(v.dias_restantes, 10);
  assert.equal(v.holgura_dias, -7);
  assert.equal(v.semaforo, 'ROJO');
  assert.equal(v.holgura_potencial_dias, 41);
});

test('semilla real: estado completo sin errores y alertas esperadas al 03/11/2026', () => {
  const e = construirEstado(JSON.parse(JSON.stringify(semilla)), { corte: '2026-11-03' });
  assert.equal(e.consultores.length, 11);
  const claves = new Set(e.alertas.filter((a) => a.codigo === 'VIGENCIA_POR_VENCER').map((a) => a.clave));
  for (const k of ['ERB', 'EVE', 'APA', 'CAC']) assert.ok(claves.has(k), `falta alerta de vigencia de ${k}`);
  assert.ok(e.alertas.some((a) => a.codigo === 'PLAN_POR_REGISTRAR' && a.clave === 'ASL'));
  assert.ok(e.alertas.some((a) => a.codigo === 'NUEVA_SIN_CONTROL_CAMBIO' && a.clave === 'PBQ'));
  assert.ok(e.alertas.some((a) => a.codigo === 'CONTROL_CAMBIO_PENDIENTE' && a.clave === 'EVE'));
  const pbq = e.consultores.find((c) => c.consultor.clave === 'PBQ');
  assert.equal(pbq.pronostico.fin_probable, '2026-12-31'); // plan intacto: inicia el 09/11
});

// ---------------------------------------------------------------- cobertura entre adendas (historial)
const { analizarCobertura } = require('../server/motor/cobertura');
const ad = (numero, inicio, fin, estado = 'CONCLUIDA', extra = {}) => ({ adenda_id: numero, contrato_id: 1, numero, fecha_inicio: inicio, fecha_fin: fin, estado, activo: 1, ...extra });

test('cobertura: adendas contiguas no tienen días sin cobertura', () => {
  const c = analizarCobertura([ad(1, '2026-05-13', '2026-08-10'), ad(2, '2026-08-11', '2026-11-08'), ad(3, '2026-11-09', '2026-12-31', 'FIRMADA')]);
  assert.deepEqual(c.tramos.map((t) => [t.anterior, t.siguiente, t.tipo, t.dias]), [[1, 2, 'CONTINUA', 0], [2, 3, 'CONTINUA', 0]]);
  assert.equal(c.dias_sin_cobertura, 0);
  assert.equal(c.consistente, true);
});

test('cobertura: los días entre el fin de una adenda y el inicio de la siguiente son días sin cobertura', () => {
  // la Adenda 1 termina el 10/08 y la 2 inicia el 20/08: sin cobertura del 11/08 al 19/08 = 9 días
  const c = analizarCobertura([ad(1, '2026-05-13', '2026-08-10'), ad(2, '2026-08-20', '2026-11-08')]);
  assert.equal(c.brechas.length, 1);
  assert.deepEqual({ ...c.brechas[0] }, { anterior: 1, siguiente: 2, tipo: 'BRECHA', dias: 9, desde: '2026-08-11', hasta: '2026-08-19' });
  assert.equal(c.dias_sin_cobertura, 9);
  // un solo día de diferencia ya cuenta
  assert.equal(analizarCobertura([ad(1, '2026-05-01', '2026-05-31'), ad(2, '2026-06-02', '2026-06-30')]).brechas[0].dias, 1);
});

test('cobertura: vigencias superpuestas se marcan como inconsistencia, no como brecha', () => {
  const c = analizarCobertura([ad(1, '2026-05-13', '2026-08-10'), ad(2, '2026-08-05', '2026-11-08')]);
  assert.equal(c.brechas.length, 0);
  assert.equal(c.superposiciones.length, 1);
  assert.deepEqual({ ...c.superposiciones[0] }, { anterior: 1, siguiente: 2, tipo: 'SUPERPOSICION', dias: 6, desde: '2026-08-05', hasta: '2026-08-10' });
  assert.equal(c.consistente, false);
  assert.equal(c.dias_sin_cobertura, 0);
});

test('cobertura: una adenda larga que se superpone con una posterior no consecutiva también se detecta', () => {
  const c = analizarCobertura([ad(1, '2026-01-01', '2026-12-31'), ad(2, '2026-02-01', '2026-02-28'), ad(3, '2026-03-01', '2026-03-31')]);
  assert.deepEqual(c.superposiciones.map((t) => [t.anterior, t.siguiente]), [[1, 2], [1, 3]]);
});

test('cobertura: ignora adendas anuladas, anunciadas, en trámite e inactivas, y no depende del orden de llegada', () => {
  const c = analizarCobertura([
    ad(4, '2027-01-01', '2027-03-31', 'ANUNCIADA'), ad(5, '2027-02-01', '2027-02-10', 'EN_TRAMITE'), ad(6, '2026-09-01', '2026-09-05', 'ANULADA'),
    ad(7, '2026-09-10', '2026-09-20', 'CONCLUIDA', { activo: 0 }),
    ad(2, '2026-08-11', '2026-11-08'), ad(1, '2026-05-13', '2026-08-10'),
  ]);
  assert.deepEqual(c.tramos.map((t) => [t.anterior, t.siguiente, t.tipo]), [[1, 2, 'CONTINUA']]);
  assert.deepEqual(analizarCobertura([]).tramos, []);
  assert.equal(analizarCobertura([ad(1, '2026-05-13', '2026-08-10')]).consistente, true);
});

test('la semilla con el historial: 34 adendas, 19 concluidas y sin días sin cobertura ni superposiciones', () => {
  assert.equal(semilla.adendas.length, 34);
  const concl = semilla.adendas.filter((a) => a.estado === 'CONCLUIDA');
  assert.equal(concl.length, 19);
  assert.ok(concl.every((a) => a.plazo_dias === aDia(a.fecha_fin) - aDia(a.fecha_inicio) + 1), 'plazo_dias coincide con las fechas');
  const e = construirEstado(semilla, { corte: '2026-11-04' });
  assert.ok(e.consultores.every((it) => it.cobertura.dias_sin_cobertura === 0 && it.cobertura.consistente));
  assert.ok(!e.alertas.some((a) => /^ADENDAS_/.test(a.codigo)));
  // Montalbán (contrato 123): Adenda 01 (hasta 30/10) y Adenda 02 firmada (desde 31/10)
  const ymf = e.consultores.find((it) => it.consultor.clave === 'YMF');
  assert.deepEqual(ymf.cobertura.tramos.map((t) => [t.anterior, t.siguiente, t.tipo]), [[1, 2, 'CONTINUA']]);
});

test('el historial concluido no cambia la vigencia: sigue siendo el fin de la última adenda FIRMADA', () => {
  const e = construirEstado(semilla, { corte: '2026-11-04' });
  const erb = e.consultores.find((it) => it.consultor.clave === 'ERB');
  assert.equal(erb.vigencia.adenda_vigente.numero, 3);
  assert.equal(erb.vigencia.adenda_vigente.estado, 'FIRMADA');
  assert.equal(erb.vigencia.adenda_siguiente.numero, 4);
  assert.equal(erb.vigencia.fin_vigencia, '2026-11-13');
  const copia = JSON.parse(JSON.stringify(semilla));
  copia.adendas = copia.adendas.filter((a) => a.estado !== 'CONCLUIDA');
  const sin = construirEstado(copia, { corte: '2026-11-04' }).consultores.find((it) => it.consultor.clave === 'ERB');
  assert.deepEqual(sin.vigencia, erb.vigencia);
});

test('alertas: los días sin cobertura generan una alerta ALTA y la superposición una alerta MEDIA en la ficha', () => {
  const copia = JSON.parse(JSON.stringify(semilla));
  const k = (clave) => copia.contratos.find((c) => c.consultor_id === copia.consultores.find((x) => x.clave === clave).consultor_id).contrato_id;
  // ASL: la Adenda 02 (11/08–08/11) pasa a terminar el 31/10 → 8 días sin cobertura (01/11–08/11)
  copia.adendas.find((a) => a.contrato_id === k('ASL') && a.numero === 2).fecha_fin = '2026-10-31';
  // EBS: la Adenda 02 pasa a comenzar el 01/08 → se superpone 10 días con la 01 (hasta el 10/08)
  copia.adendas.find((a) => a.contrato_id === k('EBS') && a.numero === 2).fecha_inicio = '2026-08-01';
  const e = construirEstado(copia, { corte: '2026-11-04' });
  const brecha = e.alertas.find((a) => a.codigo === 'ADENDAS_SIN_COBERTURA');
  assert.equal(brecha.clave, 'ASL');
  assert.equal(brecha.prioridad, 'ALTA');
  assert.match(brecha.titulo, /8 día\(s\) sin cobertura entre las Adendas N\.° 2 y N\.° 3/);
  assert.match(brecha.detalle, /01\/11\/2026 al 08\/11\/2026/);
  const sup = e.alertas.find((a) => a.codigo === 'ADENDAS_SUPERPUESTAS');
  assert.equal(sup.clave, 'EBS');
  assert.equal(sup.prioridad, 'MEDIA');
  assert.match(sup.titulo, /Inconsistencia/);
});

// ---------------------------------------------------------------- indicadores de Seguimiento Actividades
test('indicadores: días de atraso, actividades sin inicio y planes aprobados', () => {
  const corte = '2026-11-04';
  const hoy = aDia(corte);
  const hojas = semilla.actividades.filter((a) => !a.es_resumen && a.estado !== 'ANULADA');
  const esperadoDias = hojas.filter((a) => a.estado !== 'CONCLUIDA' && Number(a.avance) < 100 && aDia(a.fin_plan) < hoy).reduce((s, a) => s + (hoy - aDia(a.fin_plan)), 0);
  const esperadoSin = hojas.filter((a) => a.estado !== 'CONCLUIDA' && (a.estado === 'PENDIENTE' || Number(a.avance) === 0)).length;
  const k = construirEstado(semilla, { corte }).indicadores;
  assert.equal(k.dias_atraso, esperadoDias);
  assert.equal(k.actividades_sin_inicio, esperadoSin);
  assert.ok(k.dias_atraso > 0 && k.actividades_vencidas > 0);
  assert.equal(k.planes_aprobados, 0, 'ningún plan está aprobado todavía');

  // concluir una actividad vencida resta exactamente sus días; con avance deja de ser «sin inicio»
  const copia = JSON.parse(JSON.stringify(semilla));
  const vencida = copia.actividades.find((a) => !a.es_resumen && a.estado === 'PENDIENTE' && Number(a.avance) === 0 && aDia(a.fin_plan) < hoy);
  const dias = hoy - aDia(vencida.fin_plan);
  vencida.estado = 'CONCLUIDA'; vencida.avance = 100;
  const k2 = construirEstado(copia, { corte }).indicadores;
  assert.equal(k2.dias_atraso, esperadoDias - dias);
  assert.equal(k2.actividades_sin_inicio, esperadoSin - 1);
  assert.equal(k2.actividades_vencidas, k.actividades_vencidas - 1);

  // las actividades anuladas y los resúmenes no cuentan
  const c3 = JSON.parse(JSON.stringify(semilla));
  c3.actividades.filter((a) => !a.es_resumen).forEach((a) => { a.estado = 'ANULADA'; });
  const k3 = construirEstado(c3, { corte }).indicadores;
  assert.equal(k3.dias_atraso, 0);
  assert.equal(k3.actividades_sin_inicio, 0);

  // planes aprobados
  const c4 = JSON.parse(JSON.stringify(semilla));
  c4.planes[0].estado = 'APROBADO'; c4.planes[1].estado = 'APROBADO';
  assert.equal(construirEstado(c4, { corte }).indicadores.planes_aprobados, 2);
});

// ------------------------------------------------------------------ Orden de Servicio: plazos y entregables (Etapa 2)
const { calcularPlazosContratacion, validarEntregables } = require('../server/motor/plazos');
const { evaluarEntregable, peorSemaforo } = require('../server/motor/entregables');

test('R-OS1/R-OS2/R-OS3: el plazo corre desde el día siguiente de la notificación, en días calendario', () => {
  const r = calcularPlazosContratacion({ fecha_notificacion: '2026-11-24', plazo_dias: 60, entregables: [{ nombre: 'Plan de trabajo', plazo_dias: 30 }, { nombre: 'Informe final', plazo_dias: 60 }] });
  assert.equal(r.inicio, '2026-11-25');
  assert.equal(r.fin, '2027-01-23');
  assert.deepEqual(r.entregables.map((e) => e.fecha_limite), ['2026-12-24', '2027-01-23']);
  assert.deepEqual(r.advertencias, []);
  // notificada un viernes víspera de feriado: el inicio es igual el sábado (días calendario, D5)
  const v = calcularPlazosContratacion({ fecha_notificacion: '2026-12-04', plazo_dias: 10, entregables: [{ nombre: 'Único', plazo_dias: 10 }] });
  assert.equal(v.inicio, '2026-12-05');
  assert.equal(v.fin, '2026-12-14');
  // fin de mes, cambio de año y año bisiesto
  assert.equal(calcularPlazosContratacion({ fecha_notificacion: '2027-12-31', plazo_dias: 1, entregables: [{ nombre: 'Único', plazo_dias: 1 }] }).fin, '2028-01-01');
  assert.equal(calcularPlazosContratacion({ fecha_notificacion: '2028-02-28', plazo_dias: 1, entregables: [{ nombre: 'Único', plazo_dias: 1 }] }).fin, '2028-02-29');
  assert.equal(calcularPlazosContratacion({ fecha_notificacion: '2027-01-31', plazo_dias: 30, entregables: [{ nombre: 'Único', plazo_dias: 30 }] }).fin, '2027-03-02');
});

test('entregables: errores que bloquean y advertencias que no', () => {
  const v = (plazo, ents) => validarEntregables({ plazo_dias: plazo, entregables: ents });
  assert.match(v(0, [{ nombre: 'Informe', plazo_dias: 1 }]).errores.join(), /entre 1 y/);
  assert.match(v(30, []).errores.join(), /al menos un entregable/);
  assert.match(v(30, [{ nombre: 'Informe', plazo_dias: 40 }]).errores.join(), /supera el plazo/);
  assert.match(v(60, [{ nombre: 'Uno', plazo_dias: 30 }, { nombre: 'Dos', plazo_dias: 30 }]).errores.join(), /mayor que el del entregable anterior/);
  assert.match(v(60, [{ nombre: 'Uno', plazo_dias: 30, porcentaje_pago: 70 }, { nombre: 'Dos', plazo_dias: 60, porcentaje_pago: 40 }]).errores.join(), /más de 100/);
  assert.match(v(60, [{ nombre: 'X', plazo_dias: 60 }]).errores.join(), /nombre/);
  const ok = v(60, [{ nombre: 'Uno', plazo_dias: 30, porcentaje_pago: 40 }, { nombre: 'Dos', plazo_dias: 50, porcentaje_pago: 40 }]);
  assert.deepEqual(ok.errores, []);
  assert.equal(ok.advertencias.length, 2, 'el último no vence al final y los porcentajes no suman 100');
  assert.throws(() => calcularPlazosContratacion({ fecha_notificacion: '24/11/2026', plazo_dias: 30, entregables: [{ nombre: 'Uno', plazo_dias: 30 }] }), /AAAA-MM-DD/);
});

test('R-OS5: semáforo del entregable', () => {
  const e = (extra) => ({ entregable_servicio_id: 1, numero: 1, nombre: 'Informe', estado: 'PENDIENTE', fecha_limite: '2026-12-24', ...extra });
  const corte = '2026-12-01';
  assert.equal(evaluarEntregable(e({ fecha_limite: null }), { corte }).semaforo, 'GRIS', 'sin notificación no hay fecha');
  assert.equal(evaluarEntregable(e(), { corte, umbral: 7 }).semaforo, 'VERDE');
  const amb = evaluarEntregable(e(), { corte: '2026-12-20', umbral: 7 });
  assert.equal(amb.semaforo, 'AMBAR'); assert.equal(amb.dias_para_vencer, 4);
  const venc = evaluarEntregable(e(), { corte: '2026-12-27' });
  assert.equal(venc.semaforo, 'ROJO'); assert.equal(venc.vencido, true); assert.equal(venc.dias_atraso, 3);
  const riesgo = evaluarEntregable(e(), { corte, finProbable: '2026-12-30' });
  assert.equal(riesgo.semaforo, 'ROJO'); assert.equal(riesgo.holgura_dias, -6);
  assert.equal(evaluarEntregable(e(), { corte, umbral: 7, finProbable: '2026-12-20' }).semaforo, 'AMBAR', 'holgura menor que el umbral');
  assert.equal(evaluarEntregable(e({ estado: 'PRESENTADO', fecha_presentacion: '2026-12-26' }), { corte: '2026-12-27' }).semaforo, 'AZUL');
  assert.equal(evaluarEntregable(e({ estado: 'PRESENTADO', fecha_presentacion: '2026-12-26' }), { corte: '2026-12-27' }).dias_atraso, 2, 'presentado con 2 días de atraso');
  assert.equal(evaluarEntregable(e({ estado: 'OBSERVADO', fecha_limite_subsanacion: '2026-12-05' }), { corte: '2026-12-06' }).semaforo, 'ROJO');
  assert.equal(evaluarEntregable(e({ estado: 'CONFORME' }), { corte: '2027-02-01' }).semaforo, 'GRIS');
  assert.equal(peorSemaforo([{ semaforo: 'VERDE' }, { semaforo: 'AMBAR' }, { semaforo: 'GRIS' }]), 'AMBAR');
  assert.equal(peorSemaforo([]), 'GRIS');
});

// ------------------------------------------------------------------ alertas de la Orden de Servicio y tablero general (Etapas 2–5)
const { construirPortafolio } = require('../server/motor/portafolio');

/** Proyecto de modalidad OS con un profesional, una OS notificada el 01/11/2026 (60 días) y sus entregables. */
function datosOS({ contrato = {}, entregables = [], ultimo_parte = null, consultor = {} } = {}) {
  const k = { contrato_id: 1, consultor_id: 1, numero: 'OS-001', tipo_documento: 'ORDEN_SERVICIO', estado_contratacion: 'EN_EJECUCION', fecha_registro: '2026-10-25', fecha_notificacion: '2026-11-01', fecha_inicio: '2026-11-02', fecha_fin: '2026-12-31', plazo_dias: 60, monto: 20000, activo: 1, ...contrato };
  return {
    proyectos: [{ proyecto_id: 1, codigo: 'PRY-2026-001', nombre: 'Proyecto OS', modalidad: 'ORDEN_SERVICIO', con_orden_servicio: 1, con_profesionales: 1, con_adendas: 0, estado: 'EN_EJECUCION', activo: 1 }],
    consultores: [{ consultor_id: 1, proyecto_id: 1, clave: 'ABC', nombres: 'Ana Belén Cruz', estado: 'ACTIVO', activo: 1, ...consultor }],
    contratos: [k],
    adendas: k.fecha_inicio ? [{ adenda_id: 1, contrato_id: 1, numero: 1, tipo_periodo: 'ORIGINAL', estado: 'FIRMADA', fecha_inicio: k.fecha_inicio, fecha_fin: '2026-12-31', plazo_dias: 60, activo: 1 }] : [],
    entregables_servicio: entregables.map((e, i) => ({ entregable_servicio_id: i + 1, contrato_id: 1, numero: i + 1, nombre: `Entregable ${i + 1}`, plazo_dias: 30 * (i + 1), estado: 'PENDIENTE', activo: 1, ...e })),
    ultimos_partes: ultimo_parte ? [{ consultor_id: 1, ultimo: ultimo_parte }] : [],
    planes: [], actividades: [], dependencias: [], linea_base: [], controles_cambio: [], feriados: [], parametros: [],
  };
}
const codigos = (e) => e.alertas.map((a) => a.codigo);

test('alertas de entregables: vencido, subsanación vencida, conformidad fuera de plazo y por vencer', () => {
  const d = datosOS({ ultimo_parte: '2026-12-10', entregables: [
    { fecha_limite: '2026-12-01' }, // vencido sin presentar
    { estado: 'OBSERVADO', fecha_limite: '2026-12-15', fecha_observacion: '2026-12-01', fecha_limite_subsanacion: '2026-12-06' }, // subsanación vencida
    { estado: 'PRESENTADO', fecha_limite: '2026-12-20', fecha_presentacion: '2026-12-01' }, // 9 días sin conformidad (plazo 7)
    { fecha_limite: '2026-12-15' }, // vence en 5 días
  ] });
  const e = construirEstado(d, { corte: '2026-12-10' });
  const c = codigos(e);
  for (const x of ['ENTREGABLE_VENCIDO', 'SUBSANACION_VENCIDA', 'CONFORMIDAD_FUERA_DE_PLAZO', 'ENTREGABLE_POR_VENCER']) assert.ok(c.includes(x), `falta ${x}`);
  assert.equal(e.alertas.find((a) => a.codigo === 'SUBSANACION_VENCIDA').prioridad, 'ALTA');
  assert.equal(e.alertas.find((a) => a.codigo === 'ENTREGABLE_POR_VENCER').prioridad, 'MEDIA');
  assert.equal(e.entregables.revision_vencida, 1);
});

test('alerta ENTREGABLE_EN_RIESGO: las actividades del plan terminarían después de la fecha límite', () => {
  const d = datosOS({ ultimo_parte: '2026-11-20', entregables: [{ fecha_limite: '2026-12-01' }] });
  d.planes = [{ plan_id: 1, consultor_id: 1, estado: 'APROBADO', tipo_dias: 'CALENDARIO', activo: 1 }];
  d.actividades = [act(1, '2026-11-02', '2026-12-10', { entregable_servicio_id: 1 })];
  const e = construirEstado(d, { corte: '2026-11-20' });
  const a = e.alertas.find((x) => x.codigo === 'ENTREGABLE_EN_RIESGO');
  assert.ok(a, 'el entregable vence el 01/12 y su actividad termina el 10/12');
  assert.equal(a.prioridad, 'ALTA');
});

test('alertas OS_SIN_NOTIFICAR y SIN_PARTE_DIARIO', () => {
  const borrador = datosOS({ contrato: { estado_contratacion: 'REGISTRADA', fecha_registro: '2026-11-01', fecha_notificacion: null, fecha_inicio: null, fecha_fin: null } });
  assert.ok(codigos(construirEstado(borrador, { corte: '2026-11-06' })).includes('OS_SIN_NOTIFICAR'), '5 días sin notificar (umbral 5)');
  assert.ok(!codigos(construirEstado(borrador, { corte: '2026-11-05' })).includes('OS_SIN_NOTIFICAR'));
  // inicio lun 02/11; sin partes: al jue 05/11 van 4 días hábiles (> 3)
  assert.ok(codigos(construirEstado(datosOS(), { corte: '2026-11-05' })).includes('SIN_PARTE_DIARIO'));
  assert.ok(!codigos(construirEstado(datosOS(), { corte: '2026-11-04' })).includes('SIN_PARTE_DIARIO'));
  assert.ok(!codigos(construirEstado(datosOS({ ultimo_parte: '2026-11-04' }), { corte: '2026-11-05' })).includes('SIN_PARTE_DIARIO'));
});

test('una OS culminada o resuelta no genera alertas de vencimiento de la vigencia', () => {
  const corte = '2026-12-25'; // la vigencia termina el 31/12: vence en 6 días
  assert.ok(codigos(construirEstado(datosOS({ ultimo_parte: corte }), { corte })).includes('VIGENCIA_POR_VENCER'));
  for (const estado of ['CULMINADA', 'RESUELTA']) {
    const d = datosOS({ contrato: { estado_contratacion: estado, fecha_culminacion: '2026-12-20' }, consultor: { estado: 'CULMINADO' } });
    for (const c of ['2026-12-25', '2027-01-15']) {
      const cs = codigos(construirEstado(d, { corte: c }));
      assert.ok(!cs.includes('VIGENCIA_POR_VENCER') && !cs.includes('VIGENCIA_VENCIDA'), `${estado} al ${c}`);
    }
  }
});

test('tablero general: avance por % de pago, semáforo, próximo entregable y monto', () => {
  const d = datosOS({ ultimo_parte: '2026-12-01', entregables: [
    { estado: 'CONFORME', fecha_limite: '2026-12-01', porcentaje_pago: 40 },
    { fecha_limite: '2026-12-31', porcentaje_pago: 60 },
  ] });
  const e = construirEstado(d, { corte: '2026-12-02' });
  const r = construirPortafolio(d, e, { equipos: { 1: [{ nombre: 'Jefe Uno', es_responsable: 1 }] } });
  const p = r.proyectos[0];
  assert.equal(p.avance, 40, 'el entregable conforme pesa su 40 %');
  assert.equal(p.responsable, 'Jefe Uno');
  assert.equal(p.proximo_entregable.numero, 2);
  assert.equal(p.monto_comprometido, 20000);
  assert.equal(p.monto_conforme, 8000);
  assert.equal(p.semaforo, 'VERDE');
  assert.equal(r.resumen.en_curso, 1);
  assert.equal(r.resumen.os_en_ejecucion, 1);
});

test('tablero general: lo presentado a tiempo no figura como vencido; la conformidad tardía es del equipo', () => {
  const d = datosOS({ ultimo_parte: '2026-12-01', entregables: [
    { estado: 'PRESENTADO', fecha_limite: '2026-09-24', fecha_presentacion: '2026-09-23', porcentaje_pago: 25 },
    { estado: 'PRESENTADO', fecha_limite: '2026-10-24', fecha_presentacion: '2026-10-23', porcentaje_pago: 25 },
    { estado: 'OBSERVADO', fecha_limite: '2026-11-23', fecha_presentacion: '2026-11-20', fecha_limite_subsanacion: '2026-12-05', porcentaje_pago: 25 },
    { fecha_limite: '2026-12-23', porcentaje_pago: 25 },
  ] });
  const p = construirPortafolio(d, construirEstado(d, { corte: '2026-12-02' })).proyectos[0];
  assert.equal(p.entregables.vencidos, 0);
  assert.deepEqual([p.proximo_entregable.numero, p.proximo_entregable.subsanacion, p.proximo_entregable.fecha_limite, p.proximo_entregable.dias], [3, true, '2026-12-05', 3], 'lo que le toca: subsanar el observado');
  const cp = p.conformidad_pendiente;
  assert.deepEqual([cp.cantidad, cp.vencidas, cp.numero, cp.fecha_presentacion, cp.vencida], [2, 2, 1, '2026-09-23', true], 'conformidades fuera de plazo: tarea del equipo');
  assert.ok(cp.dias_en_revision > 60);
  // sin observados, el próximo es el pendiente por presentar
  const d2 = datosOS({ ultimo_parte: '2026-12-01', entregables: [
    { estado: 'PRESENTADO', fecha_limite: '2026-09-24', fecha_presentacion: '2026-09-23', porcentaje_pago: 50 },
    { fecha_limite: '2026-12-23', porcentaje_pago: 50 },
  ] });
  const p2 = construirPortafolio(d2, construirEstado(d2, { corte: '2026-12-02' })).proyectos[0];
  assert.deepEqual([p2.proximo_entregable.numero, p2.proximo_entregable.subsanacion, p2.proximo_entregable.dias], [2, false, 21]);
});

test('tablero general: avance promedio, días al próximo entregable y ciclo de la OS', () => {
  const d = datosOS({ ultimo_parte: '2026-12-01', entregables: [
    { estado: 'CONFORME', fecha_limite: '2026-12-01', porcentaje_pago: 40 },
    { estado: 'PRESENTADO', fecha_limite: '2026-12-10', porcentaje_pago: 30 },
    { fecha_limite: '2026-12-31', porcentaje_pago: 30 },
  ] });
  const r = construirPortafolio(d, construirEstado(d, { corte: '2026-12-02' }));
  const p = r.proyectos[0];
  assert.equal(p.proximo_entregable.numero, 3, 'el presentado ya no le toca al profesional: el próximo es el siguiente por presentar');
  assert.equal(p.proximo_entregable.dias, 29, 'del 02/12 al 31/12');
  assert.deepEqual([p.conformidad_pendiente.cantidad, p.conformidad_pendiente.numero, p.conformidad_pendiente.vencida], [1, 2, false], 'el presentado espera la conformidad del equipo');
  assert.deepEqual([p.entregables.conformes, p.entregables.en_revision, p.entregables.observados], [1, 1, 0]);
  const s = r.resumen;
  assert.equal(s.avance_promedio, p.avance, 'un solo proyecto con avance');
  assert.deepEqual([s.entregables_conformes, s.entregables_en_revision, s.entregables_pendientes, s.os_culminadas], [1, 1, 2, 0]);
  assert.equal(s.semaforo.GRIS, 0);
  // vencido sin presentar: días negativos
  const v = construirPortafolio(d, construirEstado(d, { corte: '2027-01-02' })).proyectos[0];
  assert.equal(v.proximo_entregable.dias, -2);
  // sin proyectos con avance calculado: promedio nulo
  assert.equal(construirPortafolio({ ...d, proyectos: [], consultores: [] }, construirEstado(d, { corte: '2026-12-02' })).resumen.avance_promedio, null);
});

test('construirEstado: `proyectos` limita el estado a los proyectos visibles (Jefe de Proyecto, 17/12/2026)', () => {
  const datos = JSON.parse(JSON.stringify(semilla));
  const pid = datos.consultores[0].proyecto_id;
  const otro = { ...datos.consultores[0], consultor_id: 99901, clave: 'ZZZ', nombres: 'Profesional de otro proyecto', proyecto_id: 99999 };
  datos.consultores.push(otro);
  const todos = construirEstado(datos, { corte: '2026-11-04' });
  assert.ok(todos.consultores.some((it) => it.consultor.consultor_id === 99901), 'sin filtro: todos (Director OTI)');
  const suyos = construirEstado(datos, { corte: '2026-11-04', proyectos: [pid] });
  assert.ok(suyos.consultores.length > 0 && suyos.consultores.every((it) => it.consultor.proyecto_id === pid));
  assert.ok(!suyos.alertas.some((a) => a.consultor_id === 99901), 'ni sus alertas');
  assert.equal(construirEstado(datos, { corte: '2026-11-04', proyectos: [] }).consultores.length, 0, 'sin proyectos designados no ve ninguno');
});
