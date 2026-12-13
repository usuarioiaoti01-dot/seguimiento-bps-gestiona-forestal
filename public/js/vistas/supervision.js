// Supervisión diaria (Etapa 3; rediseño 02/12/2026): para el Jefe de Proyecto es el lugar donde ve las actividades de
// cada profesional y su avance, y donde ejerce y deja constancia de su supervisión diaria. En orden:
//   banda (avance del proyecto, atrasadas, registro del día y supervisión del equipo) → cobertura de la supervisión
//   (últimos días hábiles por profesional: parte del equipo y acción del profesional) → avance de las actividades por
//   profesional → registrar parte (plegable; se abre desde cada profesional) → bitácora de supervisión (línea de tiempo
//   por día, con filtros por profesional, autor y fecha).
// Los partes no se modifican: se corrigen con otro que los rectifica. El autor de cada parte lo indica el servidor.
import { api, esc, ff, fh, titulo, aviso, fallo, estado, puedeProyecto, opciones, badge, dia } from '../util.js';
import { cargarProyectos } from './proyectos.js';
import { pistaAvance, verDocumento } from './acciones.js';
import { ordenarPorPendientes, enSeguimiento } from './consultor.js';

const MAX_ARCHIVO = 15 * 1024 * 1024;
const hoy = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10); // fecha de Lima (UTC−5)
const DIAS_COBERTURA = 10; // días hábiles (lunes a viernes) que muestra la cobertura
const MAX_ACTIVIDADES = 6; // actividades en marcha por profesional; el resto, en su ficha
const ATRASO = ['ATRASADA', 'SIN_INICIAR_VENCIDA'];
const SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const coma = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');
const plural = (n, s, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;
const f10 = (s) => String(s || '').slice(0, 10);
const haceCuanto = (n) => (n <= 0 ? 'Hoy' : n === 1 ? 'Ayer' : `Hace ${n} días`);
const iniciales = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
// autor del parte: lo indica el servidor; si aún no lo envía (servidor sin reiniciar), se infiere: las acciones del
// profesional llevan una sola actividad, sin incidencias ni riesgos, y no las registra el usuario en sesión
const esProf = (x) => (x.autor ? x.autor === 'PROFESIONAL'
  : x.modificado_por !== (estado.usuario && estado.usuario.correo) && x.items.length === 1 && !x.incidencias && !x.riesgos);
const filtro = { prof: '', autor: '', fecha: '', dias: 0 }; // filtros de la bitácora (se conservan al volver a la vista)

async function subirEvidencia(archivo) {
  if (archivo.size > MAX_ARCHIVO) throw new Error(`${archivo.name}: supera el máximo de 15 MB`);
  const r = await fetch('/api/documentos/temporales?formato=evidencia', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${archivo.name}: ${d.error || `Error ${r.status}`}`);
  return d.token;
}

/** Filas de avance: actividades sin subactividades y cada subactividad (el avance de la actividad se calcula). */
function filasAvance(det) {
  const hojas = det.actividades.filter((a) => !a.es_resumen && a.estado !== 'ANULADA');
  return hojas.flatMap((a) => {
    const comun = { actividad_id: a.actividad_id, cerrada: a.cierre_conformidad || null, atrasada: ATRASO.includes((a.pronostico || {}).situacion), padre: a.descripcion };
    return a.subactividades && a.subactividades.length
      ? a.subactividades.map((s) => ({ ...comun, subactividad_indice: s.indice, numero: `${a.numero}.${s.indice + 1}`, texto: s.texto, avance: Number(s.avance) || 0 }))
      : [{ ...comun, subactividad_indice: null, numero: a.numero, texto: a.descripcion, avance: Number(a.avance) || 0 }];
  });
}
const claveFila = (f) => `${f.actividad_id}|${f.subactividad_indice ?? ''}`;
const recorta = (t, n = 70) => { const x = String(t || ''); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };

/** Últimos `n` días hábiles (lunes a viernes) hasta `fin` inclusive, del más antiguo al más reciente. */
function diasHabiles(fin, n) {
  const out = []; let t = Date.parse(`${fin}T00:00:00Z`);
  while (out.length < n) { const d = new Date(t); if (![0, 6].includes(d.getUTCDay())) out.unshift(d.toISOString().slice(0, 10)); t -= 86400000; }
  return out;
}
const rotuloDia = (f) => `${SEMANA[new Date(`${f}T00:00:00Z`).getUTCDay()]} ${f.slice(8, 10)}/${f.slice(5, 7)}`;

export async function vistaSupervision(el) {
  titulo('SUPERVISIÓN DIARIA', 'Avance de las actividades de cada profesional y la supervisión que el equipo ejerce día a día');
  const lista = estado.proyectos && estado.proyectos.length ? estado.proyectos : await cargarProyectos();
  const p = (lista || []).find((x) => x.proyecto_id === estado.proyecto_id);
  if (!p) { el.innerHTML = '<div class="tarjeta"><div class="vacio">Elija un proyecto en el menú lateral.</div></div>'; return; }
  let profesionales = [];
  try { profesionales = await api('GET', `/proyectos/${p.proyecto_id}/profesionales`); } catch (err) { el.innerHTML = `<div class="vacio">${esc(err.message)}</div>`; return; }
  const enServicio = profesionales.filter((c) => c.estado_contratacion !== 'REGISTRADA' || c.contrataciones > 1);
  const puedeEd = puedeProyecto(p.proyecto_id) && p.estado === 'EN_EJECUCION';
  const ref = estado.corte || hoy();
  let rectifica = null;
  let partes = [];

  // detalle de cada profesional (actividades, avance, vigencia), los partes del proyecto y la fila del tablero general
  const [detalles, partes0, filaTablero] = await Promise.all([
    Promise.all(enServicio.map((c) => api('GET', `/consultores/${c.consultor_id}${estado.corte ? `?corte=${estado.corte}` : ''}`).catch(() => null))),
    api('GET', `/proyectos/${p.proyecto_id}/partes`).catch(() => []),
    (estado.portafolio && estado.portafolio[p.proyecto_id]) ? Promise.resolve(estado.portafolio[p.proyecto_id])
      : api('GET', '/portafolio').then((r) => (r.proyectos || []).find((x) => x.proyecto_id === p.proyecto_id) || null).catch(() => null),
  ]);
  partes = partes0;
  const det = new Map(enServicio.map((c, i) => [c.consultor_id, detalles[i]]));
  const actsDe = (d) => (d ? ordenarPorPendientes(d.actividades.filter((a) => a.estado !== 'ANULADA')).lista.filter((a) => !a.es_resumen) : []);
  const atrasada = (a) => ATRASO.includes((a.pronostico || {}).situacion);
  const enMarchaDe = (d) => actsDe(d).filter((a) => a.estado !== 'CONCLUIDA' && (a.estado === 'EN_CURSO' || atrasada(a) || dia(a.inicio_plan) <= dia(f10(d.corte)) || ((d.acciones || {})[a.actividad_id] || []).length));

  // ---------------------------------------------------------------- banda
  const banda = () => {
    const todas = detalles.filter(Boolean).flatMap((d) => (enSeguimiento(d.plan) ? actsDe(d) : []));
    const atr = todas.filter((a) => a.estado !== 'CONCLUIDA' && atrasada(a)).length;
    const marcha = detalles.filter(Boolean).reduce((n, d) => n + (enSeguimiento(d.plan) ? enMarchaDe(d).length : 0), 0);
    const conc = todas.filter((a) => a.estado === 'CONCLUIDA').length;
    const conRegistro = enServicio.filter((c) => partes.some((x) => x.consultor_id === c.consultor_id && f10(x.fecha) === ref)).length;
    const equipo = partes.filter((x) => !esProf(x));
    const ultimoEq = equipo.map((x) => f10(x.fecha)).sort().pop();
    const ventana = diasHabiles(ref, DIAS_COBERTURA);
    const eqVentana = equipo.filter((x) => f10(x.fecha) >= ventana[0] && f10(x.fecha) <= ref).length;
    const av = filaTablero && filaTablero.avance !== null && filaTablero.avance !== undefined ? filaTablero.avance : null;
    return `<section class="banda sup-banda" aria-label="Resumen de la supervisión al ${ff(ref)}">
      <div class="banda-cab"><div class="banda-id"><span class="ov">Supervisión diaria · corte ${ff(ref)}</span><span class="banda-titulo">${esc(p.nombre).toUpperCase()}</span></div></div>
      <div class="banda-cifras">
        <div class="banda-celda"><span class="ov">Avance del proyecto</span><span class="banda-num">${av === null ? '—' : `${coma(av)} %`}</span>
          ${av === null ? '' : `<div class="banda-pista"><div class="banda-real" style="width:${Math.min(100, Math.max(0, av))}%"></div></div>`}
          <span class="banda-sub">${plural(enServicio.length, 'profesional', 'profesionales')} en servicio</span></div>
        <div class="banda-celda"><span class="ov">Actividades atrasadas</span><span class="banda-num">${atr}<small> de ${marcha} en marcha</small></span>
          <span class="banda-sub">${atr ? '<b class="inst-riesgo">requieren seguimiento hoy</b> · ' : '<b class="inst-ok">sin atrasos</b> · '}${conc} concluidas de ${todas.length}</span></div>
        <div class="banda-celda"><span class="ov">Registro del día</span><span class="banda-num">${conRegistro}<small> de ${enServicio.length}</small></span>
          <span class="banda-sub">profesionales con parte o acción el ${ff(ref).slice(0, 5)}${conRegistro < enServicio.length ? ' · <b class="inst-alerta">faltan registros</b>' : ''}</span></div>
        <div class="banda-celda"><span class="ov">Supervisión del equipo</span><span class="banda-num">${ultimoEq ? (dia(ref) - dia(ultimoEq) < 0 ? ff(ultimoEq) : haceCuanto(dia(ref) - dia(ultimoEq))) : 'Sin partes'}</span>
          <span class="banda-sub">${plural(eqVentana, 'parte', 'partes')} del equipo en ${DIAS_COBERTURA} días hábiles${filaTablero && filaTablero.sin_parte ? ` · <b class="inst-alerta">sin parte hace ${filaTablero.dias_sin_parte} d háb.</b>` : ''}</span></div>
      </div></section>`;
  };

  // ---------------------------------------------------------------- cobertura de la supervisión
  const cobertura = () => {
    if (!enServicio.length) return '';
    const dias = diasHabiles(ref, DIAS_COBERTURA);
    const fila = (c) => {
      const d = det.get(c.consultor_id);
      const ini = c.fecha_inicio ? f10(c.fecha_inicio) : null; const fin = c.fecha_fin ? f10(c.fecha_fin) : null;
      let nEq = 0; let nPr = 0;
      const celdas = dias.map((f) => {
        const del = partes.filter((x) => x.consultor_id === c.consultor_id && f10(x.fecha) === f);
        const eq = del.some((x) => !esProf(x)); const pr = del.some(esProf);
        if (eq) nEq += 1; if (pr) nPr += 1;
        const fuera = (ini && f < ini) || (fin && f > fin);
        const txt = fuera ? 'fuera del periodo de servicio' : eq && pr ? 'parte del equipo y acción del profesional' : eq ? 'parte del equipo' : pr ? 'acción del profesional' : 'sin registro';
        return `<td class="c"><button type="button" class="sup-celda${eq ? ' eq' : ''}${pr ? ' pr' : ''}${fuera ? ' fuera' : ''}${f === filtro.fecha && String(c.consultor_id) === filtro.prof ? ' sel' : ''}" data-celda="${c.consultor_id}" data-fecha="${f}" ${del.length ? '' : 'disabled'} title="${esc(c.nombres)} · ${rotuloDia(f)}: ${txt}" aria-label="${esc(c.nombres)}, ${rotuloDia(f)}: ${txt}"></button></td>`;
      }).join('');
      return `<tr><th scope="row" class="sup-cob-nom"><b>${esc(c.nombres)}</b><small>${esc(c.clave)}${d && d.vigencia && d.vigencia.dias_restantes !== null && d.vigencia.dias_restantes !== undefined ? ` · vence en ${d.vigencia.dias_restantes} d` : ''}</small></th>${celdas}<td class="d num">${nEq}</td><td class="d num">${nPr}</td></tr>`;
    };
    return `<div class="tarjeta"><div class="cab"><div><h2>COBERTURA DE LA SUPERVISIÓN</h2><span class="mut2">Últimos ${DIAS_COBERTURA} días hábiles · pulse un día con registro para ver sus partes</span></div>
        <span class="sup-ley"><span><i class="sup-celda eq"></i>Parte del equipo</span><span><i class="sup-celda pr"></i>Acción del profesional</span><span><i class="sup-celda eq pr"></i>Ambos</span><span><i class="sup-celda"></i>Sin registro</span></span></div>
      <div class="cuerpo sin tabla-env"><table class="sup-cob"><thead><tr><th>Profesional</th>${dias.map((f) => `<th class="c${f === ref ? ' hoy' : ''}"><span>${SEMANA[new Date(`${f}T00:00:00Z`).getUTCDay()]}</span><b>${f.slice(8, 10)}</b></th>`).join('')}<th class="d">Equipo</th><th class="d">Profesional</th></tr></thead>
      <tbody>${enServicio.map(fila).join('')}</tbody></table></div></div>`;
  };

  // ---------------------------------------------------------------- avance de las actividades por profesional
  const tarjetaProfesional = (c) => {
    const d = det.get(c.consultor_id);
    if (!d) return `<article class="tarjeta sup-prof"><div class="cuerpo vacio">No se pudo leer la ficha de ${esc(c.nombres)}.</div></article>`;
    const pr = d.pronostico; const v = d.vigencia || {};
    const seg = enSeguimiento(d.plan);
    const acts = actsDe(d);
    const marcha = enMarchaDe(d).sort((a, b) => Number(atrasada(b)) - Number(atrasada(a)));
    const atr = acts.filter((a) => a.estado !== 'CONCLUIDA' && atrasada(a)).length;
    const conc = acts.filter((a) => a.estado === 'CONCLUIDA').length;
    const curso = marcha.filter((a) => !atrasada(a)).length;
    const porIniciar = acts.length - conc - atr - curso;
    const sit = (n, clase, uno, varios) => `<span class="sit ${clase}${n ? '' : ' cero'}"><b class="num">${n}</b>${n === 1 ? uno : varios}</span>`;
    const hol = v.semaforo === 'ROJO' ? ['b-rojo', v.holgura_dias < 0 ? `Excede la vigencia ${-v.holgura_dias} d` : 'En riesgo'] : v.semaforo === 'AMBAR' ? ['b-ambar', `Holgura de ${v.holgura_dias ?? 0} d`] : v.semaforo === 'VERDE' || v.semaforo === 'AZUL' ? ['b-verde', 'En plazo'] : ['b-gris', 'Sin seguimiento'];
    const proximas = acts.filter((a) => a.estado !== 'CONCLUIDA' && !marcha.includes(a));
    const porTrabajar = [...marcha, ...proximas];
    const ultimaDe = (a) => ((d.acciones || {})[a.actividad_id] || [])[0];
    const dif = pr ? Math.round((Number(pr.avance_ponderado) - Number(pr.avance_esperado)) * 10) / 10 : 0;
    return `<article class="tarjeta sup-prof" aria-labelledby="sp-${c.consultor_id}">
      <div class="sup-prof-cab">
        <span class="sup-ini" aria-hidden="true">${esc(iniciales(c.nombres))}</span>
        <div class="sup-prof-id"><h3 id="sp-${c.consultor_id}">${esc(c.nombres)} <span class="mut2">${esc(c.clave)}</span></h3>
          <span class="mut2">${esc(c.perfil || '')}${c.numero ? ` · ${c.tipo_documento === 'ORDEN_SERVICIO' ? 'OS' : 'Contrato'} N.° ${esc(c.numero)}` : ''}${v.fin_vigencia ? ` · hasta ${ff(v.fin_vigencia)}` : ''}</span></div>
        <div class="sup-prof-av">${pr && seg ? `<b class="num">${coma(pr.avance_ponderado)} %</b>${pistaAvance(pr.avance_ponderado, pr.avance_esperado)}<small>Esperado ${coma(pr.avance_esperado)} %${dif < -0.05 ? ` · <span class="bad">${coma(-dif)} pp por debajo</span>` : ' · al día'}</small>` : '<small class="mut2">Sin plan en seguimiento</small>'}</div>
        <span class="badge ${hol[0]}">${esc(hol[1])}</span>
        <div class="sup-prof-acc">${puedeEd ? `<button type="button" class="btn peq prim" data-parte-de="${c.consultor_id}">Registrar parte</button>` : ''}<a class="btn peq" href="#/consultor/${c.consultor_id}">Ver ficha</a></div>
      </div>
      ${seg ? `<div class="situacion">${sit(atr, 'sit-riesgo', 'atrasada', 'atrasadas')}${sit(curso, 'sit-curso', 'en curso', 'en curso')}${sit(porIniciar, '', 'por iniciar', 'por iniciar')}${sit(conc, 'sit-ok', 'concluida', 'concluidas')}</div>
      ${porTrabajar.length ? `<div class="tabla-env"><table class="sup-acts"><thead><tr><th>N.°</th><th>Actividad por trabajar</th><th>Avance</th><th>Situación</th><th>Último registro</th></tr></thead><tbody>
        ${porTrabajar.slice(0, MAX_ACTIVIDADES).map((a) => { const x = a.pronostico || {}; const u = ultimaDe(a); const espera = !marcha.includes(a); const faltan = dia(a.inicio_plan) - dia(f10(d.corte));
          return `<tr><td class="num">${esc(a.numero)}</td><td class="desc">${esc(a.descripcion)}<small>Plan ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}</small></td>
            <td><div class="av-celda">${pistaAvance(a.avance, x.avance_esperado)}<span class="num">${coma(a.avance)} %</span></div></td>
            <td>${atrasada(a) ? `${badge(x.situacion)}${x.desvio_dias > 0 ? ` <span class="badge b-rojo">+${x.desvio_dias} d</span>` : ''}` : espera ? `<span class="badge b-gris">${faltan === 1 ? 'Inicia mañana' : `Inicia en ${faltan} d`}</span>` : badge(a.estado)}</td>
            <td class="num">${u ? `${ff(u.fecha)}<small>${esProf(partes.find((y) => y.parte_id === u.parte_id) || { items: [{}], modificado_por: u.registrado_por }) ? 'acción del profesional' : 'parte del equipo'}</small>` : '<span class="mut2">Sin registros</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>${porTrabajar.length > MAX_ACTIVIDADES ? `<p class="mut2 sup-mas">${plural(porTrabajar.length - MAX_ACTIVIDADES, 'actividad más', 'actividades más')} por trabajar: <a href="#/consultor/${c.consultor_id}">véalas en su ficha</a>.</p>` : ''}`
      : '<p class="mut2 sup-mas">Todas sus actividades están concluidas.</p>'}`
      : `<p class="mut2 sup-mas">Plan de trabajo ${d.plan ? badge(d.plan.estado) : 'por formular'}: el avance se sigue desde su aprobación.</p>`}
    </article>`;
  };

  // ---------------------------------------------------------------- estructura
  el.innerHTML = `${banda()}
    ${cobertura()}
    <section class="acc-seccion" aria-labelledby="t-sup-av"><div class="acc-seccion-cab"><h2 id="t-sup-av">Avance de las actividades por profesional <span class="acc-cuenta">${enServicio.length}</span></h2><span class="mut2">Lo atrasado primero · el avance esperado lo calcula el sistema con el plan aprobado</span></div>
      ${enServicio.map(tarjetaProfesional).join('') || '<div class="tarjeta"><div class="cuerpo vacio">El proyecto aún no tiene profesionales en servicio.</div></div>'}</section>
    ${puedeEd ? `<div class="tarjeta" id="t-parte"><div class="cab"><div><h2 id="tit-parte">REGISTRAR PARTE DE SUPERVISIÓN</h2><span class="mut2" id="sub-parte">Lo revisado con el profesional, el avance que constató, incidencias, riesgos y evidencias</span></div><button type="button" class="btn prim" id="b-abrir-parte" aria-expanded="false" aria-controls="f-parte">Registrar parte</button></div><div class="cuerpo" id="c-form-parte" hidden>
      <form id="f-parte" class="sp-form" novalidate>
        <div class="sp-principal">
        <div id="c-rect" hidden></div>
        <section class="sp-paso" aria-labelledby="sp-t1"><header class="sp-paso-cab"><span class="sp-n" aria-hidden="true"></span><div><h3 id="sp-t1">Profesional y fecha</h3><small>A quién supervisó y qué día; debajo verá lo que él registró ese día</small></div></header>
          <div class="sp-fila">
            <div class="campo"><label for="sp-prof">Profesional</label><select id="sp-prof" name="consultor_id"><option value="">— Seleccione —</option>${opciones(enServicio.map((c) => [c.consultor_id, `${c.nombres} (${c.clave})`]))}</select></div>
            <div class="campo" data-rect-campo="fecha"><label for="sp-fecha">Fecha</label><div class="sp-fecha"><input id="sp-fecha" type="date" name="fecha" value="${hoy()}" max="${hoy()}"><button type="button" class="chip-fecha" data-dias-atras="0">Hoy</button><button type="button" class="chip-fecha" data-dias-atras="1">Ayer</button></div></div>
          </div>
          <div class="campo" id="c-just" hidden><label for="sp-just">Justificación del registro tardío <span class="etq-oblig">· obligatoria</span></label><textarea id="sp-just" name="justificacion" maxlength="500" placeholder="El parte es de hace más de 3 días hábiles: explique por qué se registra recién (mínimo 10 caracteres)"></textarea></div>
          <div id="c-prof-dia" hidden></div>
        </section>
        <section class="sp-paso" data-rect-campo="texto" aria-labelledby="sp-t2"><header class="sp-paso-cab"><span class="sp-n" aria-hidden="true"></span><div><h3 id="sp-t2">Lo revisado en el día</h3><small>Qué revisó con el profesional, qué encontró y qué queda pendiente</small></div></header>
          <div class="campo"><label for="sp-desc" class="solo-lector">Lo revisado o realizado en el día</label><textarea id="sp-desc" name="descripcion" maxlength="2000" rows="4" placeholder="Ej.: Se revisó con el profesional el módulo de consultas; quedan pendientes las pruebas de integración"></textarea><small class="sp-cuenta mut2" id="sp-cuenta" aria-live="polite"></small></div>
        </section>
        <section class="sp-paso" data-rect-campo="avance" aria-labelledby="sp-t3"><header class="sp-paso-cab"><span class="sp-n" aria-hidden="true"></span><div><h3 id="sp-t3">Avance que constató</h3><small>Agregue solo las actividades cuyo avance revisó; las demás no cambian</small></div></header>
          <div id="c-avance"><span class="mut2">Elija al profesional para ver las actividades de su plan aprobado.</span></div>
        </section>
        <section class="sp-paso" data-rect-campo="notas" aria-labelledby="sp-t4"><header class="sp-paso-cab"><span class="sp-n" aria-hidden="true"></span><div><h3 id="sp-t4">Incidencias y riesgos <span class="sp-opc">opcional</span></h3><small>Lo que afectó el día y lo que podría afectar el plazo o la calidad</small></div></header>
          <div class="sup-notas">
            <div class="campo sp-nota inc"><label for="sp-inc">Incidencias</label><textarea id="sp-inc" name="incidencias" maxlength="1000" placeholder="Hechos que afectaron el trabajo del día"></textarea></div>
            <div class="campo sp-nota rie"><label for="sp-rie">Riesgos</label><textarea id="sp-rie" name="riesgos" maxlength="1000" placeholder="Lo que podría afectar el plazo o la calidad"></textarea></div>
          </div>
        </section>
        <section class="sp-paso" data-rect-campo="evid" aria-labelledby="sp-t5"><header class="sp-paso-cab"><span class="sp-n" aria-hidden="true"></span><div><h3 id="sp-t5">Evidencias <span class="sp-opc">opcional</span></h3><small>PDF, JPG, PNG, Word o Excel · hasta 10 archivos de 15 MB</small></div></header>
          <input id="sp-evid" type="file" name="evidencias" multiple accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png" class="visual-oculto">
          <label for="sp-evid" class="sp-zona" id="sp-zona"><b>Arrastre aquí los archivos</b><span>o pulse para elegirlos</span></label>
          <ul class="sp-archivos" id="sp-archivos"></ul>
        </section>
        </div>
        <aside class="sp-resumen" aria-labelledby="sp-tr">
          <h3 id="sp-tr">Resumen del parte</h3>
          <ul class="sp-check" id="sp-check"></ul>
          <p class="reg-error" id="sp-error" role="alert" hidden></p>
          <div class="sp-acciones"><button type="submit" class="btn prim" id="b-enviar-parte">Registrar parte</button><button type="button" class="btn" id="b-cancelar-rect" hidden>Cancelar la rectificación</button><button type="button" class="btn" id="b-cerrar-parte">Cerrar</button></div>
          <p class="mut2 sp-nota-pie">El parte no se modifica una vez registrado: se corrige con otro que lo rectifica.</p>
        </aside>
      </form></div></div>` : `<div class="tarjeta"><div class="vacio">${p.estado !== 'EN_EJECUCION' ? 'El proyecto no está en ejecución: no recibe partes diarios.' : 'Solo el equipo del proyecto registra partes diarios; usted puede consultarlos.'}</div></div>`}
    <div class="tarjeta" id="t-bitacora"><div class="cab"><div><h2>BITÁCORA DE SUPERVISIÓN</h2><span class="mut2" id="bit-resumen"></span></div>
      <div class="sup-filtros"><div class="segmentado" role="group" aria-label="Filtrar por autor">${[['', 'Todos'], ['EQUIPO', 'Del equipo'], ['PROFESIONAL', 'Del profesional']].map(([v, t]) => `<button type="button" data-autor="${v}" aria-pressed="${filtro.autor === v}">${t}</button>`).join('')}</div>
        <select id="filtro-prof" aria-label="Filtrar por profesional"><option value="">Todos los profesionales</option>${opciones(profesionales.map((c) => [c.consultor_id, c.nombres]), filtro.prof)}</select></div></div>
      <div class="cuerpo" id="historial"><div class="vacio">Cargando…</div></div></div>`;

  // ---------------------------------------------------------------- formulario
  // El parte del equipo se arma sobre lo que registró el profesional: junto a la fecha se muestra lo que él reportó ese
  // día y, con un clic, sus actividades pasan a «Avance que constató». Las actividades se eligen de una lista desplegable
  // (no se muestra el plan completo). Al rectificar se elige qué se corrige (fecha, texto, notas, avance, evidencias), se
  // indica el motivo y la lista ofrece primero las actividades del parte que se rectifica.
  const form = el.querySelector('#f-parte');
  let filas = []; let elegidas = []; let detActual = null;
  const OPC_RECT = [['fecha', 'La fecha'], ['texto', 'Lo revisado o realizado'], ['notas', 'Incidencias y riesgos'], ['avance', 'El avance de una actividad'], ['evid', 'Agregar evidencias']];
  const orig = () => (rectifica ? partes.find((y) => y.parte_id === rectifica) : null);
  const claveItem = (i) => `${i.actividad_id}|${i.subactividad_indice ?? ''}`;
  const abrirForm = (abrir = true) => {
    const c = el.querySelector('#c-form-parte'); const b = el.querySelector('#b-abrir-parte');
    if (!c) return;
    c.hidden = !abrir; b.hidden = abrir; b.setAttribute('aria-expanded', String(abrir));
    if (abrir) el.querySelector('#t-parte').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  const error = (t) => { const e = form.querySelector('#sp-error'); e.textContent = t || ''; e.hidden = !t; };
  const ultimaAccion = (f) => (((detActual && detActual.acciones) || {})[f.actividad_id] || []).find((x) => (x.subactividad_indice ?? null) === (f.subactividad_indice ?? null)) || null;
  const partesProfDia = () => {
    const id = Number(form.elements.consultor_id.value); const fe = form.elements.fecha.value;
    return partes.filter((x) => x.consultor_id === id && f10(x.fecha) === fe && esProf(x) && !x.rectificado_por.length && x.parte_id !== rectifica);
  };
  const itemsLista = (items) => `<ul class="sup-items">${items.map((i) => `<li><span class="num mut2">${esc(i.numero)}</span><span class="sup-item-t">${esc(i.descripcion || '')}</span><b class="num">${coma(i.avance_reportado)} %</b></li>`).join('')}</ul>`;

  /** Lo que registró el profesional en la fecha elegida (o su último registro): base del parte del equipo. */
  const pintarProfDia = () => {
    const cont = form.querySelector('#c-prof-dia');
    const id = Number(form.elements.consultor_id.value);
    if (!id || rectifica) { cont.hidden = true; cont.innerHTML = ''; return; }
    const fe = form.elements.fecha.value;
    const delDia = partesProfDia();
    const ultimo = partes.filter((x) => x.consultor_id === id && esProf(x) && !x.rectificado_por.length).sort((a, b) => f10(b.fecha).localeCompare(f10(a.fecha)))[0];
    const items = delDia.flatMap((x) => x.items);
    const nAct = new Set(items.map(claveItem)).size;
    cont.hidden = false;
    cont.innerHTML = `<div class="sup-del-prof"><div class="sup-del-prof-cab"><span class="badge b-azul">Registrado por el profesional</span><b>${fe ? ff(fe) : ''}</b>
        ${nAct && filas.length ? `<button type="button" class="btn peq b-acciones" id="b-constatar" title="Agrega sus actividades a «Avance que constató»">Constatar ${nAct === 1 ? 'su actividad' : `sus ${nAct} actividades`}</button>` : ''}</div>
      ${delDia.length ? delDia.map((x) => `<div class="sup-del-prof-reg"><div class="sup-reg-txt">${esc(x.descripcion)}</div>${x.items.length ? itemsLista(x.items) : ''}</div>`).join('')
        : `<p class="mut2" style="margin:0">El profesional no registró acciones ese día.${ultimo ? ` Su último registro es del ${ff(ultimo.fecha)}: «${esc(recorta(ultimo.descripcion, 120))}».` : ' Aún no registra acciones.'}</p>`}
      </div>`;
    const bc = cont.querySelector('#b-constatar');
    if (bc) bc.onclick = () => { for (const it of items) agregar(claveItem(it)); };
  };

  /** Agrega una actividad (o subactividad) a la lista de las que se constatan o rectifican. */
  const agregar = (clave, valores = {}) => {
    if (!clave || elegidas.some((x) => x.clave === clave)) return;
    const f = filas.find((y) => claveFila(y) === clave);
    if (!f || f.cerrada) return;
    elegidas.push({ clave, av: valores.av ?? '', com: valores.com ?? '' });
    pintarElegidas();
  };
  const pintarElegidas = () => {
    const cont = form.querySelector('#sp-elegidas'); const sel = form.querySelector('#sp-act');
    if (!cont) return;
    if (sel) [...sel.options].forEach((o) => { if (o.value) o.disabled = elegidas.some((x) => x.clave === o.value); });
    if (!elegidas.length) { cont.innerHTML = `<p class="mut2 sup-elige-vacio">${rectifica ? 'Elija en la lista la actividad cuyo avance va a rectificar.' : 'Elija en la lista las actividades cuyo avance revisó; las que no agregue no cambian.'}</p>`; return; }
    cont.innerHTML = `<div class="tabla-env"><table class="tabla-ent sup-tabla-av"><thead><tr><th>N.°</th><th>Actividad</th><th>Avance actual</th><th>${rectifica ? 'Avance correcto' : 'Avance que constató'} (%)</th><th>Comentario</th><th></th></tr></thead><tbody>
      ${elegidas.map((x, k) => { const f = filas.find((y) => claveFila(y) === x.clave); const u = ultimaAccion(f);
        return `<tr data-k="${k}"><td class="num">${esc(f.numero)}</td><td class="desc">${esc(f.texto)}${f.subactividad_indice !== null ? `<small>de: ${esc(recorta(f.padre, 60))}</small>` : ''}${u ? `<small class="sup-ult">Profesional, ${ff(u.fecha)}: ${esc(recorta(u.descripcion, 90))} → ${coma(u.avance)} %</small>` : ''}</td>
          <td><div class="av-celda">${pistaAvance(f.avance)}<span class="num">${coma(f.avance)} %</span></div></td>
          <td><input type="number" min="0" max="100" step="1" data-av value="${esc(x.av)}" style="width:6em" aria-label="Avance de ${esc(f.numero)}"></td>
          <td><input data-com maxlength="500" value="${esc(x.com)}" placeholder="Obligatorio si el avance baja" aria-label="Comentario de ${esc(f.numero)}"></td>
          <td><button type="button" class="btn-icono" data-quitar aria-label="Quitar la actividad ${esc(f.numero)}" title="Quitar">✕</button></td></tr>`; }).join('')}</tbody></table></div>`;
    cont.querySelectorAll('tr[data-k]').forEach((tr) => {
      const x = elegidas[Number(tr.dataset.k)];
      tr.querySelector('[data-av]').oninput = (ev) => { x.av = ev.target.value; };
      tr.querySelector('[data-com]').oninput = (ev) => { x.com = ev.target.value; };
      tr.querySelector('[data-quitar]').onclick = () => { elegidas = elegidas.filter((y) => y !== x); pintarElegidas(); };
    });
  };

  const pintarAvance = async () => {
    const cont = form.querySelector('#c-avance');
    const id = form.elements.consultor_id.value;
    filas = []; elegidas = []; detActual = null;
    if (!id) { cont.innerHTML = '<span class="mut2">Elija al profesional para ver las actividades de su plan aprobado.</span>'; pintarProfDia(); return; }
    try {
      const d = det.get(Number(id)) || await api('GET', `/consultores/${id}`);
      detActual = d;
      if (!d.plan || d.plan.estado !== 'APROBADO') { cont.innerHTML = '<span class="mut2">Su plan de trabajo aún no está aprobado: registre el parte solo con la descripción y las evidencias.</span>'; pintarProfDia(); return; }
      filas = filasAvance(d);
      const o = orig();
      const delOrig = new Set(o ? o.items.map(claveItem) : []);
      const delProf = new Set(partesProfDia().flatMap((x) => x.items).map(claveItem));
      const abiertas = filas.filter((f) => !f.cerrada);
      const otra = (f) => !delOrig.has(claveFila(f)) && !delProf.has(claveFila(f));
      const grupos = [
        [o ? `Del parte N.° ${o.parte_id} que rectifica` : '', abiertas.filter((f) => delOrig.has(claveFila(f)))],
        [delProf.size ? 'Reportadas por el profesional ese día' : '', abiertas.filter((f) => !delOrig.has(claveFila(f)) && delProf.has(claveFila(f)))],
        ['En marcha o atrasadas', abiertas.filter((f) => otra(f) && f.avance < 100 && (f.avance > 0 || f.atrasada))],
        ['Por iniciar', abiertas.filter((f) => otra(f) && f.avance === 0 && !f.atrasada)],
        ['Concluidas', abiertas.filter((f) => otra(f) && f.avance >= 100)],
      ].filter(([t, l]) => t && l.length);
      const cerradas = filas.length - abiertas.length;
      cont.innerHTML = `<label for="sp-act">${rectifica ? 'Actividad que va a rectificar' : 'Avance que constató'}</label>
        <div class="sup-elige"><select id="sp-act"><option value="">— Elija la actividad —</option>${grupos.map(([t, l]) => `<optgroup label="${esc(t)}">${l.map((f) => `<option value="${claveFila(f)}">${esc(f.numero)} · ${esc(recorta(f.texto))} (${coma(f.avance)} %${f.atrasada && f.avance < 100 ? ', atrasada' : ''})</option>`).join('')}</optgroup>`).join('')}</select>
          ${cerradas ? `<span class="mut2">${plural(cerradas, 'actividad cerrada', 'actividades cerradas')} por la conformidad de su entregable no se listan.</span>` : ''}</div>
        <div id="sp-elegidas"></div>`;
      const sel = cont.querySelector('#sp-act');
      sel.onchange = () => { agregar(sel.value); sel.value = ''; };
      pintarElegidas();
    } catch (err) { cont.innerHTML = `<span class="mut2">${esc(err.message)}</span>`; }
    pintarProfDia();
  };

  /** Rectificación: parte original, qué se corrige y el motivo; los campos que no se corrigen conservan lo original. */
  const opcionesRect = () => [...form.querySelectorAll('[data-rect]')].filter((x) => x.checked).map((x) => x.dataset.rect);
  const aplicarOpcionesRect = () => {
    const o = orig(); if (!o) return;
    const ops = opcionesRect();
    form.querySelectorAll('[data-rect-campo]').forEach((c) => { c.hidden = !ops.includes(c.dataset.rectCampo); });
    if (!ops.includes('fecha')) form.elements.fecha.value = f10(o.fecha);
    if (!ops.includes('texto')) form.elements.descripcion.value = o.descripcion;
    if (!ops.includes('notas')) { form.elements.incidencias.value = o.incidencias || ''; form.elements.riesgos.value = o.riesgos || ''; }
    if (!ops.includes('avance') && elegidas.length) { elegidas = []; pintarElegidas(); }
    if (!ops.includes('evid')) form.elements.evidencias.value = '';
    form.querySelector('#c-just').hidden = form.elements.fecha.value >= hoy() || !ops.length;
  };
  const entrarRectificacion = async (x) => {
    rectifica = x.parte_id;
    form.reset(); error('');
    el.querySelector('#tit-parte').textContent = `RECTIFICAR EL PARTE N.° ${x.parte_id} (${ff(x.fecha)})`;
    el.querySelector('#sub-parte').textContent = 'El parte original no se modifica: se registra otro que lo rectifica, con el motivo';
    el.querySelector('#b-cancelar-rect').hidden = false;
    el.querySelector('#b-enviar-parte').textContent = 'Registrar la rectificación';
    form.elements.consultor_id.value = x.consultor_id; form.elements.consultor_id.disabled = true;
    form.elements.fecha.value = f10(x.fecha); form.elements.descripcion.value = x.descripcion;
    form.elements.incidencias.value = x.incidencias || ''; form.elements.riesgos.value = x.riesgos || '';
    const cr = form.querySelector('#c-rect');
    cr.hidden = false;
    cr.innerHTML = `<div class="sup-rect">
      <div class="sup-rect-orig"><div class="sup-reg-cab"><span class="badge ${esProf(x) ? 'b-azul' : 'b-verde'}">${esProf(x) ? 'Acción del profesional' : 'Supervisión del equipo'}</span><b>Parte N.° ${x.parte_id} · ${ff(x.fecha)}</b><span class="mut2">${esc(x.nombres || '')} · registrado por ${esc(x.modificado_por)}</span></div>
        <div class="sup-reg-txt">${esc(x.descripcion)}</div>
        ${x.items.length ? itemsLista(x.items) : '<span class="mut2">Sin avance de actividades.</span>'}</div>
      <fieldset class="sup-rect-ops"><legend>¿Qué desea rectificar?</legend>${OPC_RECT.map(([k, t]) => `<label class="chk"><input type="checkbox" data-rect="${k}"${k === 'avance' && x.items.length ? ' checked' : ''}> ${t}</label>`).join('')}</fieldset>
      <div class="campo"><label for="sp-mot-rect">Motivo de la rectificación <span class="etq-oblig">· obligatorio</span></label><input id="sp-mot-rect" name="motivo_rectificacion" maxlength="300" placeholder="Ej.: Se contó como terminada una sección que seguía en revisión"></div>
    </div>`;
    cr.querySelectorAll('[data-rect]').forEach((c) => { c.onchange = aplicarOpcionesRect; });
    abrirForm(true);
    await pintarAvance();
    aplicarOpcionesRect();
  };
  const salirRectificacion = () => {
    rectifica = null;
    el.querySelector('#tit-parte').textContent = 'REGISTRAR PARTE DE SUPERVISIÓN';
    el.querySelector('#sub-parte').textContent = 'Lo revisado con el profesional, el avance que constató, incidencias, riesgos y evidencias';
    el.querySelector('#b-cancelar-rect').hidden = true;
    el.querySelector('#b-enviar-parte').textContent = 'Registrar parte';
    const cr = form.querySelector('#c-rect'); cr.hidden = true; cr.innerHTML = '';
    form.elements.consultor_id.disabled = false;
    form.querySelectorAll('[data-rect-campo]').forEach((c) => { c.hidden = false; });
    error('');
  };

  // ---- presentación del formulario (rediseño 02/12/2026): fecha rápida, contador, zona de evidencias y resumen
  const MAX_EVID = 10;
  const pintarArchivos = () => {
    const ul = form.querySelector('#sp-archivos'); const inp = form.elements.evidencias;
    const lista = [...(inp.files || [])];
    ul.innerHTML = lista.map((a, i) => `<li class="${a.size > MAX_ARCHIVO || i >= MAX_EVID ? 'excede' : ''}"><span class="sp-arch-n">${esc(a.name)}</span><small>${a.size > MAX_ARCHIVO ? 'supera 15 MB' : i >= MAX_EVID ? 'excede el máximo de 10' : `${Math.max(1, Math.round(a.size / 1024))} KB`}</small><button type="button" class="btn-icono" data-quitar-arch="${i}" aria-label="Quitar ${esc(a.name)}" title="Quitar">✕</button></li>`).join('');
    ul.querySelectorAll('[data-quitar-arch]').forEach((b) => { b.onclick = () => { const dt = new DataTransfer(); lista.forEach((x, k) => { if (k !== Number(b.dataset.quitarArch)) dt.items.add(x); }); inp.files = dt.files; pintarArchivos(); resumen(); }; });
  };
  const resumen = () => {
    const ul = form.querySelector('#sp-check'); if (!ul) return;
    const sel = form.elements.consultor_id; const prof = sel.value ? sel.options[sel.selectedIndex].textContent : '';
    const fe = form.elements.fecha.value; const desc = form.elements.descripcion.value.trim().length;
    const conAv = elegidas.filter((x) => x.av !== '').length; const sinAv = elegidas.length - conAv;
    const nArch = (form.elements.evidencias.files || []).length;
    const tardio = !form.querySelector('#c-just').hidden; const just = form.elements.justificacion.value.trim().length;
    const ops = rectifica ? [...form.querySelectorAll('[data-rect]')].filter((x) => x.checked).map((x) => x.dataset.rect) : null;
    const mot = rectifica && form.elements.motivo_rectificacion ? form.elements.motivo_rectificacion.value.trim().length : 0;
    const li = (estadoItem, titulo, valor) => `<li class="${estadoItem}"><span class="sp-ico" aria-hidden="true">${estadoItem === 'ok' ? '✓' : estadoItem === 'falta' ? '●' : '–'}</span><span><b>${titulo}</b><small>${valor}</small></span></li>`;
    ul.innerHTML = [
      rectifica ? li(ops.length && mot >= 5 ? 'ok' : 'falta', `Rectifica el parte N.° ${rectifica}`, !ops.length ? 'Marque qué desea rectificar' : mot < 5 ? 'Indique el motivo (mínimo 5 caracteres)' : `${plural(ops.length, 'aspecto', 'aspectos')} a corregir`) : '',
      li(prof ? 'ok' : 'falta', 'Profesional', prof ? esc(prof) : 'Elija al profesional'),
      li(fe ? (tardio && just < 10 ? 'falta' : 'ok') : 'falta', 'Fecha', fe ? `${rotuloDia(fe)}/${fe.slice(0, 4)}${fe === hoy() ? ' · hoy' : ''}${tardio ? (just < 10 ? ' · justifique el registro tardío' : ' · registro tardío justificado') : ''}` : 'Indique la fecha'),
      li(desc >= 10 ? 'ok' : 'falta', 'Lo revisado', desc >= 10 ? `${desc} caracteres` : `Describa lo revisado (mínimo 10 caracteres${desc ? `; lleva ${desc}` : ''})`),
      li(sinAv ? 'falta' : conAv ? 'ok' : 'opc', 'Avance constatado', sinAv ? `Falta el avance de ${plural(sinAv, 'actividad', 'actividades')}` : conAv ? plural(conAv, 'actividad', 'actividades') : 'Ninguna actividad (opcional)'),
      li(form.elements.incidencias.value.trim() || form.elements.riesgos.value.trim() ? 'ok' : 'opc', 'Incidencias y riesgos', [form.elements.incidencias.value.trim() && 'con incidencias', form.elements.riesgos.value.trim() && 'con riesgos'].filter(Boolean).join(' · ') || 'Sin registrar (opcional)'),
      li(nArch ? 'ok' : 'opc', 'Evidencias', nArch ? plural(nArch, 'archivo') : 'Sin archivos (opcional)'),
    ].join('');
    const c = form.querySelector('#sp-cuenta'); if (c) c.textContent = `${form.elements.descripcion.value.length} / 2000${desc < 10 ? ' · mínimo 10 caracteres' : ''}`;
  };
  let resumenPend = false;
  const pedirResumen = () => { if (resumenPend) return; resumenPend = true; requestAnimationFrame(() => { resumenPend = false; resumen(); }); };

  if (form) {
    form.addEventListener('input', pedirResumen);
    form.addEventListener('change', pedirResumen);
    form.addEventListener('click', pedirResumen);
    form.addEventListener('reset', () => setTimeout(() => { pintarArchivos(); resumen(); }, 0));
    form.elements.evidencias.addEventListener('change', pintarArchivos);
    form.querySelectorAll('[data-dias-atras]').forEach((b) => {
      b.onclick = () => { const f = new Date(`${hoy()}T00:00:00Z`); f.setUTCDate(f.getUTCDate() - Number(b.dataset.diasAtras)); form.elements.fecha.value = f.toISOString().slice(0, 10); form.elements.fecha.dispatchEvent(new Event('change', { bubbles: true })); };
    });
    const zona = form.querySelector('#sp-zona');
    ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (ev) => { ev.preventDefault(); zona.classList.add('encima'); }));
    ['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('encima')));
    zona.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const dt = new DataTransfer(); [...(form.elements.evidencias.files || []), ...(ev.dataTransfer.files || [])].forEach((x) => dt.items.add(x));
      form.elements.evidencias.files = dt.files; form.elements.evidencias.dispatchEvent(new Event('change', { bubbles: true }));
    });
    resumen();
    el.querySelector('#b-abrir-parte').onclick = () => abrirForm(true);
    el.querySelector('#b-cerrar-parte').onclick = () => { salirRectificacion(); abrirForm(false); };
    form.elements.consultor_id.addEventListener('change', pintarAvance);
    form.elements.fecha.addEventListener('change', () => { form.querySelector('#c-just').hidden = form.elements.fecha.value >= hoy(); if (!rectifica) pintarProfDia(); });
    el.querySelector('#b-cancelar-rect').onclick = () => { salirRectificacion(); form.reset(); form.elements.fecha.value = hoy(); pintarAvance(); };
    el.querySelectorAll('[data-parte-de]').forEach((b) => {
      b.onclick = async () => { salirRectificacion(); form.reset(); form.elements.fecha.value = hoy(); form.elements.consultor_id.value = b.dataset.parteDe; abrirForm(true); await pintarAvance(); form.elements.descripcion.focus({ preventScroll: true }); };
    });
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      error('');
      const boton = form.querySelector('button[type=submit]');
      const ops = rectifica ? opcionesRect() : null;
      const items = elegidas.filter((x) => x.av !== '').map((x) => { const f = filas.find((y) => claveFila(y) === x.clave); return { actividad_id: f.actividad_id, subactividad_indice: f.subactividad_indice, avance: Number(x.av), comentario: x.com.trim() || undefined }; });
      const sinAvance = elegidas.filter((x) => x.av === '').length;
      if (rectifica) {
        if (!ops.length) return error('Marque qué desea rectificar.');
        if (String(form.elements.motivo_rectificacion.value).trim().length < 5) return error('Indique el motivo de la rectificación (mínimo 5 caracteres).');
        if (ops.includes('avance') && !elegidas.length) return error('Elija en la lista la actividad que va a rectificar e indique su avance correcto.');
      }
      if (sinAvance) return error(`Indique el avance de ${sinAvance === 1 ? 'la actividad agregada o quítela' : `las ${sinAvance} actividades agregadas o quítelas`} de la lista.`);
      boton.disabled = true;
      try {
        const evidencias = [];
        for (const archivo of [...(form.elements.evidencias.files || [])].slice(0, 10)) evidencias.push(await subirEvidencia(archivo));
        const r = await api('POST', `/proyectos/${p.proyecto_id}/partes`, {
          consultor_id: Number(form.elements.consultor_id.value) || null, fecha: form.elements.fecha.value, descripcion: form.elements.descripcion.value,
          incidencias: form.elements.incidencias.value || undefined, riesgos: form.elements.riesgos.value || undefined, justificacion: form.elements.justificacion.value || undefined,
          rectifica_parte_id: rectifica || undefined, motivo_rectificacion: rectifica ? form.elements.motivo_rectificacion.value : undefined, items, evidencias,
        });
        aviso(`${rectifica ? `Rectificación del parte N.° ${rectifica} registrada como parte` : 'Parte'} N.° ${r.parte_id}${items.length ? ` con el avance de ${plural(items.length, 'actividad', 'actividades')}` : ''}`, 'exito');
        if (r.evidencias_pendientes && r.evidencias_pendientes.length) aviso(`No se guardó: ${r.evidencias_pendientes.join('; ')}`, 'error');
        // las cifras (banda, cobertura y avance) cambian con el parte: se vuelve a pintar la vista
        return vistaSupervision(el);
      } catch (err) {
        if (err.datos && err.datos.requiereJustificacion) form.querySelector('#c-just').hidden = false;
        error(err.message);
        fallo(err);
      } finally { boton.disabled = false; }
    });
  }

  // ---------------------------------------------------------------- bitácora de supervisión
  // Compacta: una línea por registro (hora, autor, profesional, resumen, avance y señales) que se despliega para ver el
  // detalle. Los partes rectificados no se listan aparte: van dentro de la corrección que los reemplaza. Se muestran los
  // días más recientes y «Ver días anteriores» trae más.
  const DIAS_POR_TANDA = 5;
  const horaDe = (x) => { try { return new Date(x.registrado_en).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Lima' }); } catch { return ''; } };
  const variacion = (i) => (i.avance_anterior === null || i.avance_anterior === undefined ? null : Math.round((Number(i.avance_reportado) - Number(i.avance_anterior)) * 100) / 100);
  const cadenaOriginal = (x) => { const l = []; let y = x; const vistos = new Set(); while (y && y.rectifica_parte_id && !vistos.has(y.parte_id)) { vistos.add(y.parte_id); y = partes.find((z) => z.parte_id === y.rectifica_parte_id); if (y) l.push(y); } return l; };
  const listaItems = (items) => `<ul class="sup-items">${items.map((i) => { const v = variacion(i);
    return `<li><span class="num mut2">${esc(i.numero)}</span><span class="sup-item-t">${esc(i.descripcion || '')}${i.comentario ? `<small>${esc(i.comentario)}</small>` : ''}</span>${v === null ? '<span></span>' : `<span class="acc-var${v < 0 ? ' baja' : v === 0 ? ' cero' : ''}">${v > 0 ? '+' : ''}${coma(v)} pp</span>`}<b class="num">${coma(i.avance_reportado)} %</b></li>`; }).join('')}</ul>`;
  const docs = (x) => (x.evidencias.length ? `<div class="acc-mini-docs">${x.evidencias.map((e) => `<button type="button" class="enlace acc-doc" data-evid="${e.documento_id}" data-parte="${x.parte_id}" title="Ver el documento">${esc(e.nombre)}</button>`).join('')}</div>` : '');

  const pintarHistorial = () => {
    const cont = el.querySelector('#historial');
    const coincide = (x) => (!filtro.prof || String(x.consultor_id) === filtro.prof) && (!filtro.autor || (filtro.autor === 'PROFESIONAL') === esProf(x)) && (!filtro.fecha || f10(x.fecha) === filtro.fecha);
    const ver = partes.filter((x) => coincide(x) && !x.rectificado_por.length); // los rectificados van dentro de su corrección
    const nRect = partes.filter((x) => coincide(x) && x.rectificado_por.length).length;
    const nEq = ver.filter((x) => !esProf(x)).length;
    el.querySelector('#bit-resumen').innerHTML = `${plural(ver.length, 'registro')} · ${nEq} del equipo · ${ver.length - nEq} del profesional${nRect ? ` · ${plural(nRect, 'rectificado', 'rectificados')} (dentro de su corrección)` : ''}${filtro.fecha ? ` · <button type="button" class="chip-filtro" id="b-quitar-fecha" aria-label="Quitar el filtro de fecha">${rotuloDia(filtro.fecha)} ✕</button>` : ''}`;
    const bq = el.querySelector('#b-quitar-fecha'); if (bq) bq.onclick = () => { filtro.fecha = ''; filtro.dias = DIAS_POR_TANDA; pintarHistorial(); pintarSeleccion(); };
    if (!ver.length) { cont.innerHTML = `<div class="vacio">${partes.length ? 'No hay registros con estos filtros.' : 'Aún no hay partes registrados.'}</div>`; return; }
    const porDia = new Map();
    for (const x of ver) { const k = f10(x.fecha); if (!porDia.has(k)) porDia.set(k, []); porDia.get(k).push(x); }
    const dias = [...porDia.entries()];
    const mostrar = filtro.dias || DIAS_POR_TANDA;
    const item = (x) => {
      const prof = esProf(x);
      const originales = cadenaOriginal(x);
      const chips = x.items.slice(0, 2).map((i) => { const v = variacion(i); return `<span class="sup-chip${v !== null && v < 0 ? ' baja' : ''}" title="${esc(i.descripcion || '')}">${esc(i.numero)} · ${coma(i.avance_reportado)} %</span>`; }).join('') + (x.items.length > 2 ? `<span class="sup-chip mas">+${x.items.length - 2}</span>` : '');
      return `<li class="sup-reg2${prof ? ' de-prof' : ' de-equipo'}"><details>
        <summary>
          <span class="sup-hora num">${horaDe(x)}</span>
          <span class="badge ${prof ? 'b-azul' : 'b-verde'}">${prof ? 'Profesional' : 'Equipo'}</span>
          <b class="sup-nom" title="${esc(x.nombres || '')}">${esc(x.clave || x.nombres || '')}</b>
          <span class="sup-res">${esc(x.descripcion)}</span>
          <span class="sup-senales">${chips}${x.incidencias ? '<span class="sup-chip aviso" title="Tiene incidencias">Incidencia</span>' : ''}${x.riesgos ? '<span class="sup-chip riesgo" title="Tiene riesgos">Riesgo</span>' : ''}${x.evidencias.length ? `<span class="sup-chip doc" title="${plural(x.evidencias.length, 'evidencia')}">📎 ${x.evidencias.length}</span>` : ''}${x.rectifica_parte_id ? `<span class="sup-chip corr" title="Rectifica el parte N.° ${x.rectifica_parte_id}">Corrige N.° ${x.rectifica_parte_id}</span>` : ''}</span>
        </summary>
        <div class="sup-reg2-cuerpo">
          <div class="sup-reg2-meta mut2">Parte N.° ${x.parte_id} · ${esc(x.nombres || '')} · registrado por ${esc(x.modificado_por)} el ${fh(x.registrado_en)}${puedeEd ? `<button type="button" class="btn peq" data-rectificar="${x.parte_id}">Rectificar</button>` : ''}</div>
          <div class="sup-reg-txt">${esc(x.descripcion)}</div>
          ${x.incidencias ? `<div class="sup-nota"><b>Incidencia</b>${esc(x.incidencias)}</div>` : ''}${x.riesgos ? `<div class="sup-nota riesgo"><b>Riesgo</b>${esc(x.riesgos)}</div>` : ''}${x.justificacion ? `<div class="mut2">Registro tardío: ${esc(x.justificacion)}</div>` : ''}
          ${x.items.length ? listaItems(x.items) : ''}${docs(x)}
          ${originales.map((o) => `<details class="sup-orig"><summary>Ver el parte N.° ${o.parte_id} que corrige <span class="mut2">(${esProf(o) ? 'profesional' : 'equipo'} · ${esc(o.modificado_por)} · ${fh(o.registrado_en)})</span></summary>
            <div class="sup-reg-txt">${esc(o.descripcion)}</div>${o.items.length ? listaItems(o.items) : ''}${docs(o)}</details>`).join('')}
        </div></details></li>`;
    };
    cont.innerHTML = dias.slice(0, mostrar).map(([f, xs]) => `<div class="sup-dia"><h3 class="sup-dia-t"><span>${rotuloDia(f)}</span>${ff(f)}${f === ref ? ' <span class="badge b-azul">Hoy</span>' : ''}<span class="mut2">${plural(xs.length, 'registro')}</span></h3><ol class="sup-linea">${xs.map(item).join('')}</ol></div>`).join('')
      + (dias.length > mostrar ? `<div class="sup-mas-dias"><button type="button" class="btn peq" id="b-mas-dias">Ver días anteriores</button><span class="mut2">${plural(dias.length - mostrar, 'día más', 'días más')} con registros</span></div>` : '');
    const bm = cont.querySelector('#b-mas-dias'); if (bm) bm.onclick = () => { filtro.dias = mostrar + DIAS_POR_TANDA; pintarHistorial(); };
    cont.querySelectorAll('[data-evid]').forEach((b) => {
      b.onclick = () => { const x = partes.find((y) => y.parte_id === Number(b.dataset.parte)); const e = x && x.evidencias.find((y) => y.documento_id === Number(b.dataset.evid)); if (e) verDocumento(e); };
    });
    cont.querySelectorAll('[data-rectificar]').forEach((b) => {
      b.onclick = () => entrarRectificacion(partes.find((y) => y.parte_id === Number(b.dataset.rectificar)));
    });
  };
  const pintarSeleccion = () => el.querySelectorAll('[data-celda]').forEach((b) => b.classList.toggle('sel', b.dataset.fecha === filtro.fecha && b.dataset.celda === filtro.prof));
  el.querySelector('#filtro-prof').onchange = (e) => { filtro.prof = e.target.value; filtro.dias = 0; pintarHistorial(); pintarSeleccion(); };
  el.querySelectorAll('[data-autor]').forEach((b) => {
    b.onclick = () => { filtro.autor = b.dataset.autor; filtro.dias = 0; el.querySelectorAll('[data-autor]').forEach((y) => y.setAttribute('aria-pressed', String(y === b))); pintarHistorial(); };
  });
  el.querySelectorAll('[data-celda]').forEach((b) => {
    b.onclick = () => {
      filtro.prof = b.dataset.celda; filtro.fecha = b.dataset.fecha; el.querySelector('#filtro-prof').value = filtro.prof;
      pintarHistorial(); pintarSeleccion();
      el.querySelector('#t-bitacora').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    };
  });
  pintarHistorial();
}
