/**
 * Inicio del profesional: la primera pantalla al ingresar, antes de su proyecto en ejecución (rediseño 02/12/2026).
 * Banda con sus cifras (avance frente a lo esperado, días que le quedan, próximo entregable y alertas), «¿Qué toca hoy?»
 * (lo que debe hacer, de lo más urgente a lo menos) y «Mi proyecto en ejecución» (periodo con sus entregables y el
 * botón para ingresar a la ficha). Solo muestra lo que calcula el servidor; aquí se cuentan y ordenan los datos.
 */
import { api, estado, esc, ff, titulo, dia, alertasAltas, alertaDelEquipo } from '../util.js';
import { pistaAvance, abrirAcciones } from './acciones.js';
import { ordenarPorPendientes, enSeguimiento } from './consultor.js';

const ATRASO = ['ATRASADA', 'SIN_INICIAR_VENCIDA'];
const coma = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');
const plural = (n, s, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;
const acotar = (n) => Math.min(100, Math.max(0, Number(n) || 0));
const PRESENTADOS = ['PRESENTADO', 'EN_REVISION', 'SUBSANADO', 'CONFORME', 'OBSERVADO'];
const ESTADO_PLAN = {
  POR_REGISTRAR: 'Por formular', EN_FORMULACION: 'En formulación', EN_REVISION_JEFE: 'En revisión del Jefe de Proyecto',
  EN_REVISION_ADMIN: 'En revisión del Administrador', OBSERVADO: 'Observado por el Administrador', APROBADO: 'Aprobado', RECIBIDO: 'Recibido',
};

/** Saludo según la hora de Lima. */
export function saludo() {
  const h = Number(new Date().toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Lima' }));
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
}

/** Va a la ficha del profesional y, cuando aparece `selector`, lo muestra (y lo pulsa si `pulsar`). */
function irAFicha(id, selector, pulsar = false) {
  location.hash = `#/consultor/${id}`;
  if (!selector) return;
  const fin = Date.now() + 6000;
  const t = setInterval(() => {
    const x = document.querySelector(selector);
    if (x) { clearInterval(t); if (pulsar) x.click(); else x.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
    if (Date.now() > fin) clearInterval(t);
  }, 120);
}

export async function vistaInicioProfesional(el) {
  const id = estado.usuario.consultor_id;
  titulo('INICIO', `${saludo()}, ${esc(estado.usuario.nombre || '')}`);
  if (!id) { el.innerHTML = '<div class="tarjeta"><div class="cuerpo vacio">Su cuenta aún no está vinculada a un profesional. Comuníquese con el Administrador.</div></div>'; return; }
  const d = await api('GET', `/consultores/${id}${estado.corte ? `?corte=${estado.corte}` : ''}`);
  const corte = String(d.corte).slice(0, 10); const hoy = dia(corte);
  const p = d.pronostico; const v = d.vigencia || {}; const k = d.contrato || {};
  const porOS = k.tipo_documento === 'ORDEN_SERVICIO';
  const seguimiento = enSeguimiento(d.plan);
  const ents = (d.entregables || []).filter((e) => e.contrato_id === k.contrato_id && e.estado !== 'ANULADO').sort((a, b) => a.numero - b.numero);
  const proxEnt = ents.find((e) => e.estado === 'PENDIENTE');
  const observados = ents.filter((e) => e.estado === 'OBSERVADO');
  const { lista } = ordenarPorPendientes(d.actividades.filter((a) => a.estado !== 'ANULADA'));
  const accionesDe = (a) => (d.acciones || {})[a.actividad_id] || [];
  const atrasada = (a) => ATRASO.includes((a.pronostico || {}).situacion);
  const pendientes = lista.filter((a) => !a.es_resumen && a.estado !== 'CONCLUIDA');
  const enMarcha = pendientes.filter((a) => a.estado === 'EN_CURSO' || atrasada(a) || dia(a.inicio_plan) <= hoy || accionesDe(a).length)
    .sort((a, b) => Number(atrasada(b)) - Number(atrasada(a)));
  const proximas = pendientes.filter((a) => !enMarcha.includes(a) && dia(a.inicio_plan) - hoy <= 7);
  const hoyRegistrada = (a) => accionesDe(a).some((x) => String(x.fecha).slice(0, 10) === corte);
  const altas = alertasAltas(d.alertas);

  // ---------------------------------------------------------------- banda
  const dr = v.dias_restantes;
  const dif = p ? Math.round((Number(p.avance_ponderado) - Number(p.avance_esperado)) * 10) / 10 : 0;
  const banda = `<section class="banda ini-banda" aria-label="Resumen al ${ff(corte)}">
    <div class="banda-cab"><div class="banda-id"><span class="ov">Inicio · corte ${ff(corte)}</span><span class="banda-titulo">${esc((d.proyecto && d.proyecto.nombre) || 'Su proyecto').toUpperCase()}</span></div></div>
    <div class="banda-cifras">
      <div class="banda-celda"><span class="ov">Avance del plan</span><span class="banda-num">${p ? `${coma(p.avance_ponderado)} %` : '—'}</span>
        ${p ? `<div class="banda-pista con-marca"><div class="banda-real" style="width:${acotar(p.avance_ponderado)}%"></div><u style="left:${acotar(p.avance_esperado)}%"></u></div>
        <span class="banda-sub">Esperado: ${coma(p.avance_esperado)} % · <b class="${dif < -0.05 ? 'inst-riesgo' : 'inst-ok'}">${dif < -0.05 ? `${coma(-dif)} pp por debajo` : 'al día'}</b></span>` : `<span class="banda-sub">${seguimiento ? 'Sin cálculo aún' : 'Desde la aprobación del plan'}</span>`}</div>
      <div class="banda-celda"><span class="ov">Le quedan</span><span class="banda-num">${dr === null || dr === undefined ? '—' : dr < 0 ? 'Vencida' : plural(dr, 'día')}</span>
        <span class="banda-sub">${v.fin_vigencia ? `${porOS ? 'Orden de Servicio' : 'Vigencia'} hasta ${ff(v.fin_vigencia)}` : 'Sin vigencia registrada'}</span></div>
      <div class="banda-celda"><span class="ov">Próximo entregable</span><span class="banda-num">${proxEnt ? `Entregable ${proxEnt.numero}` : ents.length ? 'Todos presentados' : '—'}</span>
        <span class="banda-sub">${proxEnt ? `Límite ${ff(proxEnt.fecha_limite)}${proxEnt.dias_para_vencer !== null && proxEnt.dias_para_vencer !== undefined ? ` · <b class="${proxEnt.dias_para_vencer < 0 ? 'inst-riesgo' : proxEnt.semaforo === 'AMBAR' ? 'inst-alerta' : 'inst-ok'}">${proxEnt.dias_para_vencer < 0 ? `vencido hace ${plural(-proxEnt.dias_para_vencer, 'día')}` : `faltan ${plural(proxEnt.dias_para_vencer, 'día')}`}</b>` : ''}` : ents.length ? `${plural(ents.length, 'entregable')} del servicio` : 'Sin entregables registrados'}</span></div>
      <a class="banda-celda ini-enlace" href="#/consultor/${id}" data-alertas><span class="ov">Alertas</span><span class="banda-num">${d.alertas.length}</span>
        <span class="banda-sub">${d.alertas.length ? `${altas ? `<b class="inst-riesgo">${plural(altas, 'alta')}</b> · ` : ''}pulse para verlas` : 'Sin alertas pendientes'}</span></a>
    </div></section>`;

  // ---------------------------------------------------------------- ¿Qué toca hoy?
  const filas = [];
  const fila = (chip, clase, tit, detalle, boton) => filas.push(`<li class="ini-fila"><span class="badge ${clase} ini-chip">${chip}</span><div class="ini-cuerpo"><b>${tit}</b>${detalle ? `<small>${detalle}</small>` : ''}</div>${boton}</li>`);
  if (!seguimiento) {
    const est = d.plan ? d.plan.estado : 'POR_REGISTRAR';
    const devuelto = est === 'EN_FORMULACION' && d.plan && d.plan.observacion_revision;
    const lePide = ['POR_REGISTRAR', 'EN_FORMULACION'].includes(est);
    fila(devuelto ? 'Devuelto' : lePide ? 'Pendiente' : 'En revisión', devuelto ? 'b-ambar' : lePide ? 'b-ambar' : 'b-azul', 'Plan de trabajo',
      devuelto ? esc(d.plan.observacion_revision) : lePide ? 'Formule su plan y envíelo para revisión: las acciones se registran desde su aprobación.' : esc(ESTADO_PLAN[est] || est),
      `<a class="btn ${lePide ? 'prim' : ''}" href="#/formular">${lePide ? 'Formular plan' : 'Ver plan'}</a>`);
  }
  for (const a of enMarcha) {
    const pr = a.pronostico || {};
    const reg = hoyRegistrada(a);
    const chip = atrasada(a) ? `Atrasada${pr.desvio_dias > 0 ? ` +${pr.desvio_dias} d` : ''}` : reg ? '✓ Registrada hoy' : 'En curso';
    const clase = atrasada(a) ? 'b-rojo' : reg ? 'b-verde' : 'b-azul';
    const det = `Avance ${coma(a.avance)} %${pr.avance_esperado !== undefined && pr.avance_esperado !== null ? ` de ${coma(pr.avance_esperado)} % esperado` : ''} · plan hasta ${ff(a.fin_plan)}${reg ? ' · ya registró una acción hoy' : ''}`;
    fila(chip, clase, `${esc(a.numero)} · ${esc(a.descripcion)}`, det,
      seguimiento ? `<button type="button" class="btn ${reg ? '' : 'prim'}" data-acciones="${a.actividad_id}">${reg ? 'Registrar otra' : 'Registrar acción'}</button>` : '<a class="btn" href="#/acciones">Ver</a>');
  }
  for (const e of observados) fila('Observado', 'b-rojo', `Entregable ${e.numero}: subsane las observaciones`, e.fecha_limite_subsanacion ? `Plazo para subsanar: ${ff(e.fecha_limite_subsanacion)}` : '', '<button type="button" class="btn" data-ir-os>Ver entregables</button>');
  if (proxEnt) {
    const n = proxEnt.dias_para_vencer;
    fila(n === null || n === undefined ? 'Pendiente' : n < 0 ? 'Vencido' : n === 0 ? 'Vence hoy' : `${n} d`, n !== null && n < 0 ? 'b-rojo' : proxEnt.semaforo === 'AMBAR' || (n !== null && n <= 7) ? 'b-ambar' : 'b-gris',
      `Entregable ${proxEnt.numero} · límite ${ff(proxEnt.fecha_limite)}`, `${esc(proxEnt.nombre || '')}${proxEnt.avance !== null && proxEnt.avance !== undefined ? ` · avance ${coma(proxEnt.avance)} %` : ''}`, '<button type="button" class="btn" data-ir-os>Ver entregables</button>');
  }
  for (const a of proximas) {
    const n = dia(a.inicio_plan) - hoy;
    fila(n <= 0 ? 'Hoy' : n === 1 ? 'Mañana' : `En ${n} días`, 'b-gris', `Inicia la ${esc(a.numero)} · ${esc(a.descripcion)}`, `Plan ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}`, '<a class="btn" href="#/acciones">Ver</a>');
  }
  if (altas) fila(plural(altas, 'alerta alta', 'alertas altas'), 'b-rojo', 'Revise las alertas de su proyecto', esc(d.alertas.find((a) => a.prioridad === 'ALTA' && !alertaDelEquipo(a)).titulo), '<button type="button" class="btn" data-alertas>Ver alertas</button>');
  const pendientesHoy = enMarcha.filter((a) => !hoyRegistrada(a)).length;
  const toca = `<div class="tarjeta"><div class="cab"><div><h2>¿QUÉ TOCA HOY?</h2><span class="mut2">De lo más urgente a lo menos · ${seguimiento ? (enMarcha.length ? (pendientesHoy ? `${plural(pendientesHoy, 'actividad', 'actividades')} sin registro hoy` : 'registró todas sus actividades en marcha') : 'sin actividades en marcha') : 'el plan aún no está en seguimiento'}</span></div><a class="btn peq" href="#/acciones">Registrar acciones ejecutadas</a></div>
    <ul class="ini-lista">${filas.join('') || '<li class="ini-fila"><span class="badge b-verde ini-chip">✓ Al día</span><div class="ini-cuerpo"><b>No tiene pendientes para hoy</b><small>Revise su proyecto para ver el detalle de su plan.</small></div></li>'}</ul></div>`;

  // ---------------------------------------------------------------- Mi proyecto en ejecución
  const ini = k.fecha_inicio || (v.adenda_vigente && v.adenda_vigente.fecha_inicio) || (p && p.inicio_plan);
  const fin = v.fin_vigencia || k.fecha_fin || (p && p.fin_plan);
  let linea = '';
  if (ini && fin) {
    const i0 = dia(ini); const n = dia(fin) - i0 + 1;
    const x = (f) => acotar(((dia(f) - i0) / n) * 100);
    const actual = proxEnt ? proxEnt.numero : null;
    const tramo = (e, idx) => {
      const desde = idx ? dia(ents[idx - 1].fecha_limite) + 1 : i0;
      const ancho = Math.max(4, Math.min(100 - acotar(((desde - i0) / n) * 100), ((dia(e.fecha_limite) - desde + 1) / n) * 100));
      const [clase, txt] = e.estado === 'CONFORME' ? ['hecho', 'conforme'] : e.estado === 'OBSERVADO' ? ['riesgo', 'observado'] : PRESENTADOS.includes(e.estado) ? ['hecho', 'presentado'] : e.numero === actual ? ['actual', 'en curso'] : ['futuro', 'por ejecutar'];
      return `<span class="ini-ent ${clase}" style="left:${acotar(((desde - i0) / n) * 100)}%;width:${ancho}%" title="Entregable ${e.numero}: ${esc(e.nombre || '')} · límite ${ff(e.fecha_limite)}"><b>E${e.numero}</b> ${clase === 'hecho' ? '✓ ' : ''}${txt}</span>`;
    };
    const conFechas = ents.filter((e) => e.fecha_limite);
    linea = `<div class="ini-linea" role="img" aria-label="Periodo del ${ff(ini)} al ${ff(fin)}${conFechas.length ? `, con ${plural(conFechas.length, 'entregable')}` : ''}">
        ${conFechas.length ? conFechas.map((e) => tramo(e, ents.indexOf(e))).join('') : `<span class="ini-ent actual" style="left:0;width:${x(corte)}%"></span>`}
        ${hoy >= i0 && hoy < i0 + n ? `<span class="ini-hoy" style="left:${x(corte) + 50 / n}%"><b>${estado.corte ? 'Corte' : 'Hoy'}</b></span>` : ''}
      </div><div class="ini-escala mut2"><span>${ff(ini)}</span><span>${ff(fin)}</span></div>`;
  }
  const proyecto = `<div class="tarjeta"><div class="cab"><div><h2>MI PROYECTO EN EJECUCIÓN</h2><span class="mut2">${esc((d.proyecto && d.proyecto.nombre) || '')}${k.numero ? ` · ${porOS ? 'Orden de Servicio' : 'Contrato'} N.° ${esc(k.numero)}` : ''}${d.consultor.perfil ? ` · ${esc(d.consultor.perfil)}` : ''}</span></div>
      <a class="btn prim" href="#/consultor/${id}">Ingresar al proyecto <span aria-hidden="true">→</span></a></div>
    <div class="cuerpo ini-proy">${linea || '<p class="mut2" style="margin:0">El periodo se mostrará cuando se registre la notificación de su Orden de Servicio.</p>'}
      <div class="ini-pasos">
        <a href="#/formular" class="ini-paso ${d.plan && d.plan.estado === 'APROBADO' ? 'hecho' : ''}"><span class="ruta-n">${d.plan && d.plan.estado === 'APROBADO' ? '✓' : '1'}</span><span><b>Formular plan de trabajo</b><small>${d.plan ? esc(ESTADO_PLAN[d.plan.estado] || d.plan.estado) : 'Por formular'}${d.plan && d.plan.fecha_aprobacion ? ` el ${ff(d.plan.fecha_aprobacion)}` : ''}</small></span></a>
        <a href="#/acciones" class="ini-paso"><span class="ruta-n">2</span><span><b>Registrar acciones ejecutadas</b><small>${seguimiento ? `${plural(Object.values(d.acciones || {}).flat().length, 'acción registrada', 'acciones registradas')}` : 'Desde la aprobación del plan'}</small></span></a>
        <a href="#/consultor/${id}" class="ini-paso"><span class="ruta-n">3</span><span><b>Seguimiento y entregables</b><small>${ents.length ? `${ents.filter((e) => PRESENTADOS.includes(e.estado)).length} de ${ents.length} entregables presentados` : p ? `Avance ${coma(p.avance_ponderado)} %` : 'Sin datos aún'}</small></span></a>
      </div></div></div>`;

  el.innerHTML = banda + toca + proyecto;
  const refrescar = () => window.sgfRefrescar && window.sgfRefrescar();
  el.querySelectorAll('[data-acciones]').forEach((b) => { b.onclick = () => abrirAcciones(Number(b.dataset.acciones), { alCerrar: refrescar }); });
  el.querySelectorAll('[data-ir-os]').forEach((b) => { b.onclick = () => irAFicha(id, '#t-os'); });
  el.querySelectorAll('[data-alertas]').forEach((b) => { b.onclick = (ev) => { ev.preventDefault(); irAFicha(id, '#b-alertas', true); }; });
}
