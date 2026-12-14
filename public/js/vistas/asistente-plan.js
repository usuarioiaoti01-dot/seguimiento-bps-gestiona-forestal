// Asistente de formulación del plan de trabajo: se centra solo en formular el plan con los documentos que se le suben
// (y el TDR que ya está en el sistema). Distinto del asistente general de seguimiento (panel «Asistente IA»).
//   COMPLETO     → muestra el plan y lo genera con una confirmación («Generar el plan»).
//   PARCIAL      → muestra lo que sirve, marca lo que falta y lo pide; se completa aquí o se agregan documentos.
//   INSUFICIENTE → pide formular el plan a mano con las opciones de la vista (una a una o con la plantilla).
import { api, esc, ff, aviso, fallo, avatarIA, ASISTENTES } from '../util.js';
import { nombreEntregable } from './orden-servicio.js';
import { tituloHito } from './formulacion.js';

const TIPO_DOC = { PLAN_ELABORADO: 'Plan de trabajo', TDR: 'TDR', ORDEN_SERVICIO: 'Orden de Servicio', CRONOGRAMA: 'Cronograma', INFORME: 'Informe', OTRO: 'Otro documento' };
const FORMATOS = /\.(pdf|docx|xlsx|csv|xml)$/i;

/**
 * @param {{ consultorId: number, d: object, manual: () => void, cargar: () => void, terminado: () => Promise<void>, archivos?: File[], nota?: string, verPlan?: () => void }} op
 *   d: detalle de la formulación (consultor, periodo); manual: abrir «Agregar actividad»; cargar: «Cargar documento del plan».
 *   archivos: documentos que llegan ya elegidos (p. ej. desde «Actualizar desde archivo»); nota: por qué se abre el
 *   asistente (se muestra en el saludo); verPlan: qué hace «Ver el plan» al terminar (por defecto, cerrar la ventana).
 */
export async function abrirAsistentePlan({ consultorId, d, manual, cargar, terminado, archivos: iniciales = [], nota = '', verPlan = null }) {
  let ctx;
  try { ctx = await api('GET', `/formulacion/${consultorId}/asistente`); } catch (err) { fallo(err); return; }
  const per = ctx.periodo;
  let sesion = null; let archivos = []; let analisis = null; let ocupado = false; let reemplazar = false;

  const velo = document.createElement('div');
  velo.className = 'velo';
  velo.innerHTML = `<div class="modal asist-plan" role="dialog" aria-modal="true" aria-labelledby="ap-tit">
    <div class="cab ap-cab">${avatarIA('formulacion', 44)}<div class="ap-quien"><h2 id="ap-tit">${ASISTENTES.formulacion.nombre}</h2>
      <span class="mut2">Plan de trabajo de ${esc(d.consultor.nombres)}${per ? ` · del ${ff(per.inicio)} al ${ff(per.fin)} (${per.dias_habiles} días hábiles)` : ''}</span></div>
      <button type="button" class="cerrar texto" data-cerrar>Cerrar</button></div>
    <div class="cuerpo ap-cuerpo" aria-live="polite"></div>
    <div class="pie ap-pie"></div></div>`;
  document.body.appendChild(velo);
  const cuerpo = velo.querySelector('.ap-cuerpo');
  const pie = velo.querySelector('.ap-pie');
  const cerrar = () => { velo.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape' && !ocupado) cerrar(); };
  document.addEventListener('keydown', tecla);
  velo.querySelector('[data-cerrar]').onclick = () => { if (!ocupado) cerrar(); };
  velo.addEventListener('mousedown', (e) => { if (e.target === velo && !ocupado) cerrar(); });

  const burbuja = (html) => `<div class="ap-dice">${avatarIA('formulacion', 28)}<div class="msg assistant">${html}</div></div>`;
  const botones = (lista) => {
    pie.innerHTML = lista.map((b, i) => `<button type="button" class="btn ${b.clase || ''}" data-i="${i}" ${b.off ? 'disabled' : ''}>${esc(b.texto)}</button>`).join('');
    pie.querySelectorAll('button').forEach((x) => { x.onclick = () => lista[x.dataset.i].accion(); });
  };

  // ---- Paso 1: documentos
  function pasoDocumentos() {
    velo.querySelector('.modal').classList.remove('ap-ancha');
    const saludo = analisis ? '<p>Agregue los documentos que falten y vuelva a analizar.</p>'
      : `${nota ? `<p>${esc(nota)}</p>` : ''}<p>Hola. Me centro solo en <b>formular su plan de trabajo</b>. Suba los documentos con los que cuenta —el plan elaborado, el cronograma o los TDR— y los analizo.</p>
         <ul><li>Si la información alcanza, le muestro el plan y lo genero al confirmar.</li><li>Si alcanza en parte, le muestro lo que sirve y le pido lo que falta.</li><li>Si no alcanza, le indico cómo formularlo a mano.</li></ul>
         ${ctx.ia ? '' : '<p class="mut2">El asistente de IA no está configurado en este servidor: solo puedo leer Excel, CSV o XML de MS Project con la tabla de actividades.</p>'}`;
    cuerpo.innerHTML = `${burbuja(saludo)}
      <label class="ap-zona" tabindex="0"><input type="file" multiple accept=".pdf,.docx,.xlsx,.csv,.xml" hidden>
        <b>Arrastre aquí los documentos o pulse para elegirlos</b><span class="mut2">PDF, Word, Excel, CSV o XML de MS Project · hasta 8 documentos de 50 MB</span></label>
      <ul class="ap-archivos">${archivos.map((x) => `<li><span class="doc-pdf">${esc(x.nombre)}</span><span class="mut2">${(x.tamano / 1024).toLocaleString('es-PE', { maximumFractionDigits: 0 })} KB</span><button type="button" class="btn peq" data-quitar="${x.indice}">Quitar</button></li>`).join('')}</ul>
      ${ctx.tdr ? `<label class="ap-tdr"><input type="checkbox" name="usar_tdr" checked> Usar también el TDR registrado en el sistema: <b>${esc(ctx.tdr.nombre)}</b></label>` : ''}
      ${ctx.entregables ? `<p class="mut2" style="margin:0">Tengo a mano los ${ctx.entregables} entregables de su Orden de Servicio: vincularé cada actividad con el suyo y, si faltan días, los estimaré con su plazo.</p>` : ''}`;
    const zona = cuerpo.querySelector('.ap-zona');
    const input = zona.querySelector('input');
    input.onchange = () => { subir([...input.files]); input.value = ''; };
    zona.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
    zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
    zona.addEventListener('drop', (e) => { e.preventDefault(); zona.classList.remove('sobre'); subir([...e.dataTransfer.files]); });
    cuerpo.querySelectorAll('[data-quitar]').forEach((b) => { b.onclick = async () => {
      try { const r = await api('POST', `/formulacion/${consultorId}/asistente/documentos/quitar`, { sesion_id: sesion, indice: Number(b.dataset.quitar) }); archivos = r.archivos; pasoDocumentos(); } catch (err) { fallo(err); }
    }; });
    const hay = archivos.length || (ctx.tdr && cuerpo.querySelector('[name=usar_tdr]').checked);
    botones([{ texto: 'Cancelar', accion: cerrar }, { texto: 'Analizar documentos', clase: 'prim', off: !hay, accion: analizar }]);
    const chk = cuerpo.querySelector('[name=usar_tdr]');
    if (chk) chk.onchange = () => { pie.querySelector('.prim').disabled = !(archivos.length || chk.checked); };
  }

  async function subir(lista) {
    for (const f of lista) {
      if (!FORMATOS.test(f.name)) { aviso(`«${f.name}»: use PDF, Word, Excel, CSV o XML`, 'error'); continue; }
      if (f.size > 50 * 1024 * 1024) { aviso(`«${f.name}» supera los 50 MB`, 'error'); continue; }
      try {
        const r = await fetch(`/api/formulacion/${consultorId}/asistente/documentos`, { method: 'POST', credentials: 'same-origin', body: f, headers: { 'Content-Type': 'application/octet-stream', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(f.name), ...(sesion ? { 'X-Sesion': sesion } : {}) } });
        const dat = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(dat.error || `Error ${r.status}`);
        sesion = dat.sesion_id; archivos = dat.archivos;
      } catch (err) { aviso(`No se subió «${f.name}»: ${err.message}`, 'error'); }
    }
    pasoDocumentos();
  }

  // ---- Paso 2: análisis
  async function analizar() {
    const chk = cuerpo.querySelector('[name=usar_tdr]');
    const usarTdr = chk ? chk.checked : false;
    const n = archivos.length + (usarTdr ? 1 : 0);
    ocupado = true;
    cuerpo.innerHTML = burbuja(`<span class="escribiendo">Leyendo ${n} documento${n === 1 ? '' : 's'} y armando el plan…</span>`);
    botones([]);
    try {
      analisis = await api('POST', `/formulacion/${consultorId}/asistente/analizar`, { sesion_id: sesion, usar_tdr: usarTdr });
      sesion = analisis.sesion_id;
      pasoResultado();
    } catch (err) { fallo(err); pasoDocumentos(); } finally { ocupado = false; }
  }

  // ---- Paso 3: resultado según el dictamen
  const lista = () => analisis.plan.actividades;
  const subsDe = (a) => (a.subactividades || []);
  const sumaSubs = (a) => subsDe(a).reduce((t, s) => t + (Number(s.dias) || 0), 0);
  /** Con subactividades, los días de la actividad son la suma de las suyas (no se editan aparte). */
  const sincronizarDias = (a) => { if (subsDe(a).length) a.dias = sumaSubs(a) || null; };
  /** Validación de la interfaz (la definitiva la hace el servidor al generar). */
  const conHitos = () => !!(analisis && (analisis.hitos || []).length);
  const sinHito = (a) => a.hito_numero === null || a.hito_numero === undefined || a.hito_numero === '';
  const estaLista = (a) => {
    if (!String(a.descripcion || '').trim()) return false;
    if (conHitos() && sinHito(a)) return false; // toda actividad pertenece a un hito (entregable)
    const subs = subsDe(a);
    const dias = Number(a.dias);
    if (!Number.isInteger(dias) || dias < 1 || dias > 99) return false;
    if (!subs.length) return !!String(a.producto || '').trim();
    if (subs.some((s) => !Number.isInteger(Number(s.dias)) || Number(s.dias) < 1 || !String(s.producto || '').trim())) return false;
    return subs.reduce((t, s) => t + Number(s.dias), 0) <= dias;
  };

  function pasoResultado() {
    const r = analisis;
    const docs = `<ul class="ap-docs">${r.documentos.map((x) => `<li><span class="badge ${x.tipo ? 'b-azul' : 'b-gris'}">${esc(TIPO_DOC[x.tipo] || 'Sin identificar')}</span> <b>${esc(x.archivo)}</b>${x.origen === 'SISTEMA' ? ' <span class="mut2">(registrado en el sistema)</span>' : ''}${x.nota ? `<small>${esc(x.nota)}</small>` : ''}</li>`).join('')}</ul>`;
    const pide = r.faltantes.length ? `<p><b>Para completar el plan necesito:</b></p><ul>${r.faltantes.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '';
    const obs = r.observaciones ? `<p class="mut2">${esc(r.observaciones)}</p>` : '';
    if (r.dictamen === 'INSUFICIENTE') {
      cuerpo.innerHTML = `${docs}<div class="ap-dictamen"><span class="badge b-rojo">Información insuficiente</span></div>
        ${burbuja(`<p>Con estos documentos no puedo formular el plan de trabajo: no identifiqué actividades.</p>${obs}${pide}<p>Puede agregar otros documentos o <b>formular el plan a mano</b> con las opciones de la pantalla:</p>
          <ul><li><b>Agregar actividad</b>: registre cada actividad con sus subactividades, producto y días hábiles.</li><li><b>Cargar documento del plan</b>: suba el plan en Excel con la plantilla del cronograma.</li></ul>`)}`;
      botones([{ texto: 'Agregar otros documentos', accion: pasoDocumentos }, { texto: 'Cargar documento del plan', accion: () => { cerrar(); cargar(); } }, { texto: 'Agregar actividad', clase: 'prim', accion: () => { cerrar(); manual(); } }]);
      return;
    }
    const completo = r.dictamen === 'COMPLETO';
    const texto = completo
      ? `<p>Con la información de los documentos puedo elaborar su plan: <b>${r.resumen.actividades} actividad${r.resumen.actividades === 1 ? '' : 'es'}</b> que suman <b>${r.resumen.dias_total}</b> días hábiles según los documentos (el periodo tiene ${r.resumen.dias_periodo ?? '—'}; el resumen de la derecha muestra cómo quedan)${r.base === 'DERIVADO' ? ', armadas con las actividades y los entregables del TDR' : ', copiadas del plan elaborado'}.${r.resumen.estimadas ? ` Estimé los días de ${r.resumen.estimadas} con el plazo de su entregable: revíselos.` : ''} Revise y pulse <b>Generar el plan</b>.</p>${obs}`
      : r.hito0 && !r.hito0.presentado
        ? `<p>El TDR exige presentar un <b>plan de trabajo</b>${r.hito0.plazo_dias ? ` en ${r.hito0.plazo_dias} días calendario` : ''}: lo dejé como <b>${tituloHito(0)}</b>, cuya actividad es elaborarlo. Las actividades de los demás hitos que derivé del TDR son <b>provisionales</b> (sin marcar): los hitos siguientes se formulan con el plan que presente el profesional.</p>${obs}${pide}`
        : `<p>Con la información de los documentos armé una parte del plan: <b>${lista().filter(estaLista).length} de ${r.resumen.actividades}</b> actividades están listas. Las demás están marcadas: complete aquí lo que falta o agregue documentos.</p>${obs}${pide}`;
    lista().forEach(sincronizarDias);
    velo.querySelector('.modal').classList.add('ap-ancha');
    pie.innerHTML = '';
    cuerpo.innerHTML = `<div class="ap-res">
      <div class="ap-izq">
        ${docs}<div class="ap-dictamen"><span class="badge ${completo ? 'b-verde' : 'b-ambar'}">${completo ? 'Plan listo para generar' : 'Plan parcial'}</span><span class="mut2" id="ap-cuenta"></span></div>
        ${burbuja(texto)}
        ${r.existentes ? `<label class="ap-reemplazo" style="display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid var(--warn);border-radius:8px;background:var(--warn-fill);color:var(--warn-ink);font-size:13px;line-height:18px;cursor:pointer"><input type="checkbox" id="ap-reemplazar" ${reemplazar ? 'checked' : ''} style="width:auto;margin-top:2px"><span><b>Reemplazar las ${r.existentes} actividad${r.existentes === 1 ? '' : 'es'} que ya tiene el plan</b> (${r.resumen.dias_existentes || 0} días hábiles del periodo). Si no lo marca, las nuevas se agregan a continuación y solo caben en los días que quedan libres. Las reemplazadas se retiran del plan (no se borran: quedan en la bitácora).</span></label>` : ''}
        <ol class="ap-acts">${listaAgrupada()}</ol>
        <p class="mut2" style="margin:0">Las fechas las calcula la aplicación con los días hábiles, una actividad tras otra desde el inicio del periodo. El plan queda en formulación: luego lo envía para revisión como siempre.</p>
      </div>
      <aside class="ap-resumen" aria-labelledby="ap-res-tit">
        <h3 id="ap-res-tit">Resumen del plan</h3>
        <dl class="ap-res-per">
          <div><dt>Periodo</dt><dd>${per ? `${ff(per.inicio)} – ${ff(per.fin)}` : '—'}</dd></div>
          <div><dt>Días hábiles disponibles</dt><dd id="ap-libre">—</dd></div>
        </dl>
        <div class="ap-medidor">
          <div class="ap-barra" id="ap-barra" role="progressbar" aria-labelledby="ap-barra-txt" aria-valuemin="0"><span></span></div>
          <p class="ap-barra-txt" id="ap-barra-txt"></p>
          <p class="ap-exceso" id="ap-exceso" role="alert" hidden></p>
        </div>
        <div class="ap-res-cuenta"><b id="ap-incluidas"></b></div>
        <ol class="ap-res-lista" id="ap-res-lista"></ol>
        <div class="ap-res-acc" id="ap-acciones"></div>
      </aside>
    </div>`;
    cuerpo.querySelector('.ap-acts').addEventListener('input', (e) => {
      const li = e.target.closest('li[data-i]'); if (!li) return;
      const a = lista()[Number(li.dataset.i)];
      const k = e.target.dataset.campo; const s = e.target.dataset.sub;
      if (!k) return;
      const v = k === 'dias' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value;
      if (s !== undefined) subsDe(a)[Number(s)][k] = v; else a[k] = v;
      if (k === 'dias' && s === undefined) a.estimada = false;
      if (k === 'dias' && s !== undefined) sincronizarDias(a);
      repintarFila(li, a);
    });
    cuerpo.querySelector('.ap-acts').addEventListener('change', (e) => {
      if (e.target.name === 'sel') { e.target.dataset.tocado = '1'; contar(); return; }
      if (e.target.dataset.hito !== undefined) { // otro hito: la actividad pasa a ese grupo
        const a = lista()[Number(e.target.closest('li[data-i]').dataset.i)];
        const v = e.target.value;
        a.hito_numero = v === '' ? null : Number(v);
        const h = (analisis.hitos || []).find((x) => x.numero === a.hito_numero);
        a.entregable_servicio_id = h ? h.entregable_servicio_id || null : null;
        a.advertencias = (a.advertencias || []).filter((w) => !/^Hito asignado/.test(w));
        const orden = (x) => (sinHito(x) ? 999 : Number(x.hito_numero));
        analisis.plan.actividades = lista().map((x, i) => ({ x, i })).sort((m, n) => orden(m.x) - orden(n.x) || m.i - n.i).map((m) => m.x);
        cuerpo.querySelector('.ap-acts').innerHTML = listaAgrupada();
        contar();
      }
    });
    const cr = cuerpo.querySelector('#ap-reemplazar');
    if (cr) cr.addEventListener('change', () => { reemplazar = cr.checked; contar(); });
    contar();
  }

  /**
   * Reparte los días libres del periodo entre las actividades incluidas, en proporción a los que tenían (mínimo 1 día
   * por actividad o subactividad) y usando todo el periodo. Devuelve false si ni con 1 día cada una caben.
   */
  function ajustarAlPeriodo(indices, libre) {
    const unidades = [];
    indices.forEach((i) => { const a = lista()[i]; const subs = subsDe(a); if (subs.length) subs.forEach((s) => unidades.push({ a, s, w: Number(s.dias) || 1 })); else unidades.push({ a, w: Number(a.dias) || 1 }); });
    if (!unidades.length || unidades.length > libre) return false;
    const total = unidades.reduce((t, u) => t + u.w, 0);
    unidades.forEach((u) => { u.v = Math.max(1, Math.floor((u.w * libre) / total)); });
    let suma = unidades.reduce((t, u) => t + u.v, 0);
    const orden = [...unidades].sort((x, y) => y.w - x.w);
    for (let k = 0; suma > libre; k = (k + 1) % orden.length) if (orden[k].v > 1) { orden[k].v -= 1; suma -= 1; }
    for (let k = 0; suma < libre; k = (k + 1) % orden.length) { orden[k].v += 1; suma += 1; }
    unidades.forEach((u) => { if (u.s) u.s.dias = u.v; else u.a.dias = u.v; u.a.estimada = false; });
    indices.forEach((i) => sincronizarDias(lista()[i]));
    // se vuelve a pintar la lista conservando lo que el usuario marcó o desmarcó
    const marcadas = new Set(indices);
    cuerpo.querySelector('.ap-acts').innerHTML = listaAgrupada();
    cuerpo.querySelectorAll('.ap-acts > li[data-i]').forEach((li) => { const sel = li.querySelector('[name=sel]'); const i = Number(li.dataset.i); sel.checked = marcadas.has(i) && estaLista(lista()[i]); sel.dataset.tocado = '1'; });
    contar();
    return true;
  }

  /** Actividades bajo la cabecera de su hito (HITO 0, 1, 2…; las que aún no tienen hito, al final). */
  function listaAgrupada() {
    let previo; let html = '';
    lista().forEach((a, i) => {
      const n = sinHito(a) ? null : Number(a.hito_numero);
      if (conHitos() && n !== previo) {
        const h = (analisis.hitos || []).find((x) => x.numero === n);
        html += `<li class="ap-hito${n === null ? ' sin-hito' : ''}"><b>${n === null ? 'SIN HITO ASIGNADO' : esc(tituloHito(n))}</b><span>${n === null ? 'Elija el hito de cada actividad' : esc(nombreEntregable((h && h.nombre) || ''))}</span></li>`;
        previo = n;
      }
      html += filaActividad(a, i);
    });
    return html;
  }

  /** Un paso del stepper: casilla, número, título, días (campo o píldora) y estado; debajo, la evidencia o las subactividades. */
  function filaActividad(a, i) {
    const ok = estaLista(a);
    const falta = (k) => (a.faltantes || []).includes(k);
    const marcada = ok && !a.provisional; // las provisionales (el TDR exige un plan aún no presentado) se eligen a mano
    const n = i + 1; const subs = subsDe(a);
    const dias = subs.length
      ? `<span class="ap-pildora" id="ap-d-${i}" title="Suma de las subactividades">${a.dias || 0} día${Number(a.dias) === 1 ? '' : 's'}</span>`
      : `<label class="ap-dias ${falta('dias') && !a.dias ? 'pide' : ''} ${a.estimada ? 'estimada' : ''}"><input type="number" min="1" max="99" step="1" data-campo="dias" value="${a.dias ?? ''}" aria-label="Días hábiles de la actividad ${n}"><span aria-hidden="true">días</span></label>`;
    return `<li data-i="${i}" class="ap-act ap-paso ${ok ? 'lista' : 'falta'}${a.provisional ? ' provisional' : ''}${marcada ? '' : ' fuera'}">
      <div class="ap-paso-cab">
        <input type="checkbox" name="sel" ${marcada ? 'checked' : ''} aria-label="Incluir la actividad ${n} en el plan">
        <span class="ap-num" aria-hidden="true">${n}</span>
        <b class="ap-tit" id="ap-t-${i}">${esc(a.descripcion)}</b>
        ${dias}
        <span class="badge ap-estado ${ok ? 'b-verde' : 'b-ambar'}">${ok ? '✓ Lista' : '▲ Falta completar'}</span>
      </div>
      <div class="ap-paso-cuerpo">
        ${conHitos() ? `<label class="ap-hito-sel ${sinHito(a) ? 'pide' : ''}"><span>Hito</span><select data-hito aria-label="Hito de la actividad ${n}">${sinHito(a) ? '<option value="">— Elija el hito —</option>' : ''}${analisis.hitos.map((h) => `<option value="${h.numero}" ${!sinHito(a) && Number(a.hito_numero) === h.numero ? 'selected' : ''}>${esc(tituloHito(h.numero))}</option>`).join('')}</select></label>` : ''}
        ${subs.length ? '' : `<label class="ap-evid ${!String(a.producto || '').trim() ? 'pide' : ''}"><span class="sr">Producto o evidencia verificable de la actividad ${n}</span><textarea data-campo="producto" maxlength="300" rows="1" placeholder="Producto / evidencia verificable">${esc(a.producto || '')}</textarea></label>`}
        ${subs.length ? `<ul class="ap-subs">${subs.map((s, k) => `<li>
          <span class="ap-sub-num">${n}.${k + 1}</span><span class="ap-sub-txt">${esc(s.texto)}</span>
          <input type="number" min="1" max="99" data-campo="dias" data-sub="${k}" value="${s.dias ?? ''}" aria-label="Días hábiles de la subactividad ${n}.${k + 1}" class="${s.dias ? '' : 'pide'}">
          <input data-campo="producto" data-sub="${k}" value="${esc(s.producto || '')}" maxlength="500" placeholder="Producto / evidencia" aria-label="Producto o evidencia de la subactividad ${n}.${k + 1}" class="${String(s.producto || '').trim() ? '' : 'pide'}"></li>`).join('')}</ul>` : ''}
        ${(a.advertencias || []).map((w) => `<small class="ap-adv">▲ ${esc(w)}</small>`).join('')}
        ${!ok && a.error && !/Indique/.test(a.error) ? `<small class="ap-err">✖ ${esc(a.error)}</small>` : ''}
      </div></li>`;
  }

  function repintarFila(li, a) {
    const ok = estaLista(a);
    li.classList.toggle('lista', ok); li.classList.toggle('falta', !ok);
    const est = li.querySelector('.ap-estado'); est.className = `badge ap-estado ${ok ? 'b-verde' : 'b-ambar'}`; est.textContent = ok ? '✓ Lista' : '▲ Falta completar';
    const dl = li.querySelector('.ap-dias'); if (dl) { dl.classList.toggle('pide', !a.dias); dl.classList.toggle('estimada', !!a.estimada); }
    const pild = li.querySelector('.ap-pildora'); if (pild) pild.textContent = `${a.dias || 0} día${Number(a.dias) === 1 ? '' : 's'}`;
    const pl = li.querySelector('.ap-evid'); if (pl) pl.classList.toggle('pide', !String(a.producto || '').trim());
    li.querySelectorAll('.ap-subs input').forEach((x) => { const s = subsDe(a)[Number(x.dataset.sub)]; x.classList.toggle('pide', x.dataset.campo === 'dias' ? !s.dias : !String(s.producto || '').trim()); });
    const sel = li.querySelector('[name=sel]');
    if (ok && !sel.dataset.tocado && !a.provisional) sel.checked = true;
    if (!ok) sel.checked = false;
    contar();
  }

  /** Resumen (panel derecho): días asignados frente a los disponibles, actividades incluidas y las acciones. */
  function contar() {
    const items = [...cuerpo.querySelectorAll('.ap-acts > li[data-i]')];
    const elegidas = items.filter((li) => li.querySelector('[name=sel]').checked && estaLista(lista()[Number(li.dataset.i)]));
    items.forEach((li) => li.classList.toggle('fuera', !elegidas.includes(li))); // desmarcadas: atenuadas y fuera de la suma
    const total = elegidas.reduce((t, li) => t + Number(lista()[Number(li.dataset.i)].dias || 0), 0);
    const listas = items.filter((li) => estaLista(lista()[Number(li.dataset.i)])).length;
    // lo que queda libre del periodo (todo, si se reemplazan las actividades que el plan ya tiene)
    const libre = analisis.resumen.dias_periodo === null || analisis.resumen.dias_periodo === undefined ? null : analisis.resumen.dias_periodo - (reemplazar ? 0 : (analisis.resumen.dias_existentes || 0));
    const pasa = libre !== null && total > libre;
    const c = cuerpo.querySelector('#ap-cuenta');
    if (c) c.textContent = `${listas} de ${items.length} listas`;
    // medidor: verde bajo el 90 %, ámbar del 90 % al 100 %, rojo si excede; el estado va también en texto e ícono
    const q = (s) => cuerpo.querySelector(s);
    const pct = libre > 0 ? total / libre : total > 0 ? 2 : 0;
    const nivel = libre === null ? 'sin' : pct > 1 ? 'excede' : pct >= 0.9 ? 'limite' : 'ok';
    const estadoTxt = { ok: '✓ Dentro del periodo', limite: '▲ Cerca del límite', excede: '✖ Excede el periodo', sin: 'Sin periodo definido' }[nivel];
    q('#ap-libre').textContent = libre === null ? '—' : `${libre}${analisis.resumen.dias_existentes ? (reemplazar ? ` (las ${analisis.existentes} actividades actuales se reemplazan)` : ` (de ${analisis.resumen.dias_periodo}; ${analisis.resumen.dias_existentes} ya usados en el plan)`) : ''}`;
    const barra = q('#ap-barra');
    barra.className = `ap-barra ${nivel}`;
    barra.querySelector('span').style.width = `${Math.min(100, Math.round(pct * 100))}%`;
    barra.setAttribute('aria-valuemax', String(libre || 0)); barra.setAttribute('aria-valuenow', String(Math.min(total, libre || total)));
    q('#ap-barra-txt').innerHTML = `<b>${total} de ${libre ?? '—'} días hábiles</b><span class="ap-nivel ${nivel}">${estadoTxt}</span>`;
    const ex = q('#ap-exceso');
    ex.hidden = !pasa;
    if (pasa) ex.textContent = `Sobran ${total - libre} día${total - libre === 1 ? '' : 's'}: use «Ajustar los días al periodo», reduzca días o desmarque actividades${analisis.existentes && !reemplazar ? ', o marque «Reemplazar las actividades que ya tiene el plan»' : ''}. «Generar el plan» se habilita al ajustarlo.`;
    q('#ap-incluidas').textContent = `${elegidas.length} de ${items.length} actividad${items.length === 1 ? '' : 'es'} incluida${elegidas.length === 1 ? '' : 's'}`;
    q('#ap-res-lista').innerHTML = elegidas.map((li) => { const i = Number(li.dataset.i); const a = lista()[i]; return `<li><span class="ap-res-n">${i + 1}</span><span class="ap-res-d">${esc(a.descripcion)}</span><b>${a.dias || 0} d</b></li>`; }).join('') || '<li class="mut2">Ninguna actividad incluida</li>';
    const todas = listas === items.length;
    const acciones = [
      { texto: todas && elegidas.length === items.length ? 'Generar el plan' : `Incorporar ${elegidas.length} actividad${elegidas.length === 1 ? '' : 'es'}`, clase: 'prim ap-generar', off: !elegidas.length || pasa, accion: () => generar(elegidas.map((li) => lista()[Number(li.dataset.i)])) },
      ...(pasa && libre > 0 ? [{ texto: 'Ajustar los días al periodo', clase: 'ap-sec', accion: () => { if (!ajustarAlPeriodo(elegidas.map((li) => Number(li.dataset.i)), libre)) aviso(`No caben: hay más actividades y subactividades que días libres (${libre}). Desmarque algunas.`, 'error'); else aviso(`Días repartidos en proporción: el plan usa los ${libre} días hábiles disponibles. Revíselos.`, 'exito'); } }] : []),
      { texto: 'Agregar otros documentos', clase: 'ap-sec', accion: pasoDocumentos },
      ...(todas ? [] : [{ texto: 'Formular a mano', clase: 'ap-sec', accion: () => { cerrar(); manual(); } }]),
    ];
    const caja = q('#ap-acciones');
    caja.innerHTML = acciones.map((b, k) => `<button type="button" class="btn ${b.clase || ''}" data-k="${k}" ${b.off ? 'disabled' : ''}>${esc(b.texto)}</button>`).join('');
    caja.querySelectorAll('button').forEach((x) => { x.onclick = () => acciones[x.dataset.k].accion(); });
  }

  // ---- Paso 4: generar
  async function generar(elegidas) {
    ocupado = true;
    botones([]);
    cuerpo.querySelectorAll('#ap-acciones button').forEach((b) => { b.disabled = true; }); // presentación: sin doble envío
    const previo = cuerpo.innerHTML;
    cuerpo.insertAdjacentHTML('beforeend', burbuja(`<span class="escribiendo">Generando ${elegidas.length} actividad${elegidas.length === 1 ? '' : 'es'} en su plan…</span>`));
    cuerpo.scrollTop = cuerpo.scrollHeight;
    try {
      const x = await api('POST', `/formulacion/${consultorId}/asistente/generar`, {
        sesion_id: sesion, reemplazar: reemplazar && !!analisis.existentes,
        actividades: elegidas.map((a) => ({ descripcion: a.descripcion, producto: a.producto, dias: a.dias, entregable_servicio_id: a.entregable_servicio_id, hito_numero: a.hito_numero, subactividades: subsDe(a).map((s) => ({ texto: s.texto, dias: s.dias, producto: s.producto })) })),
      });
      ocupado = false;
      await terminado();
      const pendientes = lista().length - x.creadas.length;
      velo.querySelector('.modal').classList.remove('ap-ancha');
      cuerpo.innerHTML = burbuja(`<p>Listo: ${x.reemplazadas ? `retiré las ${x.reemplazadas} actividad${x.reemplazadas === 1 ? '' : 'es'} que tenía el plan y ` : ''}agregué <b>${x.creadas.length} actividad${x.creadas.length === 1 ? '' : 'es'}</b> a su plan de trabajo; las fechas ya están calculadas.</p>
        ${x.fallidas.length ? `<p>No pude agregar estas:</p><ul>${x.fallidas.map((f) => `<li><b>${esc(f.descripcion)}</b>: ${esc(f.motivo)}</li>`).join('')}</ul>` : ''}
        ${pendientes > 0 ? `<p>Quedan ${pendientes} actividad${pendientes === 1 ? '' : 'es'} por registrar: hágalo con <b>Agregar actividad</b>.</p>` : ''}
        <p>Revise el plan en pantalla y, cuando esté conforme, envíelo para revisión y aprobación.</p>`);
      botones([...(pendientes > 0 ? [{ texto: 'Agregar actividad', accion: () => { cerrar(); manual(); } }] : []), { texto: 'Ver el plan', clase: 'prim', accion: () => { cerrar(); if (verPlan) verPlan(); } }]);
    } catch (err) {
      ocupado = false; fallo(err); cuerpo.innerHTML = previo; pasoResultado();
    }
  }

  if (iniciales.length) await subir(iniciales); else pasoDocumentos();
}
