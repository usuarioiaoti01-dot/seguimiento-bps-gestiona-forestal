import { api, esc, ff, fh, titulo, badge, puede, aviso, fallo, modal, opciones, estado, NOMBRE_PERFIL } from '../util.js';

export async function vistaConfiguracion(el) {
  titulo('Configuración', 'Parámetros del pronóstico, calendario de feriados, usuarios y consumo del asistente');
  const admin = puede('ADMIN'); // Administrador: usuarios y perfiles
  const jefe = puede('EDITOR'); // Jefe de Proyecto y Director OTI / Administrador: consumo de IA e historial de planes (consulta)
  const { parametros, feriados, corte_vigente: corte } = await api('GET', '/parametros');
  const [usuarios, uso, e, revisiones] = await Promise.all([admin ? api('GET', '/usuarios') : [], jefe ? api('GET', '/ia/uso') : [], admin ? api('GET', '/estado') : { consultores: [] }, jefe ? api('GET', '/formulacion/historial') : []]);
  const consultores = e.consultores;
  const claveDe = Object.fromEntries(consultores.map((c) => [c.consultor_id, c.clave]));
  el.innerHTML = `
  <div class="rejilla-2">
    <div class="tarjeta"><div class="cab"><h2>Parámetros del pronóstico</h2><span class="mut2">Corte vigente: ${ff(corte)}</span></div>
      <div class="cuerpo sin tabla-env"><table><thead><tr><th>Parámetro</th><th>Valor</th><th>Descripción</th><th></th></tr></thead><tbody>
      ${parametros.map((p) => `<tr><td class="num"><b>${esc(p.codigo)}</b></td><td>${esc(p.valor || '(vacío)')}</td><td class="mut2 desc">${esc(p.descripcion || '')}</td><td>${admin ? `<button class="btn peq" data-p="${esc(p.codigo)}">Cambiar</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="tarjeta"><div class="cab"><h2>Feriados y días no laborables</h2>${admin ? '<button class="btn peq" id="b-fer">Agregar</button>' : ''}</div>
      <div class="cuerpo sin tabla-env" style="max-height:380px;overflow:auto"><table><thead><tr><th>Fecha</th><th>Descripción</th><th>Tipo</th><th></th></tr></thead><tbody>
      ${feriados.map((f) => `<tr><td class="num">${ff(f.fecha)}</td><td>${esc(f.descripcion)}</td><td class="mut2">${esc(f.tipo)}</td><td>${admin ? `<button class="btn peq peligro" data-f="${esc(f.fecha)}">Quitar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <div class="cuerpo mut2">Solo se usan en planes configurados en días hábiles. Verifique cada año los feriados y los días no laborables que declare el Poder Ejecutivo para el sector público.</div></div>
  </div>
  ${jefe ? `<div class="tarjeta"><div class="cab"><h2>Historial de revisión de planes de trabajo</h2><span class="mut2">Etapas, responsables y comentarios</span></div>
    <div class="cuerpo sin tabla-env" style="max-height:340px;overflow:auto"><table><thead><tr><th>Fecha</th><th>Profesional</th><th>Usuario</th><th>Etapa</th><th>Comentario</th></tr></thead><tbody>
    ${revisiones.map((h) => `<tr><td class="num">${fh(h.fecha)}</td><td>${esc(h.consultor)} <span class="mut2">${esc(h.clave)}</span></td><td>${esc(h.usuario)}</td><td>${h.de ? `${badge(h.de)} → ` : ''}${badge(h.a)}</td><td class="mut2 desc">${esc(h.comentario || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">Sin movimientos</td></tr>'}</tbody></table></div></div>
  <div class="rejilla-2">
    ${admin ? `<div class="tarjeta"><div class="cab"><h2>Usuarios</h2><div class="acciones">
        <button class="btn peq" id="b-lote">Crear cuentas de profesionales</button><button class="btn peq prim" id="b-usr">Nuevo usuario</button></div></div>
      <div class="cuerpo sin tabla-env"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Perfil</th><th>Estado</th><th>Último acceso</th><th></th></tr></thead><tbody>
      ${usuarios.map((u) => `<tr class="${u.activo ? '' : 'anulada'}"><td>${esc(u.nombre)}</td><td>${esc(u.correo)}</td>
        <td>${esc(NOMBRE_PERFIL[u.rol] || u.rol)}${u.director_oti ? ' <span class="badge b-verde" title="La misma cuenta ingresa también como Director OTI; al entrar elige el perfil">+ Director OTI</span>' : ''}${u.consultor_id ? ` <span class="mut2">${esc(claveDe[u.consultor_id] || '')}</span>` : ''}</td>
        <td>${u.activo ? 'Activo' : 'Inactivo'}${u.debe_cambiar_clave ? '<br><span class="mut2">clave temporal</span>' : ''}</td><td class="num mut2">${fh(u.ultimo_acceso)}</td>
        <td style="white-space:nowrap"><button class="btn peq" data-u="${u.usuario_id}">Editar</button> <button class="btn peq" data-reset="${u.usuario_id}">Restablecer clave</button>
          ${u.correo === estado.usuario.correo ? '' : `<button class="btn peq ${u.activo ? 'peligro' : ''}" data-act="${u.usuario_id}">${u.activo ? 'Desactivar' : 'Activar'}</button>`}</td></tr>`).join('')}</tbody></table></div>
      <div class="cuerpo mut2"><b>Director OTI:</b> registra los proyectos y define sus equipos, ve toda la información, modifica o agrega cualquier dato, da la aprobación final de los planes de trabajo, cierra proyectos y resuelve Órdenes de Servicio. <b>Administrador:</b> los mismos permisos en la misma cuenta, más la administración del sistema (cuentas, perfiles, parámetros, feriados y correos); al ingresar se elige con qué perfil se accede (el administrador principal tiene siempre ambos). <b>Jefe de Proyecto:</b> supervisa a los profesionales de los proyectos de su equipo (registra profesionales y Órdenes de Servicio, revisa y remite los planes al Director OTI, registra la supervisión diaria y da la conformidad de los entregables) e informa al Director OTI; consulta los demás proyectos. <b>Profesional:</b> solo su propia información; formula su plan hasta enviarlo y, en seguimiento, registra lo que hizo y su avance con «Acciones». Las cuentas no se eliminan: se desactivan.</div></div>` : ''}
    <div class="tarjeta"><div class="cab"><h2>Consumo del asistente de IA</h2><span class="mut2">${estado.ia ? 'Activo' : 'Sin ANTHROPIC_API_KEY'}</span></div>
      <div class="cuerpo sin tabla-env"><table><thead><tr><th>Día</th><th class="d">Respuestas</th><th class="d">Tokens de entrada</th><th class="d">Tokens de salida</th></tr></thead><tbody>
      ${uso.map((x) => `<tr><td class="num">${ff(x.dia)}</td><td class="d num">${x.respuestas}</td><td class="d num">${Number(x.tokens_entrada).toLocaleString('es-PE')}</td><td class="d num">${Number(x.tokens_salida).toLocaleString('es-PE')}</td></tr>`).join('') || '<tr><td colspan="4" class="vacio">Sin consumo registrado</td></tr>'}</tbody></table></div>
      <div class="cuerpo mut2">Sirve de sustento para dimensionar los créditos de consumo (tokens) del servicio de IA.</div></div>
  </div>` : ''}`;

  el.querySelectorAll('[data-p]').forEach((b) => { b.onclick = async () => {
    const p = parametros.find((x) => x.codigo === b.dataset.p);
    const campo = p.codigo === 'FECHA_CORTE' ? `<input type="date" name="valor" value="${esc(p.valor)}"><span class="mut2">Déjelo vacío para usar siempre la fecha del día.</span>`
      : p.codigo === 'METODO_PRONOSTICO' ? `<select name="valor">${opciones([['RENDIMIENTO', 'Rendimiento (SPI)'], ['LINEAL', 'Lineal']], p.valor)}</select>` : `<input name="valor" value="${esc(p.valor)}">`;
    const r = await modal({ titulo: p.codigo, contenido: `<p class="mut" style="margin:0">${esc(p.descripcion || '')}</p><div class="campo">${campo}</div>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }] });
    if (r.valor !== 'ok') return;
    try { await api('PUT', `/parametros/${p.codigo}`, { valor: r.datos.valor ?? '' }); aviso('Parámetro actualizado · pronóstico recalculado', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
  }; });
  el.querySelectorAll('[data-f]').forEach((b) => { b.onclick = async () => { try { await api('DELETE', `/feriados/${b.dataset.f}`); window.sgfRefrescar(); } catch (err) { fallo(err); } }; });
  const bf = el.querySelector('#b-fer');
  if (bf) bf.onclick = async () => {
    const r = await modal({ titulo: 'Agregar feriado o día no laborable', contenido: `<div class="form"><div class="campo"><label>Fecha</label><input type="date" name="fecha"></div><div class="campo"><label>Tipo</label><select name="tipo"><option value="FERIADO">Feriado</option><option value="NO_LABORABLE">Día no laborable</option></select></div><div class="campo ancho"><label>Descripción</label><input name="descripcion"></div></div>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }] });
    if (r.valor !== 'ok') return;
    try { await api('POST', '/feriados', r.datos); window.sgfRefrescar(); } catch (err) { fallo(err); }
  };
  const bu = el.querySelector('#b-usr');
  if (bu) bu.onclick = () => editarUsuario(null, consultores, usuarios);
  const bl = el.querySelector('#b-lote');
  if (bl) bl.onclick = () => crearCuentasProfesionales(consultores, usuarios);
  const usuarioDe = (id) => usuarios.find((u) => u.usuario_id === Number(id));
  el.querySelectorAll('[data-u]').forEach((b) => { b.onclick = () => editarUsuario(usuarioDe(b.dataset.u), consultores, usuarios); });
  el.querySelectorAll('[data-reset]').forEach((b) => { b.onclick = () => restablecerClave(usuarioDe(b.dataset.reset)); });
  el.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => cambiarActivo(usuarioDe(b.dataset.act)); });
  if (admin) tarjetaCorreo(el).then(() => tarjetaReporte(el)).catch((err) => console.warn('[correo de alertas]', err.message));
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'setiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMes = (m) => { const [a, n] = String(m).split('-').map(Number); return `${MESES[n - 1]} de ${a}`; };

/** Reporte mensual para Gerencia por correo: programación, destinatarios, último envío, prueba y envío manual. */
async function tarjetaReporte(el) {
  const r = await api('GET', '/reporte-correo');
  const c = r.configuracion; const u = r.ultimo_envio;
  const estadoTxt = !c.configurado ? `<span class="badge b-ambar">Sin configurar</span> <span class="mut2">${esc(c.motivo)}</span>`
    : c.activo ? `<span class="badge b-verde">Activo</span> <span class="mut2">${c.dia_habil === 1 ? 'primer' : `${c.dia_habil}.°`} día hábil de cada mes a las ${esc(c.hora)} (hora de Lima)</span>`
      : '<span class="badge b-gris">Configurado, desactivado</span> <span class="mut2">REPORTE_MENSUAL_CORREO=false</span>';
  const pendiente = r.enviado ? `<b>${esc(nombreMes(r.mes))}</b><small>ya enviado</small>` : `<b>${esc(nombreMes(r.mes))}</b><small>${c.activo && c.configurado ? `se enviará el ${ff(r.fecha_programada)}${r.hoy > r.fecha_programada ? ' (atrasado: en la próxima revisión)' : ''}` : 'pendiente'}</small>`;
  // meses que se pueden enviar: los 12 anteriores y el actual
  const meses = []; { let [a, m] = r.hoy.slice(0, 7).split('-').map(Number); for (let i = 0; i < 13; i++) { meses.push(`${a}-${String(m).padStart(2, '0')}`); m--; if (!m) { m = 12; a--; } } }
  el.insertAdjacentHTML('beforeend', `<div class="tarjeta" id="t-reporte"><div class="cab"><h2>Reporte mensual para Gerencia por correo</h2><div class="acciones">
      <select id="r-mes" aria-label="Mes del reporte">${opciones(meses.map((m) => [m, nombreMes(m)]), r.mes)}</select>
      <button class="btn peq" id="b-r-ver">Ver PDF</button>
      ${c.configurado ? '<button class="btn peq" id="b-r-prueba">Enviarme una prueba</button><button class="btn peq prim" id="b-r-env">Enviar ahora</button>' : ''}</div></div>
    <div class="cuerpo"><div class="datos">
      <div class="dato"><small>Estado</small><div>${estadoTxt}</div></div>
      <div class="dato"><small>Mes por informar</small>${pendiente}</div>
      <div class="dato"><small>Destinatarios</small><b>${r.destinatarios.length}</b><small>${esc(r.destinatarios.join(', ') || 'ninguno')}</small></div>
      <div class="dato"><small>Último envío</small><b class="num">${u ? esc(nombreMes(u.mes)) : '—'}</b>${u ? `<small>${esc(u.fecha ? u.fecha.split('-').reverse().join('/') : fh(u.registrado))} · ${u.enviados ?? 0} enviado(s)${u.fallidos ? ` · ${u.fallidos} con error` : ''} · ${esc(u.origen === 'UI' ? `manual (${u.usuario})` : 'automático')}</small>` : ''}</div>
    </div></div>
    <div class="cuerpo mut2">Lleva adjunto el PDF del reporte mensual (todos los proyectos, corte al último día del mes) ${c.montos ? '<b>con</b>' : 'sin'} montos de las Órdenes de Servicio; el texto del correo solo trae las cifras del resumen. Si el servidor estuvo apagado el día programado, se envía en la siguiente revisión. La configuración está en el <code>.env</code> del servidor (REPORTE_MENSUAL_* y la cuenta CORREO_* del correo de alertas).</div></div>`);
  const t = el.querySelector('#t-reporte');
  const mes = () => t.querySelector('#r-mes').value;
  t.querySelector('#b-r-ver').onclick = () => window.open(`/api/reportes/mensual.pdf?mes=${encodeURIComponent(mes())}`, '_blank', 'noopener');
  const accion = async (boton, fn) => { boton.disabled = true; try { await fn(); } catch (err) { fallo(err); } finally { boton.disabled = false; } };
  const bpr = t.querySelector('#b-r-prueba');
  if (bpr) bpr.onclick = () => accion(bpr, async () => { const x = await api('POST', '/reporte-correo/enviar', { mes: mes(), prueba: true }); aviso(x.enviados.length ? `Prueba del reporte de ${x.nombre_mes} enviada a ${x.enviados[0]}` : `No se pudo enviar: ${(x.fallidos[0] || {}).error || 'sin destinatario'}`, x.enviados.length ? 'exito' : 'error'); });
  const benv = t.querySelector('#b-r-env');
  if (benv) benv.onclick = async () => {
    const m = mes();
    const ok = await modal({ titulo: `Enviar el reporte de ${nombreMes(m)}`, contenido: `<p style="margin:0">Se enviará el reporte de <b>${esc(nombreMes(m))}</b> a ${r.destinatarios.length} destinatario(s): ${esc(r.destinatarios.join(', '))}.${m === r.mes ? ' Quedará como el envío de este mes (el automático ya no se repetirá).' : ''}${m === r.hoy.slice(0, 7) ? ' El mes aún está en curso: el corte será hoy.' : ''}</p>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Enviar', clase: 'prim', valor: 'ok' }] });
    if (ok.valor !== 'ok') return;
    accion(benv, async () => { const x = await api('POST', '/reporte-correo/enviar', { mes: m }); aviso(`Reporte de ${x.nombre_mes}: ${x.enviados.length} correo(s) enviado(s)${x.fallidos.length ? `, ${x.fallidos.length} con error` : ''}`, x.fallidos.length ? 'error' : 'exito'); window.sgfRefrescar(); });
  };
}

/** Correo diario de alertas por Google Workspace (P11): estado, vista previa, prueba y envío manual. */
async function tarjetaCorreo(el) {
  const r = await api('GET', '/alertas-correo');
  const c = r.configuracion; const u = r.ultimo_envio;
  const estadoTxt = !c.configurado ? `<span class="badge b-ambar">Sin configurar</span> <span class="mut2">${esc(c.motivo)}</span>`
    : c.activo ? `<span class="badge b-verde">Activo</span> <span class="mut2">todos los días${c.solo_habiles ? ' hábiles' : ''} a las ${esc(c.hora)} (hora de Lima)</span>`
      : '<span class="badge b-gris">Configurado, desactivado</span> <span class="mut2">ALERTAS_CORREO=false</span>';
  el.insertAdjacentHTML('beforeend', `<div class="tarjeta" id="t-correo"><div class="cab"><h2>Correo diario de alertas</h2><div class="acciones">
      <button class="btn peq" id="b-c-prev">Vista previa (${r.correos.length})</button>
      ${c.configurado ? '<button class="btn peq" id="b-c-con">Probar conexión</button><button class="btn peq" id="b-c-prueba">Enviarme una prueba</button><button class="btn peq prim" id="b-c-env">Enviar ahora</button>' : ''}</div></div>
    <div class="cuerpo"><div class="datos">
      <div class="dato"><small>Estado</small><div>${estadoTxt}</div></div>
      <div class="dato"><small>Remitente (Google Workspace)</small><b>${esc(c.remitente || '—')}</b><small>${c.modo === 'cuenta_servicio' ? 'cuenta de servicio con delegación de dominio' : 'contraseña de aplicación'}</small></div>
      <div class="dato"><small>Último envío</small><b class="num">${u ? `${esc(u.fecha ? u.fecha.split('-').reverse().join('/') : fh(u.registrado))}` : '—'}</b>${u ? `<small>${u.enviados ?? 0} enviado(s)${u.fallidos ? ` · ${u.fallidos} con error` : ''} · ${esc(u.origen === 'UI' ? `manual (${u.usuario})` : 'automático')}</small>` : ''}</div>
    </div></div>
    <div class="cuerpo mut2">Cada Jefe de Proyecto recibe las alertas de los proyectos de su equipo${c.copia_admin ? ' y el Administrador, el resumen de todos' : ''}: entregables por vencer o vencidos, subsanaciones y conformidades fuera de plazo, partes diarios faltantes, Órdenes de Servicio sin notificar y vigencias por vencer. Sin alertas no se envía nada. La configuración está en el <code>.env</code> del servidor (CORREO_* y ALERTAS_*).</div></div>`);
  const t = el.querySelector('#t-correo');
  t.querySelector('#b-c-prev').onclick = () => modal({
    titulo: `Correos que se enviarían hoy (${r.correos.length})`, ancho: 860,
    contenido: r.correos.length ? r.correos.map((x) => `<details class="tarjeta" style="margin:0 0 8px"><summary class="cuerpo"><b>${esc(x.para)}</b> · ${esc(x.asunto)} <span class="mut2">(${esc((x.proyectos || []).join(', '))})</span></summary>
      <pre class="cuerpo" style="white-space:pre-wrap;margin:0;font-size:12px">${esc(x.texto)}</pre></details>`).join('') : '<div class="vacio">Hoy no hay alertas que enviar.</div>',
  });
  const accion = async (boton, fn) => { boton.disabled = true; try { await fn(); } catch (err) { fallo(err); } finally { boton.disabled = false; } };
  const bcon = t.querySelector('#b-c-con');
  if (bcon) bcon.onclick = () => accion(bcon, async () => { await api('POST', '/alertas-correo/probar-conexion'); aviso('Conexión con Google Workspace correcta', 'exito'); });
  const bpr = t.querySelector('#b-c-prueba');
  if (bpr) bpr.onclick = () => accion(bpr, async () => { const x = await api('POST', '/alertas-correo/enviar', { prueba: true }); aviso(x.enviados.length ? `Prueba enviada a ${x.enviados[0]}` : `No se pudo enviar: ${(x.fallidos[0] || {}).error || 'sin destinatario'}`, x.enviados.length ? 'exito' : 'error'); });
  const benv = t.querySelector('#b-c-env');
  if (benv) benv.onclick = async () => {
    const ok = await modal({ titulo: 'Enviar ahora el correo de alertas', contenido: `<p style="margin:0">Se enviarán ${r.correos.length} correo(s) a los Jefes de Proyecto${c.copia_admin ? ' y al Administrador' : ''}. Quedará registrado como el envío de hoy (el automático ya no se repetirá).</p>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Enviar', clase: 'prim', valor: 'ok' }] });
    if (ok.valor !== 'ok') return;
    accion(benv, async () => { const x = await api('POST', '/alertas-correo/enviar', {}); aviso(`${x.enviados.length} correo(s) enviado(s)${x.fallidos.length ? `, ${x.fallidos.length} con error` : ''}`, x.fallidos.length ? 'error' : 'exito'); window.sgfRefrescar(); });
  };
}

/** Muestra las claves temporales (una sola vez) con un botón para copiarlas. */
async function mostrarClaves(titulo, filas) {
  const texto = filas.map((f) => `${f.nombre} · ${f.correo} · ${f.clave_temporal}`).join('\n');
  const p = modal({
    titulo, ancho: 760, botones: [{ texto: 'Cerrar', clase: 'prim', valor: 'ok' }],
    contenido: `<p class="mut" style="margin:0">Entregue cada clave a su titular por un canal seguro. <b>No se volverá a mostrar</b>: cada persona deberá definir su clave propia en su primer ingreso.</p>
      <div class="tabla-env"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Clave temporal</th></tr></thead><tbody>
      ${filas.map((f) => `<tr><td>${esc(f.nombre)}</td><td>${esc(f.correo)}</td><td style="font:600 15px var(--mono);user-select:all">${esc(f.clave_temporal)}</td></tr>`).join('')}</tbody></table></div>
      <div><button type="button" class="btn peq" id="b-copiar">Copiar todo</button></div>`,
  });
  const copiar = document.querySelector('.velo #b-copiar');
  if (copiar) copiar.onclick = async () => { try { await navigator.clipboard.writeText(texto); aviso('Claves copiadas', 'exito'); } catch { aviso('No se pudo copiar: seleccione las claves manualmente', 'error'); } };
  await p;
}

/** Alta de las cuentas de los profesionales que aún no tienen: un correo por cada uno (de cualquier dominio). */
async function crearCuentasProfesionales(consultores, usuarios) {
  const conCuenta = new Set(usuarios.filter((u) => u.consultor_id).map((u) => u.consultor_id));
  const pendientes = consultores.filter((c) => !conCuenta.has(c.consultor_id));
  if (!pendientes.length) { aviso('Todos los profesionales ya tienen una cuenta', 'exito'); return; }
  const r = await modal({
    titulo: `Crear cuentas de profesionales (${pendientes.length})`, ancho: 820,
    contenido: `<p class="mut" style="margin:0">Escriba el correo de cada profesional (puede ser de cualquier dominio). Se creará una cuenta con perfil Profesional y una clave temporal distinta para cada una. Las filas sin correo se omiten.</p>
      <div class="tabla-env" style="max-height:55vh;overflow:auto"><table><thead><tr><th>Profesional</th><th>Correo</th></tr></thead><tbody>
      ${pendientes.map((c) => `<tr><td>${esc(c.nombres)} <span class="mut2">${esc(c.clave)}</span></td><td><input type="email" name="correo_${c.consultor_id}" autocomplete="off" style="width:100%" aria-label="Correo de ${esc(c.nombres)}"></td></tr>`).join('')}</tbody></table></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Crear cuentas', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor !== 'ok') return;
  const cuentas = pendientes.map((c) => ({ consultor_id: c.consultor_id, correo: (r.datos[`correo_${c.consultor_id}`] || '').trim() })).filter((x) => x.correo);
  if (!cuentas.length) { aviso('Escriba al menos un correo', 'error'); return; }
  try {
    const res = await api('POST', '/usuarios/profesionales', { cuentas });
    await mostrarClaves(`${res.cuentas.length} cuenta(s) creada(s)`, res.cuentas);
    window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

async function restablecerClave(u) {
  const ok = await modal({
    titulo: 'Restablecer clave', botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Restablecer', clase: 'prim', valor: 'ok' }],
    contenido: `<p style="margin:0">Se generará una nueva clave temporal para <b>${esc(u.nombre)}</b> (${esc(u.correo)}). La clave actual dejará de servir y se le pedirá definir una nueva en su próximo ingreso.</p>`,
  });
  if (ok.valor !== 'ok') return;
  try {
    const res = await api('PATCH', `/usuarios/${u.usuario_id}`, { restablecer: true });
    await mostrarClaves('Clave restablecida', [{ nombre: res.usuario.nombre, correo: res.usuario.correo, clave_temporal: res.clave_temporal }]);
    window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

async function cambiarActivo(u) {
  const desactivar = !!u.activo;
  const ok = await modal({
    titulo: desactivar ? 'Desactivar cuenta' : 'Activar cuenta', botones: [{ texto: 'Cancelar', valor: null }, { texto: desactivar ? 'Desactivar' : 'Activar', clase: 'prim', valor: 'ok' }],
    contenido: `<p style="margin:0">${desactivar ? `<b>${esc(u.nombre)}</b> ya no podrá ingresar y su sesión actual se cerrará de inmediato. La cuenta no se elimina: puede volver a activarla.` : `<b>${esc(u.nombre)}</b> podrá volver a ingresar con su clave actual.`}</p>`,
  });
  if (ok.valor !== 'ok') return;
  try { await api('PATCH', `/usuarios/${u.usuario_id}`, { activo: desactivar ? 0 : 1 }); aviso(desactivar ? 'Cuenta desactivada' : 'Cuenta activada', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
}

async function editarUsuario(u, consultores, usuarios) {
  const nuevo = !u;
  const propia = !nuevo && u.correo === estado.usuario.correo; // no puede cambiar su propio perfil ni desactivarse
  const ocupados = new Set(usuarios.filter((x) => x.consultor_id && (!u || x.usuario_id !== u.usuario_id)).map((x) => x.consultor_id));
  const libres = consultores.filter((c) => !ocupados.has(c.consultor_id));
  const p = modal({
    titulo: nuevo ? 'Nuevo usuario' : u.nombre,
    contenido: `<div class="form">
      <div class="campo ancho"><label>Correo electrónico (cualquier dominio)</label><input name="correo" type="email" value="${esc(u ? u.correo : '')}" ${nuevo ? '' : 'disabled'}></div>
      <div class="campo ancho"><label>Nombre</label><input name="nombre" value="${esc(u ? u.nombre : '')}"></div>
      <div class="campo"><label>Perfil</label><select name="rol" ${propia ? 'disabled' : ''}>${opciones([['PROFESIONAL', 'Profesional'], ['JEFE_PROYECTO', 'Jefe de Proyecto'], ['ADMIN', 'Administrador']], u ? u.rol : 'PROFESIONAL')}</select></div>
      <div class="campo ancho" id="c-dir"><label class="caja-car"><input type="checkbox" name="director_oti" ${u && u.director_oti ? 'checked' : ''} ${propia || (u && u.principal) ? 'disabled' : ''}><span><b>También ingresa como Director OTI</b><small>${u && u.principal ? 'El administrador principal tiene siempre los dos perfiles.' : 'Mismo correo y mismos permisos que el Administrador; al ingresar elige con qué perfil accede.'}</small></span></label></div>
      <div class="campo" id="c-prof"><label>Profesional al que pertenece</label><select name="consultor_id"><option value="">— Seleccione —</option>${opciones(libres.map((c) => [c.consultor_id, `${c.nombres} (${c.clave})`]), u && u.consultor_id)}</select></div>
      ${nuevo ? '' : `<div class="campo"><label>Estado</label><select name="activo" ${propia ? 'disabled' : ''}>${opciones([[1, 'Activo'], [0, 'Inactivo']], u.activo ? 1 : 0)}</select></div>`}</div>
      ${nuevo ? '<p class="mut2" style="margin:0">Se generará una clave temporal que se mostrará una sola vez; se pedirá cambiarla en el primer ingreso.</p>' : ''}`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }],
  });
  const velo = document.querySelector('.velo');
  const selRol = velo.querySelector('[name="rol"]');
  const mostrarProf = () => { velo.querySelector('#c-prof').style.display = selRol.value === 'PROFESIONAL' ? '' : 'none'; velo.querySelector('#c-dir').style.display = selRol.value === 'ADMIN' ? '' : 'none'; };
  selRol.onchange = mostrarProf; mostrarProf();
  const r = await p;
  if (r.valor !== 'ok') return;
  try {
    const rol = propia ? u.rol : r.datos.rol;
    const consultor_id = rol === 'PROFESIONAL' ? Number(r.datos.consultor_id) || null : null;
    // perfil Director OTI: solo para cuentas de Administrador; la propia y la del principal no se cambian aquí
    const dir = propia || (u && u.principal) ? {} : { director_oti: rol === 'ADMIN' ? r.datos.director_oti : 0 };
    let res;
    if (nuevo) res = await api('POST', '/usuarios', { correo: r.datos.correo, nombre: r.datos.nombre, rol, consultor_id, ...dir });
    else res = await api('PATCH', `/usuarios/${u.usuario_id}`, { nombre: r.datos.nombre, rol, consultor_id, ...dir, ...(propia ? {} : { activo: Number(r.datos.activo) }) });
    if (res.clave_temporal) await mostrarClaves('Clave temporal', [{ nombre: res.usuario.nombre, correo: res.usuario.correo, clave_temporal: res.clave_temporal }]);
    aviso('Usuario guardado', 'exito'); window.sgfRefrescar();
  } catch (err) { fallo(err); }
}
