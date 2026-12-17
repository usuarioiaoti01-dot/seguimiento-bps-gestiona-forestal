'use strict';
/**
 * Registro del proyecto desde su Orden de Servicio y su TDR (server/proyectos.js): periodo calculado con el inicio
 * y el plazo, documentos del proyecto en el almacén (la OS confidencial) y lectura de los PDF con o sin IA.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-proyectos-'));
Object.assign(process.env, {
  MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
  PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
  PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
  ADMIN_CORREO: 'admin.proyectos@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveProyectos2026x', ANTHROPIC_API_KEY: '',
});
const { crearApp } = require('../server/server');
const { crearProyectos, extraerDatosSinIA, finPorPlazo, plazoDe } = require('../server/proyectos');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
let base; let servidor;

function cliente() {
  let cookie = '';
  const llamar = async (metodo, ruta, cuerpo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
    return { estado: r.status, cuerpo: j };
  };
  llamar.entrar = async (correo, clave) => {
    const ing = await llamar('POST', '/api/auth/ingresar', { correo, clave });
    if (ing.cuerpo.usuario && ing.cuerpo.usuario.cambiarClave) await llamar('POST', '/api/auth/cambiar-clave', { actual: clave, nueva: `Nueva${Date.now()}x9` });
    return ing;
  };
  llamar.cookie = () => cookie;
  llamar.pdf = async (nombre = 'documento.pdf') => {
    const r = await fetch(`${base}/api/documentos/temporales`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(nombre), Cookie: cookie }, body: PDF });
    return (await r.json()).token;
  };
  return llamar;
}
let admin;

test.before(async () => {
  const { app } = await crearApp();
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
  admin = cliente();
  assert.equal((await admin.entrar('admin.proyectos@serfor.gob.pe', 'ClaveProyectos2026x')).estado, 200);
});
test.after(() => servidor.close());

const TDR = `TÉRMINOS DE REFERENCIA
1. DENOMINACIÓN DE LA CONTRATACIÓN
Servicio de mejoras al aplicativo SISCATE de la Dirección de Fortalecimiento de Capacidades.
2. ÁREA USUARIA
Dirección de Fortalecimiento de Capacidades
3. ANTECEDENTES
La Dirección de Fortalecimiento de Capacidades utiliza el Sistema de Registros y Reportes de Capacitaciones y Asistencias Técnicas (SISCATE) para la gestión integral de los eventos de capacitación.
4. OBJETIVO GENERAL
Contar con el análisis, desarrollo y mantenimiento del SISCATE.
5. PLAZO DE EJECUCIÓN
El plazo de ejecución del servicio es de noventa (90) días calendario, contados desde el día siguiente de notificada la orden.
6. FUENTE DE FINANCIAMIENTO
Recursos Ordinarios.
`;
const OS = `ORDEN DE SERVICIO N° 0001234-2026
Concepto: servicio de mejoras al aplicativo SISCATE
Plazo de ejecución: 90 días calendario
Correo: alguien@ejemplo.com DNI 12345678
`;

test('lectura sin IA: nombre, unidad usuaria, objetivo, descripción, financiamiento, plazo y número de la OS', () => {
  const r = extraerDatosSinIA({ tdr: TDR, os: OS });
  assert.equal(r.nombre, 'Servicio de mejoras al aplicativo SISCATE de la Dirección de Fortalecimiento de Capacidades.');
  assert.equal(r.unidad_usuaria, 'Dirección de Fortalecimiento de Capacidades');
  assert.match(r.descripcion, /^La Dirección de Fortalecimiento de Capacidades utiliza el Sistema/);
  assert.equal(r.objetivo, 'Contar con el análisis, desarrollo y mantenimiento del SISCATE.');
  assert.equal(r.financiador, 'Recursos Ordinarios.');
  assert.equal(r.plazo_dias, 90);
  assert.equal(r.numero_os, '0001234-2026');
  // sin datos reconocibles: todo null
  const vacio = extraerDatosSinIA({ tdr: 'texto sin estructura', os: '' });
  assert.equal(vacio.nombre, null); assert.equal(vacio.plazo_dias, null);
  // los días hábiles no son el plazo calendario
  assert.equal(plazoDe('Plazo de revisión: 5 días hábiles. Plazo de ejecución: 60 días calendario.'), 60);
});

test('periodo: fin = inicio + plazo − 1 (días calendario)', () => {
  assert.equal(finPorPlazo('2026-08-24', 90), '2026-11-21');
  assert.equal(finPorPlazo('2026-12-31', 1), '2026-12-31');
  assert.throws(() => finPorPlazo('', 30), /fecha de inicio/);
  assert.throws(() => finPorPlazo('2026-08-24', 0), /días calendario/);
  assert.throws(() => finPorPlazo('2026-08-24', 2.5), /días calendario/);
});

test('API: registrar proyecto con OS y TDR calcula el periodo y guarda los documentos (OS confidencial)', async () => {
  const r = await admin('POST', '/api/proyectos', {
    nombre: 'Mejoras al Aplicativo SISCATE', modalidad: 'ORDEN_SERVICIO', unidad_usuaria: 'Dirección de Fortalecimiento de Capacidades',
    fecha_inicio: '2026-08-24', plazo_dias: 90, objetivo: 'Análisis y desarrollo del SISCATE',
    documentos: { TDR: await admin.pdf('tdr-siscate.pdf'), ORDEN_SERVICIO: await admin.pdf('os-siscate.pdf') },
  });
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.equal(String(r.cuerpo.fecha_fin).slice(0, 10), '2026-11-21');
  assert.equal(r.cuerpo.documentos.length, 2);
  assert.deepEqual(r.cuerpo.documentos_pendientes, []);
  const p = (await admin('GET', '/api/proyectos')).cuerpo.find((x) => x.proyecto_id === r.cuerpo.proyecto_id);
  assert.deepEqual(p.documentos.map((d) => d.tipo).sort(), ['ORDEN_SERVICIO', 'TDR']);
  assert.equal(p.documentos.find((d) => d.tipo === 'TDR').nombre_original, 'tdr-siscate.pdf');
  const docs = (await admin('GET', `/api/documentos?entidad=proyecto&entidad_id=${p.proyecto_id}`)).cuerpo;
  assert.equal(docs.find((d) => d.tipo === 'ORDEN_SERVICIO').confidencial, true);
  assert.equal(docs.find((d) => d.tipo === 'TDR').confidencial, false);

  // un Jefe de Proyecto fuera del equipo no ve el proyecto ni sus documentos (17/12/2026: solo los que tiene designados)
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.proyectos@serfor.gob.pe', nombre: 'Jefe de prueba', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.proyectos@serfor.gob.pe', alta.cuerpo.clave_temporal);
  assert.equal((await jefe('GET', '/api/proyectos')).cuerpo.find((x) => x.proyecto_id === p.proyecto_id), undefined);
  assert.equal((await jefe('GET', `/api/documentos?entidad=proyecto&entidad_id=${p.proyecto_id}`)).estado, 403);
  assert.equal((await jefe('GET', `/api/documentos/${docs.find((d) => d.tipo === 'TDR').documento_id}/archivo`)).estado, 403, 'ni los TDR');
  // solo el Administrador registra proyectos o lee sus documentos para registrarlos
  assert.equal((await jefe('POST', '/api/proyectos', { nombre: 'No permitido' })).estado, 403);
  assert.equal((await jefe('POST', '/api/proyectos/leer-documentos', { documentos: {} })).estado, 403);

  // editar: el plazo recalcula el fin con el inicio registrado; un documento nuevo es otra versión
  const e = await admin('PATCH', `/api/proyectos/${p.proyecto_id}`, { plazo_dias: 120, revision: p.revision, documentos: { TDR: await admin.pdf('tdr-v2.pdf') } });
  assert.equal(e.estado, 200, JSON.stringify(e.cuerpo));
  assert.equal(String(e.cuerpo.fecha_fin).slice(0, 10), '2026-12-21');
  assert.equal(e.cuerpo.documentos[0].version, 2);
  // el inicio enviado manda sobre el registrado
  const e2 = await admin('PATCH', `/api/proyectos/${p.proyecto_id}`, { fecha_inicio: '2026-09-01', plazo_dias: 30, revision: e.cuerpo.revision });
  assert.equal(String(e2.cuerpo.fecha_fin).slice(0, 10), '2026-09-30');
  // sin plazo, la edición no toca el fin
  const e3 = await admin('PATCH', `/api/proyectos/${p.proyecto_id}`, { objetivo: 'Otro objetivo', revision: e2.cuerpo.revision });
  assert.equal(String(e3.cuerpo.fecha_fin).slice(0, 10), '2026-09-30');
});

test('API: en la modalidad contrato con adendas la adenda se guarda como tercer documento del proyecto', async () => {
  const r = await admin('POST', '/api/proyectos', {
    nombre: 'Proyecto atípico con adendas', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Contrato con adendas sucesivas, como GF2026',
    documentos: { TDR: await admin.pdf('tdr.pdf'), ORDEN_SERVICIO: await admin.pdf('os.pdf'), ADENDA: await admin.pdf('adenda-02.pdf') },
  });
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.deepEqual(r.cuerpo.documentos_pendientes, []);
  const p = (await admin('GET', '/api/proyectos')).cuerpo.find((x) => x.proyecto_id === r.cuerpo.proyecto_id);
  assert.deepEqual(p.documentos.map((d) => d.tipo).sort(), ['ADENDA', 'ORDEN_SERVICIO', 'TDR']);
  assert.equal(p.documentos.find((d) => d.tipo === 'ADENDA').nombre_original, 'adenda-02.pdf');
});

test('API: el plazo exige inicio y debe ser válido; sin documentos el proyecto se registra igual', async () => {
  assert.equal((await admin('POST', '/api/proyectos', { nombre: 'Proyecto sin inicio', plazo_dias: 30 })).estado, 400);
  assert.equal((await admin('POST', '/api/proyectos', { nombre: 'Proyecto con plazo raro', fecha_inicio: '2026-08-01', plazo_dias: -3 })).estado, 400);
  assert.equal((await admin('POST', '/api/proyectos', { nombre: 'Proyecto con token falso', documentos: { TDR: 'no-existe' } })).estado, 400);
  const r = await admin('POST', '/api/proyectos', { nombre: 'Gestión interna de prueba', modalidad: 'GESTION_INTERNA', fecha_inicio: '2026-08-01' });
  assert.equal(r.estado, 200);
  assert.equal(r.cuerpo.fecha_fin ?? null, null);
  assert.deepEqual(r.cuerpo.documentos, []);
  // un PDF sin texto: se informa y no se propone nada
  const leido = await admin('POST', '/api/proyectos/leer-documentos', { documentos: { TDR: await admin.pdf('escaneado.pdf') } });
  assert.equal(leido.estado, 200);
  assert.equal(leido.cuerpo.origen, null);
  assert.match(leido.cuerpo.advertencias[0], /No se pudo leer texto/);
  assert.equal((await admin('POST', '/api/proyectos/leer-documentos', { documentos: {} })).estado, 400);
});

test('lectura de documentos: la IA manda, el texto completa lo que falta y, si la IA falla, se usa el texto', async () => {
  const temporales = { t1: { nombre: 'tdr.pdf', buffer: Buffer.from('TDR') }, o1: { nombre: 'os.pdf', buffer: Buffer.from('OS') } };
  const contrataciones = { tomarTemporal: (tok) => { if (!temporales[tok]) throw Object.assign(new Error('Adjunte'), { estado: 400 }); return temporales[tok]; }, liberarTemporal: () => {} };
  const leerDocumento = async (buf) => ({ texto: String(buf) === 'TDR' ? TDR : OS });
  let enviado = '';
  const conIA = crearProyectos({ servicio: {}, almacen: {}, contrataciones, leerDocumento, extraerConIA: async ({ texto }) => { enviado = texto; return { proyecto: { nombre: 'Mejoras al Aplicativo SISCATE', objetivo: null, plazo_dias: 120 }, omitidos: 2 }; } });
  const r = await conIA.leerDocumentos({ TDR: 't1', ORDEN_SERVICIO: 'o1' }, { usuario: 'admin' });
  assert.equal(r.origen, 'IA');
  assert.equal(r.nombre, 'Mejoras al Aplicativo SISCATE'); // de la IA
  assert.equal(r.plazo_dias, 120); // la IA manda
  assert.equal(r.objetivo, 'Contar con el análisis, desarrollo y mantenimiento del SISCATE.'); // la IA no lo dio: del texto
  assert.equal(r.datos_personales_omitidos, 2);
  assert.match(enviado, /=== ORDEN DE SERVICIO ===[\s\S]*=== TÉRMINOS DE REFERENCIA ===/);

  const iaCaida = crearProyectos({ servicio: {}, almacen: {}, contrataciones, leerDocumento, extraerConIA: async () => { throw new Error('sin conexión'); } });
  const r2 = await iaCaida.leerDocumentos({ TDR: 't1', ORDEN_SERVICIO: 'o1' }, { usuario: 'admin' });
  assert.equal(r2.origen, 'TEXTO');
  assert.equal(r2.plazo_dias, 90);
  assert.match(r2.advertencias.join(' '), /No se pudo usar el asistente de IA \(sin conexión\)/);
});

// ---------------------------------------------------------------- modalidad contrato con adendas: la adenda como tercer documento
const ADENDA = 'ADENDA N° 02 AL CONTRATO N° 057-2026-MIDAGRI-SERFOR\nCLÁUSULA SEGUNDA: Se amplía el plazo del contrato por sesenta (60) días calendario, del 01/11/2026 al 30/12/2026, por un monto de S/ 12,000.00.';

test('lectura sin IA de la adenda: número, contrato, periodo y plazo (fechas numéricas o en letras)', () => {
  const { datosAdendaSinIA, aFechaTexto } = require('../server/proyectos');
  assert.deepEqual(datosAdendaSinIA(ADENDA), { numero: '2', contrato: '057-2026-MIDAGRI-SERFOR', fecha_inicio: '2026-11-01', fecha_fin: '2026-12-30', plazo_dias: 60 });
  assert.deepEqual(datosAdendaSinIA('Adenda Nro. 3 al Contrato Nro. 123. Vigencia desde el 1 de diciembre de 2026 hasta el 28 de febrero de 2027.'),
    { numero: '3', contrato: '123', fecha_inicio: '2026-12-01', fecha_fin: '2027-02-28', plazo_dias: 90 }, 'sin plazo escrito, se cuenta del inicio al fin');
  assert.equal(aFechaTexto('31/02/2026'), null, 'fecha imposible');
  assert.equal(datosAdendaSinIA('texto sin datos de adenda'), null);
  assert.equal(extraerDatosSinIA({ tdr: 'sin plazo', adenda: ADENDA }).plazo_dias, 60, 'sin plazo en la OS ni en el TDR, se toma el de la adenda');
  assert.equal(extraerDatosSinIA({ tdr: TDR, os: OS, adenda: ADENDA }).plazo_dias, 90, 'la OS manda en el plazo del proyecto');
  const conContrato = extraerDatosSinIA({ tdr: 'sin plazo', contrato: 'CONTRATO N° 045-2026-SERFOR. OBJETO DEL CONTRATO: Desarrollo del sistema.\nEl plazo de ejecución es de ciento veinte (120) días calendario.' });
  assert.deepEqual([conContrato.numero_contrato, conContrato.plazo_dias], ['045-2026-SERFOR', 120], 'del contrato: su número y, sin OS, el plazo');
});

test('lectura sin IA de la adenda: manda el «periodo de la ampliación», no el de la adenda anterior que cita primero', () => {
  const { datosAdendaSinIA } = require('../server/proyectos');
  const texto = 'ADENDA N° 04 AL CONTRATO N° 040-2026-MIDAGRI-SERFOR-PKFW. ANTECEDENTES: las partes suscribieron la Adenda N° 03 con el objeto de ampliar el plazo de ejecución del CONTRATO, por el periodo de treinta (30) días calendario, desde el 15 de octubre de 2026 hasta el 13 de noviembre de 2026. CLÁUSULA: se amplía el plazo original, conforme al siguiente detalle: A) PERIODO DE LA AMPLIACIÓN El periodo de ampliación para la ejecución del servicio es del 14 de noviembre de 2026 hasta el 31 de diciembre de 2026.';
  const r = datosAdendaSinIA(texto);
  assert.deepEqual([r.numero, r.fecha_inicio, r.fecha_fin, r.plazo_dias], ['4', '2026-11-14', '2026-12-31', 48]);
  // sin esa sección, el primer periodo del texto (como antes)
  const simple = datosAdendaSinIA('ADENDA N° 02 AL CONTRATO N° 057-2026. Se amplía el plazo desde el 01/01/2027 hasta el 31/03/2027, por noventa (90) días calendario.');
  assert.deepEqual([simple.fecha_inicio, simple.fecha_fin, simple.plazo_dias], ['2027-01-01', '2027-03-31', 90]);
});

test('lectura de documentos con adenda: va al asistente sin el monto y lo que lee la IA prevalece campo por campo', async () => {
  const temporales = { t1: { nombre: 'tdr.pdf', buffer: Buffer.from('TDR') }, o1: { nombre: 'os.pdf', buffer: Buffer.from('OS') }, a1: { nombre: 'adenda.pdf', buffer: Buffer.from('ADENDA') } };
  const contrataciones = { tomarTemporal: (tok) => temporales[tok], liberarTemporal: () => {} };
  const leerDocumento = async (buf) => ({ texto: { TDR, OS, ADENDA }[String(buf)] });
  let enviado = '';
  const p = crearProyectos({ servicio: {}, almacen: {}, contrataciones, leerDocumento, extraerConIA: async ({ texto }) => { enviado = texto; return { proyecto: { nombre: 'Gestiona Forestal', adenda: { fecha_fin: '2026-12-31' } } }; } });
  const r = await p.leerDocumentos({ TDR: 't1', ORDEN_SERVICIO: 'o1', ADENDA: 'a1' }, { usuario: 'admin' });
  assert.match(enviado, /=== ADENDA ===/);
  assert.doesNotMatch(enviado, /12,000/, 'el monto de la adenda no va al asistente');
  assert.deepEqual(r.adenda, { numero: '2', contrato: '057-2026-MIDAGRI-SERFOR', fecha_inicio: '2026-11-01', fecha_fin: '2026-12-31', plazo_dias: 60 });
  const sinAdenda = await p.leerDocumentos({ TDR: 't1', ORDEN_SERVICIO: 'o1' }, { usuario: 'admin' });
  assert.equal(sinAdenda.adenda, null);
});

// ---------------------------------------------------------------- Registrar profesional (contrato con adendas): datos desde su adenda
const ADENDA_PROF = 'ADENDA N° 02 AL CONTRATO N° 057-2026-MIDAGRI-SERFOR. Conste por el presente documento la adenda que celebran el SERFOR y EL CONTRATISTA, señor Kenyiyo Atuncar Quispe, identificado con DNI 12345678. Expediente N° 2026-0012345. Se amplía el plazo por noventa (90) días calendario, del 01/01/2027 al 31/03/2027, por S/ 30,000.00.';

test('leer la adenda del profesional: sin IA propone nombre, clave, contrato, expediente y periodo; a la IA va sin el monto', async () => {
  const servicio = { datos: async () => ({ proyectos: [{ proyecto_id: 1 }], consultores: [{ clave: 'KAQ' }], contratos: [{ numero: '057-2026-MIDAGRI-SERFOR' }] }) };
  const contrataciones = { tomarTemporal: () => ({ buffer: Buffer.from('x'), nombre: 'adenda-02.pdf' }) };
  const leerDocumento = async () => ({ texto: ADENDA_PROF });
  const r = await crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento }).leerDocumentoProfesional(1, 't', { usuario: 'admin' });
  assert.equal(r.origen, 'TEXTO');
  assert.equal(r.nombres, 'Kenyiyo Atuncar Quispe', 'en orden natural, como en la adenda');
  assert.equal(r.clave, 'KQ', 'KAQ ya existe: otra combinación de iniciales');
  assert.deepEqual([r.contrato_numero, r.expediente, r.adenda_numero, r.fecha_inicio, r.fecha_fin, r.plazo_dias], ['057-2026-MIDAGRI-SERFOR', '2026-0012345', 2, '2027-01-01', '2027-03-31', 90]);
  assert.match(r.advertencias.join(' '), /ya está registrado/, 'contrato repetido');
  let enviado = '';
  const conIA = crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento, extraerConIA: async ({ texto }, modo) => { enviado = `${modo}|${texto}`; return { profesional: { nombres: 'Kenyiyo Atuncar Quispe', perfil: 'Analista programador', fecha_suscripcion: '2026-12-20' } }; } });
  const r2 = await conIA.leerDocumentoProfesional(1, 't', { usuario: 'admin' });
  assert.match(enviado, /^adenda_profesional\|/);
  assert.doesNotMatch(enviado, /30,000/, 'el monto no va al asistente');
  assert.deepEqual([r2.origen, r2.perfil, r2.fecha_suscripcion, r2.fecha_inicio], ['IA', 'Analista programador', '2026-12-20', '2027-01-01'], 'lo que la IA no da, sale del texto');
  const vacio = await crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento: async () => ({ texto: '' }) }).leerDocumentoProfesional(1, 't', { usuario: 'admin' });
  assert.equal(vacio.origen, null);
  assert.match(vacio.advertencias[0], /complete los datos a mano/);
});

test('el número de la adenda es el de su título: si el asistente toma la adenda anterior que el documento cita, manda el título', async () => {
  const texto = 'ADENDA N° 04 AL CONTRATO N° 040-2026-MIDAGRI-SERFOR-PKFW\nConste por el presente documento la Adenda N° 04. Con fecha 02/10/2026 las partes suscribieron la Adenda N° 03 al Contrato N° 040-2026-MIDAGRI-SERFOR-PKFW. Se amplía el plazo de ejecución del CONTRATO por el periodo de treinta (30) días calendario, desde el 15 de octubre de 2026 hasta el 13 de noviembre de 2026.';
  const servicio = { datos: async () => ({ proyectos: [{ proyecto_id: 1 }], consultores: [], contratos: [], adendas: [] }) };
  const contrataciones = { tomarTemporal: () => ({ buffer: Buffer.from('x'), nombre: 'adenda-04.pdf' }) };
  const r = await crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento: async () => ({ texto }), extraerConIA: async () => ({ profesional: { adenda_numero: 3, fecha_inicio: '2026-10-15', fecha_fin: '2026-11-13' } }) }).leerDocumentoProfesional(1, 't', { usuario: 'admin' });
  assert.deepEqual([r.origen, r.adenda_numero, r.fecha_inicio, r.fecha_fin, r.documento_ref], ['IA', 4, '2026-10-15', '2026-11-13', 'Adenda N.° 04 al Contrato N.° 040-2026-MIDAGRI-SERFOR-PKFW']);
});

test('leer la adenda de un profesional ya registrado: propone sus datos y advierte si es de otro contrato, de otra persona o ya existe', async () => {
  const base = { proyectos: [{ proyecto_id: 1 }], consultores: [{ consultor_id: 7, proyecto_id: 1, clave: 'KAQ', nombres: 'KENYIYO ATUNCAR QUISPE', activo: 1 }], contratos: [{ contrato_id: 3, consultor_id: 7, numero: '057-2026-MIDAGRI-SERFOR', activo: 1 }], adendas: [] };
  const crear = (d) => crearProyectos({ servicio: { datos: async () => d }, almacen: {}, contrataciones: { tomarTemporal: () => ({ buffer: Buffer.from('x'), nombre: 'adenda-02.pdf' }) }, leerDocumento: async () => ({ texto: ADENDA_PROF }) });
  const r = await crear(base).leerDocumentoProfesional(1, 't', { usuario: 'admin' }, { consultor_id: 7 });
  assert.deepEqual([r.adenda_numero, r.fecha_inicio, r.fecha_fin, r.plazo_dias, r.documento_ref], [2, '2027-01-01', '2027-03-31', 90, 'Adenda N.° 02 al Contrato N.° 057-2026-MIDAGRI-SERFOR']);
  assert.equal(r.clave, undefined, 'no propone clave: el profesional ya existe');
  assert.deepEqual(r.advertencias, [], 'su contrato y su nombre: sin advertencias');
  const otro = await crear({ ...base, contratos: [{ ...base.contratos[0], numero: '099-2026' }], consultores: [{ ...base.consultores[0], nombres: 'ROSA TICONA' }], adendas: [{ contrato_id: 3, numero: 2, estado: 'EN_TRAMITE', activo: 1 }] }).leerDocumentoProfesional(1, 't', { usuario: 'admin' }, { consultor_id: 7 });
  assert.match(otro.advertencias.join(' '), /el del profesional es el N\.° 099-2026/);
  assert.match(otro.advertencias.join(' '), /parece de otra persona/);
  assert.match(otro.advertencias.join(' '), /Adenda N\.° 02 ya está registrada \(en trámite\)/);
  await assert.rejects(crear(base).leerDocumentoProfesional(1, 't', { usuario: 'admin' }, { consultor_id: 99 }), /Profesional no encontrado/);
});

test('API: registrar profesional sin clave la genera con los nombres; la ruta de sugerencia propone la misma', async () => {
  const p = (await admin('POST', '/api/proyectos', { nombre: 'Proyecto con adendas para profesionales', modalidad: 'CONTRATO_ADENDAS', motivo_atipico: 'Contrato con adendas sucesivas, como GF2026' })).cuerpo;
  const sug = await admin('POST', '/api/profesionales/sugerir-clave', { nombres: 'Rosa Elvira Ticona Mamani' });
  assert.equal(sug.estado, 200);
  const r = await admin('POST', `/api/proyectos/${p.proyecto_id}/profesionales`, { nombres: 'Rosa Elvira Ticona Mamani', contrato_numero: `PRUEBA-CLAVE-${Date.now()}`, adenda_numero: 2, adenda_inicio: '2027-01-01', adenda_plazo_dias: 90, adenda_suscripcion: '2026-12-20' });
  assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
  assert.equal(r.cuerpo.consultor.clave, sug.cuerpo.clave);
  assert.match(r.cuerpo.consultor.clave, /^[A-Z]{2,5}$/);
  assert.deepEqual([r.cuerpo.adenda.numero, r.cuerpo.adenda.fecha_fin, String(r.cuerpo.adenda.fecha_suscripcion).slice(0, 10)], [2, '2027-03-31', '2026-12-20']);
  // sin nombres suficientes no hay clave que generar
  assert.equal((await admin('POST', `/api/proyectos/${p.proyecto_id}/profesionales`, { nombres: 'Rosa', contrato_numero: 'PRUEBA-X-1' })).estado, 400);
  const leido = await admin('POST', `/api/proyectos/${p.proyecto_id}/profesionales/leer-documento`, { documento: await admin.pdf('adenda.pdf') });
  assert.equal(leido.estado, 200);
  assert.match(leido.cuerpo.advertencias[0], /No se pudo leer texto/);
});

// ---------------------------------------------------------------- Registrar Orden de Servicio desde la OS y el TDR
const { extraerOrdenServicioSinIA, sugerirClave, quitarMontos, aMonto, proveedorDeOS, ordenarNombre, mismaPersona } = require('../server/proyectos');
const { redactarPersonales } = require('../server/documentos/interprete');
const OS_SIGA = `ORDEN DE SERVICIO Nº 0001279
Fecha: 20/11/2026
Señor(es): ARAMBULO AQUIJES JUAN JOSE   R.U.C.: 10456789123
Exp. SIAF: 0000003316
Concepto: Servicio para el análisis, desarrollo, mejoramiento y mantenimiento en sistemas informáticos (SISCATE)
Plazo de ejecución: 120 días calendario
TOTAL S/ 24,000.00`;
const TDR_OS = `TÉRMINOS DE REFERENCIA
1. DENOMINACIÓN DE LA CONTRATACIÓN
Servicio para el análisis, desarrollo, mejoramiento y mantenimiento en sistemas informáticos (SISCATE).
2. PERFIL DEL PROFESIONAL
Analista programador.
3. ENTREGABLES
Primer entregable: plan de trabajo, hasta los 10 días calendario. Segundo entregable: informe de avance, hasta los 60 días calendario. Tercer entregable: informe final, hasta los ciento veinte (120) días calendario.
4. PLAZO DE EJECUCIÓN
El plazo es de ciento veinte (120) días calendario.`;

test('lectura sin IA de la OS y el TDR del profesional: número, expediente, monto, nombre, clave, plazo y entregables', () => {
  const r = extraerOrdenServicioSinIA({ os: OS_SIGA, tdr: TDR_OS, claves: ['MQR'] });
  assert.equal(r.numero, '1279');
  assert.equal(r.expediente, '3316');
  assert.equal(r.monto, 24000);
  assert.equal(r.nombres, 'JUAN JOSE ARAMBULO AQUIJES'); // «Señor(es)» de la OS (APELLIDOS NOMBRES), como nombres y apellidos
  assert.equal(r.clave, 'JJA');
  assert.equal(r.plazo_dias, 120);
  assert.equal(r.perfil, 'Analista programador');
  assert.match(r.titulo_tdr, /^Servicio para el análisis, desarrollo/);
  assert.deepEqual(r.entregables.map((x) => [x.numero, x.nombre, x.plazo_dias]), [[1, 'Plan de trabajo', 10], [2, 'Informe de avance', 60], [3, 'Informe final', 120]]);
  // clave: iniciales sin repetir las existentes
  assert.equal(sugerirClave('JUAN JOSE ARAMBULO AQUIJES', []), 'JJA');
  assert.equal(sugerirClave('JUAN JOSE ARAMBULO AQUIJES', ['JJA']), 'JJAA');
  assert.equal(sugerirClave('María de los Ángeles Pérez', []), 'MAP');
  assert.equal(sugerirClave('PEREZ', []), null);
  // montos en los dos formatos; al asistente no le llegan importes ni el RUC de persona natural
  assert.equal(aMonto('24.000,50'), 24000.5); assert.equal(aMonto('1,250'), 1250); assert.equal(aMonto('abc'), null);
  const oculto = quitarMontos(OS_SIGA);
  assert.doesNotMatch(oculto, /24,000/); assert.match(oculto, /\[MONTO\]/);
  assert.equal(quitarMontos('Pago del 33.33 % del total'), 'Pago del 33.33 % del total');
  assert.doesNotMatch(redactarPersonales(OS_SIGA).texto, /10456789123/);
});

test('leer la OS del profesional: la IA no recibe el monto ni lo propone; la clave se calcula; OS repetida se advierte', async () => {
  const proy = { proyecto_id: 7, activo: 1 };
  const servicio = { datos: async () => ({ proyectos: [proy], consultores: [{ clave: 'JJA' }], contratos: [{ numero: '1279', activo: 1 }] }) };
  const contrataciones = { tomarDocumento: (v, p, tipo) => { assert.equal(v, 'PROYECTO'); assert.equal(p, proy); return { nombre: `${tipo}.pdf`, buffer: Buffer.from(tipo) }; } };
  const leerDocumento = async (buf) => ({ texto: String(buf) === 'TDR' ? TDR_OS : OS_SIGA });
  let enviado = ''; let modo = '';
  const lector = crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento, extraerConIA: async ({ texto }, m) => { enviado = texto; modo = m; return { orden: { nombres: 'JUAN JOSE ARAMBULO AQUIJES', monto: 1, perfil: 'Desarrollador' }, omitidos: 1 }; } });
  const r = await lector.leerOrdenServicio(7, { TDR: 'PROYECTO', ORDEN_SERVICIO: 'PROYECTO' }, { usuario: 'admin' });
  assert.equal(modo, 'orden_servicio');
  assert.doesNotMatch(enviado, /24,000/);
  assert.equal(r.origen, 'IA');
  assert.equal(r.nombres, 'JUAN JOSE ARAMBULO AQUIJES');
  assert.equal(r.perfil, 'Desarrollador');
  assert.equal(r.monto, 24000); // del texto, no de la IA
  assert.equal(r.clave, 'JJAA'); // JJA ya existe
  assert.equal(r.repetida, true);
  assert.match(r.advertencias.join(' '), /N\.° 1279 ya está registrada/);
  await assert.rejects(lector.leerOrdenServicio(99, { TDR: 'PROYECTO' }, { usuario: 'admin' }), /Proyecto no encontrado/);
  await assert.rejects(lector.leerOrdenServicio(7, {}, { usuario: 'admin' }), /Adjunte la Orden de Servicio/);
});

test('API: la primera Orden de Servicio se lee y se registra con los documentos del proyecto', async () => {
  const PDFDocument = require('pdfkit');
  const pdfDe = (texto) => new Promise((ok) => { const d = new PDFDocument(); const partes = []; d.on('data', (b) => partes.push(b)); d.on('end', () => ok(Buffer.concat(partes))); d.text(texto); d.end(); });
  const subir = async (buf, nombre) => (await (await fetch(`${base}/api/documentos/temporales`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': nombre, Cookie: admin.cookie() }, body: buf })).json()).token;
  const p = await admin('POST', '/api/proyectos', { nombre: 'Mantenimiento del SISCATE', modalidad: 'ORDEN_SERVICIO', fecha_inicio: '2026-11-20', plazo_dias: 120,
    documentos: { TDR: await subir(await pdfDe(TDR_OS), 'tdr.pdf'), ORDEN_SERVICIO: await subir(await pdfDe(OS_SIGA), 'os.pdf') } });
  assert.equal(p.estado, 200, JSON.stringify(p.cuerpo));
  const id = p.cuerpo.proyecto_id;
  const l = await admin('POST', `/api/proyectos/${id}/contrataciones/leer-documentos`, { documentos: { TDR: 'PROYECTO', ORDEN_SERVICIO: 'PROYECTO' } });
  assert.equal(l.estado, 200, JSON.stringify(l.cuerpo));
  assert.equal(l.cuerpo.origen, 'TEXTO');
  assert.equal(l.cuerpo.numero, '1279'); assert.equal(l.cuerpo.monto, 24000); assert.equal(l.cuerpo.plazo_dias, 120); assert.equal(l.cuerpo.entregables.length, 3);
  // un Jefe de Proyecto fuera del equipo no lee la Orden de Servicio (confidencial)
  const alta = await admin('POST', '/api/usuarios', { correo: 'jefe.os@serfor.gob.pe', nombre: 'Jefe sin equipo', rol: 'JEFE_PROYECTO' });
  const jefe = cliente(); await jefe.entrar('jefe.os@serfor.gob.pe', alta.cuerpo.clave_temporal);
  assert.equal((await jefe('POST', `/api/proyectos/${id}/contrataciones/leer-documentos`, { documentos: { ORDEN_SERVICIO: 'PROYECTO' } })).estado, 403);
  // registrar con los documentos del proyecto: quedan también como documentos de la OS
  const n = await admin('POST', `/api/proyectos/${id}/contrataciones`, { clave: l.cuerpo.clave, nombres: l.cuerpo.nombres, numero: l.cuerpo.numero, expediente: l.cuerpo.expediente, titulo_tdr: l.cuerpo.titulo_tdr, monto: l.cuerpo.monto, plazo_dias: l.cuerpo.plazo_dias, entregables: l.cuerpo.entregables, documentos: { TDR: 'PROYECTO', ORDEN_SERVICIO: 'PROYECTO' } });
  assert.equal(n.estado, 200, JSON.stringify(n.cuerpo));
  assert.deepEqual(n.cuerpo.documentos_pendientes, []);
  const docs = (await admin('GET', `/api/documentos?entidad=contrato&entidad_id=${n.cuerpo.contrato.contrato_id}`)).cuerpo;
  assert.deepEqual(docs.map((d) => d.tipo).sort(), ['ORDEN_SERVICIO', 'TDR']);
  assert.equal(docs.find((d) => d.tipo === 'ORDEN_SERVICIO').confidencial, true);
  // la segunda lectura advierte que esa OS ya está registrada
  const l2 = await admin('POST', `/api/proyectos/${id}/contrataciones/leer-documentos`, { documentos: { ORDEN_SERVICIO: 'PROYECTO' } });
  assert.equal(l2.cuerpo.repetida, true);
  // un proyecto sin documentos: «PROYECTO» se rechaza
  const sin = await admin('POST', '/api/proyectos', { nombre: 'Proyecto sin documentos', modalidad: 'ORDEN_SERVICIO' });
  assert.equal((await admin('POST', `/api/proyectos/${sin.cuerpo.proyecto_id}/contrataciones/leer-documentos`, { documentos: { TDR: 'PROYECTO' } })).estado, 400);
});


// ---------------------------------------------------------------- Persona contratada: solo el campo «Señor(es)» de la OS
const OS_DOS_COLUMNAS = `ORDEN DE SERVICIO Nº 0001279
1. DATOS DEL PROVEEDOR                                   2. CONDICIONES GENERALES
Señor(es) : ARAMBULO AQUIJES JUAN JOSE                    Nº Cuadro Adquisic: 001305
Dirección : JR. VARELA                                    Tipo de Proceso : CM
LIMA / LIMA / BRENA        CCI:                           Nº Contrato :
RUC : 10422635047 Teléfono :           Fax :               Moneda : S/        T/C :
Concepto : SERVICIO PARA EL ANALISIS, DESARROLLO, MEJORAMIENTO Y MANTENIMIENTO EN SISTEMAS INFORMATICOS-SISCATE
Plazo de ejecución: 120 días calendario`;
const TDR_CON_OTRAS_PERSONAS = `${TDR_OS}
5. ÁREA USUARIA
Responsable: AARON PERALTA BRAVO, especialista de la Dirección de Fortalecimiento de Capacidades.`;

test('el nombre del profesional sale del campo «Señor(es)» de «1. DATOS DEL PROVEEDOR», en cualquier disposición del texto', () => {
  assert.equal(proveedorDeOS(OS_DOS_COLUMNAS), 'ARAMBULO AQUIJES JUAN JOSE');
  assert.equal(proveedorDeOS('Señor(es) : ARAMBULO AQUIJES JUAN JOSE Nº Cuadro Adquisic: 001305'), 'ARAMBULO AQUIJES JUAN JOSE');
  assert.equal(proveedorDeOS('Señor(es) :\nARAMBULO AQUIJES JUAN JOSE\nDirección : JR. VARELA'), 'ARAMBULO AQUIJES JUAN JOSE');
  assert.equal(proveedorDeOS('Señor(es) :\nDirección : JR. VARELA'), null);
  assert.equal(ordenarNombre('ARAMBULO AQUIJES JUAN JOSE'), 'JUAN JOSE ARAMBULO AQUIJES');
  assert.equal(ordenarNombre('DE LA CRUZ PEREZ MARIA DEL PILAR'), 'MARIA DEL PILAR DE LA CRUZ PEREZ');
  assert.equal(ordenarNombre(proveedorDeOS('Señor(es): SOLUCIONES TI S.A.C.  RUC: 20456789123')), 'SOLUCIONES TI S.A.C.');
  assert.equal(mismaPersona('JUAN JOSÉ ARAMBULO AQUIJES', 'ARAMBULO AQUIJES JUAN JOSE'), true);
  assert.equal(mismaPersona('AARON PERALTA BRAVO', 'ARAMBULO AQUIJES JUAN JOSE'), false);
  const r = extraerOrdenServicioSinIA({ os: OS_DOS_COLUMNAS, tdr: TDR_CON_OTRAS_PERSONAS });
  assert.equal(r.nombres, 'JUAN JOSE ARAMBULO AQUIJES');
});

test('si la IA propone otra persona (p. ej. una del TDR), manda la OS y se advierte; si solo reordena, se respeta su orden', async () => {
  const proy = { proyecto_id: 7, activo: 1 };
  const servicio = { datos: async () => ({ proyectos: [proy], consultores: [], contratos: [] }) };
  const contrataciones = { tomarDocumento: (v, p, tipo) => ({ nombre: `${tipo}.pdf`, buffer: Buffer.from(tipo) }) };
  const leerDocumento = async (buf) => ({ texto: String(buf) === 'TDR' ? TDR_CON_OTRAS_PERSONAS : OS_DOS_COLUMNAS });
  const conIA = (orden) => crearProyectos({ servicio, almacen: {}, contrataciones, leerDocumento, extraerConIA: async () => ({ orden }) });
  const docs = { TDR: 'PROYECTO', ORDEN_SERVICIO: 'PROYECTO' };
  const otra = await conIA({ nombres: 'AARON PERALTA BRAVO', numero: '1279' }).leerOrdenServicio(7, docs, { usuario: 'admin' });
  assert.equal(otra.nombres, 'JUAN JOSE ARAMBULO AQUIJES');
  assert.equal(otra.clave, 'JJA');
  assert.match(otra.advertencias.join(' '), /propuso «AARON PERALTA BRAVO».*«ARAMBULO AQUIJES JUAN JOSE»/);
  const reordenada = await conIA({ nombres: 'JUAN JOSÉ ARAMBULO AQUIJES' }).leerOrdenServicio(7, docs, { usuario: 'admin' });
  assert.equal(reordenada.nombres, 'JUAN JOSÉ ARAMBULO AQUIJES');
  assert.doesNotMatch(reordenada.advertencias.join(' '), /propuso/);
  const numeros = await conIA({ nombres: 'JUAN JOSE ARAMBULO AQUIJES', numero: '3316' }).leerOrdenServicio(7, docs, { usuario: 'admin' });
  assert.match(numeros.advertencias.join(' '), /Verifique el N\.° de Orden de Servicio: el asistente leyó «3316» y el texto de la Orden de Servicio dice «1279»/);
});

// Documentos extensos (17/12/2026): un TDR largo no deja fuera a la adenda ni a la OS al juntarlos para el asistente
test('repartirTextos: reparte el espacio sin dejar fuera a ningún documento', () => {
  const { repartirTextos } = require('../server/proyectos');
  // todo cabe: se envía completo y en el orden recibido
  const corto = repartirTextos([['ORDEN DE SERVICIO', 'os breve'], ['TÉRMINOS DE REFERENCIA', 'tdr'], ['CONTRATO', null], ['ADENDA', 'adenda']], 10000);
  assert.deepEqual(corto.recortados, []);
  assert.match(corto.texto, /=== ORDEN DE SERVICIO ===\nos breve\n\n=== TÉRMINOS DE REFERENCIA ===\ntdr\n\n=== ADENDA ===\nadenda/);
  assert.doesNotMatch(corto.texto, /CONTRATO/);
  // un TDR enorme: la adenda y la OS (breves) van completas y el TDR toma el resto
  const tdr = 'T'.repeat(500000); const adenda = 'A'.repeat(20000); const os = 'O'.repeat(5000);
  const r = repartirTextos([['ORDEN DE SERVICIO', os], ['TÉRMINOS DE REFERENCIA', tdr], ['ADENDA', adenda]], 300000);
  assert.deepEqual(r.recortados, ['TÉRMINOS DE REFERENCIA']);
  assert.ok(r.texto.length <= 300000, `excede el límite: ${r.texto.length}`);
  assert.ok(r.texto.includes(adenda) && r.texto.includes(os));
  assert.ok((r.texto.match(/T/g) || []).length > 270000);
  // dos documentos extensos: partes iguales y ambos presentes
  const dos = repartirTextos([['TÉRMINOS DE REFERENCIA', 'T'.repeat(400000)], ['ADENDA', 'A'.repeat(400000)]], 100000);
  assert.deepEqual(dos.recortados, ['TÉRMINOS DE REFERENCIA', 'ADENDA']);
  const nT = (dos.texto.match(/T/g) || []).length; const nA = (dos.texto.match(/A/g) || []).length;
  assert.ok(Math.abs(nT - nA) < 50 && nT > 45000, `${nT} / ${nA}`);
});
