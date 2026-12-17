'use strict';
// Eliminar proyecto (no es el cierre): baja lógica del proyecto y de lo que cuelga de él, con motivo y confirmación.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('API: eliminar un proyecto (baja lógica, distinta del cierre)', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-eliminar-'));
  Object.assign(process.env, {
    MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
    PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
    PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
    ADMIN_CORREO: 'admin.eliminar@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveEliminar2026x9', ANTHROPIC_API_KEY: '',
  });
  const { crearApp } = require('../server/server');
  const { aDia, aFecha, hoyLima } = require('../server/motor/calendario');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const { app } = await crearApp();
  let servidor;
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cliente = () => {
    let cookie = '';
    return async (metodo, ruta, cuerpo, tipo) => {
      const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
      return { estado: r.status, cuerpo: j };
    };
  };
  const api = cliente();
  const i = await api('POST', '/api/auth/ingresar', { correo: 'admin.eliminar@serfor.gob.pe', clave: 'ClaveEliminar2026x9' });
  if (i.cuerpo.usuario.cambiarClave) await api('POST', '/api/auth/cambiar-clave', { actual: 'ClaveEliminar2026x9', nueva: 'NuevaEliminar2026x9' });
  const pdf = async () => (await api('POST', '/api/documentos/temporales', PDF, 'application/pdf')).cuerpo.token;

  // proyecto con una OS notificada, un plan y la cuenta del profesional
  const pid = (await api('POST', '/api/proyectos', { nombre: 'Proyecto registrado por error' })).cuerpo.proyecto_id;
  const reg = (await api('POST', `/api/proyectos/${pid}/contrataciones`, { clave: 'PRE', nombres: 'Pedro Ramos Echevarría', numero: 'OS-EL-1', monto: 10000, plazo_dias: 60, entregables: [{ nombre: 'Producto 1', plazo_dias: 60, porcentaje_pago: 100 }], documentos: { TDR: await pdf(), ORDEN_SERVICIO: await pdf() } })).cuerpo;
  const kid = reg.contrato.contrato_id; const cid = reg.consultor.consultor_id;
  const ent = (await api('GET', `/api/contratos/${kid}/entregables`)).cuerpo;
  const n = await api('POST', `/api/contratos/${kid}/notificacion`, { fecha_notificacion: aFecha(aDia(hoyLima()) - 3), medio_notificacion: 'CORREO', documento: await pdf(), revision: ent.contrato.revision });
  assert.equal(n.estado, 200, JSON.stringify(n.cuerpo));
  const act = await api('POST', `/api/formulacion/${cid}/actividades`, { descripcion: 'Análisis', producto: 'Informe', dias_plan: 5, entregable_servicio_id: ent.entregables[0].entregable_servicio_id });
  assert.equal(act.estado, 200, JSON.stringify(act.cuerpo));
  const cta = await api('POST', '/api/usuarios/profesionales', { cuentas: [{ consultor_id: cid, correo: 'pedro.ramos@ejemplo.org' }] });
  assert.equal(cta.estado, 200, JSON.stringify(cta.cuerpo));

  // GF2026 no se elimina
  const gf = (await api('GET', '/api/proyectos')).cuerpo.find((p) => p.codigo === 'GF2026');
  if (gf) {
    const evGf = (await api('GET', `/api/proyectos/${gf.proyecto_id}/eliminacion`)).cuerpo;
    assert.equal(evGf.puede_eliminar, false);
    assert.equal((await api('POST', `/api/proyectos/${gf.proyecto_id}/eliminar`, { motivo: 'Prueba de que no se elimina', confirmar_codigo: 'GF2026', confirmar_trabajo: true, revision: gf.revision })).estado, 409);
  }

  // lo que sale con el proyecto
  const ev = (await api('GET', `/api/proyectos/${pid}/eliminacion`)).cuerpo;
  assert.equal(ev.puede_eliminar, true);
  assert.equal(ev.impacto.profesionales, 1);
  assert.equal(ev.impacto.contrataciones, 1);
  assert.equal(ev.impacto.actividades, 1);
  assert.equal(ev.impacto.cuentas, 1);
  assert.ok(ev.trabajo.some((x) => /en ejecución/.test(x)), 'advierte la OS en ejecución');
  assert.equal(ev._filas, undefined, 'no expone las filas internas');
  const codigo = ev.proyecto.codigo;

  // el Jefe de Proyecto no elimina
  const jefe = cliente();
  const cj = (await api('POST', '/api/usuarios', { correo: 'jefe.eliminar@ejemplo.net', nombre: 'Jefe', rol: 'JEFE_PROYECTO' })).cuerpo;
  await jefe('POST', '/api/auth/ingresar', { correo: 'jefe.eliminar@ejemplo.net', clave: cj.clave_temporal });
  await jefe('POST', '/api/auth/cambiar-clave', { actual: cj.clave_temporal, nueva: 'JefeEliminar2026x9' });
  assert.equal((await jefe('POST', `/api/proyectos/${pid}/eliminar`, { motivo: 'No debería poder', confirmar_codigo: codigo, confirmar_trabajo: true, revision: ev.proyecto.revision })).estado, 403);

  // validaciones: motivo, código, confirmación del trabajo y revisión
  const ok = { motivo: 'Proyecto registrado por error durante las pruebas', confirmar_codigo: codigo, confirmar_trabajo: true, revision: ev.proyecto.revision };
  assert.equal((await api('POST', `/api/proyectos/${pid}/eliminar`, { ...ok, motivo: 'corto' })).estado, 400);
  assert.equal((await api('POST', `/api/proyectos/${pid}/eliminar`, { ...ok, confirmar_codigo: 'PRY-0000-000' })).estado, 400);
  assert.equal((await api('POST', `/api/proyectos/${pid}/eliminar`, { ...ok, confirmar_trabajo: false })).estado, 400);
  assert.equal((await api('POST', `/api/proyectos/${pid}/eliminar`, { ...ok, revision: 999 })).estado, 409);

  const r = await api('POST', `/api/proyectos/${pid}/eliminar`, ok);
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.equal(r.cuerpo.profesionales, 1);

  // ya no se ve: lista de proyectos, tablero, estado general y su profesional; la cuenta queda desactivada
  assert.ok(!(await api('GET', '/api/proyectos')).cuerpo.some((p) => p.proyecto_id === pid));
  assert.ok(!(await api('GET', '/api/portafolio')).cuerpo.proyectos.some((p) => p.proyecto_id === pid));
  const est = (await api('GET', '/api/estado')).cuerpo;
  assert.ok(!JSON.stringify(est).includes('Pedro Ramos'), 'el profesional sale del estado general');
  assert.equal((await api('GET', `/api/proyectos/${pid}/eliminacion`)).estado, 404);
  const cuenta = (await api('GET', '/api/usuarios')).cuerpo.find((u) => u.correo === 'pedro.ramos@ejemplo.org');
  assert.ok(cuenta && !cuenta.activo, 'la cuenta del profesional queda desactivada');

  // queda en la bitácora con su motivo
  const bit = (await api('GET', `/api/bitacora?entidad=proyecto&entidad_id=${pid}`)).cuerpo;
  const filas = Array.isArray(bit) ? bit : bit.filas || bit.registros || [];
  assert.ok(filas.some((b) => /Eliminación del proyecto/.test(b.motivo || '')), 'bitácora con el motivo');

  // el código no se reutiliza y el número de la OS se puede registrar de nuevo
  const nuevo = (await api('POST', '/api/proyectos', { nombre: 'Proyecto registrado de nuevo' })).cuerpo;
  assert.notEqual(nuevo.codigo, codigo);
  const otra = await api('POST', `/api/proyectos/${nuevo.proyecto_id}/contrataciones`, { clave: 'PRE', nombres: 'Pedro Ramos Echevarría', numero: 'OS-EL-1', monto: 10000, plazo_dias: 60, entregables: [{ nombre: 'Producto 1', plazo_dias: 60, porcentaje_pago: 100 }], documentos: { TDR: await pdf(), ORDEN_SERVICIO: await pdf() } });
  assert.equal(otra.estado, 200, JSON.stringify(otra.cuerpo));
});
