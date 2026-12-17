import { api, enviarConMotivo, estado, esc, ff, ffc, fh, pct, titulo, badge, semaforo, diasBadge, barraAvance, dia, puede, puedeProyecto, aviso, fallo, modal, opciones, pedirTexto, esProfesional, alertaDelEquipo, alertasAltas, ETIQ, accionesCabecera } from '../util.js';
import { abrirAsistente } from './asistente.js';
import { soles } from './orden-servicio.js';
import { abrirAcciones, botonAccionesMini, filaAccionesMini, conectarAccionesMini, pistaAvance, accionesDeSub, claveAcc } from './acciones.js';
import { enlazarLecturaDocumento, subirPdfAdenda } from './lectura-documento.js';

const ESTADOS = ['PENDIENTE', 'EN_CURSO', 'CONCLUIDA', 'SUSPENDIDA'];
const CLASIF = ['ALINEADA', 'REASIGNADA', 'NUEVA', 'TRANSVERSAL'];
const POR_PAGINA = 5; // actividades por página en el plan de trabajo
const subsCerradas = new Set(); // actividades cuyas subactividades se ocultaron (por defecto se ven)
const accAbiertas = new Set(); // desplegables de acciones registradas abiertos (claveAcc: de la actividad o de una subactividad)
const paginaActual = { consultor: null, n: 1 }; // sobrevive a "refrescar" tras editar una actividad
const mesGantt = { consultor: null, ym: null }; // mes que muestra el cronograma (por defecto, el del corte)
// planes en seguimiento (el motor los usa): todos menos los que aún se formulan o revisan
const SIN_SEGUIMIENTO = ['POR_REGISTRAR', 'EN_FORMULACION', 'EN_REVISION_JEFE', 'EN_REVISION_ADMIN', 'OBSERVADO'];
export const enSeguimiento = (plan) => !!plan && !SIN_SEGUIMIENTO.includes(plan.estado);
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Escala del cronograma: un mes con un día por columna. Las barras que empiezan antes o terminan después del mes se
 * recortan al borde; `relleno` da el avance dentro de la parte visible (el avance se mide sobre toda la barra).
 */
export function escalaMes(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d0 = Date.UTC(y, m - 1, 1) / 86400000; const d1 = Date.UTC(y, m, 1) / 86400000; // [d0, d1)
  const n = d1 - d0;
  const x = (f) => Math.min(100, Math.max(0, ((dia(f) - d0) / n) * 100));
  const dentro = (f) => dia(f) >= d0 && dia(f) < d1;
  const tramo = (a, b) => { const i = Math.max(dia(a), d0); const f = Math.min(dia(b) + 1, d1); return f > i ? [i, f] : null; };
  const barra = (a, b) => { const t = tramo(a, b); return t ? `left:${((t[0] - d0) / n) * 100}%;width:${Math.max(0.6, ((t[1] - t[0]) / n) * 100)}%` : 'display:none'; };
  const relleno = (a, b, avance) => {
    const t = tramo(a, b); if (!t) return 0;
    const hasta = dia(a) + (dia(b) - dia(a) + 1) * (Math.min(100, Math.max(0, Number(avance) || 0)) / 100);
    return Math.min(100, Math.max(0, ((hasta - t[0]) / (t[1] - t[0])) * 100));
  };
  const dias = Array.from({ length: n }, (_, k) => { const f = new Date((d0 + k) * 86400000); return { fecha: f.toISOString().slice(0, 10), n: k + 1, finde: [0, 6].includes(f.getUTCDay()) }; });
  return { y, m, d0, d1, n, x, dentro, barra, relleno, dias, titulo: `${MESES[m - 1]} ${y}` };
}
const mover = (ym, k) => { const [y, m] = ym.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + k, 1)); return t.toISOString().slice(0, 7); };

/** 0 = por trabajar (pendiente, en curso, suspendida), 1 = concluida, 2 = anulada. */
const rangoEstado = (a) => (a.estado === 'ANULADA' ? 2 : a.estado === 'CONCLUIDA' ? 1 : 0);

/**
 * Orden de la ficha: primero lo que falta trabajar y después lo concluido (al final, lo anulado); dentro de cada
 * grupo se conserva el orden del plan. Una fila resumen («2») viaja con sus actividades («2.1», «2.2»…) y el bloque
 * cuenta como concluido solo si todas lo están.
 */
export function bloquesPorPendientes(acts) {
  const bloques = [];
  let abierto = null; // bloque de una fila resumen y sus hijas
  for (const a of acts) {
    const num = String(a.numero ?? '');
    if (abierto && num.startsWith(abierto.prefijo)) { abierto.filas.push(a); continue; }
    abierto = null;
    const b = { filas: [a] };
    if (a.es_resumen) { b.prefijo = `${num}.`; abierto = b; }
    bloques.push(b);
  }
  for (const b of bloques) {
    const reales = b.filas.filter((a) => !a.es_resumen);
    b.rango = reales.length ? Math.min(...reales.map(rangoEstado)) : 0;
    // dentro del bloque también van primero las pendientes, si no hay resúmenes anidados que separar
    if (b.filas[0].es_resumen && !b.filas.slice(1).some((a) => a.es_resumen)) {
      b.filas = [b.filas[0], ...b.filas.slice(1).map((a, i) => [a, i]).sort((x, y) => rangoEstado(x[0]) - rangoEstado(y[0]) || x[1] - y[1]).map(([a]) => a)];
    }
  }
  return bloques.map((b, i) => [b, i]).sort((x, y) => x[0].rango - y[0].rango || x[1] - y[1]).map(([b]) => b);
}

/** Lista ordenada y la fila donde empieza cada grupo (concluidas, anuladas) cuando no es el primero. */
export function ordenarPorPendientes(acts) {
  const bloques = bloquesPorPendientes(acts);
  const inicios = new Map();
  bloques.forEach((b, i) => { if (i > 0 && b.rango !== bloques[i - 1].rango) inicios.set(b.filas[0], b.rango); });
  return { lista: bloques.flatMap((b) => b.filas), inicios };
}

/** Divide las actividades en páginas de POR_PAGINA; cada fila resumen viaja con las actividades que encabeza. */
export function paginarActividades(acts) {
  const paginas = [[]];
  let n = 0; let resumenes = [];
  for (const a of acts) {
    if (a.es_resumen) { resumenes.push(a); continue; }
    if (n === POR_PAGINA) { paginas.push([]); n = 0; }
    paginas[paginas.length - 1].push(...resumenes, a);
    resumenes = []; n += 1;
  }
  if (resumenes.length) paginas[paginas.length - 1].push(...resumenes);
  return paginas;
}

/** modo 'contrato': ficha abierta desde Contratos y adendas; no muestra el plan de trabajo (solo en Seguimiento Actividades). */
export async function vistaConsultor(el, [id], modo = '') {
  const conPlan = modo !== 'contrato';
  const q = estado.corte ? `?corte=${estado.corte}` : '';
  const d = await api('GET', `/consultores/${id}${q}`);
  const c = d.consultor; const v = d.vigencia; const p = d.pronostico; const k = d.contrato || {};
  const editor = puedeProyecto(c.proyecto_id);
  // la línea base (y la clasificación de actividades y las actas de control de cambios) solo aplica si el proyecto
  // continúa uno anterior; en los demás no se muestra
  const conLB = !d.proyecto || d.proyecto.con_linea_base !== 0;
  d.con_linea_base = conLB;
  titulo(c.nombres, `${esc(c.clave)} · ${esc(c.perfil || '')} · corte ${ff(d.corte)}`);
  const iniciales = c.nombres.split(' ').filter(Boolean).slice(0, 2).map((x) => x[0]).join('');
  // Vigencia contractual (dentro de la ficha): solo las adendas suscritas (concluidas y firmadas). Alertas: botón en la cabecera.
  const suscritas = d.adendas.filter((a) => a.estado === 'CONCLUIDA' || a.estado === 'FIRMADA');
  const desvioPlan = p && p.fin_probable && p.fin_plan ? dia(p.fin_probable) - dia(p.fin_plan) : null;
  const porOS = k.tipo_documento === 'ORDEN_SERVICIO';

  // Alertas del profesional: botón en la cabecera (junto a «Corte al día») que abre la ventana con todas
  const altas = alertasAltas(d.alertas);
  accionesCabecera(`<button type="button" class="btn alertas-btn${altas ? ' con-altas' : ''}" id="b-alertas" title="Ver las alertas del profesional" aria-haspopup="dialog">${CAMPANA}<span>Alertas</span><span class="alertas-n${altas ? ' alta' : ''}" aria-label="${d.alertas.length} alerta${d.alertas.length === 1 ? '' : 's'}${altas ? `, ${altas} alta${altas === 1 ? '' : 's'}` : ''}">${d.alertas.length}</span></button>`);

  el.innerHTML = `
  <div class="tarjeta ficha-prof" id="ficha-prof"><div class="cuerpo ficha-cab">
    <div class="id"><div class="avatar">${esc(iniciales)}</div><div>
      <h2>${esc(c.nombres)} <span class="mut2">${esc(c.clave)}</span></h2>
      <div class="mut">${esc(k.numero || 'Sin contrato')} · ${esc(k.expediente || '')}</div>
      <div class="mut2">${esc(k.titulo_tdr || '')}${c.recurso_cronograma ? ` · Recurso en cronograma: ${esc(c.recurso_cronograma)}` : ''}</div></div></div>
    <div class="acciones">${badge(v.semaforo)}
      ${estado.ia ? '<button class="btn" id="b-ia">Preguntar al asistente</button>' : ''}
      ${editor ? '<button class="btn" id="b-datos">Editar datos</button>' : ''}${esProfesional() ? '' : `<a class="btn" href="${conPlan ? '#/seguimiento' : '#/adendas'}">← Volver a lo Anterior</a>`}</div>
  </div>
  <div class="cuerpo ficha-vig">
    <div class="ficha-vig-cab"><h3>VIGENCIA CONTRACTUAL</h3>${editor ? '<button class="btn peq prim" id="b-adenda">Registrar adenda</button>' : ''}</div>
    <div class="ficha-vig-cuerpo">
      <div class="datos">
        <div class="dato"><small>${porOS ? 'Periodo vigente' : 'Adenda vigente'}</small><b>${v.adenda_vigente ? (v.adenda_vigente.tipo_periodo === 'ORIGINAL' ? 'Original' : `N.° ${String(v.adenda_vigente.numero).padStart(2, '0')}`) : '—'}</b></div>
        <div class="dato"><small>Fin de vigencia</small><b class="num">${ff(v.fin_vigencia)}</b></div>
        <div class="dato"><small>Días restantes</small><b>${diasBadge(v.dias_restantes)}</b></div>
      </div>
      <div class="adendas">${suscritas.map((a) => `<div class="adenda ${a.estado}" data-adenda="${a.adenda_id}" title="Clic para ver o editar">
        <div><b>${a.tipo_periodo === 'ORIGINAL' ? 'Periodo original' : a.tipo_periodo === 'AMPLIACION' ? `Ampliación N.° ${String(a.numero).padStart(2, '0')}` : `Adenda N.° ${String(a.numero).padStart(2, '0')}`}</b> ${badge(a.estado)}</div>
        <div class="num mut">${ff(a.fecha_inicio)} – ${ff(a.fecha_fin)}</div>
        ${a.plazo_dias ? `<div class="mut2">${a.plazo_dias} días${a.plazo_solicitado_dias && a.plazo_solicitado_dias !== a.plazo_dias ? ` (solicitados ${a.plazo_solicitado_dias})` : ''}</div>` : ''}
        <div class="mut2">${esc(a.documento_ref || (a.estado === 'CONCLUIDA' ? 'Adenda concluida' : 'Sin documento'))}</div></div>`).join('') || '<span class="mut">Sin adendas suscritas</span>'}</div>
    </div>
    ${coberturaAdendas(d.cobertura)}
  </div></div>

  ${conPlan ? `<div class="tarjeta">
    <div class="cab"><div><h2>${esc(d.plan ? d.plan.nombre : 'Sin plan de trabajo')}</h2>
      ${d.plan ? `<span class="mut2">${[badge(d.plan.estado), d.plan.fuente ? esc(d.plan.fuente) : '', d.plan.fecha_recepcion ? `recibido ${ff(d.plan.fecha_recepcion)}` : '', d.plan.fecha_aprobacion ? `aprobado el ${ff(d.plan.fecha_aprobacion)}` : '', `días ${d.plan.tipo_dias === 'HABILES' ? 'hábiles' : 'calendario'}`].filter(Boolean).join(' · ')}</span>` : ''}</div>
      <div class="acciones">${d.plan && d.plan_pdf?.existe ? '<button class="btn peq prim" id="b-pdf">Ver plan aprobado (PDF)</button>' : ''}${d.plan && editor ? `<button class="btn peq" id="b-pdf-adjuntar">${d.plan_pdf?.existe ? 'Reemplazar PDF' : 'Adjuntar plan (PDF)'}</button><input type="file" id="f-pdf" accept="application/pdf" hidden>` : ''}${d.plan && conLB ? '<button class="btn peq" id="b-lb">Línea base</button>' : ''}${d.plan && editor ? `
        <button class="btn peq" id="b-plan">Editar plan</button>
        <button class="btn peq prim" id="b-nueva">Agregar actividad</button>` : ''}</div></div>
    ${p ? `<div class="cuerpo">${resumenPlan(d, desvioPlan)}</div>` : ''}
    <div class="cuerpo" style="border-top:1px solid var(--borde);padding-top:10px"><div class="leyenda">
      <span><i style="border:1.5px solid var(--borde-fuerte);background:var(--superficie-2)"></i>Plan formulado</span>
      <span><i style="background:var(--azul)"></i>Probable en plazo</span><span><i style="background:var(--rojo)"></i>Atrasada</span><span><i style="background:var(--verde)"></i>Concluida</span>
      <span><i style="border-left:2px dashed var(--azul);width:2px;height:12px"></i>Corte</span><span><i style="border-left:2px dashed var(--rojo);width:2px;height:12px"></i>Fin de vigencia</span>
      <span class="critica">◆</span> ruta crítica</div></div>
    <div class="cuerpo sin tabla-env" id="tabla-act"></div>
  </div>` : ''}

  ${conLB ? `<div class="rejilla-1">
    <div class="tarjeta"><div class="cab"><h2>Actas de control de cambios</h2>${editor ? '<button class="btn peq" id="b-cc">Registrar acta</button>' : ''}</div><div class="cuerpo sin">
        ${d.controles_cambio.map((x) => `<div class="alerta" data-cc="${x.control_cambio_id}" style="cursor:pointer">${badge(x.estado)}<div class="t">${esc(x.titulo)}</div><div class="d">${ff(x.fecha)} · ${esc(x.documento_ref || '')}</div></div>`).join('') || '<div class="vacio">Sin actas</div>'}</div></div>
  </div>` : ''}
`;

  const os = ordenServicio(d);
  if (os) el.querySelector('#ficha-prof').insertAdjacentHTML('afterend', os);
  if (conPlan) pintarActividades(el.querySelector('#tabla-act'), d, editor);
  conectar(el, d, editor);
}

const ATRASO = ['ATRASADA', 'SIN_INICIAR_VENCIDA'];
/**
 * Resumen ejecutivo del plan: avance real frente a lo esperado, periodo, término probable y holgura frente a la
 * vigencia (todo calculado por el servidor), y cuántas actividades hay en cada situación.
 */
function resumenPlan(d, desvioPlan) {
  const p = d.pronostico; const v = d.vigencia || {};
  const acts = d.actividades.filter((a) => !a.es_resumen && a.estado !== 'ANULADA');
  const atr = acts.filter((a) => ATRASO.includes((a.pronostico || {}).situacion));
  const conc = acts.filter((a) => a.estado === 'CONCLUIDA');
  const curso = acts.filter((a) => a.estado === 'EN_CURSO' && !atr.includes(a));
  const porIniciar = acts.filter((a) => !conc.includes(a) && !curso.includes(a) && !atr.includes(a));
  const dif = Math.round((Number(p.avance_ponderado) - Number(p.avance_esperado)) * 10) / 10;
  const pc = (n) => `${String(Math.round(Number(n) * 10) / 10).replace('.', ',')} %`; // coma decimal en los textos
  const h = v.holgura_dias;
  const claseH = v.semaforo === 'ROJO' || (h !== null && h !== undefined && h < 0) ? 'kpi-riesgo' : v.semaforo === 'AMBAR' ? 'kpi-alerta' : '';
  const sit = (n, clase, uno, varios) => `<span class="sit ${clase}${n ? '' : ' cero'}"><b class="num">${n}</b>${n === 1 ? uno : varios}</span>`;
  return `<div class="plan-kpis">
      <div class="plan-kpi${dif < -0.05 ? ' kpi-alerta' : ''}"><small>Avance real / esperado</small><b class="num">${pc(p.avance_ponderado)}</b>${pistaAvance(p.avance_ponderado, p.avance_esperado, true)}
        <span class="mut2">Esperado a la fecha: ${pc(p.avance_esperado)}${dif < -0.05 ? ` · ${String(-dif).replace('.', ',')} pp por debajo` : ' · al día'}</span></div>
      <div class="plan-kpi"><small>Periodo del plan</small><b class="num kpi-periodo"><span>${ff(p.inicio_plan)}</span> <span class="mut2">–</span> <span>${ff(p.fin_plan)}</span></b><span class="mut2">${p.numero_actividades} actividades</span></div>
      <div class="plan-kpi${desvioPlan > 0 ? ' kpi-riesgo' : ''}"><small>Término probable</small><b class="num">${ff(p.fin_probable)}</b>
        <span class="mut2">${desvioPlan ? `<span class="badge ${desvioPlan > 0 ? 'b-rojo' : 'b-verde'}">${desvioPlan > 0 ? '+' : ''}${desvioPlan} d</span> frente al fin del plan` : 'Coincide con el fin del plan'}</span></div>
      <div class="plan-kpi${claseH ? ` ${claseH}` : ''}"><small>Holgura frente a la vigencia</small><b class="num">${h === null || h === undefined ? '—' : `${h} día${Math.abs(h) === 1 ? '' : 's'}`}</b>
        <span class="mut2">${v.fin_vigencia ? `Vigencia hasta ${ff(v.fin_vigencia)}` : 'Sin vigencia registrada'}</span></div>
    </div>
    <div class="situacion" aria-label="Actividades por situación">
      ${sit(atr.length, 'sit-riesgo', 'atrasada', 'atrasadas')}${sit(curso.length, 'sit-curso', 'en curso', 'en curso')}${sit(porIniciar.length, '', 'por iniciar', 'por iniciar')}${sit(conc.length, 'sit-ok', 'concluida', 'concluidas')}
    </div>`;
}

const ESTADO_OS = { REGISTRADA: ['Registrada, sin notificar', 'b-ambar'], EN_EJECUCION: ['En ejecución', 'b-azul'], CULMINADA: ['Culminada', 'b-verde'], RESUELTA: ['Resuelta', 'b-rojo'], ANULADA: ['Anulada', 'b-gris'] };
const ESTADO_ENT = { PENDIENTE: ['Pendiente', 'b-gris'], PRESENTADO: ['Presentado', 'b-azul'], EN_REVISION: ['En revisión', 'b-azul'], OBSERVADO: ['Observado', 'b-rojo'], SUBSANADO: ['Subsanado', 'b-azul'], CONFORME: ['Conforme', 'b-verde'], ANULADO: ['Anulado', 'b-gris'] };
const etiqueta = (mapa, k) => { const [t, c] = mapa[k] || [k || '—', 'b-gris']; return `<span class="badge ${c}">${esc(t)}</span>`; };
const MEDIOS = { CORREO: 'correo electrónico', PRESENCIAL: 'entrega presencial', MESA_PARTES: 'mesa de partes', SISTEMA: 'sistema de trámite' }; // server/modalidades.js

/**
 * Orden de Servicio vigente y sus entregables (decisión D3: el profesional con cuenta ve sus entregables y su avance).
 * Solo muestra lo que calcula el servidor (semáforo, días, avance); el monto llega solo a quien puede verlo.
 */
function ordenServicio(d) {
  const lista = (d.contrataciones || []).filter((x) => x.tipo_documento === 'ORDEN_SERVICIO');
  if (!lista.length) return '';
  const k = d.contrato && d.contrato.tipo_documento === 'ORDEN_SERVICIO' ? d.contrato : lista[lista.length - 1];
  const ents = (d.entregables || []).filter((e) => e.contrato_id === k.contrato_id);
  const anteriores = lista.filter((x) => x.contrato_id !== k.contrato_id).reverse();
  const plazo = (e) => (e.fecha_limite ? `${ff(e.fecha_limite)}${e.estado === 'PENDIENTE' && e.dias_para_vencer !== null ? `<small>${e.dias_para_vencer < 0 ? `vencido hace ${-e.dias_para_vencer} d` : e.dias_para_vencer === 0 ? 'vence hoy' : `faltan ${e.dias_para_vencer} d`}</small>` : ''}` : '<span class="mut2">al notificar</span>');
  const hechos = (e) => [e.fecha_presentacion && `Presentado ${ff(e.fecha_presentacion)}${e.dias_atraso ? ` (${e.dias_atraso} d de atraso)` : ''}`, e.fecha_observacion && e.estado === 'OBSERVADO' && `Observado ${ff(e.fecha_observacion)}: subsanar hasta ${ff(e.fecha_limite_subsanacion)}`,
    e.fecha_subsanacion && `Subsanado ${ff(e.fecha_subsanacion)}`, e.fecha_conformidad && `Conforme ${ff(e.fecha_conformidad)}${e.conformidad_ref ? ` · ${e.conformidad_ref}` : ''}`].filter(Boolean).map((t) => `<small>${esc(t)}</small>`).join('');
  return `<div class="tarjeta" id="t-os">
    <div class="cab"><h2>ORDEN DE SERVICIO Y ENTREGABLES</h2>${etiqueta(ESTADO_OS, k.estado_contratacion)}</div>
    <div class="cuerpo"><div class="datos">
      <div class="dato"><small>Orden de Servicio</small><b>N.° ${esc(k.numero)}</b></div>
      <div class="dato"><small>Notificación</small><b class="num">${k.fecha_notificacion ? `${ff(k.fecha_notificacion)}` : 'Pendiente'}</b>${k.medio_notificacion ? `<small>${esc(MEDIOS[k.medio_notificacion] || k.medio_notificacion)}</small>` : ''}</div>
      <div class="dato"><small>Plazo</small><b class="num">${k.plazo_dias ? `${k.plazo_dias} días` : '—'}</b><small>calendario, desde el día siguiente de la notificación</small></div>
      <div class="dato"><small>Inicio – fin</small><b class="num">${k.fecha_inicio ? `${ff(k.fecha_inicio)} – ${ff(k.fecha_fin)}` : '—'}</b></div>
      ${k.monto !== undefined && k.monto !== null ? `<div class="dato"><small>Monto (confidencial)</small><b class="num">${soles(k.monto)}</b></div>` : ''}
    </div></div>
    <div class="cuerpo sin tabla-env"><table class="tabla-entregables"><thead><tr><th>N.°</th><th>Entregable</th><th>Plazo</th><th>Fecha límite</th><th>% pago</th><th>Estado</th><th>Situación</th><th>Avance</th></tr></thead><tbody>
      ${ents.map((e) => `<tr>
        <td class="num">${e.numero}</td><td class="desc">${esc(e.nombre)}${e.actividades ? `<small>${e.actividades} actividad(es) del plan</small>` : ''}</td>
        <td class="num">${e.plazo_dias} d</td><td class="num">${plazo(e)}</td><td class="num">${e.porcentaje_pago !== null && e.porcentaje_pago !== undefined ? pct(e.porcentaje_pago) : '—'}</td>
        <td>${etiqueta(ESTADO_ENT, e.estado)}${hechos(e)}</td>
        <td><span class="punto p-${esc(e.semaforo || 'GRIS')}"></span> <span class="mut2">${esc(e.motivo || '')}</span></td>
        <td class="num">${pct(e.avance)}</td></tr>`).join('') || '<tr><td colspan="8" class="vacio">Sin entregables registrados</td></tr>'}
    </tbody></table></div>
    ${anteriores.length ? `<div class="cuerpo mut2">Órdenes de Servicio anteriores: ${anteriores.map((x) => `N.° ${esc(x.numero)} (${esc((ESTADO_OS[x.estado_contratacion] || [x.estado_contratacion])[0].toLowerCase())}${x.fecha_inicio ? `, ${ff(x.fecha_inicio)} – ${ff(x.fecha_culminacion || x.fecha_fin)}` : ''})`).join(' · ')}</div>` : ''}
  </div>`;
}

export function diffHtml(json) {
  if (!json) return '';
  let o; try { o = typeof json === 'string' ? JSON.parse(json) : json; } catch { return esc(json); }
  if (o.antes && o.despues) return Object.keys(o.despues).map((k2) => `${esc(k2)}: <del>${esc(o.antes[k2] ?? '∅')}</del> → <ins>${esc(o.despues[k2] ?? '∅')}</ins>`).join('<br>');
  if (o.despues) return Object.entries(o.despues).slice(0, 5).map(([k2, v2]) => `${esc(k2)}: <ins>${esc(typeof v2 === 'object' ? JSON.stringify(v2) : v2)}</ins>`).join('<br>');
  return esc(JSON.stringify(o)).slice(0, 200);
}

function pintarActividades(cont, d, editor) {
  const acts = d.actividades;
  if (!acts.length) {
    cont.innerHTML = `<div class="vacio">${d.plan && d.plan.estado === 'POR_REGISTRAR' ? 'Plan por registrar: agregue las actividades del plan de trabajo remitido.' : 'Sin actividades.'}</div>`;
    return;
  }
  const v = d.vigencia;
  // cronograma del mes (por defecto, el del corte) con escala en días: se ve el avance frente a lo programado
  if (mesGantt.consultor !== d.consultor.consultor_id) { mesGantt.consultor = d.consultor.consultor_id; mesGantt.ym = String(d.corte).slice(0, 7); }
  const esc_ = escalaMes(mesGantt.ym);
  const { x, barra, relleno } = esc_;
  const centro = (f) => `left:${((dia(f) - esc_.d0 + 0.5) / esc_.n) * 100}%`; // las líneas van al centro del día
  // rótulo sobre el cronograma; cerca de los bordes del mes se alinea hacia adentro para no salirse
  const marca = (f, clase, texto) => { const pos = ((dia(f) - esc_.d0 + 0.5) / esc_.n) * 100; return `<span class="${clase}${pos < 15 ? ' a-izq' : pos > 85 ? ' a-der' : ''}" style="left:${pos}%">${esc(texto)}</span>`; };
  const denso = (cont.clientWidth || 1200) * 0.34 / esc_.n < 18; // poco ancho: se rotulan los días impares
  const fondo = esc_.dias.filter((x2) => x2.finde).map((x2) => `<div class="finde" style="left:${((x2.n - 1) / esc_.n) * 100}%;width:${100 / esc_.n}%"></div>`).join('');
  const hoyCol = esc_.dentro(d.corte) ? `<div class="hoy-col" style="left:${((dia(d.corte) - esc_.d0) / esc_.n) * 100}%;width:${100 / esc_.n}%"></div>` : '';
  const lineas = `${fondo}${hoyCol}${esc_.dentro(d.corte) ? `<div class="linea corte" style="${centro(d.corte)}"></div>` : ''}${v.fin_vigencia && esc_.dentro(v.fin_vigencia) ? `<div class="linea vig" style="${centro(v.fin_vigencia)}"></div>` : ''}`;
  const cabGantt = `<div class="gantt-mes"><button type="button" class="btn-icono peq" data-mes="-1" aria-label="Mes anterior">‹</button><b>${esc(esc_.titulo)}</b><button type="button" class="btn-icono peq" data-mes="1" aria-label="Mes siguiente">›</button>${mesGantt.ym !== String(d.corte).slice(0, 7) ? '<button type="button" class="btn peq" data-mes="0">Mes del corte</button>' : ''}</div>
    <div class="gantt-marcas">${esc_.dentro(d.corte) ? marca(d.corte, 'm-hoy', `Corte ${ffc(d.corte)}`) : ''}${v.fin_vigencia && esc_.dentro(v.fin_vigencia) ? marca(v.fin_vigencia, 'm-vig', `Fin de vigencia ${ffc(v.fin_vigencia)}`) : ''}</div>
    <div class="gantt-cab dias">${fondo}${hoyCol}${esc_.dias.map((x2) => (!denso || x2.n % 2 === 1 || x2.n === esc_.n) ? `<span class="${x2.fecha === String(d.corte).slice(0, 10) ? 'hoy' : ''}${x2.finde ? ' fin-semana' : ''}" style="left:${((x2.n - 0.5) / esc_.n) * 100}%">${x2.n}</span>` : '').join('')}</div>`;
  // fuera del mes: una marca al borde indica hacia dónde está la barra
  const fuera = (a, pr) => {
    const ini = pr.inicio_probable && pr.inicio_probable < a.inicio_plan ? pr.inicio_probable : a.inicio_plan;
    const fin = pr.fin_probable && pr.fin_probable > a.fin_plan ? pr.fin_probable : a.fin_plan;
    if (dia(fin) < esc_.d0) return `<span class="fuera izq" title="Terminó el ${ff(fin)}">‹ ${ffc(fin)}</span>`;
    if (dia(ini) >= esc_.d1) return `<span class="fuera der" title="Inicia el ${ff(ini)}">${ffc(ini)} ›</span>`;
    return '';
  };

  // primero lo que falta trabajar; después lo concluido (y lo anulado), con una fila que marca dónde empieza
  const { lista: ordenadas, inicios } = ordenarPorPendientes(acts);
  const separador = (a) => {
    if (!inicios.has(a)) return '';
    const r = inicios.get(a);
    const i = ordenadas.indexOf(a);
    const fin = ordenadas.findIndex((x, k) => k > i && inicios.has(x));
    const n = ordenadas.slice(i, fin < 0 ? undefined : fin).filter((x) => !x.es_resumen).length;
    return `<tr class="sep-grupo"><td colspan="8">${r === 1 ? 'Concluidas' : 'Anuladas'} <span class="mut2">· ${n} actividad${n === 1 ? '' : 'es'}</span></td></tr>`;
  };
  const paginas = paginarActividades(ordenadas);
  if (paginaActual.consultor !== d.consultor.consultor_id) { paginaActual.consultor = d.consultor.consultor_id; paginaActual.n = 1; }
  paginaActual.n = Math.min(Math.max(paginaActual.n, 1), paginas.length);
  const total = acts.filter((a) => !a.es_resumen).length;
  const desde = paginas.slice(0, paginaActual.n - 1).reduce((s, pg) => s + pg.filter((a) => !a.es_resumen).length, 0);
  const enPagina = paginas[paginaActual.n - 1];
  const hasta = desde + enPagina.filter((a) => !a.es_resumen).length;
  const paginador = paginas.length > 1 ? `<div class="paginador"><span class="mut2">Actividades ${desde + 1}–${hasta} de ${total}</span><div class="acciones">
    <button type="button" class="btn peq" data-pag="${paginaActual.n - 1}" ${paginaActual.n === 1 ? 'disabled' : ''}>Anterior</button>
    ${paginas.map((_, i) => `<button type="button" class="btn peq ${i + 1 === paginaActual.n ? 'prim' : ''}" data-pag="${i + 1}" aria-label="Página ${i + 1}" ${i + 1 === paginaActual.n ? 'aria-current="page"' : ''}>${i + 1}</button>`).join('')}
    <button type="button" class="btn peq" data-pag="${paginaActual.n + 1}" ${paginaActual.n === paginas.length ? 'disabled' : ''}>Siguiente</button></div></div>` : '';

  cont.innerHTML = `<table><thead><tr><th>N.°</th><th>Actividad</th><th class="c-fechas">Fechas</th><th>Avance</th><th>Estado</th><th class="c-term">Término probable</th><th class="th-gantt c-gantt">${cabGantt}</th><th></th></tr></thead>
  <tbody>${enPagina.map((a) => {
    const pr = a.pronostico || {};
    const res = a.es_resumen;
    const anul = a.estado === 'ANULADA';
    const subs = a.subactividades || [];
    const conSubs = subs.length > 0;
    const conf = a.cierre_conformidad; // su entregable tiene conformidad: concluida y cerrada para todos
    const bloqueada = !!conf || (a.cierre_entregable === 'REGULARIZACION' && esProfesional()); // regularización: su entregable ya estaba presentado al aprobarse el plan
    const editable = editor && !res && !anul && !conSubs && !bloqueada; // con subactividades, el avance y el estado de la principal salen de ellas
    // el Profesional no edita el plan en seguimiento: registra lo que hizo y su avance con «Acciones»
    const editaEstado = editor && !res && !anul && !conSubs && !bloqueada;
    const editaSub = editor && !anul && !bloqueada;
    const notaCierre = conf ? `<small class="estado-nota nota-conforme" title="El equipo dio la conformidad al Entregable ${conf.numero}${conf.ref ? ` (${esc(conf.ref)})` : ''}: la actividad no se modifica">✓ Entregable ${conf.numero} conforme${conf.fecha ? ` el ${ffc(conf.fecha)}` : ''}</small>`
      : a.cierre_entregable ? `<small class="mut2 estado-nota" title="${a.cierre_entregable === 'REGULARIZACION' ? 'El entregable ya estaba presentado cuando se aprobó el plan (regularización)' : 'Seguía pendiente cuando se presentó el entregable'}">por el Entregable ${a.hito_numero ?? ''}${a.cierre_entregable === 'REGULARIZACION' ? ' (regularización)' : ''}</small>` : '';
    const todasAcc = (d.acciones || {})[a.actividad_id] || [];
    // con subactividades, cada acción va dentro de la suya; en la principal solo las registradas sin subactividad
    const acciones = conSubs ? accionesDeSub(todasAcc, null) : todasAcc;
    const accEnSubs = todasAcc.length - acciones.length;
    const editaAcc = enSeguimiento(d.plan) && (esProfesional() || editor);
    const accAbierta = accAbiertas.has(claveAcc(a.actividad_id));
    const filaAcc = acciones.length && accAbierta ? filaAccionesMini(acciones, a.actividad_id, { antes: 1, columnas: 7, editable: editaAcc, subactividades: subs }) : '';
    const togAcc = botonAccionesMini(acciones, a.actividad_id, accAbierta);
    const filasSub = subs.map((s) => {
      const accS = accionesDeSub(todasAcc, s.indice);
      const abiertaS = accAbiertas.has(claveAcc(a.actividad_id, s.indice));
      return `<tr class="act-sub-seg" data-subde="${a.actividad_id}" data-sub="${s.indice}">
      <td class="num mut2">${esc(a.numero)}.${s.indice + 1}</td>
      <td class="desc"><span class="sub-t">${esc(s.texto)}</span>${s.producto ? `<small>Evidencia: ${esc(s.producto)}</small>` : ''}${botonAccionesMini(accS, a.actividad_id, abiertaS, s.indice)}</td>
      <td class="num" style="white-space:nowrap"><span class="mut2">Plan</span> ${ffc(s.inicio_plan)}–${ffc(s.fin_plan)}<br>${editaSub ? `<label class="sub-dias"><input class="en-linea num" type="number" min="1" max="99" step="1" value="${s.dias}" data-subdias aria-label="Días hábiles de la subactividad ${esc(a.numero)}.${s.indice + 1}" title="Corregir los días hábiles: el fin de la actividad se recalcula (reprogramación, con motivo)"><span class="mut2">d háb.</span></label>` : `<span class="mut2">${s.dias} d háb.</span>`}</td>
      <td>${editaSub ? `<input class="en-linea num" type="number" min="0" max="100" step="5" value="${s.avance}" data-subavance aria-label="Avance % de la subactividad ${esc(a.numero)}.${s.indice + 1}">` : `<div class="av-celda">${pistaAvance(s.avance)}<span class="num">${pct(s.avance)}</span></div>`}</td>
      <td>${badge(s.estado)}</td>
      <td class="mut2 c-term">—</td>
      <td class="c-gantt"><div class="gantt">${lineas}
        <div class="plan sub" style="${barra(s.inicio_plan, s.fin_plan)}" title="Plan: ${ff(s.inicio_plan)} – ${ff(s.fin_plan)} · avance ${pct(s.avance)}"><div class="lleno" style="width:${relleno(s.inicio_plan, s.fin_plan, s.avance)}%"></div></div></div></td>
      <td>${enSeguimiento(d.plan) && !res && !anul ? `<div class="acc-botones"><button class="btn peq b-acciones" data-acciones="${a.actividad_id}" data-accionessub="${s.indice}" title="Acciones ejecutadas en la subactividad ${esc(a.numero)}.${s.indice + 1}: registrar lo realizado, su avance y sus documentos">Acciones</button></div>` : ''}</td></tr>${accS.length && abiertaS ? filaAccionesMini(accS, a.actividad_id, { antes: 1, columnas: 7, editable: editaAcc, sub: s.indice }) : ''}`;
    }).join('');
    return `${separador(a)}<tr class="${res ? 'resumen' : ''} ${anul ? 'anulada' : ''} ${conSubs ? 'con-subs' : ''}" data-act="${a.actividad_id}">
      <td class="num">${pr.critica ? '<span class="critica" title="Ruta crítica">◆</span> ' : ''}${esc(a.numero)}</td>
      <td class="desc">${conSubs ? `<button type="button" class="btn peq desplegar sub-toggle" data-subtoggle aria-expanded="${!subsCerradas.has(a.actividad_id) ? 'true' : 'false'}" title="Mostrar u ocultar las subactividades">${!subsCerradas.has(a.actividad_id) ? '▾' : '▸'}</button>` : ''}${esc(a.descripcion)}<small>${d.con_linea_base ? `${badge(a.clasificacion)} ` : ''}${a.edt_ref ? esc(a.edt_ref) : ''}${a.es_hito ? ' · hito' : ''}${conSubs ? ` · ${subs.length} subactividad${subs.length === 1 ? '' : 'es'}${accEnSubs ? ` · ${accEnSubs === 1 ? '1 acción' : `${accEnSubs} acciones`} en sus subactividades` : ''}` : ''}${a.predecesoras.length ? ` · depende de ${a.predecesoras.map((p) => esc((acts.find((y) => y.actividad_id === p.predecesora_id) || {}).numero || p.predecesora_id)).join(', ')}` : ''}</small>${togAcc}</td>
      <td class="num" style="white-space:nowrap"><span class="mut2">Plan</span> ${ffc(a.inicio_plan)}–${ffc(a.fin_plan)}<br><span class="mut2">Real</span> ${a.inicio_real || a.fin_real ? `${a.inicio_real ? ffc(a.inicio_real) : '…'}–${a.fin_real ? ffc(a.fin_real) : '…'}` : '<span class="mut2">sin registro</span>'}</td>
      <td>${editable ? `<input class="en-linea num" type="number" min="0" max="100" step="5" value="${Number(a.avance)}" data-campo="avance" aria-label="Avance %">`
        : (conSubs || bloqueada) && editor && !res && !anul ? `<input class="en-linea num estado-calculado" type="number" value="${Number(a.avance)}" disabled aria-label="Avance %${bloqueada ? '' : ' (según sus subactividades)'}" title="${bloqueada ? 'Su entregable tiene conformidad: no se puede modificar' : 'El avance sale de sus subactividades'}">`
        : `<div class="av-celda">${pistaAvance(a.avance, res ? null : pr.avance_esperado)}<span class="num">${pct(a.avance)}</span></div>`}</td>
      <td>${editaEstado ? `<select class="en-linea" data-campo="estado" aria-label="Estado">${opciones(ESTADOS.map((s) => [s, ETIQ[s][0]]), a.estado)}</select>${notaCierre}`
        : (conSubs || bloqueada) && editor && !res && !anul ? `<select class="en-linea estado-calculado" disabled aria-label="Estado" title="${conf ? 'Su entregable tiene conformidad: no se puede modificar' : bloqueada ? 'Concluida por la presentación de su entregable: no se puede modificar' : 'El estado y el avance salen de sus subactividades'}">${opciones(ESTADOS.map((s) => [s, ETIQ[s][0]]), a.estado)}</select>${notaCierre || '<small class="mut2 estado-nota">según subactividades</small>'}`
        : `${badge(a.estado)}${notaCierre}`}</td>
      <td class="num c-term">${pr.fin_probable ? `<b>${ff(pr.fin_probable)}</b><br>${pr.desvio_dias ? `<span class="badge ${pr.desvio_dias > 0 ? 'b-rojo' : 'b-verde'}">${pr.desvio_dias > 0 ? '+' : ''}${pr.desvio_dias} d</span>` : ''} ${pr.situacion && pr.situacion !== 'EN_PLAZO' && pr.situacion !== 'PROGRAMADA' ? badge(pr.situacion) : ''}` : '—'}</td>
      <td class="c-gantt"><div class="gantt">${lineas}
        <div class="plan" style="${barra(a.inicio_plan, a.fin_plan)}" title="Plan: ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}"></div>
        ${pr.inicio_probable ? `<div class="prob ${esc(pr.situacion)}" style="${barra(pr.inicio_probable, pr.fin_probable)}" title="Probable: ${ff(pr.inicio_probable)} – ${ff(pr.fin_probable)} · avance ${pct(a.avance)}"><div class="lleno" style="width:${relleno(pr.inicio_probable, pr.fin_probable, a.avance)}%"></div></div>` : ''}${fuera(a, pr)}</div></td>
      <td>${!res && !anul ? `<div class="acc-botones">${esProfesional() ? '' : `<button class="btn peq${editor && !bloqueada ? ' b-editar' : ''}" data-editar="${a.actividad_id}"${bloqueada ? ` title="${conf ? `El Entregable ${conf.numero} tiene conformidad: la actividad ya no se edita` : 'Concluida por su entregable: no se edita'}"` : ''}>${editor && !bloqueada ? 'Editar' : 'Ver'}</button>`}${enSeguimiento(d.plan) ? `<button class="btn peq${esProfesional() && a.estado !== 'CONCLUIDA' && !bloqueada ? ' prim' : ' b-acciones'}" data-acciones="${a.actividad_id}" title="Acciones ejecutadas: registrar lo realizado, su avance y sus documentos">Acciones</button>` : ''}</div>` : ''}</td></tr>${filaAcc}${filasSub}`;
  }).join('')}</tbody></table>${paginador}`;
  cont.querySelectorAll('tr.act-sub-seg, tr.acc-de-sub').forEach((tr) => { tr.hidden = subsCerradas.has(Number(tr.dataset.subde)); });
  cont.querySelectorAll('[data-subtoggle]').forEach((b) => {
    b.onclick = () => {
      const id = Number(b.closest('tr').dataset.act);
      if (subsCerradas.has(id)) subsCerradas.delete(id); else subsCerradas.add(id);
      pintarActividades(cont, d, editor);
    };
  });
  conectarAccionesMini(cont, d.acciones, { alternar: (id) => { if (accAbiertas.has(id)) accAbiertas.delete(id); else accAbiertas.add(id); pintarActividades(cont, d, editor); }, alCerrar: () => window.sgfRefrescar && window.sgfRefrescar() });
  cont.querySelectorAll('[data-mes]').forEach((b) => { b.onclick = () => { const k = Number(b.dataset.mes); mesGantt.ym = k ? mover(mesGantt.ym, k) : String(d.corte).slice(0, 7); pintarActividades(cont, d, editor); }; });
  cont.querySelectorAll('[data-acciones]').forEach((b) => { b.onclick = () => abrirAcciones(Number(b.dataset.acciones), { subactividad: b.dataset.accionessub ?? null, alCerrar: () => window.sgfRefrescar && window.sgfRefrescar() }); });
  cont.querySelectorAll('[data-pag]').forEach((b) => { b.onclick = () => { paginaActual.n = Number(b.dataset.pag); pintarActividades(cont, d, editor); }; });
  conectarActividades(cont, d, editor);
}

/** Avance, estado y "Editar" de las filas de la página que se está mostrando. */
function conectarActividades(cont, d, editor) {
  const act = (id) => d.actividades.find((a) => a.actividad_id === Number(id));
  cont.querySelectorAll('[data-campo]').forEach((inp) => {
    inp.onchange = async () => {
      if (inp.disabled) return;
      inp.disabled = true;
      const a = act(inp.closest('tr').dataset.act);
      const valor = inp.dataset.campo === 'avance' ? Number(inp.value) : inp.value;
      try {
        const r = await enviarConMotivo('PATCH', `/actividades/${a.actividad_id}`, { [inp.dataset.campo]: valor, revision: a.revision });
        aviso(`Actividad ${a.numero} actualizada · pronóstico recalculado${r.finRealAsumido ? `. Fin real asumido: ${ff(r.fila.fin_real)} (corríjalo con «Editar» si fue otra fecha)` : ''}`, 'exito');
        window.sgfRefrescar();
      } catch (err) { inp.disabled = false; fallo(err); if (err.estado === 409 || err.cancelado) window.sgfRefrescar(); }
    };
  });
  cont.querySelectorAll('[data-editar]').forEach((b) => { b.onclick = () => editarActividad(act(b.dataset.editar), d, editor); });
  // días hábiles de una subactividad: la actividad suma los de sus subactividades y su fin se recalcula; si el fin cambia
  // es una reprogramación y el servidor pide el motivo (enviarConMotivo lo solicita y reintenta)
  cont.querySelectorAll('[data-subdias]').forEach((inp) => {
    inp.onchange = async () => {
      if (inp.disabled) return;
      const tr = inp.closest('tr'); const a = act(tr.dataset.subde); const k = Number(tr.dataset.sub);
      const n = Number(inp.value);
      if (!Number.isInteger(n) || n < 1 || n > 99) { aviso('Los días hábiles de la subactividad van de 1 a 99', 'error'); inp.value = (a.subactividades[k] || {}).dias; return; }
      inp.disabled = true;
      try {
        await enviarConMotivo('PATCH', `/actividades/${a.actividad_id}/subactividades/${k}`, { dias: n, revision: a.revision }, `Motivo de la reprogramación de la subactividad ${a.numero}.${k + 1}`);
        aviso(`Subactividad ${a.numero}.${k + 1}: ${n} día${n === 1 ? '' : 's'} hábil${n === 1 ? '' : 'es'} · la actividad ${a.numero} se recalculó`, 'exito');
        window.sgfRefrescar();
      } catch (err) { inp.disabled = false; inp.value = (a.subactividades[k] || {}).dias; if (!err.cancelado) fallo(err); if (err.estado === 409) window.sgfRefrescar(); }
    };
  });
  cont.querySelectorAll('[data-subavance]').forEach((inp) => {
    inp.onchange = async () => {
      if (inp.disabled) return;
      inp.disabled = true;
      const tr = inp.closest('tr');
      const a = act(tr.dataset.subde);
      try {
        await api('PATCH', `/actividades/${a.actividad_id}/subactividades/${tr.dataset.sub}`, { avance: Number(inp.value), revision: a.revision });
        aviso(`Subactividad ${a.numero}.${Number(tr.dataset.sub) + 1} actualizada · el avance de la actividad ${a.numero} se recalculó`, 'exito');
        window.sgfRefrescar();
      } catch (err) { inp.disabled = false; fallo(err); if (err.estado === 409) window.sgfRefrescar(); }
    };
  });
}

function conectar(el, d, editor) {
  const refrescar = () => window.sgfRefrescar();
  const act = (id) => d.actividades.find((a) => a.actividad_id === Number(id));
  el.querySelectorAll('[data-adenda]').forEach((x) => { x.onclick = () => editarAdenda(d.adendas.find((a) => a.adenda_id === Number(x.dataset.adenda)), d, editor); });
  el.querySelectorAll('[data-cc]').forEach((x) => { x.onclick = () => editarControlCambio(d.controles_cambio.find((a) => a.control_cambio_id === Number(x.dataset.cc)), d, editor); });
  const on = (sel, fn) => { const b = el.querySelector(sel); if (b) b.onclick = fn; };
  on('#b-ia', () => abrirAsistente({ consultor_id: d.consultor.consultor_id, texto: `Analiza la situación de ${d.consultor.nombres}: vigencia, término probable, actividades críticas y qué debo hacer esta semana.` }));
  on('#b-adenda', () => editarAdenda(null, d, editor));
  const ba = document.getElementById('b-alertas'); if (ba) ba.onclick = () => verAlertas(d); // está en la cabecera, fuera de la vista
  on('#b-lb', () => verLineaBase(d));
  on('#b-pdf', () => verPlanPdf(d));
  on('#b-pdf-adjuntar', () => el.querySelector('#f-pdf').click());
  const f = el.querySelector('#f-pdf');
  if (f) f.onchange = () => { const arch = f.files[0]; f.value = ''; if (arch) adjuntarPlanPdf(d, arch); };
  on('#b-cc', () => editarControlCambio(null, d, editor));
  on('#b-nueva', () => editarActividad(null, d, editor));
  on('#b-plan', () => editarPlan(d));
  on('#b-datos', () => editarConsultor(d));
}

/** Todas las alertas del profesional (las dos altas de la tarjeta y el resto) en una ventana emergente. */
const CAMPANA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>';
const ORDEN_PRIORIDAD = { ALTA: 0, MEDIA: 1, BAJA: 2 };

/**
 * Alertas del profesional en ventana emergente: el plazo para subsanar un plan observado primero, luego por prioridad.
 * Cada una se puede marcar como vista y «Eliminar las marcadas» la quita de la lista de este usuario (se guarda; se
 * puede volver a mostrar). «Salir» (o Esc) cierra la ventana y deja la pantalla como estaba.
 */
async function verAlertas(d) {
  const y = window.scrollY;
  const orden = (lista) => [...lista].sort((a, b) => (a.codigo === 'PLAN_OBSERVADO' ? -1 : 0) - (b.codigo === 'PLAN_OBSERVADO' ? -1 : 0) || (ORDEN_PRIORIDAD[a.prioridad] ?? 3) - (ORDEN_PRIORIDAD[b.prioridad] ?? 3));
  const resumen = (lista) => ['ALTA', 'MEDIA', 'BAJA'].map((p) => [p, lista.filter((a) => a.prioridad === p).length]).filter(([, n]) => n)
    .map(([p, n]) => `${n} ${p === 'ALTA' ? 'alta' : p === 'MEDIA' ? 'media' : 'baja'}${n === 1 ? '' : 's'}`).join(' · ');
  const item = (a, i) => `<li class="alerta-item"><label><input type="checkbox" data-i="${i}" aria-label="Marcar como vista: ${esc(a.titulo)}"><span class="alerta-cuerpo">
    <span class="alerta-cab">${badge(a.prioridad)}<b>${esc(a.titulo)}</b></span>${a.detalle ? `<span class="mut2">${esc(a.detalle)}</span>` : ''}${esProfesional() && alertaDelEquipo(a) ? '<span class="alerta-accion">→ La atiende el equipo del proyecto: usted ya presentó el entregable y no tiene nada pendiente.</span>' : `<span class="alerta-accion">→ ${esc(a.accion)}</span>`}</span></label></li>`;
  let lista = orden(d.alertas);
  const cerrada = modal({
    titulo: 'ALERTAS DEL PROFESIONAL', ancho: 560, botones: [], textoCerrar: 'Salir',
    contenido: `<div class="alertas-ventana"><div class="alertas-sub"><span id="al-resumen" class="mut2"></span><button type="button" class="btn peq" id="al-todas">Marcar todas</button></div>
      <ul class="alertas-lista" id="al-lista"></ul>
      <div class="alertas-pie"><button type="button" class="btn peq fantasma" id="al-restaurar"></button><button type="button" class="btn peq prim" id="al-eliminar" disabled>Eliminar las marcadas</button></div></div>`,
  });
  const v = [...document.querySelectorAll('.velo')].pop(); // la ventana recién abierta
  const ul = v.querySelector('#al-lista'); const eliminar = v.querySelector('#al-eliminar'); const restaurar = v.querySelector('#al-restaurar');
  const pintar = () => {
    ul.innerHTML = lista.map(item).join('') || '<li class="vacio">No tiene alertas pendientes de revisar.</li>';
    v.querySelector('#al-resumen').textContent = lista.length ? `${lista.length} alerta${lista.length === 1 ? '' : 's'} · ${resumen(lista)}` : 'Sin alertas';
    v.querySelector('#al-todas').hidden = !lista.length;
    restaurar.hidden = !d.alertas_quitadas; restaurar.textContent = `Volver a mostrar las eliminadas (${d.alertas_quitadas || 0})`;
    eliminar.disabled = true; eliminar.textContent = 'Eliminar las marcadas';
    actualizarBotonAlertas(d);
  };
  const marcadas = () => [...ul.querySelectorAll('input[type=checkbox]:checked')].map((x) => lista[Number(x.dataset.i)]);
  ul.addEventListener('change', () => { const n = marcadas().length; eliminar.disabled = !n; eliminar.textContent = n ? `Eliminar las marcadas (${n})` : 'Eliminar las marcadas'; });
  v.querySelector('#al-todas').onclick = () => { ul.querySelectorAll('input[type=checkbox]').forEach((x) => { x.checked = true; }); ul.dispatchEvent(new Event('change')); };
  eliminar.onclick = async () => {
    const sel = marcadas(); if (!sel.length) return;
    eliminar.disabled = true;
    try {
      await api('POST', `/consultores/${d.consultor.consultor_id}/alertas/vistas`, { claves: sel.map((a) => a.clave_alerta) });
      const fuera = new Set(sel.map((a) => a.clave_alerta));
      d.alertas = d.alertas.filter((a) => !fuera.has(a.clave_alerta)); d.alertas_quitadas = (d.alertas_quitadas || 0) + sel.length;
      lista = orden(d.alertas); pintar();
      aviso(`${sel.length} alerta${sel.length === 1 ? '' : 's'} eliminada${sel.length === 1 ? '' : 's'} de su lista`, 'exito');
    } catch (err) { fallo(err); eliminar.disabled = false; }
  };
  restaurar.onclick = async () => {
    try {
      await api('POST', `/consultores/${d.consultor.consultor_id}/alertas/restaurar`, {});
      const fresco = await api('GET', `/consultores/${d.consultor.consultor_id}${estado.corte ? `?corte=${estado.corte}` : ''}`);
      d.alertas = fresco.alertas; d.alertas_quitadas = fresco.alertas_quitadas; lista = orden(d.alertas); pintar();
    } catch (err) { fallo(err); }
  };
  pintar();
  await cerrada;
  window.scrollTo({ top: y });
  document.getElementById('b-alertas')?.focus();
}

/** Botón de la cabecera: número de alertas pendientes de revisar (en rojo si hay altas). */
function actualizarBotonAlertas(d) {
  const b = document.getElementById('b-alertas'); if (!b) return;
  const altas = alertasAltas(d.alertas);
  b.classList.toggle('con-altas', !!altas);
  const n = b.querySelector('.alertas-n');
  n.textContent = d.alertas.length; n.classList.toggle('alta', !!altas);
  n.setAttribute('aria-label', `${d.alertas.length} alerta${d.alertas.length === 1 ? '' : 's'}${altas ? `, ${altas} alta${altas === 1 ? '' : 's'}` : ''}`);
}

/** Visor del PDF del plan aprobado (iframe del mismo origen; si el navegador no lo muestra, se ofrece abrirlo aparte). */
function verPlanPdf(d) {
  const url = `/api/planes/${d.plan.plan_id}/pdf`;
  modal({
    titulo: `Plan aprobado · ${d.plan.nombre}`, ancho: 1100, botones: [],
    contenido: `<iframe src="${url}#navpanes=0&zoom=100" title="Plan de trabajo aprobado (PDF)" style="width:100%;height:72vh;border:1px solid var(--borde);border-radius:8px;background:var(--superficie-2)"></iframe>
      <div class="mut2">Si el visor no se muestra, <a href="${url}" target="_blank" rel="noopener">abra el PDF en una pestaña nueva</a>.</div>`,
  });
}

/** Adjunta (o reemplaza) el PDF del plan aprobado; el motivo queda en la bitácora. */
async function adjuntarPlanPdf(d, archivo) {
  if (archivo.type !== 'application/pdf' && !/\.pdf$/i.test(archivo.name)) { aviso('Seleccione un archivo PDF', 'error'); return; }
  if (archivo.size > 15 * 1024 * 1024) { aviso('El PDF supera el máximo de 15 MB', 'error'); return; }
  const motivo = await pedirTexto(d.plan_pdf?.existe ? 'Reemplazar el PDF del plan' : 'Adjuntar el PDF del plan', `Se adjuntará «${archivo.name}» al plan «${d.plan.nombre}». La versión anterior, si existe, se conserva.`, 'Ej.: Plan aprobado con la conformidad de la OTI del 05/11/2026');
  if (!motivo) return;
  try {
    const r = await fetch(`/api/planes/${d.plan.plan_id}/pdf`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Motivo': encodeURIComponent(motivo) }, body: archivo, credentials: 'same-origin' });
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(datos.error || `Error ${r.status}`);
    aviso('PDF del plan guardado', 'exito'); window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

/** Línea base (entregables del proyecto anterior asignados) en ventana emergente. */
function verLineaBase(d) {
  modal({
    titulo: 'Línea base (entregables asignados)', ancho: 1100, botones: [],
    contenido: `<div class="tabla-env" style="max-height:70vh;overflow:auto"><table>
      <thead><tr><th>EDT</th><th>Entregable</th><th>Fin LB</th><th class="d">Avance al corte LB</th><th>Cobertura</th><th>Situación</th></tr></thead>
      <tbody>${d.linea_base.map((e) => `<tr><td class="num">${esc(e.edt)}</td><td class="desc">${esc(e.nombre)}${e.actividades.length ? `<small>Actividades: ${e.actividades.map(esc).join(', ')}</small>` : ''}</td><td class="num">${ff(e.fin_lb)}</td><td class="d num">${pct(e.avance_corte)}</td><td>${badge(e.cobertura)}</td><td class="mut2">${esc(e.situacion || '')}${e.situacion_oti ? `<br><b>OTI:</b> ${esc(e.situacion_oti)}` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="vacio">Sin entregables</td></tr>'}</tbody></table></div>`,
  });
}

async function editarActividad(a, d, editor) {
  const nueva = !a;
  a = a || { numero: '', descripcion: '', producto: '', edt_ref: '', clasificacion: 'ALINEADA', inicio_plan: d.corte, fin_plan: d.corte, avance: 0, estado: 'PENDIENTE', es_hito: 0, predecesoras: [] };
  const otras = d.actividades.filter((x) => x.actividad_id !== a.actividad_id && !x.es_resumen && x.estado !== 'ANULADA');
  const preds = new Map((a.predecesoras || []).map((p) => [p.predecesora_id, p.desfase_dias]));
  // en los planes formulados por hitos las actividades ya van una tras otra: no se muestran ni se cambian las predecesoras
  const sinPredecesoras = d.actividades.some((x) => x.hito_numero !== null && x.hito_numero !== undefined);
  const prof = esProfesional(); // solo puede cambiar el avance
  const conf = a.cierre_conformidad; // su entregable tiene conformidad: nadie la modifica
  const bloqueada = !!conf || (prof && a.cierre_entregable === 'REGULARIZACION'); // regularización: su entregable ya estaba presentado al aprobarse el plan
  if (bloqueada) editor = false;
  const dis = editor ? '' : 'disabled';
  const disAvance = (editor || prof) && !bloqueada && !(a.subactividades || []).length ? '' : 'disabled'; // con subactividades el avance sale de ellas
  const r = await modal({
    titulo: nueva ? 'Agregar actividad al plan' : `Actividad ${a.numero}`,
    ancho: 820,
    contenido: `<div class="form">
      ${conf ? `<div class="alerta ancho"><span class="badge b-verde">Concluida</span><div class="d">El equipo dio la conformidad al Entregable ${conf.numero}${conf.fecha ? ` el ${ff(conf.fecha)}` : ''}${conf.ref ? ` (${esc(conf.ref)})` : ''}: esta actividad quedó concluida y ya no se modifica.</div></div>` : a.cierre_entregable ? `<div class="alerta ancho"><span class="badge b-verde">Concluida</span><div class="d">${a.cierre_entregable === 'REGULARIZACION' ? `Quedó concluida porque el Entregable ${a.hito_numero ?? ''} ya estaba presentado cuando se aprobó el plan (regularización)${prof ? ': no se puede modificar' : ''}.` : `Quedó concluida al presentarse el Entregable ${a.hito_numero ?? ''}.`}</div></div>` : ''}
      <div class="campo"><label>N.°</label><input name="numero" value="${esc(a.numero)}" ${dis}></div>
      ${d.con_linea_base ? `<div class="campo"><label>Clasificación</label><select name="clasificacion" ${dis}>${opciones(CLASIF.map((s) => [s, ETIQ[s][0]]), a.clasificacion)}</select></div>` : ''}
      ${d.con_linea_base ? `<div class="campo"><label>Entregable de línea base</label><select name="entregable_id" ${dis}><option value="">— Ninguno —</option>${opciones(d.linea_base.map((e) => [e.entregable_id, `${e.edt} ${e.nombre.slice(0, 60)}`]), a.entregable_id)}</select></div>` : ''}
      <div class="campo ancho"><label>Descripción</label><textarea name="descripcion" ${dis}>${esc(a.descripcion)}</textarea></div>
      <div class="campo"><label>Producto / evidencia esperada</label><input name="producto" value="${esc(a.producto || '')}" ${dis}></div>
      <div class="campo"><label>Referencia EDT</label><input name="edt_ref" value="${esc(a.edt_ref || '')}" ${dis}></div>
      ${d.con_linea_base ? `<div class="campo"><label>Acta de control de cambios</label><select name="control_cambio_id" ${dis}><option value="">— Ninguna —</option>${opciones(d.controles_cambio.map((x) => [x.control_cambio_id, `${x.titulo.slice(0, 50)} (${x.estado})`]), a.control_cambio_id)}</select></div>` : ''}
      <div class="campo"><label>Inicio planificado</label><input type="date" name="inicio_plan" value="${esc(a.inicio_plan)}" ${dis}></div>
      <div class="campo"><label>Fin planificado</label><input type="date" name="fin_plan" value="${esc(a.fin_plan)}" ${dis}></div>
      <div class="campo"><label>Hito / entregable</label><select name="es_hito" ${dis}>${opciones([[0, 'No'], [1, 'Sí']], a.es_hito ? 1 : 0)}</select></div>
      ${nueva ? '' : `
      <div class="campo"><label>Inicio real</label><input type="date" name="inicio_real" value="${esc(a.inicio_real || '')}" ${dis}></div>
      <div class="campo"><label>Fin real</label><input type="date" name="fin_real" value="${esc(a.fin_real || '')}" ${dis}></div>
      <div class="campo"><label>Avance %</label><input type="number" min="0" max="100" name="avance" value="${Number(a.avance)}" ${disAvance}></div>
      <div class="campo"><label>Estado</label><select name="estado" ${dis}>${opciones(ESTADOS.map((s) => [s, ETIQ[s][0]]), a.estado)}</select></div>
      <div class="campo"><label>Fecha de revisión OTI</label><input type="date" name="fecha_revision" value="${esc(a.fecha_revision || '')}" ${dis}></div>
      <div class="campo ancho"><label>Evidencia verificada</label><input name="evidencia" value="${esc(a.evidencia || '')}" placeholder="Ej.: Acta de presentación del 12/11; merge request !245" ${dis}></div>
      <div class="campo ancho"><label>Observación OTI</label><textarea name="observacion" ${dis}>${esc(a.observacion || '')}</textarea></div>`}
      ${sinPredecesoras ? '' : `
      <div class="campo ancho"><label>Predecesoras (fin → inicio) y desfase en días (negativo = solapamiento)</label>
        <div style="max-height:180px;overflow:auto;border:1px solid var(--borde);border-radius:8px;padding:6px 10px">${otras.map((o) => `<div style="display:flex;gap:8px;align-items:center;padding:2px 0">
          <input type="checkbox" data-pred="${o.actividad_id}" ${preds.has(o.actividad_id) ? 'checked' : ''} ${dis}>
          <span style="flex:1" class="mut">${esc(o.numero)} · ${esc(o.descripcion.slice(0, 80))} <span class="mut2">(fin ${ff(o.fin_plan)})</span></span>
          <input type="number" class="en-linea" data-desfase="${o.actividad_id}" value="${preds.get(o.actividad_id) ?? 0}" ${dis}></div>`).join('') || '<span class="mut2">No hay otras actividades</span>'}</div></div>`}
      ${editor ? '<div class="campo ancho"><label>Motivo del cambio (obligatorio si cambia las fechas del plan)</label><input name="motivo" placeholder="Ej.: Reprogramación aprobada en reunión de seguimiento del 05/11"></div>' : ''}
    </div>`,
    botones: bloqueada ? [...(prof ? [] : [{ texto: 'Historial', valor: 'historial' }]), { texto: 'Cerrar', valor: null }] : prof ? [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar avance', clase: 'prim', valor: 'avance' }] : editor ? [
      ...(nueva ? [] : [{ texto: 'Historial', valor: 'historial' }, { texto: 'Anular', clase: 'peligro', valor: 'anular' }]),
      { texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'guardar' },
    ] : [{ texto: 'Historial', valor: 'historial' }, { texto: 'Cerrar', valor: null }],
  });
  if (!r.valor) return;
  if (r.valor === 'historial') return verHistorial('actividad', a.actividad_id, `Historial de la actividad ${a.numero}`);
  if (r.valor === 'avance') { // Profesional: solo el avance; el servidor rechaza cualquier otro campo
    try {
      await api('PATCH', `/actividades/${a.actividad_id}`, { avance: Number(r.datos.avance), revision: a.revision });
      aviso('Avance guardado · pronóstico recalculado', 'exito'); window.sgfRefrescar();
    } catch (err) { fallo(err); if (err.estado === 409) window.sgfRefrescar(); }
    return;
  }
  try {
    if (r.valor === 'anular') {
      await enviarConMotivo('POST', `/actividades/${a.actividad_id}/anular`, { motivo: r.datos.motivo }, 'Motivo de la anulación');
      aviso('Actividad anulada', 'exito'); window.sgfRefrescar(); return;
    }
    const datos = { ...r.datos };
    const motivo = datos.motivo; delete datos.motivo;
    const predecesoras = [...r.form.querySelectorAll('[data-pred]')].filter((x) => x.checked).map((x) => ({ predecesora_id: Number(x.dataset.pred), desfase_dias: Number(r.form.querySelector(`[data-desfase="${x.dataset.pred}"]`).value) || 0 }));
    if (nueva) {
      await api('POST', `/planes/${d.plan.plan_id}/actividades`, { ...datos, predecesoras, motivo });
    } else {
      datos.es_hito = Number(datos.es_hito); if (datos.avance !== null) datos.avance = Number(datos.avance);
      await enviarConMotivo('PATCH', `/actividades/${a.actividad_id}`, { ...datos, revision: a.revision, motivo });
      const antes = JSON.stringify([...preds.entries()].sort());
      const despues = JSON.stringify(predecesoras.map((p) => [p.predecesora_id, p.desfase_dias]).sort());
      if (!sinPredecesoras && antes !== despues) await api('PUT', `/actividades/${a.actividad_id}/predecesoras`, { predecesoras, motivo });
    }
    aviso('Guardado · pronóstico recalculado', 'exito');
    window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

/** Resumen de la cobertura entre adendas: días sin cobertura (rojo) e inconsistencias por superposición. */
function coberturaAdendas(c) {
  if (!c || !c.tramos.length) return '';
  const rojo = (t) => `<div class="mut" style="color:var(--rojo)">▲ ${t}</div>`;
  const lineas = [
    ...c.brechas.map((t) => rojo(`${t.dias} día(s) sin cobertura entre la Adenda ${String(t.anterior).padStart(2, '0')} y la ${String(t.siguiente).padStart(2, '0')} (${ff(t.desde)} – ${ff(t.hasta)})`)),
    ...c.superposiciones.map((t) => `<div class="mut" style="color:var(--ambar)">● Inconsistencia: las Adendas ${String(t.anterior).padStart(2, '0')} y ${String(t.siguiente).padStart(2, '0')} se superponen ${t.dias} día(s) (${ff(t.desde)} – ${ff(t.hasta)})</div>`),
  ];
  return `<div>${lineas.join('') || '<div class="mut2">Vigencias contiguas: sin días sin cobertura entre adendas.</div>'}</div>`;
}

export async function editarAdenda(a, d, editor) {
  const nueva = !a;
  const ultima = d.adendas[d.adendas.length - 1];
  a = a || { numero: ultima ? ultima.numero + 1 : 1, estado: 'EN_TRAMITE', fecha_inicio: ultima ? new Date((dia(ultima.fecha_fin) + 1) * 86400000).toISOString().slice(0, 10) : d.corte, fecha_fin: '', expediente: d.contrato && d.contrato.expediente };
  const dis = editor ? '' : 'disabled';
  // una sola acción para registrar la adenda: primero su documento (PDF), que se analiza al adjuntarlo y completa los
  // campos; lo que no se pudo leer queda resaltado para ingresarlo a mano. El PDF queda guardado con la adenda.
  const conDoc = nueva && editor;
  const promesa = modal({
    titulo: nueva ? 'Registrar adenda' : `Adenda N.° ${String(a.numero).padStart(2, '0')}`, ancho: conDoc ? 760 : undefined,
    contenido: `<div class="form">
      ${conDoc ? `<div class="campo ancho"><b>1. Documento de la adenda</b> <span class="mut2">(PDF, hasta 15 MB; se analiza al adjuntarlo y completa los campos)</span></div>
      <div class="campo ancho"><input type="file" name="__doc" accept="application/pdf,.pdf"><div id="ad-lectura" class="mut2" style="margin-top:6px">Lo que no se pueda leer del documento se ingresa a mano. Si aún no tiene el documento (adenda anunciada o en trámite), complete los datos y adjúntelo después.</div></div>
      <div class="campo ancho"><b>2. Datos de la adenda</b> <span class="mut2">(revise lo leído y complete lo que falte)</span></div>` : ''}
      <div class="campo"><label>N.° de adenda</label><input type="number" name="numero" value="${esc(a.numero)}" ${dis}></div>
      <div class="campo"><label>Estado</label><select name="estado" ${dis}>${opciones([['ANUNCIADA', 'Anunciada (sin documento)'], ['EN_TRAMITE', 'En trámite'], ['FIRMADA', 'Firmada'], ['CONCLUIDA', 'Concluida'], ['ANULADA', 'Anulada']], a.estado)}</select></div>
      <div class="campo"><label>Inicio</label><input type="date" name="fecha_inicio" value="${esc(a.fecha_inicio || '')}" ${dis}></div>
      <div class="campo"><label>Fin${nueva ? ' (si lo deja vacío: inicio + plazo otorgado − 1)' : ''}</label><input type="date" name="fecha_fin" value="${esc(a.fecha_fin || '')}" ${dis}></div>
      <div class="campo"><label>Fecha de suscripción</label><input type="date" name="fecha_suscripcion" value="${esc(a.fecha_suscripcion || '')}" ${dis}></div>
      <div class="campo"><label>Plazo otorgado (días)</label><input type="number" min="1" name="plazo_dias" value="${esc(a.plazo_dias ?? '')}" ${dis}></div>
      <div class="campo"><label>Plazo solicitado (días)</label><input type="number" min="1" name="plazo_solicitado_dias" value="${esc(a.plazo_solicitado_dias ?? '')}" ${dis}></div>
      <div class="campo"><label>Expediente</label><input name="expediente" value="${esc(a.expediente || '')}" ${dis}></div>
      <div class="campo ancho"><label>Documento (obligatorio si está firmada)</label><input name="documento_ref" value="${esc(a.documento_ref || '')}" placeholder="Adenda N.° 04 al Contrato N.° 039-2026-MIDAGRI-SERFOR-PKFW" ${dis}></div>
      <div class="campo ancho"><label>Observación</label><textarea name="observacion" ${dis}>${esc(a.observacion || '')}</textarea></div>
      ${editor ? '<div class="campo ancho"><label>Motivo / sustento del registro</label><input name="motivo" placeholder="Ej.: Correo de BPS del 05/11 con la adenda suscrita"></div>' : ''}</div>`,
    botones: editor ? [...(nueva ? [] : [{ texto: 'Historial', valor: 'historial' }]), { texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }] : [{ texto: 'Historial', valor: 'historial' }, { texto: 'Cerrar', valor: null }],
  });
  let lectura = null;
  if (conDoc) {
    const form = [...document.querySelectorAll('.velo form')].pop();
    lectura = enlazarLecturaDocumento({
      form, archivo: form.elements.__doc, estado: form.querySelector('#ad-lectura'), rotulo: 'el documento de la adenda',
      ruta: `/consultores/${d.consultor.consultor_id}/adendas/leer-documento`, excluir: ['motivo', 'plazo_solicitado_dias'],
      campos: [['adenda_numero', 'numero', 'N.° de adenda'], ['fecha_inicio', 'fecha_inicio', 'Inicio'], ['fecha_fin', 'fecha_fin', 'Fin'], ['fecha_suscripcion', 'fecha_suscripcion', 'Fecha de suscripción'],
        ['plazo_dias', 'plazo_dias', 'Plazo otorgado'], ['expediente', 'expediente', 'Expediente'], ['documento_ref', 'documento_ref', 'Documento']],
      // con el documento suscrito, la adenda se propone FIRMADA si el usuario no eligió otro estado
      alLeer: (r, marcar) => { const est = form.elements.estado; if (r.origen && r.fecha_suscripcion && !est.dataset.tocado) { est.value = 'FIRMADA'; marcar(est); } },
    });
  }
  const r = await promesa;
  if (r.valor === 'historial') return verHistorial('adenda', a.adenda_id, `Historial de la Adenda N.° ${a.numero}`);
  if (r.valor !== 'ok') return;
  try {
    const datos = { ...r.datos, numero: Number(r.datos.numero) }; delete datos.__doc;
    const archivo = lectura ? lectura.archivo() : null;
    if (nueva) {
      const n = await api('POST', '/adendas', { ...datos, contrato_id: d.contrato.contrato_id });
      if (archivo && n && n.adenda_id) {
        try { await subirPdfAdenda(n.adenda_id, archivo, datos.motivo || `Documento de la Adenda N.° ${String(datos.numero).padStart(2, '0')} adjuntado al registrarla`); } catch (e) { aviso(`La adenda se registró, pero no se pudo guardar su PDF (${e.message}): cárguelo desde Contratos y adendas`, 'error'); }
      }
    } else await api('PATCH', `/adendas/${a.adenda_id}`, { ...datos, revision: a.revision });
    aviso('Adenda guardada · vigencia recalculada', 'exito'); window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

async function editarPlan(d) {
  const p = d.plan;
  const r = await modal({
    titulo: 'Plan de trabajo',
    contenido: `<div class="form">
      <div class="campo ancho"><label>Nombre</label><input name="nombre" value="${esc(p.nombre)}"></div>
      <div class="campo"><label>Estado</label><select name="estado">${opciones([['POR_REGISTRAR', 'Por registrar'], ['RECIBIDO', 'Recibido'], ['OBSERVADO', 'Observado'], ['APROBADO', 'Aprobado']], p.estado)}</select></div>
      <div class="campo"><label>Versión</label><input name="version_plan" value="${esc(p.version_plan || '')}"></div>
      <div class="campo"><label>Fecha de recepción</label><input type="date" name="fecha_recepcion" value="${esc(p.fecha_recepcion || '')}"></div>
      <div class="campo"><label>Tipo de días para el cálculo</label><select name="tipo_dias">${opciones([['CALENDARIO', 'Calendario'], ['HABILES', 'Hábiles (lun–vie sin feriados)']], p.tipo_dias)}</select></div>
      <div class="campo"><label>Adenda asociada</label><select name="adenda_id">${opciones(d.adendas.map((a) => [a.adenda_id, `N.° ${a.numero} (${a.estado})`]), p.adenda_id)}</select></div>
      <div class="campo ancho"><label>Fuente</label><input name="fuente" value="${esc(p.fuente || '')}"></div>
      <div class="campo ancho"><label>Observación</label><textarea name="observacion">${esc(p.observacion || '')}</textarea></div></div>`,
    botones: [{ texto: 'Historial', valor: 'historial' }, { texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor === 'historial') return verHistorial('plan_trabajo', p.plan_id, 'Historial del plan');
  if (r.valor !== 'ok') return;
  try { await api('PATCH', `/planes/${p.plan_id}`, { ...r.datos, adenda_id: Number(r.datos.adenda_id), revision: p.revision }); aviso('Plan actualizado', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
}

async function editarControlCambio(x, d, editor) {
  const nueva = !x;
  x = x || { titulo: '', estado: 'BORRADOR', fecha: d.corte };
  const dis = editor ? '' : 'disabled';
  const r = await modal({
    titulo: nueva ? 'Registrar acta de control de cambios' : 'Acta de control de cambios',
    contenido: `<div class="form"><div class="campo ancho"><label>Título</label><input name="titulo" value="${esc(x.titulo)}" ${dis}></div>
      <div class="campo"><label>Estado</label><select name="estado" ${dis}>${opciones([['BORRADOR', 'Borrador'], ['APROBADO', 'Aprobado'], ['RECHAZADO', 'Rechazado']], x.estado)}</select></div>
      <div class="campo"><label>Fecha</label><input type="date" name="fecha" value="${esc(x.fecha || '')}" ${dis}></div>
      <div class="campo ancho"><label>Documento</label><input name="documento_ref" value="${esc(x.documento_ref || '')}" ${dis}></div>
      <div class="campo ancho"><label>Observación</label><textarea name="observacion" ${dis}>${esc(x.observacion || '')}</textarea></div></div>`,
    botones: editor ? [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }] : [{ texto: 'Cerrar', valor: null }],
  });
  if (r.valor !== 'ok') return;
  try {
    if (nueva) await api('POST', '/controles-cambio', { ...r.datos, consultor_id: d.consultor.consultor_id });
    else await api('PATCH', `/controles-cambio/${x.control_cambio_id}`, { ...r.datos, revision: x.revision });
    aviso('Acta guardada', 'exito'); window.sgfRefrescar();
  } catch (err) { fallo(err); }
}

async function editarConsultor(d) {
  const c = d.consultor;
  const admin = puede('ADMIN');
  const r = await modal({
    titulo: 'Datos del profesional',
    contenido: `<div class="form">
      <div class="campo ancho"><label>Nombres</label><input name="nombres" value="${esc(c.nombres)}"></div>
      <div class="campo ancho"><label>Perfil / servicio</label><input name="perfil" value="${esc(c.perfil || '')}"></div>
      <div class="campo"><label>Recurso en cronograma</label><input name="recurso_cronograma" value="${esc(c.recurso_cronograma || '')}"></div>
      <div class="campo"><label>Correo institucional</label><input name="correo_institucional" value="${esc(c.correo_institucional || '')}"></div>
      <div class="campo"><label>Estado</label><select name="estado">${opciones([['ACTIVO', 'Activo'], ['NO_RENOVADO', 'No renovado'], ['CULMINADO', 'Culminado']], c.estado)}</select></div>
      ${admin ? `<div class="campo"><label>DNI (reservado)</label><input name="dni" value="${esc(c.dni || '')}"></div>
      <div class="campo"><label>Teléfono (reservado)</label><input name="telefono" value="${esc(c.telefono || '')}"></div>
      <div class="campo"><label>Correo personal (reservado)</label><input name="correo_personal" value="${esc(c.correo_personal || '')}"></div>
      <p class="mut2 ancho" style="margin:0">Datos personales visibles solo para administradores y nunca enviados al asistente de IA (Ley N.° 29733).</p>` : ''}
      <div class="campo ancho"><label>Observación</label><textarea name="observacion">${esc(c.observacion || '')}</textarea></div></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor !== 'ok') return;
  try { await api('PATCH', `/consultores/${c.consultor_id}`, { ...r.datos, revision: c.revision }); aviso('Datos actualizados', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
}

export async function verHistorial(entidad, id, tituloModal) {
  try {
    const h = await api('GET', `/historial/${entidad}/${id}`);
    const ocultar = new Set(['revision', 'valido_desde', 'valido_hasta', 'modificado_por', 'activo']);
    const filas = h.map((f, i) => {
      const prev = h[i - 1];
      const cambios = prev ? Object.keys(f).filter((k2) => !ocultar.has(k2) && String(f[k2] ?? '') !== String(prev[k2] ?? '')) : [];
      return `<tr><td class="num">${fh(f.valido_desde || '')}</td><td>${esc(f.modificado_por || '—')}</td><td class="diff">${i === 0 ? 'Versión inicial' : cambios.map((k2) => `${esc(k2)}: <del>${esc(prev[k2] ?? '∅')}</del> → <ins>${esc(f[k2] ?? '∅')}</ins>`).join('<br>')}</td></tr>`;
    });
    await modal({ titulo: tituloModal, ancho: 820, contenido: `<p class="mut2" style="margin:0">Fuente: historial de la tabla temporal (cada versión guardada).</p><table><thead><tr><th>Desde</th><th>Usuario</th><th>Cambios respecto a la versión anterior</th></tr></thead><tbody>${filas.reverse().join('')}</tbody></table>` });
  } catch (err) { fallo(err); }
}
