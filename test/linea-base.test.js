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
    { edt: '1.1', nombre: 'Módulo de registro de planes de manejo', inicio: '2026-09-01', fin: '2026-10-30', responsable: 'Analista programador', avance: 100 },
    { edt: '1.2', nombre: 'Módulo de reportes', inicio: '2026-11-02', fin: '2026-12-15', responsable: 'Desarrollador', avance: 20 },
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

let base;
function cliente() {
  let cookie = '';
  const f = async (metodo, ruta, cuerpo, tipo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie, ...(tipo ? { 'X-Nombre': 'cronograma.csv' } : {}) }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { estado: r.status, cuerpo: j };
  };
  f.entrar = async (correo, clave) => { const i = await f('POST', '/api/auth/ingresar', { correo, clave }); if (i.cuerpo.usuario.cambiarClave) await f('POST', '/api/auth/cambiar-clave', { actual: clave, nueva: `Nueva${Date.now()}x9` }); };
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

  // continuo sin línea base o con otra modalidad: no se registra
  const datos = { tipo_registro: 'CONTINUO', nombre: 'Gestiona Forestal – segunda etapa', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continúa el contrato con adendas de GF2026', fecha_inicio: '2027-01-01', plazo_dias: 180 };
  assert.equal((await admin('POST', '/api/proyectos', datos)).estado, 400);
  assert.equal((await admin('POST', '/api/proyectos', { ...datos, modalidad: 'GESTION_INTERNA', linea_base: { entregables: leido.cuerpo.entregables } })).estado, 400);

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
  const docs = (await admin('GET', `/api/documentos?entidad=proyecto&entidad_id=${pid}`)).cuerpo;
  assert.equal(docs.find((d) => d.tipo === 'LINEA_BASE').nombre_original, 'cronograma.csv');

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
  const bit = (await admin('GET', '/api/bitacora?entidad=linea_base_entregable')).cuerpo;
  assert.ok((Array.isArray(bit) ? bit : bit.filas || []).some((b) => /Línea base asignada a MRV/.test(b.motivo || '')));
});
