// PROYECTO CONTINUO (continuidad de uno anterior, db/23): se registra con todos sus datos —el usuario los escribe y
// los documentos los complementan— y con su LÍNEA BASE, el documento que guía y controla la incorporación de los
// profesionales y sus planes de trabajo. Cada documento que se sube lo lee el asistente (o la lectura directa de las
// tablas y del texto) y propone lo útil; nada se graba hasta confirmar. El proyecto inmediato sigue en proyectos.js.
import { api, esc, ff, modal, aviso, fallo, opciones, ICONOS } from '../util.js';
import { cargarProyectos, pintarSelectorProyecto } from './proyectos.js';

const DIA = 86400000;
const aDiaN = (s) => Math.floor(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / DIA);
const deDia = (n) => new Date(n * DIA).toISOString().slice(0, 10);
const MODALIDADES_CONTINUO = ['ORDEN_SERVICIO', 'CONTRATO_ADENDAS'];
const DOCS = [['ORDEN_SERVICIO', 'Orden de Servicio', 'la Orden de Servicio'], ['TDR', 'Términos de Referencia', 'los Términos de Referencia'], ['ADENDA', 'Adenda', 'la adenda']];
const docsDe = (m) => DOCS.filter(([t]) => t !== 'ADENDA' || m === 'CONTRATO_ADENDAS');
export const FORMATOS_LB = '.xlsx,.csv,.xml,.pdf,.docx';
const ORIGEN = { IA: 'el asistente de IA', TABLA: 'las columnas del cronograma', TEXTO: 'el texto del documento' };

/** Sube un archivo temporal (1 hora en el servidor). `formato`: null (PDF) o 'linea_base'. */
export async function subirArchivo(archivo, rotulo, formato = null) {
  const r = await fetch(`/api/documentos/temporales${formato ? `?formato=${formato}` : ''}`, { method: 'POST', headers: { 'Content-Type': archivo.type || 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  const t = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${rotulo[0].toUpperCase()}${rotulo.slice(1)}: ${t.error || `Error ${r.status}`}`);
  return t.token;
}

/** Tabla de entregables de la línea base leídos del documento, con su casilla «Incluir». */
export function tablaLineaBase(lista) {
  if (!lista.length) return '<p class="mut2" style="margin:6px 0 0">Sin entregables leídos.</p>';
  return `<div class="tabla-env" style="max-height:300px;overflow:auto;margin-top:8px"><table><thead><tr><th><span class="sr">Incluir</span></th><th>EDT</th><th>Entregable</th><th>Inicio</th><th>Fin</th><th>Responsable</th><th class="d">Avance</th></tr></thead>
    <tbody>${lista.map((e, i) => `<tr><td><input type="checkbox" data-incluir="${i}" ${e.__fuera ? '' : 'checked'} aria-label="Incluir ${esc(e.edt)}"></td><td class="num">${esc(e.edt)}</td><td class="desc">${esc(e.nombre)}</td>
      <td class="num">${e.inicio_lb ? ff(e.inicio_lb) : '—'}</td><td class="num">${e.fin_lb ? ff(e.fin_lb) : '—'}</td><td>${esc(e.responsable || '—')}</td><td class="d num">${Number(e.avance_corte || 0)} %</td></tr>`).join('')}</tbody></table></div>`;
}

/** Zona de carga de un documento (clic o arrastrar). */
const zona = (tipo, nombre, detalle, accept = 'application/pdf,.pdf') => `<label class="zona" data-zona="${tipo}"><input type="file" name="__${tipo}" accept="${accept}" aria-label="${esc(nombre)}">
  <span class="zona-ico">${ICONOS.adendas}</span><span class="zona-txt"><b>${esc(nombre)}</b><small>${esc(detalle)}</small>
  <span class="zona-arch" data-arch data-vacio="Arrastre el archivo aquí o pulse para elegirlo">Arrastre el archivo aquí o pulse para elegirlo</span></span></label>`;

function formContinuo(areas, mods, v) {
  const mod = mods.find((m) => m.codigo === v.modalidad) || mods[0];
  return `<div class="reg">
    <p class="mut" style="margin:0 0 4px"><b>Proyecto continuo:</b> continúa uno anterior. Registre sus datos y su periodo; los documentos los complementan y la <b>línea base</b> guiará la incorporación de los profesionales y sus planes de trabajo.</p>
    <section class="reg-paso"><span class="reg-num">1</span><div class="reg-cont"><h3>Datos del proyecto</h3><div class="form">
      <div class="campo ancho"><label for="c-nombre">Nombre del proyecto</label><input id="c-nombre" name="nombre" value="${esc(v.nombre || '')}" maxlength="300" required placeholder="Denominación del proyecto o servicio"></div>
      <div class="campo"><label for="c-unidad">Unidad usuaria (quien requiere)</label><input id="c-unidad" name="unidad_usuaria" value="${esc(v.unidad_usuaria || '')}" maxlength="200"></div>
      <div class="campo"><label for="c-fin">Financiador / cooperante</label><input id="c-fin" name="financiador" value="${esc(v.financiador || '')}" maxlength="150" placeholder="Ej.: Presupuesto OTI, KfW, BID"></div>
      <div class="campo"><label for="c-area">Gestión del proyecto</label><select id="c-area" name="area_tecnica"><option value="">— Seleccione —</option>${opciones(areas.map((x) => [x, x]), v.area_tecnica)}</select></div>
    </div></div></section>
    <section class="reg-paso"><span class="reg-num">2</span><div class="reg-cont"><h3>Periodo</h3><div class="form form-3">
      <div class="campo"><label for="c-ini">Inicio</label><input id="c-ini" type="date" name="fecha_inicio" value="${esc(v.fecha_inicio || '')}"></div>
      <div class="campo"><label for="c-plazo">Plazo (días calendario)</label><input id="c-plazo" type="number" min="1" max="3650" step="1" name="plazo_dias" value="${esc(v.plazo_dias ?? '')}"></div>
      <div class="campo"><span class="lbl">Fin (calculado)</span><output class="reg-fin" id="c-fin-calc" aria-live="polite">—</output></div>
    </div><p class="mut2">Fin = inicio + plazo − 1, en días calendario.</p></div></section>
    <section class="reg-paso"><span class="reg-num">3</span><div class="reg-cont"><h3>Línea base <span class="etq-oblig">· obligatoria</span></h3>
      <p class="mut2">Documento con los entregables del proyecto anterior (cronograma en Excel, CSV o XML de MS Project, o informe en PDF o Word). El asistente lo lee al subirlo y propone sus entregables: desmarque los que no correspondan. Quedan en el proyecto y se asignan a cada profesional cuando se incorpore.</p>
      <div class="reg-docs">${zona('LINEA_BASE', 'Documento de línea base', 'Excel, CSV, XML de MS Project, PDF o Word · hasta 15 MB', FORMATOS_LB)}</div>
      <p class="mut2" id="lb-estado" role="status"></p><div id="lb-tabla"></div><ul class="reg-adv" id="lb-adv" hidden></ul></div></section>
    <section class="reg-paso"><span class="reg-num">4</span><div class="reg-cont"><h3>Documentos que complementan <span class="etq-oblig">· opcionales</span></h3>
      <p class="mut2">Orden de Servicio, Términos de Referencia${mod.codigo === 'CONTRATO_ADENDAS' ? ' y adenda' : ''}. Al subir cada uno, el asistente completa los datos que falten y avisa dónde el documento difiere de lo escrito (lo escrito no se reemplaza).</p>
      <div class="reg-docs">${DOCS.map(([t, n]) => `<span data-envoltura="${t}" ${t === 'ADENDA' && mod.codigo !== 'CONTRATO_ADENDAS' ? 'hidden' : ''}>${zona(t, n, t === 'ORDEN_SERVICIO' ? 'PDF · confidencial: la ven el Director OTI y el equipo' : 'PDF, hasta 15 MB')}</span>`).join('')}</div>
      <p class="mut2" id="doc-estado" role="status"></p>
      <ul class="reg-dif" id="doc-dif" hidden aria-label="Diferencias con lo registrado"></ul><ul class="reg-info" id="doc-info" hidden></ul><ul class="reg-adv" id="doc-adv" hidden></ul></div></section>
    <section class="reg-paso"><span class="reg-num">5</span><div class="reg-cont"><h3>Modalidad</h3>
      <div class="campo"><select name="modalidad" aria-label="Modalidad">${opciones(mods.map((m) => [m.codigo, m.nombre]), mod.codigo)}</select></div>
      <p class="desc-mod" id="c-desc-mod">${esc(mod.descripcion)}</p>
      <div class="campo" id="c-atipico" ${mod.atipico ? '' : 'hidden'}><label>Motivo del caso atípico (obligatorio)</label><textarea name="motivo_atipico" maxlength="500">${esc(v.motivo_atipico || '')}</textarea></div></div></section>
    <section class="reg-paso"><span class="reg-num">6</span><div class="reg-cont"><h3>Objetivo y descripción</h3>
      <div class="campo"><label for="c-obj">Objetivo</label><textarea id="c-obj" name="objetivo" maxlength="1000" rows="3">${esc(v.objetivo || '')}</textarea></div>
      <div class="campo"><label for="c-desc">Descripción</label><textarea id="c-desc" name="descripcion" maxlength="1000" rows="4">${esc(v.descripcion || '')}</textarea></div></div></section>
    <p class="reg-nota mut2">El código (PRY-AAAA-NNN) lo asigna el sistema. Después de registrarlo, asigne su equipo, incorpore a sus profesionales y asígneles sus entregables desde «Línea base».</p>
    <p class="reg-error" id="reg-error" role="alert" hidden></p>
  </div>`;
}

function enlazarContinuo(velo, { mods, archivos, subidos, lb }) {
  const form = velo.querySelector('form');
  const el = (n) => form.elements[n];
  const $ = (s) => velo.querySelector(s);
  const modalidad = () => el('modalidad').value;
  // periodo
  const pintarFin = () => { const ini = el('fecha_inicio').value; const n = Number(el('plazo_dias').value); $('#c-fin-calc').textContent = ini && Number.isInteger(n) && n >= 1 ? ff(deDia(aDiaN(ini) + n - 1)) : ini ? 'Indique el plazo' : 'Indique el inicio'; };
  el('fecha_inicio').addEventListener('input', pintarFin); el('plazo_dias').addEventListener('input', pintarFin); pintarFin();
  // modalidad
  el('modalidad').addEventListener('change', () => {
    const m = mods.find((x) => x.codigo === modalidad());
    $('#c-desc-mod').textContent = m ? m.descripcion : ''; $('#c-atipico').hidden = !(m && m.atipico);
    $('[data-envoltura="ADENDA"]').hidden = modalidad() !== 'CONTRATO_ADENDAS';
  });
  // lo propuesto por un documento se resalta hasta que el usuario lo edita; lo ya escrito no se reemplaza
  form.addEventListener('input', (e) => { if (e.target.classList.contains('leido')) { e.target.classList.remove('leido'); const etq = e.target.closest('.campo')?.querySelector('.etq-leido'); if (etq) etq.remove(); } });
  const poner = (c, valor) => { c.value = valor; c.dispatchEvent(new Event('input')); c.classList.add('leido'); const lbl = c.closest('.campo')?.querySelector('label'); if (lbl && !lbl.querySelector('.etq-leido')) lbl.insertAdjacentHTML('beforeend', ' <span class="etq-leido">Leído del documento</span>'); };
  const proponer = (n, valor) => { const c = el(n); if (!c || valor === null || valor === undefined || valor === '') return null; if (String(c.value) === String(valor)) return null; if (c.value && !c.classList.contains('leido')) return 'distinto'; poner(c, valor); return 'puesto'; };
  const ETIQUETAS = { nombre: 'Nombre', unidad_usuaria: 'Unidad usuaria', financiador: 'Financiador', plazo_dias: 'Plazo (días calendario)', objetivo: 'Objetivo', descripcion: 'Descripción' };
  const dif = $('#doc-dif');
  dif.addEventListener('click', (e) => { const b = e.target.closest('[data-usar]'); if (!b) return; poner(el(b.dataset.usar), b.dataset.valor); pintarFin(); b.closest('li').remove(); if (!dif.querySelector('li')) dif.hidden = true; });

  // línea base: al elegir el archivo se sube y se lee
  const pintarLb = () => {
    $('#lb-tabla').innerHTML = lb.entregables ? tablaLineaBase(lb.entregables) : '';
    $('#lb-tabla').querySelectorAll('[data-incluir]').forEach((c) => { c.onchange = () => { lb.entregables[Number(c.dataset.incluir)].__fuera = !c.checked; contarLb(); }; });
    contarLb();
  };
  const contarLb = () => { if (!lb.entregables) return; const n = lb.entregables.filter((e) => !e.__fuera).length; $('#lb-estado').textContent = `${n} de ${lb.entregables.length} entregable(s) leído(s) con ${ORIGEN[lb.origen] || 'el documento'}${lb.fecha_corte ? ` · corte al ${ff(lb.fecha_corte)}` : ''}.`; };
  const leerLineaBase = async (archivo) => {
    $('#lb-estado').textContent = 'El asistente está leyendo la línea base…'; $('#lb-adv').hidden = true; $('#lb-tabla').innerHTML = '';
    try {
      lb.token = await subirArchivo(archivo, 'el documento de línea base', 'linea_base');
      const r = await api('POST', '/proyectos/leer-linea-base', { documento: lb.token });
      Object.assign(lb, { entregables: r.entregables, origen: r.origen, fecha_corte: r.fecha_corte });
      $('#lb-adv').innerHTML = (r.advertencias || []).map((a) => `<li>${esc(a)}</li>`).join(''); $('#lb-adv').hidden = !(r.advertencias || []).length;
      if (!r.entregables.length) $('#lb-estado').textContent = 'No se identificaron entregables en el documento.';
      pintarLb();
    } catch (e) { lb.token = null; lb.entregables = null; $('#lb-estado').textContent = ''; fallo(e); }
  };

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
      const datos = [r.numero_os ? `Orden de Servicio N.° ${r.numero_os}` : null,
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
      if (t === 'LINEA_BASE') { lb.archivo = f; pintarZona(f); leerLineaBase(f); return; }
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { aviso('Solo se admiten archivos PDF', 'error'); return; }
      archivos[t] = f; pintarZona(f); analizarDocumentos();
    };
    if (t === 'LINEA_BASE' ? lb.archivo : archivos[t]) pintarZona(t === 'LINEA_BASE' ? lb.archivo : archivos[t]);
    input.addEventListener('change', () => elegido(input.files[0]));
    z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
    z.addEventListener('dragleave', () => z.classList.remove('sobre'));
    z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('sobre'); elegido(e.dataTransfer.files[0]); });
  });
  if (lb.entregables) pintarLb();

  // validación antes de cerrar
  const err = $('#reg-error');
  const validar = () => {
    const faltan = [];
    if (String(el('nombre').value || '').trim().length < 5) faltan.push('el nombre del proyecto (al menos 5 caracteres)');
    const n = el('plazo_dias').value;
    if (n !== '' && (!Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 3650)) faltan.push('un plazo válido (de 1 a 3650 días)');
    if (n !== '' && !el('fecha_inicio').value) faltan.push('la fecha de inicio (para calcular el periodo)');
    if (!lb.entregables || !lb.entregables.some((e) => !e.__fuera)) faltan.push('la línea base: adjunte el documento y deje marcado al menos un entregable');
    if (!$('#c-atipico').hidden && String(el('motivo_atipico').value || '').trim().length < 15) faltan.push('el motivo del caso atípico (al menos 15 caracteres)');
    if (!faltan.length) { err.hidden = true; return true; }
    err.textContent = `Falta: ${faltan.join('; ')}.`; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return false;
  };
  const prim = velo.querySelector('.pie .btn.prim');
  velo.querySelector('.pie').addEventListener('click', (e) => { if (e.target.closest('.btn') === prim && !validar()) e.stopPropagation(); }, true);
}

/** Ventana «Registrar proyecto continuo». Devuelve true si se registró. */
export async function registrarProyectoContinuo(previo = {}, archivos = {}, subidos = {}, lb = {}) {
  let areas = []; let mods = [];
  try { [areas, mods] = await Promise.all([api('GET', '/proyectos/areas'), api('GET', '/modalidades').then((c) => c.modalidades)]); } catch (err) { fallo(err); return false; }
  mods = mods.filter((m) => MODALIDADES_CONTINUO.includes(m.codigo));
  const v = { modalidad: 'ORDEN_SERVICIO', ...previo };
  const espera = modal({ titulo: 'Registrar proyecto continuo', ancho: 920, contenido: formContinuo(areas, mods, v), botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar proyecto', clase: 'prim', valor: 'ok' }] });
  const velo = [...document.querySelectorAll('.velo')].pop();
  if (velo) { velo.querySelector('.modal').classList.add('modal-reg'); enlazarContinuo(velo, { mods, archivos, subidos, lb }); }
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const datos = { ...r.datos };
  for (const k of Object.keys(datos)) if (k.startsWith('__')) delete datos[k];
  if (datos.plazo_dias === null) delete datos.plazo_dias; else datos.plazo_dias = Number(datos.plazo_dias);
  try {
    const documentos = {};
    for (const [t, , rotulo] of docsDe(datos.modalidad)) {
      if (!archivos[t]) continue;
      if (!subidos[t] || subidos[t].archivo !== archivos[t]) subidos[t] = { archivo: archivos[t], token: await subirArchivo(archivos[t], rotulo) };
      documentos[t] = subidos[t].token;
    }
    const entregables = lb.entregables.filter((e) => !e.__fuera).map(({ __fuera, ...e }) => e);
    const n = await api('POST', '/proyectos', { ...datos, tipo_registro: 'CONTINUO', documentos, linea_base: { documento: lb.token, entregables, fecha_corte: lb.fecha_corte || null } });
    aviso(`Proyecto continuo registrado con el código ${n.codigo}${n.linea_base ? ` y ${n.linea_base.entregables} entregable(s) de línea base` : ''}. Asigne su equipo, incorpore a sus profesionales y asígneles sus entregables desde «Línea base».`, 'exito');
    if (n.documentos_pendientes && n.documentos_pendientes.length) aviso(`No se pudo guardar: ${n.documentos_pendientes.join('; ')}.`, 'error');
    await cargarProyectos(); pintarSelectorProyecto();
    return true;
  } catch (err) {
    fallo(err);
    if (/línea base|documento de línea base/i.test(err.message || '')) { lb.token = null; } // el temporal pudo vencer: se vuelve a subir
    return registrarProyectoContinuo(datos, archivos, subidos, lb);
  }
}

/** Pregunta qué tipo de proyecto se registra: 'CONTINUO', 'INMEDIATO' o null (cancelado). */
export async function elegirTipoProyecto() {
  const r = await modal({
    titulo: 'Registrar proyecto', ancho: 720,
    contenido: `<p style="margin:0 0 10px">¿Qué tipo de proyecto va a registrar?</p>
      <div class="form">
        <div class="tarjeta" style="padding:12px 14px"><b>Proyecto continuo</b><p class="mut2" style="margin:4px 0 0">Continúa uno anterior. Se registra con todos sus datos, que la Orden de Servicio y los TDR complementan, y con su <b>línea base</b>: el documento que guía y controla la incorporación de los profesionales y sus planes de trabajo. Los profesionales se registran después.</p></div>
        <div class="tarjeta" style="padding:12px 14px"><b>Proyecto inmediato</b><p class="mut2" style="margin:4px 0 0">El registro de siempre: la Orden de Servicio y los TDR son requisito y el sistema propone los datos del proyecto a partir de ellos.</p></div>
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
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const coincide = (e, p) => { const r = norm(e.responsable); return !!r && [p.perfil, p.nombres, p.clave].some((x) => { const n = norm(x); return n && (r.includes(n) || n.includes(r)); }); };
  const candidatos = lb.filter((e) => e.sin_asignar || e.consultor_id === Number(preelegido));
  const filas = (pid) => candidatos.map((e) => `<tr><td><input type="checkbox" name="lb_${e.entregable_id}" ${e.consultor_id === Number(pid) || (e.sin_asignar && coincide(e, profesionales.find((p) => p.consultor_id === Number(pid)) || {})) ? 'checked' : ''} aria-label="${esc(e.edt)}"></td>
    <td class="num">${esc(e.edt)}</td><td class="desc">${esc(e.nombre)}</td><td>${esc(e.responsable || '—')}</td><td>${e.sin_asignar ? '<span class="mut2">Sin asignar</span>' : esc(e.clave || '')}</td></tr>`).join('');
  const inicial = preelegido || profesionales[0].consultor_id;
  const espera = modal({
    titulo: 'Asignar entregables de la línea base', ancho: 860,
    contenido: `<div class="campo"><label>Profesional</label><select name="consultor_id">${opciones(profesionales.map((p) => [p.consultor_id, `${p.clave} · ${p.nombres}${p.perfil ? ` (${p.perfil})` : ''}`]), inicial)}</select></div>
      <p class="mut2" style="margin:4px 0 6px">Se marcan los entregables sin asignar cuyo responsable coincide con el perfil o el nombre del profesional; revise y confirme. Desmarcar uno que ya era suyo lo deja sin asignar.</p>
      <div class="tabla-env" style="max-height:340px;overflow:auto"><table><thead><tr><th><span class="sr">Elegir</span></th><th>EDT</th><th>Entregable</th><th>Responsable (documento)</th><th>Asignado a</th></tr></thead><tbody id="asg-filas">${filas(inicial)}</tbody></table></div>
      <div class="campo"><label>Motivo (opcional, queda en la bitácora)</label><input name="motivo" maxlength="300"></div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Asignar', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  const sel = velo && velo.querySelector('select[name="consultor_id"]');
  if (sel) sel.onchange = () => { velo.querySelector('#asg-filas').innerHTML = filas(sel.value); };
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
    if (!elegidas.length && !quitar.length) { aviso('No eligió ningún entregable', 'error'); return false; }
    aviso(`Línea base actualizada: ${elegidas.length} entregable(s) asignado(s)${quitar.length ? ` y ${quitar.length} liberado(s)` : ''}`, 'exito');
    return true;
  } catch (err) { fallo(err); return false; }
}

/** Cargar la línea base de un proyecto continuo que aún no la tiene (o agregar entregables). */
export async function cargarLineaBase(proyectoId) {
  const lb = {};
  const espera = modal({
    titulo: 'Cargar línea base', ancho: 880,
    contenido: `<p class="mut2" style="margin:0">El asistente lee el documento al subirlo y propone sus entregables: desmarque los que no correspondan.</p>
      <div class="reg-docs" style="margin-top:8px">${zona('LINEA_BASE', 'Documento de línea base', 'Excel, CSV, XML de MS Project, PDF o Word · hasta 15 MB', FORMATOS_LB)}</div>
      <p class="mut2" id="lb-estado" role="status"></p><div id="lb-tabla"></div><ul class="reg-adv" id="lb-adv" hidden></ul>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar línea base', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  const $ = (s) => velo.querySelector(s);
  const z = $('.zona'); const input = z.querySelector('input');
  const leer = async (f) => {
    if (!f) return;
    z.querySelector('[data-arch]').textContent = f.name; z.classList.add('lista');
    $('#lb-estado').textContent = 'El asistente está leyendo la línea base…'; $('#lb-tabla').innerHTML = ''; $('#lb-adv').hidden = true;
    try {
      lb.token = await subirArchivo(f, 'el documento de línea base', 'linea_base');
      const r = await api('POST', '/proyectos/leer-linea-base', { documento: lb.token });
      Object.assign(lb, { entregables: r.entregables, origen: r.origen, fecha_corte: r.fecha_corte });
      $('#lb-tabla').innerHTML = tablaLineaBase(r.entregables);
      $('#lb-tabla').querySelectorAll('[data-incluir]').forEach((c) => { c.onchange = () => { lb.entregables[Number(c.dataset.incluir)].__fuera = !c.checked; }; });
      $('#lb-estado').textContent = `${r.entregables.length} entregable(s) leído(s) con ${ORIGEN[r.origen] || 'el documento'}.`;
      $('#lb-adv').innerHTML = (r.advertencias || []).map((a) => `<li>${esc(a)}</li>`).join(''); $('#lb-adv').hidden = !(r.advertencias || []).length;
    } catch (e) { $('#lb-estado').textContent = ''; fallo(e); }
  };
  input.addEventListener('change', () => leer(input.files[0]));
  z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
  z.addEventListener('dragleave', () => z.classList.remove('sobre'));
  z.addEventListener('drop', (e) => { e.preventDefault(); z.classList.remove('sobre'); leer(e.dataTransfer.files[0]); });
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const entregables = (lb.entregables || []).filter((e) => !e.__fuera).map(({ __fuera, ...e }) => e);
  if (!entregables.length) { aviso('Adjunte el documento y deje marcado al menos un entregable', 'error'); return false; }
  try {
    const n = await api('POST', `/proyectos/${proyectoId}/linea-base`, { documento: lb.token, entregables, fecha_corte: lb.fecha_corte || null });
    aviso(`Línea base registrada: ${n.entregables} entregable(s)`, 'exito');
    if (n.pendientes && n.pendientes.length) aviso(n.pendientes.join('; '), 'error');
    return true;
  } catch (err) { fallo(err); return false; }
}


/**
 * Tras incorporar un profesional a un proyecto continuo: si la línea base tiene entregables sin asignar, ofrece
 * asignárselos de inmediato (con los que coinciden con su perfil ya marcados).
 */
export async function ofrecerAsignacion(p) {
  if (!p || Number(p.con_linea_base) !== 1 || p.codigo === 'GF2026') return false;
  let lb = []; let profesionales = [];
  try { [lb, profesionales] = await Promise.all([api('GET', `/linea-base?proyecto_id=${p.proyecto_id}`), api('GET', `/proyectos/${p.proyecto_id}/profesionales`)]); } catch { return false; }
  const libres = lb.filter((e) => e.sin_asignar).length;
  if (!libres || !profesionales.length) return false;
  const nuevo = profesionales.reduce((a, b) => (b.consultor_id > a.consultor_id ? b : a));
  const r = await modal({ titulo: 'Línea base del proyecto', contenido: `<p style="margin:0">La línea base tiene <b>${libres}</b> entregable(s) sin profesional. ¿Desea asignar ahora los que le corresponden a <b>${esc(nuevo.nombres)}</b>?</p>`, botones: [{ texto: 'Más tarde', valor: null }, { texto: 'Asignar ahora', clase: 'prim', valor: 'ok' }] });
  if (r.valor !== 'ok') return false;
  return asignarLineaBase(p.proyecto_id, lb, profesionales, nuevo.consultor_id);
}
