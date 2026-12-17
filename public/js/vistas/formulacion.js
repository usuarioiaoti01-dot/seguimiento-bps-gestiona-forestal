import { verPlanPdf } from './plan-pdf.js';
import { api, estado, esc, ff, titulo, badge, puede, aviso, fallo, modal, esProfesional, avatarIA, ASISTENTES, dia, pedirTexto } from '../util.js';
import { pistaAvance } from './acciones.js';
import { abrirAsistentePlan } from './asistente-plan.js';
import { nombreEntregable, registrarNotificacion } from './orden-servicio.js';

const ETAPAS = ['Formulación', 'Revisión del Jefe de Proyecto', 'Revisión del Director OTI', 'Plan aprobado'];
const ETAPA_DE = { POR_REGISTRAR: 0, EN_FORMULACION: 0, EN_REVISION_JEFE: 1, OBSERVADO: 1, EN_REVISION_ADMIN: 2, APROBADO: 3 };
const subDe = (a) => a.subactividades || [];
const ORDINAL = ['', 'PRIMER', 'SEGUNDO', 'TERCER', 'CUARTO', 'QUINTO', 'SEXTO', 'SÉPTIMO', 'OCTAVO', 'NOVENO', 'DÉCIMO'];
/** «HITO 0 - PLAN DE TRABAJO», «HITO 1 - PRIMER ENTREGABLE»… (igual que server/hitos.js). */
export const tituloHito = (n) => (Number(n) === 0 ? 'HITO 0 - PLAN DE TRABAJO' : `HITO ${n} - ${ORDINAL[n] ? `${ORDINAL[n]} ENTREGABLE` : `ENTREGABLE N.° ${n}`}`);
/** Hitos del plan sin entregables registrados (contrato con adendas): del 1 al mayor que tiene el plan, más uno. */
const hitosPlan = (d) => { const max = Math.max(0, ...(d.hitos || []).map((h) => Number(h.numero)).filter((n) => Number.isInteger(n) && n > 0)); return max ? Array.from({ length: max + 1 }, (_, i) => i + 1) : []; };
const claveHito = (a) => (a.hito_numero === null || a.hito_numero === undefined ? null : Number(a.hito_numero));
/** Fila de cabecera de un hito: título, entregable, fecha límite, días y avisos (termina tarde, sin actividades). */
const claveGrupo = (n) => (n === null || n === undefined ? 'sin' : String(n));
const cabHito = (h, plegado = false) => `<tbody class="hito-cab${h.numero === null ? ' sin-hito' : ''}${plegado ? ' plegado' : ''}" data-hito="${claveGrupo(h.numero)}"><tr>
  <td colspan="4" class="hito-principal">
    <button type="button" class="hito-plegar" data-plegar-hito aria-expanded="${plegado ? 'false' : 'true'}" ${h.actividades ? '' : 'disabled'} title="${plegado ? 'Mostrar' : 'Ocultar'} las actividades del hito"><span class="hito-flecha" aria-hidden="true">${plegado ? '▸' : '▾'}</span><span class="hito-tit">${esc(h.titulo)}</span></button>
    ${h.nombre ? `<div class="hito-nom">${esc(nombreEntregable(h.nombre))}</div>` : ''}
    <div class="hito-dat">${h.fecha_limite ? `<span>Fecha límite${h.limite_referencial ? ' referencial' : ''}: <b>${ff(h.fecha_limite)}</b></span>` : ''}<span>${h.actividades ? `${h.actividades} actividad${h.actividades === 1 ? '' : 'es'}` : 'Sin actividades'}</span><span class="hito-fechas-en-act">${h.actividades ? `${ff(h.inicio)} – ${ff(h.fin)} · ${h.dias} d` : ''}</span>${h.excede ? '<span class="badge b-rojo">Termina después de la fecha límite</span>' : ''}${h.numero !== null && !h.actividades ? '<span class="badge b-ambar">Agregue sus actividades</span>' : ''}</div>
  </td>
  <td class="c-doc"></td>
  <td class="num c-fecha"><b>${h.actividades ? ff(h.inicio) : '—'}</b></td><td class="num c-fecha"><b>${h.actividades ? ff(h.fin) : '—'}</b></td><td class="d num"><b>${h.dias || 0}</b></td><td class="c-acc"></td>
</tr></tbody>`;
/** Hitos plegados de un plan: se recuerdan en este navegador (si el almacenamiento no está disponible, todos desplegados). */
const llavePlegados = (d) => `sgf.hitosPlegados.${(d.plan && d.plan.plan_id) || `c${d.consultor.consultor_id}`}`;
const hitosPlegados = (d) => { try { return new Set(JSON.parse(localStorage.getItem(llavePlegados(d)) || '[]')); } catch { return new Set(); } };
const guardarPlegados = (d, set) => { try { localStorage.setItem(llavePlegados(d), JSON.stringify([...set])); } catch { /* sin almacenamiento */ } };
/** Actividades agrupadas por hito (con entregables); sin hitos, la lista tal cual. '' si no hay actividades. */
const conHitos = (d, fila) => {
  if (!d.actividades.length) return '';
  const hitos = d.hitos || [];
  if (!hitos.length) return d.actividades.map(fila).join('');
  const plegados = hitosPlegados(d);
  // cada actividad lleva el hito de su grupo (data-hito) para plegarlo o desplegarlo desde la cabecera
  return hitos.map((h) => { const k = claveGrupo(h.numero); const oculto = plegados.has(k);
    return cabHito(h, oculto) + d.actividades.filter((a) => claveHito(a) === h.numero).map((a) => fila(a).replace('<tbody class="grupo', `<tbody data-hito="${k}" class="${oculto ? 'oculto-hito ' : ''}grupo`)).join(''); }).join('');
};
const docsDe = (a) => (a.documentos || []).map((x) => `<a class="doc-pdf" href="/api/formulacion/actividades/${a.actividad_id}/documentos/${x.n}" target="_blank" rel="noopener" title="${esc(x.nombre)}">${esc(x.nombre)}</a>`).join(''); // [{ texto, dias, producto, inicio_plan, fin_plan }]
const PENDIENTE_DE = { POR_REGISTRAR: 'Profesional', EN_FORMULACION: 'Profesional', EN_REVISION_JEFE: 'Jefe de Proyecto', OBSERVADO: 'Jefe de Proyecto', EN_REVISION_ADMIN: 'Director OTI', APROBADO: '—' };

/** Fecha de referencia: la de corte elegida o el día de hoy en Lima (aaaa-mm-dd). */
const hoyRef = () => estado.corte || new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const coma = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');

/** Indicadores del plan: periodo (con lo transcurrido), días asignados frente al periodo y aprobación o etapa. */
function indicadoresPlan(d, etapa) {
  const per = d.periodo; const perm = d.permisos;
  if (!per) return '';
  const hoy = dia(hoyRef()); const i0 = dia(per.inicio); const i1 = dia(per.fin);
  const trans = Math.min(100, Math.max(0, ((hoy - i0 + 1) / (i1 - i0 + 1)) * 100));
  const txtTrans = hoy < i0 ? `Inicia en ${i0 - hoy} día${i0 - hoy === 1 ? '' : 's'}` : hoy > i1 ? 'Periodo concluido' : `${coma(trans)} % del periodo transcurrido`;
  const tot = Number(d.resumen.total_dias) || 0; const dias = Number(per.dias_habiles) || 0;
  const claseDias = tot > dias ? ' kpi-riesgo' : tot < dias && d.actividades.length ? ' kpi-alerta' : '';
  const txtDias = !d.actividades.length ? 'Aún no hay actividades' : tot === dias ? 'Cuadra con el periodo de ejecución' : tot > dias ? `Excede el periodo en ${tot - dias} día${tot - dias === 1 ? '' : 's'}` : `Faltan ${dias - tot} día${dias - tot === 1 ? '' : 's'} por asignar`;
  const ap = d.aprobacion;
  return `<div class="plan-kpis form-kpis">
    <div class="plan-kpi"><small>Periodo de ejecución</small><b class="num">${ff(per.inicio)} – ${ff(per.fin)}</b>${pistaAvance(trans)}<span class="mut2">${per.dias_habiles} días hábiles (${per.dias_calendario} calendario) · ${txtTrans}</span></div>
    <div class="plan-kpi${claseDias}"><small>Días asignados a las actividades</small><b class="num">${tot} <span class="kpi-de">de ${dias}</span></b>${pistaAvance(dias ? Math.min(100, (tot / dias) * 100) : 0)}<span class="mut2">${txtDias}</span></div>
    ${ap ? `<div class="plan-kpi"><small>Aprobación del plan</small><b class="num">${ff(ap.fecha)}</b><span class="mut2">${ap.dias !== null && ap.dias !== undefined ? `${ap.dias} día${ap.dias === 1 ? '' : 's'} después de ${esc(ap.referencia || 'la suscripción de la adenda')} (${ff(ap.suscripcion)})` : 'Plan aprobado'}</span></div>`
    : `<div class="plan-kpi"><small>Etapa del plan</small><b>${esc(ETAPAS[etapa] || '—')}</b><span class="mut2">Pendiente de: ${esc(PENDIENTE_DE[perm.estado] || '—')}</span></div>`}
  </div>`;
}

/**
 * Línea de hitos: cada hito (entregable del TDR) en su tramo del periodo, con su fecha límite y la fecha de hoy, y una
 * tarjeta por hito con sus actividades. Pulsar un hito despliega sus actividades en la tabla.
 */
function lineaHitos(d) {
  const per = d.periodo;
  const hitos = (d.hitos || []).filter((h) => h.numero !== null && h.numero !== undefined);
  if (!per || !hitos.length || !d.actividades.length) return '';
  const i0 = dia(per.inicio); const n = dia(per.fin) - i0 + 1; const hoy = dia(hoyRef());
  const x = (f) => Math.min(100, Math.max(0, ((dia(f) - i0) / n) * 100));
  const enPlan = d.permisos && d.permisos.estado === 'APROBADO';
  const situacion = (h) => {
    const acts = d.actividades.filter((a) => (a.hito_numero === null || a.hito_numero === undefined ? null : Number(a.hito_numero)) === Number(h.numero));
    const conc = acts.filter((a) => a.estado === 'CONCLUIDA').length;
    if (acts.length && conc === acts.length) return { clase: 'hecho', texto: 'Concluido', conc, total: acts.length };
    if (h.inicio && dia(h.inicio) <= hoy && hoy <= dia(h.fin)) return { clase: 'actual', texto: 'En ejecución', conc, total: acts.length };
    if (h.fin && dia(h.fin) < hoy) return { clase: enPlan ? 'pasado' : 'futuro', texto: enPlan ? 'Plazo del plan cumplido, con actividades abiertas' : 'Periodo anterior a hoy', conc, total: acts.length };
    return { clase: 'futuro', texto: 'Por ejecutar', conc, total: acts.length };
  };
  const datos = hitos.map((h) => ({ h, s: situacion(h) }));
  return `<div class="tarjeta linea-hitos"><div class="cab"><div><h2>LÍNEA DE HITOS</h2><span class="mut2">Cada hito es un entregable del TDR · pulse uno para ver sus actividades</span></div>
      <span class="lh-ley"><span><i class="lh-c hecho"></i>Concluido</span><span><i class="lh-c actual"></i>En ejecución</span><span><i class="lh-c futuro"></i>Por ejecutar</span><span><i class="lh-lim"></i>Fecha límite</span></span></div>
    <div class="cuerpo">
      <div class="lh-pista" role="img" aria-label="Tramo de cada hito en el periodo del ${ff(per.inicio)} al ${ff(per.fin)}">
        ${datos.filter(({ h }) => h.inicio).map(({ h, s }) => `<span class="lh-tramo ${s.clase}${h.excede ? ' excede' : ''}" style="left:${x(h.inicio)}%;width:${Math.max(0.8, ((dia(h.fin) - dia(h.inicio) + 1) / n) * 100)}%" title="${esc(h.titulo)}: ${ff(h.inicio)} – ${ff(h.fin)}">${Number(h.numero) === 0 ? 'H0' : `H${h.numero}`}</span>`).join('')}
        ${datos.filter(({ h }) => h.fecha_limite && dia(h.fecha_limite) >= i0 && dia(h.fecha_limite) <= i0 + n - 1).map(({ h }) => `<span class="lh-limite" style="left:${x(h.fecha_limite) + 100 / n}%" title="Fecha límite del ${esc(h.titulo)}: ${ff(h.fecha_limite)}"></span>`).join('')}
        ${hoy >= i0 && hoy < i0 + n ? `<span class="lh-hoy" style="left:${x(hoyRef()) + 50 / n}%"><b>${estado.corte ? 'Corte' : 'Hoy'} ${ff(hoyRef()).slice(0, 5)}</b></span>` : ''}
      </div>
      <div class="lh-escala mut2"><span>${ff(per.inicio)}</span><span>${ff(per.fin)}</span></div>
      <div class="lh-tarjetas">${datos.map(({ h, s }) => `<button type="button" class="lh-hito ${s.clase}${h.excede ? ' excede' : ''}" data-ir-hito="${String(h.numero)}" ${h.actividades ? '' : 'disabled'} aria-label="${esc(h.titulo)}: ver sus actividades">
          <span class="lh-num">${Number(h.numero) === 0 ? '0' : h.numero}</span>
          <span class="lh-txt"><b>${esc(Number(h.numero) === 0 ? 'Plan de trabajo' : `Entregable ${h.numero}`)}</b>${h.nombre ? `<span class="lh-nom">${esc(nombreEntregable(h.nombre))}</span>` : ''}
            <span class="lh-dat">${h.actividades ? `${h.actividades} actividad${h.actividades === 1 ? '' : 'es'} · ${h.dias} d háb.` : 'Sin actividades'}${h.fecha_limite ? ` · límite ${ff(h.fecha_limite)}${h.limite_referencial ? ' (ref.)' : ''}` : ''}</span>
            <span class="lh-est">${s.total && (s.conc || enPlan) ? `${s.conc} de ${s.total} concluidas · ` : ''}${esc(s.texto)}${h.excede ? ' · <b class="bad">termina después de la fecha límite</b>' : ''}</span></span></button>`).join('')}</div>
    </div></div>`;
}

/**
 * Línea de estado bajo las etapas. Aprobado: sin insignia (la aprobación final va en el aviso, con su fecha) y con la
 * fecha en que el Jefe de Proyecto lo envió para la aprobación del Director de la OTI. En revisión: la fecha del envío
 * correspondiente.
 */
function estadoEnvio(estadoPlan, p) {
  if (!p) return badge(estadoPlan);
  const alDirector = p.fecha_aprobacion_jefe ? `Enviado para la aprobación del Director de la OTI el ${ff(p.fecha_aprobacion_jefe)}${p.aprobado_jefe_por ? ` por ${esc(p.aprobado_jefe_por)}` : ''}` : '';
  if (estadoPlan === 'APROBADO') return alDirector ? `<span class="mut2">${alDirector}</span>` : '';
  if (estadoPlan === 'EN_REVISION_ADMIN') return `${badge(estadoPlan)}${alDirector ? ` <span class="mut2">${alDirector}</span>` : ''}`;
  return `${badge(estadoPlan)}${p.fecha_envio ? ` <span class="mut2">Enviado por el profesional el ${ff(p.fecha_envio)}</span>` : ''}`;
}

/** Formular Plan de Trabajo: el profesional entra a su plan; el Jefe de Proyecto y el Director OTI ven la lista. */
export async function vistaFormular(el, [id]) {
  if (esProfesional()) return formulario(el, estado.usuario.consultor_id);
  if (id) return formulario(el, Number(id));
  const e = await api('GET', `/estado${estado.corte ? `?corte=${estado.corte}` : ''}`);
  titulo('FORMULAR PLAN DE TRABAJO', 'Plan de trabajo por profesional, con el periodo de su Orden de Servicio o adenda vigente');
  el.innerHTML = `<div class="tarjeta"><div class="cab"><h2>Planes de trabajo</h2></div><div class="cuerpo sin tabla-env"><table>
    <thead><tr><th>Profesional</th><th>Periodo vigente</th><th>Estado del plan</th><th>Pendiente de</th><th>Aprobación</th><th></th></tr></thead>
    <tbody>${e.consultores.map((c) => {
    const est = c.plan ? c.plan.estado : 'POR_REGISTRAR';
    const v = c.vigencia.adenda_vigente;
    const porOS = v && ['ORIGINAL', 'AMPLIACION'].includes(v.tipo_periodo);
    const docV = !v ? '' : porOS ? `Orden de Servicio N.° ${esc(c.contrato || '')}${v.tipo_periodo === 'AMPLIACION' ? ` · Ampliación N.° ${String(v.numero).padStart(2, '0')}` : ''}` : `Adenda ${String(v.numero).padStart(2, '0')}`;
    return `<tr class="clic" data-id="${c.consultor_id}"><td><b>${esc(c.nombres)}</b> <span class="mut2">${esc(c.clave)}</span><br><span class="mut2">${esc(c.perfil || '')}</span></td>
      <td class="num">${v ? `${ff(v.fecha_inicio)} – ${ff(c.vigencia.fin_vigencia)}<br><span class="mut2">${docV}</span>` : '<span class="mut2">Sin periodo vigente</span>'}</td>
      <td>${badge(est)}</td><td>${PENDIENTE_DE[est] || '—'}</td><td class="num">${c.plan && c.plan.fecha_aprobacion ? `${ff(c.plan.fecha_aprobacion)}${c.plan.dias_aprobacion !== null && c.plan.dias_aprobacion !== undefined ? `<br><span class="mut2">${c.plan.dias_aprobacion} día(s) tras ${porOS ? 'la notificación' : 'la adenda'}</span>` : ''}` : '<span class="mut2">—</span>'}</td><td><button type="button" class="btn peq">Abrir</button></td></tr>`;
  }).join('')}</tbody></table></div></div>
  <p class="mut2">Pulse un profesional para abrir su plan de trabajo. El plan se formula con la plantilla del cronograma de actividades; al enviarlo queda fijo y sigue las etapas de revisión.</p>`;
  el.querySelector('tbody').onclick = (ev) => { const tr = ev.target.closest('tr.clic'); if (tr) location.hash = `#/formular/${tr.dataset.id}`; };
}

async function formulario(el, consultorId) {
  const cargar = async () => api('GET', `/formulacion/${consultorId}`);
  let d = await cargar();
  titulo('CRONOGRAMA DE ACTIVIDADES', 'Formulación del plan de trabajo');

  const pintar = () => {
    const p = d.plan; const per = d.periodo; const perm = d.permisos; const ed = perm.puedeEditar;
    const etapa = ETAPA_DE[perm.estado] ?? 0;
    const dis = ed ? '' : 'disabled';
    const aviso1 = (() => {
      if (!per) {
        // modalidad Orden de Servicio: el periodo nace con la notificación (inicio = día siguiente; fin = notificación + plazo)
        const k = d.contrato || {};
        if (k.tipo_documento === 'ORDEN_SERVICIO' && !k.fecha_notificacion) {
          const puedeNotificar = puede('EDITOR') && !esProfesional() && k.estado_contratacion === 'REGISTRADA';
          return `<div class="alerta"><span class="badge b-ambar">Sin notificar</span><div class="t">La Orden de Servicio N.° ${esc(k.numero)} aún no se ha notificado</div><div class="d">El plazo del plan se cuenta desde el día siguiente de la notificación${k.plazo_dias ? `, durante ${k.plazo_dias} días calendario` : ''}. Al registrar la notificación queda fijado el periodo y se puede formular el plan con sus actividades.</div><div class="a">→ ${puedeNotificar ? '<button type="button" class="btn prim peq" id="b-notificar-os">Registrar la notificación</button>' : 'El Jefe de Proyecto o el Director OTI registra la notificación.'}</div></div>`;
        }
        return '<div class="alerta"><div class="t">Sin adenda vigente</div><div class="d">El plazo del plan lo fija la adenda vigente del profesional; registre la adenda para poder formular el plan.</div></div>';
      }
      if (perm.estado === 'OBSERVADO' && p.observacion_revision) return `<div class="alerta"><span class="badge b-rojo">Observado</span><div class="t">Observación del Director OTI</div><div class="d">${esc(p.observacion_revision)}</div><div class="a">→ ${perm.puedeAprobarJefe ? 'Corrija el plan y vuelva a aprobarlo para el Director OTI.' : 'Pendiente de la corrección del Jefe de Proyecto.'}</div></div>`;
      if (['POR_REGISTRAR', 'EN_FORMULACION'].includes(perm.estado) && p && p.observacion_revision) return `<div class="alerta"><span class="badge b-ambar">Devuelto</span><div class="t">El Jefe de Proyecto devolvió el plan para su modificación o complemento</div><div class="d">${esc(p.observacion_revision)}</div><div class="a">→ ${ed ? 'Haga los ajustes y vuelva a enviarlo para revisión y aprobación.' : 'Pendiente de los ajustes del profesional.'}</div></div>`;
      if (perm.estado === 'APROBADO') return `<div class="alerta"><span class="badge b-verde">Aprobado</span><div class="t">Plan aprobado el ${ff(p.fecha_aprobacion)}</div><div class="d">El plan quedó fijo y el seguimiento de fechas y actividades está en marcha.</div><div class="a">→ <a href="#/consultor/${d.consultor.consultor_id}">Ver en Seguimiento Actividades</a></div></div>`;
      // un Jefe de Proyecto que no es del equipo del proyecto solo consulta: se le dice por qué y quién lo resuelve
      if (!ed && estado.usuario && estado.usuario.rol === 'JEFE_PROYECTO' && !perm.puedeAprobarJefe && ['EN_FORMULACION', 'EN_REVISION_JEFE', 'OBSERVADO'].includes(perm.estado)) return `<div class="alerta"><span class="badge b-ambar">Solo consulta</span><div class="t">Usted no forma parte del equipo de este proyecto</div><div class="d">Por eso puede ver el plan pero no modificarlo, devolverlo ni aprobarlo. Solo el equipo del proyecto revisa y aprueba sus planes.</div><div class="a">→ Pida al Director OTI que lo agregue: «Administrar proyectos» → el proyecto → «Equipo». Luego vuelva a abrir esta pantalla.</div></div>`;
      if (!ed) return `<div class="alerta"><div class="t">Plan fijo</div><div class="d">${perm.estado === 'EN_REVISION_JEFE' ? 'Enviado para revisión del Jefe de Proyecto: no admite cambios mientras está en revisión. Solo podrá modificarlo si el Jefe de Proyecto se lo devuelve para que lo modifique o complemente.' : 'En revisión del Director OTI: no admite cambios.'}</div></div>`;
      if (perm.estado === 'EN_REVISION_JEFE' && perm.puedeDevolver) return '<div class="alerta"><div class="t">Revisión del Jefe de Proyecto</div><div class="d">Puede modificar las actividades y aprobar el plan para pasarlo a revisión del Director OTI, o devolverlo al profesional para que lo modifique o complemente.</div></div>';
      if (perm.estado === 'EN_REVISION_JEFE') return '<div class="alerta"><div class="t">Revisión del Jefe de Proyecto</div><div class="d">Puede modificar las actividades; al terminar, apruebe el plan para pasarlo a revisión del Director OTI.</div></div>';
      if (d.cotejo && d.cotejo.huecos && ['EN_REVISION_JEFE', 'OBSERVADO', 'EN_REVISION_ADMIN'].includes(perm.estado)) return `<div class="alerta"><span class="badge b-ambar">Cotejo</span><div class="t">${d.cotejo.huecos} actividad(es) pendiente(s) de la línea base sin actividad en el plan</div><div class="d">El plan no pasa a aprobación mientras no tengan una actividad o una exclusión justificada.</div><div class="a">→ <a href="#/proyectos/${d.cotejo.proyecto_id}/cotejo/${d.consultor.consultor_id}">Ver el cotejo con la línea base</a></div></div>`;
      if (perm.estado === 'EN_REVISION_ADMIN' && perm.puedeRevisarAdmin) return '<div class="alerta"><div class="t">Revisión del Director OTI</div><div class="d">El Jefe de Proyecto remitió el plan para su aprobación. Puede modificar o completar las actividades y aprobarlo, u observarlo para que vuelva al Jefe de Proyecto.</div></div>';
      return '';
    })();
    el.innerHTML = `
    <div class="tarjeta"><div class="cuerpo">
      <div class="etapas">${ETAPAS.map((t, i) => `<span class="etapa ${i < etapa ? 'hecha' : i === etapa ? 'actual' : ''}"><i>${i + 1}</i>${esc(t)}</span>`).join('')}</div>
      <div style="margin-top:10px">${estadoEnvio(perm.estado, p)}</div>
      ${aviso1}</div></div>

    <div class="tarjeta"><div class="cab"><h2>DATOS GENERALES</h2></div>
      <div class="cuerpo datos-plan">
        <dl class="ficha-datos">
          <div><dt>Proyecto</dt><dd>${esc(d.proyecto)}</dd></div>
          <div><dt>Gestión del proyecto</dt><dd>${esc(d.area_tecnica)}</dd></div>
          <div><dt>Jefe de proyecto</dt><dd>${p && p.aprobado_jefe_por ? esc(p.aprobado_jefe_por) : '<span class="mut2">Se registra al aprobar el plan</span>'}</dd></div>
          <div><dt>Consultor / programador</dt><dd>${esc(d.consultor.nombres)}${d.consultor.perfil ? `<small>${esc(d.consultor.perfil)}</small>` : ''}</dd></div>
          <div><dt>${esc(d.contratacion ? d.contratacion.rotulo : 'Contrato / adenda')}</dt><dd>${d.contratacion ? `${esc(d.contratacion.texto)}${d.contratacion.detalle ? `<small>${esc(d.contratacion.detalle)}</small>` : ''}` : esc(d.contrato ? d.contrato.numero : '—')}</dd></div>
        </dl>
        ${indicadoresPlan(d, etapa)}
      </div></div>
${lineaHitos(d)}

    <div class="tarjeta"><div class="cab"><h2>ACTIVIDADES</h2><span class="acciones">${p && p.tiene_pdf && !esProfesional() && ['EN_REVISION_ADMIN', 'APROBADO'].includes(perm.estado) ? '<button type="button" class="btn peq" id="b-ver-pdf">Ver PDF del plan</button>' : ''}${p && p.documento_origen ? '<button type="button" class="btn peq" id="b-origen" title="Documento con el que se registró el plan">Documento de origen</button>' : ''}${ed && per ? `<button type="button" class="btn peq btn-asist" id="b-asistente" title="${ASISTENTES.formulacion.lema}">${avatarIA('formulacion', 20)}${ASISTENTES.formulacion.nombre}</button>` : ''}${ed && per ? '<button type="button" class="btn peq" id="b-importar" title="Registrar un plan ya elaborado en un documento: Excel, CSV, PDF o Word">Registrar plan desde documento</button><input type="file" id="f-plan" accept=".xlsx,.csv,.pdf,.docx" hidden><button type="button" class="btn peq" id="b-agregar">Agregar actividad</button>' : ''}${perm.puedeDevolver ? '<button type="button" class="btn peq" id="b-devolver" title="El plan vuelve al profesional para que lo modifique o complemente">Devolver al profesional</button>' : ''}${perm.puedeAprobarJefe ? '<button type="button" class="btn peq prim" id="b-aprobar-jefe">Aprobar plan propuesto</button>' : ''}</span></div>
      ${ed && per && !d.actividades.length ? `<div class="cuerpo"><div class="opciones-plan">
        <div class="opcion-plan opcion-asist">${avatarIA('formulacion', 40)}<b>${ASISTENTES.formulacion.nombre}</b><span>Suba el plan elaborado, el cronograma o los TDR: el asistente los analiza y arma el plan. Si la información alcanza, lo genera al confirmar; si alcanza en parte, le muestra lo que sirve y le pide lo que falta.</span><button type="button" class="btn prim" id="o-asistente">Formular con el asistente</button></div>
        <div class="opcion-plan"><b>Cargar un documento con el plan</b><span>Si ya tiene el plan elaborado en Excel, CSV, PDF o Word, súbalo: se lee, se le muestra lo que se entendió y al confirmar se genera el plan en la aplicación.</span><button type="button" class="btn" id="o-importar">Cargar documento del plan</button></div>
        <div class="opcion-plan"><b>Registrar las actividades una a una</b><span>Complete cada actividad con sus subactividades, su producto o evidencia y sus días hábiles; las fechas las calcula la aplicación.</span><button type="button" class="btn" id="o-agregar">Agregar actividad</button></div></div></div>` : ''}
      ${(d.hitos || []).length && d.actividades.length ? `<div class="hitos-acciones"><span class="mut2">${d.hitos.filter((h) => h.numero !== null).length} hitos · pulse un hito para mostrar u ocultar sus actividades</span>${ed && per && d.hitos.some((h) => h.fecha_limite && !h.limite_referencial) ? `<button type="button" class="btn peq ${d.hitos.some((h) => h.excede) ? 'b-aviso' : ''}" id="b-ajustar-plazos" title="Reparte los días de cada hito para que termine en la fecha límite de su entregable">Ajustar a las fechas límite</button>` : ''}<button type="button" class="btn peq" id="b-desplegar-hitos">Desplegar todos</button><button type="button" class="btn peq" id="b-plegar-hitos">Plegar todos</button></div>` : ''}
      <div class="cuerpo sin"><table class="tabla-plan">
        <thead><tr><th class="c-tog"></th><th class="c-num">N.°</th><th class="c-act">Actividad</th><th class="c-prod">Producto / evidencia verificable</th><th class="c-doc">Documentos</th><th class="c-fecha">Inicio</th><th class="c-fecha">Fin</th><th class="c-dias d">Días háb.</th><th class="c-acc"><span class="solo-lector">Acciones</span></th></tr></thead>
        ${conHitos(d, (a) => `<tbody class="grupo${a.agregada_por ? ' de-jefe' : ''}" data-id="${a.actividad_id}"><tr class="act-cab"><td>${subDe(a).length ? '<button type="button" class="btn peq desplegar" data-desplegar aria-expanded="true" title="Mostrar u ocultar las subactividades">▾</button>' : ''}</td><td class="num"><b>${esc(a.numero)}</b></td>
          <td class="desc"><b style="white-space:pre-wrap">${esc(a.descripcion)}</b>${a.agregada_por ? `<div><span class="marca-jefe">Agregada por ${a.agregada_por === 'ADMIN' ? 'el Director OTI' : 'el Jefe de Proyecto'}</span></div>` : ''}<div class="en-act fechas-en-act mut2">${ff(a.inicio_plan)} – ${ff(a.fin_plan)}</div>${(a.documentos || []).length ? `<div class="en-act doc-en-act">${docsDe(a)}</div>` : ''}</td>
          <td class="desc" style="white-space:pre-wrap">${subDe(a).length ? '' : esc(a.producto || '')}</td>
          <td class="c-doc">${docsDe(a) || '<span class="mut2">—</span>'}</td>
          <td class="num c-fecha"><b>${ff(a.inicio_plan)}</b></td><td class="num c-fecha"><b>${ff(a.fin_plan)}</b></td><td class="d num"><b>${a.dias_habiles}</b></td>
          <td class="c-acc">${ed ? '<button type="button" class="btn peq" data-editar>Editar</button><button type="button" class="btn peq" data-quitar>Quitar</button>' : ''}</td></tr>
          ${subDe(a).map((x, k) => `<tr class="act-sub"><td></td><td class="num mut2">${esc(a.numero)}.${k + 1}</td><td class="desc" style="white-space:pre-wrap">${esc(x.texto)}<div class="en-act fechas-en-act mut2">${ff(x.inicio_plan)} – ${ff(x.fin_plan)}</div></td><td class="desc" style="white-space:pre-wrap">${esc(x.producto || '')}</td><td class="c-doc"></td><td class="num c-fecha">${ff(x.inicio_plan)}</td><td class="num c-fecha">${ff(x.fin_plan)}</td><td class="d num">${x.dias}</td><td class="c-acc"></td></tr>`).join('')}</tbody>`) || `<tbody><tr><td colspan="9" class="vacio">${ed ? 'Aún no hay actividades: pulse «Agregar actividad» y registre una por una.' : 'Sin actividades'}</td></tr></tbody>`}</table></div>
      <div class="cuerpo mut2">Total de las actividades: <b>${d.resumen.total_dias}</b>${d.resumen.dias_periodo ? ` de ${d.resumen.dias_periodo}` : ''} días hábiles ${d.contrato && d.contrato.tipo_documento === 'ORDEN_SERVICIO' ? 'del plazo de la Orden de Servicio' : 'de la adenda vigente'}.</div></div>

    <div class="tarjeta"><div class="cab"><h2>COMENTARIOS</h2><span class="mut2" id="guardado" aria-live="polite">${ed ? 'Se graba al escribir' : ''}</span></div><div class="cuerpo">
      <textarea class="en-linea" style="width:100%;min-height:110px" name="supuestos" maxlength="2000" placeholder="Escriba los comentarios del plan de trabajo" ${dis}>${esc(p ? p.supuestos : '')}</textarea></div></div>

    <div class="tarjeta"><div class="cuerpo" style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
      ${esProfesional() ? '' : '<a class="btn" href="#/formular" style="margin-right:auto">← Volver a lo Anterior</a>'}
      ${perm.puedeEnviar ? '<button type="button" class="btn prim" id="b-enviar">Enviar para revisión y aprobación</button>' : ''}
      ${perm.puedeRevisarAdmin ? '<button type="button" class="btn peligro" id="b-observar">Observar con comentarios</button><button type="button" class="btn prim" id="b-aprobar">Aprobar el plan</button>' : ''}
      ${perm.estado === 'APROBADO' && puede('ADMIN') ? '<button type="button" class="btn prim" id="b-pdf">Volver a generar el PDF</button>' : ''}</div></div>`;
    conectar();
  };

  const recargar = async () => { d = await cargar(); pintar(); };
  const marca = (t, tipo = '') => { const g = el.querySelector('#guardado'); if (g) { g.textContent = t; g.style.color = tipo === 'error' ? 'var(--rojo)' : ''; } };

  /** Datos generales y supuestos: se graban solos poco después de escribir. */
  const autoguardar = (campo) => {
    let t = null;
    const guardar = async () => {
      marca('Guardando…');
      try { await api('PUT', `/formulacion/${consultorId}/cabecera`, { [campo.name]: campo.value }); marca('Guardado'); if (!d.plan) d = await cargar(); } catch (err) { marca(err.message, 'error'); }
    };
    campo.oninput = () => { clearTimeout(t); marca('Escribiendo…'); t = setTimeout(guardar, 700); };
    campo.onchange = () => { clearTimeout(t); guardar(); };
  };

  /** Sube los PDF elegidos a la actividad; informa los que no se pudieron guardar. */
  const subirDocumentos = async (actividadId, archivos) => {
    for (const f of archivos) {
      try {
        if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) throw new Error('no es un PDF');
        if (f.size > 15 * 1024 * 1024) throw new Error('supera los 15 MB');
        const r = await fetch(`/api/formulacion/actividades/${actividadId}/documentos`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(f.name) }, body: f, credentials: 'same-origin' });
        const dat = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(dat.error || `Error ${r.status}`);
      } catch (err) { aviso(`No se guardó «${f.name}»: ${err.message}`, 'error'); }
    }
  };

  /** Registro de una actividad (nueva o existente) con sus subactividades y documentos PDF; se graba al aceptar. */
  const pedirActividad = async (a, preset = null) => {
    const per = d.periodo;
    let v = a || { descripcion: '', producto: '', dias_plan: '', entregable_servicio_id: '', entregable_id: '', ...(preset || {}) };
    const ESTADO_REQ = { CONCLUIDO: 'concluido', PENDIENTE: 'pendiente por completar', NO_COMPLETADO: 'no se llegó a completar' };
    let subs = a ? subDe(a) : [];
    const fila = (t = '', dias = '', prod = '') => `<div class="fila-sub"><div class="sub-cab"><div class="sub-txt"><label class="sub-et">Subactividad</label><input name="sub" maxlength="300" value="${esc(t)}" placeholder="Subactividad"></div><div><label class="sub-et" style="text-align:center">Días</label><input class="dias2" name="sub_dias" type="number" min="1" max="99" step="1" value="${esc(dias)}" aria-label="Días hábiles de la subactividad"></div><button type="button" class="btn peq" data-quitar-sub>Quitar</button></div><label class="sub-et">Evidencia</label><textarea name="sub_prod" maxlength="500" placeholder="Producto / evidencia verificable de la subactividad">${esc(prod)}</textarea></div>`;
    for (;;) {
      const cerrada = modal({
        titulo: a ? `Actividad ${a.numero}` : 'Agregar actividad', ancho: 760,
        contenido: `<div class="form">
          <div class="campo ancho"><label>Actividad</label><textarea name="descripcion" maxlength="500">${esc(v.descripcion)}</textarea></div>
          <div class="campo"><label>Días Totales</label><input class="dias2" type="number" name="dias_plan" min="1" max="99" step="1" value="${esc(v.dias_plan ?? '')}"></div>
          ${!(d.entregables || []).length && hitosPlan(d).length ? `<div class="campo ancho"><label>Hito (producto del TDR)</label><select name="hito"><option value="">— Sin hito —</option><option value="H0" ${Number(v.hito_numero) === 0 && v.hito_numero !== null && v.hito_numero !== undefined ? 'selected' : ''}>${tituloHito(0)}</option>${hitosPlan(d).map((n) => `<option value="N${n}" ${Number(v.hito_numero) === n ? 'selected' : ''}>${tituloHito(n)}</option>`).join('')}</select></div>` : ''}
          ${(d.entregables || []).length ? `<div class="campo ancho"><label>Hito (entregable del TDR)</label><select name="hito" required><option value="">— Seleccione el hito —</option><option value="H0" ${Number(v.hito_numero) === 0 && v.hito_numero !== null && v.hito_numero !== undefined ? 'selected' : ''}>${tituloHito(0)} (solo si el TDR exige presentar el plan)</option>${d.entregables.map((x) => `<option value="${x.entregable_servicio_id}" ${Number(v.entregable_servicio_id) === x.entregable_servicio_id && v.hito_numero !== 0 ? 'selected' : ''}>${tituloHito(x.numero)}: ${esc(nombreEntregable(x.nombre))} (${x.plazo_dias} días)</option>`).join('')}</select></div>` : ''}
          ${(d.requerimientos || []).length ? `<div class="campo ancho"><label>Requerimiento de línea base que cubre</label><select name="entregable_id"><option value="">— Ninguno (actividad nueva o de soporte) —</option>${d.requerimientos.map((x) => `<option value="${x.entregable_id}" ${Number(v.entregable_id) === x.entregable_id ? 'selected' : ''}>${esc(x.requerimiento_codigo ? `${x.requerimiento_codigo} · ${x.edt}` : x.edt)} · ${esc(x.nombre)}${x.estado ? ` (${ESTADO_REQ[x.estado] || x.estado}${x.estado !== 'CONCLUIDO' ? `, ${x.avance_corte} %` : ''})` : ''}${x.cubierto && Number(v.entregable_id) !== x.entregable_id ? ' · ya cubierto' : ''}</option>`).join('')}</select><small class="mut2">Los requerimientos que se le asignaron de la línea base del proyecto anterior; cada uno se cubre con una o más actividades.</small></div>` : ''}
          <div class="campo"><label>Total del plan</label><div class="mut" style="padding-top:8px">${d.resumen.total_dias - (a ? Number(a.dias_habiles) || 0 : 0)} de ${per.dias_habiles} días hábiles ya asignados a otras actividades</div></div>
          <div class="campo ancho"><label>Subactividades <span class="mut2" id="sub-total"></span></label><div id="subs">${subs.map((s) => fila(s.texto, s.dias, s.producto)).join('')}</div><div><button type="button" class="btn peq" id="b-sub">Agregar subactividad</button></div></div>
          <div class="campo ancho" id="c-producto"><label>Producto / evidencia verificable</label><textarea name="producto" maxlength="300" placeholder="Ej.: Informe de pruebas con casos y resultados; código fuente en GitLab">${esc(v.producto || '')}</textarea></div>
          <div class="campo ancho"><label>Documentos (PDF)</label>
            ${a ? (a.documentos || []).map((x) => `<div class="fila-doc"><a href="/api/formulacion/actividades/${a.actividad_id}/documentos/${x.n}" target="_blank" rel="noopener">${esc(x.nombre)}</a> <button type="button" class="btn peq" data-quitar-doc="${x.n}">Quitar</button></div>`).join('') : ''}
            <input type="file" name="archivos" accept="application/pdf,.pdf" multiple></div>
          <p class="mut2 ancho" style="margin:0">Cada subactividad lleva su producto / evidencia verificable. Las fechas se calculan solas con los días hábiles; la suma de los días de las subactividades no puede exceder los días de la actividad.</p></div>`,
        botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar actividad', clase: 'prim', valor: 'ok' }],
      });
      const velo = document.querySelector('.velo');
      const totalSubs = () => {
        const suma = [...velo.querySelectorAll('[name=sub_dias]')].reduce((t, i) => t + (Number(i.value) || 0), 0);
        const max = Number(velo.querySelector('[name=dias_plan]').value) || 0;
        const e = velo.querySelector('#sub-total');
        e.textContent = suma ? `— suman ${suma} de ${max} días` : '';
        e.style.color = suma > max ? 'var(--rojo)' : '';
      };
      velo.querySelector('#b-sub').onclick = () => { velo.querySelector('#subs').insertAdjacentHTML('beforeend', fila()); velo.querySelector('#subs').lastElementChild.querySelector('input').focus(); alternar(); };
      const alternar = () => { velo.querySelector('#c-producto').style.display = velo.querySelector('.fila-sub') ? 'none' : ''; };
      velo.addEventListener('input', (ev) => { if (ev.target.classList.contains('dias2') && ev.target.value.length > 2) ev.target.value = ev.target.value.slice(0, 2); totalSubs(); });
      totalSubs(); alternar();
      velo.addEventListener('click', async (ev) => {
        const qs = ev.target.closest('[data-quitar-sub]'); if (qs) { qs.closest('.fila-sub').remove(); totalSubs(); alternar(); return; }
        const qd = ev.target.closest('[data-quitar-doc]');
        if (qd) {
          try { await api('POST', `/formulacion/actividades/${a.actividad_id}/documentos/${qd.dataset.quitarDoc}/quitar`, {}); qd.parentElement.remove(); a.documentos = a.documentos.filter((x) => String(x.n) !== qd.dataset.quitarDoc); } catch (err) { fallo(err); }
        }
      });
      const r = await cerrada;
      if (r.valor !== 'ok') { if (a) await recargar(); return; }
      subs = [...r.form.querySelectorAll('.fila-sub')].map((f) => ({ texto: f.querySelector('[name=sub]').value.trim(), dias: f.querySelector('[name=sub_dias]').value === '' ? null : Number(f.querySelector('[name=sub_dias]').value), producto: f.querySelector('[name=sub_prod]').value.trim() })).filter((x) => x.texto || x.dias || x.producto);
      const archivos = [...(r.form.querySelector('[name=archivos]').files || [])];
      v = { descripcion: r.datos.descripcion, producto: r.datos.producto, dias_plan: r.datos.dias_plan === '' ? null : Number(r.datos.dias_plan), ...('entregable_id' in r.datos ? { entregable_id: r.datos.entregable_id ? Number(r.datos.entregable_id) : null } : {}), ...('hito' in r.datos ? { entregable_servicio_id: r.datos.hito && r.datos.hito !== 'H0' && !/^N/.test(r.datos.hito) ? Number(r.datos.hito) : null, hito_numero: r.datos.hito === 'H0' ? 0 : /^N\d+$/.test(r.datos.hito || '') ? Number(r.datos.hito.slice(1)) : null } : {}) };
      try {
        let id;
        if (a) { await api('PATCH', `/formulacion/actividades/${a.actividad_id}`, { ...v, subactividades: subs, revision: a.revision }); id = a.actividad_id; }
        else { const n = await api('POST', `/formulacion/${consultorId}/actividades`, { ...v, subactividades: subs }); id = n.actividad_id; }
        await subirDocumentos(id, archivos);
        aviso('Actividad guardada', 'exito'); await recargar(); return;
      } catch (err) { fallo(err); }
    }
  };

  /**
   * Aprobación del Director OTI: antes de aprobar pregunta qué fechas tendrá el plan. Por defecto se conservan las del
   * plan formulado (desde el inicio del periodo de los documentos: regularización); contarlas desde la aprobación solo
   * si el Director OTI lo elige expresamente y el plan sigue cabiendo en el periodo.
   */
  const aprobarPlan = async () => {
    const o = d.aprobacion_fechas;
    const rango = (x) => `del <b>${ff(x.inicio)}</b> al <b>${ff(x.fin)}</b>`;
    const r = await modal({
      titulo: 'Aprobar el plan', ancho: 640,
      contenido: `<p class="mut" style="margin:0">El plan quedará fijo y comenzará el seguimiento de sus actividades. Antes, indique qué fechas tendrá el plan:</p>
        ${o && o.regularizacion ? `<div class="alerta"><span class="badge b-ambar">Regularización</span><div class="d">El periodo del plan empezó el ${ff(o.periodo.inicio)}, antes de esta aprobación. Lo usual es conservar las fechas del plan, que son las de los documentos.</div></div>` : ''}
        <div class="opciones-fechas" role="radiogroup" aria-label="Fechas del plan">
          <label class="opcion-fecha"><input type="radio" name="fechas" value="PLAN"><span><b>Conservar las fechas del plan</b><br>${o ? `Las actividades van ${rango(o.plan)}, desde el inicio del periodo (${ff(o.periodo.inicio)}).` : 'Las de la formulación.'}</span></label>
          <label class="opcion-fecha${o && o.aprobacion.excede ? ' no-cabe' : ''}"><input type="radio" name="fechas" value="APROBACION" ${o && o.aprobacion.excede ? 'disabled' : ''}><span><b>Actualizar las fechas a partir de la aprobación</b><br>${o ? `Las actividades irían ${rango(o.aprobacion)}, contadas desde hoy (${ff(o.aprobacion.fecha)}).${o.aprobacion.excede ? ` <span class="bad">No es posible: terminarían después del fin del periodo (${ff(o.periodo.fin)}).</span>` : ''}` : 'Se cuentan desde hoy.'}</span></label>
        </div>
        <div class="campo"><label>Comentarios (opcional)</label><textarea name="comentario" maxlength="1000"></textarea></div>`,
      botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Aprobar el plan', clase: 'prim', valor: 'ok' }],
    });
    if (r.valor !== 'ok') return;
    const elegida = r.form.querySelector('[name=fechas]:checked');
    if (!elegida) { aviso('Indique si se conservan las fechas del plan o se actualizan a partir de la aprobación', 'error'); return aprobarPlan(); }
    try {
      d = await api('POST', `/formulacion/${consultorId}/transicion`, { accion: 'APROBAR', comentario: r.datos.comentario, fechas: elegida.value });
      aviso(elegida.value === 'PLAN' ? 'Plan aprobado con sus fechas: inicia el seguimiento' : 'Plan aprobado con las fechas desde hoy: inicia el seguimiento', 'exito');
      pintar();
      if (window.sgfRefrescar) window.sgfRefrescar();
    } catch (err) { if (err.datos && err.datos.pendientes) { await recargar(); return mostrarPendientes(err.datos.pendientes, aprobarPlan); } fallo(err); await recargar(); }
  };

  /** Pregunta antes de pasar de etapa; con `comentario` pide el texto (obligatorio si `requerido`). */
  const decidir = async (accion, { titulo: t, texto, boton, comentario = false, requerido = false, clase = 'prim' }) => {
    const r = await modal({
      titulo: t, ancho: 560,
      contenido: `<p class="mut" style="margin:0">${esc(texto)}</p>${comentario ? `<div class="campo"><label>Comentarios${requerido ? '' : ' (opcional)'}</label><textarea name="comentario" maxlength="1000"></textarea></div>` : ''}`,
      botones: [{ texto: 'Cancelar', valor: null }, { texto: boton, clase, valor: 'ok' }],
    });
    if (r.valor !== 'ok') return;
    if (requerido && !(r.datos.comentario || '').trim()) { aviso(accion === 'DEVOLVER' ? 'Indique qué debe modificar o complementar el profesional' : 'Escriba el comentario de la observación', 'error'); return decidir(accion, { titulo: t, texto, boton, comentario, requerido, clase }); }
    try {
      d = await api('POST', `/formulacion/${consultorId}/transicion`, { accion, comentario: r.datos.comentario });
      aviso({ DEVOLVER: 'Plan devuelto al profesional para que lo modifique o complemente', ENVIAR: 'Plan enviado para revisión y aprobación', APROBAR_JEFE: 'Plan aprobado; el PDF fue generado y remitido al Director OTI', OBSERVAR: 'Observación registrada; el plan vuelve al Jefe de Proyecto', APROBAR: 'Plan aprobado: inicia el seguimiento' }[accion], 'exito');
      pintar();
      if (accion === 'APROBAR') window.sgfRefrescar && window.sgfRefrescar();
    } catch (err) {
      if (err.datos && err.datos.pendientes) { await recargar(); return mostrarPendientes(err.datos.pendientes, () => decidir(accion, { titulo: t, texto, boton, comentario, requerido, clase })); }
      fallo(err); await recargar();
    }
  };

  /**
   * Lo que impide pasar de etapa, señalado una por una con dónde corregirlo (mejora pedida el 12/12/2026):
   *   COTEJO · cada actividad de la línea base sin actividad en el plan ni exclusión: «Agregar actividad que la cubra»,
   *            «Vincular a una actividad del plan» o «Excluir con justificación»; tras cada cambio se vuelve a cotejar.
   *   HITOS  · lo que falta en los hitos (actividades sin hito, entregables sin actividades).
   */
  async function mostrarPendientes(p, reintentar) {
    const SIT_TXT = { POR_CONFORMIDAD: 'Terminada, por conformidad', OBSERVADO: 'Con observaciones', EN_DESARROLLO: 'En desarrollo', POR_INICIAR: 'Por iniciar', BLOQUEADO: 'Bloqueada, por confirmar', TRASLADADO: 'Pasa al nuevo periodo' };
    let items = p.items || [];
    const releer = async () => {
      const co = await api('GET', `/proyectos/${p.proyecto_id}/cotejo/${p.consultor_id}`);
      items = co.filas.filter((x) => x.tipo === 'HUECO').map((x) => ({ entregable_id: x.entregable.entregable_id, edt: x.entregable.edt, codigo: x.entregable.requerimiento_codigo, nombre: x.entregable.nombre, requerimiento: x.entregable.requerimiento_nombre, situacion: x.situacion, avance: x.entregable.avance_corte, sugerencia: x.sugerencia ? x.sugerencia.texto : null, acciones: x.sugerencia ? x.sugerencia.acciones || [] : [] }));
    };
    const acts = () => (d.actividades || []).filter((a) => a.actividad_id && !/^\d+\.\d+/.test(String(a.numero || '')));
    for (;;) {
      let elegido = null;
      const cotejo = p.tipo === 'COTEJO';
      const listo = cotejo && !items.length;
      const contenido = cotejo
        ? (listo
          ? '<div class="pend-ok" role="status"><b>✓ Ya no quedan actividades pendientes de la línea base.</b><span>Vuelva a intentar la aprobación.</span></div>'
          : `<p class="mut" style="margin:0">El plan no pasa a aprobación mientras estas <b>${items.length} actividad${items.length === 1 ? '' : 'es'} de la línea base</b> no tengan una actividad en el plan que las cubra ni una exclusión justificada. Resuelva cada una aquí:</p>
            <ol class="pend-lista">${items.map((x, i) => `<li class="pend-item">
              <div class="pend-cab"><span class="pend-n" aria-hidden="true">${i + 1}</span><div><b>${esc(x.codigo ? `${x.codigo} · ${x.edt}` : x.edt)}</b> · ${esc(x.nombre)}${x.requerimiento ? `<small class="mut2">${esc(x.requerimiento)}</small>` : ''}</div><span class="badge b-ambar">${esc(SIT_TXT[x.situacion] || x.situacion || 'Pendiente')}</span></div>
              ${x.sugerencia ? `<p class="pend-sug"><b>Qué se sugiere:</b> ${esc(x.sugerencia)}${x.acciones && x.acciones.length ? ` (${esc(x.acciones.join(' · '))})` : ''}.</p>` : ''}
              <div class="pend-acc">
                <button type="button" class="btn peq prim" data-cubrir="${x.entregable_id}">Agregar actividad que la cubra</button>
                ${acts().length ? `<span class="pend-vinc"><label class="sr" for="pv-${i}">Actividad del plan que la cubre</label><select id="pv-${i}" data-vinc-sel="${x.entregable_id}"><option value="">Vincular a una actividad del plan…</option>${acts().map((a) => `<option value="${a.actividad_id}">${esc(String(a.numero))} · ${esc(String(a.descripcion).slice(0, 70))}</option>`).join('')}</select><button type="button" class="btn peq" data-vincular="${x.entregable_id}">Vincular</button></span>` : ''}
                <button type="button" class="btn peq b-aviso" data-excluir="${x.entregable_id}">Excluir con justificación</button>
              </div></li>`).join('')}</ol>`)
        : `<p class="mut" style="margin:0">El plan no se puede enviar ni aprobar hasta completar sus hitos. Esto es lo que falta:</p>
          <ol class="pend-lista">${items.map((x) => `<li class="pend-item"><b>${esc(x.texto)}</b></li>`).join('')}</ol>
          <p class="mut2" style="margin:0">Con «Editar» en cada actividad elija su hito; con «Agregar actividad» registre las del entregable que no tenga ninguna.</p>`;
      const espera = modal({
        titulo: cotejo ? 'Actividades de la línea base que requieren atención' : 'Hitos del plan por completar', ancho: 820, contenido,
        botones: [
          ...(cotejo ? [{ texto: 'Ver el cotejo completo', valor: 'cotejo' }] : [{ texto: 'Agregar actividad', valor: 'agregar' }]),
          { texto: 'Cerrar', valor: null },
          ...(listo || !cotejo ? [{ texto: 'Volver a intentar', clase: 'prim', valor: 'reintentar' }] : []),
        ],
      });
      const velo = [...document.querySelectorAll('.velo')].pop();
      const cerrarCon = (x) => { elegido = x; velo.querySelector('.cerrar').click(); };
      velo.querySelectorAll('[data-cubrir]').forEach((b) => { b.onclick = () => cerrarCon({ accion: 'cubrir', id: Number(b.dataset.cubrir) }); });
      velo.querySelectorAll('[data-excluir]').forEach((b) => { b.onclick = () => cerrarCon({ accion: 'excluir', id: Number(b.dataset.excluir) }); });
      velo.querySelectorAll('[data-vincular]').forEach((b) => { b.onclick = () => {
        const sel = velo.querySelector(`[data-vinc-sel="${b.dataset.vincular}"]`);
        if (!sel.value) { sel.focus(); aviso('Elija la actividad del plan que la cubre', 'error'); return; }
        cerrarCon({ accion: 'vincular', id: Number(b.dataset.vincular), actividad: Number(sel.value) });
      }; });
      const r = await espera;
      const accion = elegido ? elegido.accion : r.valor;
      if (!accion) return;
      if (accion === 'reintentar') return reintentar();
      if (accion === 'cotejo') { location.hash = `#/proyectos/${p.proyecto_id}/cotejo/${p.consultor_id}`; return; }
      if (accion === 'agregar') { await pedirActividad(null); return; }
      const x = items.find((i) => i.entregable_id === elegido.id) || {};
      try {
        if (accion === 'cubrir') await pedirActividad(null, { entregable_id: elegido.id });
        if (accion === 'vincular') { const a = (d.actividades || []).find((y) => y.actividad_id === elegido.actividad); if (a) await pedirActividad({ ...a, entregable_id: elegido.id }); }
        if (accion === 'excluir') {
          const motivo = await pedirTexto(`Excluir ${x.codigo ? `${x.codigo} · ` : ''}${x.edt}`, `«${x.nombre}» no tendrá actividad en este plan. La exclusión queda como acta de control de cambios y en la bitácora; justifíquela (al menos 10 caracteres).`, 'Ej.: Bloqueada: pendiente del código de mapas; no se planifica en este periodo');
          if (motivo) { await api('POST', `/proyectos/${p.proyecto_id}/cotejo/${p.consultor_id}/exclusion`, { entregable_id: elegido.id, motivo }); aviso('Exclusión registrada', 'exito'); }
        }
      } catch (err) { fallo(err); }
      await recargar();
      try { await releer(); } catch (err) { fallo(err); return; }
    }
  }

  /** Plan ya elaborado en un documento: se lee, se muestra lo que se entendió y, al confirmar, se crean las actividades. */
  async function importarPlan(archivo) {
    if (archivo.size > 50 * 1024 * 1024) { aviso('El documento supera el máximo de 50 MB', 'error'); return; }
    aviso('Leyendo el documento…');
    let vista;
    try {
      const r = await fetch(`/api/formulacion/${consultorId}/plan-documento/previsualizar`, { method: 'POST', credentials: 'same-origin', body: archivo, headers: { 'Content-Type': 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) } });
      vista = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(vista.error || `Error ${r.status}`);
    } catch (err) { fallo(err); return; }
    const r = vista.resumen;
    const filas = vista.plan.actividades.map((a, i) => `<div class="tarjeta" style="margin-bottom:8px"><div class="cuerpo" style="padding:10px 12px">
      <label style="display:flex;gap:10px;align-items:flex-start"><input type="checkbox" name="a_${i}" ${a.valida ? 'checked' : 'disabled'}>
        <span style="flex:1"><b>${i + 1}. ${esc(a.descripcion)}</b> <span class="mut2">· ${a.dias ?? '—'} días hábiles</span>
        ${a.producto ? `<br><span class="mut2">Producto: ${esc(a.producto)}</span>` : ''}
        ${a.subactividades.map((s, k) => `<br><span class="mut2">${i + 1}.${k + 1} ${esc(s.texto)} · ${s.dias ?? '—'} d${s.producto ? ` · ${esc(s.producto)}` : ''}</span>`).join('')}
        ${a.valida ? '' : `<br><span style="color:var(--rojo)">✖ No se puede incorporar: ${esc(a.error)}</span>`}
        ${(a.advertencias || []).map((w) => `<br><span style="color:var(--ambar)">▲ ${esc(w)}</span>`).join('')}</span></label></div></div>`).join('');
    const res = await modal({
      titulo: 'Plan registrado desde documento', ancho: 860,
      contenido: `<p class="mut" style="margin:0 0 8px">«${esc(vista.archivo)}»: se entendieron ${r.actividades} actividad${r.actividades === 1 ? '' : 'es'} (${r.validas} lista${r.validas === 1 ? '' : 's'} para incorporar, ${r.dias_total} días hábiles de ${r.dias_periodo ?? '—'} del periodo). Las fechas las calcula la aplicación con los días hábiles; las del documento no se copian. Revise y confirme: nada se guardó todavía.${vista.existentes ? ` El plan ya tiene ${vista.existentes} actividad(es): las nuevas se agregan a continuación.` : ''}</p>
        <div style="max-height:56vh;overflow:auto">${filas}</div>`,
      botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Incorporar al plan', clase: 'prim', valor: 'ok' }],
    });
    if (res.valor !== 'ok') return;
    const indices = vista.plan.actividades.map((_, i) => i).filter((i) => res.datos[`a_${i}`] === 1);
    if (!indices.length) { aviso('No seleccionó ninguna actividad', 'error'); return; }
    try {
      const x = await api('POST', `/formulacion/${consultorId}/plan-documento/aplicar`, { importacion_id: vista.importacion_id, indices });
      if (x.fallidas.length) {
        await modal({ titulo: 'Actividades que no se pudieron incorporar', ancho: 700, botones: [{ texto: 'Aceptar', clase: 'prim', valor: true }],
          contenido: `<p class="mut" style="margin:0 0 8px">Se incorporaron ${x.creadas.length}. Estas no:</p>${x.fallidas.map((f) => `<div class="alerta"><div class="t">${esc(f.descripcion)}</div><div class="d">${esc(f.motivo)}</div></div>`).join('')}` });
      } else aviso(`Se incorporaron ${x.creadas.length} actividades al plan`, 'exito');
      await recargar();
    } catch (err) { fallo(err); }
  }

  function conectar() {
    const on = (sel, fn) => { const b = el.querySelector(sel); if (b) b.onclick = fn; };
    // plegar o desplegar las actividades de un hito desde su cabecera
    const plegarHito = (cab, plegar) => {
      const k = cab.dataset.hito;
      cab.classList.toggle('plegado', plegar);
      const b = cab.querySelector('[data-plegar-hito]');
      b.setAttribute('aria-expanded', String(!plegar)); b.title = `${plegar ? 'Mostrar' : 'Ocultar'} las actividades del hito`;
      b.querySelector('.hito-flecha').textContent = plegar ? '▸' : '▾';
      el.querySelectorAll(`tbody.grupo[data-hito="${k}"]`).forEach((t) => t.classList.toggle('oculto-hito', plegar));
    };
    const recordar = () => guardarPlegados(d, new Set([...el.querySelectorAll('.hito-cab.plegado')].map((c) => c.dataset.hito)));
    el.querySelectorAll('.hito-cab [data-plegar-hito]').forEach((b) => { b.onclick = () => { const cab = b.closest('.hito-cab'); plegarHito(cab, !cab.classList.contains('plegado')); recordar(); }; });
    const todos = (plegar) => { el.querySelectorAll('.hito-cab').forEach((c) => { if (!c.querySelector('[data-plegar-hito]').disabled) plegarHito(c, plegar); }); recordar(); };
    on('#b-plegar-hitos', () => todos(true));
    on('#b-desplegar-hitos', () => todos(false));
    on('#b-ajustar-plazos', () => ajustarAPlazos(d.consultor.consultor_id).then((ok) => { if (ok) recargar(); }));
    el.querySelectorAll('[data-ir-hito]').forEach((b) => {
      b.onclick = () => {
        const cab = el.querySelector(`.hito-cab[data-hito="${b.dataset.irHito}"]`); if (!cab) return;
        if (cab.classList.contains('plegado')) { plegarHito(cab, false); recordar(); }
        cab.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
        cab.querySelector('[data-plegar-hito]').focus({ preventScroll: true });
      };
    });
    el.querySelectorAll('[name=supuestos]').forEach((c) => { if (!c.disabled) autoguardar(c); });
    on('#b-agregar', () => pedirActividad(null));
    on('#b-notificar-os', async () => { if (await registrarNotificacion({ ...d.contrato, nombres: d.consultor.nombres })) { aviso('Notificación registrada: ya puede formular el plan', 'exito'); recargar(); } });
    on('#b-importar', () => el.querySelector('#f-plan').click());
    on('#o-importar', () => el.querySelector('#f-plan').click());
    on('#o-agregar', () => pedirActividad(null));
    const asistente = () => abrirAsistentePlan({ consultorId, d, manual: () => pedirActividad(null), cargar: () => el.querySelector('#f-plan').click(), terminado: recargar });
    on('#b-asistente', asistente);
    on('#o-asistente', asistente);
    const fp = el.querySelector('#f-plan');
    if (fp) fp.onchange = () => { const arch = fp.files[0]; fp.value = ''; if (arch) importarPlan(arch); };
    on('#b-origen', () => { window.open(`/api/formulacion/${consultorId}/plan-documento`, '_blank', 'noopener'); });
    on('#b-pdf', async () => {
      try {
        const r = await api('POST', `/formulacion/${consultorId}/pdf`, {});
        aviso('PDF del plan generado', 'exito');
        window.open(`/api/planes/${r.plan_id}/pdf`, '_blank', 'noopener');
      } catch (err) { fallo(err); }
    });
    el.querySelectorAll('tbody.grupo[data-id]').forEach((tr) => {
      const bd = tr.querySelector('[data-desplegar]');
      if (bd) bd.onclick = () => { const p = tr.classList.toggle('plegado'); bd.textContent = p ? '▸' : '▾'; bd.setAttribute('aria-expanded', String(!p)); };
      const a = d.actividades.find((x) => x.actividad_id === Number(tr.dataset.id));
      const be = tr.querySelector('[data-editar]'); if (be) be.onclick = () => pedirActividad(a);
      const bq = tr.querySelector('[data-quitar]');
      if (bq) bq.onclick = async () => {
        const r = await modal({ titulo: 'Quitar actividad', contenido: `<p style="margin:0">¿Quitar la actividad ${esc(a.numero)} del plan? Queda registrada en la bitácora.</p>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Quitar', clase: 'peligro', valor: 'ok' }] });
        if (r.valor !== 'ok') return;
        try { await api('POST', `/formulacion/actividades/${a.actividad_id}/quitar`, {}); await recargar(); } catch (err) { fallo(err); }
      };
    });
    on('#b-enviar', () => decidir('ENVIAR', { titulo: 'Enviar para revisión y aprobación', texto: 'Una vez enviado, el plan quedará fijo y no podrá modificarlo. Pasará al Jefe de Proyecto. ¿Desea enviarlo?', boton: 'Enviar plan' }));
    on('#b-devolver', () => decidir('DEVOLVER', { titulo: 'Devolver el plan al profesional', texto: 'El plan volverá al profesional para que lo modifique o complemente; podrá editarlo y deberá enviarlo otra vez. Indique qué debe ajustar.', boton: 'Devolver al profesional', comentario: true, requerido: true }));
    on('#b-aprobar-jefe', () => decidir('APROBAR_JEFE', { titulo: 'Aprobar el plan propuesto', texto: 'Se generará el Plan de Trabajo en PDF y se remitirá al Director OTI para su aprobación. Puede dejar un comentario.', boton: 'Aprobar y remitir al Director OTI', comentario: true }));
    on('#b-ver-pdf', () => verPlanPdf({ plan_id: d.plan.plan_id, titulo: `Plan de trabajo · ${d.consultor.nombres.toUpperCase()}`, aprobado: d.permisos.estado === 'APROBADO' })); // p y perm solo existen dentro de pintar()
    on('#b-observar', () => decidir('OBSERVAR', { titulo: 'Observar el plan', texto: 'El plan volverá al Jefe de Proyecto con sus comentarios.', boton: 'Registrar observación', comentario: true, requerido: true, clase: 'peligro' }));
    on('#b-aprobar', () => aprobarPlan());
  }
  pintar();
}

/** Tabla del efecto del ajuste por hito: días y fin antes → después frente a la fecha límite. */
export function efectoAjuste(aj) {
  const fila = (h) => `<tr><td><b>${esc(h.numero === 0 ? 'HITO 0' : `HITO ${h.numero}`)}</b>${h.ajustado ? '' : ' <span class="mut2">(sin cambio)</span>'}</td><td class="d">${h.dias_antes} → <b>${h.dias}</b></td><td>${h.fin_antes ? ff(h.fin_antes) : '—'} → <b class="${h.excede ? 'bad' : ''}">${h.fin ? ff(h.fin) : '—'}</b></td><td>${ff(h.fecha_limite)}</td></tr>`;
  const exceden = aj.hitos.filter((h) => h.excede);
  return `<div class="tabla-env"><table class="corr-tabla"><thead><tr><th>Hito</th><th class="d">Días hábiles</th><th>Termina</th><th>Fecha límite</th></tr></thead><tbody>${aj.hitos.map(fila).join('')}</tbody></table></div>
    <p class="mut2" style="margin:6px 0 0">El HITO 0 (plan de trabajo) comparte el plazo del primer entregable. Se ajustan ${aj.cambios.length} actividad(es); los días se reparten en proporción a los que tenía cada actividad o subactividad (mínimo 1).</p>
    ${exceden.length ? `<div class="alerta"><span class="badge b-rojo">No cabe</span><div class="d">${exceden.map((h) => `HITO ${h.numero}: tiene más actividades o subactividades (${h.dias}) que días hábiles hasta su fecha límite; aun con 1 día cada una termina el ${ff(h.fin)}.`).join(' ')} Agrupe o retire actividades.</div></div>` : ''}`;
}

/** Ajusta el cronograma del plan a las fechas límite de los entregables (vista previa y confirmación). */
async function ajustarAPlazos(consultor_id) {
  let aj;
  try { aj = await api('GET', `/formulacion/${consultor_id}/ajuste-plazos`); } catch (err) { fallo(err); return false; }
  if (!aj.aplicable) { await modal({ titulo: 'Ajustar a las fechas límite', contenido: `<p>${esc(aj.motivo)}</p>`, botones: [{ texto: 'Entendido', valor: null, clase: 'prim' }] }); return false; }
  if (!aj.cambios.length) { aviso('El cronograma ya termina cada hito en la fecha límite de su entregable', 'exito'); return false; }
  const r = await modal({ titulo: 'Ajustar el cronograma a las fechas límite', ancho: 760,
    contenido: `<p class="mut" style="margin:0 0 8px">Cada hito pasará a terminar en la fecha límite de su entregable. Las fechas se recalculan y el cambio queda en la bitácora.</p>${efectoAjuste(aj)}`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Ajustar el cronograma', clase: 'prim', valor: 'ok' }] });
  if (r.valor !== 'ok') return false;
  try { const x = await api('POST', `/formulacion/${consultor_id}/ajuste-plazos`, {}); aviso(`Cronograma ajustado: ${x.aplicado} actividad(es) con nuevos días`, 'exito'); return true; } catch (err) { fallo(err); return false; }
}
