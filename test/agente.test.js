'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
// Aislar las pruebas del .env: sin clave real, ninguna prueba puede llamar a la API de Anthropic.
// (config.js no pisa variables ya definidas, aun vacías; debe fijarse antes de cargar los módulos.)
process.env.ANTHROPIC_API_KEY = '';
const { crearRepositorioMemoria } = require('../server/datos/memoria');
const { crearServicio } = require('../server/servicio');
const { crearAgente } = require('../server/ia/agente');
const semilla = require('../data/semilla.json');

/** Cliente simulado que reproduce el ciclo de herramientas de la API de mensajes. */
function clienteSimulado(guion) {
  const llamadas = [];
  return {
    llamadas,
    messages: {
      async create(req) {
        llamadas.push(req);
        const paso = guion[llamadas.length - 1];
        return { ...paso, usage: { input_tokens: 100, output_tokens: 20 } };
      },
    },
  };
}

test('el agente usa herramientas, propone cambios y la propuesta se aplica con trazabilidad', async () => {
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  await repo.guardarParametro('FECHA_CORTE', '2026-11-03', 'prueba');
  servicio.invalidar();
  const d = await servicio.datos(true);
  const plan = d.planes.find((p) => d.consultores.find((c) => c.clave === 'APA').consultor_id === p.consultor_id);
  const act = d.actividades.find((a) => a.plan_id === plan.plan_id && a.numero === '1');

  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'detalle_consultor', input: { clave: 'APA' } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'proponer_cambios', input: { resumen: 'Registrar actividad 1 concluida', motivo: 'Confirmado en reunión de seguimiento', cambios: [{ tipo: 'actualizar_actividad', actividad_id: act.actividad_id, campos: { estado: 'CONCLUIDA', fin_real: '2026-10-21' } }] } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Preparé la propuesta; aplíquela con el botón.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  // el Jefe de Proyecto consulta los proyectos que tiene designados (17/12/2026): aquí, el de APA
  const usuario = { correo: 'editor@serfor.gob.pe', nombre: 'Editor', rol: 'JEFE_PROYECTO', proyectos: [d.consultores.find((c) => c.clave === 'APA').proyecto_id] };
  const r = await agente.conversar({ texto: '¿Cómo va Armando Pimentel?', usuario });

  assert.equal(r.respuesta, 'Preparé la propuesta; aplíquela con el botón.');
  assert.deepEqual(r.herramientas, ['detalle_consultor', 'proponer_cambios']);
  assert.equal(r.propuestas.length, 1);
  assert.equal(r.uso.entrada, 300);
  // La respuesta de la herramienta no expone datos personales
  const resultado = JSON.stringify(cliente.llamadas[1].messages);
  assert.ok(!/dni|telefono|correo_personal/.test(resultado));
  // Nada se guardó antes de aplicar
  servicio.invalidar();
  assert.equal((await servicio.datos(true)).actividades.find((a) => a.actividad_id === act.actividad_id).estado, 'PENDIENTE');

  await agente.aplicarPropuesta(r.propuestas[0].propuesta_id, usuario);
  servicio.invalidar();
  const despues = (await servicio.datos(true)).actividades.find((a) => a.actividad_id === act.actividad_id);
  assert.equal(despues.estado, 'CONCLUIDA');
  const bit = await repo.listarBitacora({ entidad: 'actividad', entidad_id: act.actividad_id });
  assert.equal(bit[0].origen, 'IA');
  assert.match(bit[0].motivo, /aprobada por Editor/);
  const msgs = await repo.listarMensajes(r.conversacion_id);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[1].tokens_entrada, 300);
});

test('el Jefe de Proyecto no consulta con el asistente profesionales ni proyectos que no tiene designados', async () => {
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  const d = await servicio.datos(true);
  const act = d.actividades.find((a) => a.plan_id === d.planes.find((p) => p.consultor_id === d.consultores.find((c) => c.clave === 'APA').consultor_id).plan_id);
  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 't1', name: 'detalle_consultor', input: { clave: 'APA' } },
      { type: 'tool_use', id: 't2', name: 'resumen_proyectos', input: {} },
      { type: 'tool_use', id: 't3', name: 'resumen_portafolio', input: {} },
      { type: 'tool_use', id: 't4', name: 'simular_cambios', input: { cambios: [{ actividad_id: act.actividad_id, avance: 50 }] } },
      { type: 'tool_use', id: 't5', name: 'consultar_bitacora', input: {} },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Solo puedo consultar sus proyectos.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  const usuario = { correo: 'jefe.ajeno@serfor.gob.pe', nombre: 'Jefe Ajeno', rol: 'JEFE_PROYECTO', proyectos: [] };
  const r = await agente.conversar({ texto: '¿Cómo va APA?', usuario, proyecto_id: d.consultores.find((c) => c.clave === 'APA').proyecto_id });
  assert.equal(r.respuesta, 'Solo puedo consultar sus proyectos.');
  const res = Object.fromEntries(cliente.llamadas[1].messages.at(-1).content.map((x) => [x.tool_use_id, JSON.parse(x.content)]));
  assert.match(res.t1.error, /proyectos que tiene designados/);
  assert.deepEqual(res.t2.proyectos, [], 'el resumen de proyectos no trae los ajenos');
  assert.deepEqual(res.t3.consultores, [], 'ni el resumen del portafolio');
  assert.match(res.t3.proyecto, /designados/, 'el proyecto en pantalla ajeno no se toma');
  assert.match(res.t4.error, /no pertenece/);
  assert.deepEqual(res.t5, [], 'ni la bitácora');
  assert.match(cliente.llamadas[0].system[0].text, /PERFIL JEFE DE PROYECTO/);
});

test('sin clave de API el asistente responde 503 con un mensaje claro', async () => {
  const servicio = crearServicio(crearRepositorioMemoria({ semilla }));
  const agente = crearAgente({ servicio });
  await assert.rejects(() => agente.conversar({ texto: 'hola', usuario: { correo: 'x@y.pe', nombre: 'X', rol: 'JEFE_PROYECTO' } }), (e) => e.estado === 503);
});

test('consultar_bitacora no entrega datos personales al modelo, aunque el usuario sea ADMIN', async () => {
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  const d = await servicio.datos(true);
  const c = d.consultores.find((x) => x.clave === 'APA');
  // Un ADMIN registra datos personales: quedan en la bitácora (trazabilidad)
  await repo.actualizar('consultor', c.consultor_id, { dni: '87654321', telefono: '999111222', correo_personal: 'privado@ejemplo.pe', observacion: 'dato de prueba' },
    { revision: c.revision, usuario: 'admin@serfor.gob.pe', motivo: 'Actualización de datos', origen: 'UI', consultor_id: c.consultor_id });
  const crudo = JSON.stringify(await repo.listarBitacora({ consultor_id: c.consultor_id }));
  assert.match(crudo, /87654321/, 'la bitácora conserva el valor para el ADMIN');

  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'consultar_bitacora', input: { clave: 'APA' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Listo.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  await agente.conversar({ texto: 'Historial de APA', usuario: { correo: 'admin@serfor.gob.pe', nombre: 'Admin', rol: 'ADMIN' } });
  const enviado = JSON.stringify(cliente.llamadas[1].messages);
  assert.ok(!/87654321|999111222|privado@ejemplo/.test(enviado), 'ningún valor personal llega al modelo');
  assert.match(enviado, /dato de prueba/, 'el resto de los cambios sí se informa');
});

test('consultar_historial_adendas: plazos solicitados frente a otorgados, cobertura y sin datos personales', async () => {
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  const d = await servicio.datos(true);
  const c = d.consultores.find((x) => x.clave === 'CAC');
  await repo.actualizar('consultor', c.consultor_id, { dni: '45678912', telefono: '977123456', correo_personal: 'carlos.privado@ejemplo.pe' },
    { revision: c.revision, usuario: 'admin@serfor.gob.pe', motivo: 'Datos de prueba', origen: 'UI', consultor_id: c.consultor_id });
  servicio.invalidar();

  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'consultar_historial_adendas', input: { clave: 'CAC' } }] },
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'consultar_historial_adendas', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Listo.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  await agente.conversar({ texto: '¿Qué plazos se pidieron y cuáles se otorgaron?', usuario: { correo: 'admin@serfor.gob.pe', nombre: 'Admin', rol: 'ADMIN' } });

  // el cliente simulado conserva una sola lista de mensajes: se buscan los resultados de las herramientas por su id
  const resultado = (id) => JSON.parse(cliente.llamadas.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((x) => x.type === 'tool_result' && x.tool_use_id === id).content);
  const [cac] = resultado('t1');
  assert.equal(cac.clave, 'CAC');
  const ad2 = cac.adendas.find((a) => a.numero === 2);
  assert.equal(ad2.estado, 'CONCLUIDA');
  assert.equal(ad2.plazo_otorgado_dias, 60);
  assert.equal(ad2.plazo_solicitado_dias, 180);
  assert.equal(ad2.diferencia_dias, 120);
  assert.equal(ad2.inicio_calculado, false);
  assert.equal(cac.adendas.find((a) => a.numero === 1).inicio_calculado, true);
  assert.equal(cac.cobertura.dias_sin_cobertura, 0);
  assert.equal(cac.cobertura.consistente, true);

  const todos = resultado('t2');
  assert.equal(todos.length, semilla.consultores.length);
  const enviado = JSON.stringify(cliente.llamadas.map((l) => l.messages));
  assert.ok(!/45678912|977123456|carlos\.privado/.test(enviado), 'ningún dato personal llega al modelo');
});

test('Profesional: el asistente solo consulta su propia información', async () => {
  const servicio = crearServicio(crearRepositorioMemoria({ semilla }));
  const d = await servicio.datos(true);
  const yo = d.consultores.find((x) => x.clave === 'CAC');
  const otro = d.consultores.find((x) => x.clave === 'ERB');
  const actividadAjena = d.actividades.find((a) => d.planes.find((p) => p.plan_id === a.plan_id).consultor_id === otro.consultor_id && !a.es_resumen);
  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 't1', name: 'detalle_consultor', input: { clave: 'ERB' } },
      { type: 'tool_use', id: 't2', name: 'resumen_portafolio', input: {} },
      { type: 'tool_use', id: 't3', name: 'listar_alertas', input: {} },
      { type: 'tool_use', id: 't4', name: 'consultar_historial_adendas', input: { clave: 'ASL' } },
      { type: 'tool_use', id: 't5', name: 'simular_cambios', input: { cambios: [{ actividad_id: actividadAjena.actividad_id, avance: 100 }] } },
      { type: 'tool_use', id: 't6', name: 'proponer_cambios', input: { resumen: 'x', motivo: 'xxxxx', cambios: [] } },
      { type: 'tool_use', id: 't7', name: 'consultar_bitacora', input: {} },
      { type: 'tool_use', id: 't8', name: 'detalle_consultor', input: {} },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Listo.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  await agente.conversar({ texto: '¿Cómo va ERB?', usuario: { correo: 'carlos@ejemplo.com', nombre: 'Carlos', rol: 'PROFESIONAL', consultor_id: yo.consultor_id }, consultor_id: otro.consultor_id });

  // el modelo ni siquiera dispone de la herramienta que propone cambios, y sabe a quién atiende
  assert.ok(!cliente.llamadas[0].tools.some((t) => t.name === 'proponer_cambios'));
  assert.match(cliente.llamadas[0].system[0].text, /PERFIL PROFESIONAL: esta persona es Carlos/);
  assert.match(cliente.llamadas[0].messages[0].content, new RegExp(yo.clave), 'la pantalla de contexto es la propia, no la que se pidió');
  assert.ok(!cliente.llamadas[0].messages[0].content.includes(otro.nombres));

  const res = (id) => JSON.parse(cliente.llamadas.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((x) => x.type === 'tool_result' && x.tool_use_id === id).content);
  assert.match(res('t1').error, /propia información/, 'no consulta a otro profesional');
  assert.deepEqual(res('t2').consultores.map((c) => c.clave), ['CAC'], 'el resumen es solo el suyo');
  assert.ok(!('indicadores' in res('t2')), 'sin indicadores del portafolio');
  assert.ok(res('t3').every((a) => a.clave === 'CAC'), 'solo sus alertas');
  assert.match(res('t4').error, /propia información/);
  assert.match(res('t5').error, /propia información/, 'no simula actividades ajenas');
  assert.match(res('t6').error, /desconocida/, 'no propone cambios');
  assert.ok(Array.isArray(res('t7')), 'su bitácora');
  assert.equal(res('t8').consultor.clave, 'CAC', 'sin clave, usa la propia');
  const enviado = JSON.stringify(cliente.llamadas.map((l) => l.messages));
  assert.ok(!enviado.includes(otro.nombres), 'ningún dato de otro profesional llega al modelo');
});

test('lectura del TDR con IA: devuelve objeto, plazo y entregables, sin datos personales y sin escribir nada', async () => {
  const { crearContrataciones } = require('../server/contrataciones');
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  let enviado = '';
  const cliente = { messages: { create: async (p) => {
    enviado = p.messages[0].content;
    assert.equal(p.tool_choice.name, 'registrar_tdr');
    return { content: [{ type: 'tool_use', id: 't1', name: 'registrar_tdr', input: { objeto: 'Servicio de desarrollo del módulo de expedientes', perfil: 'Desarrollador', plazo_dias: 60,
      entregables: [{ numero: 1, nombre: 'Plan de trabajo', plazo_dias: 15, porcentaje_pago: 20 }, { numero: 2, nombre: 'Informe final', plazo_dias: 60, porcentaje_pago: 80 }, { nombre: 'Informe sin plazo' }] } }], usage: { input_tokens: 10, output_tokens: 5 } };
  } } };
  const agente = crearAgente({ servicio, cliente });
  const texto = `TÉRMINOS DE REFERENCIA. Objeto: desarrollo del módulo de expedientes. Contacto: juan.perez@correo.com, DNI 12345678, celular 987654321. ${'Detalle del servicio. '.repeat(10)}`;
  const c = crearContrataciones({ servicio, repo, almacen: {}, leerDocumento: async () => ({ tipo: 'texto', texto }), extraerTdrConIA: (a) => agente.extraerDocumento({ ...a, modo: 'tdr' }) });
  const ctx = { usuario: 'jefe@serfor.gob.pe' };
  const { token } = c.subirTemporal(Buffer.from('%PDF-1.4\n%%EOF\n'), 'TDR.pdf', ctx);
  const antes = (await repo.listarBitacora({ limite: 1000 })).length;
  const r = await c.leerTdr(token, ctx);
  assert.equal(r.plazo_dias, 60);
  assert.deepEqual(r.entregables.map((e) => [e.nombre, e.plazo_dias, e.porcentaje_pago]), [['Plan de trabajo', 15, 20], ['Informe final', 60, 80], ['Informe sin plazo', null, null]]);
  assert.ok(r.advertencias.some((a) => /no tienen un plazo claro/.test(a)));
  assert.ok(!/juan\.perez@correo\.com|12345678|987654321/.test(enviado), 'a la IA no se envían datos personales');
  assert.equal((await repo.listarBitacora({ limite: 1000 })).length, antes, 'la lectura no escribe datos del seguimiento');
  await assert.rejects(c.leerTdr('ficha-inexistente', ctx), (e) => e.estado === 400);
});

test('asistente por proyecto: prompt y herramientas del proyecto en pantalla; sin monto ni datos personales', async () => {
  const repo = crearRepositorioMemoria({ semilla });
  const servicio = crearServicio(repo);
  await repo.guardarParametro('FECHA_CORTE', '2026-11-03', 'prueba');
  const op = { usuario: 'prueba', motivo: 'Datos de prueba', origen: 'SCRIPT' };
  const p = await repo.crear('proyecto', { codigo: 'PRY-2026-001', nombre: 'Portal de transparencia', modalidad: 'ORDEN_SERVICIO', con_profesionales: 1, con_adendas: 0, con_linea_base: 0, con_orden_servicio: 1, con_tdr: 1, estado: 'EN_EJECUCION' }, op);
  const c = await repo.crear('consultor', { clave: 'ZZA', nombres: 'Zoila Zamora Aguirre', proyecto_id: p.proyecto_id, estado: 'ACTIVO' }, op);
  const k = await repo.crear('contrato', { consultor_id: c.consultor_id, numero: 'OS-0077-2026', tipo_documento: 'ORDEN_SERVICIO', monto: 98765.43, estado_contratacion: 'EN_EJECUCION', fecha_notificacion: '2026-10-01', fecha_inicio: '2026-10-02', fecha_fin: '2026-11-30', plazo_dias: 60 }, op);
  await repo.crear('adenda', { contrato_id: k.contrato_id, numero: 1, tipo_periodo: 'ORIGINAL', estado: 'FIRMADA', fecha_inicio: '2026-10-02', fecha_fin: '2026-11-30', plazo_dias: 60 }, op);
  await repo.crear('entregable_servicio', { contrato_id: k.contrato_id, numero: 1, nombre: 'Informe de diagnóstico', plazo_dias: 30, fecha_limite: '2026-10-31', estado: 'PENDIENTE' }, { ...op, consultor_id: c.consultor_id });
  await repo.crear('parte_diario', { proyecto_id: p.proyecto_id, consultor_id: c.consultor_id, contrato_id: k.contrato_id, fecha: '2026-11-02', descripcion: 'Reunión con el usuario; DNI 45678912 y teléfono 987654321 del contacto' }, { ...op, consultor_id: c.consultor_id });
  servicio.invalidar();

  const cliente = clienteSimulado([
    { stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'r1', name: 'resumen_portafolio', input: {} }, { type: 'tool_use', id: 'r2', name: 'listar_alertas', input: {} },
      { type: 'tool_use', id: 'r3', name: 'consultar_partes_diarios', input: {} }, { type: 'tool_use', id: 'r4', name: 'detalle_consultor', input: { clave: 'ZZA' } },
      { type: 'tool_use', id: 'r5', name: 'resumen_proyectos', input: {} }, { type: 'tool_use', id: 'r6', name: 'consultar_bitacora', input: {} },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Listo.' }] },
  ]);
  const agente = crearAgente({ servicio, cliente });
  await agente.conversar({ texto: '¿Cómo va el proyecto?', usuario: { correo: 'admin@serfor.gob.pe', nombre: 'Admin', rol: 'ADMIN' }, proyecto_id: p.proyecto_id });
  const sistema = cliente.llamadas[0].system[0].text;
  assert.match(sistema, /Proyecto en pantalla: PRY-2026-001 · Portal de transparencia \(modalidad Orden de Servicio; estado en ejecución\)/);
  assert.match(sistema, /Modalidad ORDEN DE SERVICIO/);
  assert.ok(!/CONTRATO Y ADENDAS/.test(sistema), 'no mezcla los conceptos de GF2026');
  const resultado = (id) => JSON.parse(cliente.llamadas.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((x) => x.type === 'tool_result' && x.tool_use_id === id).content);
  assert.deepEqual(resultado('r1').consultores.map((x) => x.clave), ['ZZA'], 'solo los profesionales del proyecto');
  assert.equal(resultado('r1').consultores[0].entregables.vencidos, 1);
  const alertas = resultado('r2');
  assert.ok(alertas.length && alertas.every((a) => a.clave === 'ZZA'));
  assert.ok(alertas.some((a) => a.codigo === 'ENTREGABLE_VENCIDO'));
  const [parte] = resultado('r3');
  assert.equal(parte.clave, 'ZZA'); assert.equal(parte.fecha, '02/11/2026');
  const det = resultado('r4');
  assert.equal(det.orden_servicio.numero, 'OS-0077-2026');
  assert.equal(det.entregables[0].semaforo, 'ROJO');
  const proyectos = resultado('r5').proyectos;
  assert.ok(proyectos.some((x) => x.codigo === 'GF2026') && proyectos.some((x) => x.codigo === 'PRY-2026-001'));
  assert.ok(proyectos.every((x) => !('monto_comprometido' in x)));
  assert.ok(resultado('r6').some((b) => b.entidad === 'parte_diario'), 'la bitácora del proyecto incluye sus partes');
  const enviado = JSON.stringify(cliente.llamadas.map((l) => l.messages));
  assert.ok(!/98765.43|\\"monto\\"/.test(enviado), 'el monto de la OS nunca llega al modelo (ni por la bitácora)');
  assert.ok(!/45678912|987654321/.test(enviado), 'los partes van sin DNI ni teléfonos');

  // desde la ficha de un profesional de GF2026 (sin proyecto elegido), el proyecto en pantalla es el suyo
  const gf = (await servicio.datos(true)).consultores.find((x) => x.clave === 'ERB');
  const c2 = clienteSimulado([{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hola.' }] }]);
  await crearAgente({ servicio, cliente: c2 }).conversar({ texto: 'hola', usuario: { correo: 'admin@serfor.gob.pe', nombre: 'Admin', rol: 'ADMIN' }, consultor_id: gf.consultor_id });
  assert.match(c2.llamadas[0].system[0].text, /Proyecto en pantalla: GF2026/);
  assert.match(c2.llamadas[0].system[0].text, /CONTRATO Y ADENDAS/);
  // el profesional no tiene el tablero de todos los proyectos
  const usuarioProf = { correo: 'zza@ejemplo.com', nombre: 'Zoila', rol: 'PROFESIONAL', consultor_id: c.consultor_id };
  const c3 = clienteSimulado([{ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x1', name: 'resumen_proyectos', input: {} }] }, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'No.' }] }]);
  await crearAgente({ servicio, cliente: c3 }).conversar({ texto: 'todos los proyectos', usuario: usuarioProf });
  assert.ok(!c3.llamadas[0].tools.some((t) => t.name === 'resumen_proyectos'));
  const res = JSON.parse(c3.llamadas.at(-1).messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).find((x) => x.type === 'tool_result').content);
  assert.match(res.error, /desconocida/);
});
