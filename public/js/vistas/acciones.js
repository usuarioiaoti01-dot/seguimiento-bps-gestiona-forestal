/**
 * Acciones ejecutadas por actividad: el profesional registra, el día que corresponda, lo que hizo en una actividad
 * (o en una de sus subactividades), el avance que alcanzó y los documentos que lo respaldan (PDF, Word o imagen).
 * Cada registro queda grabado en la actividad (puede haber varios) y el equipo lo ve también en Supervisión diaria.
 * La aplicación calcula cuánto vale un día de trabajo (100 % ÷ días hábiles del plan) y sugiere el avance.
 */
import { api, estado, esc, ff, badge, aviso, fallo, modal, titulo, esProfesional } from '../util.js';
import { ordenarPorPendientes, enSeguimiento } from './consultor.js';

const ACEPTA = '.pdf,.docx,.jpg,.jpeg,.png';
const MAX_DOCS = 10;
const num = (n) => String(Math.round(Number(n) * 100) / 100).replace('.', ',');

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
export async function verDocumento(e) {
  const url = `/api/documentos/${e.documento_id}/archivo`;
  const descargar = `<a href="${url}?descargar=1" download>Descargar el original</a>`;
  const esPdf = /pdf/i.test(e.tipo_mime || '') || /\.pdf$/i.test(e.nombre);
  const esImagen = /^image\//i.test(e.tipo_mime || '') || /\.(jpe?g|png)$/i.test(e.nombre);
  const esWord = /wordprocessingml/i.test(e.tipo_mime || '') || /\.docx$/i.test(e.nombre);
  let cuerpo;
  if (esPdf) cuerpo = `<iframe src="${url}#navpanes=0&view=Fit" title="${esc(e.nombre)}" class="visor-pdf"></iframe>`;
  else if (esImagen) cuerpo = `<div class="visor-imagen"><img src="${url}" alt="${esc(e.nombre)}"></div>`;
  else if (esWord) {
    try {
      const c = await api('GET', `/documentos/${e.documento_id}/contenido`);
      cuerpo = c.texto.trim() ? `<pre class="visor-texto">${esc(c.texto)}</pre>` : '<p class="vacio">El documento Word no tiene texto para mostrar.</p>';
    } catch (err) { cuerpo = `<p class="vacio">No se pudo leer el documento: ${esc(err.message)}</p>`; }
  } else cuerpo = '<p class="vacio">Este formato no se puede mostrar en la aplicación.</p>';
  await modal({ titulo: e.nombre, ancho: esPdf ? 1400 : 900, botones: [], textoCerrar: 'Salir',
    contenido: `${cuerpo}<div class="acciones" style="margin-top:8px"><span class="mut2">${esPdf ? 'Si el visor no muestra el PDF, el archivo puede estar dañado: ' : ''}${descargar}</span></div>` });
}

/** Ventana de las acciones de una actividad: registrar (si se puede) y ver las ya registradas. */
export async function abrirAcciones(actividad_id, { alCerrar } = {}) {
  let info;
  try { info = await api('GET', `/actividades/${actividad_id}/acciones`); } catch (err) { fallo(err); return; }
  let registradas = 0;
  const cerrada = modal({ titulo: 'ACCIONES EJECUTADAS', ancho: 820, botones: [], textoCerrar: 'Salir', contenido: '<div class="acc-vent" id="acc-vent"></div>' });
  const caja = document.querySelector('.velo:last-of-type #acc-vent');
  let docs = []; // [{ token, nombre }]

  const ritmoDe = (sub) => (sub === '' || sub === null || sub === undefined ? info.ritmo : info.subactividades[Number(sub)].ritmo);
  const pintar = () => {
    const a = info.actividad;
    const subs = info.subactividades;
    caja.innerHTML = `
      <div class="acc-cab"><div><b>${esc(a.numero)}. ${esc(a.descripcion)}</b>
        <div class="mut2">Plan ${ff(a.inicio_plan)} – ${ff(a.fin_plan)}${a.inicio_real ? ` · Real ${ff(a.inicio_real)} – ${a.fin_real ? ff(a.fin_real) : '…'}` : ''}</div></div>${badge(a.estado)}</div>
      <div class="acc-ritmo" id="acc-ritmo"></div>
      ${info.puede_registrar ? `<fieldset class="acc-form"><legend>Registrar una acción</legend>
        <div class="rejilla-2">
          ${subs.length ? `<div class="campo"><label for="acc-sub">Subactividad</label><select id="acc-sub" name="sub">${subs.map((s) => `<option value="${s.indice}">${esc(a.numero)}.${s.indice + 1} ${esc(s.texto.slice(0, 70))} (${num(s.avance)} %)</option>`).join('')}</select></div>` : ''}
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
        <div class="campo"><label>Documentos de respaldo <span class="mut2">(PDF, Word o imagen JPG/PNG; hasta ${MAX_DOCS}, 15 MB cada uno)</span></label>
          <div class="acc-docs"><button type="button" class="btn peq" id="acc-adjuntar">Adjuntar documento</button><input type="file" id="acc-arch" accept="${ACEPTA}" multiple hidden><ul id="acc-lista" class="acc-lista-docs"></ul></div></div>
        <div class="acc-pie"><button type="button" class="btn prim" id="acc-registrar">Registrar acción</button></div>
      </fieldset>` : `<div class="alerta"><div class="t">No se pueden registrar acciones</div><div class="d">${esc(info.motivo_no)}</div></div>`}
      <h3 class="acc-h">Registros de la actividad <span class="mut2">(${info.acciones.length})</span></h3>
      ${info.acciones.length ? `<ol class="acc-historial">${info.acciones.map((x) => `<li>
        <div class="acc-reg-cab"><b class="num">${ff(x.fecha)}</b>${x.subactividad_indice !== null ? `<span class="mut2">Subactividad ${esc(x.numero)}</span>` : ''}
          <span class="num acc-delta">${x.avance_anterior !== null ? `${num(x.avance_anterior)} % → ` : ''}<b>${num(x.avance)} %</b></span></div>
        <div class="acc-reg-txt">${esc(x.descripcion)}</div>
        ${x.comentario ? `<div class="mut2">Motivo de la baja: ${esc(x.comentario)}</div>` : ''}${x.justificacion ? `<div class="mut2">Registro tardío: ${esc(x.justificacion)}</div>` : ''}
        ${x.evidencias.length ? `<div class="acc-reg-docs">${x.evidencias.map((e) => `<button type="button" class="enlace" data-doc="${e.documento_id}" title="Ver el documento">${esc(e.nombre)}</button>`).join('')}</div>` : ''}
        <div class="mut2 acc-reg-pie">Registrado por ${esc(x.registrado_por || '—')}${x.registrado_en ? ` el ${ff(x.registrado_en)}` : ''}</div></li>`).join('')}</ol>`
        : '<p class="vacio">Aún no hay acciones registradas en esta actividad.</p>'}`;
    conectar();
  };

  function conectar() {
    const $ = (s) => caja.querySelector(s);
    caja.querySelectorAll('[data-doc]').forEach((b) => {
      b.onclick = () => { const e = info.acciones.flatMap((x) => x.evidencias).find((y) => y.documento_id === Number(b.dataset.doc)); if (e) verDocumento(e); };
    });
    const pintarRitmo = () => {
      const sub = $('#acc-sub') ? $('#acc-sub').value : '';
      const r = ritmoDe(sub);
      $('#acc-ritmo').innerHTML = `
        <div><small>Duración en el plan</small><b class="num">${r.dias} día${r.dias === 1 ? '' : 's'} háb.</b></div>
        <div><small>1 día de trabajo equivale a</small><b class="num">${num(r.por_dia)} %</b></div>
        <div><small>Avance esperado a hoy</small><b class="num">${num(r.esperado)} %</b><span class="mut2">${r.transcurridos} de ${r.dias} días</span></div>
        <div><small>Avance registrado</small><b class="num">${num(r.avance)} %</b>${r.avance < r.esperado ? '<span class="acc-atraso">por debajo de lo programado</span>' : '<span class="acc-al-dia">al día</span>'}</div>`;
      return r;
    };
    if (!info.puede_registrar) { pintarRitmo(); return; }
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

    const pintarDocs = () => {
      $('#acc-lista').innerHTML = docs.map((x, i) => `<li><span>${esc(x.nombre)}</span><button type="button" class="btn peq fantasma" data-quitar="${i}" aria-label="Quitar ${esc(x.nombre)}">Quitar</button></li>`).join('');
      $('#acc-lista').querySelectorAll('[data-quitar]').forEach((b) => { b.onclick = () => { docs.splice(Number(b.dataset.quitar), 1); pintarDocs(); }; });
      $('#acc-adjuntar').disabled = docs.length >= MAX_DOCS;
    };
    pintarDocs();
    $('#acc-adjuntar').onclick = () => $('#acc-arch').click();
    $('#acc-arch').onchange = async () => {
      const archivos = [...$('#acc-arch').files].slice(0, MAX_DOCS - docs.length); $('#acc-arch').value = '';
      for (const f of archivos) {
        try { const t = await subirDocumento(f); docs.push({ token: t.token, nombre: t.nombre }); pintarDocs(); } catch (err) { aviso(`${f.name}: ${err.message}`, 'error'); }
      }
    };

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
        registradas += 1; docs = [];
        aviso(`Acción registrada${r.evidencias && r.evidencias.length ? ` con ${r.evidencias.length} documento${r.evidencias.length === 1 ? '' : 's'}` : ''}`, 'exito');
        if (r.evidencias_pendientes && r.evidencias_pendientes.length) aviso(`No se guardaron: ${r.evidencias_pendientes.join('; ')}`, 'error');
        info = await api('GET', `/actividades/${actividad_id}/acciones`);
        pintar();
      } catch (err) {
        fallo(err);
        if (err.datos && err.datos.requiereJustificacion) { $('#c-just').hidden = false; $('#acc-just').focus(); }
        b.disabled = false; b.textContent = 'Registrar acción';
      }
    };
  }

  pintar();
  await cerrada;
  if (registradas && alCerrar) alCerrar();
}

/** Opción del menú del profesional: sus actividades (lo pendiente primero) para registrar lo que ejecutó. */
export async function vistaAcciones(el) {
  titulo('REGISTRAR ACCIONES EJECUTADAS', 'Registre lo que hizo en cada actividad, su avance y los documentos que lo respaldan');
  const id = esProfesional() ? estado.usuario.consultor_id : null;
  if (!id) { el.innerHTML = '<div class="tarjeta"><div class="vacio">Esta opción es del profesional.</div></div>'; return; }
  const d = await api('GET', `/consultores/${id}${estado.corte ? `?corte=${estado.corte}` : ''}`);
  const aprobado = enSeguimiento(d.plan);
  const { lista, inicios } = ordenarPorPendientes(d.actividades.filter((a) => a.estado !== 'ANULADA'));
  const fila = (a) => {
    if (a.es_resumen) return `<tr class="resumen"><td class="num">${esc(a.numero)}</td><td colspan="5">${esc(a.descripcion)}</td></tr>`;
    const bloqueada = a.cierre_entregable === 'REGULARIZACION';
    return `${inicios.has(a) ? `<tr class="sep-grupo"><td colspan="6">${inicios.get(a) === 1 ? 'Concluidas' : 'Anuladas'}</td></tr>` : ''}<tr>
      <td class="num">${esc(a.numero)}</td>
      <td class="desc">${esc(a.descripcion)}${a.subactividades.length ? `<small>${a.subactividades.length} subactividad${a.subactividades.length === 1 ? '' : 'es'}</small>` : ''}</td>
      <td class="num" style="white-space:nowrap">${ff(a.inicio_plan)} – ${ff(a.fin_plan)}</td>
      <td class="num" style="white-space:nowrap">${num(a.avance)} %</td><td>${badge(a.estado)}</td>
      <td class="d"><button type="button" class="btn peq ${aprobado && !bloqueada && a.estado !== 'CONCLUIDA' ? 'prim' : ''}" data-acciones="${a.actividad_id}">${aprobado && !bloqueada ? 'Registrar acción' : 'Ver registros'}</button></td></tr>`;
  };
  el.innerHTML = `${aprobado ? '' : `<div class="tarjeta"><div class="cuerpo"><div class="alerta"><div class="t">Su plan de trabajo aún no está aprobado</div><div class="d">Las acciones se registran desde la aprobación del plan. <a href="#/formular">Ir a Formular plan de trabajo</a></div></div></div></div>`}
    <div class="tarjeta"><div class="cab"><h2>Actividades del plan</h2><span class="mut2">Lo pendiente primero · cada registro queda grabado en su actividad</span></div>
    <div class="cuerpo sin"><table class="tabla-acciones"><thead><tr><th>N.°</th><th>Actividad</th><th>Plan</th><th>Avance</th><th>Estado</th><th class="d"><span class="solo-lector">Acciones</span></th></tr></thead>
    <tbody>${lista.map(fila).join('') || '<tr><td colspan="6" class="vacio">Sin actividades.</td></tr>'}</tbody></table></div></div>`;
  el.querySelectorAll('[data-acciones]').forEach((b) => { b.onclick = () => abrirAcciones(Number(b.dataset.acciones), { alCerrar: () => vistaAcciones(el) }); });
}
