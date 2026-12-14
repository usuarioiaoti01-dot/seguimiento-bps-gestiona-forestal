// LÍNEAS BASE REGISTRADAS (db/26, decisión del usuario del 14/12/2026). Las registra solo el Director OTI y NO crean un
// proyecto: quedan analizadas y guardadas para usarlas al registrar uno o más proyectos (toda o en parte; el asistente
// de IA propone lo útil para cada uno) y para planificar por año (el año en curso o años futuros).
//   registrarLineaBase()           ventana «Registrar línea base»: documento → lectura → año de cada requerimiento
//   selectorLineaBase(cont, …)     elegir qué tomar (líneas base, años, propuesta del asistente, casillas)
//   tomarDeLineaBase(proyecto)     ventana para un proyecto continuo ya registrado
//   vistaLineasBase(el, [id])      menú «Líneas base»: planificación por año, líneas base registradas y su detalle
//   editarActividadLB / agregarActividadLB / retirarActividadLB / editarRequerimientoLB   correcciones del Director OTI
import { api, esc, ff, modal, aviso, fallo, opciones, titulo, accionesCabecera, puede, ICONOS } from '../util.js';
import { tablaLineaBase, enlazarTablaLineaBase, subirArchivo, FORMATOS_LB } from './proyecto-continuo.js';
import { SIT, ORDEN_SIT, GRUPOS_SIT, TIPO, sitDe, estiloSit, insigniaSit, insigniaTipo, barraSit, contarSit, porRequerimiento, listaTareas, anioPorDefecto, aniosOfrecidos, insigniaAnio } from './linea-base-comun.js';
import { separarActividad, partesDe } from './lineabase.js';

const T11 = 'font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted)';
const tarjeta = 'background:var(--surface);border:1px solid var(--line-strong);border-radius:12px';
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const anioHoy = () => Number(new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 4));
const esDirector = () => puede('ADMIN');
const ORIGEN = { IA: 'el asistente de IA', TABLA: 'las columnas del cronograma', TEXTO: 'el texto del documento', CONSOLIDADO: 'las columnas del consolidado del desarrollo' };
const nombreDeArchivo = (n) => String(n || '').replace(/\.[a-z0-9]+$/i, '').replace(/\s*-\s*\d{6}$/, '').replace(/\s+v\.?\s*\d+$/i, '').trim();
const disponible = (e) => !(e.proyectos || []).length;

/** Zona de carga (clic o arrastrar) del documento de la línea base. */
const zona = () => `<label class="zona" data-zona="LINEA_BASE"><input type="file" accept="${FORMATOS_LB}" aria-label="Documento de línea base">
  <span class="zona-ico">${ICONOS.adendas}</span><span class="zona-txt"><b>Documento de línea base</b><small>Excel, CSV, XML de MS Project, PDF o Word · hasta 15 MB</small>
  <span class="zona-arch" data-arch>Arrastre el archivo aquí o pulse para elegirlo</span></span></label>`;

// ================================================================ registrar
/**
 * Ventana «Registrar línea base» (solo el Director OTI). El documento se lee al subirlo (consolidado, tablas, IA o
 * texto); el Director revisa lo leído, desmarca lo que no corresponda e indica el AÑO de cada requerimiento (el en
 * curso o uno futuro). Registrar no crea un proyecto. Devuelve la línea base registrada o null.
 */
export async function registrarLineaBase() {
  const lb = { anioRef: anioHoy() };
  const espera = modal({
    titulo: 'Registrar línea base', ancho: 1120,
    contenido: `<div class="reg">
      <p class="mut" style="margin:0 0 4px">La línea base queda registrada para usarla cuando registre uno o más proyectos —con toda su información o con parte de ella— y para planificar los requerimientos por año. <b>Registrarla no crea un proyecto.</b></p>
      <section class="reg-paso"><span class="reg-num">1</span><div class="reg-cont" style="min-width:0"><h3>Documento</h3>
        <p class="mut2">Consolidado del desarrollo, cronograma o relación de requerimientos (Excel, CSV, XML de MS Project, PDF o Word). Se analiza al subirlo; nada se graba hasta que confirme.</p>
        <div class="reg-docs" id="rl-zona">${zona()}</div><p class="mut2" id="rl-estado" role="status"></p><ul class="reg-adv" id="rl-adv" hidden></ul></div></section>
      <section class="reg-paso"><span class="reg-num">2</span><div class="reg-cont"><h3>Datos de la línea base</h3><div class="form">
        <div class="campo ancho"><label for="rl-nombre">Nombre</label><input id="rl-nombre" name="nombre" maxlength="300" placeholder="Ej.: Gestiona Forestal 2027 – requerimientos y actividades"></div>
        <div class="campo"><label for="rl-anio">Año al que corresponde</label><select id="rl-anio" name="anio_referencia">${opciones(aniosOfrecidos(anioHoy()).map((a) => [a, a === anioHoy() ? `${a} (año en curso)` : a > anioHoy() ? `${a} (año futuro)` : String(a)]), anioHoy())}</select></div>
        <div class="campo"><label for="rl-corte">Fecha de corte</label><input id="rl-corte" type="date" name="fecha_corte"></div>
        <div class="campo ancho"><label for="rl-desc">Descripción (opcional)</label><textarea id="rl-desc" name="descripcion" maxlength="1000" rows="2" placeholder="Qué contiene y de dónde viene"></textarea></div>
      </div><p class="mut2" style="margin:6px 0 0">El año de cada requerimiento se puede cambiar en la lista: lo que el documento traslada («2027», «próximo año», «no se llegó») se propone para el año siguiente.</p></div></section>
      <section class="reg-paso"><span class="reg-num">3</span><div class="reg-cont" style="min-width:0"><h3>Requerimientos y actividades</h3>
        <div id="rl-anios" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div><div id="rl-tabla" style="min-width:0"><p class="mut2">Adjunte el documento para ver lo leído.</p></div></div></section>
      <p class="reg-error" id="rl-error" role="alert" hidden></p></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar línea base', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  velo.querySelector('.modal').classList.add('modal-reg');
  const $ = (s) => velo.querySelector(s);
  const form = velo.querySelector('form');
  const z = $('.zona'); const input = z.querySelector('input');
  const pintarAnios = () => {
    const inc = (lb.entregables || []).filter((e) => !e.__fuera);
    const c = {}; inc.forEach((e) => { c[e.anio] = (c[e.anio] || 0) + 1; });
    $('#rl-anios').innerHTML = Object.keys(c).sort().map((a) => `<span class="badge" style="${Number(a) === anioHoy() ? 'background:var(--brand-soft);color:var(--brand-ink)' : 'background:var(--today-fill);color:var(--today)'}">${a} · ${plural(c[a], 'actividad', 'actividades')}</span>`).join('');
  };
  const pintar = () => {
    if (!lb.entregables) return;
    lb.entregables.forEach((e) => { if (!e.__anioFijo) e.anio = anioPorDefecto({ ...e, anio: null }, lb.anioRef); });
    $('#rl-tabla').innerHTML = tablaLineaBase(lb.entregables, lb);
    const cambiar = $('#rl-tabla [data-cambiar-lb]'); if (cambiar) cambiar.onclick = () => input.click();
    enlazarTablaLineaBase($('#rl-tabla'), lb.entregables, pintarAnios);
  };
  form.elements.anio_referencia.addEventListener('change', () => { lb.anioRef = Number(form.elements.anio_referencia.value); pintar(); });
  const leer = async (f) => {
    if (!f) return;
    z.querySelector('[data-arch]').textContent = f.name; z.classList.add('lista');
    $('#rl-estado').textContent = 'Analizando la línea base…'; $('#rl-tabla').innerHTML = ''; $('#rl-adv').hidden = true;
    try {
      lb.token = await subirArchivo(f, 'el documento de línea base', 'linea_base');
      const r = await api('POST', '/lineas-base/leer', { documento: lb.token });
      Object.assign(lb, { entregables: r.entregables, origen: r.origen, fecha_corte: r.fecha_corte, columnas: r.columnas || null, hoja: r.hoja || null, archivo: f, anioRef: r.anio_referencia || anioHoy() });
      if (!form.elements.nombre.value) form.elements.nombre.value = nombreDeArchivo(f.name);
      if (r.fecha_corte && !form.elements.fecha_corte.value) form.elements.fecha_corte.value = r.fecha_corte;
      const sel = form.elements.anio_referencia;
      if (![...sel.options].some((o) => Number(o.value) === lb.anioRef)) sel.insertAdjacentHTML('beforeend', `<option value="${lb.anioRef}">${lb.anioRef}</option>`);
      sel.value = String(lb.anioRef);
      $('#rl-estado').textContent = `${plural(r.entregables.length, 'actividad leída', 'actividades leídas')} con ${ORIGEN[r.origen] || 'el documento'}.`;
      $('#rl-adv').innerHTML = (r.advertencias || []).map((a) => `<li>${esc(a)}</li>`).join(''); $('#rl-adv').hidden = !(r.advertencias || []).length;
      pintar();
    } catch (e) { lb.token = null; lb.entregables = null; $('#rl-estado').textContent = ''; fallo(e); }
  };
  input.addEventListener('change', () => leer(input.files[0]));
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
  z.addEventListener('dragleave', () => z.classList.remove('sobre'));
  z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('sobre'); leer(e.dataTransfer.files[0]); });
  // validación antes de cerrar
  const err = $('#rl-error');
  const prim = velo.querySelector('.pie .btn.prim');
  velo.querySelector('.pie').addEventListener('click', (e) => {
    if (e.target.closest('.btn') !== prim) return;
    const faltan = [];
    if (!(lb.entregables || []).length) faltan.push('el documento de la línea base');
    else if (!lb.entregables.some((x) => !x.__fuera)) faltan.push('al menos una actividad marcada');
    if (String(form.elements.nombre.value || '').trim().length < 5) faltan.push('el nombre (al menos 5 caracteres)');
    if (!faltan.length) { err.hidden = true; return; }
    err.textContent = `Falta: ${faltan.join('; ')}.`; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    e.stopPropagation();
  }, true);
  const r = await espera;
  if (r.valor !== 'ok') return null;
  const entregables = lb.entregables.filter((e) => !e.__fuera).map(({ __fuera, __anioFijo, ...e }) => e);
  try {
    const n = await api('POST', '/lineas-base', { nombre: r.datos.nombre, descripcion: r.datos.descripcion, anio_referencia: Number(r.datos.anio_referencia), fecha_corte: r.datos.fecha_corte, documento: lb.token, formato: lb.origen, entregables });
    aviso(`Línea base ${n.codigo} registrada: ${plural(n.entregables, 'actividad', 'actividades')}. Úsela al registrar un proyecto continuo o planifíquela por año en «Líneas base».`, 'exito');
    if (n.pendientes && n.pendientes.length) aviso(n.pendientes.join('; '), 'error');
    return n;
  } catch (err2) { fallo(err2); return null; }
}

// ================================================================ elegir qué tomar para un proyecto
/**
 * Selector de lo que un proyecto toma de las líneas base registradas: líneas base y años a considerar, «Proponer con el
 * asistente» (con los datos del proyecto: `datosProyecto()`), casillas por requerimiento y por actividad. Lo que el
 * proyecto ya tomó (`proyectoId`) no se ofrece. Devuelve { seleccion(), resumen(), recargar() }.
 */
export async function selectorLineaBase(cont, { proyectoId = null, datosProyecto = () => ({}), inicial = null, alCambiar = () => {}, slot = null, profesionales = () => [], puedeProponer = () => '' } = {}) {
  const st = { lineas: [], usar: new Set(), anios: new Set(), marcadas: new Set(inicial || []), motivo: new Map(), asignacion: new Map(), propuesta: null, abiertos: new Set(), cargando: false };
  // estructura fija: filtros (líneas base y años) → espacio del que llama (p. ej., el profesional) → propuesta y lista
  cont.innerHTML = '<div data-sel-filtros></div><div data-sel-slot style="margin:12px 0"></div><div data-sel-lista></div>';
  const fEl = cont.querySelector('[data-sel-filtros]'); const slotEl = cont.querySelector('[data-sel-slot]'); const lEl = cont.querySelector('[data-sel-lista]');
  if (slot) slot(slotEl); else slotEl.hidden = true;
  const cargar = async () => {
    st.lineas = await api('GET', '/lineas-base');
    if (!st.usar.size) st.lineas.forEach((l) => st.usar.add(l.linea_base_id));
    const anios = new Set(st.lineas.flatMap((l) => l.entregables.map((e) => Number(e.anio) || 0)));
    if (!st.anios.size) anios.forEach((a) => st.anios.add(a));
  };
  const tomadaAqui = (e) => proyectoId && (e.proyectos || []).some((p) => p.proyecto_id === Number(proyectoId));
  const visibles = () => st.lineas.filter((l) => st.usar.has(l.linea_base_id)).flatMap((l) => l.entregables.map((e) => ({ ...e, __lb: l.codigo })))
    .filter((e) => st.anios.has(Number(e.anio) || 0) && !tomadaAqui(e));
  const resumen = () => { const sel = visibles().filter((e) => st.marcadas.has(e.entregable_id)); return { actividades: sel.length, requerimientos: porRequerimiento(sel).length }; };
  const nombreProf = (i) => { const x = profesionales()[i]; return x ? (x.nombres || `Profesional ${i + 1}`) : null; };
  const pintar = () => {
    if (!st.lineas.length) {
      fEl.innerHTML = `<div class="alerta"><div class="t">Aún no hay líneas base registradas</div><div class="d">Regístrela primero; queda disponible para este y otros proyectos.${esDirector() ? ' <button type="button" class="btn peq prim" data-reg-lb style="margin-left:6px">Registrar línea base</button>' : ''}</div></div>`;
      lEl.innerHTML = ''; slotEl.hidden = true;
      const b = fEl.querySelector('[data-reg-lb]'); if (b) b.onclick = async () => { if (await registrarLineaBase()) { await cargar(); pintar(); } };
      alCambiar(); return;
    }
    slotEl.hidden = !slot;
    const todos = st.lineas.flatMap((l) => l.entregables);
    const anios = [...new Set(todos.map((e) => Number(e.anio) || 0))].sort();
    const vis = visibles();
    const reqs = porRequerimiento(vis);
    const r = resumen();
    const profs = profesionales();
    const bloqueo = puedeProponer();
    const chip = (attr, val, on, txt) => `<label style="display:inline-flex;gap:6px;align-items:center;padding:6px 10px;border:1px solid ${on ? 'var(--brand)' : 'var(--line-strong)'};border-radius:999px;background:${on ? 'var(--brand-soft)' : 'var(--surface)'};font-size:13px;cursor:pointer"><input type="checkbox" ${attr}="${val}" ${on ? 'checked' : ''}>${txt}</label>`;
    fEl.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px">
      <div><span style="${T11}">Líneas base registradas</span><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${st.lineas.map((l) => chip('data-usar', l.linea_base_id, st.usar.has(l.linea_base_id), `<b>${esc(l.codigo)}</b> ${esc(l.nombre.length > 50 ? `${l.nombre.slice(0, 50)}…` : l.nombre)} <span class="mut2">· ${plural(l.entregables.filter(disponible).length, 'disponible', 'disponibles')}</span>`)).join('')}</div></div>
      <div><span style="${T11}">Años</span><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">${anios.map((a) => chip('data-anio', a, st.anios.has(a), a ? `${a}${a === anioHoy() ? ' (en curso)' : a > anioHoy() ? ' (futuro)' : ''}` : 'Sin año')).join('')}</div></div></div>`;
    const celdaAsig = (q, k) => {
      const abiertas = q.acts.filter((e) => st.marcadas.has(e.entregable_id) && sitDe(e) !== 'CONCLUIDO');
      if (!profs.length || !abiertas.length) return '<span></span>';
      const idx = [...new Set(abiertas.map((e) => st.asignacion.get(e.entregable_id)).filter((x) => x !== undefined))];
      if (profs.length === 1) return `<span class="badge" style="background:var(--today-fill);color:var(--today)" title="Se le asigna al registrarlo">→ ${esc(nombreProf(0))}</span>`;
      return `<select data-asig="${k}" aria-label="Profesional al que se asigna" style="font-size:12px;padding:3px 6px;max-width:170px"><option value="">Sin asignar</option>${profs.map((x, i) => `<option value="${i}" ${idx.length === 1 && idx[0] === i ? 'selected' : ''}>${esc(nombreProf(i))}</option>`).join('')}${idx.length > 1 ? '<option value="" selected>Varios</option>' : ''}</select>`;
    };
    lEl.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
        ${esDirector() ? `<button type="button" class="btn prim" data-proponer ${st.cargando || bloqueo ? 'disabled' : ''} ${bloqueo ? `title="${esc(bloqueo)}"` : ''}>${st.cargando ? 'El asistente está analizando…' : '✦ Proponer con el asistente'}</button>` : ''}
        <button type="button" class="btn peq" data-todo>Marcar todo lo visible</button><button type="button" class="btn peq" data-nada>Quitar todo</button>
        <span style="margin-left:auto;font-size:13px;font-weight:600">${plural(r.actividades, 'actividad elegida', 'actividades elegidas')} · ${plural(r.requerimientos, 'requerimiento', 'requerimientos')}</span></div>
      ${bloqueo && esDirector() ? `<span class="mut2" style="font-size:12px">${esc(bloqueo)}</span>` : ''}
      ${st.propuesta ? `<div style="display:flex;gap:10px;align-items:flex-start;padding:10px 14px;border-radius:8px;background:var(--today-fill);color:var(--today);font-size:13px;line-height:18px"><span aria-hidden="true" style="font-weight:700">✦</span><span><b>Propuesta ${st.propuesta.origen === 'IA' ? 'del asistente' : 'por coincidencia de palabras (sin asistente de IA)'}:</b> ${esc(st.propuesta.resumen || '')}${(st.propuesta.coincidencias || []).length ? `<span style="display:block;margin-top:4px"><b>Profesional${st.propuesta.coincidencias.length > 1 ? 'es' : ''}:</b> ${st.propuesta.coincidencias.map((c) => `${esc(c.nombres || `Profesional ${c.indice + 1}`)} ${c.actividades ? `figura como responsable en ${plural(c.actividades, 'actividad', 'actividades')} de la línea base` : 'no figura como responsable: se relacionó por su perfil y sus documentos'}`).join('; ')}.</span>` : ''}<span style="display:block;margin-top:4px">Revise las casillas: usted decide qué toma el proyecto${profs.length ? ' y a quién se asigna' : ''}.</span></span></div>` : ''}
      <div style="border:1px solid var(--line-strong);border-radius:10px;max-height:420px;overflow:auto"><div style="min-width:${profs.length ? 860 : 680}px">
      ${reqs.map((q, k) => {
        const n = q.acts.filter((e) => st.marcadas.has(e.entregable_id)).length;
        const mot = q.acts.map((e) => st.motivo.get(e.entregable_id)).find(Boolean);
        const abierto = st.abiertos.has(k);
        const anio = [...new Set(q.acts.map((e) => e.anio))];
        return `<div style="display:grid;grid-template-columns:28px 24px 96px minmax(0,1fr) 90px auto${profs.length ? ' 180px' : ''};gap:10px;align-items:center;padding:9px 12px;border-top:${k ? '1px solid var(--line)' : '0'};background:${n ? 'var(--surface-sunk)' : 'var(--surface)'}">
          <input type="checkbox" data-req="${k}" ${n ? 'checked' : ''} aria-label="Tomar el requerimiento ${esc(q.codigos)}">
          <button type="button" class="btn-icono" data-abrir="${k}" aria-expanded="${abierto}" aria-label="Ver sus actividades" style="width:24px;height:24px">${abierto ? '−' : '+'}</button>
          <b style="color:var(--brand-ink);font-size:13px">${esc(q.codigos)}</b>
          <span style="font-size:13px;line-height:18px"><b>${esc(q.nombre)}</b><span class="mut2" style="display:block;font-size:12px">${esc(q.acts[0].__lb)} · ${plural(q.acts.length, 'actividad', 'actividades')}${mot ? ` · <span style="color:var(--today)">✦ ${esc(mot)}</span>` : ''}</span></span>
          <span>${anio.map(insigniaAnio).join(' ')}</span>
          <span style="display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end">${ORDEN_SIT.filter((s2) => q.acts.some((e) => sitDe(e) === s2)).map((s2) => `<span class="badge" style="${estiloSit(s2)}">${esc(SIT[s2].corto)}</span>`).join('')}</span>
          ${profs.length ? celdaAsig(q, k) : ''}</div>
          ${abierto ? q.acts.map((e) => `<div style="display:grid;grid-template-columns:28px minmax(0,1fr) 150px 160px;gap:10px;align-items:center;padding:7px 12px 7px 64px;border-top:1px dashed var(--line);font-size:13px;line-height:18px">
            <input type="checkbox" data-act="${e.entregable_id}" ${st.marcadas.has(e.entregable_id) ? 'checked' : ''} aria-label="Tomar la actividad">
            <span style="display:flex;flex-direction:column;gap:3px"><span>${esc(e.nombre)}</span>${listaTareas(e)}${(e.proyectos || []).length ? `<span class="mut2" style="font-size:12px">Ya la tomó: ${e.proyectos.map((p) => esc(p.codigo)).join(', ')}</span>` : ''}${st.marcadas.has(e.entregable_id) && st.asignacion.has(e.entregable_id) && sitDe(e) !== 'CONCLUIDO' ? `<span style="font-size:12px;color:var(--today)">→ ${esc(nombreProf(st.asignacion.get(e.entregable_id)) || '')}</span>` : ''}</span>
            <span class="mut2">${esc(e.responsable || '—')}</span><span>${insigniaSit(sitDe(e), true)}</span></div>`).join('') : ''}`;
      }).join('') || '<p class="vacio" style="padding:14px">No hay actividades con esos filtros.</p>'}
      </div></div>
      <span class="mut2" style="font-size:12px">El proyecto trabaja sobre su copia: la línea base registrada no cambia y queda disponible para otros proyectos. Lo concluido entra como referencia (no se asigna ni se exige en el plan).</span></div>`;
    fEl.querySelectorAll('[data-usar]').forEach((c) => { c.onchange = () => { const id = Number(c.dataset.usar); if (c.checked) st.usar.add(id); else st.usar.delete(id); pintar(); }; });
    fEl.querySelectorAll('[data-anio]').forEach((c) => { c.onchange = () => { const a = Number(c.dataset.anio); if (c.checked) st.anios.add(a); else st.anios.delete(a); pintar(); }; });
    lEl.querySelectorAll('[data-abrir]').forEach((b) => { b.onclick = () => { const k = Number(b.dataset.abrir); if (st.abiertos.has(k)) st.abiertos.delete(k); else st.abiertos.add(k); pintar(); }; });
    lEl.querySelectorAll('[data-req]').forEach((c) => {
      const q = reqs[Number(c.dataset.req)]; const n = q.acts.filter((e) => st.marcadas.has(e.entregable_id)).length;
      c.indeterminate = n > 0 && n < q.acts.length;
      c.onchange = () => { q.acts.forEach((e) => { if (c.checked) st.marcadas.add(e.entregable_id); else st.marcadas.delete(e.entregable_id); }); pintar(); };
    });
    lEl.querySelectorAll('[data-act]').forEach((c) => { c.onchange = () => { const id = Number(c.dataset.act); if (c.checked) st.marcadas.add(id); else st.marcadas.delete(id); pintar(); }; });
    lEl.querySelectorAll('[data-asig]').forEach((c) => {
      c.onchange = () => { const q = reqs[Number(c.dataset.asig)]; q.acts.filter((e) => sitDe(e) !== 'CONCLUIDO').forEach((e) => { if (c.value === '') st.asignacion.delete(e.entregable_id); else st.asignacion.set(e.entregable_id, Number(c.value)); }); pintar(); };
    });
    lEl.querySelector('[data-todo]').onclick = () => { vis.forEach((e) => st.marcadas.add(e.entregable_id)); pintar(); };
    lEl.querySelector('[data-nada]').onclick = () => { st.marcadas.clear(); pintar(); };
    const bp = lEl.querySelector('[data-proponer]');
    if (bp) bp.onclick = async () => {
      if (puedeProponer()) return;
      st.cargando = true; pintar();
      try {
        const res = await api('POST', '/lineas-base/sugerir', { ...(proyectoId ? { proyecto_id: proyectoId } : { proyecto: datosProyecto() }), lineas_base: [...st.usar], anios: [...st.anios], profesionales: profesionales().map((x) => ({ nombres: x.nombres, perfil: x.perfil, contexto: x.contexto })) });
        st.propuesta = res; st.marcadas = new Set(res.seleccion); st.motivo = new Map();
        st.asignacion = new Map(Object.entries(res.asignacion || {}).map(([id, i]) => [Number(id), Number(i)]));
        (res.requerimientos || []).forEach((q) => q.entregables.forEach((id) => { if (q.motivo) st.motivo.set(id, q.motivo); }));
        (res.advertencias || []).forEach((a) => aviso(a, 'error'));
      } catch (e) { fallo(e); }
      st.cargando = false; pintar();
    };
    alCambiar();
  };
  const vacio = { seleccion: () => [], resumen: () => ({ actividades: 0, requerimientos: 0 }), recargar: async () => {}, refrescar: () => {}, visibles: () => [], asignacion: () => new Map() };
  try { await cargar(); } catch (e) { cont.innerHTML = `<p class="reg-error">${esc(e.message)}</p>`; return vacio; }
  pintar();
  return {
    seleccion: () => visibles().filter((e) => st.marcadas.has(e.entregable_id)).map((e) => e.entregable_id), resumen, visibles,
    recargar: async () => { await cargar(); pintar(); }, refrescar: () => pintar(),
    // actividades elegidas (abiertas) con el índice del profesional al que se asignan; con uno solo, todas a él
    asignacion: () => { const m = new Map(); const n = profesionales().length; visibles().filter((e) => st.marcadas.has(e.entregable_id) && sitDe(e) !== 'CONCLUIDO').forEach((e) => { const i = st.asignacion.has(e.entregable_id) ? st.asignacion.get(e.entregable_id) : n === 1 ? 0 : undefined; if (i !== undefined && i < n) m.set(e.entregable_id, i); }); return m; },
  };
}

/** «Tomar de la línea base registrada» para un proyecto continuo ya registrado (solo el Director OTI). */
export async function tomarDeLineaBase(proy) {
  const espera = modal({
    titulo: `Tomar de la línea base registrada · ${proy.codigo}`, ancho: 1080,
    contenido: `<p class="mut2" style="margin:0 0 8px">Elija qué requerimientos y actividades toma <b>${esc(proy.nombre)}</b>. El asistente propone lo útil con los datos del proyecto; usted decide. Lo que el proyecto ya tomó no se vuelve a ofrecer.</p><div id="tl-sel"></div>
      <div class="campo" style="margin-top:8px"><label>Motivo (opcional, queda en la bitácora)</label><input name="motivo" maxlength="200"></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Tomar lo elegido', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  const sel = await selectorLineaBase(velo.querySelector('#tl-sel'), { proyectoId: proy.proyecto_id });
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const ids = sel.seleccion();
  if (!ids.length) { aviso('No eligió ninguna actividad de la línea base', 'error'); return false; }
  try {
    const n = await api('POST', `/proyectos/${proy.proyecto_id}/linea-base/incorporar`, { entregables: ids, motivo: r.datos.motivo || undefined });
    aviso(`${plural(n.incorporadas, 'actividad tomada', 'actividades tomadas')} para la línea base de ${proy.codigo}${n.advertencias && n.advertencias.length ? `. ${n.advertencias.join('. ')}` : ''}`, 'exito');
    return true;
  } catch (err) { fallo(err); return false; }
}

// ================================================================ vista «Líneas base»
/**
 * Menú «Líneas base»: banda → pestañas «Planificación por año» (requerimientos de todas las líneas base registradas por
 * año, disponibles o ya tomados por un proyecto; el Director cambia el año) y «Líneas base registradas» (tarjetas con
 * «Ver detalle», «Editar», «Dar de baja»). `#/lineas-base/:id`: detalle de una (por requerimiento y revisión de
 * consistencia: corregir o separar, como en la de un proyecto).
 */
// ================================================================ correcciones de la línea base registrada (Director OTI)
// Cambian la línea base registrada; lo que los proyectos ya tomaron es una copia y no cambia. Todo exige motivo (bitácora).

/** Ventana con validación: `validar(form)` devuelve lo que falta (texto) o nada; si falta algo la ventana no se cierra. */
function ventana(opciones_, validar) {
  const espera = modal(opciones_);
  const velo = [...document.querySelectorAll('.velo')].pop();
  const form = velo.querySelector('form');
  const prim = velo.querySelector('.pie .btn.prim');
  const err = document.createElement('p'); err.className = 'reg-error'; err.setAttribute('role', 'alert'); err.hidden = true; form.appendChild(err);
  const revisar = (e) => {
    const falta = validar(form);
    if (!falta) { err.hidden = true; return; }
    err.textContent = falta; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    e.stopPropagation(); e.preventDefault();
  };
  velo.querySelector('.pie').addEventListener('click', (e) => { if (e.target.closest('.btn') === prim) revisar(e); }, true);
  form.addEventListener('submit', revisar, true);
  return { espera, velo, form };
}
const faltaMotivo = (form) => (String(form.elements.motivo.value || '').trim().length < 5 ? 'Indique el motivo (al menos 5 caracteres): queda en la bitácora.' : '');
const etiquetaReq = (q) => { const t = `${q.codigos} · ${q.nombre}`; return t.length > 120 ? `${t.slice(0, 117)}…` : t; };
const campoMotivo = (ej) => `<div class="campo ancho"><label>Motivo (obligatorio, queda en la bitácora)</label><input name="motivo" maxlength="300" placeholder="${esc(ej)}"></div>`;
const nota = '<p class="mut2" style="margin:8px 0 0;font-size:12px">Cambia la línea base registrada. Los proyectos que ya tomaron estas actividades conservan su copia.</p>';

/** Campos de una actividad (para editar o agregar). */
function camposActividad(x, ref) {
  const anios = [...new Set([...aniosOfrecidos(anioHoy()), Number(x.anio) || ref].filter(Boolean))].sort();
  return `<div class="campo ancho"><label>Actividad</label><textarea name="nombre" rows="2" maxlength="400">${esc(x.nombre || '')}</textarea></div>
    <div class="campo"><label>Tipo</label><select name="tipo">${opciones([['', 'Sin tipo'], ...Object.entries(TIPO).map(([k, v]) => [k, v[0]])], x.tipo || '')}</select></div>
    <div class="campo"><label>Año al que corresponde</label><select name="anio">${opciones(anios.map((a) => [a, a === anioHoy() ? `${a} (año en curso)` : a > anioHoy() ? `${a} (año futuro)` : String(a)]), Number(x.anio) || ref)}</select></div>
    <div class="campo ancho"><label>Responsable(s)</label><input name="responsable" maxlength="200" value="${esc(x.responsable || '')}" placeholder="Desarrollador o analista"></div>
    <div class="campo"><label>Situación</label><select name="situacion_lb">${opciones(ORDEN_SIT.map((k) => [k, SIT[k].l]), x.entregable_id ? sitDe(x) : 'POR_INICIAR')}</select></div>
    <div class="campo"><label>Avance (%)</label><input type="number" min="0" max="100" step="1" name="avance_corte" value="${Math.round(Number(x.avance_corte || 0))}"></div>
    <div class="campo"><label>Estado de desarrollo</label><input name="estado_desarrollo" maxlength="100" value="${esc(x.estado_desarrollo || '')}"></div>
    <div class="campo"><label>Estado de revisión</label><input name="estado_revision" maxlength="200" value="${esc(x.estado_revision || '')}"></div>
    <div class="campo ancho"><label>Tareas para lograr la actividad (una por línea, opcional)</label><textarea name="tareas" rows="4" placeholder="a) Solicitud…&#10;b) Evaluación…">${esc((x.tareas || []).join('\n'))}</textarea></div>`;
}
const faltaActividad = (form) => (String(form.elements.nombre.value || '').trim().length < 3 ? 'Indique la actividad (al menos 3 caracteres).' : '')
  || (() => { const a = Number(form.elements.avance_corte.value); return form.elements.avance_corte.value !== '' && (!(a >= 0) || a > 100) ? 'El avance va de 0 a 100 %.' : ''; })();
const cuerpoActividad = (d) => ({ nombre: d.nombre, tipo: d.tipo, anio: Number(d.anio), responsable: d.responsable, situacion_lb: d.situacion_lb, avance_corte: d.avance_corte === null ? 0 : Number(d.avance_corte),
  estado_desarrollo: d.estado_desarrollo, estado_revision: d.estado_revision, tareas: String(d.tareas || '').split('\n'), motivo: d.motivo });

/** Editar (corregir) una actividad de la línea base registrada; puede pasarla a otro requerimiento. */
export async function editarActividadLB(x, linea) {
  const reqs = porRequerimiento(linea.entregables);
  const actual = reqs.find((q) => q.acts.some((a) => a.entregable_id === x.entregable_id));
  const hall = x.hallazgos || [];
  const { espera } = ventana({
    titulo: `Editar ${x.edt}${x.requerimiento_codigo ? ` · ${x.requerimiento_codigo}` : ''}`, ancho: 820,
    contenido: `${hall.length ? `<p style="margin:0 0 8px;color:var(--warn-ink);font-size:13px">▲ ${esc(hall.join(' · '))}</p>` : ''}
      <div class="form"><div class="campo ancho"><label>Requerimiento al que pertenece</label><select name="mover_a">${opciones(reqs.map((q) => [q.acts[0].entregable_id, etiquetaReq(q)]), actual ? actual.acts[0].entregable_id : '')}</select></div>
      ${camposActividad(x, linea.anio_referencia)}
      ${hall.length ? '<div class="campo ancho"><label class="caja-car"><input type="checkbox" name="resolver_hallazgos" checked> Dar por resueltos los hallazgos de esta actividad</label></div>' : ''}
      ${campoMotivo('Ej.: Avance confirmado con el informe del 04/12/2026')}</div>${nota}`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar cambios', clase: 'prim', valor: 'ok' }],
  }, (f) => faltaActividad(f) || faltaMotivo(f));
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const cuerpo = { ...cuerpoActividad(r.datos), resolver_hallazgos: r.datos.resolver_hallazgos === 1, revision: x.revision };
  if (actual && Number(r.datos.mover_a) !== actual.acts[0].entregable_id) cuerpo.mover_a = Number(r.datos.mover_a);
  try {
    const res = await api('PATCH', `/lineas-base/${linea.linea_base_id}/actividades/${x.entregable_id}`, cuerpo);
    aviso(cuerpo.mover_a ? `Actividad corregida y movida de requerimiento (ahora ${res.edt})` : `Actividad ${res.edt} corregida`, 'exito'); window.sgfRefrescar(); return true;
  } catch (e) { fallo(e); return false; }
}

/** Agregar una actividad a un requerimiento existente (`q`) o a uno nuevo (sin `q`). */
export async function agregarActividadLB(linea, q = null) {
  const reqs = porRequerimiento(linea.entregables);
  const { espera, form } = ventana({
    titulo: q ? `Agregar actividad a ${q.codigos}` : `Agregar actividad a ${linea.codigo}`, ancho: 820,
    contenido: `<div class="form"><div class="campo ancho"><label>Requerimiento</label><select name="junto_a">${opciones([['', '＋ Requerimiento nuevo'], ...reqs.map((r) => [r.acts[0].entregable_id, etiquetaReq(r)])], q ? q.acts[0].entregable_id : '')}</select></div>
      <div class="campo" data-nuevo><label>Código del requerimiento nuevo</label><input name="requerimiento_codigo" maxlength="40" placeholder="Ej.: 36"></div>
      <div class="campo ancho" data-nuevo><label>Nombre del requerimiento nuevo</label><input name="requerimiento_nombre" maxlength="400"></div>
      ${camposActividad({ anio: q ? q.acts[0].anio : linea.anio_referencia }, linea.anio_referencia)}
      ${campoMotivo('Ej.: Actividad omitida en el consolidado del 04/12/2026')}</div>${nota}`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Agregar actividad', clase: 'prim', valor: 'ok' }],
  }, (f) => (!f.elements.junto_a.value && String(f.elements.requerimiento_nombre.value || '').trim().length < 3 ? 'Indique el nombre del requerimiento nuevo (al menos 3 caracteres).' : '') || faltaActividad(f) || faltaMotivo(f));
  const alternar = () => { const nuevo = !form.elements.junto_a.value; form.querySelectorAll('[data-nuevo]').forEach((c) => { c.hidden = !nuevo; }); };
  form.elements.junto_a.addEventListener('change', alternar); alternar();
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const cuerpo = cuerpoActividad(r.datos);
  if (r.datos.junto_a) cuerpo.junto_a = Number(r.datos.junto_a); else Object.assign(cuerpo, { requerimiento_codigo: r.datos.requerimiento_codigo, requerimiento_nombre: r.datos.requerimiento_nombre });
  try { const res = await api('POST', `/lineas-base/${linea.linea_base_id}/actividades`, cuerpo); aviso(`Actividad ${res.edt} agregada`, 'exito'); window.sgfRefrescar(); return true; } catch (e) { fallo(e); return false; }
}

/** Retirar (baja lógica) una actividad de la línea base registrada. */
export async function retirarActividadLB(x, linea) {
  const { espera } = ventana({
    titulo: `Retirar ${x.edt}`, ancho: 620,
    contenido: `<p style="margin:0"><b>${esc(x.nombre)}</b></p><p class="mut2">${esc(x.requerimiento_codigo || '')} ${esc(x.requerimiento_nombre || '')}</p>
      <p class="mut2">La actividad deja de ofrecerse para los proyectos y la planificación. No se borra: queda en la bitácora.${(x.proyectos || []).length ? ` Los proyectos que ya la tomaron (${esc(x.proyectos.map((p) => p.codigo).join(', '))}) conservan su copia.` : ''}</p>
      <div class="form">${campoMotivo('Ej.: Duplicada con R03.2')}</div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Retirar actividad', clase: 'b-peligro prim', valor: 'ok' }],
  }, faltaMotivo);
  const r = await espera;
  if (r.valor !== 'ok') return false;
  try { await api('POST', `/lineas-base/${linea.linea_base_id}/actividades/${x.entregable_id}/baja`, { motivo: r.datos.motivo, revision: x.revision }); aviso(`Actividad ${x.edt} retirada`, 'exito'); window.sgfRefrescar(); return true; } catch (e) { fallo(e); return false; }
}

/** Código y nombre del requerimiento (para todas sus actividades). */
export async function editarRequerimientoLB(q, linea) {
  const { espera } = ventana({
    titulo: `Editar requerimiento ${q.codigos}`, ancho: 720,
    contenido: `<div class="form"><div class="campo"><label>Código</label><input name="requerimiento_codigo" maxlength="40" value="${esc(q.acts[0].requerimiento_codigo || '')}"></div>
      <div class="campo ancho"><label>Requerimiento</label><textarea name="requerimiento_nombre" rows="3" maxlength="400">${esc(q.nombre || '')}</textarea></div>
      ${campoMotivo('Ej.: Nombre según el TDR del proyecto anterior')}</div>
      <p class="mut2" style="margin:8px 0 0;font-size:12px">Se aplica a sus ${plural(q.acts.length, 'actividad', 'actividades')}. Para pasar una actividad a otro requerimiento, use «Editar» en la actividad.</p>${nota}`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar cambios', clase: 'prim', valor: 'ok' }],
  }, (f) => (String(f.elements.requerimiento_nombre.value || '').trim().length < 3 ? 'Indique el nombre del requerimiento (al menos 3 caracteres).' : '') || faltaMotivo(f));
  const r = await espera;
  if (r.valor !== 'ok') return false;
  try {
    await api('PATCH', `/lineas-base/${linea.linea_base_id}/requerimientos`, { entregables: q.acts.map((e) => ({ entregable_id: e.entregable_id, revision: e.revision })), requerimiento_codigo: r.datos.requerimiento_codigo, requerimiento_nombre: r.datos.requerimiento_nombre, motivo: r.datos.motivo });
    aviso('Requerimiento actualizado', 'exito'); window.sgfRefrescar(); return true;
  } catch (e) { fallo(e); return false; }
}

const ESTADO_VISTA = new Map(); // por línea base (0 = menú general), mientras dure la sesión de la página
export async function vistaLineasBase(el, params = []) {
  const id = params && params[0] ? Number(params[0]) : null;
  const lineas = await api('GET', '/lineas-base');
  const una = id ? lineas.find((l) => l.linea_base_id === id) : null;
  if (id && !una) { el.innerHTML = '<div class="alerta"><div class="t">La línea base no existe o fue dada de baja</div><div class="d"><a href="#/lineas-base">Volver a «Líneas base»</a></div></div>'; return; }
  const director = esDirector();
  if (una) titulo(`${una.codigo} · ${una.nombre}`, 'Línea base registrada: sus requerimientos, el año de cada uno y qué proyectos los tomaron');
  else titulo('Líneas base', 'Registradas por el Director OTI: se usan al registrar proyectos y para planificar por año, sin obligar a crear un proyecto');
  accionesCabecera(una ? `<a class="btn contorno" href="#/lineas-base">Volver</a>${director ? '<button class="btn" type="button" id="b-editar-lb">Editar datos</button><button class="btn prim" type="button" id="b-agregar-act">＋ Agregar actividad</button>' : ''}` : director ? '<button class="btn prim" id="b-registrar-lb" type="button">Registrar línea base</button>' : '');
  const todas = (una ? [una] : lineas).flatMap((l) => l.entregables.map((e) => ({ ...e, __lb: l.codigo })));
  // al guardar una corrección la vista se vuelve a pintar: se conservan la pestaña, los filtros y lo desplegado
  const clave = id || 0;
  const st = ESTADO_VISTA.get(clave) || { tab: una ? 'req' : 'plan', lb: '', grupo: '', solo: false, busca: '', abiertos: new Set() };
  ESTADO_VISTA.set(clave, st);

  const banda = () => {
    const anios = {}; todas.forEach((e) => { const a = Number(e.anio) || 0; anios[a] = anios[a] || { n: 0, d: 0 }; anios[a].n += 1; if (disponible(e)) anios[a].d += 1; });
    const proyectos = new Set(todas.flatMap((e) => (e.proyectos || []).map((p) => p.codigo)));
    const celda = (t, n, s) => `<div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">${t}</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${n}</span><span style="font-size:12px;color:var(--on-inst-muted)">${s}</span></div>`;
    return `<section aria-label="Resumen de las líneas base" style="background:var(--sidebar-inst);border-radius:12px;padding:18px 24px;color:var(--on-inst);display:flex;flex-direction:column;gap:16px">
      ${una ? `<div style="display:flex;flex-wrap:wrap;gap:8px 16px;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid var(--sidebar-inst-line)"><div style="min-width:0"><span style="${T11};color:var(--on-inst-muted)">Documento${una.fecha_corte ? ` · corte ${ff(una.fecha_corte)}` : ''} · año ${una.anio_referencia || '—'}</span><span style="display:block;font-weight:650;font-size:15px;overflow-wrap:anywhere">${esc(una.fuente || '—')}</span>${una.descripcion ? `<span style="display:block;font-size:13px;color:var(--on-inst-muted)">${esc(una.descripcion)}</span>` : ''}</div></div>` : ''}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:16px">
        ${una ? '' : celda('Líneas base registradas', lineas.length, 'Disponibles para registrar proyectos')}
        ${celda('Requerimientos', porRequerimiento(todas).length, plural(todas.length, 'actividad', 'actividades'))}
        ${celda('Disponibles', todas.filter(disponible).length, 'Actividades que ningún proyecto tomó')}
        ${celda('Proyectos que las usan', proyectos.size, [...proyectos].slice(0, 4).join(', ') || 'Ninguno todavía')}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span style="${T11};color:var(--on-inst-muted)">Por año</span>${Object.keys(anios).sort().map((a) => `<span class="badge" style="background:var(--surface);color:var(--sidebar-inst)">${Number(a) || 'Sin año'} · ${anios[a].n} act. · ${anios[a].d} disponibles</span>`).join('') || '<span style="font-size:13px">—</span>'}</div></section>`;
  };

  const pasa = (e) => (!st.lb || e.__lb === st.lb) && (!st.grupo || SIT[sitDe(e)].g === st.grupo) && (!st.solo || disponible(e))
    && (!st.busca || `${e.requerimiento_codigo || ''} ${e.requerimiento_nombre || ''} ${e.nombre}`.toLowerCase().includes(st.busca.toLowerCase()));
  const filtros = () => `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 20px;border-bottom:1px solid var(--line)">
    ${una ? '' : `<select id="f-lb" aria-label="Línea base"><option value="">Todas las líneas base</option>${opciones(lineas.map((l) => [l.codigo, `${l.codigo} · ${l.nombre}`]), st.lb)}</select>`}
    <select id="f-grupo" aria-label="Situación"><option value="">Toda situación</option>${opciones(GRUPOS_SIT.map((g) => [g.k, g.t]), st.grupo)}</select>
    <label class="mut2" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="f-solo" ${st.solo ? 'checked' : ''}> Solo disponibles</label>
    <input id="f-busca" type="search" placeholder="Buscar requerimiento o actividad" value="${esc(st.busca)}" style="flex:1 1 220px"></div>`;

  // un requerimiento (filas de una sola línea base) con su año, situación, proyectos y, al abrirlo, sus actividades
  const COLS = `28px 92px 96px minmax(0,1fr) 150px 190px 180px${director ? ' 150px' : ''}`;
  const COLS_ACT = `120px minmax(0,1fr) 150px 170px 60px 160px${director ? ' 150px' : ''}`;
  const lineaDe = (e) => lineas.find((l) => l.linea_base_id === Number(e.linea_base_id));
  const filaReq = (q, k) => {
    const abierto = st.abiertos.has(k);
    const anios = [...new Set(q.acts.map((e) => Number(e.anio) || 0))];
    const proy = [...new Set(q.acts.flatMap((e) => (e.proyectos || []).map((p) => p.codigo)))];
    const libres = q.acts.filter(disponible).length;
    const c = contarSit(q.acts);
    return `<div style="display:grid;grid-template-columns:${COLS};gap:12px;align-items:center;padding:11px 20px;border-top:1px solid var(--line)">
      <button type="button" class="btn-icono" data-abrir="${k}" aria-expanded="${abierto}" aria-label="Ver sus actividades" style="width:24px;height:24px">${abierto ? '−' : '+'}</button>
      <span>${director ? `<select data-prog="${k}" aria-label="Año del requerimiento" style="padding:4px 6px;font-size:13px">${opciones([...new Set([...aniosOfrecidos(anioHoy()), ...anios.filter(Boolean)])].sort().map((a) => [a, a]), anios.length === 1 ? anios[0] : '')}${anios.length > 1 ? '<option value="" selected>Varios</option>' : ''}</select>` : anios.map(insigniaAnio).join(' ')}</span>
      <b style="color:var(--sidebar-inst);font-size:13px">${esc(q.codigos)}</b>
      <span style="line-height:18px"><b style="font-size:13px">${esc(q.nombre)}</b><span class="mut2" style="display:block;font-size:12px">${esc(q.acts[0].__lb)} · ${plural(q.acts.length, 'actividad', 'actividades')}</span></span>
      <span>${barraSit(c, 8)}</span>
      <span style="display:flex;flex-wrap:wrap;gap:4px">${ORDEN_SIT.filter((s) => c[s]).map((s) => `<span class="badge" style="${estiloSit(s)}">${c[s] > 1 ? `${c[s]} · ` : ''}${esc(SIT[s].corto)}</span>`).join('')}</span>
      <span style="font-size:12px;line-height:16px">${proy.length ? `<span class="badge" style="background:var(--today-fill);color:var(--today)">Tomado por ${esc(proy.join(', '))}</span>` : ''}${libres ? `<span class="badge" style="background:var(--ok-fill);color:var(--ok-ink);margin-top:2px">${libres === q.acts.length ? 'Disponible' : `${libres} disponibles`}</span>` : ''}</span>
      ${director ? `<span style="display:flex;flex-wrap:wrap;gap:6px"><button type="button" class="btn peq b-editar" data-ed-req="${k}" title="Código y nombre del requerimiento">Editar</button><button type="button" class="btn peq b-suave" data-ag-req="${k}" title="Agregar una actividad a este requerimiento">＋ Actividad</button></span>` : ''}</div>
      ${abierto ? q.acts.map((e) => `<div style="display:grid;grid-template-columns:${COLS_ACT};gap:12px;align-items:start;padding:9px 20px 9px 76px;border-top:1px dashed var(--line);background:var(--surface-sunk);font-size:13px;line-height:18px">
        <span style="display:flex;flex-direction:column;gap:4px;align-items:flex-start">${insigniaTipo(e.tipo)}<span class="mut2" style="font-size:12px">${esc(e.edt)}</span></span>
        <span style="display:flex;flex-direction:column;gap:4px"><span>${esc(e.nombre)}</span>${listaTareas(e)}${(e.hallazgos || []).length ? `<span style="font-size:12px;color:var(--warn-ink)">▲ ${esc(e.hallazgos.join(' · '))}</span>` : ''}</span>
        <span class="mut2">${esc(e.responsable || '—')}</span><span>${insigniaSit(sitDe(e))}</span><span style="font-weight:600">${Math.round(Number(e.avance_corte || 0))} %</span>
        <span>${(e.proyectos || []).length ? e.proyectos.map((p) => `<span class="badge" style="background:var(--today-fill);color:var(--today)">${esc(p.codigo)}</span>`).join(' ') : '<span class="mut2">Disponible</span>'}</span>
        ${director ? `<span style="display:flex;flex-wrap:wrap;gap:6px"><button type="button" class="btn peq b-editar" data-ed-act="${e.entregable_id}">Editar</button>${partesDe(e).length > 1 ? `<button type="button" class="btn peq b-suave" data-separar="${e.entregable_id}">Separar</button>` : ''}<button type="button" class="btn peq b-peligro" data-retirar="${e.entregable_id}">Retirar</button></span>` : ''}</div>`).join('')
        + (director ? `<div style="padding:8px 20px 10px 76px;border-top:1px dashed var(--line);background:var(--surface-sunk)"><button type="button" class="btn peq b-suave" data-ag-req="${k}">＋ Agregar actividad a este requerimiento</button></div>` : '') : ''}`;
  };
  const listaReq = (items) => {
    const reqs = porRequerimiento(items);
    return { reqs, html: reqs.map(filaReq).join('') || '<p class="vacio" style="padding:16px 20px">Sin requerimientos con estos filtros.</p>' };
  };
  const cabecera = `<div aria-hidden="true" style="display:grid;grid-template-columns:${COLS};gap:12px;padding:10px 20px;background:var(--surface-sunk)"><span></span><span style="${T11}">Año</span><span style="${T11}">Código</span><span style="${T11}">Requerimiento</span><span style="${T11}">Situación</span><span></span><span style="${T11}">Proyecto</span>${director ? `<span style="${T11}">Corregir</span>` : ''}</div>`;

  let reqsPintados = [];
  const planificacion = () => {
    const items = todas.filter(pasa);
    const anios = [...new Set(items.map((e) => Number(e.anio) || 0))].sort();
    reqsPintados = [];
    const secciones = anios.map((a) => {
      const del = items.filter((e) => (Number(e.anio) || 0) === a);
      const reqs = porRequerimiento(del);
      const base = reqsPintados.length; reqsPintados.push(...reqs);
      return `<div style="border-top:1px solid var(--line)"><div style="display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;padding:14px 20px 8px"><h3 style="margin:0;font-size:16px">${a || 'Sin año'}${a === anioHoy() ? ' · año en curso' : a > anioHoy() ? ' · planificación a futuro' : ''}</h3>
        <span class="mut2" style="font-size:13px">${plural(reqs.length, 'requerimiento', 'requerimientos')} · ${plural(del.length, 'actividad', 'actividades')} · ${del.filter(disponible).length} disponibles</span><span style="flex:1 1 200px;max-width:320px">${barraSit(contarSit(del), 8)}</span></div>
        ${reqs.map((q, i) => filaReq(q, base + i)).join('')}</div>`;
    }).join('');
    return `<div style="overflow-x:auto"><div style="min-width:${director ? 1220 : 1060}px">${cabecera}${secciones || '<p class="vacio" style="padding:16px 20px">Sin requerimientos con estos filtros.</p>'}</div></div>`;
  };
  const porReq = () => { const r = listaReq(todas.filter(pasa)); reqsPintados = r.reqs; return `<div style="overflow-x:auto"><div style="min-width:${director ? 1220 : 1060}px">${cabecera}${r.html}</div></div>`; };
  const registradas = () => `<div style="padding:16px 20px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr));gap:12px">${lineas.map((l) => {
    const c = contarSit(l.entregables);
    const anios = {}; l.entregables.forEach((e) => { anios[Number(e.anio) || 0] = (anios[Number(e.anio) || 0] || 0) + 1; });
    const proy = [...new Set(l.entregables.flatMap((e) => (e.proyectos || []).map((p) => p.codigo)))];
    return `<article style="border:1px solid var(--line-strong);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px">
      <div><span style="${T11}">${esc(l.codigo)} · año ${l.anio_referencia || '—'}${l.fecha_corte ? ` · corte ${ff(l.fecha_corte)}` : ''}</span><h3 style="margin:2px 0 0;font-size:15px;line-height:20px">${esc(l.nombre)}</h3>${l.descripcion ? `<p class="mut2" style="margin:4px 0 0;font-size:12px">${esc(l.descripcion)}</p>` : ''}</div>
      <span class="mut2" style="font-size:12px">${plural(porRequerimiento(l.entregables).length, 'requerimiento', 'requerimientos')} · ${plural(l.entregables.length, 'actividad', 'actividades')} · ${l.entregables.filter(disponible).length} disponibles${l.fuente ? ` · ${esc(l.fuente)}` : ''}</span>
      ${barraSit(c, 8)}
      <div style="display:flex;flex-wrap:wrap;gap:4px">${Object.keys(anios).sort().map((a) => `${insigniaAnio(Number(a))}<span class="mut2" style="font-size:12px;margin-right:6px">${anios[a]}</span>`).join('')}</div>
      <span style="font-size:12px">${proy.length ? `Proyectos que la usan: <b>${esc(proy.join(', '))}</b>` : '<span class="mut2">Ningún proyecto la usa todavía</span>'}</span>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:auto"><a class="btn peq prim" href="#/lineas-base/${l.linea_base_id}">Ver detalle</a>${director ? `<button type="button" class="btn peq b-peligro" data-baja="${l.linea_base_id}">Dar de baja</button>` : ''}</div></article>`;
  }).join('') || '<p class="vacio">Aún no hay líneas base registradas.</p>'}</div>`;
  const consistencia = () => {
    const con = todas.filter((e) => (e.hallazgos || []).length && pasa(e));
    return `<div style="overflow-x:auto;padding:12px 20px"><table style="width:100%;min-width:900px;border-collapse:collapse;font-size:13px;line-height:18px">
      <thead><tr style="text-align:left;background:var(--surface-sunk)"><th style="${T11};padding:10px 12px">Actividad</th><th style="${T11};padding:10px 12px">Código</th><th style="${T11};padding:10px 12px">Descripción</th><th style="${T11};padding:10px 12px">Responsable</th><th style="${T11};padding:10px 12px">Hallazgo</th><th></th></tr></thead>
      <tbody>${con.map((e) => `<tr style="border-top:1px solid var(--line);vertical-align:top"><td style="padding:10px 12px" class="num">${esc(e.edt)}</td><td style="padding:10px 12px;font-weight:700">${esc(e.requerimiento_codigo || '—')}</td><td style="padding:10px 12px">${esc(e.nombre)}</td><td style="padding:10px 12px">${esc(e.responsable || '—')}</td><td style="padding:10px 12px;color:var(--warn-ink)">${esc(e.hallazgos.join(' · '))}</td>
        <td style="padding:10px 12px;white-space:nowrap">${director ? `<span style="display:inline-flex;flex-direction:column;gap:6px"><button type="button" class="btn peq" data-ed-act="${e.entregable_id}">Corregir</button>${partesDe(e).length > 1 ? `<button type="button" class="btn peq b-editar" data-separar="${e.entregable_id}">Separar</button>` : ''}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="vacio">Sin filas por depurar.</td></tr>'}</tbody></table>
      <p class="mut2" style="font-size:12px">Corregir o separar aquí cambia la línea base registrada; los proyectos que ya la tomaron conservan su copia. También puede corregir cualquier actividad desde «Por requerimiento».</p></div>`;
  };

  const pintar = () => {
    const tab = (k, t, extra = '') => `<button role="tab" type="button" data-tab="${k}" aria-selected="${st.tab === k}" style="min-height:44px;padding:0 16px;border:0;border-bottom:3px solid ${st.tab === k ? 'var(--brand)' : 'transparent'};background:none;font:600 14px inherit;font-family:inherit;color:${st.tab === k ? 'var(--sidebar-inst)' : 'var(--ink-muted)'};cursor:pointer">${t}${extra}</button>`;
    const nCons = todas.filter((e) => (e.hallazgos || []).length).length;
    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:20px">${banda()}
      ${todas.length || !una ? `<section style="${tarjeta};overflow:hidden">
        <div role="tablist" aria-label="Vistas de las líneas base" style="display:flex;flex-wrap:wrap;padding:0 20px;border-bottom:1px solid var(--line)">
          ${una ? `${tab('req', 'Por requerimiento')}${tab('plan', 'Por año')}${tab('cons', 'Revisión de consistencia', nCons ? ` <span class="badge" style="background:var(--warn-fill);color:var(--warn-ink);margin-left:4px">${nCons}</span>` : '')}` : `${tab('plan', 'Planificación por año')}${tab('reg', 'Líneas base registradas', ` <span class="badge" style="background:var(--brand-soft);color:var(--brand-ink);margin-left:4px">${lineas.length}</span>`)}`}</div>
        ${st.tab === 'reg' ? registradas() : `${filtros()}${st.tab === 'plan' ? planificacion() : st.tab === 'req' ? porReq() : consistencia()}`}</section>` : ''}
      ${!lineas.length ? `<div class="alerta"><div class="t">Aún no hay líneas base registradas</div><div class="d">${director ? 'Use «Registrar línea base»: el documento se analiza y queda disponible para registrar proyectos y planificar por año.' : 'El Director OTI las registra.'}</div></div>` : ''}</div>`;
    el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { st.tab = b.dataset.tab; pintar(); }; });
    el.querySelectorAll('[data-abrir]').forEach((b) => { b.onclick = () => { const k = Number(b.dataset.abrir); if (st.abiertos.has(k)) st.abiertos.delete(k); else st.abiertos.add(k); pintar(); }; });
    const fl = el.querySelector('#f-lb'); if (fl) fl.onchange = () => { st.lb = fl.value; pintar(); };
    const fg = el.querySelector('#f-grupo'); if (fg) fg.onchange = () => { st.grupo = fg.value; pintar(); };
    const fs = el.querySelector('#f-solo'); if (fs) fs.onchange = () => { st.solo = fs.checked; pintar(); };
    const fb = el.querySelector('#f-busca'); if (fb) fb.onchange = () => { st.busca = fb.value.trim(); pintar(); };
    el.querySelectorAll('[data-prog]').forEach((s) => { s.onchange = () => programar(reqsPintados[Number(s.dataset.prog)], Number(s.value)); });
    el.querySelectorAll('[data-baja]').forEach((b) => { b.onclick = () => darDeBaja(lineas.find((l) => l.linea_base_id === Number(b.dataset.baja))); });
    const act = (id) => todas.find((x) => x.entregable_id === Number(id));
    el.querySelectorAll('[data-ed-act]').forEach((b) => { b.onclick = () => { const x = act(b.dataset.edAct); editarActividadLB(x, lineaDe(x)); }; });
    el.querySelectorAll('[data-retirar]').forEach((b) => { b.onclick = () => { const x = act(b.dataset.retirar); retirarActividadLB(x, lineaDe(x)); }; });
    el.querySelectorAll('[data-ed-req]').forEach((b) => { b.onclick = () => { const q = reqsPintados[Number(b.dataset.edReq)]; editarRequerimientoLB(q, lineaDe(q.acts[0])); }; });
    el.querySelectorAll('[data-ag-req]').forEach((b) => { b.onclick = () => { const q = reqsPintados[Number(b.dataset.agReq)]; agregarActividadLB(lineaDe(q.acts[0]), q); }; });
    el.querySelectorAll('[data-separar]').forEach((b) => { b.onclick = () => separarActividad(todas.find((x) => x.entregable_id === Number(b.dataset.separar))); });
  };
  const programar = async (q, anio) => {
    if (!q || !anio) return;
    const r = await modal({ titulo: `Programar ${q.codigos} para ${anio}`, contenido: `<p style="margin:0">${esc(q.nombre)} · ${plural(q.acts.length, 'actividad', 'actividades')}</p><p class="mut2">La planificación no crea un proyecto: el requerimiento queda para ${anio} y se ofrece al registrar los proyectos de ese año.</p><div class="campo"><label>Motivo (opcional, queda en la bitácora)</label><input name="motivo" maxlength="300"></div>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: `Programar para ${anio}`, clase: 'prim', valor: 'ok' }] });
    if (r.valor !== 'ok') { pintar(); return; }
    try {
      const res = await api('POST', `/lineas-base/${q.acts[0].linea_base_id}/anio`, { anio, entregables: q.acts.map((e) => ({ entregable_id: e.entregable_id, revision: e.revision })), motivo: r.datos.motivo || undefined });
      aviso(`${q.codigos}: ${plural(res.programadas, 'actividad programada', 'actividades programadas')} para ${anio}`, 'exito'); window.sgfRefrescar();
    } catch (e) { fallo(e); pintar(); }
  };
  const darDeBaja = async (l) => {
    const r = await modal({ titulo: `Dar de baja ${l.codigo}`, contenido: `<p style="margin:0"><b>${esc(l.nombre)}</b></p><p class="mut2">Deja de ofrecerse para registrar proyectos y para la planificación. Lo que los proyectos ya tomaron no cambia. No se borra: queda en la bitácora.</p><div class="campo"><label>Motivo (obligatorio)</label><input name="motivo" maxlength="300" required></div>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Dar de baja', clase: 'b-peligro', valor: 'ok' }] });
    if (r.valor !== 'ok') return;
    try { await api('POST', `/lineas-base/${l.linea_base_id}/baja`, { motivo: r.datos.motivo }); aviso(`${l.codigo} dada de baja`, 'exito'); window.sgfRefrescar(); } catch (e) { fallo(e); }
  };
  pintar();
  const br = document.getElementById('b-registrar-lb');
  if (br) br.onclick = async () => { const n = await registrarLineaBase(); if (n) location.hash = `#/lineas-base/${n.linea_base_id}`; };
  const ba = document.getElementById('b-agregar-act');
  if (ba) ba.onclick = () => agregarActividadLB(una);
  const be = document.getElementById('b-editar-lb');
  if (be) be.onclick = async () => {
    const r = await modal({ titulo: `Editar ${una.codigo}`, contenido: `<div class="form"><div class="campo ancho"><label>Nombre</label><input name="nombre" maxlength="300" value="${esc(una.nombre)}"></div>
      <div class="campo"><label>Año al que corresponde</label><select name="anio_referencia">${opciones([...new Set([...aniosOfrecidos(anioHoy()), una.anio_referencia].filter(Boolean))].sort().map((a) => [a, a]), una.anio_referencia)}</select></div>
      <div class="campo ancho"><label>Descripción</label><textarea name="descripcion" maxlength="1000" rows="3">${esc(una.descripcion || '')}</textarea></div>
      <div class="campo ancho"><label>Observación</label><textarea name="observacion" maxlength="1000" rows="2">${esc(una.observacion || '')}</textarea></div></div>
      <p class="mut2">El año de referencia no cambia el de cada requerimiento: ese se programa en la lista.</p>`, botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Guardar', clase: 'prim', valor: 'ok' }] });
    if (r.valor !== 'ok') return;
    try { await api('PATCH', `/lineas-base/${una.linea_base_id}`, { ...r.datos, anio_referencia: Number(r.datos.anio_referencia), revision: una.revision }); aviso('Datos de la línea base actualizados', 'exito'); window.sgfRefrescar(); } catch (e) { fallo(e); }
  };
}
