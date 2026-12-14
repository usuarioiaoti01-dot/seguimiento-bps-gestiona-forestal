'use strict';
/**
 * Registro del proyecto continuo, paso 2 (14/12/2026): el profesional se elige de la línea base (si trae a los
 * responsables) o se registra con sus documentos (TDR, OS, adendas o contrato; varios). Los documentos se leen sin que
 * exista el proyecto y el asistente de la línea base cruza el nombre del profesional con los responsables y su perfil y
 * TDR con los requerimientos; propone a quién se asigna cada actividad abierta.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-plb-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.plb@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveProfLb2026', ANTHROPIC_API_KEY: '', FECHA_CORTE_PRUEBA: '1',
});
const { crearApp } = require('../server/server');
const { tipoDeDocumento } = require('../server/proyectos');

function pdfConTexto(texto) {
  const t = `BT /F1 12 Tf 40 700 Td (${texto}) Tj ET`;
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${t.length}>>\nstream\n${t}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let c = '%PDF-1.4\n'; const pos = [];
  objs.forEach((o, i) => { pos.push(c.length); c += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = c.length;
  c += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(c, 'latin1');
}

test('tipo del documento del profesional por su nombre o su texto', () => {
  assert.equal(tipoDeDocumento('TDR analista programador.pdf'), 'TDR');
  assert.equal(tipoDeDocumento('Terminos de referencia.pdf'), 'TDR');
  assert.equal(tipoDeDocumento('OS 1279-2026.pdf'), 'ORDEN_SERVICIO');
  assert.equal(tipoDeDocumento('Adenda 04.pdf'), 'ADENDA');
  assert.equal(tipoDeDocumento('documento.pdf', 'ADENDA N° 04 AL CONTRATO N° 057-2026'), 'ADENDA');
  assert.equal(tipoDeDocumento('documento.pdf', 'TÉRMINOS DE REFERENCIA PARA LA CONTRATACIÓN'), 'TDR');
  assert.equal(tipoDeDocumento('documento.pdf', 'texto cualquiera'), null);
});

test('API: documentos del profesional sin proyecto y propuesta de la línea base cruzada con el profesional', async (t) => {
  const { app } = await crearApp();
  let servidor; await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const cliente = () => {
    let cookie = '';
    const f = async (metodo, ruta, cuerpo) => {
      const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
      const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
      const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
      return { estado: r.status, cuerpo: j };
    };
    f.pdf = async (nombre, texto) => { const r = await fetch(`${base}/api/documentos/temporales`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(nombre), Cookie: cookie }, body: pdfConTexto(texto) }); return (await r.json()).token; };
    f.entrar = async (correo, clave) => { const i = await f('POST', '/api/auth/ingresar', { correo, clave }); if (i.cuerpo.usuario.cambiarClave) await f('POST', '/api/auth/cambiar-clave', { actual: clave, nueva: `Nueva${Date.now()}x9` }); };
    return f;
  };
  const admin = cliente(); await admin.entrar('admin.plb@serfor.gob.pe', 'ClaveProfLb2026');
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.plb@serfor.gob.pe', nombre: 'Jefe PLB', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.plb@serfor.gob.pe', alta.cuerpo.clave_temporal);

  // documentos del profesional: se leen sin proyecto (la adenda se reconoce por su título)
  const texto = 'ADENDA N 04 AL CONTRATO N 057-2026-SERFOR. Conste por el presente documento la adenda que celebran el SERFOR y EL CONTRATISTA Alfred Sosa Ramos, identificado con DNI 40000001, para el servicio de desarrollo del modulo de planes de manejo forestal.';
  const tok = await admin.pdf('documento-profesional.pdf', texto);
  const leido = await admin('POST', '/api/profesionales/leer-documentos', { documentos: [{ token: tok }] });
  assert.equal(leido.estado, 200, JSON.stringify(leido.cuerpo));
  assert.equal(leido.cuerpo.documentos[0].tipo, 'ADENDA');
  assert.equal(leido.cuerpo.nombres, 'Alfred Sosa Ramos');
  assert.equal(leido.cuerpo.adenda.numero, 4);
  assert.ok(leido.cuerpo.clave);
  assert.ok(!JSON.stringify(leido.cuerpo).includes('40000001'), 'sin el DNI');
  assert.equal((await jefe('POST', '/api/profesionales/leer-documentos', { documentos: [{ token: tok }] })).estado, 403);
  assert.equal((await admin('POST', '/api/profesionales/leer-documentos', { documentos: [] })).estado, 400);

  // línea base con responsables
  const reg = await admin('POST', '/api/lineas-base', { nombre: 'Línea base con responsables', anio_referencia: 2026, entregables: [
    { edt: 'R01.1', requerimiento_grupo: 1, requerimiento_codigo: '9', requerimiento_nombre: 'Planes de manejo forestal', nombre: 'Bandeja de planes de manejo', situacion_lb: 'EN_DESARROLLO', responsable: 'Alfred Sosa' },
    { edt: 'R01.2', requerimiento_grupo: 1, requerimiento_codigo: '9', requerimiento_nombre: 'Planes de manejo forestal', nombre: 'Reportes de planes', situacion_lb: 'CONCLUIDO', responsable: 'Alfred Sosa' },
    { edt: 'R02.1', requerimiento_grupo: 2, requerimiento_codigo: '30', requerimiento_nombre: 'Guía de transporte', nombre: 'Emisión de la GTF', situacion_lb: 'POR_INICIAR', responsable: 'Egor Villanueva' },
  ] });
  assert.equal(reg.estado, 200, JSON.stringify(reg.cuerpo));
  const acts = (await admin('GET', `/api/lineas-base/${reg.cuerpo.linea_base_id}`)).cuerpo.entregables;
  const id = (edt) => acts.find((e) => e.edt === edt).entregable_id;

  // sin IA: lo que figura a nombre del profesional se propone y lo abierto se le asigna (lo concluido no)
  const sug = await admin('POST', '/api/lineas-base/sugerir', { proyecto: { nombre: 'Continuidad del sistema' }, lineas_base: [reg.cuerpo.linea_base_id], profesionales: [{ nombres: 'Alfred Sosa Ramos', perfil: 'Analista programador', contexto: leido.cuerpo.contexto }] });
  assert.equal(sug.estado, 200, JSON.stringify(sug.cuerpo));
  assert.deepEqual(sug.cuerpo.seleccion.sort(), [id('R01.1'), id('R01.2')].sort());
  assert.deepEqual(sug.cuerpo.asignacion, { [id('R01.1')]: 0 });
  assert.deepEqual(sug.cuerpo.coincidencias, [{ indice: 0, nombres: 'Alfred Sosa Ramos', actividades: 2 }]);
  assert.match(sug.cuerpo.requerimientos[0].motivo, /Figura como responsable/);
  // con un profesional que no figura, la propuesta sigue por palabras y, si hay un solo profesional, se le asigna
  const otro = await admin('POST', '/api/lineas-base/sugerir', { proyecto: { nombre: 'Emisión de la guía de transporte' }, lineas_base: [reg.cuerpo.linea_base_id], profesionales: [{ nombres: 'Persona Nueva Prueba', perfil: 'Desarrollador' }] });
  assert.deepEqual(otro.cuerpo.seleccion, [id('R02.1')]);
  assert.deepEqual(otro.cuerpo.asignacion, { [id('R02.1')]: 0 });
});
