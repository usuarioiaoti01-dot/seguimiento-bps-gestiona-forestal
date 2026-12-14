'use strict';
/**
 * Conformación del proyecto (db/27, decisión del 14/12/2026): al registrarlo el Director OTI elige si es INDIVIDUAL
 * (por profesional: admite uno solo) o GRUPAL (varios profesionales al mismo tiempo; sin indicar = GRUPAL).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-conf-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.conf@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveConformacion2026', ANTHROPIC_API_KEY: '', FECHA_CORTE_PRUEBA: '1',
});
const { crearApp } = require('../server/server');

test('API: proyecto individual (un profesional) o grupal (varios); el individual rechaza un segundo profesional', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}`;
  let cookie = '';
  const api = async (metodo, ruta, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { estado: r.status, cuerpo: j };
  };
  const i = await api('POST', '/api/auth/ingresar', { correo: 'admin.conf@serfor.gob.pe', clave: 'ClaveConformacion2026' });
  if (i.cuerpo.usuario.cambiarClave) await api('POST', '/api/auth/cambiar-clave', { actual: 'ClaveConformacion2026', nueva: `Nueva${Date.now()}x9` });

  assert.equal((await api('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Proyecto con conformación inválida', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continuidad del contrato con adendas', conformacion: 'MIXTO' })).estado, 400);
  const p = await api('POST', '/api/proyectos', { tipo_registro: 'CONTINUO', nombre: 'Proyecto individual de prueba', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Continuidad del contrato con adendas', conformacion: 'INDIVIDUAL' });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));
  assert.equal(p.cuerpo.conformacion, 'INDIVIDUAL');
  const pid = p.cuerpo.proyecto_id;
  const alta = (clave, numero) => api('POST', `/api/proyectos/${pid}/profesionales`, { clave, nombres: `Profesional ${clave} Prueba`, perfil: 'Analista', contrato_numero: numero, adenda_inicio: '2026-12-01', adenda_plazo_dias: 60 });
  const uno = await alta('PUNO', 'CF-001');
  assert.equal(uno.estado, 200, JSON.stringify(uno.cuerpo));
  const dos = await alta('PDOS', 'CF-002');
  assert.equal(dos.estado, 409);
  assert.match(dos.cuerpo.error || JSON.stringify(dos.cuerpo), /individual/);

  // pasa a grupal: admite al segundo; con dos ya no puede volver a individual
  const leer = async () => (await api('GET', '/api/proyectos')).cuerpo.find((x) => x.proyecto_id === pid);
  assert.equal((await api('PATCH', `/api/proyectos/${pid}`, { conformacion: 'GRUPAL', revision: (await leer()).revision })).estado, 200);
  assert.equal((await alta('PDOS', 'CF-002')).estado, 200);
  const r = await api('PATCH', `/api/proyectos/${pid}`, { conformacion: 'INDIVIDUAL', revision: (await leer()).revision });
  assert.equal(r.estado, 409);

  // sin indicar = grupal (los proyectos de siempre no cambian)
  const g = await api('POST', '/api/proyectos', { nombre: 'Proyecto inmediato sin conformación', modalidad: 'ORDEN_SERVICIO' });
  assert.equal(g.estado, 200, JSON.stringify(g.cuerpo));
  assert.ok(!g.cuerpo.conformacion || g.cuerpo.conformacion === 'GRUPAL');
});
