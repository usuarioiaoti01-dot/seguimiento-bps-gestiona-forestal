'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-alertas-'));
process.env.MODO_DATOS = 'memoria';
process.env.ARCHIVO_DEMO = path.join(tmp, 'demo.json');
process.env.DOCUMENTOS_RAIZ = path.join(tmp, 'almacen');
const { crearRepositorio } = require('../server/datos');
const { crearServicio } = require('../server/servicio');

test('alertas vistas: la clave no cambia con los días; cada usuario quita las suyas y las puede volver a mostrar', async () => {
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  const { claveAlerta } = servicio;
  const base = { codigo: 'ENTREGABLE_EN_REVISION', consultor_id: 7 };
  assert.equal(claveAlerta({ ...base, titulo: 'Entregable 1 (Diagnóstico): sin conformidad ni observación hace 69 días (plazo: 7)' }),
    claveAlerta({ ...base, titulo: 'Entregable 1 (Diagnóstico): sin conformidad ni observación hace 70 días (plazo: 7)' }), 'al día siguiente es la misma alerta');
  assert.notEqual(claveAlerta({ ...base, titulo: 'Entregable 1 (Diagnóstico): sin conformidad hace 69 días' }), claveAlerta({ ...base, titulo: 'Entregable 2 (Módulo): sin conformidad hace 69 días' }), 'otro entregable, otra alerta');
  assert.equal(claveAlerta({ codigo: 'SIN_PARTE_DIARIO', consultor_id: 7, titulo: 'Sin partes diarios desde el inicio del servicio (69 días hábiles)' }),
    claveAlerta({ codigo: 'SIN_PARTE_DIARIO', consultor_id: 7, titulo: 'Sin partes diarios desde el inicio del servicio (71 días hábiles)' }));
  assert.equal(claveAlerta({ codigo: 'VIGENCIA', consultor_id: 7, titulo: 'Orden de Servicio vence el 23/12/2026' }), claveAlerta({ codigo: 'VIGENCIA', consultor_id: 7, titulo: 'Orden de Servicio vence el 24/12/2026' }));

  const ana = { usuario: 'ana@serfor.gob.pe', rol: 'JEFE_PROYECTO', origen: 'UI' };
  const beto = { usuario: 'beto@serfor.gob.pe', rol: 'JEFE_PROYECTO', origen: 'UI' };
  const c1 = claveAlerta({ ...base, titulo: 'Entregable 1 (Diagnóstico): sin conformidad hace 69 días' });
  const c2 = claveAlerta({ ...base, titulo: 'Entregable 2 (Módulo): sin conformidad hace 39 días' });
  const id = (await servicio.datos(true)).consultores[0].consultor_id;
  await assert.rejects(servicio.marcarAlertasVistas(id, [], ana), (e) => e.estado === 400);
  assert.deepEqual(await servicio.marcarAlertasVistas(id, [c1, c2, c1], ana), { quitadas: 2 });
  assert.deepEqual(await servicio.marcarAlertasVistas(id, [c1], ana), { quitadas: 0 }, 'marcarla otra vez no la duplica');
  assert.deepEqual((await repo.alertasVistas(ana.usuario, id)).map((x) => x.clave).sort(), [c1, c2].sort());
  assert.deepEqual(await repo.alertasVistas(beto.usuario, id), [], 'son de cada usuario');
  const bit = await repo.listarBitacora({ entidad: 'alerta_vista', limite: 10 });
  assert.ok(bit.length >= 2 && bit.every((b) => b.usuario === ana.usuario));
  assert.deepEqual(await servicio.restaurarAlertas(id, ana), { restauradas: 2 });
  assert.deepEqual(await repo.alertasVistas(ana.usuario, id), [], 'vuelven a mostrarse (baja lógica de las marcas)');
});

test('línea base: en la modalidad Orden de Servicio solo la tiene el proyecto que continúa uno anterior', async () => {
  const repo = await crearRepositorio();
  const servicio = crearServicio(repo);
  const admin = { usuario: 'a@serfor.gob.pe', nombre: 'Administrador', rol: 'ADMIN', origen: 'UI' };
  const base = { nombre: 'Servicio de prueba de línea base', area_tecnica: servicio.AREAS_TECNICAS[0], fecha_inicio: '2026-09-01', fecha_fin: '2026-12-31', modalidad: 'ORDEN_SERVICIO' };
  const nuevo = await servicio.crearEntidad('proyecto', base, admin);
  assert.equal(nuevo.con_linea_base, 0, 'un proyecto nuevo no tiene línea base');
  const cont = await servicio.crearEntidad('proyecto', { ...base, nombre: 'Continuidad de un servicio anterior', es_continuidad: 1 }, admin);
  assert.equal(cont.con_linea_base, 1, 'la continuidad sí');
  const proy = async (id) => (await servicio.datos(true)).proyectos.find((p) => p.proyecto_id === id);
  await servicio.actualizarEntidad('proyecto', cont.proyecto_id, { es_continuidad: 0, revision: cont.revision }, admin);
  assert.equal((await proy(cont.proyecto_id)).con_linea_base, 0, 'se puede corregir al editar');
  const gf = (await servicio.datos(true)).proyectos.find((p) => p.codigo === 'GF2026');
  await servicio.actualizarEntidad('proyecto', gf.proyecto_id, { es_continuidad: 0, revision: gf.revision }, admin);
  assert.equal((await proy(gf.proyecto_id)).con_linea_base, 1, 'el caso atípico GF2026 conserva su línea base');
});
