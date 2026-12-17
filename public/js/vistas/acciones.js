/**
 * Acciones ejecutadas por actividad: el profesional registra, el día que corresponda, lo que hizo en una actividad
 * (o en una de sus subactividades), el avance que alcanzó y los documentos que lo respaldan (PDF, Word o imagen).
 * Cada registro queda grabado en la actividad (puede haber varios) y el equipo lo ve también en Supervisión diaria.
 * La aplicación calcula cuánto vale un día de trabajo (100 % ÷ días hábiles del plan) y sugiere el avance.
 * Una acción se puede editar: queda como una corrección (otro registro que reemplaza al original, con su motivo).
 */
import { api, estado, esc, ff, badge, aviso, fallo, modal, titulo, esProfesional, accionesCabecera, dia as nDia } from '../util.js';
import { ordenarPorPendientes, enSeguimiento } from './consultor.js';

const ACEPTA = '.pdf,.docx,.jpg,.jpeg,.png';
const MAX_DOCS = 10;
const num = (n) => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
const dia = (s) => String(s || '').slice(0, 10);

async function subirDocumento(archivo) {
  const r = await fetch('/api/acciones/temporales', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  const x = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(x.error || `Error ${r.status}`);
  return x;
}

/**
 * Visor del documento de una acción, dentro de la aplicación: PDF e imagen en línea; Word como texto (el navegador no
 * muestra .docx). Siempre con la opción de descargar el original.
 */
export async function verDocumento(e, { titulo: tituloVentana = null, subtitulo = '' } = {}) {
  const url = `/api/documentos/${e.documento_id}/archivo`;
  const descargar = `<a href="${url}?descargar=1" download>Descargar el original</a>`;
  const esPdf = /pdf/i.test(e.tipo_mime || '') || /\.pdf$/i.test(e.nombre);
  const esImagen = /^image\//i.test(e.tipo_mime || '') || /\.(jpe?g|png)$/i.test(e.nombre);
  const esWord = /wordprocessingml/i.test(e.tipo_mime || '') || /\.docx$/i.test(e.nombre);
  let cuerpo;
  if (esPdf) cuerpo = `<iframe src="${url}#navpanes=0&zoom=100" title="${esc(e.nombre)}" class="visor-pdf"></iframe>`;
  else if (esImagen) cuerpo = `<div class="visor-imagen"><img src="${url}" alt="${esc(e.nombre)}"></div>`;
  else if (esWord) {
    try {
      const c = await api('GET', `/documentos/${e.documento_id}/contenido`);
      cuerpo = c.texto.trim() ? `<pre class="visor-texto">${esc(c.texto)}</pre>` : '<p class="vacio">El documento Word no tiene texto para mostrar.</p>';
    } catch (err) { cuerpo = `<p class="vacio">No se pudo leer el documento: ${esc(err.message)}</p>`; }
  } else cuerpo = '<p class="vacio">Este formato no se puede mostrar en la aplicación.</p>';
  await modal({ titulo: tituloVentana || e.nombre, ancho: esPdf ? 1400 : 900, botones: [], textoCerrar: 'Salir',
    contenido: `${subtitulo ? `<div class="mut2" style="margin-bottom:8px">${esc(subtitulo)}</div>` : ''}${cuerpo}<div class="acciones" style="margin-top:8px"><span class="mut2">${esPdf ? 'Si el visor no muestra el PDF, el archivo puede estar dañado: ' : ''}${descargar}</span></div>` });
}

// ---------------------------------------------------------------- desplegable de acciones (ficha y «Registrar acciones»)
/** Variación del avance que dejó una acción, en puntos porcentuales (null en el primer registro de la actividad). */
const variacion = (x) => (x.avance_anterior === null || x.avance_anterior === undefined ? null : Math.round((Number(x.avance) - Number(x.avance_anterior)) * 100) / 100);
const chipVariacion = (x) => {
  const v = variacion(x);
  if (v === null) return '<span class="acc-var inicial" title="Primer registro de la actividad">inicio</span>';
  return `<span class="acc-var${v < 0 ? ' baja' : v === 0 ? ' cero' : ''}" title="Avance ${num(x.avance_anterior)} % → ${num(x.avance)} % (puntos porcentuales)">${v > 0 ? '+' : ''}${num(v)} pp</span>`;
};

const deSubactividad = (x) => x.subactividad_indice !== null && x.subactividad_indice !== undefined;
/** Clave del desplegable de acciones: de la actividad o de una de sus subactividades («id:k»). */
export const claveAcc = (actividad_id, sub = null) => (sub === null || sub === undefined || sub === '' ? String(actividad_id) : `${actividad_id}:${sub}`);
/**
 * Las acciones de la subactividad `k` de una actividad; con `k` null, las registradas en la actividad sin subactividad.
 * Cada acción de una actividad con subactividades pertenece a una de ellas y se muestra dentro de esa subactividad (17/12/2026).
 */
export function accionesDeSub(acciones, k = null) {
  return (acciones || []).filter((x) => (k === null || k === undefined ? !deSubactividad(x) : deSubactividad(x) && Number(x.subactividad_indice) === Number(k)));
}

/** Botón «▸ N acciones registradas» de una actividad o de una subactividad (`sub`); vacío si no tiene. */
export function botonAccionesMini(acciones, actividad_id, abierta, sub = null) {
  if (!acciones.length) return '';
  const n = acciones.length;
  const deSub = sub !== null && sub !== undefined;
  return `<button type="button" class="btn peq acc-toggle" data-acctoggle="${actividad_id}"${deSub ? ` data-accsub="${sub}"` : ''} aria-expanded="${abierta}" title="Mostrar u ocultar las acciones registradas${deSub ? ' en esta subactividad' : ''}">${abierta ? '▾' : '▸'} ${n === 1 ? '1 acción registrada' : `${n} acciones registradas`}</button>`;
}

/**
 * Línea de tiempo de las acciones de una actividad (en el orden que da el servidor: la más reciente arriba): fecha,
 * variación del avance, lo hecho, documentos, avance alcanzado, quién la registró y, si se puede, «Editar».
 * `limite`: cuántas mostrar (0 = todas). `subactividades`: las de la actividad; si las acciones son de ellas, se agrupan
 * bajo cada subactividad (1.1, 1.2…) con su nombre y su avance, en lugar de ir todas en una sola lista (12/12/2026).
 */
export function listaAcciones(acciones, actividad_id, { editable = false, limite = 0, subactividades = [], agrupar = true } = {}) {
  const ver = limite ? acciones.slice(0, limite) : acciones;
  const deSub = ver.some(deSubactividad);
  if (!deSub || !agrupar) return lineaAcciones(ver, actividad_id, editable, !agrupar); // sin agrupar: ya se muestran dentro de su subactividad
  // grupos: primero lo de la actividad (sin subactividad) y luego cada subactividad en su orden; dentro, la más reciente arriba
  const grupos = new Map();
  for (const x of ver) {
    const k = x.subactividad_indice === null || x.subactividad_indice === undefined ? -1 : Number(x.subactividad_indice);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(x);
  }
  return `<div class="acc-grupos">${[...grupos.keys()].sort((a, b) => a - b).map((k) => {
    const lista = grupos.get(k); const s = k >= 0 ? (subactividades || [])[k] : null;
    const titulo = k < 0 ? 'De la actividad' : `Subactividad ${esc(lista[0].numero || String(k + 1))}`;
    return `<section class="acc-grupo"><h4 class="acc-grupo-cab"><span>${titulo}</span>${s && s.texto ? `<span class="acc-grupo-nom">${esc(s.texto)}</span>` : ''}<span class="acc-grupo-n mut2">${lista.length === 1 ? '1 acción' : `${lista.length} acciones`}${s && s.avance !== undefined && s.avance !== null ? ` · avance ${num(s.avance)} %` : ''}</span></h4>${lineaAcciones(lista, actividad_id, editable, true)}</section>`;
  }).join('')}</div>`;
}

/** La línea de tiempo de un grupo de acciones (con `enGrupo` no repite «Subactividad n» en cada una). */
function lineaAcciones(ver, actividad_id, editable, enGrupo = false) {
  return `<ol class="acc-mini acc-linea">${ver.map((x) => `<li>
      <span class="acc-mini-f"><b class="num">${ff(x.fecha)}</b>${chipVariacion(x)}</span>
      <span class="acc-mini-t">${x.subactividad_indice !== null && x.subactividad_indice !== undefined && !enGrupo ? `<span class="mut2">Subactividad ${esc(x.numero)}</span>` : ''}<span class="acc-mini-txt">${esc(x.descripcion)}</span>${x.comentario ? `<small class="mut2">Motivo de la baja: ${esc(x.comentario)}</small>` : ''}${x.corregida ? `<small class="acc-corregida">Corregida${x.motivo_correccion ? `: ${esc(x.motivo_correccion)}` : ''}</small>` : ''}${x.evidencias.length ? `<span class="acc-mini-docs">${x.evidencias.map((e) => `<button type="button" class="enlace acc-doc" data-doc="${e.documento_id}" data-acc="${actividad_id}" title="Ver el documento">${esc(e.nombre)}</button>`).join('')}</span>` : ''}</span>
      <span class="num acc-mini-av" title="Avance alcanzado"><b>${num(x.avance)} %</b></span>
      <span class="mut2 acc-mini-quien">${esc(x.registrado_por || '')}</span>
      <span class="acc-mini-ed">${editable && x.puede_editar ? `<button type="button" class="btn peq" data-accedit="${x.parte_id}" data-acc="${actividad_id}" title="Editar esta acción (queda como corrección, con su motivo)">Editar</button>` : ''}</span></li>`).join('')}</ol>`;
}

/** Fila desplegada de una tabla con la línea de tiempo de las acciones de una actividad. */
export function filaAccionesMini(acciones, actividad_id, { antes = 1, columnas = 7, editable = false, subactividades = [], sub = null } = {}) {
  const deSub = sub !== null && sub !== undefined;
  return `<tr class="acc-desplegable${deSub ? ' acc-de-sub' : ''}" data-accde="${claveAcc(actividad_id, sub)}"${deSub ? ` data-subde="${actividad_id}"` : ''}>${antes ? `<td colspan="${antes}"></td>` : ''}<td colspan="${columnas}">${listaAcciones(acciones, actividad_id, { editable, subactividades, agrupar: !deSub })}</td></tr>`;
}

/** Conecta el botón del desplegable, los documentos y «Editar» dentro de `cont` (tablas y tarjetas). */
export function conectarAccionesMini(cont, accionesPor, { alternar, alCerrar }) {
  cont.querySelectorAll('[data-acctoggle]').forEach((b) => { b.onclick = () => alternar(claveAcc(b.dataset.acctoggle, b.dataset.accsub)); });
  cont.querySelectorAll('.acc-mini [data-doc]').forEach((b) => {
    b.onclick = () => { const e = ((accionesPor || {})[b.dataset.acc] || []).flatMap((x) => x.evidencias).find((y) => y.documento_id === Number(b.dataset.doc)); if (e) verDocumento(e); };
  });
  cont.querySelectorAll('.acc-mini [data-accedit]').forEach((b) => {
    b.onclick = () => abrirAcciones(Number(b.dataset.acc), { editar: Number(b.dataset.accedit), alCerrar });
  });
}

// ---------------------------------------------------------------- ventana de acciones de una actividad
/**
 * Ventana de las acciones de una actividad: registrar (si se puede), ver las ya registradas y editarlas.
 * `editar`: parte_id de la acción que se abre directamente en edición. `subactividad`: índice de la subactividad que
 * queda elegida al registrar (se abre desde la fila de esa subactividad).
 */
export async function abrirAcciones(actividad_id, { alCerrar, editar, subactividad = null } = {}) {
  let info;
  try { info = await api('GET', `/actividades/${actividad_id}/acciones`); } catch (err) { fallo(err); return; }
  let cambios = 0;
  let editando = editar ? info.acciones.find((x) => x.parte_id === editar && x.puede_editar) || null : null;
  if (editar && !editando) aviso('Esa acción ya no se puede editar (pudo ser corregida por otro usuario)', 'error');
  const cerrada = modal({ titulo: 'ACCIONES EJECUTADAS', ancho: 820, botones: [], textoCerrar: 'Salir', contenido: '<div class="acc-vent" id="acc-vent"></div>' });
  const caja = document.querySelector('.velo:last-of-type #acc-vent');
  let docs = []; // documentos nuevos: [{ token, nombre }]
  let retirar = new Set(); // documentos que se retiran al editar (documento_id)

  const ritmoDe = (sub) => (sub === '' || sub === null || sub === undefined ? info.ritmo : info.subactividades[Number(sub)].ritmo);

  const formRegistrar = () => {
    const a = info.actividad; const subs = info.subactividades;
    return `<fieldset class="acc-form"><legend>Registrar una acción</legend>
        <div class="rejilla-2">
          ${subs.length ? `<div class="campo"><label for="acc-sub">Subactividad</label><select id="acc-sub" name="sub">${subs.map((s) => `<option value="${s.indice}"${subactividad !== null && subactividad !== undefined && String(subactividad) === String(s.indice) ? ' selected' : ''}>${esc(a.numero)}.${s.indice + 1} ${esc(s.texto.slice(0, 70))} (${num(s.avance)} %)</option>`).join('')}</select></div>` : ''}
          <div class="campo"><label for="acc-fecha">Fecha en que se ejecutó</label><input type="date" id="acc-fecha" name="fecha" value="${info.hoy}" max="${info.hoy}"></div>
        </div>
        <div class="campo"><label for="acc-desc">Acciones ejecutadas</label><textarea id="acc-desc" name="descripcion" maxlength="2000" rows="4" placeholder="Describa lo que hizo en esta actividad (mínimo 10 caracteres)"></textarea></div>
        <div class="acc-avance">
          <div class="campo"><label for="acc-dias">Días de trabajo que reporta</label><input type="number" id="acc-dias" min="0" max="60" step="0.5" value="1" class="num"></div>
          <div class="campo"><label for="acc-av">Avance alcanzado (%)</label><input type="number" id="acc-av" name="avance" min="0" max="100" step="0.5" class="num"></div>
          <p class="mut2 acc-sugerido" id="acc-sugerido" aria-live="polite"></p>
        </div>
        <div class="campo" id="c-baja" hidden><label for="acc-baja">Motivo de la baja del avance</label><input id="acc-baja" name="motivo_baja" maxlength="500" placeholder="El avance baja respecto del último registrado: explique por qué"></div>
        <div class="campo" id="c-just" hidden><label for="acc-just">Justificación del registro tardío</label><textarea id="acc-just" name="justificacion" maxlength="500" rows="2" placeholder="Obligatoria si la acción es de hace más de ${info.parte_dias_atras} días hábiles"></textarea></div>
        ${campoDocs()}
        <div class="acc-pie"><button type="button" class="btn prim" id="acc-registrar">Registrar acción</button></div>
      </fieldset>`;
  };

  const formEditar = (x) => `<fieldset class="acc-form acc-editando"><legend>Editar la acción del ${ff(x.fecha)}</legend>
        <p class="mut2 acc-nota">La acción original no se borra: queda en el historial y esta edición la reemplaza como corrección, con el motivo que indique.</p>
        ${x.subactividad_indice !== null ? `<div class="campo"><label>Subactividad</label><div class="acc-fijo">${esc(x.numero)}</div></div>` : ''}
        <div class="rejilla-2">
          <div class="campo"><label for="acc-fecha">Fecha en que se ejecutó</label><input type="date" id="acc-fecha" name="fecha" value="${dia(x.fecha)}" max="${info.hoy}"></div>
          <div class="campo"><label for="acc-av">Avance alcanzado (%)</label><input type="number" id="acc-av" name="avance" min="0" max="100" step="0.5" class="num" value="${x.avance}"${x.edita_avance ? '' : ' disabled'}>
            ${x.edita_avance ? '' : '<small class="mut2">Solo el último registro de la actividad corrige el avance (es el que fija su avance vigente).</small>'}</div>
        </div>
        <div class="campo"><label for="acc-desc">Acciones ejecutadas</label><textarea id="acc-desc" name="descripcion" maxlength="2000" rows="4">${esc(x.descripcion)}</textarea></div>
        <div class="campo" id="c-just" hidden><label for="acc-just">Justificación del registro tardío</label><textarea id="acc-just" name="justificacion" maxlength="500" rows="2" placeholder="La nueva fecha es anterior: justifique si es de hace más de ${info.parte_dias_atras} días hábiles">${esc(x.justificacion || '')}</textarea></div>
        ${x.evidencias.length ? `<div class="campo"><label>Documentos de la acción</label><ul class="acc-lista-docs" id="acc-existentes">${x.evidencias.map((e) => `<li class="${retirar.has(e.documento_id) ? 'retirado' : ''}"><button type="button" class="enlace" data-doc="${e.documento_id}">${esc(e.nombre)}</button><button type="button" class="btn peq fantasma" data-retirar="${e.documento_id}">${retirar.has(e.documento_id) ? 'Conservar' : 'Retirar'}</button></li>`).join('')}</ul></div>` : ''}
        ${campoDocs('Agregar documentos')}
        <div class="campo"><label for="acc-motivo">Motivo de la corrección</label><input id="acc-motivo" name="motivo" maxlength="500" placeholder="Por qué se corrige esta acción (mínimo 5 caracteres)"></div>
        <div class="acc-pie"><button type="button" class="btn" id="acc-cancelar">Cancelar edición</button><button type="button" class="btn prim" id="acc-guardar">Guardar corrección</button></div>
      </fieldset>`;

  const campoDocs = (rotulo = 'Documentos de respaldo') => `<div class="campo"><label>${rotulo} <span class="mut2">(PDF, Word o imagen JPG/PNG; hasta ${MAX_DOCS}, 15 MB cada uno)</span></label>
          <div class="acc-docs"><button type="button" class="btn peq" id="acc-adjuntar">Adjuntar documento</button><input type="file" id="acc-arch" accept="${ACEPTA}" multiple hidden><ul id="acc-lista" class="acc-lista-docs"></ul></div></div>`;

  const pintar = () => {
    const a = info.actividad;
    caja.innerHTML = `
      <div class="acc-cab"><div><b>${esc(a.numero)}. ${esc(a.descripcion)}</b>
        <div class="mut2">Plan ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}${a.inicio_real ? ` · Real ${ff(a.inicio_real)} – ${a.fin_real ? ff(a.fin_real) : '…'}` : ''}</div></div>${badge(a.estado)}</div>
      <div class="acc-ritmo" id="acc-ritmo"></div>
      ${editando ? formEditar(editando) : info.puede_registrar ? formRegistrar() : `<div class="alerta"><div class="t">No se pueden registrar acciones</div><div class="d">${esc(info.motivo_no)}</div></div>`}
      ${editando || info.puede_registrar ? '' : `<h3 class="acc-h">Registros de la actividad <span class="mut2">(${info.acciones.length})</span></h3>
      ${info.acciones.length ? `<ol class="acc-historial">${info.acciones.map((x) => `<li class="${editando && editando.parte_id === x.parte_id ? 'en-edicion' : ''}">
        <div class="acc-reg-cab"><b class="num">${ff(x.fecha)}</b>${x.subactividad_indice !== null ? `<span class="mut2">Subactividad ${esc(x.numero)}</span>` : ''}
          <span class="num acc-delta">${x.avance_anterior !== null ? `${num(x.avance_anterior)} % → ` : ''}<b>${num(x.avance)} %</b></span></div>
        <div class="acc-reg-txt">${esc(x.descripcion)}</div>
        ${x.comentario ? `<div class="mut2">Motivo de la baja: ${esc(x.comentario)}</div>` : ''}${x.justificacion ? `<div class="mut2">Registro tardío: ${esc(x.justificacion)}</div>` : ''}
        ${x.corregida ? `<div class="acc-corregida">Corregida${x.motivo_correccion ? `: ${esc(x.motivo_correccion)}` : ''}</div>` : ''}
        ${x.evidencias.length ? `<div class="acc-reg-docs">${x.evidencias.map((e) => `<button type="button" class="enlace" data-doc="${e.documento_id}" title="Ver el documento">${esc(e.nombre)}</button>`).join('')}</div>` : ''}
        <div class="mut2 acc-reg-pie">${x.corregida ? `Registrado por ${esc(x.registrado_original_por || '—')} · corregido por ${esc(x.registrado_por || '—')}${x.registrado_en ? ` el ${ff(x.registrado_en)}` : ''}` : `Registrado por ${esc(x.registrado_por || '—')}${x.registrado_en ? ` el ${ff(x.registrado_en)}` : ''}`}</div></li>`).join('')}</ol>`
        : '<p class="vacio">Aún no hay acciones registradas en esta actividad.</p>'}`}`;
    conectar();
    if (editando) { const f = caja.querySelector('.acc-editando'); if (f) f.scrollIntoView({ block: 'nearest' }); }
  };

  const recargar = async () => { info = await api('GET', `/actividades/${actividad_id}/acciones`); };

  function conectar() {
    const $ = (s) => caja.querySelector(s);
    caja.querySelectorAll('[data-doc]').forEach((b) => {
      b.onclick = () => { const e = info.acciones.flatMap((x) => x.evidencias).find((y) => y.documento_id === Number(b.dataset.doc)); if (e) verDocumento(e); };
    });
    const pintarRitmo = () => {
      const sub = editando ? editando.subactividad_indice : $('#acc-sub') ? $('#acc-sub').value : '';
      const r = ritmoDe(sub);
      $('#acc-ritmo').innerHTML = `
        <div><small>Duración en el plan</small><b class="num">${r.dias} día${r.dias === 1 ? '' : 's'} háb.</b></div>
        <div><small>1 día de trabajo equivale a</small><b class="num">${num(r.por_dia)} %</b></div>
        <div><small>Avance esperado a hoy</small><b class="num">${num(r.esperado)} %</b><span class="mut2">${r.transcurridos} de ${r.dias} días</span></div>
        <div><small>Avance registrado</small><b class="num">${num(r.avance)} %</b>${r.avance < r.esperado ? '<span class="acc-atraso">por debajo de lo programado</span>' : '<span class="acc-al-dia">al día</span>'}</div>`;
      return r;
    };
    if (!editando && !info.puede_registrar) { pintarRitmo(); return; }
    pintarRitmo();

    // documentos nuevos (registro y edición)
    const pintarDocs = () => {
      $('#acc-lista').innerHTML = docs.map((x, i) => `<li><span>${esc(x.nombre)}</span><button type="button" class="btn peq fantasma" data-quitar="${i}" aria-label="Quitar ${esc(x.nombre)}">Quitar</button></li>`).join('');
      $('#acc-lista').querySelectorAll('[data-quitar]').forEach((b) => { b.onclick = () => { docs.splice(Number(b.dataset.quitar), 1); pintarDocs(); }; });
      const conservados = editando ? editando.evidencias.filter((e) => !retirar.has(e.documento_id)).length : 0;
      $('#acc-adjuntar').disabled = conservados + docs.length >= MAX_DOCS;
    };
    pintarDocs();
    $('#acc-adjuntar').onclick = () => $('#acc-arch').click();
    $('#acc-arch').onchange = async () => {
      const conservados = editando ? editando.evidencias.filter((e) => !retirar.has(e.documento_id)).length : 0;
      const archivos = [...$('#acc-arch').files].slice(0, MAX_DOCS - conservados - docs.length); $('#acc-arch').value = '';
      for (const f of archivos) {
        try { const t = await subirDocumento(f); docs.push({ token: t.token, nombre: t.nombre }); pintarDocs(); } catch (err) { aviso(`${f.name}: ${err.message}`, 'error'); }
      }
    };

    if (editando) { conectarEdicion($, pintarDocs); return; }

    const sugerir = () => {
      const r = pintarRitmo();
      const dias = Math.max(0, Number($('#acc-dias').value) || 0);
      const sugerido = Math.min(100, Math.round((r.avance + dias * r.por_dia) * 100) / 100);
      $('#acc-av').value = sugerido;
      $('#acc-sugerido').textContent = `Sugerido: ${num(r.avance)} % registrado + ${num(dias)} día${dias === 1 ? '' : 's'} × ${num(r.por_dia)} % = ${num(sugerido)} %. Puede ajustarlo.`;
      revisarBaja();
    };
    const revisarBaja = () => { const r = ritmoDe($('#acc-sub') ? $('#acc-sub').value : ''); $('#c-baja').hidden = !(Number($('#acc-av').value) < r.avance); };
    $('#acc-dias').oninput = sugerir;
    $('#acc-av').oninput = revisarBaja;
    if ($('#acc-sub')) $('#acc-sub').onchange = sugerir;
    $('#acc-fecha').onchange = () => { $('#c-just').hidden = !($('#acc-fecha').value && $('#acc-fecha').value < info.hoy); };
    sugerir();

    $('#acc-registrar').onclick = async () => {
      const descripcion = $('#acc-desc').value.trim();
      if (descripcion.length < 10) { aviso('Describa las acciones ejecutadas (mínimo 10 caracteres)', 'error'); $('#acc-desc').focus(); return; }
      const avance = $('#acc-av').value;
      if (avance === '' || Number(avance) < 0 || Number(avance) > 100) { aviso('Indique el avance alcanzado (de 0 a 100 %)', 'error'); $('#acc-av').focus(); return; }
      const b = $('#acc-registrar'); b.disabled = true; b.textContent = 'Registrando…';
      try {
        const r = await api('POST', `/actividades/${actividad_id}/acciones`, {
          fecha: $('#acc-fecha').value, descripcion, avance: Number(avance),
          subactividad_indice: $('#acc-sub') ? Number($('#acc-sub').value) : undefined,
          motivo_baja: $('#c-baja').hidden ? undefined : $('#acc-baja').value, justificacion: $('#c-just').hidden ? undefined : $('#acc-just').value,
          evidencias: docs.map((x) => x.token),
        });
        cambios += 1; docs = [];
        aviso(`Acción registrada${r.evidencias && r.evidencias.length ? ` con ${r.evidencias.length} documento${r.evidencias.length === 1 ? '' : 's'}` : ''}`, 'exito');
        if (r.evidencias_pendientes && r.evidencias_pendientes.length) aviso(`No se guardaron: ${r.evidencias_pendientes.join('; ')}`, 'error');
        await recargar();
        pintar();
      } catch (err) {
        fallo(err);
        if (err.datos && err.datos.requiereJustificacion) { $('#c-just').hidden = false; $('#acc-just').focus(); }
        b.disabled = false; b.textContent = 'Registrar acción';
      }
    };
  }

  function conectarEdicion($, pintarDocs) {
    const x = editando;
    const revisarFecha = () => { $('#c-just').hidden = !($('#acc-fecha').value && $('#acc-fecha').value < dia(x.fecha)); };
    $('#acc-fecha').onchange = revisarFecha;
    revisarFecha();
    caja.querySelectorAll('[data-retirar]').forEach((b) => {
      b.onclick = () => {
        const id = Number(b.dataset.retirar);
        if (retirar.has(id)) retirar.delete(id); else retirar.add(id);
        b.textContent = retirar.has(id) ? 'Conservar' : 'Retirar';
        b.closest('li').classList.toggle('retirado', retirar.has(id));
        pintarDocs();
      };
    });
    $('#acc-cancelar').onclick = () => { editando = null; docs = []; retirar = new Set(); pintar(); };
    $('#acc-guardar').onclick = async () => {
      const descripcion = $('#acc-desc').value.trim();
      if (descripcion.length < 10) { aviso('Describa las acciones ejecutadas (mínimo 10 caracteres)', 'error'); $('#acc-desc').focus(); return; }
      const avance = $('#acc-av').value;
      if (avance === '' || Number(avance) < 0 || Number(avance) > 100) { aviso('Indique el avance alcanzado (de 0 a 100 %)', 'error'); $('#acc-av').focus(); return; }
      const motivo = $('#acc-motivo').value.trim();
      if (motivo.length < 5) { aviso('Indique el motivo de la corrección (mínimo 5 caracteres)', 'error'); $('#acc-motivo').focus(); return; }
      const b = $('#acc-guardar'); b.disabled = true; b.textContent = 'Guardando…';
      try {
        const r = await api('PUT', `/actividades/${actividad_id}/acciones/${x.parte_id}`, {
          motivo, fecha: $('#acc-fecha').value, descripcion, avance: x.edita_avance ? Number(avance) : undefined,
          justificacion: $('#c-just').hidden ? undefined : $('#acc-just').value,
          evidencias: docs.map((d) => d.token), quitar: [...retirar],
        });
        cambios += 1; docs = []; retirar = new Set(); editando = null;
        aviso(`Acción corregida${r.retirados && r.retirados.length ? ` (documentos retirados: ${r.retirados.length})` : ''}`, 'exito');
        if (r.evidencias_pendientes && r.evidencias_pendientes.length) aviso(`No se guardaron: ${r.evidencias_pendientes.join('; ')}`, 'error');
        await recargar();
        pintar();
      } catch (err) {
        fallo(err);
        if (err.datos && err.datos.requiereJustificacion) { $('#c-just').hidden = false; $('#acc-just').focus(); }
        b.disabled = false; b.textContent = 'Guardar corrección';
      }
    };
  }

  pintar();
  await cerrada;
  if (cambios && alCerrar) alCerrar();
}

// ---------------------------------------------------------------- vista «Registrar acciones ejecutadas»
const accAbiertas = new Set(); // desplegables de acciones abiertos (próximas o concluidas), por claveAcc: actividad o subactividad
const historialCompleto = new Set(); // actividades o subactividades en marcha que muestran todas sus acciones (claveAcc; por defecto, las últimas)
const plegado = { concluidas: true }; // las concluidas empiezan plegadas: lo primero es lo que falta trabajar
const ULTIMAS = 3;
const ATRASO = ['ATRASADA', 'SIN_INICIAR_VENCIDA'];
const atrasada = (a) => ATRASO.includes((a.pronostico || {}).situacion);
const acotar = (n) => Math.min(100, Math.max(0, Number(n) || 0));
const pctTxt = (n) => `${num(n)} %`;
const plural = (n, s, p = `${s}s`) => `${n} ${n === 1 ? s : p}`;
const haceCuanto = (n) => (n === 0 ? 'Hoy' : n === 1 ? 'Ayer' : `Hace ${n} días`);

/** Barra de avance; la marca vertical es el avance esperado a la fecha (lo calcula el servidor). */
export function pistaAvance(real, esperado, grande = false) {
  const conEsp = esperado !== null && esperado !== undefined;
  return `<div class="pista-av${grande ? ' grande' : ''}${conEsp && Number(real) + 0.05 < Number(esperado) ? ' debajo' : ''}" role="img" aria-label="Avance ${pctTxt(real)}${conEsp ? `; esperado a la fecha ${pctTxt(esperado)}` : ''}"><i style="width:${acotar(real)}%"></i>${conEsp ? `<u style="left:${acotar(esperado)}%" title="Esperado a la fecha: ${pctTxt(esperado)}"></u>` : ''}</div>`;
}

/** Opción del menú del profesional: su avance, lo que está en marcha, lo próximo y lo concluido. */
export async function vistaAcciones(el) {
  titulo('REGISTRAR ACCIONES EJECUTADAS', 'Registre lo que hizo en cada actividad, su avance y los documentos que lo respaldan');
  const id = esProfesional() ? estado.usuario.consultor_id : null;
  if (!id) { el.innerHTML = '<div class="tarjeta"><div class="vacio">Esta opción es del profesional.</div></div>'; return; }
  const cab = accionesCabecera('<button type="button" class="btn salir" id="b-salir-acciones" title="Volver a Proyecto en ejecución">Salir</button>');
  if (cab) cab.querySelector('#b-salir-acciones').onclick = () => { location.hash = `#/consultor/${id}`; };
  const d = await api('GET', `/consultores/${id}${estado.corte ? `?corte=${estado.corte}` : ''}`);
  const aprobado = enSeguimiento(d.plan);
  const p = d.pronostico; const v = d.vigencia || {};
  const corte = dia(d.corte);
  const { lista } = ordenarPorPendientes(d.actividades.filter((a) => a.estado !== 'ANULADA'));
  const reales = lista.filter((a) => !a.es_resumen);
  const accionesDe = (a) => (d.acciones || {})[a.actividad_id] || [];
  const concluidas = reales.filter((a) => a.estado === 'CONCLUIDA');
  const pendientes = reales.filter((a) => a.estado !== 'CONCLUIDA');
  // en marcha: lo que ya debía empezar a la fecha de corte, lo iniciado y lo que ya tiene registros
  const enMarcha = pendientes.filter((a) => a.estado === 'EN_CURSO' || atrasada(a) || dia(a.inicio_plan) <= corte || accionesDe(a).length);
  const proximas = pendientes.filter((a) => !enMarcha.includes(a));
  const nAtraso = pendientes.filter(atrasada).length;
  const todas = Object.values(d.acciones || {}).flat();
  const ultima = todas.map((x) => dia(x.fecha)).sort().pop();

  const banda = () => {
    const dif = p ? Math.round((Number(p.avance_ponderado) - Number(p.avance_esperado)) * 10) / 10 : 0;
    const dias = ultima ? nDia(corte) - nDia(ultima) : null;
    const h = v.holgura_dias;
    return `<section class="banda acc-banda" aria-label="Resumen de su avance">
      <div class="banda-cab"><div class="banda-id"><span class="ov">${esc(d.plan ? d.plan.nombre : 'Plan de trabajo')}</span><span class="banda-titulo">SU AVANCE AL ${ff(corte)}</span></div></div>
      <div class="banda-cifras">
        <div class="banda-celda"><span class="ov">Avance del plan</span><span class="banda-num">${p ? pctTxt(p.avance_ponderado) : '—'}</span>
          ${p ? `<div class="banda-pista con-marca"><div class="banda-real" style="width:${acotar(p.avance_ponderado)}%"></div><u style="left:${acotar(p.avance_esperado)}%"></u></div>
          <span class="banda-sub">Esperado a la fecha: ${pctTxt(p.avance_esperado)} · <b class="${dif < -0.05 ? 'inst-riesgo' : 'inst-ok'}">${dif < -0.05 ? `${num(-dif)} pp por debajo` : 'al día'}</b></span>` : '<span class="banda-sub">El plan aún no está en seguimiento</span>'}</div>
        <div class="banda-celda"><span class="ov">Actividades concluidas</span><span class="banda-num">${concluidas.length}<small> de ${reales.length}</small></span>
          <span class="banda-sub">${plural(pendientes.length, 'por trabajar', 'por trabajar')}${nAtraso ? ` · <b class="inst-riesgo">${plural(nAtraso, 'atrasada')}</b>` : ''}</span></div>
        <div class="banda-celda"><span class="ov">Último registro</span><span class="banda-num">${dias === null ? '—' : dias < 0 ? ff(ultima) : haceCuanto(dias)}</span>
          <span class="banda-sub">${ultima ? `${ff(ultima)} · ` : ''}${plural(todas.length, 'acción registrada', 'acciones registradas')}</span></div>
        <div class="banda-celda"><span class="ov">Término probable</span><span class="banda-num">${p && p.fin_probable ? ff(p.fin_probable) : '—'}</span>
          <span class="banda-sub">${v.fin_vigencia ? `Vigencia hasta ${ff(v.fin_vigencia)}` : 'Sin vigencia registrada'}${h !== null && h !== undefined ? ` · <b class="${v.semaforo === 'ROJO' || h < 0 ? 'inst-riesgo' : v.semaforo === 'AMBAR' ? 'inst-alerta' : 'inst-ok'}">${h < 0 ? `excede en ${plural(-h, 'día')}` : `holgura de ${plural(h, 'día')}`}</b>` : ''}</span></div>
      </div></section>`;
  };

  const notaCierre = (a) => (a.cierre_conformidad ? `<small class="nota-conforme">✓ Entregable ${a.cierre_conformidad.numero} conforme: la actividad está cerrada</small>`
    : a.cierre_entregable ? `<small class="mut2">Concluida por el Entregable ${a.hito_numero ?? ''}${a.cierre_entregable === 'REGULARIZACION' ? ' (regularización)' : ''}</small>` : '');
  const boton = (a, { destacado = false } = {}) => {
    const puede = aprobado && a.cierre_entregable !== 'REGULARIZACION' && !a.cierre_conformidad;
    return `<button type="button" class="btn ${destacado ? '' : 'peq '}${puede && (destacado || a.estado !== 'CONCLUIDA') ? 'prim' : ''}" data-acciones="${a.actividad_id}">${puede ? 'Registrar acción' : 'Ver registros'}</button>`;
  };

  /** Tarjeta de una actividad en marcha: avance frente a lo esperado, subactividades y sus últimas acciones. */
  const foco = (a) => {
    const pr = a.pronostico || {};
    const acc = accionesDe(a);
    const subs = a.subactividades || [];
    const propias = subs.length ? accionesDeSub(acc, null) : acc; // con subactividades, cada acción va dentro de la suya
    const completo = historialCompleto.has(claveAcc(a.actividad_id));
    const verMas = (lista, k, todo) => (lista.length > ULTIMAS ? `<button type="button" class="btn peq fantasma foco-mas" data-vertodas="${k}" aria-expanded="${todo}">${todo ? 'Mostrar solo las últimas' : `Ver ${plural(lista.length - ULTIMAS, 'acción anterior', 'acciones anteriores')}`}</button>` : '');
    return `<article class="tarjeta foco${atrasada(a) ? ' en-riesgo' : ''}" aria-labelledby="foco-t-${a.actividad_id}">
      <div class="foco-cab">
        <span class="foco-num num" aria-hidden="true">${esc(a.numero)}</span>
        <div class="foco-tit"><h2 id="foco-t-${a.actividad_id}"><span class="solo-lector">Actividad ${esc(a.numero)}: </span>${esc(a.descripcion)}</h2>
          <div class="foco-meta">${badge(a.estado)}${atrasada(a) ? badge(pr.situacion) : ''}${pr.desvio_dias > 0 ? `<span class="badge b-rojo" title="Días de desvío del término probable frente al plan">+${plural(pr.desvio_dias, 'día')}</span>` : ''}
            <span class="mut2">Plan ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}${a.inicio_real ? ` · Real desde ${ff(a.inicio_real)}` : ''}</span></div></div>
        ${boton(a, { destacado: true })}
      </div>
      <div class="foco-avance">
        <div class="foco-cifra"><b class="num">${pctTxt(a.avance)}</b><small>avance registrado</small></div>
        <div class="foco-barra">${pistaAvance(a.avance, pr.avance_esperado, true)}
          <div class="foco-escala"><span>${pr.avance_esperado !== undefined && pr.avance_esperado !== null ? `Esperado a la fecha: <b>${pctTxt(pr.avance_esperado)}</b>` : ''}</span><span>${pr.fin_probable ? `Término probable: <b class="${atrasada(a) ? 'bad' : ''}">${ff(pr.fin_probable)}</b>` : ''}</span></div></div>
      </div>
      ${subs.length ? `<ul class="foco-subs" aria-label="Subactividades y sus acciones">${subs.map((s) => {
        const as = accionesDeSub(acc, s.indice); const k = claveAcc(a.actividad_id, s.indice); const todo = historialCompleto.has(k);
        return `<li><span class="num mut2">${esc(a.numero)}.${s.indice + 1}</span><span class="foco-sub-t">${esc(s.texto)}${as.length ? ` <small class="mut2">· ${plural(as.length, 'acción registrada', 'acciones registradas')}</small>` : ''}</span>${pistaAvance(s.avance)}<span class="num foco-sub-av">${pctTxt(s.avance)}</span>${as.length ? `<div class="foco-sub-acc">${listaAcciones(as, a.actividad_id, { editable: aprobado, limite: todo ? 0 : ULTIMAS, agrupar: false })}${verMas(as, k, todo)}</div>` : ''}</li>`;
      }).join('')}</ul>` : ''}
      ${!subs.length || propias.length || !acc.length ? `<div class="foco-acc"><h3>${propias.length ? `${subs.length ? 'Acciones registradas en la actividad' : 'Acciones registradas'} (${propias.length})` : 'Acciones registradas'}</h3>
        ${propias.length ? `${listaAcciones(propias, a.actividad_id, { editable: aprobado, limite: completo ? 0 : ULTIMAS, subactividades: subs })}${verMas(propias, claveAcc(a.actividad_id), completo)}`
          : `<p class="foco-vacio">Aún no registra acciones en esta actividad.${aprobado ? ` Pulse «Registrar acción» para anotar lo que hizo${subs.length ? ' en una de sus subactividades' : ''}, su avance y sus documentos.` : ''}</p>`}
      </div>` : ''}</article>`;
  };

  const tabla = (filas) => `<table class="tabla-acciones"><thead><tr><th>N.°</th><th>Actividad</th><th>Plan</th><th>Avance</th><th>Estado</th><th class="d"><span class="solo-lector">Acciones</span></th></tr></thead><tbody>${filas.map((a) => {
    const subs = a.subactividades || [];
    const todas = accionesDe(a);
    const acc = subs.length ? accionesDeSub(todas, null) : todas; // las de una subactividad se ven en su fila
    const enSubs = todas.length - acc.length;
    const abierta = accAbiertas.has(claveAcc(a.actividad_id)) && acc.length > 0;
    const faltan = nDia(a.inicio_plan) - nDia(corte);
    return `<tr>
      <td class="num">${esc(a.numero)}</td>
      <td class="desc">${esc(a.descripcion)}${subs.length ? `<small>${plural(subs.length, 'subactividad', 'subactividades')}${enSubs ? ` · ${plural(enSubs, 'acción', 'acciones')} en sus subactividades` : ''}</small>` : ''}${notaCierre(a)}${botonAccionesMini(acc, a.actividad_id, abierta)}</td>
      <td class="num nowrap">${ff(a.inicio_plan)} – ${ff(a.fin_plan)}${a.estado !== 'CONCLUIDA' && faltan > 0 ? `<small class="mut2">${faltan === 1 ? 'Inicia mañana' : `Inicia en ${faltan} días`}</small>` : ''}</td>
      <td><div class="av-celda">${pistaAvance(a.avance)}<span class="num">${pctTxt(a.avance)}</span></div></td>
      <td>${badge(a.estado)}</td>
      <td class="d">${boton(a)}</td></tr>
      ${abierta ? filaAccionesMini(acc, a.actividad_id, { antes: 1, columnas: 5, editable: aprobado, subactividades: subs }) : ''}${subs.map((s) => {
        const as = accionesDeSub(todas, s.indice); const k = claveAcc(a.actividad_id, s.indice); const ab = accAbiertas.has(k) && as.length > 0;
        return `<tr class="act-sub-seg"><td class="num mut2">${esc(a.numero)}.${s.indice + 1}</td>
      <td class="desc"><span class="sub-t">${esc(s.texto)}</span>${botonAccionesMini(as, a.actividad_id, ab, s.indice)}</td>
      <td class="num nowrap">${s.inicio_plan ? `${ff(s.inicio_plan)} – ${ff(s.fin_plan)}` : ''}</td>
      <td><div class="av-celda">${pistaAvance(s.avance)}<span class="num">${pctTxt(s.avance)}</span></div></td>
      <td>${s.estado ? badge(s.estado) : ''}</td><td></td></tr>${ab ? filaAccionesMini(as, a.actividad_id, { antes: 1, columnas: 5, editable: aprobado, sub: s.indice }) : ''}`;
      }).join('')}`;
  }).join('')}</tbody></table>`;

  const pintar = () => {
    el.innerHTML = `${aprobado ? '' : `<div class="tarjeta"><div class="cuerpo"><div class="alerta"><div class="t">Su plan de trabajo aún no está aprobado</div><div class="d">Las acciones se registran desde la aprobación del plan. <a href="#/formular">Ir a Formular plan de trabajo</a></div></div></div></div>`}
      ${banda()}
      <section class="acc-seccion" aria-labelledby="t-en-marcha">
        <div class="acc-seccion-cab"><h2 id="t-en-marcha">En marcha <span class="acc-cuenta">${enMarcha.length}</span></h2><span class="mut2">Lo que corresponde trabajar al ${ff(corte)}: registre lo que hizo, su avance y los documentos que lo respaldan</span></div>
        ${enMarcha.length ? enMarcha.map(foco).join('') : `<div class="tarjeta"><div class="cuerpo vacio">No tiene actividades en marcha a la fecha.${proximas.length ? ` La siguiente, la N.° ${esc(proximas[0].numero)}, inicia el ${ff(proximas[0].inicio_plan)}.` : ''}</div></div>`}
      </section>
      ${proximas.length ? `<div class="tarjeta"><div class="cab"><h2>Próximas actividades <span class="acc-cuenta">${proximas.length}</span></h2><span class="mut2">En el orden del plan</span></div><div class="cuerpo sin tabla-env">${tabla(proximas)}</div></div>` : ''}
      ${concluidas.length ? `<div class="tarjeta acc-concluidas">
        <button type="button" class="grupo-toggle" id="b-concluidas" aria-expanded="${!plegado.concluidas}" aria-controls="acc-concluidas-lista">
          <span class="grupo-ico" aria-hidden="true">✓</span><b>${plural(concluidas.length, 'actividad concluida', 'actividades concluidas')}</b>
          <span class="mut2">${plegado.concluidas ? 'Mostrar' : 'Ocultar'}</span><span class="grupo-flecha" aria-hidden="true">${plegado.concluidas ? '▸' : '▾'}</span></button>
        <div class="cuerpo sin tabla-env" id="acc-concluidas-lista"${plegado.concluidas ? ' hidden' : ''}>${plegado.concluidas ? '' : tabla(concluidas)}</div></div>` : ''}
      ${!reales.length ? '<div class="tarjeta"><div class="cuerpo vacio">Sin actividades.</div></div>' : ''}`;
    const refrescar = () => vistaAcciones(el);
    el.querySelectorAll('[data-acciones]').forEach((b) => { b.onclick = () => abrirAcciones(Number(b.dataset.acciones), { alCerrar: refrescar }); });
    el.querySelectorAll('[data-vertodas]').forEach((b) => { b.onclick = () => { const k = b.dataset.vertodas; if (historialCompleto.has(k)) historialCompleto.delete(k); else historialCompleto.add(k); pintar(); }; });
    const bc = el.querySelector('#b-concluidas');
    if (bc) bc.onclick = () => { plegado.concluidas = !plegado.concluidas; pintar(); if (!plegado.concluidas) el.querySelector('#b-concluidas').focus(); };
    conectarAccionesMini(el, d.acciones, { alternar: (aid) => { if (accAbiertas.has(aid)) accAbiertas.delete(aid); else accAbiertas.add(aid); pintar(); }, alCerrar: refrescar });
  };
  pintar();
}
