'use strict';
/**
 * Líneas base registradas (db/26, decisión del 14/12/2026): solo el Director OTI las registra; registrarlas no crea un
 * proyecto; cada actividad indica su año (planificación a futuro); al registrar un proyecto se toma toda o parte de una
 * o más líneas base (el asistente propone lo útil; sin IA, por coincidencia de palabras) y el proyecto trabaja sobre
 * su copia.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-lbr-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.lbr@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveRegistroLb2026', ANTHROPIC_API_KEY: '', FECHA_CORTE_PRUEBA: '1',
});
const { crearApp } = require('../server/server');
const { anioDeTexto, anioSugerido, siguienteCodigo, prepararIncorporacion, seleccionSinIA, requerimientosDe } = require('../server/linea-base-registro');

test('línea base registrada (puras): año del documento, año de lo trasladado, código y propuesta sin IA', () => {
  assert.equal(anioDeTexto('Línea base Gestiona Forestal 2027 v.05'), 2027);
  assert.equal(anioDeTexto('CONSOLIDADO 2026 - 041226'.replace(/\s*-\s*\d{6}$/, '')), 2026);
  assert.equal(anioDeTexto('sin año'), null);
  assert.equal(anioSugerido({ situacion_lb: 'EN_DESARROLLO' }, 2026), 2026);
  assert.equal(anioSugerido({ situacion_lb: 'TRASLADADO', estado_revision: 'Para el 2028' }, 2026), 2028, 'el año que dice su estado');
  assert.equal(anioSugerido({ situacion_lb: 'TRASLADADO', estado_desarrollo: 'No se llegó' }, 2026, 2026), 2027, 'lo que no se llegó a hacer en el año en curso va al siguiente');
  assert.equal(anioSugerido({ situacion_lb: 'TRASLADADO', estado_revision: 'Reprogramado para 2027' }, 2027, 2026), 2027, 'en la línea base 2027, lo reprogramado para 2027 es de 2027');
  assert.equal(anioSugerido({ situacion_lb: 'TRASLADADO', estado_revision: 'No se llegó a completar (retomar)' }, 2027, 2026), 2027, 'la planificación de un año futuro: sin año nombrado, ese mismo año');
  assert.equal(anioSugerido({ situacion_lb: 'TRASLADADO', anio: 2026 }, 2026), 2026, 'lo que el Director indicó manda');
  assert.equal(siguienteCodigo([{ codigo: 'LB-2027-001' }, { codigo: 'LB-2027-004' }, { codigo: 'LB-2026-009' }], 2027), 'LB-2027-005');
  assert.equal(siguienteCodigo([], 2028), 'LB-2028-001');
  // las dadas de baja también cuentan: su código sigue en la base (único) y no se repite
  assert.equal(siguienteCodigo([{ codigo: 'LB-2026-001' }, { codigo: 'LB-2026-002', activo: 0 }], 2026), 'LB-2026-003');

  const reg = [
    { entregable_id: 1, linea_base_id: 1, requerimiento_grupo: 1, requerimiento_codigo: '9A', requerimiento_nombre: 'Permisos de aprovechamiento forestal', nombre: 'Desarrollar la bandeja de permisos', situacion_lb: 'EN_DESARROLLO', edt: 'R01.1' },
    { entregable_id: 2, linea_base_id: 1, requerimiento_grupo: 1, requerimiento_codigo: '9A', requerimiento_nombre: 'Permisos de aprovechamiento forestal', nombre: 'Analizar los reportes', situacion_lb: 'CONCLUIDO', edt: 'R01.2' },
    { entregable_id: 3, linea_base_id: 1, requerimiento_grupo: 2, requerimiento_codigo: '30A', requerimiento_nombre: 'Guía de transporte forestal', nombre: 'Emisión de la GTF', situacion_lb: 'POR_INICIAR', edt: 'R02.1', tareas: '["Validar placa del vehículo"]' },
  ];
  assert.deepEqual(requerimientosDe(reg).map((r) => [r.clave, r.actividades.length]), [['1:1', 2], ['1:2', 1]]);
  const s = seleccionSinIA({ proyecto: { nombre: 'Guía de transporte forestal electrónica', objetivo: 'Emitir la GTF en línea y validar el vehículo' }, candidatos: reg });
  assert.equal(s.origen, 'TEXTO');
  assert.deepEqual(s.requerimientos.map((r) => r.clave), ['1:2'], 'solo el requerimiento que comparte palabras con el proyecto');
  const todo = seleccionSinIA({ proyecto: { nombre: 'Xyzw qwerty' }, candidatos: reg });
  assert.deepEqual(todo.requerimientos.map((r) => r.clave), ['1:1', '1:2'], 'sin coincidencias, todo lo que tiene algo pendiente');

  // incorporar: sin choques conserva el EDT y el grupo; con choques renumera los grupos entrantes
  const limpio = prepararIncorporacion({ elegidas: reg, delProyecto: [] });
  assert.deepEqual(limpio.filas.map((f) => [f.edt, f.requerimiento_grupo, f.origen_entregable_id]), [['R01.1', 1, 1], ['R01.2', 1, 2], ['R02.1', 2, 3]]);
  assert.equal(limpio.filas[2].tareas, '["Validar placa del vehículo"]');
  const choque = prepararIncorporacion({ elegidas: reg, delProyecto: [{ edt: 'R01.1', requerimiento_grupo: 1 }, { edt: 'R05.1', requerimiento_grupo: 5 }] });
  assert.deepEqual(choque.filas.map((f) => [f.edt, f.requerimiento_grupo]), [['R06.1', 6], ['R06.2', 6], ['R07.1', 7]]);
  assert.equal(choque.advertencias.length, 1);
  const repetido = prepararIncorporacion({ elegidas: [{ entregable_id: 9, linea_base_id: 2, edt: '1.1', nombre: 'Otro' }], delProyecto: [{ edt: '1.1' }] });
  assert.equal(repetido.filas[0].edt, 'LB-001');
});

const CLAVES = {};
let base = '';
function cliente() {
  let cookie = '';
  const f = async (metodo, ruta, cuerpo, tipo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie, ...(tipo ? { 'X-Nombre': 'Linea base Gestiona Forestal 2027 v.05 - 121226.csv' } : {}) }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { estado: r.status, cuerpo: j };
  };
  f.entrar = async (correo, clave) => { const actual = CLAVES[correo] || clave; const i = await f('POST', '/api/auth/ingresar', { correo, clave: actual }); if (i.cuerpo.usuario.cambiarClave) { const nueva = `Nueva${Date.now()}x9`; await f('POST', '/api/auth/cambiar-clave', { actual, nueva }); CLAVES[correo] = nueva; } };
  return f;
}

const ACTIVIDADES = [
  { edt: 'R01.1', requerimiento_grupo: 1, requerimiento_codigo: '9A', requerimiento_nombre: 'Permisos de aprovechamiento forestal', nombre: 'Desarrollar la bandeja de permisos', situacion_lb: 'EN_DESARROLLO', avance: 40, responsable: 'Ana Ruiz' },
  { edt: 'R01.2', requerimiento_grupo: 1, requerimiento_codigo: '9A', requerimiento_nombre: 'Permisos de aprovechamiento forestal', nombre: 'Analizar los reportes de permisos', situacion_lb: 'CONCLUIDO', avance: 100 },
  { edt: 'R02.1', requerimiento_grupo: 2, requerimiento_codigo: '30A', requerimiento_nombre: 'Guía de transporte forestal', nombre: 'Emisión de la GTF', situacion_lb: 'POR_INICIAR', avance: 0, anio: 2028, tareas: ['Validar placa del vehículo'] },
  { edt: 'R03.1', requerimiento_grupo: 3, requerimiento_codigo: '41', requerimiento_nombre: 'Centros de transformación', nombre: 'Registro de centros', situacion_lb: 'TRASLADADO', estado_desarrollo: 'Pendiente', estado_revision: 'No se llegó', avance: 0 },
];

test('API: el Director OTI registra la línea base sin crear un proyecto, la programa por año y la toma en parte para un proyecto', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  base = `http://127.0.0.1:${servidor.address().port}`;
  const admin = cliente(); await admin.entrar('admin.lbr@serfor.gob.pe', 'ClaveRegistroLb2026');
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.lbr@serfor.gob.pe', nombre: 'Jefe LBR', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.lbr@serfor.gob.pe', alta.cuerpo.clave_temporal);

  // el documento se lee (nada se graba) y propone el año que nombra
  const csv = Buffer.from('EDT;Entregable;Responsable;Avance\n1.1;Módulo de registro;Analista;100\n1.2;Módulo de reportes;Desarrollador;20\n');
  const tok = await admin('POST', '/api/documentos/temporales?formato=linea_base', csv, 'text/csv');
  const leido = await admin('POST', '/api/lineas-base/leer', { documento: tok.cuerpo.token });
  assert.equal(leido.estado, 200, JSON.stringify(leido.cuerpo));
  assert.equal(leido.cuerpo.anio_referencia, 2027, 'el año que nombra el documento');
  // solo el Director OTI: el Jefe no lee ni registra
  assert.equal((await jefe('POST', '/api/lineas-base/leer', { documento: tok.cuerpo.token })).estado, 403);
  assert.equal((await jefe('POST', '/api/lineas-base', { nombre: 'Línea base del jefe', entregables: ACTIVIDADES })).estado, 403);

  const proyectosAntes = (await admin('GET', '/api/proyectos')).cuerpo.length;
  assert.equal((await admin('POST', '/api/lineas-base', { nombre: 'x', entregables: ACTIVIDADES })).estado, 400, 'nombre obligatorio');
  const reg = await admin('POST', '/api/lineas-base', { nombre: 'Gestiona Forestal 2026 – consolidado', anio_referencia: 2026, entregables: ACTIVIDADES, fecha_corte: '2026-12-04', formato: 'CONSOLIDADO' });
  assert.equal(reg.estado, 200, JSON.stringify(reg.cuerpo));
  assert.deepEqual([reg.cuerpo.codigo, reg.cuerpo.entregables], ['LB-2026-001', 4]);
  assert.equal((await admin('GET', '/api/proyectos')).cuerpo.length, proyectosAntes, 'registrar la línea base no crea un proyecto');
  assert.equal((await admin('GET', '/api/linea-base')).cuerpo.filter((e) => e.linea_base_id === reg.cuerpo.linea_base_id).length, 0, 'no se mezcla con la línea base de los proyectos');

  // año de cada actividad: la referencia; lo trasladado, el siguiente; lo indicado por el Director, ese
  let det = (await admin('GET', `/api/lineas-base/${reg.cuerpo.linea_base_id}`)).cuerpo;
  assert.deepEqual(det.entregables.map((e) => [e.edt, e.anio]), [['R01.1', 2026], ['R01.2', 2026], ['R02.1', 2028], ['R03.1', 2027]]);
  assert.deepEqual(det.entregables.find((e) => e.edt === 'R02.1').tareas, ['Validar placa del vehículo']);
  assert.equal((await jefe('GET', '/api/lineas-base')).estado, 200, 'el equipo la consulta');
  // programar el año (planificación a futuro)
  const r11 = det.entregables.find((e) => e.edt === 'R01.1');
  assert.equal((await jefe('POST', `/api/lineas-base/${reg.cuerpo.linea_base_id}/anio`, { anio: 2027, entregables: [{ entregable_id: r11.entregable_id, revision: r11.revision }] })).estado, 403);
  assert.equal((await admin('POST', `/api/lineas-base/${reg.cuerpo.linea_base_id}/anio`, { anio: 1999, entregables: [r11.entregable_id] })).estado, 400);
  const prog = await admin('POST', `/api/lineas-base/${reg.cuerpo.linea_base_id}/anio`, { anio: 2027, entregables: [{ entregable_id: r11.entregable_id, revision: r11.revision }], motivo: 'Se continúa el próximo año' });
  assert.deepEqual([prog.estado, prog.cuerpo.programadas], [200, 1]);
  // el Jefe no corrige actividades de la línea base (registrada o del proyecto): solo el Director OTI
  assert.equal((await jefe('PATCH', `/api/linea-base/${r11.entregable_id}`, { avance_corte: 50, revision: r11.revision + 1 })).estado, 403);

  // propuesta para un proyecto que se está registrando (sin IA: por coincidencia de palabras con sus datos)
  const sug = await admin('POST', '/api/lineas-base/sugerir', { proyecto: { nombre: 'Guía de transporte forestal electrónica', objetivo: 'Emitir la GTF en línea' }, lineas_base: [reg.cuerpo.linea_base_id] });
  assert.equal(sug.estado, 200, JSON.stringify(sug.cuerpo));
  assert.equal(sug.cuerpo.origen, 'TEXTO');
  det = (await admin('GET', `/api/lineas-base/${reg.cuerpo.linea_base_id}`)).cuerpo;
  const gtf = det.entregables.find((e) => e.edt === 'R02.1').entregable_id;
  assert.deepEqual(sug.cuerpo.seleccion, [gtf]);
  // filtro por año: lo programado para 2027
  const sug27 = await admin('POST', '/api/lineas-base/sugerir', { proyecto: { nombre: 'Proyecto sin coincidencias' }, anios: [2027] });
  assert.deepEqual(sug27.cuerpo.seleccion.sort(), det.entregables.filter((e) => e.anio === 2027).map((e) => e.entregable_id).sort());

  // el proyecto continuo se registra con PARTE de la línea base (lo elegido) y trabaja sobre su copia
  const p = await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Guía de transporte forestal electrónica', modalidad: 'ORDEN_SERVICIO', linea_base: { incorporar: [gtf, det.entregables.find((e) => e.edt === 'R01.1').entregable_id] } });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));
  assert.equal(p.cuerpo.linea_base.entregables, 2);
  const pid = p.cuerpo.proyecto_id;
  let lbp = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.deepEqual(lbp.map((e) => [e.edt, e.requerimiento_codigo, e.anio, e.sin_asignar]).sort(), [['R01.1', '9A', 2027, true], ['R02.1', '30A', 2028, true]]);
  // la registrada no cambia y sabe qué proyecto la tomó
  det = (await admin('GET', `/api/lineas-base/${reg.cuerpo.linea_base_id}`)).cuerpo;
  assert.equal(det.entregables.length, 4);
  assert.deepEqual(det.entregables.find((e) => e.entregable_id === gtf).proyectos.map((x) => x.proyecto_id), [pid]);
  // tomar más después (desde «Línea base» del proyecto): lo ya tomado no se repite
  const otra = await admin('POST', `/api/proyectos/${pid}/linea-base/incorporar`, { entregables: det.entregables.map((e) => e.entregable_id) });
  assert.equal(otra.estado, 200, JSON.stringify(otra.cuerpo));
  assert.equal(otra.cuerpo.incorporadas, 2);
  assert.match(otra.cuerpo.advertencias.join(' '), /ya estaban/);
  assert.equal((await jefe('POST', `/api/proyectos/${pid}/linea-base/incorporar`, { entregables: [gtf] })).estado, 403, 'solo el Director OTI toma de la línea base');
  // una segunda línea base registrada con los mismos grupos se renumera al tomarla
  const reg2 = await admin('POST', '/api/lineas-base', { nombre: 'Requerimientos nuevos 2027', anio_referencia: 2027, entregables: [{ edt: 'R01.1', requerimiento_grupo: 1, requerimiento_codigo: '50', requerimiento_nombre: 'Ventanilla única', nombre: 'Integración con la ventanilla', situacion_lb: 'POR_INICIAR' }] });
  assert.equal(reg2.cuerpo.codigo, 'LB-2027-001');
  const det2 = (await admin('GET', `/api/lineas-base/${reg2.cuerpo.linea_base_id}`)).cuerpo;
  const inc2 = await admin('POST', `/api/proyectos/${pid}/linea-base/incorporar`, { entregables: det2.entregables.map((e) => e.entregable_id) });
  assert.equal(inc2.estado, 200, JSON.stringify(inc2.cuerpo));
  lbp = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.equal(lbp.length, 5);
  assert.equal(new Set(lbp.map((e) => e.edt)).size, 5, 'sin EDT repetidos en el proyecto');
  assert.equal(lbp.find((e) => e.requerimiento_codigo === '50').edt, 'R04.1');
  // un proyecto inmediato no toma línea base
  const inm = await admin('POST', '/api/proyectos', { nombre: 'Proyecto inmediato sin línea base', modalidad: 'ORDEN_SERVICIO' });
  assert.equal((await admin('POST', `/api/proyectos/${inm.cuerpo.proyecto_id}/linea-base/incorporar`, { entregables: [gtf] })).estado, 409);

  // editar y dar de baja la registrada (lo que tomaron los proyectos no cambia)
  assert.equal((await admin('PATCH', `/api/lineas-base/${reg.cuerpo.linea_base_id}`, { descripcion: 'Consolidado del desarrollo al 04/12/2026' })).estado, 200);
  assert.equal((await admin('POST', `/api/lineas-base/${reg.cuerpo.linea_base_id}/baja`, { motivo: 'x' })).estado, 400);
  assert.equal((await admin('POST', `/api/lineas-base/${reg.cuerpo.linea_base_id}/baja`, { motivo: 'Reemplazada por la versión 2' })).estado, 200);
  assert.ok(!(await admin('GET', '/api/lineas-base')).cuerpo.some((l) => l.linea_base_id === reg.cuerpo.linea_base_id));
  assert.equal((await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo.length, 5);
});

test('API: el Director OTI corrige la línea base registrada — actividad, requerimiento, agregar, mover y retirar; el Jefe no', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  base = `http://127.0.0.1:${servidor.address().port}`;
  const admin = cliente(); await admin.entrar('admin.lbr@serfor.gob.pe', 'ClaveRegistroLb2026');
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.lbc@serfor.gob.pe', nombre: 'Jefe LBC', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.lbc@serfor.gob.pe', alta.cuerpo.clave_temporal);
  const reg = await admin('POST', '/api/lineas-base', { nombre: 'Línea base para corregir', anio_referencia: 2026, entregables: ACTIVIDADES.map((a) => ({ ...a, hallazgos: a.edt === 'R01.1' ? ['Estado que contradice el avance'] : undefined })) });
  assert.equal(reg.estado, 200, JSON.stringify(reg.cuerpo));
  const id = reg.cuerpo.linea_base_id;
  const leer = async () => (await admin('GET', `/api/lineas-base/${id}`)).cuerpo.entregables;
  let acts = await leer();
  const r11 = acts.find((e) => e.edt === 'R01.1');

  // corregir una actividad: exige motivo, revisa la revisión, la situación fija el estado y se resuelven los hallazgos
  const ruta = `/api/lineas-base/${id}/actividades/${r11.entregable_id}`;
  assert.equal((await jefe('PATCH', ruta, { avance_corte: 60, motivo: 'Corrección del jefe', revision: r11.revision })).estado, 403);
  assert.equal((await admin('PATCH', ruta, { avance_corte: 60, revision: r11.revision })).estado, 400, 'sin motivo');
  assert.equal((await admin('PATCH', ruta, { avance_corte: 160, motivo: 'Avance mal escrito', revision: r11.revision })).estado, 400);
  assert.equal((await admin('PATCH', ruta, { avance_corte: 60, motivo: 'Avance según informe', revision: r11.revision + 5 })).estado, 409);
  const c = await admin('PATCH', ruta, { nombre: 'Desarrollar la bandeja de permisos (v2)', avance_corte: 60, situacion_lb: 'OBSERVADO', tareas: ['Bandeja', '', 'Filtros'], anio: 2027, resolver_hallazgos: true, motivo: 'Avance según informe del 04/12', revision: r11.revision });
  assert.equal(c.estado, 200, JSON.stringify(c.cuerpo));
  acts = await leer();
  let x = acts.find((e) => e.entregable_id === r11.entregable_id);
  assert.deepEqual([x.nombre, Number(x.avance_corte), x.situacion_lb, x.estado, x.anio, x.hallazgos.length], ['Desarrollar la bandeja de permisos (v2)', 60, 'OBSERVADO', 'PENDIENTE', 2027, 0]);
  assert.deepEqual(x.tareas, ['Bandeja', 'Filtros']);
  assert.equal((await admin('PATCH', ruta, { nombre: x.nombre, motivo: 'Sin cambios reales', revision: x.revision })).estado, 400, 'sin cambios');

  // código y nombre del requerimiento para todas sus actividades
  const del1 = acts.filter((e) => e.requerimiento_grupo === 1);
  assert.equal((await jefe('PATCH', `/api/lineas-base/${id}/requerimientos`, { entregables: del1.map((e) => ({ entregable_id: e.entregable_id, revision: e.revision })), requerimiento_codigo: '9B', motivo: 'Código según TDR' })).estado, 403);
  assert.equal((await admin('PATCH', `/api/lineas-base/${id}/requerimientos`, { entregables: [del1[0].entregable_id], requerimiento_codigo: '9B', motivo: 'Código según TDR' })).estado, 409, 'debe incluir todas sus actividades');
  const rq = await admin('PATCH', `/api/lineas-base/${id}/requerimientos`, { entregables: del1.map((e) => ({ entregable_id: e.entregable_id, revision: e.revision })), requerimiento_codigo: '9B', requerimiento_nombre: 'Permisos forestales', motivo: 'Código según TDR' });
  assert.deepEqual([rq.estado, rq.cuerpo.actualizadas], [200, 2]);
  acts = await leer();
  assert.deepEqual(acts.filter((e) => e.requerimiento_grupo === 1).map((e) => [e.requerimiento_codigo, e.requerimiento_nombre]), [['9B', 'Permisos forestales'], ['9B', 'Permisos forestales']]);

  // agregar a un requerimiento existente (EDT siguiente del grupo, año del requerimiento) y a uno nuevo
  const gtf = acts.find((e) => e.edt === 'R02.1');
  const ag = await admin('POST', `/api/lineas-base/${id}/actividades`, { junto_a: gtf.entregable_id, nombre: 'Anulación de la GTF', tipo: 'DESARROLLO', motivo: 'Omitida en el consolidado' });
  assert.equal(ag.estado, 200, JSON.stringify(ag.cuerpo));
  assert.equal(ag.cuerpo.edt, 'R02.2');
  const nuevo = await admin('POST', `/api/lineas-base/${id}/actividades`, { requerimiento_codigo: '60', requerimiento_nombre: 'Mesa de partes virtual', nombre: 'Analizar la mesa de partes', situacion_lb: 'POR_INICIAR', anio: 2028, motivo: 'Requerimiento nuevo de la Dirección' });
  assert.equal(nuevo.cuerpo.edt, 'R04.1');
  assert.equal((await admin('POST', `/api/lineas-base/${id}/actividades`, { nombre: 'Sin requerimiento', motivo: 'Prueba sin requerimiento' })).estado, 400);
  assert.equal((await jefe('POST', `/api/lineas-base/${id}/actividades`, { junto_a: gtf.entregable_id, nombre: 'Del jefe', motivo: 'Prueba del jefe' })).estado, 403);
  acts = await leer();
  const anul = acts.find((e) => e.entregable_id === ag.cuerpo.entregable_id);
  assert.deepEqual([anul.requerimiento_codigo, anul.anio, anul.situacion_lb, anul.estado], ['30A', 2028, 'POR_INICIAR', 'NO_COMPLETADO']);

  // mover una actividad a otro requerimiento: toma su código, nombre, grupo y el EDT siguiente
  const r12 = acts.find((e) => e.edt === 'R01.2');
  const mv = await admin('PATCH', `/api/lineas-base/${id}/actividades/${r12.entregable_id}`, { mover_a: gtf.entregable_id, motivo: 'Corresponde a la GTF', revision: r12.revision });
  assert.equal(mv.estado, 200, JSON.stringify(mv.cuerpo));
  assert.equal(mv.cuerpo.edt, 'R02.3');
  acts = await leer();
  x = acts.find((e) => e.entregable_id === r12.entregable_id);
  assert.deepEqual([x.requerimiento_grupo, x.requerimiento_codigo, x.edt], [2, '30A', 'R02.3']);

  // retirar: baja lógica con motivo; deja de listarse y su EDT queda libre
  const r31 = acts.find((e) => e.edt === 'R03.1');
  assert.equal((await admin('POST', `/api/lineas-base/${id}/actividades/${r31.entregable_id}/baja`, { motivo: 'x', revision: r31.revision })).estado, 400);
  assert.equal((await jefe('POST', `/api/lineas-base/${id}/actividades/${r31.entregable_id}/baja`, { motivo: 'Duplicada', revision: r31.revision })).estado, 403);
  assert.equal((await admin('POST', `/api/lineas-base/${id}/actividades/${r31.entregable_id}/baja`, { motivo: 'Duplicada con otra', revision: r31.revision })).estado, 200);
  acts = await leer();
  assert.ok(!acts.some((e) => e.entregable_id === r31.entregable_id));
  assert.equal(acts.length, 5);
  // una actividad de otra línea base no se corrige por esta ruta
  assert.equal((await admin('PATCH', `/api/lineas-base/${id}/actividades/999999`, { avance_corte: 1, motivo: 'No existe aquí' })).estado, 404);
});

test('agente: elige los requerimientos útiles para el proyecto; recibe la lista sin correos ni DNI y la propuesta se mapea a las actividades', async () => {
  const { crearRepositorioMemoria } = require('../server/datos/memoria');
  const { crearServicio } = require('../server/servicio');
  const { crearAgente } = require('../server/ia/agente');
  const { crearRegistroLineaBase } = require('../server/linea-base-registro');
  const { normalizarEntregables, fechaDe } = require('../server/linea-base');
  const llamadas = [];
  const cliente = { messages: { async create(req) { llamadas.push(req); return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 's1', name: 'seleccionar_linea_base', input: { requerimientos: [{ clave: '1:2', motivo: 'Es la GTF que pide el proyecto' }, { clave: '9:9', motivo: 'Clave inventada' }], resumen: 'Se toma la GTF.' } }], usage: { input_tokens: 50, output_tokens: 10 } }; } } };
  const repo = crearRepositorioMemoria({ semilla: { consultores: [], contratos: [], adendas: [], planes: [], actividades: [], dependencias: [], linea_base: [], controles_cambio: [], feriados: [], parametros: [] } });
  const servicio = crearServicio(repo);
  const agente = crearAgente({ servicio, cliente });
  const reg = crearRegistroLineaBase({ servicio, repo, almacen: {}, contrataciones: {}, normalizarEntregables, fechaDe, formatos: [], seleccionarConIA: (a) => agente.seleccionarLineaBase(a) });
  const r = await reg.registrar({ nombre: 'Línea base con IA', anio_referencia: 2027, entregables: [
    { edt: 'R01.1', requerimiento_grupo: 1, requerimiento_codigo: '9A', requerimiento_nombre: 'Permisos', nombre: 'Bandeja de permisos (consultas a ana.ruiz@correo.com)', situacion_lb: 'EN_DESARROLLO' },
    { edt: 'R02.1', requerimiento_grupo: 2, requerimiento_codigo: '30A', requerimiento_nombre: 'Guía de transporte forestal', nombre: 'Emisión de la GTF', situacion_lb: 'POR_INICIAR' },
  ] }, { usuario: 'admin@serfor.gob.pe', origen: 'UI' });
  servicio.invalidar();
  const s = await reg.sugerir({ proyecto: { nombre: 'GTF electrónica', objetivo: 'Emitir la guía en línea' } }, { usuario: 'admin@serfor.gob.pe' });
  assert.equal(s.origen, 'IA');
  assert.equal(s.resumen, 'Se toma la GTF.');
  const det = await reg.detalle(r.linea_base_id);
  assert.deepEqual(s.seleccion, [det.entregables.find((e) => e.edt === 'R02.1').entregable_id], 'la clave inventada se descarta');
  const enviado = JSON.stringify(llamadas[0].messages);
  assert.ok(!/ana\.ruiz@correo\.com/.test(enviado), 'sin correos en lo que recibe el modelo');
  assert.match(enviado, /GTF electrónica/);
  assert.equal(llamadas[0].tool_choice.name, 'seleccionar_linea_base');

  // con profesionales: el modelo recibe solo su alias, perfil y contexto (nunca su nombre); lo que la línea base pone a
  // nombre del profesional entra aunque el modelo no lo elija, y se le asigna; el alias que el modelo indica, también
  await repo.transaccion((t) => t.actualizar('linea_base_entregable', det.entregables.find((e) => e.edt === 'R01.1').entregable_id, { responsable: 'Ana Ruiz' }, { usuario: 'admin@serfor.gob.pe', origen: 'UI', motivo: 'prueba' }));
  servicio.invalidar();
  llamadas.length = 0;
  const conP = await reg.sugerir({ proyecto: { nombre: 'GTF electrónica' }, profesionales: [{ nombres: 'Ana María Ruiz Soto', perfil: 'Analista', contexto: 'TDR: bandeja de permisos' }, { nombres: 'Otro Profesional Prueba', perfil: 'Desarrollador GTF' }] }, { usuario: 'admin@serfor.gob.pe' });
  const env2 = JSON.stringify(llamadas[0].messages);
  assert.ok(!/Ana María Ruiz Soto|Otro Profesional Prueba|Ana Ruiz/.test(env2), 'sin nombres de profesionales ni responsables');
  assert.match(env2, /P1: Analista/);
  assert.match(env2, /figura a nombre de P1/);
  const r11 = det.entregables.find((e) => e.edt === 'R01.1').entregable_id;
  assert.ok(conP.seleccion.includes(r11), 'lo que figura a su nombre entra');
  assert.equal(conP.asignacion[r11], 0);
});
