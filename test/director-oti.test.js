'use strict';
// Cuarto perfil: Director OTI (db/22). Mismas prerrogativas que el Administrador, en la misma cuenta; al ingresar
// se elige con qué perfil se accede y se puede cambiar. Solo las cuentas de Administrador pueden tenerlo.
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-dir-'));
process.env.MODO_DATOS = 'memoria';
process.env.ARCHIVO_DEMO = path.join(tmp, 'demo.json');
process.env.DOCUMENTOS_RAIZ = path.join(tmp, 'almacen');
process.env.PLANES_PDF_DIR = path.join(tmp, 'planes-pdf');
process.env.CONTRATOS_PDF_DIR = path.join(tmp, 'contratos-pdf');
process.env.PLANES_ORIGEN_DIR = path.join(tmp, 'planes-origen');
process.env.DOCUMENTOS_DIR = path.join(tmp, 'documentos');
process.env.ADMIN_CORREO = 'director.principal@serfor.gob.pe';
process.env.ADMIN_CLAVE_INICIAL = 'ClaveDirector2026';
process.env.FECHA_CORTE_PRUEBA = '1';
process.env.ANTHROPIC_API_KEY = '';
const { crearApp } = require('../server/server');
const seg = require('../server/seguridad');

let base; let servidor; let principal;

function cliente() {
  let cookie = '';
  const llamar = async (metodo, ruta, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const t = await r.text();
    let j; try { j = JSON.parse(t); } catch { j = t; }
    return { estado: r.status, cuerpo: j };
  };
  llamar.entrar = async (correo, clave) => {
    const ing = await llamar('POST', '/api/auth/ingresar', { correo, clave });
    if (ing.estado === 200 && ing.cuerpo.usuario.cambiarClave) assert.equal((await llamar('POST', '/api/auth/cambiar-clave', { actual: clave, nueva: `Nueva${Date.now()}x9` })).estado, 200);
    return ing;
  };
  return llamar;
}

test.before(async () => {
  const { app } = await crearApp();
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
  principal = cliente();
});
test.after(() => servidor.close());

test('perfiles de una cuenta (puro): Administrador con la marca o principal → Director OTI y Administrador', () => {
  assert.deepEqual(seg.perfilesDe({ rol: 'ADMIN', correo: 'otro@serfor.gob.pe', director_oti: 0 }), ['ADMIN']);
  assert.deepEqual(seg.perfilesDe({ rol: 'ADMIN', correo: 'otro@serfor.gob.pe', director_oti: true }), ['DIRECTOR_OTI', 'ADMIN']);
  assert.deepEqual(seg.perfilesDe({ rol: 'ADMIN', correo: 'Director.Principal@serfor.gob.pe', director_oti: 0 }), ['DIRECTOR_OTI', 'ADMIN']);
  assert.deepEqual(seg.perfilesDe({ rol: 'JEFE_PROYECTO', correo: 'director.principal@serfor.gob.pe', director_oti: 1 }), ['JEFE_PROYECTO'], 'la marca no vale fuera de una cuenta de Administrador');
  assert.equal(seg.rolDePerfil('DIRECTOR_OTI'), 'ADMIN');
  assert.equal(seg.rolDePerfil('JEFE_PROYECTO'), 'JEFE_PROYECTO');
});

test('el administrador principal elige el perfil al ingresar; el Director OTI tiene los permisos del Administrador', async () => {
  const ing = await principal.entrar('director.principal@serfor.gob.pe', 'ClaveDirector2026');
  assert.equal(ing.estado, 200);
  assert.deepEqual(ing.cuerpo.usuario.perfiles, ['DIRECTOR_OTI', 'ADMIN']);
  assert.equal(ing.cuerpo.usuario.elegirPerfil, true);

  // la sesión no se guarda en caché ni se revalida (detrás de IIS un «304» devolvía la respuesta anterior a la elección)
  const cab = await fetch(`${base}/api/auth/yo`);
  assert.equal(cab.headers.get('cache-control'), 'no-store');
  assert.equal(cab.headers.get('etag'), null);

  let yo = (await principal('GET', '/api/auth/yo')).cuerpo.usuario;
  assert.equal(yo.elegirPerfil, true, 'tras cambiar la clave sigue pendiente elegir el perfil');
  assert.equal(yo.rol, 'ADMIN');

  // un perfil que la cuenta no tiene se rechaza
  assert.equal((await principal('POST', '/api/auth/perfil', { perfil: 'JEFE_PROYECTO' })).estado, 400);

  const el = await principal('POST', '/api/auth/perfil', { perfil: 'DIRECTOR_OTI' });
  assert.equal(el.estado, 200, JSON.stringify(el.cuerpo));
  assert.equal(el.cuerpo.usuario.perfil, 'DIRECTOR_OTI');
  yo = (await principal('GET', '/api/auth/yo')).cuerpo.usuario;
  assert.deepEqual([yo.perfil, yo.rol, yo.elegirPerfil], ['DIRECTOR_OTI', 'ADMIN', false]);

  // mismas prerrogativas que el Administrador: usuarios, proyectos, configuración del correo
  assert.equal((await principal('GET', '/api/usuarios')).estado, 200);
  assert.equal((await principal('GET', '/api/alertas-correo')).estado, 200);
  const p = await principal('POST', '/api/proyectos', { nombre: 'Proyecto creado por el Director OTI', con_profesionales: 0 });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));

  // cambia de perfil sin volver a ingresar y queda en la bitácora
  assert.equal((await principal('POST', '/api/auth/perfil', { perfil: 'ADMIN' })).estado, 200);
  yo = (await principal('GET', '/api/auth/yo')).cuerpo.usuario;
  assert.deepEqual([yo.perfil, yo.rol], ['ADMIN', 'ADMIN']);
  const bit = (await principal('GET', '/api/bitacora?entidad=sesion')).cuerpo;
  const motivos = (Array.isArray(bit) ? bit : bit.filas || []).map((b) => b.motivo);
  assert.ok(motivos.includes('Ingresó con el perfil Director OTI') && motivos.includes('Ingresó con el perfil Administrador'), JSON.stringify(motivos.slice(0, 5)));
});

test('solo las cuentas de Administrador pueden tener el perfil Director OTI; el principal lo tiene siempre', async () => {
  const lista = (await principal('GET', '/api/usuarios')).cuerpo;
  const yo = lista.find((u) => u.correo === 'director.principal@serfor.gob.pe');
  assert.deepEqual([yo.director_oti, yo.principal], [1, true]);

  // un Jefe de Proyecto no puede tenerlo
  assert.equal((await principal('POST', '/api/usuarios', { correo: 'jefe.dir@serfor.gob.pe', nombre: 'Jefe Prueba', rol: 'JEFE_PROYECTO', director_oti: 1 })).estado, 400);
  const jefe = await principal('POST', '/api/usuarios', { correo: 'jefe.dir@serfor.gob.pe', nombre: 'Jefe Prueba', rol: 'JEFE_PROYECTO' });
  assert.equal(jefe.estado, 200);
  assert.equal((await principal('PATCH', `/api/usuarios/${jefe.cuerpo.usuario.usuario_id}`, { director_oti: 1 })).estado, 400);

  // otro Administrador: se le da el perfil, ingresa eligiéndolo y, si deja de ser Administrador, lo pierde
  const otro = await principal('POST', '/api/usuarios', { correo: 'admin.dos@serfor.gob.pe', nombre: 'Admin Dos', rol: 'ADMIN', director_oti: 1 });
  assert.equal(otro.estado, 200, JSON.stringify(otro.cuerpo));
  assert.equal(otro.cuerpo.usuario.director_oti, 1);
  const c2 = cliente();
  const ing = await c2.entrar('admin.dos@serfor.gob.pe', otro.cuerpo.clave_temporal);
  assert.deepEqual(ing.cuerpo.usuario.perfiles, ['DIRECTOR_OTI', 'ADMIN']);
  assert.equal((await c2('POST', '/api/auth/perfil', { perfil: 'DIRECTOR_OTI' })).estado, 200);
  const id = otro.cuerpo.usuario.usuario_id;
  const deg = await principal('PATCH', `/api/usuarios/${id}`, { rol: 'JEFE_PROYECTO' });
  assert.equal(deg.estado, 200);
  assert.equal(deg.cuerpo.usuario.director_oti, 0);
  const yo2 = (await c2('GET', '/api/auth/yo')).cuerpo.usuario;
  assert.deepEqual([yo2.perfil, yo2.rol, yo2.perfiles, yo2.elegirPerfil], ['JEFE_PROYECTO', 'JEFE_PROYECTO', ['JEFE_PROYECTO'], false], 'la sesión abierta pierde el perfil de inmediato');
  assert.equal((await c2('GET', '/api/usuarios')).estado, 403);

  // el principal no puede quitarse el perfil (lo ignora) ni nadie cambiar el de su propia cuenta
  const r = await principal('PATCH', `/api/usuarios/${yo.usuario_id}`, { director_oti: 0 });
  assert.equal(r.estado, 200);
  assert.equal(r.cuerpo.usuario.director_oti, 1);
});

test('una cuenta con un solo perfil no elige nada al ingresar', async () => {
  const nu = await principal('POST', '/api/usuarios', { correo: 'admin.tres@serfor.gob.pe', nombre: 'Admin Tres', rol: 'ADMIN' });
  const c3 = cliente();
  const ing = await c3.entrar('admin.tres@serfor.gob.pe', nu.cuerpo.clave_temporal);
  assert.deepEqual([ing.cuerpo.usuario.perfiles, ing.cuerpo.usuario.elegirPerfil], [['ADMIN'], false]);
  assert.equal((await c3('POST', '/api/auth/perfil', { perfil: 'DIRECTOR_OTI' })).estado, 400);
});
