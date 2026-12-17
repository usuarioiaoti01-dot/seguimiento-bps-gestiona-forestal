import { api, esc, ff, titulo, modal, aviso, fallo, estado, puede, puedeProyecto, opciones, accionesCabecera, ICONOS } from '../util.js';
import { subirPdf } from './profesionales-proyecto.js';
import { registrarOrdenServicio } from './orden-servicio.js';
import { elegirTipoProyecto, registrarProyectoContinuo, ofrecerAsignacion } from './proyecto-continuo.js';
import { enlazarLecturaDocumento, subirPdfAdenda } from './lectura-documento.js';
import { insigniaSit, sitDe } from './linea-base-comun.js';

// Estados del proyecto (db/16) y su etiqueta
export const ESTADO_PROYECTO = { REGISTRADO: ['Registrado', 'b-azul'], EN_EJECUCION: ['En ejecución', 'b-verde'], SUSPENDIDO: ['Suspendido', 'b-ambar'], CONCLUIDO: ['Concluido', 'b-azul'], CERRADO: ['Cerrado', 'b-gris'], ANULADO: ['Anulado', 'b-gris'] };
const ESTADOS = Object.entries(ESTADO_PROYECTO).map(([k, [t]]) => [k, t]);
const ESTADOS_EDITABLES = (actual) => ESTADOS.filter(([k]) => k !== 'CERRADO' || actual === 'CERRADO'); // CERRADO solo con «Cerrar proyecto»
const chipEstado = (e) => `<span class="ins ins-neutro">${esc((ESTADO_PROYECTO[e] || [e])[0])}</span>`;
const NOMBRE_MODALIDAD = { ORDEN_SERVICIO: 'Orden de Servicio', CONTRATO_ADENDAS: 'Contrato con adendas', GESTION_INTERNA: 'Gestión interna' };
let catalogo = null;
const modalidades = async () => { if (!catalogo) catalogo = await api('GET', '/modalidades'); return catalogo.modalidades; };
const fecha = (s) => (s ? ff(String(s).slice(0, 10)) : '—');
// Días calendario (solo para mostrar; el servidor calcula y guarda el fin)
const DIA = 86400000;
const aDiaN = (s) => Math.floor(Date.parse(`${String(s).slice(0, 10)}T00:00:00Z`) / DIA);
const deDia = (n) => new Date(n * DIA).toISOString().slice(0, 10);
const plazoDe = (p) => (p && p.fecha_inicio && p.fecha_fin ? aDiaN(p.fecha_fin) - aDiaN(p.fecha_inicio) + 1 : null);
const hoyCorte = () => estado.corte || new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const DOCS = [['ORDEN_SERVICIO', 'Orden de Servicio', 'la Orden de Servicio'], ['TDR', 'Términos de Referencia', 'los Términos de Referencia']];
// En la modalidad contrato con adendas (caso atípico) la adenda es el tercer documento del proyecto: se carga y se analiza
const DOC_ADENDA = ['ADENDA', 'Adenda', 'la adenda'];
const conAdenda = (modalidad) => modalidad === 'CONTRATO_ADENDAS';
const docsDe = (modalidad) => (conAdenda(modalidad) ? [...DOCS, DOC_ADENDA] : DOCS);
// En contrato con adendas la Orden de Servicio es opcional (decisión del usuario del 17/12/2026): se exigen el TDR y la adenda
const opcionalEn = (modalidad, tipo) => conAdenda(modalidad) && tipo === 'ORDEN_SERVICIO';
const requeridos = (modalidad) => docsDe(modalidad).filter(([t]) => !opcionalEn(modalidad, t));
const tituloDocs = (modalidad) => (conAdenda(modalidad) ? 'Términos de Referencia, Adenda y Orden de Servicio' : 'Orden de Servicio y Términos de Referencia');
const textoDocs = (modalidad, p) => (conAdenda(modalidad)
  ? `${p ? 'Al editar no son obligatorios: adjúntelos cuando los tenga o para reemplazar los vigentes.' : 'Los Términos de Referencia y la adenda son requisito para registrar el proyecto; la Orden de Servicio es opcional en esta modalidad.'} Cargue los PDF y pulse «Analizar documentos»: el sistema propone el plazo, el nombre, el objetivo, la descripción y la unidad usuaria, y lee el número, el contrato y el periodo de la adenda. Revise lo propuesto antes de ${p ? 'guardar' : 'registrar'}.`
  : `${p ? 'Al editar no son obligatorios: adjúntelos cuando los tenga o para reemplazar los vigentes.' : 'Son requisito para registrar el proyecto.'} Cargue los dos PDF y pulse «Analizar documentos»: el sistema propone el plazo, el nombre, el objetivo, la descripción y la unidad usuaria, y la primera Orden de Servicio del proyecto se registra con ellos. Revise lo propuesto antes de ${p ? 'guardar' : 'registrar'}.`);
const subDoc = (modalidad, tipo) => (tipo === 'ORDEN_SERVICIO' ? (opcionalEn(modalidad, tipo) ? 'PDF · opcional en esta modalidad · confidencial: la ven el Director OTI y el equipo' : 'PDF · confidencial: la ven el Director OTI y el equipo')
  : tipo === 'ADENDA' ? 'PDF · modalidad contrato con adendas' : 'PDF, hasta 15 MB');

/** Los proyectos vigentes (menú lateral y lista); se vuelve a leer tras registrar o cambiar uno. */
export async function cargarProyectos() {
  try { estado.proyectos = await api('GET', '/proyectos'); } catch { estado.proyectos = []; }
  if (estado.proyecto_id && !estado.proyectos.some((p) => p.proyecto_id === estado.proyecto_id)) fijarProyecto(null);
  return estado.proyectos;
}

export function fijarProyecto(id) {
  estado.proyecto_id = id ? Number(id) : null;
  try { if (estado.proyecto_id) localStorage.setItem('sgf_proyecto', String(estado.proyecto_id)); else localStorage.removeItem('sgf_proyecto'); } catch { /* almacenamiento no disponible */ }
}

export function pintarSelectorProyecto() {
  const lista = estado.proyectos || [];
  if (window.sgfPintarMenu) window.sgfPintarMenu();
  const act = lista.find((p) => p.proyecto_id === estado.proyecto_id);
  const pie = document.getElementById('proy-pie');
  if (pie) pie.textContent = act ? `${act.codigo} · ${act.financiador || 'Proyecto'}` : 'Todos los proyectos';
}

/** Lo que el proyecto maneja: define las opciones del menú y los documentos que se solicitan. */
export function caracteristicas(p) {
  return [
    `Modalidad: ${NOMBRE_MODALIDAD[p.modalidad] || p.modalidad || '—'}`, p.es_atipico ? 'Caso atípico' : null,
    p.con_adendas ? 'Adendas' : null, p.con_linea_base ? (p.modalidad === 'ORDEN_SERVICIO' ? 'Continuidad (línea base)' : 'Línea base') : null,
    p.con_orden_servicio ? 'TDR, OS y notificación' : null, p.con_profesionales ? null : 'Sin profesionales contratados',
    p.con_profesionales ? (p.conformacion === 'INDIVIDUAL' ? 'Proyecto individual (un profesional)' : 'Proyecto grupal (varios profesionales)') : null,
  ].filter(Boolean);
}

/** PDF temporal (1 hora en el servidor) para analizarlo o registrarlo. */
async function subirTemporal(archivo, rotulo) {
  const r = await fetch('/api/documentos/temporales', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  const t = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${rotulo[0].toUpperCase()}${rotulo.slice(1)}: ${t.error || `Error ${r.status}`}`);
  return t.token;
}

// ---------------------------------------------------------------- ventana Registrar / Editar proyecto
// La línea base solo aplica al PROYECTO CONTINUO (se elige al registrar): el proyecto inmediato no muestra la casilla de
// continuidad; al editar, solo la ve el proyecto que ya tiene línea base (para conservarla o retirarla).
const conContinuidad = (p, modalidad) => !!p && Number(p.con_linea_base) === 1 && modalidad === 'ORDEN_SERVICIO';
function formProyecto(p, areas, mods, previo) {
  const v = { ...(p || { modalidad: 'ORDEN_SERVICIO' }), ...previo };
  const plazo = previo.plazo_dias ?? plazoDe(p) ?? '';
  const bloqueada = p && p.profesionales > 0;
  const mod = mods.find((m) => m.codigo === v.modalidad) || mods[0];
  const docs = (p && p.documentos) || [];
  const zona = ([tipo, nombre]) => {
    const act = docs.find((d) => d.tipo === tipo);
    return `<label class="zona" data-zona="${tipo}" ${tipo === 'ADENDA' && !conAdenda(v.modalidad) ? 'hidden' : ''}><input type="file" name="__${tipo}" accept="application/pdf,.pdf" aria-label="${esc(nombre)} (PDF)">
      <span class="zona-ico">${ICONOS.adendas}</span>
      <span class="zona-txt"><b>${esc(nombre)}</b><small data-sub>${subDoc(v.modalidad, tipo)}</small>
        <span class="zona-arch" data-arch data-vacio="${act ? `Vigente: ${esc(act.nombre_original || 'documento confidencial')} · elija otro para reemplazarlo` : 'Arrastre el PDF aquí o pulse para elegirlo'}">${act ? `Vigente: ${esc(act.nombre_original || 'documento confidencial')} · elija otro para reemplazarlo` : 'Arrastre el PDF aquí o pulse para elegirlo'}</span></span></label>`;
  };
  const cuenta = (n, max) => `<span class="contador" data-contador="${n}">${String(v[n] || '').length} / ${max}</span>`;
  return `<div class="reg">
    <section class="reg-paso"><span class="reg-num">1</span><div class="reg-cont"><h3><span id="docs-titulo">${tituloDocs(v.modalidad)}</span> <span class="etq-oblig" id="docs-oblig"></span></h3>
      <p class="mut2" id="docs-texto">${textoDocs(v.modalidad, p)}</p>
      <div class="reg-docs" data-docs="${conAdenda(v.modalidad) ? 3 : 2}">${[...DOCS, DOC_ADENDA].map(zona).join('')}</div>
      <div class="reg-analisis"><button type="button" class="btn contorno med" id="b-analizar">${ICONOS.ia} Analizar documentos</button><span class="mut2" id="estado-analisis" role="status">${estado.ia ? 'Con el asistente de IA (sin datos personales)' : 'Lectura directa del texto de los PDF'}</span></div>
      <ul class="reg-dif" id="reg-dif" hidden aria-label="Diferencias con lo registrado"></ul>
      <ul class="reg-info" id="reg-info" hidden></ul>
      <ul class="reg-adv" id="reg-adv" hidden></ul></div></section>
    <section class="reg-paso"><span class="reg-num">2</span><div class="reg-cont"><h3>Modalidad</h3>
      ${bloqueada ? `<input class="en-bloque" value="${esc(mod.nombre)}" readonly disabled title="Con profesionales registrados la modalidad ya no cambia"><input type="hidden" name="modalidad" value="${esc(v.modalidad)}">`
        : `<div class="campo"><select name="modalidad" aria-label="Modalidad">${opciones(mods.map((m) => [m.codigo, m.nombre]), v.modalidad)}</select></div>`}
      <p class="desc-mod" id="desc-mod">${esc(mod.descripcion)}</p>
      <label class="opcion-continuidad" id="campo-continuidad" ${conContinuidad(p, v.modalidad) ? '' : 'hidden'}><input type="checkbox" name="es_continuidad" ${p && p.con_linea_base ? 'checked' : ''}><span><b>Es continuidad de un proyecto anterior</b><br><span class="mut2">Solo entonces se usa la <b>línea base</b>: los entregables del proyecto anterior sirven de referencia para clasificar las actividades (alineada, reasignada, nueva) y controlar los cambios.</span></span></label>
      <div class="campo" id="campo-atipico" ${mod.atipico ? '' : 'hidden'}><label>Motivo del caso atípico (obligatorio)</label><textarea name="motivo_atipico" maxlength="500" placeholder="Por qué este proyecto no sigue el proceso estándar de Orden de Servicio">${esc(v.motivo_atipico || '')}</textarea></div></div></section>
    <section class="reg-paso"><span class="reg-num">3</span><div class="reg-cont"><h3>Datos del proyecto</h3><div class="form">
      <div class="campo ancho"><label for="f-nombre">Nombre del proyecto</label><input id="f-nombre" name="nombre" value="${esc(v.nombre || '')}" maxlength="300" required placeholder="Denominación del servicio, como figura en el TDR"></div>
      <div class="campo"><label for="f-unidad">Unidad usuaria (quien requiere)</label><input id="f-unidad" name="unidad_usuaria" value="${esc(v.unidad_usuaria || '')}" maxlength="200" placeholder="Ej.: Dirección de Fortalecimiento de Capacidades"></div>
      <div class="campo"><label for="f-fin">Financiador / cooperante</label><input id="f-fin" name="financiador" value="${esc(v.financiador || '')}" maxlength="150" placeholder="Ej.: Presupuesto OTI, KfW, BID"></div>
      <div class="campo"><label for="f-area">Gestión del proyecto</label><select id="f-area" name="area_tecnica"><option value="">— Seleccione —</option>${opciones([...(v.area_tecnica && !areas.includes(v.area_tecnica) ? [v.area_tecnica] : []), ...areas].map((x) => [x, x]), v.area_tecnica)}</select></div>
      <div class="campo"><label for="f-conf">Conformación</label><select id="f-conf" name="conformacion">${opciones([['GRUPAL', 'Grupal: varios profesionales'], ['INDIVIDUAL', 'Individual: un solo profesional']], v.conformacion || 'GRUPAL')}</select>${p && p.profesionales > 1 ? '<span class="mut2" style="font-size:12px">Con más de un profesional no puede ser individual.</span>' : ''}</div>
      ${p ? `<div class="campo"><label for="f-estado">Estado</label><select id="f-estado" name="estado">${opciones(ESTADOS_EDITABLES(v.estado), v.estado)}</select></div>` : ''}
    </div></div></section>
    <section class="reg-paso"><span class="reg-num">4</span><div class="reg-cont"><h3>Periodo</h3><div class="form form-3">
      <div class="campo"><label for="f-ini">Inicio</label><input id="f-ini" type="date" name="fecha_inicio" value="${esc(String(v.fecha_inicio || '').slice(0, 10))}"></div>
      <div class="campo"><label for="f-plazo">Plazo (días calendario)</label><input id="f-plazo" type="number" min="1" max="3650" step="1" name="plazo_dias" value="${esc(plazo)}" placeholder="Del documento"></div>
      <div class="campo"><span class="lbl">Fin (calculado)</span><output class="reg-fin" id="f-fin-calc" aria-live="polite">—</output></div>
    </div><p class="mut2">Fin = inicio + plazo − 1, en días calendario, como los plazos de la Orden de Servicio.</p></div></section>
    <section class="reg-paso"><span class="reg-num">5</span><div class="reg-cont"><h3>Objetivo y descripción</h3>
      <div class="campo"><label for="f-obj">Objetivo</label><textarea id="f-obj" name="objetivo" maxlength="1000" rows="3">${esc(v.objetivo || '')}</textarea>${cuenta('objetivo', 1000)}</div>
      <div class="campo"><label for="f-desc">Descripción</label><textarea id="f-desc" name="descripcion" maxlength="1000" rows="4">${esc(v.descripcion || '')}</textarea>${cuenta('descripcion', 1000)}</div></div></section>
    <p class="reg-nota mut2">${p ? `Código ${esc(p.codigo)}: lo asignó el sistema y no se modifica.` : 'El código (PRY-AAAA-NNN) lo asigna el sistema al registrar.'} El equipo del proyecto y su responsable se asignan con el botón «Equipo».</p>
    <p class="reg-error" id="reg-error" role="alert" hidden></p>
  </div>`;
}

/** Comportamiento de la ventana: modalidad, zonas de carga, análisis de los PDF, periodo calculado y validación. */
function enlazarFormulario(velo, { p, mods, archivos, subidos }) {
  const form = velo.querySelector('form');
  const el = (n) => form.elements[n];
  const err = velo.querySelector('#reg-error');
  // La OS y los TDR (y la adenda, en contrato con adendas) son requisito al REGISTRAR el proyecto; al editarlo no se
  // exigen (decisión del usuario del 12/12/2026: cambiar solo el nombre no debe pedirlos), se adjuntan cuando se tengan
  const vigentes = (p && p.documentos) || [];
  const falta = (t) => !archivos[t] && !vigentes.some((d) => d.tipo === t);
  const modalidad = () => (el('modalidad') ? el('modalidad').value : (p && p.modalidad) || 'ORDEN_SERVICIO');
  const pintarOblig = () => {
    const m = modalidad();
    velo.querySelector('#docs-oblig').textContent = docsDe(m).every(([t]) => vigentes.some((d) => d.tipo === t)) ? '· vigentes; elija otro PDF solo para reemplazarlos' : p ? '· opcionales al editar' : conAdenda(m) ? '· TDR y adenda obligatorios; OS opcional' : '· obligatorios';
    velo.querySelector('#docs-titulo').textContent = tituloDocs(m);
    velo.querySelector('#docs-texto').textContent = textoDocs(m, p);
    velo.querySelectorAll('.zona[data-zona]').forEach((z) => { const s = z.querySelector('[data-sub]'); if (s) s.textContent = subDoc(m, z.dataset.zona); z.classList.toggle('opcional', opcionalEn(m, z.dataset.zona)); });
    velo.querySelector('.zona[data-zona="ADENDA"]').hidden = !conAdenda(m);
    velo.querySelector('.reg-docs').dataset.docs = conAdenda(m) ? '3' : '2';
  };
  // modalidad
  const sel = el('modalidad');
  if (sel && sel.tagName === 'SELECT') sel.addEventListener('change', () => {
    const m = mods.find((x) => x.codigo === sel.value);
    velo.querySelector('#desc-mod').textContent = m ? m.descripcion : '';
    velo.querySelector('#campo-atipico').hidden = !(m && m.atipico);
    velo.querySelector('#campo-continuidad').hidden = !conContinuidad(p, m && m.codigo);
    pintarOblig();
  });
  pintarOblig();
  // zonas de carga (clic o arrastrar)
  const pintarZona = (z) => {
    const f = archivos[z.dataset.zona];
    const t = z.querySelector('[data-arch]');
    const tam = f && (f.size < 1048576 ? `${Math.max(1, Math.round(f.size / 1024))} KB` : `${(f.size / 1048576).toFixed(1).replace('.', ',')} MB`);
    t.textContent = f ? `${f.name} · ${tam}` : t.dataset.vacio;
    z.classList.toggle('lista', !!f);
  };
  velo.querySelectorAll('.zona').forEach((z) => {
    const input = z.querySelector('input');
    if (archivos[z.dataset.zona]) { try { const dt = new DataTransfer(); dt.items.add(archivos[z.dataset.zona]); input.files = dt.files; } catch { /* navegador sin DataTransfer */ } }
    pintarZona(z);
    input.addEventListener('change', () => { archivos[z.dataset.zona] = input.files[0] || null; pintarZona(z); });
    z.addEventListener('dragover', (e) => { e.preventDefault(); z.classList.add('sobre'); });
    z.addEventListener('dragleave', () => z.classList.remove('sobre'));
    z.addEventListener('drop', (e) => {
      e.preventDefault(); z.classList.remove('sobre');
      const f = e.dataTransfer.files[0];
      if (!f) return;
      if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { aviso('Solo se admiten archivos PDF', 'error'); return; }
      archivos[z.dataset.zona] = f; try { input.files = e.dataTransfer.files; } catch { /* solo se recuerda el archivo */ }
      pintarZona(z);
    });
  });
  // periodo
  const pintarFin = () => {
    const ini = el('fecha_inicio').value; const n = Number(el('plazo_dias').value);
    velo.querySelector('#f-fin-calc').textContent = ini && Number.isInteger(n) && n >= 1 ? ff(deDia(aDiaN(ini) + n - 1)) : ini ? 'Indique el plazo' : 'Indique el inicio';
  };
  el('fecha_inicio').addEventListener('input', pintarFin); el('plazo_dias').addEventListener('input', pintarFin); pintarFin();
  // contadores de caracteres
  velo.querySelectorAll('[data-contador]').forEach((c) => { const t = el(c.dataset.contador); t.addEventListener('input', () => { c.textContent = `${t.value.length} / ${t.maxLength}`; }); });
  // lo propuesto por el análisis se resalta hasta que el usuario lo edita
  form.addEventListener('input', (e) => { if (e.target.classList.contains('leido')) { e.target.classList.remove('leido'); const etq = e.target.closest('.campo')?.querySelector('.etq-leido'); if (etq) etq.remove(); } });
  const poner = (c, valor) => {
    c.value = valor; c.dispatchEvent(new Event('input')); c.classList.add('leido');
    const lbl = c.closest('.campo')?.querySelector('label');
    if (lbl && !lbl.querySelector('.etq-leido')) lbl.insertAdjacentHTML('beforeend', ' <span class="etq-leido">Leído del documento</span>');
  };
  /** 'puesto' si se completó, 'distinto' si el documento dice otra cosa que lo ya escrito (no se pisa), o null. */
  const proponer = (n, valor) => {
    const c = el(n);
    if (!c || valor === null || valor === undefined || valor === '') return null;
    if (String(c.value) === String(valor)) return null;
    if (c.value && !c.classList.contains('leido')) return 'distinto';
    poner(c, valor);
    return 'puesto';
  };
  const ETIQUETAS = { nombre: 'Nombre', unidad_usuaria: 'Unidad usuaria', financiador: 'Financiador', plazo_dias: 'Plazo (días calendario)', objetivo: 'Objetivo', descripcion: 'Descripción' };
  // análisis de la OS y el TDR
  const bA = velo.querySelector('#b-analizar'); const est = velo.querySelector('#estado-analisis'); const adv = velo.querySelector('#reg-adv');
  const info = velo.querySelector('#reg-info'); const dif = velo.querySelector('#reg-dif');
  dif.addEventListener('click', (e) => {
    const b = e.target.closest('[data-usar]');
    if (!b) return;
    poner(el(b.dataset.usar), b.dataset.valor); pintarFin();
    b.closest('li').remove(); if (!dif.querySelector('li')) dif.hidden = true;
  });
  bA.onclick = async () => {
    const elegidos = docsDe(modalidad()).filter(([t]) => archivos[t]);
    if (!elegidos.length) { aviso(conAdenda(modalidad()) ? 'Elija primero los TDR y la adenda (PDF); la Orden de Servicio es opcional' : 'Elija primero la Orden de Servicio y los TDR (PDF)', 'error'); return; }
    bA.disabled = true; bA.classList.add('cargando'); est.textContent = 'Analizando los documentos…'; adv.hidden = true; info.hidden = true; dif.hidden = true;
    try {
      const documentos = {};
      for (const [t, , rotulo] of elegidos) {
        if (!subidos[t] || subidos[t].archivo !== archivos[t]) subidos[t] = { archivo: archivos[t], token: await subirTemporal(archivos[t], rotulo) };
        documentos[t] = subidos[t].token;
      }
      const r = await api('POST', '/proyectos/leer-documentos', { documentos });
      const res = Object.keys(ETIQUETAS).map((k) => [k, proponer(k, r[k])]);
      const puestos = res.filter(([, x]) => x === 'puesto').length;
      const distintos = res.filter(([, x]) => x === 'distinto').map(([k]) => k);
      pintarFin();
      const fuente = r.origen === 'IA' ? 'el asistente de IA' : 'el texto de los documentos';
      est.textContent = puestos ? `${puestos} dato(s) completado(s) con ${fuente}: revíselos.` : distintos.length ? `Sin datos vacíos que completar; revise las diferencias con ${fuente}.` : r.origen ? 'Lo registrado coincide con los documentos.' : '';
      dif.innerHTML = distintos.map((k) => `<li><span><b>${ETIQUETAS[k]}</b> según el documento: «${esc(String(r[k]).length > 160 ? `${String(r[k]).slice(0, 160)}…` : r[k])}»</span><button type="button" class="btn peq contorno" data-usar="${k}" data-valor="${esc(r[k])}">Usar</button></li>`).join('');
      dif.hidden = !distintos.length;
      const ad = r.adenda;
      const datos = [r.numero_os ? `Orden de Servicio N.° ${r.numero_os}` : null,
        ad ? `Adenda${ad.numero ? ` N.° ${String(ad.numero).padStart(2, '0')}` : ''}${ad.contrato ? ` al Contrato N.° ${ad.contrato}` : ''}${ad.fecha_inicio && ad.fecha_fin ? ` · del ${ff(ad.fecha_inicio)} al ${ff(ad.fecha_fin)}` : ''}${ad.plazo_dias ? ` · ${ad.plazo_dias} días calendario` : ''}` : null,
        Array.isArray(r.entregables) && r.entregables.length ? `Entregables del TDR: ${r.entregables.map((x) => `${x.nombre}${x.plazo_dias ? ` (día ${x.plazo_dias})` : ''}`).join('; ')}. Se registran con la Orden de Servicio de cada profesional.` : null].filter(Boolean);
      info.innerHTML = datos.map((a) => `<li>${esc(a)}</li>`).join(''); info.hidden = !datos.length;
      adv.innerHTML = (r.advertencias || []).map((a) => `<li>${esc(a)}</li>`).join(''); adv.hidden = !(r.advertencias || []).length;
    } catch (e) { est.textContent = ''; fallo(e); } finally { bA.disabled = false; bA.classList.remove('cargando'); }
  };
  // validación antes de cerrar (la ventana se queda abierta y muestra qué falta)
  const validar = () => {
    const faltan = [];
    if (String(el('nombre').value || '').trim().length < 5) faltan.push('el nombre del proyecto (al menos 5 caracteres)');
    if (!p) for (const [t, , rotulo] of requeridos(modalidad())) if (falta(t)) faltan.push(`${rotulo} (PDF)`);
    const n = el('plazo_dias').value;
    if (n !== '' && (!Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > 3650)) faltan.push('un plazo válido (de 1 a 3650 días)');
    if (n !== '' && !el('fecha_inicio').value) faltan.push('la fecha de inicio (para calcular el periodo)');
    const at = velo.querySelector('#campo-atipico');
    if (at && !at.hidden && String(el('motivo_atipico').value || '').trim().length < 15) faltan.push('el motivo del caso atípico (al menos 15 caracteres)');
    if (!faltan.length) { err.hidden = true; return true; }
    err.textContent = `Falta: ${faltan.join('; ')}.`; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return false;
  };
  const prim = velo.querySelector('.pie .btn.prim');
  velo.querySelector('.pie').addEventListener('click', (e) => { if (e.target.closest('.btn') === prim && !validar()) e.stopPropagation(); }, true);
  velo.addEventListener('submit', (e) => { if (!validar()) { e.preventDefault(); e.stopPropagation(); } }, true);
}

async function registrarProyecto(p, previo = {}, archivos = {}, subidos = {}) {
  let areas = []; let mods = [];
  try { [areas, mods] = await Promise.all([api('GET', '/proyectos/areas'), modalidades()]); } catch (err) { fallo(err); return false; }
  const espera = modal({
    titulo: p ? `Editar ${p.codigo}` : 'Registrar proyecto', ancho: 880, contenido: formProyecto(p, areas, mods, previo),
    botones: [{ texto: 'Cancelar', valor: null }, { texto: p ? 'Guardar cambios' : 'Registrar proyecto', clase: 'prim', valor: 'ok' }],
  });
  const velo = [...document.querySelectorAll('.velo')].pop();
  if (velo) { velo.querySelector('.modal').classList.add('modal-reg'); enlazarFormulario(velo, { p, mods, archivos, subidos }); }
  const r = await espera;
  if (r.valor !== 'ok') return false;
  const datos = { ...r.datos };
  for (const k of Object.keys(datos)) if (k.startsWith('__')) delete datos[k];
  if (datos.plazo_dias === null) delete datos.plazo_dias; else datos.plazo_dias = Number(datos.plazo_dias);
  try {
    const documentos = {};
    for (const [t, , rotulo] of docsDe(datos.modalidad || (p && p.modalidad))) { // solo los de la modalidad elegida
      if (!archivos[t]) continue;
      if (!subidos[t] || subidos[t].archivo !== archivos[t]) subidos[t] = { archivo: archivos[t], token: await subirTemporal(archivos[t], rotulo) };
      documentos[t] = subidos[t].token;
    }
    const n = p ? await api('PATCH', `/proyectos/${p.proyecto_id}`, { ...datos, documentos, revision: p.revision })
      : await api('POST', '/proyectos', { ...datos, documentos });
    aviso(p ? 'Proyecto guardado' : `Proyecto registrado con el código ${n.codigo}. Asigne su equipo${n.modalidad === 'ORDEN_SERVICIO' ? ' y registre sus Órdenes de Servicio' : n.con_profesionales ? ' y registre sus profesionales' : ''}.`, 'exito');
    if (n.documentos_pendientes && n.documentos_pendientes.length) aviso(`No se pudo guardar: ${n.documentos_pendientes.join('; ')}. Vuelva a adjuntarlo con «Editar».`, 'error');
    await cargarProyectos(); pintarSelectorProyecto();
    return n;
  } catch (err) {
    fallo(err);
    if (err.estado === 409) { await cargarProyectos(); return false; }
    return registrarProyecto(p, datos, archivos, subidos);
  }
}

// Campos que se completan con lo leído de la adenda o el contrato del profesional (clave del servidor → campo del formulario)
const CAMPOS_DOC = [
  ['nombres', 'nombres', 'Nombres y apellidos'], ['perfil', 'perfil', 'Perfil / servicio'], ['contrato_numero', 'contrato_numero', 'N.° de contrato'],
  ['adenda_numero', 'adenda_numero', 'N.° de adenda'], ['fecha_inicio', 'adenda_inicio', 'Inicio'],
  ['fecha_fin', 'adenda_fin', 'Fin'], ['plazo_dias', 'adenda_plazo_dias', 'Plazo en días'], ['fecha_suscripcion', 'adenda_suscripcion', 'Suscripción'],
];

/**
 * «Registrar profesional» (modalidad contrato con adendas; en la de Orden de Servicio se usa «Registrar Orden de Servicio»).
 * Con adendas, primero se adjunta la adenda (o el contrato) del profesional: se analiza al adjuntarla y completa los campos
 * vacíos; lo que no se pudo leer se ingresa a mano. La clave se genera con los nombres (se puede cambiar).
 */
// extra: { lineaBase: [ids de la línea base del proyecto que se le asignan al registrarlo], adjuntos: { ORDEN_SERVICIO, TDR } (File) }
export async function registrarProfesional(p, previo = {}, archivoPrevio = null, extra = {}) {
  const os = p.con_orden_servicio === 1;
  const conDoc = !os && p.con_adendas === 1; // adenda o contrato del profesional, según la definición del proyecto
  const doc = os ? 'Orden de Servicio' : 'contrato';
  const v = (n, d = '') => esc(previo[n] ?? d);
  const promesa = modal({
    titulo: `Registrar profesional en ${p.codigo}`, ancho: 840,
    contenido: `<p class="mut" style="margin:0">Se crea el profesional con su ${doc}${os ? ' y su periodo de vigencia, del que se controla el vencimiento' : ' y, si indica las fechas, su adenda vigente'}.${p.con_adendas ? '' : ' Este proyecto no maneja adendas.'}</p>
      <div class="form">
        ${conDoc ? `<div class="campo ancho"><b>1. Adenda o contrato del profesional</b> <span class="mut2">(PDF, hasta 15 MB; se analiza al adjuntarlo y completa los campos que estén vacíos)</span></div>
        <div class="campo ancho"><input type="file" name="__doc" accept="application/pdf,.pdf"><div id="rp-lectura" class="mut2" style="margin-top:6px">${archivoPrevio ? `Documento adjunto: ${esc(archivoPrevio.name)} (vuelva a adjuntarlo si lo cambió)` : 'Lo que no se pueda leer del documento se ingresa a mano.'}</div></div>
        <div class="campo ancho"><b>2. Datos del profesional</b> <span class="mut2">(revise lo leído y complete lo que falte)</span></div>` : ''}
        <div class="campo ancho"><label>Nombres y apellidos</label><input name="nombres" maxlength="150" value="${v('nombres')}" required></div>
        <div class="campo"><label>Clave</label><input name="clave" title="Se genera con los nombres; puede cambiarla" maxlength="5" value="${v('clave')}" placeholder="Automática" style="text-transform:uppercase"></div>
        <div class="campo"><label>Sede</label><input name="sede" maxlength="50" value="${v('sede')}" placeholder="Ej.: MIRAFLORES"></div>
        <div class="campo ancho"><label>Perfil / servicio contratado</label><input name="perfil" maxlength="200" value="${v('perfil')}" placeholder="Ej.: Analista de datos"></div>
        <div class="campo"><label>Correo</label><input name="correo_institucional" type="email" maxlength="150" value="${v('correo_institucional')}"></div>
        <div class="campo"><label>N.° de ${os ? 'Orden de Servicio' : 'contrato'}</label><input name="contrato_numero" maxlength="60" value="${v('contrato_numero')}" required></div>
        <div class="campo ancho"><b>${os ? 'Vigencia de la Orden de Servicio' : 'Adenda vigente / periodo'}</b> <span class="mut2">${os ? '(obligatorio: de aquí se controla el vencimiento)' : '(opcional; también puede agregarla después)'}</span></div>
        ${!os && p.con_adendas ? `<div class="campo"><label>N.° de adenda</label><input type="number" min="0" name="adenda_numero" value="${v('adenda_numero', 1)}"></div>
        <div class="campo"><label>Estado</label><select name="adenda_estado">${opciones([['FIRMADA', 'Firmada'], ['EN_TRAMITE', 'En trámite']], previo.adenda_estado || 'FIRMADA')}</select></div>
        <div class="campo"><label>Suscripción</label><input type="date" name="adenda_suscripcion" value="${v('adenda_suscripcion')}"></div>` : ''}
        <div class="campo"><label>Inicio</label><input type="date" name="adenda_inicio" value="${v('adenda_inicio')}"></div>
        <div class="campo"><label>Fin</label><input type="date" name="adenda_fin" value="${v('adenda_fin')}"></div>
        <div class="campo"><label>o plazo en días</label><input type="number" min="1" name="adenda_plazo_dias" value="${v('adenda_plazo_dias')}" placeholder="Si no indica el fin"></div>
        ${os || p.con_tdr ? '<div class="campo ancho"><b>Documentos del personal</b> <span class="mut2">(PDF, hasta 15 MB cada uno)</span></div>' : ''}
        ${os ? '<div class="campo ancho"><label>Orden de Servicio (PDF) — obligatoria</label><input type="file" name="__os" accept="application/pdf,.pdf"></div>' : ''}
        ${p.con_tdr ? '<div class="campo ancho"><label>Términos de Referencia (PDF) — obligatorios</label><input type="file" name="__tdr" accept="application/pdf,.pdf"></div>' : ''}
      </div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar profesional', clase: 'prim', valor: 'ok' }],
  });
  const form = [...document.querySelectorAll('.velo form')].pop();
  const el = form.elements;
  // documentos ya elegidos (registro del proyecto continuo): se colocan en sus campos
  for (const [t, nombre] of [['ORDEN_SERVICIO', '__os'], ['TDR', '__tdr']]) {
    const f = extra.adjuntos && extra.adjuntos[t];
    if (f && el[nombre]) { try { const dt = new DataTransfer(); dt.items.add(f); el[nombre].files = dt.files; } catch { /* navegador sin DataTransfer */ } }
  }
  // un campo se completa con lo leído si está vacío o si el usuario no lo escribió (p. ej., el N.° de adenda que trae 1)
  for (const c of form.querySelectorAll('input, select')) c.addEventListener('input', () => { c.dataset.tocado = '1'; });
  if (previo.clave) el.clave.dataset.tocado = '1';
  // clave automática con los nombres (iniciales que no se repitan); si el usuario la escribe, se respeta
  let pedido = 0;
  const proponerClave = async () => {
    if (el.clave.dataset.tocado) return;
    const nombres = el.nombres.value.trim(); const n = ++pedido;
    if (nombres.length < 5) { el.clave.value = ''; return; }
    try { const r = await api('POST', '/profesionales/sugerir-clave', { nombres }); if (n === pedido && !el.clave.dataset.tocado) { el.clave.value = r.clave || ''; el.clave.dispatchEvent(new Event('rp-valor')); } } catch { /* se genera al registrar */ }
  };
  let espera = null;
  el.nombres.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(proponerClave, 350); });
  if (!el.clave.value && el.nombres.value) proponerClave();
  // la adenda o el contrato completa el formulario (módulo común con «Registrar adenda»)
  const lectura = conDoc ? enlazarLecturaDocumento({
    form, archivo: el.__doc, estado: form.querySelector('#rp-lectura'), campos: CAMPOS_DOC, previo: archivoPrevio,
    ruta: `/proyectos/${p.proyecto_id}/profesionales/leer-documento`, rotulo: 'la adenda o el contrato',
    alLeer: (r, marcar, completados) => {
      if (r.clave && !el.clave.dataset.tocado) { el.clave.value = r.clave; marcar(el.clave); } else if (completados.includes('Nombres y apellidos')) proponerClave();
    },
    alUsar: (nombre) => { if (nombre === 'nombres') { delete el.clave.dataset.tocado; proponerClave(); } },
  }) : null;
  const archivoDocActual = () => (lectura ? lectura.archivo() : null);
  const r = await promesa;
  if (r.valor !== 'ok') return false;
  const archivoDoc = archivoDocActual();
  const archivoOS = os ? r.form.elements.__os.files[0] : null;
  const archivoTDR = p.con_tdr ? r.form.elements.__tdr.files[0] : null;
  const datos = { ...r.datos }; delete datos.__os; delete datos.__tdr; delete datos.__doc;
  const faltan = [os && !archivoOS ? 'la Orden de Servicio' : null, p.con_tdr && !archivoTDR ? 'los Términos de Referencia' : null].filter(Boolean);
  if (faltan.length) { aviso(`Adjunte ${faltan.join(' y ')} (PDF) para registrar al profesional`, 'error'); return registrarProfesional(p, datos, archivoDoc, extra); }
  try {
    let n;
    const lbPrevia = (extra.lineaBase || []).length ? { linea_base: extra.lineaBase } : {};
    try { n = await api('POST', `/proyectos/${p.proyecto_id}/profesionales`, { ...datos, ...lbPrevia }); } catch (err) {
      // la línea base tiene actividades de este profesional: el registro se completa solo si se le asignan
      if (!(err.estado === 409 && err.datos && err.datos.requiereLineaBase)) throw err;
      const elegidas = await elegirLineaBaseAlRegistrar(datos.nombres, err.datos.actividades || []);
      if (!elegidas) { aviso('El profesional no se registró: asígnele sus actividades de la línea base para completar su registro', 'error'); return registrarProfesional(p, datos, archivoDoc, extra); }
      n = await api('POST', `/proyectos/${p.proyecto_id}/profesionales`, { ...datos, linea_base: elegidas });
    }
    const pendientes = [];
    if (archivoOS) { try { await subirPdf(n.contrato.contrato_id, 'documento', archivoOS); } catch (e) { pendientes.push(`Orden de Servicio (${e.message})`); } }
    if (archivoTDR) { try { await subirPdf(n.contrato.contrato_id, 'tdr', archivoTDR); } catch (e) { pendientes.push(`Términos de Referencia (${e.message})`); } }
    // la adenda leída queda como documento de la adenda registrada; sin adenda (o si era el contrato), como documento del contrato
    if (archivoDoc) {
      try {
        if (n.adenda) {
          await subirPdfAdenda(n.adenda.adenda_id, archivoDoc, `Documento de la adenda adjuntado al registrar al profesional ${n.consultor.clave}`);
        } else await subirPdf(n.contrato.contrato_id, 'documento', archivoDoc);
      } catch (e) { pendientes.push(`${n.adenda ? 'adenda' : 'contrato'} (${e.message})`); }
    }
    aviso(`${n.consultor.nombres} registrado en ${p.codigo} con la clave ${n.consultor.clave}${n.linea_base_asignada ? ` y ${n.linea_base_asignada} actividad(es) de la línea base` : ''}`, 'exito');
    if (pendientes.length) aviso(`No se pudo adjuntar: ${pendientes.join('; ')}. Adjúntelo desde la lista de profesionales o desde Contratos y adendas.`, 'error');
    return { consultor_id: n.consultor.consultor_id, lbAsignada: !!n.linea_base_asignada };
  } catch (err) { fallo(err); return registrarProfesional(p, datos, archivoDoc, extra); }
}

/**
 * Paso obligatorio del registro en un proyecto con línea base: las actividades abiertas y sin asignar cuyo responsable
 * en el documento es el profesional. Se asignan en la misma operación del registro; sin ellas no se registra.
 * Devuelve [{ entregable_id, revision }] o null si el usuario vuelve al formulario.
 */
async function elegirLineaBaseAlRegistrar(nombres, actividades) {
  const filas = actividades.map((e) => `<tr><td><input type="checkbox" name="lb_${e.entregable_id}" checked aria-label="${esc(e.requerimiento_codigo || e.edt)}"></td>
    <td class="num">${esc(e.requerimiento_codigo || e.edt)}</td><td class="desc">${esc(e.nombre)}${e.requerimiento_nombre ? `<br><small class="mut2">${esc(e.requerimiento_nombre)}</small>` : ''}</td><td>${insigniaSit(sitDe(e), true)}</td><td>${esc(e.responsable || '—')}</td></tr>`).join('');
  for (;;) {
    const r = await modal({
      titulo: 'Actividades de la línea base del profesional', ancho: 900,
      contenido: `<p style="margin:0 0 6px">La línea base del proyecto tiene <b>${actividades.length}</b> actividad(es) cuyo responsable es <b>${esc(nombres)}</b>. Para completar su registro deben quedar asignadas: revise y desmarque solo las que no le correspondan.</p>
        <div class="tabla-env" style="max-height:360px;overflow:auto"><table><thead><tr><th><span class="sr">Asignar</span></th><th>Código</th><th>Actividad de la línea base</th><th>Situación</th><th>Responsable (documento)</th></tr></thead><tbody>${filas}</tbody></table></div>`,
      botones: [{ texto: 'Volver al formulario', valor: null }, { texto: 'Asignar y registrar', clase: 'prim', valor: 'ok' }],
    });
    if (r.valor !== 'ok') return null;
    const elegidas = actividades.filter((e) => r.datos[`lb_${e.entregable_id}`] === 1).map((e) => ({ entregable_id: e.entregable_id, revision: e.revision }));
    if (elegidas.length) return elegidas;
    aviso('Elija al menos una actividad: el registro se completa con la línea base del profesional', 'error');
  }
}

// ---------------------------------------------------------------- lista de proyectos (una ficha por proyecto, sin desplazamiento horizontal)
function cifraPeriodo(p) {
  // db/23: la fecha de registro es independiente del inicio (que puede registrarse después)
  const reg = p.fecha_registro ? ` · registrado el ${fecha(p.fecha_registro)}` : '';
  if (!p.fecha_inicio) return `<div class="pry-cifra doble"><span class="ov">Periodo${reg}</span><b>Inicio por registrar</b><small class="pry-alerta">Indique el inicio y el plazo con «Editar»</small></div>`;
  const plazo = plazoDe(p);
  if (!plazo || plazo < 1) return `<div class="pry-cifra doble"><span class="ov">Periodo${reg}</span><b>Desde el ${fecha(p.fecha_inicio)}</b><small class="pry-alerta">Falta el plazo para calcular el fin: indíquelo con «Editar»</small></div>`;
  const hoy = aDiaN(hoyCorte()); const ini = aDiaN(p.fecha_inicio); const fin = aDiaN(p.fecha_fin);
  const corrido = Math.min(plazo, Math.max(0, hoy - ini + 1)); const pct = Math.round((corrido * 100) / plazo);
  const terminado = ['CONCLUIDO', 'CERRADO', 'ANULADO'].includes(p.estado);
  const txt = terminado ? 'Proyecto terminado' : hoy < ini ? `Empieza en ${ini - hoy} día(s)` : hoy <= fin ? `Día ${corrido} de ${plazo} · quedan ${fin - hoy}` : `Plazo vencido hace ${hoy - fin} día(s)`;
  return `<div class="pry-cifra doble"><span class="ov">Periodo · ${plazo} días calendario${reg}</span><b>${fecha(p.fecha_inicio)} – ${fecha(p.fecha_fin)}</b>
    <div class="pry-tiempo${!terminado && hoy > fin ? ' vencido' : ''}" role="img" aria-label="Transcurrido el ${pct} % del plazo"><i style="width:${terminado ? 100 : pct}%"></i></div><small>${txt}</small></div>`;
}

function enlaceDocumento(d) {
  const nombre = d.tipo === 'TDR' ? 'TDR' : d.tipo === 'ADENDA' ? 'Adenda' : 'Orden de Servicio';
  if (d.oculto) return `<span class="pry-doc oculto" title="Documento confidencial: lo ven el Director OTI y el equipo del proyecto">${ICONOS.adendas} ${nombre} · confidencial</span>`;
  return `<a class="pry-doc" href="/api/documentos/${d.documento_id}/archivo" target="_blank" rel="noopener" title="${esc(d.nombre_original || nombre)}">${ICONOS.adendas} ${nombre}${d.version > 1 ? ` · v${d.version}` : ''}</a>`;
}

function fichaProyecto(p) {
  const soloLectura = estado.usuario?.rol === 'JEFE_PROYECTO' && !p.escribe;
  const admite = ['REGISTRADO', 'EN_EJECUCION'].includes(p.estado);
  // db/27: el proyecto individual admite un solo profesional (en Orden de Servicio, sus nuevas OS siguen permitidas)
  const lleno = p.conformacion === 'INDIVIDUAL' && p.profesionales > 0 && p.modalidad !== 'ORDEN_SERVICIO';
  const docs = p.documentos || [];
  const acciones = [
    p.con_profesionales ? `<button class="btn prim peq" data-ver="${p.proyecto_id}" type="button">${ICONOS.seguimiento} Ver seguimiento</button>` : '',
    puedeProyecto(p.proyecto_id) && p.con_profesionales ? `<button class="btn peq" data-prof="${p.proyecto_id}" type="button" ${!admite ? 'disabled title="El proyecto no admite nuevas contrataciones en su estado actual"' : lleno ? 'disabled title="Proyecto individual: ya tiene a su profesional"' : ''}>${p.modalidad === 'ORDEN_SERVICIO' ? 'Registrar Orden de Servicio' : 'Registrar profesional'}</button>` : '',
    `<button class="btn peq" data-equipo="${p.proyecto_id}" type="button">Equipo</button>`,
    `<button class="btn peq" data-exp="${p.proyecto_id}" type="button">Expediente</button>`,
    puede('ADMIN') ? `<button class="btn peq" data-editar="${p.proyecto_id}" type="button">${ICONOS.editar} Editar</button>` : '',
    puede('ADMIN') && !['CERRADO', 'ANULADO'].includes(p.estado) ? `<button class="btn peq fantasma pry-cerrar" data-cerrar="${p.proyecto_id}" type="button">Cerrar proyecto</button>` : '',
    puede('ADMIN') && p.estado !== 'CERRADO' && p.codigo !== 'GF2026' ? `<button class="btn peq fantasma pry-eliminar" data-eliminar="${p.proyecto_id}" type="button" title="Retira el proyecto registrado por error, de prueba o que no se ejecutará (no es el cierre)">Eliminar proyecto</button>` : '',
  ].filter(Boolean).join('');
  const sinEquipo = !(p.equipo || []).length;
  return `<article class="pry" data-id="${p.proyecto_id}" aria-labelledby="pry-nom-${p.proyecto_id}">
    <header class="pry-cab">
      <div class="pry-chips"><span class="pry-cod">${esc(p.codigo)}</span>${chipEstado(p.estado)}<span class="ins ins-none">${esc(NOMBRE_MODALIDAD[p.modalidad] || p.modalidad || '—')}</span>${p.es_atipico ? '<span class="ins ins-warn">Caso atípico</span>' : ''}${p.con_profesionales ? `<span class="ins ins-none">${p.conformacion === 'INDIVIDUAL' ? 'Individual' : 'Grupal'}</span>` : ''}${soloLectura ? '<span class="ins ins-none" title="No integra el equipo de este proyecto: puede consultarlo, no modificarlo">Solo lectura</span>' : ''}</div>
      <h2 class="pry-nom" id="pry-nom-${p.proyecto_id}">${esc(p.nombre)}</h2>
      <p class="pry-sub">${[p.area_tecnica, p.unidad_usuaria].filter(Boolean).map(esc).join(' · ') || 'Sin gestión ni unidad usuaria registradas'}</p>
      <div class="acciones pry-acc">${acciones}</div>
    </header>
    <div class="pry-cifras">
      ${cifraPeriodo(p)}
      <div class="pry-cifra"><span class="ov">Profesionales activos</span><b>${p.activos} <span class="de">de ${p.profesionales}</span></b><small>${p.profesionales ? 'Registrados en el proyecto' : 'Aún no hay profesionales'}</small></div>
      <div class="pry-cifra"><span class="ov">Planes aprobados</span><b>${p.planes_aprobados} <span class="de">de ${p.profesionales}</span></b><small>El seguimiento arranca con el plan aprobado</small></div>
      <div class="pry-cifra"><span class="ov">Jefe de proyecto responsable</span><b class="${p.responsable ? '' : 'pry-alerta'}">${esc(p.responsable || 'Sin responsable')}</b><small>${p.responsable ? `${(p.equipo || []).length} integrante(s) en el equipo` : 'Asígnelo con «Equipo»'}</small></div>
    </div>
    <div class="pry-cuerpo">
      <div class="pry-texto">
        <section><span class="ov">Objetivo</span><p>${p.objetivo ? esc(p.objetivo) : '<span class="mut">Sin objetivo registrado</span>'}</p></section>
        <section><span class="ov">Descripción</span><p class="pry-desc recortada">${p.descripcion ? esc(p.descripcion) : '<span class="mut">Sin descripción registrada</span>'}</p><button class="pry-mas" type="button" hidden>Ver más</button></section>
        ${p.es_atipico ? `<section><span class="ov">Motivo del caso atípico</span><p>${esc(p.motivo_atipico || '—')}</p></section>` : ''}
        ${p.estado === 'CERRADO' ? `<section><span class="ov">Cierre${p.fecha_cierre ? ` del ${fecha(p.fecha_cierre)}` : ''} · lecciones aprendidas</span><p style="white-space:pre-wrap">${esc(p.lecciones_aprendidas || '—')}</p><button class="btn peq" type="button" data-informe="${p.proyecto_id}">Ver informe de cierre</button></section>` : ''}
      </div>
      <dl class="pry-ficha">
        <div><dt>Documentos</dt><dd>${docs.length ? docs.map(enlaceDocumento).join('') : `<span class="mut">${p.modalidad === 'ORDEN_SERVICIO' ? 'Sin Orden de Servicio ni TDR: adjúntelos con «Editar»' : 'Sin documentos del proyecto'}</span>`}</dd></div>
        <div><dt>Unidad usuaria</dt><dd>${esc(p.unidad_usuaria || '—')}</dd></div>
        <div><dt>Financiador</dt><dd>${esc(p.financiador || '—')}</dd></div>
        <div><dt>Gestión del proyecto</dt><dd>${esc(p.area_tecnica || '—')}</dd></div>
        <div><dt>Equipo del proyecto</dt><dd>${sinEquipo ? '<span class="pry-alerta">Sin equipo: solo el Director OTI puede modificar este proyecto</span>' : p.equipo.map((m) => `<span class="ins ${m.es_responsable ? 'ins-ok' : 'ins-none'}">${m.es_responsable ? '✓ ' : ''}${esc(m.nombre)}</span>`).join('')}</dd></div>
        <div><dt>Características</dt><dd>${caracteristicas(p).map((x) => `<span class="ins ins-none">${esc(x)}</span>`).join('')}</dd></div>
      </dl>
    </div>
  </article>`;
}

export async function vistaProyectos(el) {
  const pintar = async () => {
    const lista = await cargarProyectos();
    pintarSelectorProyecto();
    titulo('Proyectos', lista.length ? `${lista.length} proyecto${lista.length === 1 ? '' : 's'} registrado${lista.length === 1 ? '' : 's'} · documentos, periodo, equipo y profesionales de cada uno` : 'Proyecto continuo (con línea base) o inmediato (con su Orden de Servicio y sus TDR)');
    accionesCabecera(puede('ADMIN') ? `<button class="btn prim" id="b-nuevo-proy" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg> Registrar proyecto</button>` : '');
    el.innerHTML = lista.length ? `<div class="pry-lista">${lista.map(fichaProyecto).join('')}</div>`
      : `<div class="tarjeta pry-vacio">${ICONOS.adendas}<h2>Aún no hay proyectos</h2><p class="mut">Al registrarlo elija el tipo: <b>continuo</b>, si continúa uno anterior (con sus datos y su línea base), o <b>inmediato</b> (con su Orden de Servicio y sus Términos de Referencia). En ambos casos el asistente lee los documentos y propone lo que encuentra.</p>
        ${puede('ADMIN') ? '<button class="btn prim" type="button" data-nuevo>Registrar el primer proyecto</button>' : '<p class="mut2">Los proyectos los registra el Director OTI.</p>'}</div>`;
    // «Ver más» solo cuando la descripción no cabe en cinco líneas
    el.querySelectorAll('.pry-desc').forEach((d) => {
      const b = d.parentElement.querySelector('.pry-mas');
      if (d.scrollHeight > d.clientHeight + 2) { b.hidden = false; b.onclick = () => { const r = d.classList.toggle('recortada'); b.textContent = r ? 'Ver más' : 'Ver menos'; }; }
    });
    const buscar = (id) => lista.find((p) => p.proyecto_id === Number(id));
    // Al registrar se pregunta el tipo: PROYECTO CONTINUO (con línea base; proyecto-continuo.js) o PROYECTO INMEDIATO (el de siempre)
    const nuevo = async () => {
      const tipo = await elegirTipoProyecto();
      if (!tipo) return;
      const n = await (tipo === 'CONTINUO' ? registrarProyectoContinuo() : registrarProyecto(null));
      if (!n) return;
      await pintar();
      if ((n.__profesionales || []).length) await registrarProfesionalesDelRegistro(n.proyecto_id, n.__profesionales);
      else if (n.conformacion === 'INDIVIDUAL' && n.con_profesionales) await registrarSuProfesional(n.proyecto_id);
    };
    // proyecto continuo: los profesionales del paso 2 se registran ahora, uno por uno, con lo leído de sus documentos; al
    // registrarlo se le asigna lo que el asistente (o el Director) le asignó de la línea base que tomó el proyecto
    const registrarProfesionalesDelRegistro = async (id, profs) => {
      const p = ((await cargarProyectos()) || []).find((x) => x.proyecto_id === Number(id));
      if (!p) return;
      const os = p.modalidad === 'ORDEN_SERVICIO';
      let copias = [];
      try { copias = await api('GET', `/linea-base?proyecto_id=${id}`); } catch { copias = []; }
      for (const [i, pf] of profs.entries()) {
        const leido = pf.leido || {};
        const nombre = leido.nombres || pf.nombres;
        const mias = copias.filter((c) => (pf.entregables || []).includes(Number(c.origen_entregable_id)) && (c.situacion_lb || c.estado) !== 'CONCLUIDO');
        const r0 = await modal({ titulo: `${p.codigo} · registrar ${profs.length > 1 ? `al profesional ${i + 1} de ${profs.length}` : 'al profesional'}`,
          contenido: `<p style="margin:0"><b>${esc(nombre)}</b>${pf.perfil ? ` · ${esc(pf.perfil)}` : ''}</p><p class="mut2">Se abre «${os ? 'Registrar Orden de Servicio' : 'Registrar profesional'}» con lo leído de ${(pf.archivos || []).length ? `sus ${(pf.archivos || []).length} documento(s)` : 'sus datos'}${mias.length ? ` y, al registrarlo, se le asignan ${mias.length} actividad(es) de la línea base` : ''}. Revise y complete lo que falte.</p>`,
          botones: [{ texto: 'Después', valor: null }, { texto: 'Continuar', clase: 'prim', valor: 'ok' }] });
        if (r0.valor !== 'ok') continue;
        const docs = (t) => (pf.archivos || []).filter((a) => a.tipo === t).map((a) => a.file);
        const doc = (t) => docs(t).slice(-1)[0] || null;
        let hecho = null;
        let clave = leido.clave || null;
        if (!clave && nombre) { try { clave = (await api('POST', '/profesionales/sugerir-clave', { nombres: nombre })).clave || null; } catch { /* se escribe a mano */ } }
        if (os) {
          const docsProy = (p.documentos || []).filter((d) => !d.oculto);
          const archivos = { ORDEN_SERVICIO: doc('ORDEN_SERVICIO'), TDR: doc('TDR') };
          const st = { docsProy, archivos, subidos: {}, usar: { ORDEN_SERVICIO: !archivos.ORDEN_SERVICIO && docsProy.some((d) => d.tipo === 'ORDEN_SERVICIO'), TDR: !archivos.TDR && docsProy.some((d) => d.tipo === 'TDR') } };
          hecho = await registrarOrdenServicio(p, null, { nombres: nombre, clave, perfil: pf.perfil || leido.perfil, numero: leido.numero_os, expediente: leido.expediente, titulo_tdr: leido.titulo_tdr, monto: leido.monto, plazo_dias: leido.plazo_dias,
            entregables: (leido.entregables || []).map((e) => ({ nombre: e.nombre, plazo_dias: e.plazo_dias ?? '', porcentaje_pago: e.porcentaje_pago ?? '' })) }, st);
        } else {
          const ad = leido.adenda || {};
          // la adenda vigente si se adjuntó; si no, el contrato
          const deAdenda = ad.numero ? (pf.archivos || []).find((a) => a.tipo === 'ADENDA' && new RegExp(`0*${ad.numero}\\b`).test(a.file.name)) : null;
          hecho = await registrarProfesional(p, { nombres: nombre, perfil: pf.perfil || leido.perfil, contrato_numero: leido.numero_contrato || leido.numero_os, adenda_numero: ad.numero, adenda_inicio: ad.fecha_inicio, adenda_fin: ad.fecha_fin, adenda_plazo_dias: ad.plazo_dias },
            (deAdenda && deAdenda.file) || doc('ADENDA') || doc('CONTRATO'), { lineaBase: mias.filter((c) => c.consultor_id === null || c.consultor_id === undefined).map((c) => c.entregable_id), adjuntos: { ORDEN_SERVICIO: doc('ORDEN_SERVICIO'), TDR: doc('TDR') } });
        }
        if (!hecho || !hecho.consultor_id || !mias.length) continue;
        // lo que se le asignó y sigue libre (en la modalidad Orden de Servicio se asigna aquí)
        try {
          const ahora = await api('GET', `/linea-base?proyecto_id=${id}`);
          const libres = ahora.filter((c) => mias.some((m) => m.entregable_id === c.entregable_id) && (c.consultor_id === null || c.consultor_id === undefined));
          if (libres.length) {
            await api('POST', `/proyectos/${id}/linea-base/asignar`, { consultor_id: hecho.consultor_id, entregables: libres.map((c) => ({ entregable_id: c.entregable_id, revision: c.revision })) });
            aviso(`${libres.length} actividad(es) de la línea base asignadas a ${nombre}`, 'exito');
          }
        } catch (e) { fallo(e); }
      }
      pintar();
    };
    // proyecto individual: se ofrece registrar a su profesional en seguida (Orden de Servicio o contrato y adenda)
    const registrarSuProfesional = async (id) => {
      const p = buscar(id) || ((await cargarProyectos()) || []).find((x) => x.proyecto_id === Number(id));
      if (!p) return;
      const r = await modal({ titulo: `${p.codigo} · proyecto individual`, contenido: `<p style="margin:0">El proyecto es <b>individual</b>: lo desarrolla un solo profesional. ¿Lo registra ahora?</p><p class="mut2">También puede hacerlo después con «${p.modalidad === 'ORDEN_SERVICIO' ? 'Registrar Orden de Servicio' : 'Registrar profesional'}» en la ficha del proyecto.</p>`,
        botones: [{ texto: 'Después', valor: null }, { texto: p.modalidad === 'ORDEN_SERVICIO' ? 'Registrar su Orden de Servicio' : 'Registrar su profesional', clase: 'prim', valor: 'ok' }] });
      if (r.valor !== 'ok') return;
      const hecho = await (p.modalidad === 'ORDEN_SERVICIO' ? registrarOrdenServicio(p) : registrarProfesional(p));
      if (hecho) { if (!hecho.lbAsignada) await ofrecerAsignacion(p); pintar(); }
    };
    const bNuevo = document.getElementById('b-nuevo-proy'); if (bNuevo) bNuevo.onclick = nuevo;
    el.querySelectorAll('[data-nuevo]').forEach((b) => { b.onclick = nuevo; });
    el.querySelectorAll('[data-editar]').forEach((b) => { b.onclick = async () => { if (await registrarProyecto(buscar(b.dataset.editar))) pintar(); }; });
    el.querySelectorAll('[data-equipo]').forEach((b) => { b.onclick = () => editarEquipo(Number(b.dataset.equipo), pintar).then(pintar).catch(fallo); });
    el.querySelectorAll('[data-cerrar]').forEach((b) => { b.onclick = async () => { if (await cerrarProyecto(Number(b.dataset.cerrar))) pintar(); }; });
    el.querySelectorAll('[data-eliminar]').forEach((b) => { b.onclick = async () => { if (await eliminarProyecto(Number(b.dataset.eliminar))) pintar(); }; });
    el.querySelectorAll('[data-informe]').forEach((b) => {
      b.onclick = async () => {
        try { const ev = await api('GET', `/proyectos/${b.dataset.informe}/cierre`); if (ev.informe) window.open(`/api/documentos/${ev.informe.documento_id}/archivo`, '_blank', 'noopener'); else aviso('El proyecto no tiene informe de cierre registrado', 'error'); } catch (err) { fallo(err); }
      };
    });
    el.querySelectorAll('[data-prof]').forEach((b) => {
      b.onclick = async () => {
        const p = buscar(b.dataset.prof);
        const hecho = await (p.modalidad === 'ORDEN_SERVICIO' ? registrarOrdenServicio(p) : registrarProfesional(p));
        if (hecho) { if (!hecho.lbAsignada) await ofrecerAsignacion(p); pintar(); }
      };
    });
    const ir = (id, hash) => { fijarProyecto(id); pintarSelectorProyecto(); location.hash = hash; };
    el.querySelectorAll('[data-ver]').forEach((b) => { b.onclick = () => ir(b.dataset.ver, '#/seguimiento'); });
    el.querySelectorAll('[data-exp]').forEach((b) => { b.onclick = () => ir(b.dataset.exp, '#/expediente'); });
  };
  await pintar();
}

/** Cierre formal (P9): muestra los requisitos y, si se cumplen, pide el informe de cierre y las lecciones aprendidas. */
async function cerrarProyecto(id) {
  let ev;
  try { ev = await api('GET', `/proyectos/${id}/cierre`); } catch (err) { fallo(err); return false; }
  const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  const r = await modal({
    titulo: `Cerrar el proyecto ${ev.proyecto.codigo}`, ancho: 720,
    contenido: `<p class="mut" style="margin:0">${esc(ev.proyecto.nombre)}. El cierre deja el proyecto como terminado: ya no recibe Órdenes de Servicio, partes ni cambios.</p>
      <table><thead><tr><th>Requisito</th><th>Situación</th></tr></thead><tbody>${ev.requisitos.map((q) => `<tr><td>${q.cumple ? '✔' : '✘'} ${esc(q.texto)}</td><td class="mut2">${esc(q.detalle)}</td></tr>`).join('')}</tbody></table>
      ${ev.puede_cerrar ? `<div class="form">
        <div class="campo"><label>Fecha de cierre</label><input type="date" name="fecha_cierre" value="${hoy}" max="${hoy}"></div>
        <div class="campo ancho"><label>Informe de cierre (PDF) — obligatorio</label><input type="file" name="__informe" accept="application/pdf,.pdf"></div>
        <div class="campo ancho"><label>Lecciones aprendidas</label><textarea name="lecciones_aprendidas" maxlength="2000" placeholder="Qué funcionó, qué no y qué conviene repetir o evitar en el próximo proyecto"></textarea></div></div>`
        : '<p class="mut2" style="margin:0">Complete los requisitos pendientes para poder cerrar el proyecto.</p>'}`,
    botones: ev.puede_cerrar ? [{ texto: 'Cancelar', valor: null }, { texto: 'Cerrar el proyecto', clase: 'prim', valor: 'ok' }] : [{ texto: 'Cerrar', valor: null }],
  });
  if (r.valor !== 'ok') return false;
  try {
    const archivo = r.form.elements.__informe.files[0];
    if (!archivo) throw new Error('Adjunte el informe de cierre (PDF)');
    const sub = await fetch('/api/documentos/temporales', { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
    const t = await sub.json().catch(() => ({}));
    if (!sub.ok) throw new Error(`Informe de cierre: ${t.error || `Error ${sub.status}`}`);
    await api('POST', `/proyectos/${id}/cierre`, { informe: t.token, lecciones_aprendidas: r.datos.lecciones_aprendidas, fecha_cierre: r.datos.fecha_cierre, revision: ev.proyecto.revision });
    aviso(`Proyecto ${ev.proyecto.codigo} cerrado`, 'exito');
    await cargarProyectos(); pintarSelectorProyecto();
    return true;
  } catch (err) { fallo(err); return false; }
}

/**
 * Eliminación del proyecto (no es el cierre): baja lógica de un proyecto registrado por error, de prueba o que no se
 * ejecutará. Muestra lo que sale con él, advierte el trabajo ya registrado y pide el motivo y el código del proyecto.
 */
async function eliminarProyecto(id) {
  let ev;
  try { ev = await api('GET', `/proyectos/${id}/eliminacion`); } catch (err) { fallo(err); return false; }
  const p = ev.proyecto;
  const i = ev.impacto;
  const fila = (n, t) => (n ? `<li><b>${n}</b> ${t}</li>` : '');
  const lista = [fila(i.profesionales, 'profesional(es) (sus cuentas de acceso: ' + i.cuentas + ' se desactivan)'), fila(i.contrataciones, 'Orden(es) de Servicio o contrato(s)'), fila(i.adendas, 'periodo(s) o adenda(s)'),
    fila(i.planes, 'plan(es) de trabajo'), fila(i.actividades, 'actividad(es)'), fila(i.entregables, 'entregable(s)'), fila(i.linea_base, 'actividad(es) de su línea base'), fila(i.equipo, 'integrante(s) de su equipo')].join('');
  if (!ev.puede_eliminar) {
    await modal({ titulo: `Eliminar el proyecto ${p.codigo}`, contenido: `<p style="margin:0">${esc(p.nombre)}</p><div class="alerta"><span class="badge b-rojo">No se elimina</span><div class="d">${ev.impedimentos.map(esc).join('<br>')}</div></div>`, botones: [{ texto: 'Cerrar', valor: null }] });
    return false;
  }
  const r = await modal({
    titulo: `Eliminar el proyecto ${p.codigo}`, ancho: 680,
    contenido: `<p style="margin:0"><b>${esc(p.nombre)}</b></p>
      <p class="mut" style="margin:6px 0 0">Eliminar <b>no es cerrar</b>: el cierre deja constancia de un proyecto terminado; la eliminación retira un proyecto registrado por error, de prueba o que no se ejecutará. Deja de verse en el tablero, en el menú y en las listas, y su código no se vuelve a usar. Nada se borra de la base: queda en la bitácora y sus documentos se conservan en el almacén.</p>
      <p style="margin:10px 0 4px">Sale con el proyecto:</p>
      ${lista ? `<ul style="margin:0 0 0 18px">${lista}</ul>` : '<p class="mut2" style="margin:0">Nada más: el proyecto no tiene profesionales ni planes registrados.</p>'}
      ${ev.trabajo.length ? `<div class="alerta" style="margin-top:10px"><span class="badge b-ambar">Atención</span><div class="d"><b>El proyecto tiene trabajo registrado:</b> ${ev.trabajo.map(esc).join(', ')}. Si ese trabajo es real, corresponde cerrar el proyecto, no eliminarlo.</div></div>
        <label class="caja-car" style="margin-top:8px"><input type="checkbox" name="confirmar_trabajo"><span><b>Entiendo y deseo eliminarlo de todos modos</b><small>El trabajo registrado deja de verse junto con el proyecto</small></span></label>` : ''}
      <div class="form" style="margin-top:10px">
        <div class="campo ancho"><label>Motivo de la eliminación</label><textarea name="motivo" maxlength="500" placeholder="Por ejemplo: proyecto registrado por error; se registró de nuevo como PRY-…"></textarea></div>
        <div class="campo ancho"><label>Para confirmar, escriba el código del proyecto: <b>${esc(p.codigo)}</b></label><input name="confirmar_codigo" autocomplete="off" spellcheck="false"></div>
      </div>`,
    botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Eliminar el proyecto', clase: 'peligro', valor: 'ok' }],
  });
  if (r.valor !== 'ok') return false;
  try {
    const x = await api('POST', `/proyectos/${id}/eliminar`, { motivo: r.datos.motivo, confirmar_codigo: r.datos.confirmar_codigo, confirmar_trabajo: !!r.datos.confirmar_trabajo, revision: p.revision });
    aviso(`Proyecto ${x.codigo} eliminado${x.profesionales ? ` con sus ${x.profesionales} profesional(es)` : ''}`, 'exito');
    if (estado.proyecto_id === Number(id)) fijarProyecto(null);
    await cargarProyectos(); pintarSelectorProyecto();
    return true;
  } catch (err) { fallo(err); return false; }
}

/**
 * Equipo del proyecto (db/15): Jefes de Proyecto del Equipo de Desarrollo que registran y supervisan el proyecto.
 * Todos lo consultan; solo el Director OTI agrega, quita o cambia al responsable (el servidor lo vuelve a validar).
 * `alCambiar` repinta la ficha de atrás tras cada cambio, para que no quede «Sin responsable» con la ventana abierta.
 */
async function editarEquipo(id, alCambiar = null) {
  const p = (estado.proyectos || []).find((x) => x.proyecto_id === Number(id)) || { codigo: '' };
  for (;;) {
    const miembros = await api('GET', `/proyectos/${id}/equipo`);
    const admin = puede('ADMIN');
    const usuarios = admin ? (await api('GET', '/usuarios')).filter((u) => u.activo && u.rol === 'JEFE_PROYECTO' && !miembros.some((m) => m.usuario_id === u.usuario_id)) : [];
    const filas = miembros.map((m) => `<tr>
        ${admin ? `<td><input type="radio" name="miembro_id" value="${m.miembro_id}" aria-label="Elegir a ${esc(m.nombre)}"></td>` : ''}
        <td><b>${esc(m.nombre)}</b>${m.correo ? `<br><span class="mut2">${esc(m.correo)}</span>` : ''}${m.cuenta_activa ? '' : ' <span class="badge b-gris">Cuenta desactivada</span>'}</td>
        <td>${m.es_responsable ? '<span class="badge b-verde">Responsable</span>' : '<span class="badge b-gris">Miembro</span>'}</td>
        <td class="num">${fecha(m.desde)}</td></tr>`).join('');
    const r = await modal({
      titulo: `Equipo del proyecto ${p.codigo}`, ancho: 720,
      contenido: `<p class="mut" style="margin:0">Los miembros del equipo registran los avances, los documentos y las aprobaciones de este proyecto. Los demás Jefes de Proyecto solo lo consultan; el Administrador puede modificar todos.</p>
        <table><thead><tr>${admin ? '<th></th>' : ''}<th>Jefe de Proyecto</th><th>Rol en el proyecto</th><th>Desde</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="${admin ? 4 : 3}" class="vacio">Sin equipo asignado: solo el Director OTI puede modificar este proyecto.</td></tr>`}</tbody></table>
        ${admin ? `<div class="form"><div class="campo ancho"><label>Agregar al equipo (cuentas con perfil Jefe de Proyecto)</label><select name="usuario_id"><option value="">— Seleccione —</option>${opciones(usuarios.map((u) => [u.usuario_id, `${u.nombre} · ${u.correo}`]))}</select>
          ${usuarios.length ? '' : '<small class="mut2">No hay otras cuentas activas con perfil Jefe de Proyecto. Créelas en Configuración.</small>'}</div>
          <label class="caja-car"><input type="checkbox" name="es_responsable"><span><b>Agregar como responsable</b><small>Reemplaza al responsable actual</small></span></label></div>` : ''}`,
      botones: admin
        ? [{ texto: 'Cerrar', valor: null }, { texto: 'Quitar del equipo', valor: 'quitar' }, { texto: 'Marcar como responsable', valor: 'responsable' }, { texto: 'Agregar', clase: 'prim', valor: 'agregar' }]
        : [{ texto: 'Cerrar', valor: null }],
    });
    if (!r.valor) return;
    try {
      // «Agregar» sin cuenta elegida pero con un integrante marcado y «Agregar como responsable»: lo que se quiere es
      // hacerlo responsable (ya está en el equipo)
      if (r.valor === 'agregar' && !r.datos.usuario_id && r.datos.miembro_id && r.datos.es_responsable) r.valor = 'responsable';
      if (r.valor === 'agregar') {
        if (!r.datos.usuario_id) {
          aviso(usuarios.length
            ? 'Para agregar, elija una cuenta en «Agregar al equipo». Para que un integrante actual sea el responsable, márquelo en la lista y pulse «Marcar como responsable».'
            : 'No hay otras cuentas de Jefe de Proyecto para agregar. Para que un integrante actual sea el responsable, márquelo en la lista y pulse «Marcar como responsable».', 'error');
          continue;
        }
        await api('POST', `/proyectos/${id}/equipo`, { usuario_id: Number(r.datos.usuario_id), es_responsable: !!r.datos.es_responsable });
        aviso('Integrante agregado al equipo', 'exito');
      } else {
        const m = miembros.find((x) => x.miembro_id === Number(r.datos.miembro_id));
        if (!m) { aviso('Elija en la lista al integrante del equipo', 'error'); continue; }
        if (r.valor === 'responsable') await api('PATCH', `/proyectos/${id}/equipo/${m.miembro_id}`, { es_responsable: 1, revision: m.revision });
        else await api('POST', `/proyectos/${id}/equipo/${m.miembro_id}/quitar`, { revision: m.revision });
        aviso(r.valor === 'responsable' ? `${m.nombre} es ahora el responsable del proyecto` : `${m.nombre} salió del equipo`, 'exito');
      }
      if (alCambiar) await alCambiar().catch(() => {});
    } catch (e) { fallo(e); }
  }
}
