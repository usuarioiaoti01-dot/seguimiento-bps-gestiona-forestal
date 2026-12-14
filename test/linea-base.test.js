'use strict';
/**
 * Proyecto continuo (db/23): se registra con su línea base (entregables del proyecto anterior), que queda en el proyecto
 * sin profesional y se asigna a cada profesional cuando se incorpora. El proyecto inmediato no cambia.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-lb-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.lb@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveLineaBase2026', ANTHROPIC_API_KEY: '', FECHA_CORTE_PRUEBA: '1',
});
const { crearApp } = require('../server/server');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const { normalizarEntregables, lineaBaseDeTablas, lineaBaseDeTexto, fechaDe, avanceDe } = require('../server/linea-base');

test('lectura de la línea base (puras): fechas, avance, tablas con encabezado y texto numerado', () => {
  assert.equal(fechaDe('15/10/2026'), '2026-10-15');
  assert.equal(fechaDe('jue 15/10/26'), '2026-10-15', 'formato de MS Project con día de la semana');
  assert.equal(fechaDe('15 oct 2026'), '2026-10-15');
  assert.equal(fechaDe('31/02/2026'), null);
  assert.deepEqual([avanceDe('45 %'), avanceDe('0,45'), avanceDe(120), avanceDe('')], [45, 45, 100, null]);

  const hojas = [{ nombre: 'Cronograma', filas: [
    ['Cronograma del proyecto anterior'],
    ['EDT', 'Nombre de tarea', 'Comienzo', 'Fin', 'Responsable', '% completado'],
    ['1.1', 'Módulo de registro de planes de manejo', '01/09/2026', '30/10/2026', 'Analista programador', '100%'],
    ['1.2', 'Módulo de reportes', '02/11/2026', '15/12/2026', 'Desarrollador', '20'],
    ['', '', '', '', '', ''],
  ] }];
  assert.deepEqual(lineaBaseDeTablas(hojas), [
    { edt: '1.1', nombre: 'Módulo de registro de planes de manejo', descripcion: null, estado: null, realizado: null, pendiente: null, inicio: '2026-09-01', fin: '2026-10-30', responsable: 'Analista programador', avance: 100 },
    { edt: '1.2', nombre: 'Módulo de reportes', descripcion: null, estado: null, realizado: null, pendiente: null, inicio: '2026-11-02', fin: '2026-12-15', responsable: 'Desarrollador', avance: 20 },
  ]);
  const texto = 'LÍNEA BASE\n1 Análisis y diseño\n1.1 Documento de requerimientos 01/09/2026 30/09/2026\n2.3 Pruebas de integración\nPágina 1 de 3';
  assert.deepEqual(lineaBaseDeTexto(texto).map((x) => [x.edt, x.nombre, x.inicio, x.fin]), [['1', 'Análisis y diseño', null, null], ['1.1', 'Documento de requerimientos', '2026-09-01', '2026-09-30'], ['2.3', 'Pruebas de integración', null, null]]);

  const { filas, advertencias } = normalizarEntregables([
    { edt: '1', nombre: 'Primero' }, { edt: '1', nombre: 'Repetido' }, { nombre: 'Sin EDT', inicio: '2026-12-10', fin: '2026-12-01' }, { nombre: 'x' },
  ], { existentes: ['LB-001'] });
  assert.deepEqual(filas.map((f) => f.edt), ['1', 'LB-002', 'LB-003'], 'EDT único en el proyecto; se numera el que falta o se repite');
  assert.equal(filas[2].inicio_lb, null, 'fin anterior al inicio: se omiten las fechas');
  assert.equal(advertencias.length, 2);
});

test('línea base como requerimientos (puras): estado del documento, lo realizado y lo pendiente; sin estado, se deduce del avance', () => {
  const { estadoDe, tablasATexto } = require('../server/linea-base');
  assert.deepEqual(['Concluido', 'En proceso', 'No se llegó a completar', 'Pendiente por completar', 'Inconcluso', 'otro'].map(estadoDe), ['CONCLUIDO', 'PENDIENTE', 'NO_COMPLETADO', 'PENDIENTE', 'NO_COMPLETADO', null]);
  const filas = lineaBaseDeTablas([{ nombre: 'Requerimientos', filas: [
    ['Código', 'Requerimiento', 'Descripción', 'Estado', 'Avance', 'Lo realizado', 'Lo pendiente'],
    ['RQ-01', 'Registro de planes de manejo', 'Formulario y validaciones', 'Concluido', '100', 'Formulario en producción', ''],
    ['RQ-02', 'Reportes gerenciales', 'Tablero', 'En proceso', '40', 'Consultas', 'Exportar a PDF'],
    ['RQ-03', 'Interoperabilidad SNIFFS', 'Servicio web', 'No se llegó a completar', '10', 'Análisis', 'Desarrollo y pruebas'],
  ] }]);
  assert.deepEqual(filas.map((x) => [x.edt, x.estado, x.avance, x.realizado, x.pendiente]), [['RQ-01', 'CONCLUIDO', 100, 'Formulario en producción', null], ['RQ-02', 'PENDIENTE', 40, 'Consultas', 'Exportar a PDF'], ['RQ-03', 'NO_COMPLETADO', 10, 'Análisis', 'Desarrollo y pruebas']]);
  assert.deepEqual(normalizarEntregables([{ nombre: 'Terminado', estado: 'CONCLUIDO' }, { nombre: 'Sin estado a medias', avance: 30 }, { nombre: 'Sin estado completo', avance: 100 }]).filas.map((f) => [f.estado, f.avance_corte]), [['CONCLUIDO', 100], ['PENDIENTE', 30], ['CONCLUIDO', 100]]);
  assert.match(tablasATexto([{ nombre: 'H', filas: [['a', 'b'], ['c', '']] }]), /=== HOJA: H ===\na \| b\nc \|/);
});

test('el asistente analiza también las tablas (se le envían como texto); si falla, se leen las columnas', async () => {
  const { crearLineaBase } = require('../server/linea-base');
  const hojas = [{ nombre: 'LB', filas: [['Req', 'Detalle', 'Situación'], ['A-1', 'Bandeja de trámites', 'terminado']] }];
  const contrataciones = { tomarTemporal: () => ({ buffer: Buffer.from('x'), nombre: 'lb.xlsx' }) };
  let recibido = '';
  const conIA = crearLineaBase({ servicio: {}, repo: {}, almacen: {}, contrataciones, leerDocumento: async () => ({ tipo: 'tablas', hojas }), extraerConIA: async ({ texto }) => { recibido = texto; return { linea_base: { entregables: [{ edt: 'A-1', nombre: 'Bandeja de trámites', estado: 'CONCLUIDO', realizado: 'Implementada' }] } }; } });
  const r = await conIA.leer('tok', { usuario: 'admin' });
  assert.equal(r.origen, 'IA');
  assert.match(recibido, /A-1 \| Bandeja de trámites \| terminado/);
  assert.deepEqual(r.entregables.map((e) => [e.edt, e.estado, e.avance_corte, e.realizado]), [['A-1', 'CONCLUIDO', 100, 'Implementada']]);
  const sinIA = crearLineaBase({ servicio: {}, repo: {}, almacen: {}, contrataciones, leerDocumento: async () => ({ tipo: 'tablas', hojas: [{ nombre: 'LB', filas: [['Código', 'Requerimiento', 'Estado'], ['A-1', 'Bandeja de trámites', 'terminado']] }] }), extraerConIA: async () => { throw new Error('sin conexión'); } });
  const r2 = await sinIA.leer('tok', { usuario: 'admin' });
  assert.equal(r2.origen, 'TABLA');
  assert.equal(r2.entregables[0].estado, 'CONCLUIDO');
  assert.match(r2.advertencias.join(' '), /sin conexión/);
});

let base;
const CLAVES = {};
function cliente() {
  let cookie = '';
  const f = async (metodo, ruta, cuerpo, tipo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie, ...(tipo ? { 'X-Nombre': 'cronograma.csv' } : {}) }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { estado: r.status, cuerpo: j };
  };
  // la clave cambiada en el primer ingreso se recuerda (las pruebas comparten la base en memoria)
  f.entrar = async (correo, clave) => { const actual = CLAVES[correo] || clave; const i = await f('POST', '/api/auth/ingresar', { correo, clave: actual }); if (i.cuerpo.usuario.cambiarClave) { const nueva = `Nueva${Date.now()}x9`; await f('POST', '/api/auth/cambiar-clave', { actual, nueva }); CLAVES[correo] = nueva; } };
  return f;
}

test('API: el proyecto continuo se registra con su línea base, sin documentos obligatorios, y se asigna a sus profesionales', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  base = `http://127.0.0.1:${servidor.address().port}`;
  const admin = cliente(); await admin.entrar('admin.lb@serfor.gob.pe', 'ClaveLineaBase2026');

  // el documento de línea base (CSV) se sube y el sistema propone sus entregables, sin grabar nada
  const csv = Buffer.from('EDT;Entregable;Inicio;Fin;Responsable;Avance\n1.1;Módulo de registro;01/09/2026;30/10/2026;Analista programador;100\n1.2;Módulo de reportes;02/11/2026;15/12/2026;Desarrollador;20\n');
  const tok = await admin('POST', '/api/documentos/temporales?formato=linea_base', csv, 'text/csv');
  assert.equal(tok.estado, 200, JSON.stringify(tok.cuerpo));
  const leido = await admin('POST', '/api/proyectos/leer-linea-base', { documento: tok.cuerpo.token });
  assert.equal(leido.estado, 200, JSON.stringify(leido.cuerpo));
  assert.equal(leido.cuerpo.origen, 'TABLA');
  assert.deepEqual(leido.cuerpo.entregables.map((e) => [e.edt, e.responsable, e.avance_corte]), [['1.1', 'Analista programador', 100], ['1.2', 'Desarrollador', 20]]);

  // la línea base es opcional: sin ella el continuo se registra igual (con línea base, para cargarla después);
  // con otra modalidad o con una línea base sin entregables, no
  const datos = { tipo_registro: 'CONTINUO', nombre: 'Gestiona Forestal – segunda etapa', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continúa el contrato con adendas de GF2026', fecha_inicio: '2027-01-01', plazo_dias: 180 };
  const sinLb = await admin('POST', '/api/proyectos', { ...datos, nombre: 'Continuo sin línea base', modalidad: 'ORDEN_SERVICIO' });
  assert.equal(sinLb.estado, 200, JSON.stringify(sinLb.cuerpo));
  assert.deepEqual([sinLb.cuerpo.tipo_registro, sinLb.cuerpo.con_linea_base, sinLb.cuerpo.linea_base], ['CONTINUO', 1, null]);
  const despues = await admin('POST', `/api/proyectos/${sinLb.cuerpo.proyecto_id}/linea-base`, { entregables: [{ edt: '1', nombre: 'Entregable cargado después' }] });
  assert.equal(despues.estado, 200, JSON.stringify(despues.cuerpo));
  assert.equal(despues.cuerpo.entregables, 1, 'la línea base se carga después desde «Línea base»');
  // db/25: cada actividad conserva sus tareas (JSON) y la lista de la línea base las devuelve como arreglo
  const conTareas = await admin('POST', `/api/proyectos/${sinLb.cuerpo.proyecto_id}/linea-base`, { entregables: [{ edt: '2', nombre: 'Actividad con tareas', tareas: ['a) Solicitud (Anexo 01)', '3) Evaluación de solicitud inicial', ' '] }] });
  assert.equal(conTareas.estado, 200, JSON.stringify(conTareas.cuerpo));
  const lbTareas = (await admin('GET', `/api/linea-base?proyecto_id=${sinLb.cuerpo.proyecto_id}`)).cuerpo;
  assert.deepEqual(lbTareas.map((e) => [e.nombre, e.tareas]), [['Entregable cargado después', []], ['Actividad con tareas', ['a) Solicitud (Anexo 01)', '3) Evaluación de solicitud inicial']]]);
  // separar una actividad con varios requerimientos y responsables (Revisión de consistencia): una por parte
  const varios = await admin('POST', `/api/proyectos/${sinLb.cuerpo.proyecto_id}/linea-base`, { entregables: [{ edt: 'R06.1', nombre: 'Concesiones por proceso abreviado', requerimiento_codigo: '17A y 18', requerimiento_grupo: 6, responsable: 'Ana Ruiz, Luis Paz', situacion_lb: 'POR_CONFORMIDAD', avance: 100, tareas: ['RF01', 'RF05'], hallazgos: ['Una fila cubre varios requerimientos (17A y 18)', 'Más de un responsable en la misma fila', 'Terminado sin estado de revisión'] }] });
  assert.equal(varios.estado, 200, JSON.stringify(varios.cuerpo));
  const fila = (await admin('GET', `/api/linea-base?proyecto_id=${sinLb.cuerpo.proyecto_id}`)).cuerpo.find((e) => e.edt === 'R06.1');
  assert.equal((await admin('POST', `/api/linea-base/${fila.entregable_id}/separar`, { partes: [{ requerimiento_codigo: '17A', nombre: 'Postulación' }], motivo: 'Dos requerimientos', revision: fila.revision })).estado, 400, 'al menos dos partes');
  assert.equal((await admin('POST', `/api/linea-base/${fila.entregable_id}/separar`, { partes: [{ nombre: 'Uno' }, { nombre: 'Dos' }], motivo: 'x', revision: fila.revision })).estado, 400, 'motivo obligatorio');
  assert.equal((await admin('POST', `/api/linea-base/${fila.entregable_id}/separar`, { partes: [{ nombre: 'Uno' }, { nombre: 'Dos' }], motivo: 'Dos requerimientos', revision: 999 })).estado, 409, 'concurrencia optimista');
  const sep = await admin('POST', `/api/linea-base/${fila.entregable_id}/separar`, { partes: [{ requerimiento_codigo: '17A', responsable: 'Ana Ruiz', nombre: 'Concesiones: postulación (RF01–RF04)' }, { requerimiento_codigo: '18', responsable: 'Luis Paz', nombre: 'Concesiones: evaluación (RF05–RF08)' }], motivo: 'Son dos requerimientos de la matriz', revision: fila.revision });
  assert.equal(sep.estado, 200, JSON.stringify(sep.cuerpo));
  assert.deepEqual([sep.cuerpo.original, sep.cuerpo.nuevas], ['R06.1', ['R06.2']]);
  const partes = (await admin('GET', `/api/linea-base?proyecto_id=${sinLb.cuerpo.proyecto_id}`)).cuerpo.filter((e) => /^R06\./.test(e.edt)).sort((x, y) => x.edt.localeCompare(y.edt));
  assert.deepEqual(partes.map((e) => [e.edt, e.requerimiento_codigo, e.responsable, e.situacion_lb, Number(e.avance_corte), e.requerimiento_grupo, e.tareas.length, e.hallazgos]),
    [['R06.1', '17A', 'Ana Ruiz', 'POR_CONFORMIDAD', 100, 6, 2, ['Terminado sin estado de revisión']], ['R06.2', '18', 'Luis Paz', 'POR_CONFORMIDAD', 100, 6, 2, ['Terminado sin estado de revisión']]]);
  assert.equal((await admin('POST', '/api/proyectos', { ...datos, modalidad: 'GESTION_INTERNA' })).estado, 400);

  // fecha de registro independiente del inicio: el inicio puede quedar para después; la de registro no puede ser futura
  const { hoyLima, aDia, aFecha } = require('../server/motor/calendario');
  const ayer = aFecha(aDia(hoyLima()) - 1); const manana = aFecha(aDia(hoyLima()) + 1);
  const diferido = await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Continuo con inicio por registrar', modalidad: 'ORDEN_SERVICIO', fecha_registro: ayer });
  assert.equal(diferido.estado, 200, JSON.stringify(diferido.cuerpo));
  assert.deepEqual([String(diferido.cuerpo.fecha_registro).slice(0, 10), diferido.cuerpo.fecha_inicio ?? null], [ayer, null]);
  assert.equal((await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Registro con fecha futura', fecha_registro: manana })).estado, 400);
  // el continuo admite los cuatro documentos: OS, TDR, contrato y adenda (el contrato, confidencial como la OS)
  const pdf = async (nombre) => (await admin('POST', '/api/documentos/temporales', PDF, 'application/pdf')).cuerpo.token;
  const cuatro = await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Continuo con sus cuatro documentos', modalidad: 'ORDEN_SERVICIO', documentos: { ORDEN_SERVICIO: await pdf(), TDR: await pdf(), CONTRATO: await pdf(), ADENDA: await pdf() } });
  assert.equal(cuatro.estado, 200, JSON.stringify(cuatro.cuerpo));
  assert.deepEqual(cuatro.cuerpo.documentos.map((d) => d.tipo).sort(), ['ADENDA', 'CONTRATO', 'ORDEN_SERVICIO', 'TDR']);
  const docs4 = (await admin('GET', `/api/documentos?entidad=proyecto&entidad_id=${cuatro.cuerpo.proyecto_id}`)).cuerpo;
  assert.deepEqual(docs4.filter((d) => d.confidencial).map((d) => d.tipo).sort(), ['CONTRATO', 'ORDEN_SERVICIO']);
  assert.deepEqual((await admin('GET', '/api/proyectos')).cuerpo.find((p) => p.proyecto_id === cuatro.cuerpo.proyecto_id).documentos.map((d) => d.tipo).sort(), ['ADENDA', 'CONTRATO', 'ORDEN_SERVICIO', 'TDR']);
  const inmCA = await admin('POST', '/api/proyectos', { nombre: 'Inmediato con contrato y adendas', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Contrato con adendas sin proyecto anterior', es_continuidad: 0 });
  assert.equal(inmCA.cuerpo.con_linea_base, 0, 'la línea base solo aplica al proyecto continuo');
  const inmediato = await admin('POST', '/api/proyectos', { nombre: 'Inmediato con fecha de registro automática', modalidad: 'ORDEN_SERVICIO' });
  assert.equal(String(inmediato.cuerpo.fecha_registro).slice(0, 10), hoyLima(), 'sin indicarla, la fecha de registro es la del alta');
  assert.equal((await admin('POST', '/api/proyectos', { ...datos, linea_base: { entregables: [{ nombre: 'x' }] } })).estado, 400, 'línea base sin entregables válidos');

  // registrado: sin OS ni TDR (complementan), con línea base y su documento
  const r = await admin('POST', '/api/proyectos', { ...datos, linea_base: { documento: tok.cuerpo.token, entregables: leido.cuerpo.entregables, fecha_corte: '2026-12-31' } });
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.equal(r.cuerpo.tipo_registro, 'CONTINUO');
  assert.equal(r.cuerpo.con_linea_base, 1);
  assert.deepEqual(r.cuerpo.documentos_pendientes, []);
  assert.equal(r.cuerpo.linea_base.entregables, 2);
  const pid = r.cuerpo.proyecto_id;
  let lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.deepEqual(lb.map((e) => [e.edt, e.sin_asignar, e.fecha_corte_lb]), [['1.1', true, '2026-12-31'], ['1.2', true, '2026-12-31']]);
  // db/26: lo leído queda como línea base registrada (con su documento) y el proyecto trabaja sobre su copia
  assert.match(r.cuerpo.linea_base.codigo, /^LB-\d{4}-\d{3}$/);
  const docs = (await admin('GET', `/api/documentos?entidad=linea_base&entidad_id=${r.cuerpo.linea_base.linea_base_id}`)).cuerpo;
  assert.equal(docs.find((d) => d.tipo === 'LINEA_BASE').nombre_original, 'cronograma.csv');
  assert.ok(lb.every((e) => e.origen_entregable_id && e.linea_base_id === r.cuerpo.linea_base.linea_base_id), 'cada actividad del proyecto recuerda de qué actividad registrada salió');

  // un proyecto inmediato no tiene línea base y no admite cargarla
  const inm = await admin('POST', '/api/proyectos', { nombre: 'Proyecto inmediato', modalidad: 'ORDEN_SERVICIO' });
  assert.equal(inm.cuerpo.con_linea_base, 0);
  assert.equal((await admin('POST', `/api/proyectos/${inm.cuerpo.proyecto_id}/linea-base`, { entregables: [{ nombre: 'Algo' }] })).estado, 409);

  // el profesional se incorpora y se le asignan sus entregables de la línea base
  const prof = await admin('POST', `/api/proyectos/${pid}/profesionales`, { clave: 'MRV', nombres: 'María Rojas Vega', perfil: 'Analista programador', contrato_numero: '777-2027-TEST', adenda_inicio: '2027-01-01', adenda_plazo_dias: 90 });
  assert.equal(prof.estado, 200, JSON.stringify(prof.cuerpo));
  const cid = prof.cuerpo.consultor.consultor_id;
  const uno = lb.find((e) => e.edt === '1.1');
  // un Jefe de Proyecto fuera del equipo no asigna
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.lb@serfor.gob.pe', nombre: 'Jefe LB', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.lb@serfor.gob.pe', alta.cuerpo.clave_temporal);
  assert.equal((await jefe('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: [{ entregable_id: uno.entregable_id, revision: uno.revision }] })).estado, 403);
  assert.equal((await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: [{ entregable_id: uno.entregable_id, revision: 99 }] })).estado, 409, 'concurrencia optimista');
  const asg = await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: [{ entregable_id: uno.entregable_id, revision: uno.revision }] });
  assert.equal(asg.estado, 200, JSON.stringify(asg.cuerpo));
  lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.deepEqual(lb.map((e) => [e.edt, e.clave || null]), [['1.1', 'MRV'], ['1.2', null]]);
  const det = (await admin('GET', `/api/consultores/${cid}`)).cuerpo;
  assert.deepEqual(det.linea_base.map((e) => e.edt), ['1.1'], 'desde la asignación es la línea base del profesional');
  assert.equal(det.proyecto.con_linea_base, 1);
  // un entregable de otro proyecto no se asigna aquí
  const ajeno = (await admin('GET', '/api/linea-base')).cuerpo.find((e) => e.proyecto_id !== pid);
  if (ajeno) assert.equal((await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: [ajeno.entregable_id] })).estado, 400);
  // y se libera (vuelve al proyecto sin profesional)
  const liberar = lb.find((e) => e.edt === '1.1');
  assert.equal((await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: null, entregables: [{ entregable_id: liberar.entregable_id, revision: liberar.revision }] })).estado, 200);
  assert.equal((await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo.find((e) => e.edt === '1.1').sin_asignar, true);
  // el plan de trabajo del profesional cubre sus requerimientos: cada actividad puede vincularse a uno de los suyos
  const dos = lb.find((e) => e.edt === '1.2');
  assert.equal((await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: [{ entregable_id: dos.entregable_id, revision: dos.revision }] })).estado, 200);
  let form = (await admin('GET', `/api/formulacion/${cid}`)).cuerpo;
  assert.deepEqual(form.requerimientos.map((x) => [x.edt, x.estado, x.cubierto]), [['1.2', 'PENDIENTE', false]]);
  const act = { descripcion: 'Desarrollar el módulo de reportes', producto: 'Módulo en producción', dias_plan: 5 };
  assert.equal((await admin('POST', `/api/formulacion/${cid}/actividades`, { ...act, entregable_id: liberar.entregable_id })).estado, 400, 'un requerimiento no asignado al profesional no se vincula');
  const nueva = await admin('POST', `/api/formulacion/${cid}/actividades`, { ...act, entregable_id: dos.entregable_id });
  assert.equal(nueva.estado, 200, JSON.stringify(nueva.cuerpo));
  form = (await admin('GET', `/api/formulacion/${cid}`)).cuerpo;
  assert.equal(form.requerimientos[0].cubierto, true);
  assert.equal(form.actividades[0].entregable_id, dos.entregable_id);
  const bit = (await admin('GET', '/api/bitacora?entidad=linea_base_entregable')).cuerpo;
  assert.ok((Array.isArray(bit) ? bit : bit.filas || []).some((b) => /Línea base asignada a MRV/.test(b.motivo || '')));
});

// ---------------------------------------------------------------- consolidado del desarrollo (db/24)
// El Excel real no se versiona (el repositorio es público y trae nombres): se lee desde su ubicación o desde
// LB_CONSOLIDADO; sin él, la prueba se omite.
const RUTA_CONSOLIDADO = process.env.LB_CONSOLIDADO || 'C:/Documentos SERFOR/SERFOR/Documentos Excel/Excel 2026/CONSOLIDADO DEL DESARROLLO DEL APLICATIVO GESTIONA FORESTAL 2026 - 041226.xlsx';
const hayConsolidado = fs.existsSync(RUTA_CONSOLIDADO);

test('consolidado real (CONSOLIDADO…041226.xlsx): 35 requerimientos, 49 actividades, situaciones 3/25/4/10/1/1/5 y 24 filas con hallazgos', { skip: hayConsolidado ? false : `no se encontró ${RUTA_CONSOLIDADO}` }, async () => {
  const { leer } = require('../server/documentos/lector');
  const { leerTablasLineaBase, SITUACIONES } = require('../server/linea-base');
  const l = await leer(fs.readFileSync(RUTA_CONSOLIDADO), 'consolidado.xlsx');
  const c = leerTablasLineaBase(l.hojas);
  assert.equal(c.formato, 'CONSOLIDADO');
  assert.equal(c.hoja, 'Consolidado');
  assert.deepEqual(c.columnas.map((x) => [x.doc, x.reconocida]), [['N°', true], ['Cód. req.', true], ['Requerimiento (matriz MC-SNIFFS)', true], ['Desarrollador / Analista', true], ['Actividad', true], ['Estado desarrollo', true], ['Estado', true], ['Porcentaje desarrollo', true]]);
  assert.equal(new Set(c.filas.map((x) => x.requerimiento_grupo)).size, 35);
  assert.equal(c.filas.length, 49);
  const cuenta = SITUACIONES.map((s) => c.filas.filter((x) => x.situacion_lb === s).length);
  assert.deepEqual(cuenta, [3, 25, 4, 10, 1, 1, 5], 'CONCLUIDO, POR_CONFORMIDAD, OBSERVADO, EN_DESARROLLO, POR_INICIAR, BLOQUEADO, TRASLADADO');
  assert.equal(c.filas.filter((x) => x.hallazgos.length).length, 24);
  assert.equal(c.filas.reduce((n, x) => n + x.hallazgos.length, 0), 33);
  const fila = (n) => c.filas.find((x) => x.fila === n);
  assert.equal(new Set(c.filas.map((x) => x.edt)).size, 49, 'el EDT interno no se repite aunque el código sí');
  assert.deepEqual([fila(3).avance, fila(3).avance_inferido], [100, 0], 'el avance ya no llega en 0');
  assert.deepEqual([fila(17).situacion_lb, fila(17).avance, fila(17).avance_inferido], ['CONCLUIDO', 100, 1], 'Terminado sin %: 100 inferido');
  assert.equal(fila(35).avance, 50, 'avance escrito como texto «50%, …»');
  assert.equal(fila(42).situacion_lb, 'TRASLADADO', 'Estado 2027 (numérico)');
  assert.equal(fila(45).situacion_lb, 'BLOQUEADO');
  assert.deepEqual([fila(51).requerimiento_codigo, fila(51).requerimiento_grupo], ['118', 35], 'N° vacío con otro código: requerimiento nuevo');
  assert.deepEqual([fila(24).requerimiento_grupo, fila(25).requerimiento_grupo, fila(26).requerimiento_grupo], [14, 14, 15]);
  assert.equal(fila(6).responsable, 'Eduardo Ramírez, Carlos Álvarez', 'variantes de tilde unidas en la forma más frecuente');
  assert.ok(fila(6).hallazgos.includes('Nombre escrito de varias formas (Carlos Álvarez)'));
  assert.ok(fila(49).hallazgos.includes('«Eduardo Barreto» no figura en el equipo: ¿Edgar Barreto?'));
  assert.deepEqual(['ANALISIS', 'DESARROLLO', 'AJUSTE'].map((t) => c.filas.filter((x) => x.tipo === t).length), [10, 35, 4]);
});

test('consolidado (puras): N° heredado de la celda combinada, base numérica del código, avance 0–1 y situación por reglas', () => {
  const { lineaBaseConsolidado, situacionDe, porcentajeDoc } = require('../server/linea-base');
  const c = lineaBaseConsolidado({ nombre: 'Hoja', filas: [
    ['N°', 'Cód. req.', 'Requerimiento', 'Desarrollador / Analista', 'Actividad', 'Estado desarrollo', 'Estado', 'Porcentaje desarrollo'],
    [1, '5', 'Módulo A', 'Ana Ruiz', 'Análisis: módulo A', 'Terminado', 'Validado', 1],
    ['', '5A', '', 'Ana Ruiz', 'Desarrollo del módulo A', 'En desarrollo', 'Pendiente de revisión', 0.4],
    ['', '6', 'Módulo B', 'Luis Paz', 'Ajustes del módulo B', 'Terminado', 'Pendiente de revisión', '80'],
  ] });
  assert.deepEqual(c.filas.map((x) => [x.requerimiento_grupo, x.requerimiento_nombre, x.tipo, x.situacion_lb, x.avance]),
    [[1, 'Módulo A', 'ANALISIS', 'CONCLUIDO', 100], [1, 'Módulo A', 'DESARROLLO', 'EN_DESARROLLO', 40], [2, 'Módulo B', 'AJUSTE', 'POR_CONFORMIDAD', 80]]);
  assert.ok(c.filas[2].hallazgos.includes('«Terminado» con 80 % de avance'));
  assert.equal(situacionDe('Terminado', 'Pendiente de revisión', 100), 'POR_CONFORMIDAD');
  assert.equal(situacionDe('Pendiente', 'Pendiente', 20), 'EN_DESARROLLO');
  assert.equal(situacionDe('Pendiente', 'Pendiente', 0), 'POR_INICIAR');
  assert.equal(situacionDe('Terminado', 'Pendiente de levantamiento de OBSERVACIONES', 100), 'OBSERVADO');
  assert.equal(situacionDe('Próximo año', '', 0), 'TRASLADADO');
  assert.deepEqual([porcentajeDoc(0.75), porcentajeDoc('75 %').valor, porcentajeDoc('—')], [75, 75, null]);
});

test('consolidado con la columna «Tareas» (db/25): una tarea por línea de la celda; sin la columna no se informa', () => {
  const { lineaBaseConsolidado, normalizarEntregables } = require('../server/linea-base');
  const enc = ['N°', 'Cód. req.', 'Requerimiento', 'Desarrollador / Analista', 'Actividad', 'Tareas', 'Estado desarrollo', 'Estado', 'Porcentaje desarrollo'];
  const c = lineaBaseConsolidado({ nombre: 'Hoja', filas: [enc,
    [1, '8A', 'Otorgamiento PFDM', '', 'Desarrollar el requerimiento funcional: Otorgamiento por procedimiento abreviado', 'a) Solicitud (Anexo 01)\n\nb) Acreditación (Anexo 02)\r\n3) Evaluación de solicitud inicial', 'Pendiente', '', 0],
    [2, '19', 'Aserraderos portátiles', '', 'Desarrollo de los requerimientos funcionales', '', 'Pendiente', '', 0],
  ] });
  assert.deepEqual(c.filas.map((x) => x.tareas), [['a) Solicitud (Anexo 01)', 'b) Acreditación (Anexo 02)', '3) Evaluación de solicitud inicial'], []]);
  assert.ok(c.columnas.some((x) => x.campo === 'tareas' && x.reconocida));
  assert.deepEqual(normalizarEntregables(c.filas).filas.map((x) => x.tareas.length), [3, 0]);
  const sin = lineaBaseConsolidado({ nombre: 'Hoja', filas: [enc.filter((x) => x !== 'Tareas'), [1, '5', 'Módulo A', 'Ana Ruiz', 'Análisis', 'Pendiente', '', 0]] });
  assert.equal(sin.columnas.some((x) => x.campo === 'tareas'), false, 'la columna es opcional: los consolidados anteriores no la muestran como faltante');
  assert.deepEqual(sin.filas[0].tareas, []);
});

test('cotejo (puro): cubierta, hueco con sugerencia según la situación, excluida, nueva y referencia', () => {
  const { cotejoPuro } = require('../server/linea-base');
  const asignadas = [
    { entregable_id: 1, edt: 'R01.1', nombre: 'Cierre', situacion_lb: 'POR_CONFORMIDAD', avance_corte: 100 },
    { entregable_id: 2, edt: 'R02.1', nombre: 'Continuar', situacion_lb: 'EN_DESARROLLO', avance_corte: 70 },
    { entregable_id: 3, edt: 'R03.1', nombre: 'Hecha', situacion_lb: 'CONCLUIDO', avance_corte: 100 },
    { entregable_id: 4, edt: 'R04.1', nombre: 'Excluida', situacion_lb: 'TRASLADADO', avance_corte: 0 },
  ];
  const actividades = [{ actividad_id: 10, numero: '1', entregable_id: 1 }, { actividad_id: 11, numero: '2', entregable_id: null, clasificacion: 'ALINEADA' }, { actividad_id: 12, numero: '3', entregable_id: null, clasificacion: 'TRANSVERSAL' }];
  const r = cotejoPuro({ asignadas, actividades, exclusiones: [{ entregable_id: 4, observacion: 'Fuera de alcance' }] });
  assert.deepEqual(r.filas.map((f) => f.tipo), ['CUBIERTA', 'HUECO', 'REFERENCIA', 'EXCLUIDA', 'NUEVA']);
  assert.match(r.filas[1].sugerencia.texto, /30 % restante/);
  assert.deepEqual([r.resumen.cubiertas, r.resumen.huecos, r.resumen.nuevas, r.resumen.abiertas], [1, 1, 1, 3]);
});

test('API: el plan del profesional no pasa a aprobación con huecos en el cotejo; la exclusión justificada lo destraba', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  base = `http://127.0.0.1:${servidor.address().port}`;
  const admin = cliente(); await admin.entrar('admin.lb@serfor.gob.pe', 'ClaveLineaBase2026');
  const entregables = [
    { requerimiento_grupo: 1, requerimiento_codigo: '30A', requerimiento_nombre: 'Emisión de GTF', nombre: 'Emisión de TH y registro de GTF', responsable: 'Rosa Prado', situacion_lb: 'POR_CONFORMIDAD', avance: 100, tipo: 'DESARROLLO', hallazgos: ['Sin porcentaje: se asume 100 % por estar «Terminado»'] },
    { requerimiento_grupo: 2, requerimiento_codigo: '30', requerimiento_nombre: 'Análisis de GTF', nombre: 'Análisis: emisión de GTF', responsable: 'Rosa Prado', situacion_lb: 'CONCLUIDO', avance: 100, tipo: 'ANALISIS' },
  ];
  const p = await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Continuo con cotejo del plan', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continúa el contrato con adendas anterior', linea_base: { entregables } });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));
  const pid = p.cuerpo.proyecto_id;
  let lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.deepEqual(lb.map((e) => [e.requerimiento_codigo, e.situacion_lb, e.estado, e.hallazgos.length]), [['30A', 'POR_CONFORMIDAD', 'CONCLUIDO', 1], ['30', 'CONCLUIDO', 'CONCLUIDO', 0]]);
  // su actividad abierta de la línea base (la concluida es referencia) se asigna al registrarla: es obligatorio
  const abierta = lb.filter((e) => e.situacion_lb !== 'CONCLUIDO').map((e) => ({ entregable_id: e.entregable_id, revision: e.revision }));
  const prof = await admin('POST', `/api/proyectos/${pid}/profesionales`, { clave: 'RPR', nombres: 'Rosa Prado Rojas', perfil: 'Desarrolladora', contrato_numero: '778-2027-TEST', adenda_inicio: '2027-01-01', adenda_plazo_dias: 90, linea_base: abierta });
  assert.equal(prof.estado, 200, JSON.stringify(prof.cuerpo));
  const cid = prof.cuerpo.consultor.consultor_id;
  lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.equal((await admin('POST', `/api/proyectos/${pid}/linea-base/asignar`, { consultor_id: cid, entregables: lb.map((e) => ({ entregable_id: e.entregable_id, revision: e.revision })) })).estado, 200);
  // corrección en la revisión de consistencia: con revisión optimista y hallazgos resueltos
  lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  const uno = lb.find((e) => e.requerimiento_codigo === '30A');
  assert.equal((await admin('PATCH', `/api/linea-base/${uno.entregable_id}`, { avance_corte: 100, avance_inferido: 0, hallazgos: null, motivo: 'Avance confirmado con la profesional', revision: 999 })).estado, 409);
  assert.equal((await admin('PATCH', `/api/linea-base/${uno.entregable_id}`, { avance_corte: 100, avance_inferido: 0, hallazgos: null, motivo: 'Avance confirmado con la profesional', revision: uno.revision })).estado, 200);
  // el plan: una actividad nueva (sin base); el requerimiento por conformidad queda sin actividad
  const act = await admin('POST', `/api/formulacion/${cid}/actividades`, { descripcion: 'Capacitación a usuarios', producto: 'Guía de usuario', dias_plan: 3 });
  assert.equal(act.estado, 200, JSON.stringify(act.cuerpo));
  let cot = (await admin('GET', `/api/proyectos/${pid}/cotejo/${cid}`)).cuerpo;
  assert.deepEqual(cot.filas.map((f) => f.tipo).sort(), ['HUECO', 'NUEVA', 'REFERENCIA']);
  assert.equal(cot.filas.find((f) => f.tipo === 'HUECO').sugerencia.acciones[0], 'Presentar para revisión');
  assert.equal((await admin('POST', `/api/formulacion/${cid}/transicion`, { accion: 'ENVIAR' })).estado, 200);
  const bloqueo = await admin('POST', `/api/formulacion/${cid}/transicion`, { accion: 'APROBAR_JEFE' });
  assert.equal(bloqueo.estado, 409);
  assert.match(bloqueo.cuerpo.error, /no pasa a aprobación/);
  // el error señala qué corregir y dónde: cada actividad pendiente con su sugerencia, el proyecto y el profesional
  const pend = bloqueo.cuerpo.pendientes;
  assert.deepEqual([pend.tipo, pend.proyecto_id, pend.consultor_id, pend.items.length], ['COTEJO', pid, cid, 1]);
  assert.deepEqual([pend.items[0].entregable_id, pend.items[0].situacion, pend.items[0].acciones[0]], [uno.entregable_id, 'POR_CONFORMIDAD', 'Presentar para revisión']);
  assert.ok(pend.items[0].sugerencia && pend.items[0].nombre, 'trae el nombre y la sugerencia');
  assert.equal((await admin('GET', `/api/formulacion/${cid}`)).cuerpo.cotejo.huecos, 1);
  // exclusión justificada (control de cambios con su motivo): el plan pasa
  assert.equal((await admin('POST', `/api/proyectos/${pid}/cotejo/${cid}/exclusion`, { entregable_id: uno.entregable_id, motivo: 'corto' })).estado, 400);
  assert.equal((await admin('POST', `/api/proyectos/${pid}/cotejo/${cid}/exclusion`, { entregable_id: uno.entregable_id, motivo: 'La conformidad la tramita el área usuaria en este periodo' })).estado, 200);
  cot = (await admin('GET', `/api/proyectos/${pid}/cotejo/${cid}`)).cuerpo;
  assert.equal(cot.resumen.huecos, 0);
  assert.equal(cot.filas.find((f) => f.tipo === 'EXCLUIDA').exclusion.motivo, 'La conformidad la tramita el área usuaria en este periodo');
  assert.equal((await admin('POST', `/api/formulacion/${cid}/transicion`, { accion: 'APROBAR_JEFE' })).estado, 200);
});

test('el corte de la línea base se toma del nombre del documento (« - 041226» = 04/12/2026) si no lo dice', async () => {
  const { crearLineaBase } = require('../server/linea-base');
  const contrataciones = { tomarTemporal: () => ({ buffer: Buffer.from('x'), nombre: 'CONSOLIDADO DEL DESARROLLO - 041226.xlsx' }) };
  const lbs = crearLineaBase({ servicio: {}, repo: {}, almacen: {}, contrataciones, leerDocumento: async () => ({ tipo: 'tablas', hojas: [{ nombre: 'H', filas: [['N°', 'Cód. req.', 'Requerimiento', 'Desarrollador / Analista', 'Actividad', 'Estado desarrollo', 'Estado', 'Porcentaje desarrollo'], [1, '5', 'Módulo', 'Ana Ruiz', 'Desarrollo', 'Terminado', 'Validado', 1]] }] }) });
  const r = await lbs.leer('tok', { usuario: 'admin' });
  assert.deepEqual([r.origen, r.fecha_corte, r.hoja], ['CONSOLIDADO', '2026-12-04', 'H']);
});

test('asignar línea base: el responsable del documento se reconoce por el nombre del profesional (sin tildes, con erratas leves)', async () => {
  const { responsableEs } = await import('../public/js/vistas/linea-base-comun.js');
  const J = 'JENNRY YUNIOR MONTALBAN FARROÑAN';
  assert.equal(responsableEs('Jenrry Montalbán', J), true, 'nombre y apellido con una letra distinta y tilde');
  assert.equal(responsableEs('Montalbán', J), true);
  assert.equal(responsableEs('Alfred Sosa / Jenrry Montalban', J), true, 'uno de varios responsables');
  assert.equal(responsableEs('Alfred Sosa', J), false);
  assert.equal(responsableEs('Carlos Álvarez', J), false);
  assert.equal(responsableEs('Jenrry Martínez', J), false, 'todas las palabras deben ser suyas');
  assert.equal(responsableEs('', J), false);
  assert.equal(responsableEs('Desarrollador Full Stack', J), false, 'el perfil no cuenta');
});

test('API: con actividades suyas en la línea base, el profesional no se registra sin asignárselas; «Eliminar registro» da de baja un registro incompleto', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  base = `http://127.0.0.1:${servidor.address().port}`;
  const admin = cliente(); await admin.entrar('admin.lb@serfor.gob.pe', 'ClaveLineaBase2026');
  const entregables = [
    { requerimiento_grupo: 1, requerimiento_codigo: '17A', requerimiento_nombre: 'Concesiones forestales', nombre: 'Concesiones por proceso abreviado', responsable: 'Yunior Montalván', situacion_lb: 'EN_DESARROLLO', avance: 40, tipo: 'DESARROLLO' },
    { requerimiento_grupo: 2, requerimiento_codigo: '101A', requerimiento_nombre: 'DEMA', nombre: 'DEMA: formulación', responsable: 'Yunior Montalván', situacion_lb: 'CONCLUIDO', avance: 100, tipo: 'DESARROLLO' },
    { requerimiento_grupo: 3, requerimiento_codigo: '1A', requerimiento_nombre: 'Reportes', nombre: 'Reporte de resultados', responsable: 'Alfred Sosa', situacion_lb: 'OBSERVADO', avance: 80, tipo: 'DESARROLLO' },
  ];
  const p = await admin('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Continuo con registro y baja de profesionales', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continúa el contrato con adendas anterior', linea_base: { entregables } });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));
  const pid = p.cuerpo.proyecto_id;
  const alta = { nombres: 'Jennry Yunior Montalbán Farroñan', perfil: 'Desarrollador', contrato_numero: '123-2026-TEST-LB', adenda_numero: 1, adenda_inicio: '2027-01-01', adenda_plazo_dias: 60 };
  // sin asignar: 409 con sus actividades abiertas (la concluida es referencia; la de otro responsable no)
  const sin = await admin('POST', `/api/proyectos/${pid}/profesionales`, alta);
  assert.equal(sin.estado, 409);
  assert.equal(sin.cuerpo.requiereLineaBase, true);
  assert.deepEqual(sin.cuerpo.actividades.map((a) => a.requerimiento_codigo), ['17A']);
  // no quedó nada a medias
  assert.equal((await admin('GET', `/api/proyectos/${pid}/profesionales`)).cuerpo.length, 0);
  const ok = await admin('POST', `/api/proyectos/${pid}/profesionales`, { ...alta, linea_base: sin.cuerpo.actividades.map((a) => ({ entregable_id: a.entregable_id, revision: a.revision })) });
  assert.equal(ok.estado, 200, JSON.stringify(ok.cuerpo));
  assert.equal(ok.cuerpo.linea_base_asignada, 1);
  const cid = ok.cuerpo.consultor.consultor_id; const clave = ok.cuerpo.consultor.clave;
  let lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.equal(lb.find((e) => e.requerimiento_codigo === '17A').consultor_id, cid);
  // su cuenta de acceso (PROFESIONAL) se desactiva con la baja cuando la hace el Administrador
  const cuenta = await admin('POST', '/api/usuarios', { correo: 'montalban.lb@serfor.gob.pe', rol: 'PROFESIONAL', consultor_id: cid });
  assert.equal(cuenta.estado, 200, JSON.stringify(cuenta.cuerpo));
  // eliminar el registro: exige motivo; libera la línea base, la clave y el número de contrato
  assert.equal((await admin('POST', `/api/consultores/${cid}/eliminar-registro`, {})).estado, 400);
  const elim = await admin('POST', `/api/consultores/${cid}/eliminar-registro`, { motivo: 'Registro incompleto: prueba de baja' });
  assert.equal(elim.estado, 200, JSON.stringify(elim.cuerpo));
  assert.deepEqual([elim.cuerpo.adendas, elim.cuerpo.linea_base_liberada, elim.cuerpo.cuentas_desactivadas], [1, 1, 1]);
  const u = (await admin('GET', '/api/usuarios')).cuerpo.find((x) => x.correo === 'montalban.lb@serfor.gob.pe');
  assert.deepEqual([u.activo ? 1 : 0, u.consultor_id ?? null], [0, null]);
  assert.equal((await admin('GET', `/api/proyectos/${pid}/profesionales`)).cuerpo.length, 0);
  assert.equal((await admin('GET', `/api/adendas?proyecto_id=${pid}`)).cuerpo.length, 0);
  lb = (await admin('GET', `/api/linea-base?proyecto_id=${pid}`)).cuerpo;
  assert.equal(lb.find((e) => e.requerimiento_codigo === '17A').consultor_id ?? null, null);
  // se puede registrar de nuevo con la misma clave y el mismo contrato
  const otra = await admin('POST', `/api/proyectos/${pid}/profesionales`, { ...alta, clave, linea_base: sin.cuerpo.actividades.map((a) => ({ entregable_id: a.entregable_id })) });
  assert.equal(otra.estado, 200, JSON.stringify(otra.cuerpo));
  assert.equal(otra.cuerpo.consultor.clave, clave);
  // con actividades en su plan, el registro ya está en uso: no se elimina
  const cid2 = otra.cuerpo.consultor.consultor_id;
  assert.equal((await admin('POST', `/api/formulacion/${cid2}/actividades`, { descripcion: 'Completar concesiones', producto: 'Módulo en pruebas', dias_plan: 3 })).estado, 200);
  const usado = await admin('POST', `/api/consultores/${cid2}/eliminar-registro`, { motivo: 'Intento de baja con plan' });
  assert.equal(usado.estado, 409);
  assert.match(usado.cuerpo.error, /actividad\(es\) en su plan/);
});
