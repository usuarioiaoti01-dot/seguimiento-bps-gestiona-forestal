'use strict';
/**
 * Corrección de los entregables de una Orden de Servicio cuando no coinciden con el TDR: vista previa, aplicación con
 * motivo, bloqueo de lo ya presentado, plazo total de la OS y cotejo con el TDR guardado (lectura simulada).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-corr-ent-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.corr@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveCorr2026x9', ANTHROPIC_API_KEY: '',
});
const { crearApp } = require('../server/server');
const { crearContrataciones } = require('../server/contrataciones');
const { aDia, aFecha, hoyLima } = require('../server/motor/calendario');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const HOY = hoyLima();
const haceDias = (n) => aFecha(aDia(HOY) - n);
const masDias = (f, n) => aFecha(aDia(f) + n);

test('corregir los entregables de una OS en ejecución: vista previa, motivo, bloqueo de lo presentado y bitácora', async (t) => {
  const { app } = await crearApp();
  let servidor;
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cliente = () => {
    let cookie = '';
    const f = async (metodo, ruta, cuerpo, tipo) => {
      const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
      return { estado: r.status, cuerpo: j };
    };
    f.entrar = async (correo, clave) => { const i = await f('POST', '/api/auth/ingresar', { correo, clave }); if (i.cuerpo.usuario.cambiarClave) await f('POST', '/api/auth/cambiar-clave', { actual: clave, nueva: `Nueva${Date.now()}x9` }); };
    f.pdf = async () => (await f('POST', '/api/documentos/temporales', PDF, 'application/pdf')).cuerpo.token;
    return f;
  };
  const admin = cliente(); await admin.entrar('admin.corr@serfor.gob.pe', 'ClaveCorr2026x9');
  const jefe = async (correo) => { const r = await admin('POST', '/api/usuarios', { correo, nombre: correo.split('@')[0], rol: 'JEFE_PROYECTO' }); const c = cliente(); await c.entrar(correo, r.cuerpo.clave_temporal); return { id: r.cuerpo.usuario.usuario_id, c }; };
  const ana = await jefe('ana.corr@serfor.gob.pe'); const beto = await jefe('beto.corr@serfor.gob.pe');
  const p = (await admin('POST', '/api/proyectos', { nombre: 'Desarrollo del visor espacial' })).cuerpo;
  const pid = p.proyecto_id;
  await admin('POST', `/api/proyectos/${pid}/equipo`, { usuario_id: ana.id, es_responsable: true });

  // OS de 152 días con cinco entregables a 30, 60, 90, 120 y 150 días (lo que el usuario encontró distinto del TDR)
  const ents = [30, 60, 90, 120, 150].map((d, i) => ({ nombre: `Informe ${i + 1}`, plazo_dias: d, porcentaje_pago: 20 }));
  const reg = (await ana.c('POST', `/api/proyectos/${pid}/contrataciones`, { clave: 'DSR', nombres: 'David Sanchez Rivera', numero: 'OS-CORR-1', monto: 45000, plazo_dias: 152, entregables: ents, documentos: { TDR: await ana.c.pdf(), ORDEN_SERVICIO: await ana.c.pdf() } })).cuerpo;
  const kid = reg.contrato.contrato_id;
  const leer = async () => (await ana.c('GET', `/api/contratos/${kid}/entregables`)).cuerpo;
  let d = await leer();
  assert.ok(d.verificar.some((x) => /vence a los 150 días y la Orden de Servicio a los 152/.test(x)), 'el servidor avisa que el último entregable no coincide con el plazo de la OS');
  assert.equal(d.tiene_tdr, true);

  // antes de notificar: se corrige con la misma ruta (plazo total y entregables)
  const lista0 = d.entregables.map((x) => ({ entregable_servicio_id: x.entregable_servicio_id, nombre: x.nombre, plazo_dias: x.plazo_dias, porcentaje_pago: x.porcentaje_pago }));
  const sinNotif = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: lista0 });
  assert.equal(sinNotif.estado, 200);
  assert.equal(sinNotif.cuerpo.notificada, false);

  const noti = await ana.c('POST', `/api/contratos/${kid}/notificacion`, { fecha_notificacion: haceDias(10), medio_notificacion: 'CORREO', documento: await ana.c.pdf(), revision: d.contrato.revision });
  assert.equal(noti.estado, 200, JSON.stringify(noti.cuerpo));
  d = await leer();
  const notif = d.contrato.fecha_notificacion;
  assert.equal(d.entregables[0].fecha_limite, masDias(notif, 30));

  // vista previa: no escribe; devuelve las fechas, los cambios y los errores
  const E = (n) => d.entregables.find((x) => x.numero === n);
  const corregida = [
    { entregable_servicio_id: E(1).entregable_servicio_id, nombre: E(1).nombre, plazo_dias: 20, porcentaje_pago: 20 },
    { entregable_servicio_id: E(2).entregable_servicio_id, nombre: E(2).nombre, fecha_limite: masDias(notif, 50), porcentaje_pago: 20 },
    { entregable_servicio_id: E(3).entregable_servicio_id, nombre: E(3).nombre, plazo_dias: 80, porcentaje_pago: 20 },
    { entregable_servicio_id: E(4).entregable_servicio_id, nombre: E(4).nombre, plazo_dias: 110, porcentaje_pago: 20 },
    { entregable_servicio_id: E(5).entregable_servicio_id, nombre: E(5).nombre, plazo_dias: 140, porcentaje_pago: 20 },
  ];
  const vp = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: corregida, plazo_dias: 140 });
  assert.equal(vp.estado, 200, JSON.stringify(vp.cuerpo));
  assert.deepEqual(vp.cuerpo.errores, []);
  assert.equal(vp.cuerpo.entregables[1].plazo_dias, 50, 'la fecha límite se reconcilia con el plazo');
  assert.equal(vp.cuerpo.entregables[0].fecha_limite, masDias(notif, 20));
  assert.equal(vp.cuerpo.cambios.filter((x) => x.tipo === 'PLAZO').length, 5);
  assert.ok(vp.cuerpo.cambios.some((x) => x.tipo === 'PLAZO_OS'));
  assert.equal(vp.cuerpo.fin, masDias(notif, 140));
  assert.equal((await leer()).entregables[0].plazo_dias, 30, 'la vista previa no cambió nada');
  // errores: plazos no crecientes, y plazo y fecha que no coinciden
  const mal = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: corregida.map((x, i) => (i === 2 ? { ...x, plazo_dias: 40 } : x)), plazo_dias: 140 });
  assert.ok(mal.cuerpo.errores.some((x) => /debe ser mayor que el del entregable anterior/.test(x)));
  const choque = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: corregida.map((x, i) => (i === 0 ? { ...x, plazo_dias: 20, fecha_limite: masDias(notif, 25) } : x)), plazo_dias: 140 });
  assert.ok(choque.cuerpo.errores.some((x) => /no coinciden/.test(x)));

  // aplicar: exige motivo, la revisión leída y permiso sobre el proyecto
  const cuerpo = { entregables: corregida, plazo_dias: 140, sustento: 'numeral 7.2', revision: d.contrato.revision };
  assert.equal((await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { ...cuerpo, motivo: 'corto' })).estado, 400);
  assert.equal((await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { ...cuerpo, motivo: 'Los plazos del TDR son 20, 50, 80, 110 y 140 días', revision: 1 })).estado, 409, 'revisión desactualizada');
  assert.equal((await beto.c('POST', `/api/contratos/${kid}/entregables/corregir`, { ...cuerpo, motivo: 'Los plazos del TDR son 20, 50, 80, 110 y 140 días' })).estado, 403, 'fuera del equipo del proyecto');
  const ok = await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { ...cuerpo, motivo: 'Los plazos del TDR son 20, 50, 80, 110 y 140 días' });
  assert.equal(ok.estado, 200, JSON.stringify(ok.cuerpo));
  d = await leer();
  assert.deepEqual(d.entregables.map((x) => x.plazo_dias), [20, 50, 80, 110, 140]);
  assert.equal(d.entregables[1].fecha_limite, masDias(notif, 50));
  assert.equal(d.contrato.plazo_dias, 140);
  assert.equal(d.contrato.fecha_fin, masDias(notif, 140));
  assert.deepEqual(d.verificar, [], 'ya no hay nada que verificar');
  assert.equal((await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { ...cuerpo, motivo: 'Los plazos del TDR son 20, 50, 80, 110 y 140 días', revision: d.contrato.revision })).estado, 400, 'sin cambios no se registra');
  const bit = (await admin('GET', `/api/bitacora?entidad=entregable_servicio&limite=50`)).cuerpo;
  assert.ok(bit.some((b) => /Corrección de los entregables de la Orden de Servicio N\.° OS-CORR-1 \(TDR: numeral 7\.2\)/.test(b.motivo || '') && b.accion === 'REPROGRAMAR'), 'la corrección queda en la bitácora con su sustento');
  assert.equal((await admin('GET', '/api/estado')).estado, 200);

  // un entregable ya presentado no se modifica ni se quita
  const x1 = E(1);
  const pres = await ana.c('POST', `/api/entregables/${x1.entregable_servicio_id}/presentar`, { fecha: HOY, documento: await ana.c.pdf(), revision: (await leer()).entregables[0].revision });
  assert.equal(pres.estado, 200, JSON.stringify(pres.cuerpo));
  d = await leer();
  const lista = d.entregables.map((x) => ({ entregable_servicio_id: x.entregable_servicio_id, nombre: x.nombre, plazo_dias: x.plazo_dias, porcentaje_pago: x.porcentaje_pago }));
  const tocar = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: lista.map((x, i) => (i === 0 ? { ...x, plazo_dias: 25 } : x)), plazo_dias: 140 });
  assert.ok(tocar.cuerpo.errores.some((x) => /El entregable 1 está presentado: no se modifica/.test(x)));
  const quitar = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: lista.slice(1), plazo_dias: 140 });
  assert.ok(quitar.cuerpo.errores.some((x) => /entregable 1 está presentado: no se puede quitar/.test(x)));
  // se puede corregir un pendiente y agregar uno nuevo al final; quitar solo los últimos
  const agrega = await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { entregables: [...lista.map((x, i) => (i === 4 ? { ...x, plazo_dias: 130 } : x)), { nombre: 'Informe de cierre', plazo_dias: 140, porcentaje_pago: 0 }], plazo_dias: 140, motivo: 'El TDR agrega un informe de cierre', revision: d.contrato.revision });
  assert.equal(agrega.estado, 200, JSON.stringify(agrega.cuerpo));
  d = await leer();
  assert.deepEqual(d.entregables.map((x) => [x.numero, x.plazo_dias]), [[1, 20], [2, 50], [3, 80], [4, 110], [5, 130], [6, 140]]);
  const lista2 = d.entregables.map((x) => ({ entregable_servicio_id: x.entregable_servicio_id, nombre: x.nombre, plazo_dias: x.plazo_dias, porcentaje_pago: x.porcentaje_pago }));
  const medio = await ana.c('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: lista2.filter((x, i) => i !== 2), plazo_dias: 140 });
  assert.ok(medio.cuerpo.errores.some((x) => /Solo se pueden quitar los últimos/.test(x)));
  const ultimo = await ana.c('POST', `/api/contratos/${kid}/entregables/corregir`, { entregables: lista2.slice(0, 5), plazo_dias: 140, motivo: 'El informe de cierre no figura en el TDR', revision: d.contrato.revision });
  assert.equal(ultimo.estado, 200, JSON.stringify(ultimo.cuerpo));
  assert.equal((await leer()).entregables.length, 5);
  // el cotejo lee el TDR guardado: con un PDF de prueba sin texto responde con un mensaje claro y no escribe
  assert.ok([400, 503].includes((await ana.c('POST', `/api/contratos/${kid}/entregables/cotejar-tdr`, {})).estado));
});

test('cotejo con el TDR: marca lo que difiere y propone la corrección (lectura simulada)', async () => {
  const k = { contrato_id: 7, consultor_id: 3, numero: 'OS-9', plazo_dias: 152, fecha_notificacion: '2026-12-07', estado_contratacion: 'EN_EJECUCION', tipo_documento: 'ORDEN_SERVICIO', revision: 1, activo: 1 };
  const e = (n, nombre, plazo, pct) => ({ entregable_servicio_id: 100 + n, contrato_id: 7, numero: n, nombre, plazo_dias: plazo, porcentaje_pago: pct, estado: 'PENDIENTE', revision: 1, activo: 1, fecha_limite: aFecha(aDia('2026-12-07') + plazo) });
  const datos = { contratos: [k], consultores: [{ consultor_id: 3, proyecto_id: 1, activo: 1 }], proyectos: [{ proyecto_id: 1, modalidad: 'ORDEN_SERVICIO', activo: 1 }], adendas: [], actividades: [], entregables_servicio: [e(1, 'Informe 1', 30, 20), e(2, 'Informe 2', 60, 20), e(3, 'Informe 3', 90, 20)] };
  const archivo = path.join(tmp, 'tdr.pdf'); fs.writeFileSync(archivo, PDF);
  const c = crearContrataciones({
    servicio: { datos: async () => datos }, repo: {},
    almacen: { vigente: (tipo, entidad) => (tipo === 'TDR' && entidad === 'contrato' ? { nombre_original: 'TDR.pdf' } : null), rutaAbsoluta: () => archivo },
    leerDocumento: async () => ({ texto: 'x'.repeat(200) }),
    extraerTdrConIA: async () => ({ tdr: { plazo_dias: 150, tipo_dias: 'CALENDARIO', entregables: [
      { numero: 1, nombre: 'Informe 1', plazo_dias: 20, porcentaje_pago: 20, plazo_texto: 'a los veinte (20) días calendario' },
      { numero: 2, nombre: 'Informe 2', plazo_dias: 60, porcentaje_pago: 30 },
      { numero: 3, nombre: 'Informe 3', fecha_limite: '2027-03-02', plazo_texto: 'hasta el 02/03/2027' },
      { numero: 4, nombre: 'Informe final', plazo_dias: 150, porcentaje_pago: 30 }] }, omitidos: 0 }),
  });
  const r = await c.cotejarTdr(7, { usuario: 'x' });
  assert.equal(r.hay_diferencias, true);
  assert.deepEqual(r.filas.map((f) => [f.numero, f.difiere.join(',')]), [[1, 'plazo'], [2, 'pago'], [3, 'plazo'], [4, 'falta_registrar']]);
  assert.equal(r.filas[2].tdr.plazo_dias, 85, 'la fecha del TDR se convierte en plazo desde la notificación');
  assert.equal(r.filas[0].tdr.plazo_texto, 'a los veinte (20) días calendario');
  assert.ok(r.advertencias.some((x) => /plazo total de 150 días y la Orden de Servicio está registrada con 152/.test(x)));
});
