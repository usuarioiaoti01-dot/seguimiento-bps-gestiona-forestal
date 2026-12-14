import { api, esc, ff, pct, titulo, badge, puedeProyecto, puede, aviso, fallo, modal, estado, accionesCabecera, opciones } from '../util.js';
import { asignarLineaBase, cargarLineaBase } from './proyecto-continuo.js';
import { cargarProyectos } from './proyectos.js';
import { SIT, ORDEN_SIT, GRUPOS_SIT, sitDe, estiloSit, insigniaSit, insigniaTipo, implica, barraSit, contarSit, porRequerimiento, listaTareas } from './linea-base-comun.js';

// Línea base del proyecto en pantalla. En GF2026, los entregables del cronograma MS Project v3. En un proyecto continuo
// (db/23), los REQUERIMIENTOS del proyecto anterior con su estado (concluido, pendiente por completar, no completado),
// lo realizado y lo pendiente: se asignan a cada profesional al incorporarse y su plan los cubre con actividades.
export async function vistaLineaBase(el) {
  const lb = await api('GET', '/linea-base');
  // al entrar directo a la ruta, la lista de proyectos puede no haberse leído aún
  if (estado.proyecto_id && !(estado.proyectos || []).some((p) => p.proyecto_id === estado.proyecto_id)) await cargarProyectos();
  const proy = (estado.proyectos || []).find((p) => p.proyecto_id === estado.proyecto_id) || null;
  const gf = !proy || proy.codigo === 'GF2026';
  const continuo = proy && !gf && Number(proy.con_linea_base) === 1;
  if (continuo) return vistaContinuo(el, lb, proy);
  titulo('Línea base 2026', 'Entregables del cronograma Gestiona Forestal 2026 v3 (corte 17/08/2026) y su cobertura por los planes vigentes');
  accionesCabecera('');
  const n = (c) => lb.filter((x) => x.cobertura === c).length;
  el.innerHTML = `
  <div class="kpis">
    <div class="tarjeta kpi"><div class="v num">${lb.length}</div><div class="e">Entregables en línea base</div></div>
    <div class="tarjeta kpi verde"><div class="v num">${n('CONCLUIDO')}</div><div class="e">Concluidos al corte de la línea base</div></div>
    <div class="tarjeta kpi"><div class="v num">${n('CUBIERTO')}</div><div class="e">Pendientes cubiertos por un plan</div></div>
    <div class="tarjeta kpi rojo"><div class="v num">${n('NO_CUBIERTO')}</div><div class="e">Pendientes sin actividad en ningún plan</div></div>
  </div>
  <div class="tarjeta"><div class="cab"><h2>Entregables</h2><div class="filtros">
    <select id="f-cob"><option value="">Toda cobertura</option><option value="NO_CUBIERTO">No cubierto</option><option value="CUBIERTO">Cubierto</option><option value="CONCLUIDO">Concluido</option></select>
    <select id="f-cla"><option value="">Todos los profesionales</option>${[...new Set(lb.map((x) => x.clave).filter(Boolean))].map((c) => `<option>${esc(c)}</option>`).join('')}</select></div></div>
    <div class="cuerpo sin tabla-env"><table><thead><tr><th>EDT</th><th>Profesional</th><th>Entregable</th><th>Inicio LB</th><th>Fin LB</th><th class="d">Avance LB</th><th>Cobertura</th><th>Actividades del plan</th><th>Situación</th><th></th></tr></thead><tbody id="cuerpo"></tbody></table></div></div>`;
  const pintar = () => {
    const cob = el.querySelector('#f-cob').value; const cla = el.querySelector('#f-cla').value;
    el.querySelector('#cuerpo').innerHTML = lb.filter((x) => (!cob || x.cobertura === cob) && (!cla || x.clave === cla)).map((x) => `<tr>
      <td class="num">${esc(x.edt)}</td><td>${x.consultor_id ? `<a href="#/consultor/${x.consultor_id}">${esc(x.clave)}</a>` : '<span class="mut2">Sin asignar</span>'}</td><td class="desc">${esc(x.nombre)}</td>
      <td class="num">${ff(x.inicio_lb)}</td><td class="num">${ff(x.fin_lb)}</td><td class="d num">${pct(x.avance_corte)}</td><td>${badge(x.cobertura)}</td>
      <td class="mut2">${x.actividades.map((a) => esc(a.numero)).join(', ') || '—'}</td>
      <td class="mut2 desc">${esc(x.situacion || '')}${x.situacion_oti ? `<br><b>OTI:</b> ${esc(x.situacion_oti)}` : ''}</td>
      <td>${puede('ADMIN') ? `<button class="btn peq" data-lb="${x.entregable_id}">Anotar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="10" class="vacio">Sin resultados</td></tr>';
    el.querySelectorAll('[data-lb]').forEach((b) => { b.onclick = () => anotar(lb.find((x) => x.entregable_id === Number(b.dataset.lb))); });
  };
  el.querySelector('#f-cob').onchange = pintar;
  el.querySelector('#f-cla').onchange = pintar;
  pintar();
}

const T11 = 'font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted)';
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const personas = (e) => String(e.responsable || '').split(/\s*,\s*/).filter(Boolean);
// categorías de la revisión de consistencia (hallazgos del lector)
const CATEGORIAS = [
  ['Estado y avance no coinciden', /con \d+ %|pero con estado/],
  ['Filas sin código en la matriz', /Sin código/],
  ['Una fila con varios requerimientos', /varios requerimientos/],
  ['Sin porcentaje o sin estado', /Sin porcentaje|Sin estado|sin estado|como texto|Sin responsable/],
  ['Responsables por precisar', /responsable|Nombre|no figura/],
];
const tarjeta = 'background:var(--surface);border:1px solid var(--line-strong);border-radius:12px';

/**
 * Proyecto continuo (diseño «Main»): banda ejecutiva → «Cómo se usa» → distribución por situación (filtra) → pestañas
 * Por requerimiento, Por profesional y Revisión de consistencia.
 */
async function vistaContinuo(el, lb, proy) {
  titulo('Línea base', 'Lo que dejó el proyecto anterior: guía la asignación de cada profesional y el control de su plan de trabajo');
  const escribe = puedeProyecto(proy.proyecto_id);
  // db/26: la línea base la registra y la corrige solo el Director OTI (se toma de las registradas); el equipo la asigna
  const director = puede('ADMIN');
  accionesCabecera(`${director ? `<button class="btn contorno" id="b-cargar-lb" type="button">${lb.length ? 'Tomar más de la línea base registrada' : 'Tomar de la línea base registrada'}</button>` : ''}${escribe && lb.length ? '<button class="btn prim" id="b-asignar-lb" type="button">Asignar actividades</button>' : ''}`);
  let profesionales = [];
  try { profesionales = await api('GET', `/proyectos/${proy.proyecto_id}/profesionales`); } catch { profesionales = []; }
  const st = { tab: 'req', sit: null, grupo: null, abiertos: new Set(), resaltar: new Set() };
  // Tras «Separar», las actividades resultantes ya no tienen hallazgos y salen de «Revisión de consistencia»: la vista
  // abre su requerimiento en «Por requerimiento» y las resalta para que se vea el resultado
  try {
    const r = JSON.parse(sessionStorage.getItem('lb_resaltar') || 'null');
    sessionStorage.removeItem('lb_resaltar');
    if (r && Array.isArray(r.edts) && r.edts.length) {
      st.tab = 'req'; st.resaltar = new Set(r.edts);
      porRequerimiento(lb).forEach((q, k) => { if (q.acts.some((e) => st.resaltar.has(e.edt))) st.abiertos.add(k); });
    }
  } catch { /* sin resaltado */ }
  const pasa = (e) => (st.sit ? sitDe(e) === st.sit : st.grupo ? SIT[sitDe(e)].g === st.grupo : true);

  const banda = () => {
    if (!lb.length) return `<div class="alerta"><div class="t">El proyecto aún no tiene línea base</div><div class="d">${director ? 'Use «Tomar de la línea base registrada»: elija lo que corresponde a este proyecto (el asistente lo propone). Si aún no la registró, hágalo en el menú «Líneas base».' : 'El Director OTI la toma de las líneas base registradas.'}</div></div>`;
    const c = contarSit(lb);
    const prom = Math.round(lb.reduce((s, e) => s + Number(e.avance_corte || 0), 0) / lb.length);
    const resp = new Set(lb.flatMap(personas)).size;
    const reqs = porRequerimiento(lb).length;
    const filasDepurar = lb.filter((e) => (e.hallazgos || []).length).length;
    const nHall = lb.reduce((s, e) => s + (e.hallazgos || []).length, 0);
    const fuente = lb[0].fuente || 'Documento de línea base';
    const corte = lb.find((e) => e.fecha_corte_lb) ? ff(lb.find((e) => e.fecha_corte_lb).fecha_corte_lb) : null;
    const celda = (g, titulo, num, sub) => `<button type="button" data-grupo="${g}" style="text-align:left;background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0"><span style="display:block;font-size:13px;color:var(--on-inst-muted)">${titulo}</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${num}</span><span style="font-size:12px;color:var(--on-inst-muted)">${sub}</span></button>`;
    return `<section aria-label="Resumen de la línea base" style="background:var(--sidebar-inst);border-radius:12px;padding:18px 24px;color:var(--on-inst);display:flex;flex-direction:column;gap:16px">
      <div style="display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between;padding-bottom:14px;border-bottom:1px solid var(--sidebar-inst-line)">
        <div style="display:flex;flex-direction:column;gap:2px;min-width:0"><span style="${T11};color:var(--on-inst-muted)">Documento de línea base${corte ? ` · corte ${corte}` : ''}</span><span style="font-weight:650;font-size:15px;overflow-wrap:anywhere">${esc(fuente)}</span></div>
        <span style="font-size:13px;color:var(--on-inst-muted)">${plural(reqs, 'requerimiento', 'requerimientos')} · ${plural(lb.length, 'actividad', 'actividades')} · ${plural(resp, 'responsable', 'responsables')}</span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:16px">
        <div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">Avance declarado</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${prom} %</span><div style="height:6px;border-radius:4px;background:var(--sidebar-inst-line);margin:6px 0 4px;overflow:hidden"><div style="height:6px;width:${prom}%;background:var(--on-inst-progress)"></div></div><span style="font-size:12px;color:var(--on-inst-muted)">Promedio de las ${lb.length} actividades</span></div>
        ${celda('T', 'Lo trabajado', `${c.CONCLUIDO + c.POR_CONFORMIDAD} <span style="font-size:15px;font-weight:600;color:var(--on-inst-muted)">de ${lb.length}</span>`, `${c.CONCLUIDO} validadas · ${c.POR_CONFORMIDAD} esperan conformidad`)}
        ${celda('P', 'Pendiente por completar', c.EN_DESARROLLO + c.OBSERVADO, `${c.EN_DESARROLLO} en desarrollo · ${c.OBSERVADO} con observaciones`)}
        ${celda('N', 'No se llegó a completar', c.TRASLADADO + c.BLOQUEADO + c.POR_INICIAR, `${c.TRASLADADO} pasan al nuevo periodo · ${c.BLOQUEADO} bloqueadas · ${c.POR_INICIAR} sin iniciar`)}
      </div>
      ${filasDepurar ? `<button type="button" id="b-ver-cons" style="display:flex;gap:10px;align-items:center;text-align:left;background:var(--warn-fill);border:0;border-radius:8px;padding:10px 14px;color:var(--warn-ink);font:inherit;font-size:13px;cursor:pointer"><span aria-hidden="true" style="font-weight:700">▲</span><span><b>${plural(filasDepurar, 'fila por depurar', 'filas por depurar')}</b> (${plural(nHall, 'hallazgo', 'hallazgos')}: estados que no coinciden con el avance, filas sin código, varios responsables). Conviene depurarlas antes de asignar. <u>Revisar consistencia</u></span></button>` : ''}
    </section>`;
  };

  const comoSeUsa = () => {
    const paso = (n, t, d) => `<div style="display:flex;gap:12px"><span style="flex:none;width:30px;height:30px;border-radius:999px;background:var(--brand-soft);color:var(--brand-ink);font-weight:700;font-size:13px;display:flex;align-items:center;justify-content:center">${n}</span><div><b style="display:block;font-size:13px">${t}</b><span class="mut2" style="font-size:12px;line-height:16px">${d}</span></div></div>`;
    const sol = (t, s) => `<span style="padding:5px 10px;border-radius:6px;background:var(--${s ? 'sidebar-inst' : 'brand'});color:var(--on-inst);font-weight:600">${t}</span>`;
    const pun = (t) => `<span style="padding:5px 10px;border-radius:6px;border:1px dashed var(--progress);color:var(--brand-ink);font-weight:600">${t}</span>`;
    return `<section aria-labelledby="t-como" style="${tarjeta};padding:16px 20px;display:flex;flex-direction:column;gap:14px">
      <h2 id="t-como" style="margin:0;font-size:16px;line-height:22px">Cómo se usa la línea base</h2>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:16px">
        ${paso(1, 'Se toma y se depura', 'El Director OTI toma lo que corresponde de la línea base registrada (el proyecto trabaja sobre su copia) y corrige las filas inconsistentes.')}
        ${paso(2, 'Se asigna al incorporarse', 'Cada actividad pasa al profesional que la continúa. Se sugieren las de su nombre en el documento.')}
        ${paso(3, 'Se coteja con su plan', 'Lo pendiente debe tener actividad y acciones en el plan; lo que el plan agrega sin base requiere control de cambios.')}
      </div>
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px 14px;border-radius:8px;background:var(--surface-page);font-size:12px;line-height:16px">
        <span style="${T11};margin-right:4px">Jerarquía</span>${sol('Requerimiento', true)}<span aria-hidden="true">→</span>${sol('Actividad de la línea base', false)}<span aria-hidden="true">→</span>${pun('Actividad del plan')}<span aria-hidden="true">→</span>${pun('Subactividad')}<span aria-hidden="true">→</span>${pun('Acción')}
        <span class="mut2" style="flex:1 1 220px">Lo sólido viene del documento; lo punteado lo define cada profesional en su plan de trabajo.</span></div></section>`;
  };

  const distribucion = () => {
    if (!lb.length) return '';
    const c = contarSit(lb);
    return `<section aria-labelledby="t-dist" style="${tarjeta};padding:16px 20px;display:flex;flex-direction:column;gap:14px">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;align-items:baseline"><h2 id="t-dist" style="margin:0;font-size:16px;line-height:22px">¿Qué dejó el proyecto anterior?</h2><span class="mut2" style="font-size:12px">Pulse una situación para filtrar las listas de abajo</span></div>
      ${barraSit(c)}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:12px">
      ${GRUPOS_SIT.map((g) => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:4px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;padding:0 10px 4px"><span style="${T11}">${g.t}</span><span style="font-size:22px;font-weight:700">${ORDEN_SIT.filter((k) => SIT[k].g === g.k).reduce((a, k) => a + c[k], 0)}</span></div>
        <span class="mut2" style="font-size:12px;padding:0 10px 4px">${g.d}</span>
        ${ORDEN_SIT.filter((k) => SIT[k].g === g.k).map((k) => `<button type="button" data-sit="${k}" aria-pressed="${st.sit === k}" style="display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:4px 10px;align-items:start;width:100%;padding:10px 12px;border:1px solid ${st.sit === k ? 'var(--brand)' : 'transparent'};border-radius:8px;background:${st.sit === k ? 'var(--brand-soft)' : 'none'};text-align:left;font:inherit;color:inherit;cursor:pointer">
          <span style="width:12px;height:12px;border-radius:3px;margin-top:3px;background:${SIT[k].dot}"></span><span><b style="display:block;font-size:13px">${SIT[k].l}</b><span class="mut2" style="display:block;font-size:12px;line-height:16px">${SIT[k].imp}</span></span><span style="font-weight:700;font-size:15px">${c[k]}</span></button>`).join('')}
      </div>`).join('')}</div></section>`;
  };

  const porReq = () => {
    const filas = porRequerimiento(lb).map((q, k) => {
      const acts = q.acts.filter(pasa); if (!acts.length) return '';
      const abierto = st.abiertos.has(k) || !!(st.sit || st.grupo);
      const av = Math.round(q.acts.reduce((s, e) => s + Number(e.avance_corte || 0), 0) / q.acts.length);
      const c = contarSit(q.acts);
      return `<button type="button" data-req="${k}" aria-expanded="${abierto}" style="display:grid;grid-template-columns:28px 116px minmax(0,1fr) 110px 150px 250px;gap:12px;align-items:center;width:100%;padding:12px 20px;border:0;border-top:1px solid var(--line);background:none;text-align:left;font:inherit;color:inherit;cursor:pointer">
        <span style="width:24px;height:24px;border-radius:6px;border:1px solid var(--line-strong);display:flex;align-items:center;justify-content:center;font-weight:700;color:var(--brand)">${abierto ? '−' : '+'}</span>
        <span style="font-weight:700;color:var(--sidebar-inst)">${esc(q.codigos)}</span><span style="font-weight:600;line-height:18px">${esc(q.nombre)}</span>
        <span class="mut2" style="font-size:13px">${plural(q.acts.length, 'actividad', 'actividades')}</span>
        <span style="display:flex;align-items:center;gap:8px"><span style="flex:1;height:8px;border-radius:4px;background:var(--bar-fill);overflow:hidden"><span style="display:block;height:8px;width:${av}%;background:var(--progress)"></span></span><span style="font-size:13px;font-weight:600;min-width:38px;text-align:right">${av} %</span></span>
        <span style="display:flex;flex-wrap:wrap;gap:4px">${ORDEN_SIT.filter((s) => c[s]).map((s) => `<span class="badge" style="${estiloSit(s)}">${c[s] > 1 ? `${c[s]} · ` : ''}${esc(SIT[s].l)}</span>`).join('')}</span></button>
        ${abierto ? `<div style="display:grid;grid-template-columns:96px minmax(0,1fr) 150px 170px 70px 200px;gap:12px;padding:8px 20px 6px 176px;background:var(--surface-sunk)"><span style="${T11}">Tipo · código</span><span style="${T11}">Actividad de la línea base</span><span style="${T11}">Responsable</span><span style="${T11}">Estado en el documento</span><span style="${T11}">Avance</span><span style="${T11}">Qué implica para el plan</span></div>
          ${acts.map((e) => `<div ${st.resaltar.has(e.edt) ? 'data-resaltada' : ''} style="display:grid;grid-template-columns:96px minmax(0,1fr) 150px 170px 70px 200px;gap:12px;align-items:start;padding:10px 20px 10px 176px;border-top:1px dashed var(--line);font-size:13px;line-height:18px;background:${st.resaltar.has(e.edt) ? 'var(--today-fill);box-shadow:inset 4px 0 0 var(--today)' : 'var(--surface-sunk)'}">
            <span style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${insigniaTipo(e.tipo)}<span style="font-size:12px;line-height:16px;font-weight:700;color:var(--sidebar-inst)" title="Código del requerimiento · EDT de la actividad">${esc(e.requerimiento_codigo || '—')}<span class="mut2" style="font-weight:500"> · ${esc(e.edt)}</span></span>${st.resaltar.has(e.edt) ? `<span class="badge" style="background:var(--today);color:var(--on-brand);white-space:normal;max-width:100%">${esc(e.edt)} · separada</span>` : ''}</span>
            <span style="display:flex;flex-direction:column;gap:4px"><span>${esc(e.nombre)}</span>${listaTareas(e)}${(e.hallazgos || []).length ? `<span style="font-size:12px;line-height:16px;color:var(--warn-ink)">▲ ${esc(e.hallazgos.join(' · '))}</span>` : ''}${e.consultor_id ? `<span class="mut2" style="font-size:12px">Asignada a ${esc(e.clave)}${e.actividades.length ? ` · plan: ${e.actividades.map((a) => esc(a.numero)).join(', ')}` : ''}</span>` : ''}</span>
            <span>${esc(e.responsable || '—')}</span>
            <span style="display:flex;flex-direction:column;gap:2px"><span style="font-weight:600">${esc(e.estado_desarrollo || '—')}</span><span class="mut2">${esc(e.estado_revision || '—')}</span></span>
            <span style="font-weight:600">${Math.round(Number(e.avance_corte || 0))} %${e.avance_inferido && !['TRASLADADO', 'POR_INICIAR', 'BLOQUEADO'].includes(sitDe(e)) ? '*' : ''}</span>
            <span style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${insigniaSit(sitDe(e))}<span class="mut2" style="font-size:12px;line-height:16px">${esc(implica(e))}</span></span></div>`).join('')}` : ''}`;
    }).join('');
    return `<div style="overflow-x:auto"><div style="min-width:1000px">
      <div aria-hidden="true" style="display:grid;grid-template-columns:28px 116px minmax(0,1fr) 110px 150px 250px;gap:12px;padding:12px 20px;background:var(--surface-sunk)"><span></span><span style="${T11}">Código</span><span style="${T11}">Requerimiento</span><span style="${T11}">Actividades</span><span style="${T11}">Avance</span><span style="${T11}">Situación</span></div>
      ${filas || '<p class="vacio" style="padding:16px 20px">Sin actividades con este filtro.</p>'}</div></div>
      <div class="mut2" style="padding:10px 20px;border-top:1px solid var(--line);font-size:12px">* Avance inferido: el documento no trae porcentaje. «Estado en el documento» muestra «Estado desarrollo» (arriba) y «Estado» (abajo) tal como vienen.</div>`;
  };

  // un profesional del documento ↔ un profesional registrado en el proyecto (por su nombre)
  const registrado = (nombre) => profesionales.find((p) => norm(p.nombres) === norm(nombre) || (norm(p.nombres).includes(norm(nombre)) && norm(nombre).split(' ').length >= 2));
  const porProf = () => {
    const pp = new Map();
    lb.forEach((e) => personas(e).forEach((n) => { if (!pp.has(n)) pp.set(n, []); pp.get(n).push(e); }));
    lb.filter((e) => e.consultor_id && !personas(e).length).forEach((e) => { const n = e.nombres || e.clave; if (!pp.has(n)) pp.set(n, []); pp.get(n).push(e); });
    const tarjetas = [...pp.entries()].sort((a, b) => b[1].length - a[1].length).map(([nombre, todas]) => {
      if (!todas.some(pasa)) return '';
      const c = contarSit(todas); const pend = todas.filter((e) => sitDe(e) !== 'CONCLUIDO');
      const p = registrado(nombre);
      const suyas = p ? lb.filter((e) => e.consultor_id === p.consultor_id) : [];
      const abiertas = suyas.filter((e) => sitDe(e) !== 'CONCLUIDO');
      const cubiertas = abiertas.filter((e) => e.actividades.length).length;
      const inc = !p ? ['Sin incorporar', 'background:var(--neutral-fill);color:var(--ink-muted)'] : !suyas.length ? ['Incorporado · sin asignar', 'background:var(--today-fill);color:var(--today)'] : [`Asignadas ${suyas.length} · ${cubiertas} de ${abiertas.length} cubiertas`, cubiertas === abiertas.length ? 'background:var(--ok-fill);color:var(--ok-ink)' : 'background:var(--warn-fill);color:var(--warn-ink)'];
      const aviso = todas.flatMap((e) => (e.hallazgos || []).filter((h) => /no figura|varias formas/.test(h) && h.includes(nombre)))[0];
      return `<article style="border:1px solid var(--line-strong);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 8px;align-items:flex-start"><div style="flex:1 1 180px;min-width:0"><h3 style="margin:0;font-size:15px;line-height:20px">${esc(nombre)}</h3><span class="mut2" style="font-size:12px">${plural(todas.length, 'actividad', 'actividades')} en la línea base · ${pend.length} por atender en su plan</span></div><span class="badge" style="${inc[1]}">${esc(inc[0])}</span></div>
        ${barraSit(c, 8)}
        <div style="display:flex;flex-wrap:wrap;gap:4px">${ORDEN_SIT.filter((k) => c[k]).map((k) => `<span class="badge" style="${estiloSit(k)}">${c[k]} · ${esc(SIT[k].l)}</span>`).join('')}</div>
        ${aviso ? `<span style="font-size:12px;line-height:16px;color:var(--warn-ink)">▲ ${esc(aviso)}</span>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto">
          ${p && suyas.length ? `<a class="btn peq prim" href="#/proyectos/${proy.proyecto_id}/cotejo/${p.consultor_id}">Ver cotejo con su plan</a>` : ''}
          ${p && escribe ? `<button type="button" class="btn peq" data-asignar="${p.consultor_id}">${suyas.length ? 'Revisar asignación' : 'Asignar'}</button>` : ''}
          ${!p ? '<span class="mut2" style="font-size:12px">Se asigna cuando se incorpore al proyecto</span>' : ''}
        </div></article>`;
    }).join('');
    return `<div style="padding:16px 20px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr));gap:12px">${tarjetas || '<p class="vacio">Sin actividades con este filtro.</p>'}</div>`;
  };

  const consistencia = () => {
    const con = lb.filter((e) => (e.hallazgos || []).length && pasa(e));
    const cat = CATEGORIAS.map(([t, re]) => ({ t, n: lb.reduce((a, e) => a + (e.hallazgos || []).filter((h) => re.test(h)).length, 0) }));
    return `<div style="padding:16px 20px;display:flex;flex-direction:column;gap:14px">
      <p class="mut2" style="margin:0;font-size:13px">La lectura no corrige el documento: señala lo que conviene aclarar antes de asignar. Corrige o separa el Director OTI; cada corrección queda en la bitácora con su motivo y cambia solo la copia de este proyecto.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:10px">${cat.map((k) => `<div style="border:1px solid var(--line);border-radius:10px;padding:12px"><span style="display:block;font-size:22px;font-weight:700;color:var(--warn-ink)">${k.n}</span><span class="mut2" style="font-size:12px;line-height:16px">${k.t}</span></div>`).join('')}</div>
      <div style="overflow-x:auto"><table style="width:100%;min-width:900px;border-collapse:collapse;font-size:13px;line-height:18px">
        <thead><tr style="text-align:left;background:var(--surface-sunk)"><th style="${T11};padding:10px 12px">Actividad</th><th style="${T11};padding:10px 12px">Código</th><th style="${T11};padding:10px 12px">Descripción</th><th style="${T11};padding:10px 12px">Responsable</th><th style="${T11};padding:10px 12px">Hallazgo</th><th style="padding:10px 12px"></th></tr></thead>
        <tbody>${con.map((e) => `<tr style="border-top:1px solid var(--line);vertical-align:top"><td style="padding:10px 12px" class="num">${esc(e.edt)}</td><td style="padding:10px 12px;font-weight:700;color:var(--sidebar-inst)">${esc(e.requerimiento_codigo || '—')}</td><td style="padding:10px 12px">${esc(e.nombre)}</td><td style="padding:10px 12px">${esc(e.responsable || '—')}</td><td style="padding:10px 12px;color:var(--warn-ink)">${esc(e.hallazgos.join(' · '))}</td><td style="padding:10px 12px;white-space:nowrap">${director ? `<span style="display:inline-flex;flex-direction:column;gap:6px"><button type="button" class="btn peq" data-corregir="${e.entregable_id}">Corregir</button>${partesDe(e).length > 1 ? `<button type="button" class="btn peq b-editar" data-separar="${e.entregable_id}" title="Una actividad por requerimiento o por responsable">Separar</button>` : ''}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="vacio">Sin filas por depurar.</td></tr>'}</tbody></table></div></div>`;
  };

  const pintar = () => {
    const filtro = st.sit ? SIT[st.sit].l : st.grupo ? GRUPOS_SIT.find((g) => g.k === st.grupo).t : '';
    const nCons = lb.filter((e) => (e.hallazgos || []).length).length;
    const tab = (k, t, extra = '') => `<button role="tab" type="button" data-tab="${k}" aria-selected="${st.tab === k}" style="min-height:44px;padding:0 16px;border:0;border-bottom:3px solid ${st.tab === k ? 'var(--brand)' : 'transparent'};background:none;font:600 14px inherit;font-family:inherit;color:${st.tab === k ? 'var(--sidebar-inst)' : 'var(--ink-muted)'};cursor:pointer">${t}${extra}</button>`;
    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:20px">
      ${banda()}${comoSeUsa()}${distribucion()}
      ${lb.length ? `<section style="${tarjeta};overflow:hidden">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:0 20px;border-bottom:1px solid var(--line)">
          <div role="tablist" aria-label="Vistas de la línea base" style="display:flex;flex-wrap:wrap">${tab('req', 'Por requerimiento')}${tab('prof', 'Por profesional')}${tab('cons', 'Revisión de consistencia', nCons ? ` <span class="badge" style="background:var(--warn-fill);color:var(--warn-ink);margin-left:4px">${nCons}</span>` : '')}</div>
          ${filtro ? `<div style="display:flex;gap:8px;align-items:center;padding:8px 0"><span class="badge" style="${st.sit ? estiloSit(st.sit) : 'background:var(--brand-soft);color:var(--brand-ink)'}">Filtro: ${esc(filtro)}</span><button type="button" class="btn peq" id="b-quitar-filtro">Quitar filtro</button></div>` : ''}
        </div>
        ${st.tab === 'req' ? porReq() : st.tab === 'prof' ? porProf() : consistencia()}</section>` : ''}</div>`;
    el.querySelectorAll('[data-grupo]').forEach((b) => { b.onclick = () => { st.grupo = b.dataset.grupo; st.sit = null; st.tab = 'req'; pintar(); }; });
    el.querySelectorAll('[data-sit]').forEach((b) => { b.onclick = () => { st.sit = st.sit === b.dataset.sit ? null : b.dataset.sit; st.grupo = null; pintar(); }; });
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { st.tab = b.dataset.tab; pintar(); }; });
    el.querySelectorAll('[data-req]').forEach((b) => { b.onclick = () => { const k = Number(b.dataset.req); if (st.abiertos.has(k)) st.abiertos.delete(k); else st.abiertos.add(k); pintar(); }; });
    const vc = el.querySelector('#b-ver-cons'); if (vc) vc.onclick = () => { st.tab = 'cons'; st.sit = null; st.grupo = null; pintar(); };
    const qf = el.querySelector('#b-quitar-filtro'); if (qf) qf.onclick = () => { st.sit = null; st.grupo = null; pintar(); };
    el.querySelectorAll('[data-asignar]').forEach((b) => { b.onclick = async () => { if (await asignarLineaBase(proy.proyecto_id, lb, profesionales, Number(b.dataset.asignar))) window.sgfRefrescar(); }; });
    el.querySelectorAll('[data-corregir]').forEach((b) => { b.onclick = () => corregirActividad(lb.find((x) => x.entregable_id === Number(b.dataset.corregir))); });
    el.querySelectorAll('[data-separar]').forEach((b) => { b.onclick = () => separarActividad(lb.find((x) => x.entregable_id === Number(b.dataset.separar))); });
    const marcada = el.querySelector('[data-resaltada]'); if (marcada && !st.desplazado) { st.desplazado = true; marcada.scrollIntoView({ block: 'center' }); }
  };
  pintar();
  const bA = document.getElementById('b-asignar-lb');
  if (bA) bA.onclick = async () => { if (await asignarLineaBase(proy.proyecto_id, lb, profesionales.filter((p) => p.estado === 'ACTIVO' || !p.estado))) window.sgfRefrescar(); };
  const bC = document.getElementById('b-cargar-lb');
  if (bC) bC.onclick = async () => { if (await cargarLineaBase(proy)) window.sgfRefrescar(); };
}

/** Partes de una fila con varios códigos («17A y 18», «38/39») o varios responsables («Ana Ruiz, Luis Paz»), emparejados por orden. */
const separarTexto = (s) => String(s || '').split(/\s*(?:,|\/|;|\s+y\s+)\s*/i).map((x) => x.trim()).filter(Boolean);
export function partesDe(e) {
  const cods = separarTexto(e.requerimiento_codigo); const resp = separarTexto(e.responsable);
  const n = Math.max(cods.length, resp.length);
  if (n < 2) return [];
  return Array.from({ length: n }, (_, i) => ({ requerimiento_codigo: cods.length > 1 ? (cods[i] || '') : (e.requerimiento_codigo || ''), responsable: resp.length > 1 ? (resp[i] || '') : (e.responsable || ''), nombre: e.nombre }));
}

/**
 * Separar una actividad con varios requerimientos o responsables en una por parte (Revisión de consistencia): cada parte
 * con su código, su responsable y su actividad, que se pueden ajustar; la primera se queda en la fila original.
 */
export async function separarActividad(x) {
  let partes = partesDe(x);
  const fila = (p, i) => `<fieldset class="sep-parte" data-parte="${i}"><legend>Parte ${i + 1}${i === 0 ? ' · se queda en ' + esc(x.edt) : ' · actividad nueva'}</legend>
    <div class="sep-campos">
      <label><span>Código</span><input name="codigo_${i}" maxlength="40" value="${esc(p.requerimiento_codigo)}"></label>
      <label><span>Responsable</span><input name="responsable_${i}" maxlength="200" value="${esc(p.responsable)}"></label>
      <label class="sep-act"><span>Actividad</span><textarea name="nombre_${i}" maxlength="400" rows="2">${esc(p.nombre)}</textarea></label>
    </div></fieldset>`;
  for (;;) {
    const espera = modal({
      titulo: `Separar ${x.edt}${x.requerimiento_codigo ? ` · ${x.requerimiento_codigo}` : ''}`, ancho: 820,
      contenido: `<p style="margin:0"><b>${esc(x.nombre)}</b></p>
        ${(x.hallazgos || []).length ? `<p style="margin:6px 0 0;color:var(--warn-ink);font-size:13px">▲ ${esc(x.hallazgos.join(' · '))}</p>` : ''}
        <p class="mut2" style="margin:8px 0 0;font-size:13px">Cada parte queda como una actividad de la línea base, con el mismo estado, avance y tareas. Ajuste el código, el responsable o la actividad de cada una (por ejemplo, «RF01–RF04» para una y «RF05–RF08» para la otra).</p>
        <div class="sep-lista">${partes.map(fila).join('')}</div>
        <div><button type="button" class="btn peq" id="sep-mas">Agregar otra parte</button></div>
        <div class="campo"><label>Motivo de la separación (obligatorio, queda en la bitácora)</label><input name="motivo" maxlength="300" placeholder="Ej.: Son dos requerimientos de la matriz: 17A (postulación) y 18 (evaluación)"></div>`,
      botones: [{ texto: 'Cancelar', valor: null }, { texto: `Separar en ${partes.length} actividades`, clase: 'prim', valor: 'ok' }],
    });
    const velo = [...document.querySelectorAll('.velo')].pop();
    let mas = false;
    velo.querySelector('#sep-mas').onclick = () => { mas = true; velo.querySelector('.cerrar').click(); };
    const leer = (form) => partes.map((_, i) => ({ requerimiento_codigo: form.querySelector(`[name=codigo_${i}]`).value.trim(), responsable: form.querySelector(`[name=responsable_${i}]`).value.trim(), nombre: form.querySelector(`[name=nombre_${i}]`).value.trim() }));
    const formAntes = velo.querySelector('form');
    const r = await espera;
    if (mas) { partes = [...leer(formAntes), { requerimiento_codigo: x.requerimiento_codigo || '', responsable: x.responsable || '', nombre: x.nombre }]; continue; }
    if (r.valor !== 'ok') return;
    const motivo = String(r.datos.motivo || '').trim();
    if (motivo.length < 5) { aviso('Indique el motivo de la separación (al menos 5 caracteres)', 'error'); partes = leer(r.form); continue; }
    partes = leer(r.form);
    try {
      const res = await api('POST', `/linea-base/${x.entregable_id}/separar`, { partes, motivo, revision: x.revision });
      aviso(`${x.edt} separada en ${[res.original, ...res.nuevas].join(' y ')}: se muestran resaltadas en «Por requerimiento» (sus hallazgos quedaron resueltos)`, 'exito');
      sessionStorage.setItem('lb_resaltar', JSON.stringify({ edts: [res.original, ...res.nuevas] }));
      window.sgfRefrescar(); return;
    } catch (err) { fallo(err); }
  }
}

/** Corregir una actividad de la línea base (Revisión de consistencia): con motivo, revisión optimista y bitácora. */
export async function corregirActividad(x) {
  const r = await modal({
    titulo: `Corregir ${x.edt}${x.requerimiento_codigo ? ` · ${x.requerimiento_codigo}` : ''}`, ancho: 780,
    contenido: `<p style="margin:0"><b>${esc(x.nombre)}</b></p>
      ${(x.hallazgos || []).length ? `<p style="margin:6px 0 0;color:var(--warn-ink);font-size:13px">▲ ${esc(x.hallazgos.join(' · '))}</p>` : ''}
      <div class="form">
        <div class="campo"><label>Código del requerimiento</label><input name="requerimiento_codigo" maxlength="40" value="${esc(x.requerimiento_codigo || '')}"></div>
        <div class="campo"><label>Responsable(s)</label><input name="responsable" maxlength="200" value="${esc(x.responsable || '')}"></div>
        <div class="campo"><label>Situación</label><select name="situacion_lb">${opciones(ORDEN_SIT.map((k) => [k, SIT[k].l]), sitDe(x))}</select></div>
        <div class="campo"><label>Avance (%)</label><input type="number" min="0" max="100" name="avance_corte" value="${Math.round(Number(x.avance_corte || 0))}"></div>
        <div class="campo"><label>Estado de desarrollo</label><input name="estado_desarrollo" maxlength="100" value="${esc(x.estado_desarrollo || '')}"></div>
        <div class="campo"><label>Estado de revisión</label><input name="estado_revision" maxlength="200" value="${esc(x.estado_revision || '')}"></div>
        <div class="campo ancho"><label class="caja-car"><input type="checkbox" name="__resuelto" checked> Dar por resueltos los hallazgos de esta fila</label></div>
        <div class="campo ancho"><label>Motivo de la corrección (obligatorio, queda en la bitácora)</label><input name="motivo" maxlength="300" required placeholder="Ej.: Confirmado con el profesional: el avance real es 70 %"></div>
      </div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar corrección', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor !== 'ok') return;
  const d = { ...r.datos };
  if (String(d.motivo || '').trim().length < 5) { aviso('Indique el motivo de la corrección (al menos 5 caracteres)', 'error'); return; }
  const resuelto = d.__resuelto === 1; delete d.__resuelto;
  const cambios = { ...d, avance_corte: Number(d.avance_corte), avance_inferido: 0, estado: { T: 'CONCLUIDO', P: 'PENDIENTE', N: 'NO_COMPLETADO' }[SIT[d.situacion_lb].g], revision: x.revision };
  if (resuelto) cambios.hallazgos = null;
  try { await api('PATCH', `/linea-base/${x.entregable_id}`, cambios); aviso('Actividad corregida', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
}

async function anotar(x) {
  const r = await modal({
    titulo: `Entregable ${x.edt}`,
    contenido: `<p class="mut" style="margin:0">${esc(x.nombre)}</p>
      <div class="campo"><label>Situación registrada por la OTI</label><textarea name="situacion_oti">${esc(x.situacion_oti || '')}</textarea></div>
      <div class="campo"><label>Avance al corte de la línea base (%)</label><input type="number" min="0" max="100" name="avance_corte" value="${Number(x.avance_corte)}"></div>
      <div class="campo"><label>Motivo</label><input name="motivo" placeholder="Ej.: Declarado fuera de alcance 2026 en informe situacional"></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }],
  });
  if (r.valor !== 'ok') return;
  try { await api('PATCH', `/linea-base/${x.entregable_id}`, { ...r.datos, avance_corte: Number(r.datos.avance_corte), revision: x.revision }); aviso('Entregable actualizado', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
}
