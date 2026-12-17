'use strict';
/**
 * El cronograma del plan se ajusta a las fechas límite de los entregables: función pura (`ajustarAPlazos`), el botón
 * «Ajustar a las fechas límite» de Formular plan y el ajuste automático al corregir los entregables de la OS.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ajustarAPlazos } = require('../server/documentos/asistente-plan');

const FERIADOS = ['2026-12-08', '2026-12-09', '2026-12-25', '2027-01-01'];
const act = (id, hito, dias, subs = null) => ({ actividad_id: id, numero: String(id), hito_numero: hito, dias_plan: dias, subactividades: subs ? JSON.stringify(subs) : null });

test('ajustarAPlazos: cada hito termina en la fecha límite de su entregable', () => {
  // caso real (visor LOE-TH): el plan se formuló con entregables a 30/60 días y se corrigieron a 10/40
  const acts = [act(1, 0, 6), act(2, 1, 3), act(3, 1, 3), act(4, 1, 2), act(5, 2, 8), act(6, 2, 7)];
  const r = ajustarAPlazos({ actividades: acts, entregables: [{ numero: 1, plazo_dias: 10 }, { numero: 2, plazo_dias: 40 }], inicio: '2026-12-08', feriados: FERIADOS });
  assert.equal(r.ajustable, true);
  const [h1, h2] = r.hitos;
  assert.equal(h1.dias_ventana, 6, '08/12–17/12 sin los feriados 08 y 09: 6 días hábiles');
  assert.equal(h1.fin, '2026-12-17'); assert.equal(h1.fecha_limite, '2026-12-17'); assert.equal(h1.excede, false);
  assert.equal(h2.dias, h2.dias_ventana);
  assert.ok(h2.fin <= h2.fecha_limite);
  // el HITO 0 (6 días) no deja 1 día a cada actividad del HITO 1: se reparte todo en proporción, mínimo 1
  assert.deepEqual(r.cambios.filter((c) => c.hito <= 1).map((c) => c.dias), [3, 1, 1, 1]);
});

test('ajustarAPlazos: el HITO 0 conserva sus días si caben; subactividades en proporción; plazo ampliado', () => {
  const subs = [{ t: 'a', d: 2, p: 'x' }, { t: 'b', d: 2, p: 'y' }];
  const acts = [act(1, 0, 2), act(2, 1, 4, subs), act(3, 1, 2)];
  const r = ajustarAPlazos({ actividades: acts, entregables: [{ numero: 1, plazo_dias: 30 }], inicio: '2027-02-01', feriados: [] });
  const h = r.hitos[0];
  assert.equal(h.dias, h.dias_ventana, 'llena la ventana ampliada');
  const c1 = r.cambios.find((c) => c.actividad_id === 1);
  assert.equal(c1, undefined, 'el HITO 0 conserva sus 2 días');
  const c2 = r.cambios.find((c) => c.actividad_id === 2);
  assert.equal(c2.dias, c2.subactividades.reduce((t, s) => t + s.d, 0), 'la actividad suma sus subactividades');
  assert.equal(c2.subactividades[0].d, c2.subactividades[1].d, 'en proporción a lo que tenían');
  assert.ok(h.fin <= h.fecha_limite && !h.excede, 'termina el último día hábil hasta su fecha límite');
});

test('ajustarAPlazos: solo los hitos pedidos; si no caben, se informa; sin hito no se ajusta', () => {
  const acts = [act(1, 1, 3), act(2, 1, 3), act(3, 2, 4)];
  const ents = [{ numero: 1, plazo_dias: 14 }, { numero: 2, plazo_dias: 28 }];
  const solo2 = ajustarAPlazos({ actividades: acts, entregables: ents, inicio: '2027-02-01', hitos: [2] });
  assert.ok(solo2.cambios.every((c) => c.hito === 2), 'el HITO 1 no cambia');
  assert.equal(solo2.hitos[1].dias, solo2.hitos[1].dias_ventana + solo2.hitos[0].dias_ventana - 6, 'el HITO 2 compensa lo que el 1 deja libre');
  assert.ok(solo2.hitos[1].fin <= solo2.hitos[1].fecha_limite);
  const muchas = ajustarAPlazos({ actividades: [act(1, 1, 1), act(2, 1, 1), act(3, 1, 1)], entregables: [{ numero: 1, plazo_dias: 2 }], inicio: '2027-02-01' });
  assert.equal(muchas.hitos[0].excede, true);
  assert.equal(ajustarAPlazos({ actividades: [act(1, null, 3)], entregables: ents, inicio: '2027-02-01' }).ajustable, false);
});

test('API: «Ajustar a las fechas límite» y ajuste automático al corregir los entregables', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sgf-ajuste-'));
  Object.assign(process.env, {
    MODO_DATOS: 'memoria', ARCHIVO_DEMO: path.join(tmp, 'demo.json'), DOCUMENTOS_RAIZ: path.join(tmp, 'almacen'),
    PLANES_PDF_DIR: path.join(tmp, 'planes-pdf'), ADENDAS_PDF_DIR: path.join(tmp, 'adendas-pdf'), CONTRATOS_PDF_DIR: path.join(tmp, 'contratos-pdf'),
    PLANES_ORIGEN_DIR: path.join(tmp, 'planes-origen'), ACTIVIDADES_PDF_DIR: path.join(tmp, 'actividades-pdf'), DOCUMENTOS_DIR: path.join(tmp, 'documentos'),
    ADMIN_CORREO: 'admin.ajuste@serfor.gob.pe', ADMIN_CLAVE_INICIAL: 'ClaveAjuste2026x9', ANTHROPIC_API_KEY: '',
  });
  const { crearApp } = require('../server/server');
  const { aDia, aFecha, hoyLima } = require('../server/motor/calendario');
  const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const { app } = await crearApp();
  let servidor;
  await new Promise((ok) => { servidor = app.listen(0, ok); });
  t.after(() => servidor.close());
  const base = `http://127.0.0.1:${servidor.address().port}`;
  let cookie = '';
  const api = async (metodo, ruta, cuerpo, tipo) => {
    const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': tipo || 'application/json', 'X-SGF': '1', Cookie: cookie }, body: cuerpo === undefined ? undefined : tipo ? cuerpo : JSON.stringify(cuerpo) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { estado: r.status, cuerpo: j };
  };
  const i = await api('POST', '/api/auth/ingresar', { correo: 'admin.ajuste@serfor.gob.pe', clave: 'ClaveAjuste2026x9' });
  if (i.cuerpo.usuario.cambiarClave) await api('POST', '/api/auth/cambiar-clave', { actual: 'ClaveAjuste2026x9', nueva: 'NuevaAjuste2026x9' });
  const pdf = async () => (await api('POST', '/api/documentos/temporales', PDF, 'application/pdf')).cuerpo.token;
  const pid = (await api('POST', '/api/proyectos', { nombre: 'Visor espacial de prueba' })).cuerpo.proyecto_id;
  const ents = [30, 60, 90].map((dd, k) => ({ nombre: `Producto ${k + 1}`, plazo_dias: dd, porcentaje_pago: k === 2 ? 34 : 33 }));
  const reg = (await api('POST', `/api/proyectos/${pid}/contrataciones`, { clave: 'VSP', nombres: 'Valeria Soto Paz', numero: 'OS-AJ-1', monto: 30000, plazo_dias: 90, entregables: ents, documentos: { TDR: await pdf(), ORDEN_SERVICIO: await pdf() } })).cuerpo;
  const kid = reg.contrato.contrato_id; const cid = reg.consultor.consultor_id;
  let ent = (await api('GET', `/api/contratos/${kid}/entregables`)).cuerpo;
  const notif = aFecha(aDia(hoyLima()) - 5);
  const n = await api('POST', `/api/contratos/${kid}/notificacion`, { fecha_notificacion: notif, medio_notificacion: 'CORREO', documento: await pdf(), revision: ent.contrato.revision });
  assert.equal(n.estado, 200, JSON.stringify(n.cuerpo));
  ent = (await api('GET', `/api/contratos/${kid}/entregables`)).cuerpo;
  const E = (k) => ent.entregables.find((x) => x.numero === k);
  // plan: dos actividades por entregable, cada hito casi lleno con los plazos originales
  for (const k of [1, 2, 3]) {
    for (const dd of [6, 6]) {
      const r = await api('POST', `/api/formulacion/${cid}/actividades`, { descripcion: `Actividad del producto ${k}`, producto: 'Informe', dias_plan: dd, entregable_servicio_id: E(k).entregable_servicio_id });
      assert.equal(r.estado, 200, JSON.stringify(r.cuerpo));
    }
  }
  const plan = async () => (await api('GET', `/api/formulacion/${cid}`)).cuerpo;

  // vista previa de la corrección: plazos 30/60/90 → 15/60/90 (cambian los hitos 1 y 2)
  const lista = ent.entregables.map((x) => ({ entregable_servicio_id: x.entregable_servicio_id, nombre: x.nombre, plazo_dias: x.numero === 1 ? 15 : x.plazo_dias, porcentaje_pago: x.porcentaje_pago }));
  const vp = await api('POST', `/api/contratos/${kid}/entregables/previsualizar`, { entregables: lista });
  assert.equal(vp.estado, 200, JSON.stringify(vp.cuerpo));
  assert.equal(vp.cuerpo.cronograma.aplicable, true);
  assert.deepEqual(vp.cuerpo.cronograma.hitos_ajustados, [1, 2]);
  assert.ok(vp.cuerpo.cronograma.cambios.length > 0);
  assert.equal((await plan()).actividades[0].dias_habiles, 6, 'la vista previa no escribe');

  const cor = await api('POST', `/api/contratos/${kid}/entregables/corregir`, { entregables: lista, motivo: 'El TDR fija el primer producto a los 15 días', revision: ent.contrato.revision });
  assert.equal(cor.estado, 200, JSON.stringify(cor.cuerpo));
  assert.ok(cor.cuerpo.cronograma.aplicado > 0);
  let p = await plan();
  for (const h of p.hitos.filter((x) => x.numero === 1 || x.numero === 2)) assert.ok(!h.excede && h.fin <= h.fecha_limite, `${h.titulo} termina en su fecha límite (${h.fin} ≤ ${h.fecha_limite})`);

  // botón de Formular plan: sin nada que ajustar, lo informa; tras cambiar días a mano, vuelve a ajustar
  const sinCambios = await api('GET', `/api/formulacion/${cid}/ajuste-plazos`);
  assert.equal(sinCambios.cuerpo.aplicable, true);
  const a3 = p.actividades.find((a) => a.hito_numero === 3);
  await api('PATCH', `/api/formulacion/actividades/${a3.actividad_id}`, { dias_plan: 2, revision: a3.revision });
  const prev = await api('GET', `/api/formulacion/${cid}/ajuste-plazos`);
  assert.ok(prev.cuerpo.cambios.some((c) => c.actividad_id === a3.actividad_id));
  const ap = await api('POST', `/api/formulacion/${cid}/ajuste-plazos`, {});
  assert.equal(ap.estado, 200, JSON.stringify(ap.cuerpo));
  p = await plan();
  const h3 = p.hitos.find((x) => x.numero === 3);
  assert.ok(h3.fin <= h3.fecha_limite);
  const bit = (await api('GET', `/api/bitacora?entidad=actividad&entidad_id=${a3.actividad_id}`)).cuerpo;
  assert.ok(JSON.stringify(bit).includes('fechas límite de los entregables'), 'queda en la bitácora');

  // con el plan aprobado ya no se ajusta solo
  await api('POST', `/api/formulacion/${cid}/transicion`, { accion: 'ENVIAR' });
  await api('POST', `/api/formulacion/${cid}/transicion`, { accion: 'APROBAR_JEFE' });
  const apr = await api('POST', `/api/formulacion/${cid}/transicion`, { accion: 'APROBAR' });
  assert.equal(apr.estado, 200, JSON.stringify(apr.cuerpo));
  const tras = await api('GET', `/api/formulacion/${cid}/ajuste-plazos`);
  assert.equal(tras.cuerpo.aplicable, false);
  assert.match(tras.cuerpo.motivo, /aprobado/);
});
