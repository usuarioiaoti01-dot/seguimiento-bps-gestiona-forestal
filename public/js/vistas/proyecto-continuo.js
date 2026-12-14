// PROYECTO CONTINUO (continuidad de uno anterior, db/23): se registra con todos sus datos —el usuario los escribe y
// los documentos los complementan— y con su LÍNEA BASE, el documento que guía y controla la incorporación de los
// profesionales y sus planes de trabajo. Cada documento que se sube lo lee el asistente (o la lectura directa de las
// tablas y del texto) y propone lo útil; nada se graba hasta confirmar. El proyecto inmediato sigue en proyectos.js.
import { api, esc, ff, modal, aviso, fallo, opciones, ICONOS } from '../util.js';
import { cargarProyectos, pintarSelectorProyecto } from './proyectos.js';
import { SIT, ORDEN_SIT, GRUPOS_SIT, sitDe, estiloSit, insigniaSit, contarSit, enGrupo, porRequerimiento, responsableEs, listaTareas, aniosOfrecidos } from './linea-base-comun.js';
import { selectorLineaBase, tomarDeLineaBase } from './lineas-base.js';

const DIA = 86400000;
const aDiaN = (s) => Math.floor(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / DIA);
const deDia = (n) => new Date(n * DIA).toISOString().slice(0, 10);
const MODALIDADES_CONTINUO = ['ORDEN_SERVICIO', 'CONTRATO_ADENDAS'];
// el proyecto continuo admite los cuatro documentos, cualquiera sea la modalidad
const DOCS = [['ORDEN_SERVICIO', 'Orden de Servicio', 'la Orden de Servicio'], ['TDR', 'Términos de Referencia', 'los Términos de Referencia'], ['CONTRATO', 'Contrato', 'el contrato'], ['ADENDA', 'Adenda', 'la adenda']];
const docsDe = () => DOCS;
const DETALLE_DOC = { ORDEN_SERVICIO: 'PDF · confidencial: la ven el Director OTI y el equipo', CONTRATO: 'PDF · confidencial: lo ven el Director OTI y el equipo', TDR: 'PDF, hasta 15 MB', ADENDA: 'PDF, hasta 15 MB' };
export const FORMATOS_LB = '.xlsx,.csv,.xml,.pdf,.docx';
const ORIGEN = { IA: 'el asistente de IA', TABLA: 'las columnas del cronograma', TEXTO: 'el texto del documento', CONSOLIDADO: 'las columnas del consolidado del desarrollo' };
const hoy = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10); // fecha de Lima (UTC−5)

/** Sube un archivo temporal (1 hora en el servidor). `formato`: null (PDF) o 'linea_base'. */
export async function subirArchivo(archivo, rotulo, formato = null) {
  const r = await fetch(`/api/documentos/temporales${formato ? `?formato=${formato}` : ''}`, { method: 'POST', headers: { 'Content-Type': archivo.type || 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  const t = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${rotulo[0].toUpperCase()}${rotulo.slice(1)}: ${t.error || `Error ${r.status}`}`);
  return t.token;
}

// Estado de cada requerimiento de la línea base (lo trabajado, lo pendiente por completar, lo que no se llegó a completar)
export const ESTADO_LB = { CONCLUIDO: ['Concluido', 'b-verde'], PENDIENTE: ['Pendiente por completar', 'b-ambar'], NO_COMPLETADO: ['No se llegó a completar', 'b-rojo'] };
export const insigniaEstadoLb = (e) => { const [t, c] = ESTADO_LB[e] || ['Sin estado', 'b-gris']; return `<span class="badge ${c}">${t}</span>`; };
const corto = (s, n = 90) => { const t = String(s || ''); return t ? `<span title="${esc(t)}">${esc(t.length > n ? `${t.slice(0, n)}…` : t)}</span>` : '<span class="mut2">—</span>'; };

const T11 = 'font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted)';
const tamano = (b) => (!b ? '' : b < 1048576 ? ` · ${Math.max(1, Math.round(b / 1024))} KB` : ` · ${(b / 1048576).toFixed(1).replace('.', ',')} MB`);
const incluidas = (lista) => lista.filter((e) => !e.__fuera);
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

/** Resumen por grupo (lo trabajado, pendiente, no completado) con una insignia por situación. */
function gruposLb(lista) {
  const inc = incluidas(lista); const c = contarSit(inc);
  return GRUPOS_SIT.map((g) => `<div style="border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><b style="font-size:13px">${g.t}</b><span style="font-size:20px;font-weight:700">${enGrupo(inc, g.k).length}</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:4px">${ORDEN_SIT.filter((k) => SIT[k].g === g.k).map((k) => `<span class="badge" style="${estiloSit(k)}">${c[k]} · ${esc(SIT[k].corto)}</span>`).join('')}</div></div>`).join('');
}

/** Año de un requerimiento en la vista previa del registro de la línea base (db/26): «Varios» si sus actividades difieren. */
function selectorAnio(q, k, ref) {
  const a = [...new Set(q.acts.map((e) => e.anio))];
  const anios = [...new Set([...aniosOfrecidos(ref), ...a.filter(Boolean)])].sort();
  return `<select data-anio-req="${k}" aria-label="Año del requerimiento ${esc(q.codigos)}" title="Año al que corresponde" style="padding:4px 6px;font-size:13px">${opciones(anios.map((x) => [x, x]), a.length === 1 ? a[0] : '')}${a.length > 1 ? '<option value="" selected>Varios</option>' : ''}</select>`;
}

/**
 * Vista previa de la línea base leída (diseño «Paso2»): documento, columnas reconocidas, clasificación en 3 grupos con
 * las 7 situaciones, aviso de hallazgos y lista por requerimiento con «Incluir» en el requerimiento y en la actividad.
 */
export function tablaLineaBase(lista, lb = {}) {
  if (!lista.length) return '<p class="mut2" style="margin:6px 0 0">Sin actividades leídas.</p>';
  const reqs = porRequerimiento(lista);
  const conHallazgos = lista.filter((e) => (e.hallazgos || []).length).length;
  const col = lb.columnas ? lb.columnas.filter((c) => c.reconocida) : null;
  const archivo = lb.archivo ? `<div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:12px 14px;border:1px solid var(--line-strong);border-radius:10px;background:var(--brand-soft)">
      <span aria-hidden="true" style="color:var(--brand-ink)">${ICONOS.adendas}</span>
      <div style="flex:1 1 260px;min-width:0"><b style="display:block;font-size:13px;overflow-wrap:anywhere">${esc(lb.archivo.name)}</b><span class="mut2" style="font-size:12px">${tamano(lb.archivo.size).slice(3)}${lb.hoja ? ` · hoja «${esc(lb.hoja)}»` : ''}${lb.fecha_corte ? ` · corte: ${ff(lb.fecha_corte)}` : ''}</span></div>
      <button type="button" class="btn peq" data-cambiar-lb>Cambiar archivo</button></div>` : '';
  return `${archivo}
    ${col ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:12px"><span style="${T11}">Columnas reconocidas · ${col.length} de ${lb.columnas.length}</span>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:6px">${lb.columnas.map((c) => `<div style="display:flex;gap:8px;align-items:center;padding:6px 10px;border:1px solid var(--line);border-radius:8px;font-size:12px;line-height:16px"><span style="color:${c.reconocida ? 'var(--ok)' : 'var(--risk)'};font-weight:700">${c.reconocida ? '✓' : '✕'}</span><span style="font-weight:600">${esc(c.doc)}</span><span aria-hidden="true" class="mut2">→</span><span style="color:var(--brand-ink)">${esc(c.app)}</span></div>`).join('')}</div></div>` : ''}
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px"><span style="${T11}" id="lb-leido">Así se leyó · ${plural(reqs.length, 'requerimiento', 'requerimientos')}, ${plural(lista.length, 'actividad', 'actividades')}</span>
      <div id="lb-grupos" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px">${gruposLb(lista)}</div></div>
    ${conHallazgos ? `<div style="display:flex;gap:10px;align-items:flex-start;padding:10px 14px;margin-top:12px;border-radius:8px;background:var(--warn-fill);color:var(--warn-ink);font-size:13px;line-height:18px"><span aria-hidden="true" style="font-weight:700">▲</span><span><b>${plural(conHallazgos, 'fila tiene', 'filas tienen')} datos por aclarar</b> (estado que no coincide con el avance, sin código, varios responsables). Puede registrarlas así y depurarlas después en «Línea base › Revisión de consistencia»; están marcadas con ▲.</span></div>` : ''}
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px"><span style="${T11}">Vista previa por requerimiento</span><span style="font-size:13px;font-weight:600" id="lb-contador"></span></div>
      <div style="border:1px solid var(--line-strong);border-radius:10px;max-height:460px;overflow:auto"><div style="min-width:720px">
      ${reqs.map((q, k) => `<div style="display:grid;grid-template-columns:28px 110px minmax(0,1fr) auto${lb.anioRef ? ' 96px' : ''};gap:10px;align-items:center;padding:9px 12px;border-top:${k ? '1px solid var(--line)' : '0'};background:var(--surface-sunk)">
        <input type="checkbox" data-req="${k}" aria-label="Incluir requerimiento ${esc(q.codigos)}"><b style="color:var(--brand-ink)">${esc(q.codigos)}</b><span style="font-weight:600;font-size:13px;line-height:18px">${esc(q.nombre)}</span><span class="mut2" style="font-size:12px">${plural(q.acts.length, 'actividad', 'actividades')}</span>${lb.anioRef ? selectorAnio(q, k, lb.anioRef) : ''}</div>
        ${q.acts.map((e) => { const n = lista.indexOf(e); const s = sitDe(e); const h = (e.hallazgos || []).length; return `<div data-fila-act="${n}" style="display:grid;grid-template-columns:28px minmax(0,1fr) 150px 170px 60px;gap:10px;align-items:center;padding:7px 12px 7px 50px;border-top:1px dashed var(--line);font-size:13px;line-height:18px">
          <input type="checkbox" data-act="${n}" data-de-req="${k}" ${e.__fuera ? '' : 'checked'} aria-label="Incluir actividad">
          <span style="display:flex;flex-direction:column;gap:3px"><span${h ? ` title="${esc(e.hallazgos.join(' · '))}"` : ''}>${h ? '<span style="color:var(--warn-ink);font-weight:700">▲ </span>' : ''}${esc(e.nombre)}</span>${listaTareas(e)}</span>
          <span class="mut2">${esc(e.responsable || '—')}</span><span>${insigniaSit(s, true)}</span>
          <span style="text-align:right;font-weight:600">${Math.round(Number(e.avance_corte ?? 0))} %${e.avance_inferido ? '*' : ''}</span></div>`; }).join('')}`).join('')}
      </div></div>
      <span class="mut2" style="font-size:12px">Lo concluido y validado entra como referencia: muestra lo hecho, pero no se asigna ni se exige en el plan.${lista.some((e) => e.avance_inferido) ? ' * Avance inferido: el documento no trae porcentaje.' : ''}</span>
    </div>`;
}

/** Casillas de la vista previa: el requerimiento marca o desmarca todas sus actividades. Actualiza sin repintar. */
export function enlazarTablaLineaBase(raiz, lista, alCambiar = () => {}) {
  const reqs = porRequerimiento(lista);
  const actualizar = () => {
    reqs.forEach((q, k) => {
      const c = raiz.querySelector(`[data-req="${k}"]`); if (!c) return;
      const n = q.acts.filter((e) => !e.__fuera).length;
      c.checked = n > 0; c.indeterminate = n > 0 && n < q.acts.length;
    });
    raiz.querySelectorAll('[data-fila-act]').forEach((fila) => { fila.style.opacity = lista[Number(fila.dataset.filaAct)].__fuera ? '.45' : ''; });
    const g = raiz.querySelector('#lb-grupos'); if (g) g.innerHTML = gruposLb(lista);
    const c = raiz.querySelector('#lb-contador'); if (c) c.textContent = `${incluidas(lista).length} de ${lista.length} actividades incluidas`;
    alCambiar();
  };
  raiz.querySelectorAll('[data-act]').forEach((c) => { c.onchange = () => { lista[Number(c.dataset.act)].__fuera = !c.checked; actualizar(); }; });
  // año del requerimiento (registro de la línea base, db/26): se aplica a todas sus actividades
  raiz.querySelectorAll('[data-anio-req]').forEach((s) => { s.onchange = () => { if (!s.value) return; reqs[Number(s.dataset.anioReq)].acts.forEach((e) => { e.anio = Number(s.value); e.__anioFijo = true; }); actualizar(); }; });
  raiz.querySelectorAll('[data-req]').forEach((c) => { c.onchange = () => { reqs[Number(c.dataset.req)].acts.forEach((e) => { e.__fuera = !c.checked; }); raiz.querySelectorAll(`[data-de-req="${c.dataset.req}"]`).forEach((x) => { x.checked = c.checked; }); actualizar(); }; });
  actualizar();
}

/** Zona de carga de un documento (clic o arrastrar). */
const zona = (tipo, nombre, detalle, accept = 'application/pdf,.pdf') => `<label class="zona" data-zona="${tipo}"><input type="file" name="__${tipo}" accept="${accept}" aria-label="${esc(nombre)}">
  <span class="zona-ico">${ICONOS.adendas}</span><span class="zona-txt"><b>${esc(nombre)}</b><small>${esc(detalle)}</small>
  <span class="zona-arch" data-arch data-vacio="Arrastre el archivo aquí o pulse para elegirlo">Arrastre el archivo aquí o pulse para elegirlo</span></span></label>`;

// db/27: conformación del proyecto (se elige al registrarlo; se cambia con «Editar»)
const CONFORMACION = [
  ['INDIVIDUAL', 'Proyecto individual', 'Por profesional: lo desarrolla un solo profesional. Al registrarlo se ofrece registrar a ese profesional.'],
  ['GRUPAL', 'Proyecto grupal', 'Agrupa a varios profesionales al mismo tiempo; se incorporan después, cada uno con su contratación.'],
];

function formContinuo(areas, mods, v) {
  const mod = mods.find((m) => m.codigo === v.modalidad) || mods[0];
  return `<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start"><div class="reg" style="flex:999 1 560px;min-width:0">
    <p class="mut" style="margin:0 0 4px"><b>Proyecto continuo:</b> continúa uno anterior. Registre sus datos —también si es individual o grupal— y su periodo; los documentos los complementan y la <b>línea base</b> (opcional) guiará la incorporación de los profesionales y sus planes de trabajo.</p>
    <section class="reg-paso"><span class="reg-num">1</span><div class="reg-cont"><h3>Datos del proyecto</h3><div class="form">
      <div class="campo ancho"><label for="c-nombre">Nombre del proyecto</label><input id="c-nombre" name="nombre" value="${esc(v.nombre || '')}" maxlength="300" required placeholder="Denominación del proyecto o servicio"></div>
      <div class="campo"><label for="c-unidad">Unidad usuaria (quien requiere)</label><input id="c-unidad" name="unidad_usuaria" value="${esc(v.unidad_usuaria || '')}" maxlength="200"></div>
      <div class="campo"><label for="c-fin">Financiador / cooperante</label><input id="c-fin" name="financiador" value="${esc(v.financiador || '')}" maxlength="150" placeholder="Ej.: Presupuesto OTI, KfW, BID"></div>
      <div class="campo"><label for="c-area">Gestión del proyecto</label><select id="c-area" name="area_tecnica"><option value="">— Seleccione —</option>${opciones(areas.map((x) => [x, x]), v.area_tecnica)}</select></div>
      <div class="campo ancho"><label for="c-obj">Objetivo</label><textarea id="c-obj" name="objetivo" maxlength="1000" rows="3" placeholder="Qué se busca lograr con el proyecto">${esc(v.objetivo || '')}</textarea></div>
      <div class="campo ancho"><label for="c-desc">Descripción</label><textarea id="c-desc" name="descripcion" maxlength="1000" rows="3" placeholder="Alcance: qué comprende y qué continúa del proyecto anterior">${esc(v.descripcion || '')}</textarea></div>
      <fieldset class="campo ancho" style="border:0;padding:0;margin:0"><legend style="font-weight:600;font-size:13px;margin-bottom:6px">¿Cómo se conforma el proyecto?</legend>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:10px">${CONFORMACION.map(([k, t, d]) => `<label class="opcion-conf" style="display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line-strong);border-radius:10px;cursor:pointer;background:var(--surface)">
          <input type="radio" name="conformacion" value="${k}" ${v.conformacion === k ? 'checked' : ''} style="margin-top:3px;width:auto;min-width:0;flex:none"><span><b>${t}</b><span class="mut2" style="display:block;font-size:12px;line-height:16px">${d}</span></span></label>`).join('')}</div></fieldset>
    </div></div></section>
    <section class="reg-paso"><span class="reg-num">2</span><div class="reg-cont" style="min-width:0"><h3>Línea base <span class="etq-oblig">· opcional</span></h3>
      <p class="mut2">Tome lo que corresponde a este proyecto de las <b>líneas base registradas</b> por el Director OTI: una completa o parte de ella, de uno o más años. Luego elija al <b>profesional</b> entre los responsables que figuran en la línea base o regístrelo con sus documentos; con eso, el asistente cruza la línea base con los datos del proyecto y del profesional y propone lo que le corresponde. Usted decide. Si aún no corresponde, tómela después desde «Línea base» del proyecto.</p>
      <div id="lb-sel" style="min-width:0"><p class="mut2">Cargando las líneas base registradas…</p></div></div></section>
    <section class="reg-paso"><span class="reg-num">3</span><div class="reg-cont"><h3>Periodo</h3>
      <p class="mut2">La fecha de registro es la del alta del proyecto en el sistema; la de inicio es cuando empieza el proyecto y puede ser otra o quedar para después.</p>
      <div class="form form-3">
        <div class="campo"><label for="c-reg">Fecha de registro</label><input id="c-reg" type="date" name="fecha_registro" value="${esc(v.fecha_registro || hoy())}" max="${hoy()}"></div>
        <div class="campo" style="grid-column: span 2"><label for="c-igual">¿La fecha de inicio es la misma que la de registro?</label><select id="c-igual" name="__inicio_igual">${opciones([['SI', 'Sí, el proyecto inicia en la fecha de registro'], ['NO', 'No, inicia en otra fecha']], v.__inicio_igual || 'SI')}</select></div>
      </div>
      <div class="campo" id="c-cuando-campo" hidden><label for="c-cuando">Fecha de inicio</label><select id="c-cuando" name="__inicio_cuando">${opciones([['AHORA', 'Registrarla ahora'], ['DESPUES', 'Dejarla para registrarla después']], v.__inicio_cuando || 'AHORA')}</select></div>
      <div class="form form-3" id="c-periodo">
        <div class="campo"><label for="c-ini">Inicio</label><input id="c-ini" type="date" name="fecha_inicio" value="${esc(v.fecha_inicio || '')}"></div>
        <div class="campo"><label for="c-plazo">Plazo (días calendario)</label><input id="c-plazo" type="number" min="1" max="3650" step="1" name="plazo_dias" value="${esc(v.plazo_dias ?? '')}"></div>
        <div class="campo"><span class="lbl">Fin (calculado)</span><output class="reg-fin" id="c-fin-calc" aria-live="polite">—</output></div>
      </div>
      <p class="mut2" id="c-periodo-nota">Fin = inicio + plazo − 1, en días calendario.</p></div></section>
    <section class="reg-paso"><span class="reg-num">4</span><div class="reg-cont"><h3>Documentos que complementan <span class="etq-oblig">· opcionales</span></h3>
      <p class="mut2">Orden de Servicio, Términos de Referencia, contrato y adenda. Al subir cada uno, el asistente completa los datos que falten y avisa dónde el documento difiere de lo escrito (lo escrito no se reemplaza).</p>
      <div class="reg-docs" style="grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))">${DOCS.map(([t, n]) => zona(t, n, DETALLE_DOC[t])).join('')}</div>
      <p class="mut2" id="doc-estado" role="status"></p>
      <ul class="reg-dif" id="doc-dif" hidden aria-label="Diferencias con lo registrado"></ul><ul class="reg-info" id="doc-info" hidden></ul><ul class="reg-adv" id="doc-adv" hidden></ul></div></section>
    <section class="reg-paso"><span class="reg-num">5</span><div class="reg-cont"><h3>Modalidad</h3>
      <div class="campo"><select name="modalidad" aria-label="Modalidad">${opciones(mods.map((m) => [m.codigo, m.nombre]), mod.codigo)}</select></div>
      <p class="desc-mod" id="c-desc-mod">${esc(mod.descripcion)}</p>
      <div class="campo" id="c-atipico" ${mod.atipico ? '' : 'hidden'}><label>Motivo del caso atípico (obligatorio)</label><textarea name="motivo_atipico" maxlength="500">${esc(v.motivo_atipico || '')}</textarea></div></div></section>
    <p class="reg-nota mut2">El código (PRY-AAAA-NNN) lo asigna el sistema. Después de registrarlo, asigne su equipo, incorpore a sus profesionales y asígneles sus entregables desde «Línea base».</p>
    <p class="reg-error" id="reg-error" role="alert" hidden></p>
  </div>
  <aside aria-label="Resumen del registro" id="c-resumen" style="flex:1 1 240px;min-width:220px;max-width:340px;position:sticky;top:0;background:var(--surface);border:1px solid var(--line-strong);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:10px"></aside></div>`;
}

function enlazarContinuo(velo, { mods, archivos, subidos, lb }) {
  const form = velo.querySelector('form');
  const el = (n) => form.elements[n];
  const $ = (s) => velo.querySelector(s);
  const modalidad = () => el('modalidad').value;
  const conf = () => (form.querySelector('[name=conformacion]:checked') || {}).value || '';
  // periodo
  const pintarFin = () => { const ini = el('fecha_inicio').value; const n = Number(el('plazo_dias').value); $('#c-fin-calc').textContent = ini && Number.isInteger(n) && n >= 1 ? ff(deDia(aDiaN(ini) + n - 1)) : ini ? 'Indique el plazo' : 'Indique el inicio'; };
  // fecha de inicio: igual a la de registro (se copia y no se edita), otra registrada ahora, o para después
  const inicioIgual = () => el('__inicio_igual').value === 'SI';
  const inicioDespues = () => !inicioIgual() && el('__inicio_cuando').value === 'DESPUES';
  const pintarPeriodo = () => {
    $('#c-cuando-campo').hidden = inicioIgual();
    $('#c-periodo').hidden = inicioDespues();
    el('fecha_inicio').readOnly = inicioIgual();
    if (inicioIgual()) el('fecha_inicio').value = el('fecha_registro').value;
    $('#c-periodo-nota').textContent = inicioDespues() ? 'La fecha de inicio y el plazo se registran después, con «Editar» en Administrar proyectos.' : 'Fin = inicio + plazo − 1, en días calendario.';
    pintarFin();
  };
  el('fecha_registro').addEventListener('input', pintarPeriodo); el('__inicio_igual').addEventListener('change', pintarPeriodo); el('__inicio_cuando').addEventListener('change', pintarPeriodo);
  el('fecha_inicio').addEventListener('input', pintarFin); el('plazo_dias').addEventListener('input', pintarFin); pintarPeriodo();
  // modalidad
  el('modalidad').addEventListener('change', () => {
    const m = mods.find((x) => x.codigo === modalidad());
    $('#c-desc-mod').textContent = m ? m.descripcion : ''; $('#c-atipico').hidden = !(m && m.atipico);
  });
  // lo propuesto por un documento se resalta hasta que el usuario lo edita; lo ya escrito no se reemplaza
  form.addEventListener('input', (e) => { if (e.target.classList.contains('leido')) { e.target.classList.remove('leido'); const etq = e.target.closest('.campo')?.querySelector('.etq-leido'); if (etq) etq.remove(); } });
  const poner = (c, valor) => { c.value = valor; c.dispatchEvent(new Event('input')); c.classList.add('leido'); const lbl = c.closest('.campo')?.querySelector('label'); if (lbl && !lbl.querySelector('.etq-leido')) lbl.insertAdjacentHTML('beforeend', ' <span class="etq-leido">Leído del documento</span>'); };
  const proponer = (n, valor) => { const c = el(n); if (!c || valor === null || valor === undefined || valor === '') return null; if (String(c.value) === String(valor)) return null; if (c.value && !c.classList.contains('leido')) return 'distinto'; poner(c, valor); return 'puesto'; };
  const ETIQUETAS = { nombre: 'Nombre', unidad_usuaria: 'Unidad usuaria', financiador: 'Financiador', plazo_dias: 'Plazo (días calendario)', objetivo: 'Objetivo', descripcion: 'Descripción' };
  const dif = $('#doc-dif');
  dif.addEventListener('click', (e) => { const b = e.target.closest('[data-usar]'); if (!b) return; poner(el(b.dataset.usar), b.dataset.valor); pintarFin(); b.closest('li').remove(); if (!dif.querySelector('li')) dif.hidden = true; });

  // ---------------------------------------------------------------- profesional(es) del proyecto (paso 2)
  // Se elige entre los responsables que figuran en la línea base o se registra; en ambos casos se adjuntan sus documentos
  // (TDR, Orden de Servicio, adenda o contrato; uno o varios), que se analizan al adjuntarlos. El asistente de la línea
  // base se habilita cuando el profesional está completo (o si se continúa sin profesional).
  lb.profs = lb.profs || []; // [{ origen: 'LB'|'NUEVO', nombres, perfil, archivos: [{ file, tipo, token }], leido, leyendo }]
  const individual = () => conf() === 'INDIVIDUAL';
  const partesResp = (r) => String(r || '').split(/\s*(?:[/,;|&+]|\s-\s|\by\b)\s*/i).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 5);
  const responsablesLB = () => {
    const m = new Map();
    (lb.selector ? lb.selector.visibles() : []).forEach((e) => partesResp(e.responsable).forEach((n) => {
      const k = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); const x = m.get(k) || { nombre: n, total: 0, abiertas: 0 }; // sin distinguir tildes
      if (/[^\x00-\x7f]/.test(n) && !/[^\x00-\x7f]/.test(x.nombre)) x.nombre = n; // se muestra la forma con tildes
      x.total += 1; if (sitDe(e) !== 'CONCLUIDO') x.abiertas += 1; m.set(k, x);
    }));
    return [...m.values()].sort((a, b) => b.abiertas - a.abiertas || a.nombre.localeCompare(b.nombre));
  };
  const delProf = (pf) => (lb.selector ? lb.selector.visibles() : []).filter((e) => pf.nombres && String(pf.nombres).trim().length >= 5 && responsableEs(e.responsable, pf.nombres));
  const TIPOS_PROF = [['TDR', 'TDR'], ['ORDEN_SERVICIO', 'Orden de Servicio'], ['ADENDA', 'Adenda'], ['CONTRATO', 'Contrato']];
  const tipoPorNombre = (n) => { const x = String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return /\btdr\b|terminos/.test(x) ? 'TDR' : /adenda/.test(x) ? 'ADENDA' : /orden[\s_-]*de[\s_-]*servicio|\bos[\s_-]*\d|^os\b/.test(x) ? 'ORDEN_SERVICIO' : /contrato/.test(x) ? 'CONTRATO' : ''; };
  let slotProf = null;
  const leidoTexto = (r) => [r.numero_os ? `Orden de Servicio N.° ${r.numero_os}` : null, r.numero_contrato ? `Contrato N.° ${r.numero_contrato}` : null,
    r.adenda ? `Adenda${r.adenda.numero ? ` N.° ${String(r.adenda.numero).padStart(2, '0')}` : ''}${r.adenda.fecha_inicio && r.adenda.fecha_fin ? ` del ${ff(r.adenda.fecha_inicio)} al ${ff(r.adenda.fecha_fin)}` : ''}` : null,
    r.plazo_dias ? `plazo de ${r.plazo_dias} días` : null, (r.entregables || []).length ? `${r.entregables.length} entregable(s)` : null, r.titulo_tdr ? `objeto: ${r.titulo_tdr.length > 120 ? `${r.titulo_tdr.slice(0, 120)}…` : r.titulo_tdr}` : null].filter(Boolean).join(' · ');
  const pintarProf = () => {
    if (!slotProf) return;
    const resp = responsablesLB();
    const ya = (n) => lb.profs.some((pf) => responsableEs(n, pf.nombres) || String(pf.nombres || '').toLowerCase() === n.toLowerCase());
    const tarjeta = (pf, i) => {
      const suyas = delProf(pf); const abiertas = suyas.filter((e) => sitDe(e) !== 'CONCLUIDO').length;
      return `<div data-pf="${i}" style="border:1px solid var(--line);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;background:var(--surface-sunk)">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>Profesional${individual() ? '' : ` ${i + 1}`}</b><span class="badge" style="background:${pf.origen === 'LB' ? 'var(--brand-soft);color:var(--brand-ink)' : 'var(--today-fill);color:var(--today)'}">${pf.origen === 'LB' ? 'Figura en la línea base' : 'Registrado aquí'}</span><button type="button" class="btn peq b-peligro" data-pf-quitar="${i}" style="margin-left:auto">Quitar</button></div>
        <div class="form"><div class="campo ancho"><label>Nombres y apellidos</label><input data-pf-campo="nombres" data-i="${i}" maxlength="150" value="${esc(pf.nombres || '')}" placeholder="Como figura en su contrato u Orden de Servicio"></div>
          <div class="campo ancho"><label>Perfil / servicio</label><input data-pf-campo="perfil" data-i="${i}" maxlength="200" value="${esc(pf.perfil || '')}" placeholder="Ej.: Analista programador"></div></div>
        <label class="zona" data-pf-zona="${i}" style="min-height:0"><input type="file" multiple accept="application/pdf,.pdf" data-pf-docs="${i}" aria-label="Documentos del profesional">
          <span class="zona-ico">${ICONOS.adendas}</span><span class="zona-txt"><b>Documentos del profesional</b><small>TDR, Orden de Servicio, adenda o contrato · PDF, uno o varios</small><span class="zona-arch">Arrastre los PDF aquí o pulse para elegirlos</span></span></label>
        ${(pf.archivos || []).length ? `<ul style="margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px">${pf.archivos.map((a, j) => `<li style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px"><span style="flex:1 1 220px;min-width:0;overflow-wrap:anywhere">📄 ${esc(a.file.name)}</span>
          <select data-pf-tipo="${i}:${j}" aria-label="Qué documento es" style="font-size:12px;padding:3px 6px"><option value="">¿Qué documento es?</option>${opciones(TIPOS_PROF, a.tipo || '')}</select><button type="button" class="btn peq" data-pf-qdoc="${i}:${j}">Quitar</button></li>`).join('')}</ul>` : ''}
        ${pf.leyendo ? '<span class="mut2" style="font-size:12px" role="status">El asistente está analizando los documentos…</span>' : pf.leido ? `<span style="font-size:12px;line-height:17px"><b>Leído${pf.leido.origen === 'IA' ? ' con el asistente' : ''}:</b> ${esc(leidoTexto(pf.leido) || 'sin datos reconocibles')}${pf.leido.nombres && !responsableEs(pf.nombres, pf.leido.nombres) && !responsableEs(pf.leido.nombres, pf.nombres) ? ` · <span style="color:var(--warn-ink)">▲ El documento es de ${esc(pf.leido.nombres)}</span>` : ''}</span>${(pf.leido.advertencias || []).length ? `<ul class="reg-adv" style="margin:0">${pf.leido.advertencias.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}` : ''}
        ${String(pf.nombres || '').trim().length >= 5 ? `<span style="font-size:12px;color:${suyas.length ? 'var(--ok-ink)' : 'var(--ink-muted)'}">${suyas.length ? `✓ En la línea base elegida figura como responsable de ${suyas.length} actividad(es) (${abiertas} pendiente(s)).` : 'No figura como responsable en la línea base elegida: el asistente lo relacionará por su perfil y sus documentos.'}</span>` : ''}</div>`;
    };
    slotProf.innerHTML = `<div style="border:1px solid var(--line-strong);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px;background:var(--surface)">
      <div><span style="font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted)">${individual() ? 'Profesional del proyecto' : 'Profesionales del proyecto'}</span>
        <p class="mut2" style="margin:4px 0 0;font-size:12px">${resp.length ? 'Elija al profesional entre los responsables que figuran en la línea base o registre a otro.' : 'La línea base elegida no trae los nombres de los profesionales: regístrelo.'} Adjunte sus documentos (TDR, Orden de Servicio, adenda o contrato): se analizan al adjuntarlos y, al registrar el proyecto, se usan para registrarlo.</p></div>
      ${resp.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${resp.slice(0, 30).map((x, i) => `<button type="button" class="btn peq ${ya(x.nombre) ? 'b-suave' : ''}" data-pf-lb="${i}" ${ya(x.nombre) ? 'disabled' : ''} title="${x.total} actividad(es) a su nombre">${ya(x.nombre) ? '✓ ' : ''}${esc(x.nombre)} <span class="mut2">· ${x.abiertas} pendiente(s)</span></button>`).join('')}</div>` : ''}
      ${lb.profs.map(tarjeta).join('')}
      ${individual() && lb.profs.length > 1 ? '<p class="reg-error" style="margin:0">El proyecto es individual: deje un solo profesional.</p>' : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${individual() && lb.profs.length ? '' : `<button type="button" class="btn peq b-suave" data-pf-nuevo>＋ ${resp.length ? 'Registrar un profesional que no figura en la línea base' : 'Registrar profesional'}</button>`}
        <label class="mut2" style="display:flex;gap:6px;align-items:center;font-size:12px;margin-left:auto"><input type="checkbox" data-pf-sin ${lb.sinProf ? 'checked' : ''}> Continuar sin profesional por ahora</label></div></div>`;
    slotProf._resp = resp;
  };
  const cambioProf = () => { pintarProf(); if (lb.selector) lb.selector.refrescar(); pintarResumen(); };
  const analizarProf = async (i) => {
    const pf = lb.profs[i]; if (!pf) return;
    if (!pf.archivos.length) { pf.leido = null; cambioProf(); return; }
    pf.leyendo = true; cambioProf();
    try {
      for (const a of pf.archivos) if (!a.token) a.token = await subirArchivo(a.file, 'el documento del profesional');
      const r = await api('POST', '/profesionales/leer-documentos', { documentos: pf.archivos.map((a) => ({ token: a.token, tipo: a.tipo || undefined })) });
      pf.leido = r;
      (r.documentos || []).forEach((x, j) => { if (pf.archivos[j] && !pf.archivos[j].tipo && x.tipo) pf.archivos[j].tipo = x.tipo; });
      if (r.nombres && (!String(pf.nombres || '').trim() || (pf.origen === 'NUEVO' && !pf.tocado))) pf.nombres = r.nombres;
      if (r.perfil && !String(pf.perfil || '').trim()) pf.perfil = r.perfil;
    } catch (e) { fallo(e); }
    pf.leyendo = false; cambioProf();
  };
  const agregarDocs = (i, files) => {
    const pf = lb.profs[i]; if (!pf) return;
    const pdf = [...(files || [])].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (pdf.length < (files || []).length) aviso('Solo se admiten archivos PDF', 'error');
    if (!pdf.length) return;
    if (pf.archivos.length + pdf.length > 8) { aviso('Adjunte hasta 8 documentos por profesional', 'error'); return; }
    pdf.forEach((f) => pf.archivos.push({ file: f, tipo: tipoPorNombre(f.name), token: null }));
    analizarProf(i);
  };
  const enlazarSlotProf = (slotEl) => {
    slotProf = slotEl;
    slotEl.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.pfLb !== undefined) { const x = (slotEl._resp || [])[Number(b.dataset.pfLb)]; if (!x) return; const nuevo = { origen: 'LB', nombres: x.nombre, perfil: '', archivos: [], leido: null }; if (individual()) lb.profs = [nuevo]; else lb.profs.push(nuevo); lb.sinProf = false; cambioProf(); }
      else if (b.dataset.pfNuevo !== undefined) { lb.profs.push({ origen: 'NUEVO', nombres: '', perfil: '', archivos: [], leido: null }); lb.sinProf = false; cambioProf(); }
      else if (b.dataset.pfQuitar !== undefined) { lb.profs.splice(Number(b.dataset.pfQuitar), 1); cambioProf(); }
      else if (b.dataset.pfQdoc !== undefined) { const [i, j] = b.dataset.pfQdoc.split(':').map(Number); lb.profs[i].archivos.splice(j, 1); analizarProf(i); }
    });
    slotEl.addEventListener('input', (e) => { const c = e.target.closest('[data-pf-campo]'); if (!c) return; const pf = lb.profs[Number(c.dataset.i)]; if (pf) { pf[c.dataset.pfCampo] = c.value; if (c.dataset.pfCampo === 'nombres') pf.tocado = true; } e.stopPropagation(); });
    slotEl.addEventListener('change', (e) => {
      const t = e.target; e.stopPropagation();
      if (t.dataset.pfCampo) cambioProf();
      else if (t.dataset.pfDocs !== undefined) { agregarDocs(Number(t.dataset.pfDocs), t.files); t.value = ''; }
      else if (t.dataset.pfTipo) { const [i, j] = t.dataset.pfTipo.split(':').map(Number); lb.profs[i].archivos[j].tipo = t.value; analizarProf(i); }
      else if (t.dataset.pfSin !== undefined) { lb.sinProf = t.checked; cambioProf(); }
    });
    slotEl.addEventListener('dragover', (e) => { const z = e.target.closest('[data-pf-zona]'); if (z) { e.preventDefault(); z.classList.add('sobre'); } });
    slotEl.addEventListener('dragleave', (e) => { const z = e.target.closest('[data-pf-zona]'); if (z) z.classList.remove('sobre'); });
    slotEl.addEventListener('drop', (e) => { const z = e.target.closest('[data-pf-zona]'); if (!z) return; e.preventDefault(); z.classList.remove('sobre'); agregarDocs(Number(z.dataset.pfZona), e.dataTransfer.files); });
    pintarProf();
  };
  form.querySelectorAll('[name=conformacion]').forEach((c) => c.addEventListener('change', () => { if (individual() && lb.profs.length > 1) aviso('Proyecto individual: deje un solo profesional', 'error'); cambioProf(); }));
  const bloqueoProf = () => {
    if (lb.sinProf) return '';
    if (!lb.profs.length) return 'Primero elija al profesional entre los responsables de la línea base o regístrelo (o marque «Continuar sin profesional por ahora»).';
    if (lb.profs.some((pf) => pf.leyendo)) return 'Espere a que termine el análisis de los documentos del profesional.';
    if (lb.profs.some((pf) => String(pf.nombres || '').trim().length < 5)) return 'Complete el nombre de cada profesional (al menos 5 caracteres).';
    if (individual() && lb.profs.length > 1) return 'El proyecto es individual: deje un solo profesional.';
    return '';
  };

  // línea base (db/26): se toma de las líneas base registradas; el asistente propone con los datos del proyecto y del profesional
  selectorLineaBase($('#lb-sel'), {
    datosProyecto: () => ({ nombre: el('nombre').value, objetivo: el('objetivo').value, descripcion: el('descripcion').value, unidad_usuaria: el('unidad_usuaria').value, area_tecnica: el('area_tecnica').value }),
    inicial: lb.marcadas,
    slot: enlazarSlotProf,
    profesionales: () => (lb.sinProf ? [] : lb.profs.map((pf) => ({ nombres: pf.nombres, perfil: pf.perfil || (pf.leido && pf.leido.perfil) || null, contexto: (pf.leido && pf.leido.contexto) || null }))),
    puedeProponer: bloqueoProf,
    alCambiar: () => { if (lb.selector) lb.marcadas = lb.selector.seleccion(); pintarProf(); pintarResumen(); },
  }).then((s) => { lb.selector = s; lb.marcadas = s.seleccion(); pintarProf(); pintarResumen(); });

  // documentos que complementan: cada vez que se sube uno, se analizan todos los elegidos
  const analizarDocumentos = async () => {
    const elegidos = docsDe(modalidad()).filter(([t]) => archivos[t]);
    if (!elegidos.length) return;
    $('#doc-estado').textContent = 'El asistente está analizando los documentos…'; $('#doc-adv').hidden = true; $('#doc-info').hidden = true; dif.hidden = true;
    try {
      const documentos = {};
      for (const [t, , rotulo] of elegidos) {
        if (!subidos[t] || subidos[t].archivo !== archivos[t]) subidos[t] = { archivo: archivos[t], token: await subirArchivo(archivos[t], rotulo) };
        documentos[t] = subidos[t].token;
      }
      const r = await api('POST', '/proyectos/leer-documentos', { documentos });
      const res = Object.keys(ETIQUETAS).map((k) => [k, proponer(k, r[k])]);
      const puestos = res.filter(([, x]) => x === 'puesto').length; const distintos = res.filter(([, x]) => x === 'distinto').map(([k]) => k);
      pintarFin();
      const fuente = r.origen === 'IA' ? 'el asistente de IA' : 'el texto de los documentos';
      $('#doc-estado').textContent = puestos ? `${puestos} dato(s) completado(s) con ${fuente}: revíselos.` : distintos.length ? `Revise las diferencias con ${fuente}.` : 'Lo registrado coincide con los documentos.';
      dif.innerHTML = distintos.map((k) => `<li><span><b>${ETIQUETAS[k]}</b> según el documento: «${esc(String(r[k]).length > 160 ? `${String(r[k]).slice(0, 160)}…` : r[k])}»</span><button type="button" class="btn peq contorno" data-usar="${k}" data-valor="${esc(r[k])}">Usar</button></li>`).join(''); dif.hidden = !distintos.length;
      const ad = r.adenda;
      const datos = [r.numero_os ? `Orden de Servicio N.° ${r.numero_os}` : null, r.numero_contrato ? `Contrato N.° ${r.numero_contrato}` : null,
        ad ? `Adenda${ad.numero ? ` N.° ${String(ad.numero).padStart(2, '0')}` : ''}${ad.contrato ? ` al Contrato N.° ${ad.contrato}` : ''}${ad.fecha_inicio && ad.fecha_fin ? ` · del ${ff(ad.fecha_inicio)} al ${ff(ad.fecha_fin)}` : ''}${ad.plazo_dias ? ` · ${ad.plazo_dias} días calendario` : ''}` : null,
        Array.isArray(r.entregables) && r.entregables.length ? `Entregables del TDR: ${r.entregables.map((x) => `${x.nombre}${x.plazo_dias ? ` (día ${x.plazo_dias})` : ''}`).join('; ')}. Se registran con la Orden de Servicio de cada profesional.` : null].filter(Boolean);
      $('#doc-info').innerHTML = datos.map((a) => `<li>${esc(a)}</li>`).join(''); $('#doc-info').hidden = !datos.length;
      const adv = (r.advertencias || []).filter((a) => !/^No se identificó/.test(a)); // en el continuo esos datos los escribe el usuario
      $('#doc-adv').innerHTML = adv.map((a) => `<li>${esc(a)}</li>`).join(''); $('#doc-adv').hidden = !adv.length;
    } catch (e) { $('#doc-estado').textContent = ''; fallo(e); }
  };

  // zonas de carga
  velo.querySelectorAll('.zona').forEach((z) => {
    const input = z.querySelector('input'); const t = z.dataset.zona;
    const pintarZona = (f) => { const txt = z.querySelector('[data-arch]'); txt.textContent = f ? `${f.name} · ${f.size < 1048576 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1048576).toFixed(1).replace('.', ',')} MB`}` : txt.dataset.vacio; z.classList.toggle('lista', !!f); };
    const elegido = (f) => {
      if (!f) return;
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { aviso('Solo se admiten archivos PDF', 'error'); return; }
      archivos[t] = f; pintarZona(f); analizarDocumentos(); pintarResumen();
    };
    if (archivos[t]) pintarZona(archivos[t]);
    input.addEventListener('change', () => elegido(input.files[0]));
    z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
    z.addEventListener('dragleave', () => z.classList.remove('sobre'));
    z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('sobre'); elegido(e.dataTransfer.files[0]); });
  });

  // resumen fijo a la derecha: lo listo (✓), lo que falta (●) y lo opcional (–)
  function pintarResumen() {
    velo.querySelectorAll('.opcion-conf').forEach((o) => { const on = o.querySelector('input').checked; o.style.borderColor = on ? 'var(--brand)' : 'var(--line-strong)'; o.style.background = on ? 'var(--brand-soft)' : 'var(--surface)'; });
    const linea = (marca, texto, sub = '') => `<div style="display:flex;gap:10px;font-size:13px;line-height:18px"><span style="font-weight:700;color:${marca === '✓' ? 'var(--ok)' : marca === '●' ? 'var(--warn)' : 'var(--ink-muted)'}">${marca}</span><span>${texto}${sub ? `<span class="mut2" style="display:block;font-size:12px">${sub}</span>` : ''}</span></div>`;
    const nombreOk = String(el('nombre').value || '').trim().length >= 5;
    const tom = lb.selector ? lb.selector.resumen() : { actividades: 0, requerimientos: 0 };
    const per = inicioDespues() ? ['–', 'Periodo: inicio por registrar después'] : !el('fecha_inicio').value ? ['●', 'Periodo: falta la fecha de inicio'] : !el('plazo_dias').value ? ['●', 'Periodo: falta el plazo'] : ['✓', `Periodo: ${ff(el('fecha_inicio').value)} · ${el('plazo_dias').value} días`];
    const docs = DOCS.filter(([k]) => archivos[k]).map(([, n]) => n);
    $('#c-resumen').innerHTML = `<h3 style="margin:0;font-size:15px">Resumen</h3>
      ${linea(nombreOk ? '✓' : '●', nombreOk ? 'Datos del proyecto' : 'Datos: falta el nombre')}
      ${conf() ? linea('✓', `Proyecto ${conf() === 'INDIVIDUAL' ? 'individual' : 'grupal'}`, conf() === 'INDIVIDUAL' ? 'Un solo profesional' : 'Varios profesionales') : linea('●', 'Falta elegir: individual o grupal')}
      ${lb.sinProf || !(lb.profs || []).length ? linea('–', 'Profesional: se registra después') : linea(bloqueoProf() ? '●' : '✓', `Profesional${lb.profs.length > 1 ? 'es' : ''}: ${esc(lb.profs.map((pf) => pf.nombres || 'sin nombre').join(', '))}`, bloqueoProf() || 'Se registra al terminar, con sus documentos')}
      ${tom.actividades ? linea('✓', `Línea base: <b>${plural(tom.requerimientos, 'requerimiento', 'requerimientos')}, ${plural(tom.actividades, 'actividad', 'actividades')}</b>`, 'Tomadas de las líneas base registradas') : linea('–', 'Línea base (opcional)', 'Se puede tomar después')}
      ${linea(per[0], per[1])}
      ${docs.length ? linea('✓', `Documentos: ${docs.join(', ')}`) : linea('–', 'Orden de Servicio, TDR, contrato y adenda')}
      ${linea('✓', `Modalidad: ${esc((mods.find((m) => m.codigo === modalidad()) || {}).nombre || '')}`)}
      <div style="border-top:1px solid var(--line);padding-top:10px;font-size:12px;line-height:16px" class="mut2">Al registrar, lo tomado de la línea base queda en el proyecto sin profesional (como copia: la registrada no cambia). Se asigna a cada profesional cuando se incorpora, y su plan de trabajo se coteja con ello.</div>`;
  }
  form.addEventListener('input', pintarResumen); form.addEventListener('change', pintarResumen); pintarResumen();

  // validación antes de cerrar
  const err = $('#reg-error');
  const validar = () => {
    const faltan = [];
    if (String(el('nombre').value || '').trim().length < 5) faltan.push('el nombre del proyecto (al menos 5 caracteres)');
    if (!conf()) faltan.push('si el proyecto es individual (un profesional) o grupal (varios profesionales)');
    if (!lb.sinProf && (lb.profs || []).length) {
      if (lb.profs.some((pf) => pf.leyendo)) faltan.push('esperar el análisis de los documentos del profesional');
      if (lb.profs.some((pf) => String(pf.nombres || '').trim().length < 5)) faltan.push('el nombre de cada profesional (al menos 5 caracteres)');
      if (individual() && lb.profs.length > 1) faltan.push('un solo profesional (el proyecto es individual)');
    }
    const reg = el('fecha_registro').value;
    if (!reg) faltan.push('la fecha de registro del proyecto');
    else if (reg > hoy()) faltan.push('una fecha de registro que no sea posterior a hoy');
    if (!inicioIgual() && !inicioDespues() && !el('fecha_inicio').value) faltan.push('la fecha de inicio (o elija dejarla para después)');
    const n = inicioDespues() ? '' : el('plazo_dias').value;
    if (n !== '' && (!Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 3650)) faltan.push('un plazo válido (de 1 a 3650 días)');
    if (n !== '' && !el('fecha_inicio').value) faltan.push('la fecha de inicio (para calcular el periodo)');
    if (!$('#c-atipico').hidden && String(el('motivo_atipico').value || '').trim().length < 15) faltan.push('el motivo del caso atípico (al menos 15 caracteres)');
    if (!faltan.length) { err.hidden = true; return true; }
    err.textContent = `Falta: ${faltan.join('; ')}.`; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return false;
  };
  const prim = velo.querySelector('.pie .btn.prim');
  velo.querySelector('.pie').addEventListener('click', (e) => { if (e.target.closest('.btn') === prim && !validar()) e.stopPropagation(); }, true);
}

/** Ventana «Registrar proyecto continuo». Devuelve el proyecto registrado (o false). */
export async function registrarProyectoContinuo(previo = {}, archivos = {}, subidos = {}, lb = {}) {
  let areas = []; let mods = [];
  try { [areas, mods] = await Promise.all([api('GET', '/proyectos/areas'), api('GET', '/modalidades').then((c) => c.modalidades)]); } catch (err) { fallo(err); return false; }
  mods = mods.filter((m) => MODALIDADES_CONTINUO.includes(m.codigo));
  const v = { modalidad: 'ORDEN_SERVICIO', ...previo };
  const espera = modal({ titulo: 'Registrar proyecto continuo', ancho: 1180, contenido: formContinuo(areas, mods, v), botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar proyecto', clase: 'prim', valor: 'ok' }] });
  const velo = [...document.querySelectorAll('.velo')].pop();
  if (velo) { velo.querySelector('.modal').classList.add('modal-reg'); enlazarContinuo(velo, { mods, archivos, subidos, lb }); }
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const datos = { ...r.datos };
  // fecha de inicio: la de registro, la indicada o ninguna (se registra después con «Editar»)
  if (datos.__inicio_igual === 'SI') datos.fecha_inicio = datos.fecha_registro;
  else if (datos.__inicio_cuando === 'DESPUES') { delete datos.fecha_inicio; datos.plazo_dias = null; }
  for (const k of Object.keys(datos)) if (k.startsWith('__')) delete datos[k];
  if (!datos.fecha_inicio) delete datos.fecha_inicio;
  if (datos.plazo_dias === null) delete datos.plazo_dias; else datos.plazo_dias = Number(datos.plazo_dias);
  try {
    const documentos = {};
    for (const [t, , rotulo] of docsDe(datos.modalidad)) {
      if (!archivos[t]) continue;
      if (!subidos[t] || subidos[t].archivo !== archivos[t]) subidos[t] = { archivo: archivos[t], token: await subirArchivo(archivos[t], rotulo) };
      documentos[t] = subidos[t].token;
    }
    // la línea base es opcional: se envía lo elegido de las líneas base registradas (db/26)
    const ids = lb.marcadas || [];
    const n = await api('POST', '/proyectos', { ...datos, tipo_registro: 'CONTINUO', documentos, ...(ids.length ? { linea_base: { incorporar: ids } } : {}) });
    // los profesionales del paso 2 se registran a continuación (proyectos.js), cada uno con sus documentos y lo que se le asigna
    const asig = lb.selector ? lb.selector.asignacion() : new Map();
    n.__profesionales = lb.sinProf ? [] : (lb.profs || []).map((pf, i) => ({ ...pf, entregables: [...asig].filter(([id, j]) => j === i && ids.includes(id)).map(([id]) => id) }));
    aviso(`Proyecto continuo registrado con el código ${n.codigo}${n.linea_base ? ` y ${n.linea_base.entregables} actividad(es) de línea base` : ''}. Asigne su equipo e incorpore a sus profesionales${n.linea_base ? '; asígneles sus actividades desde «Línea base»' : '; la línea base la puede tomar después desde «Línea base»'}.`, 'exito');
    if (n.documentos_pendientes && n.documentos_pendientes.length) aviso(`No se pudo guardar: ${n.documentos_pendientes.join('; ')}.`, 'error');
    await cargarProyectos(); pintarSelectorProyecto();
    return n;
  } catch (err) {
    fallo(err);
    if (/línea base|documento de línea base/i.test(err.message || '')) { lb.token = null; } // el temporal pudo vencer: se vuelve a subir
    return registrarProyectoContinuo(datos, archivos, subidos, lb);
  }
}

// Tarjetas de la pregunta inicial: cada tipo con su color (solo tokens: verde SERFOR el continuo, azul andino el
// inmediato), título centrado en mayúsculas y texto justificado al ancho
const tarjetaTipo = (fondo, borde) => `padding:14px 16px;background:var(${fondo});border:1px solid var(${borde});border-top:4px solid var(${borde})`;
const tituloTipo = (color) => `margin:0 0 8px;text-align:center;text-transform:uppercase;letter-spacing:.06em;font-size:.95rem;color:var(${color})`;
const TEXTO_TIPO = 'margin:0;text-align:justify;hyphens:auto;color:var(--ink, inherit)';

/** Pregunta qué tipo de proyecto se registra: 'CONTINUO', 'INMEDIATO' o null (cancelado). */
export async function elegirTipoProyecto() {
  const r = await modal({
    titulo: 'Registrar proyecto', ancho: 720,
    contenido: `<p style="margin:0 0 10px">¿Qué tipo de proyecto va a registrar?</p>
      <div class="form">
        <div class="tarjeta" style="${tarjetaTipo('--brand-soft', '--brand')}"><h3 style="${tituloTipo('--brand-ink')}">Proyecto continuo</h3><p style="${TEXTO_TIPO}">Continúa uno anterior. Se registra con todos sus datos, que la Orden de Servicio y los TDR complementan, y con lo que tome de las <b>líneas base registradas</b> (toda una o parte de ella): guía y controla la incorporación de los profesionales y sus planes de trabajo. Los profesionales se registran después.</p></div>
        <div class="tarjeta" style="${tarjetaTipo('--today-fill', '--today')}"><h3 style="${tituloTipo('--today')}">Proyecto inmediato</h3><p style="${TEXTO_TIPO}">El registro de siempre: la Orden de Servicio y los TDR son requisito y el sistema propone los datos del proyecto a partir de ellos.</p></div>
      </div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Proyecto inmediato', clase: 'contorno', valor: 'INMEDIATO' }, { texto: 'Proyecto continuo', clase: 'prim', valor: 'CONTINUO' }],
  });
  return r.valor || null;
}

/**
 * Asignar entregables de la línea base del proyecto a un profesional. Sugiere (marca) los que su responsable coincide
 * con el perfil o el nombre del profesional; el usuario decide. Devuelve true si asignó.
 */
export async function asignarLineaBase(proyectoId, lb, profesionales, preelegido = null) {
  if (!profesionales.length) { aviso('El proyecto aún no tiene profesionales: regístrelos primero', 'error'); return false; }
  // solo las actividades del profesional elegido: las que ya son suyas y las sin asignar cuyo responsable en el
  // documento es él (por su nombre). Lo concluido y validado es solo referencia: no se asigna ni se exige en el plan.
  const prof = (pid) => profesionales.find((p) => p.consultor_id === Number(pid)) || {};
  const abiertas = lb.filter((e) => sitDe(e) !== 'CONCLUIDO');
  const suyas = (pid) => abiertas.filter((e) => e.consultor_id === Number(pid) || (e.sin_asignar && responsableEs(e.responsable, prof(pid).nombres)));
  // sin responsable en el documento (p. ej., la línea base de requerimientos nuevos): no son de nadie, se muestran sin marcar
  const sinResponsable = (e) => !String(e.responsable || '').trim();
  const libres = () => abiertas.filter((e) => e.sin_asignar && sinResponsable(e));
  const otras = (pid) => abiertas.filter((e) => e.sin_asignar && !sinResponsable(e) && !responsableEs(e.responsable, prof(pid).nombres));
  const fila = (e, marcada) => `<tr><td><input type="checkbox" name="lb_${e.entregable_id}" ${marcada ? 'checked' : ''} aria-label="${esc(e.edt)}"></td>
    <td class="num">${esc(e.requerimiento_codigo || e.edt)}</td><td class="desc">${esc(e.nombre)}${e.requerimiento_nombre ? `<br><small class="mut2">${esc(e.requerimiento_nombre)}</small>` : ''}${listaTareas(e)}</td><td>${insigniaSit(sitDe(e), true)}</td><td>${esc(e.responsable || '—')}</td><td>${e.sin_asignar ? '<span class="mut2">Sin asignar</span>' : esc(e.clave || '')}</td></tr>`;
  const filas = (pid, conOtras) => {
    const s = suyas(pid); const l = libres(); const o = conOtras ? otras(pid) : [];
    if (!s.length && !l.length && !o.length) return `<tr><td colspan="6" class="mut2" style="text-align:center;padding:14px">No hay actividades abiertas de ${esc(prof(pid).nombres || 'este profesional')} en la línea base (por su nombre como responsable). Si figura con otro nombre, active «Mostrar también las de otros responsables».</td></tr>`;
    const grupo = (t, n) => `<tr><td colspan="6" class="mut2" style="background:var(--surface-sunk);font-weight:600">${t} (${n})</td></tr>`;
    return s.map((e) => fila(e, true)).join('')
      + (l.length ? grupo('Sin asignar y sin responsable en el documento: marque las que le corresponden', l.length) + l.map((e) => fila(e, false)).join('') : '')
      + (o.length ? grupo('Sin asignar, de otros responsables', o.length) + o.map((e) => fila(e, false)).join('') : '');
  };
  const inicial = preelegido || profesionales[0].consultor_id;
  const espera = modal({
    titulo: 'Asignar actividades de la línea base', ancho: 980,
    contenido: `<div class="campo"><label>Profesional</label><select name="consultor_id">${opciones(profesionales.map((p) => [p.consultor_id, `${p.clave} · ${p.nombres}${p.perfil ? ` (${p.perfil})` : ''}`]), inicial)}</select></div>
      <p class="mut2" style="margin:4px 0 6px" id="asg-nota"></p>
      <div class="tabla-env" style="max-height:340px;overflow:auto"><table><thead><tr><th><span class="sr">Elegir</span></th><th>Código</th><th>Actividad de la línea base</th><th>Situación</th><th>Responsable (documento)</th><th>Asignada a</th></tr></thead><tbody id="asg-filas">${filas(inicial, false)}</tbody></table></div>
      <label class="mut2" style="display:flex;gap:6px;align-items:center;margin:6px 0"><input type="checkbox" id="asg-otras"> Mostrar también las de otros responsables (sin asignar)</label>
      <div class="campo"><label>Motivo (opcional, queda en la bitácora)</label><input name="motivo" maxlength="300"></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Asignar', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  const sel = velo && velo.querySelector('select[name="consultor_id"]');
  const otrasChk = velo && velo.querySelector('#asg-otras');
  const pintar = () => {
    velo.querySelector('#asg-filas').innerHTML = filas(sel.value, otrasChk.checked);
    const n = suyas(sel.value).length;
    velo.querySelector('#asg-nota').textContent = `${n} actividad(es) de ${prof(sel.value).nombres || 'este profesional'}: las que ya son suyas y las sin asignar en las que el documento lo indica como responsable. Revise y confirme; desmarcar una que ya era suya la deja sin asignar. Lo concluido y validado no se asigna: queda como referencia.`;
  };
  if (sel) { sel.onchange = pintar; otrasChk.onchange = pintar; pintar(); }
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const cid = Number(r.datos.consultor_id);
  const casillas = Object.entries(r.datos).filter(([k]) => k.startsWith('lb_')).map(([k, v]) => ({ id: Number(k.slice(3)), si: v === 1 }));
  const elegidas = casillas.filter((x) => x.si).map((x) => x.id);
  const quitar = casillas.filter((x) => !x.si).map((x) => x.id).filter((id) => (lb.find((e) => e.entregable_id === id) || {}).consultor_id === cid);
  const rev = (id) => ({ entregable_id: id, revision: (lb.find((e) => e.entregable_id === id) || {}).revision });
  try {
    if (elegidas.length) await api('POST', `/proyectos/${proyectoId}/linea-base/asignar`, { consultor_id: cid, entregables: elegidas.map(rev), motivo: r.datos.motivo || undefined });
    if (quitar.length) await api('POST', `/proyectos/${proyectoId}/linea-base/asignar`, { consultor_id: null, entregables: quitar.map(rev), motivo: r.datos.motivo || undefined });
    if (!elegidas.length && !quitar.length) { aviso('No eligió ninguna actividad', 'error'); return false; }
    aviso(`Línea base actualizada: ${elegidas.length} actividad(es) asignada(s)${quitar.length ? ` y ${quitar.length} liberado(s)` : ''}`, 'exito');
    return true;
  } catch (err) { fallo(err); return false; }
}

/** La línea base de un proyecto continuo se toma de las líneas base registradas (db/26; solo el Director OTI). */
export const cargarLineaBase = (proy) => tomarDeLineaBase(proy);

/**
 * Tras incorporar un profesional a un proyecto continuo: si la línea base tiene entregables sin asignar, ofrece
 * asignárselos de inmediato (con los que coinciden con su perfil ya marcados).
 */
export async function ofrecerAsignacion(p) {
  if (!p || Number(p.con_linea_base) !== 1 || p.codigo === 'GF2026') return false;
  let lb = []; let profesionales = [];
  try { [lb, profesionales] = await Promise.all([api('GET', `/linea-base?proyecto_id=${p.proyecto_id}`), api('GET', `/proyectos/${p.proyecto_id}/profesionales`)]); } catch { return false; }
  const libres = lb.filter((e) => e.sin_asignar && sitDe(e) !== 'CONCLUIDO').length;
  if (!libres || !profesionales.length) return false;
  const nuevo = profesionales.reduce((a, b) => (b.consultor_id > a.consultor_id ? b : a));
  const r = await modal({ titulo: 'Línea base del proyecto', contenido: `<p style="margin:0">La línea base tiene <b>${libres}</b> actividad(es) pendiente(s) sin profesional. ¿Desea asignar ahora los que le corresponden a <b>${esc(nuevo.nombres)}</b>?</p>`, botones: [{ texto: 'Más tarde', valor: null }, { texto: 'Asignar ahora', clase: 'prim', valor: 'ok' }] });
  if (r.valor !== 'ok') return false;
  return asignarLineaBase(p.proyecto_id, lb, profesionales, nuevo.consultor_id);
}
