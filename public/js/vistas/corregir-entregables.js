// Corregir los entregables de una Orden de Servicio cuando no coinciden con el TDR (OS registrada o en ejecución).
// Las fechas oficiales las calcula y valida el servidor (vista previa antes de guardar); aquí solo se vinculan el plazo
// y la fecha límite para que quien corrige pueda escribir cualquiera de los dos.
import { api, esc, ff, modal, aviso, fallo } from '../util.js';
import { efectoAjuste } from './formulacion.js';

const sumar = (f, n) => { const d = new Date(`${f}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dias = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const ESTADO = { PENDIENTE: 'Pendiente', PRESENTADO: 'Presentado', EN_REVISION: 'En revisión', OBSERVADO: 'Observado', SUBSANADO: 'Subsanado', CONFORME: 'Conforme' };
const TIPO = { PLAZO: 'Cambia el plazo', DATOS: 'Cambia el nombre o el % de pago', NUEVO: 'Entregable nuevo', QUITADO: 'Se quita', PLAZO_OS: 'Plazo total de la Orden de Servicio' };

const celda = (f, i, notif, marcas) => {
  const marca = (c) => (marcas && marcas[i] && marcas[i].includes(c) ? ' corr-cambia' : '');
  const bloq = f.bloqueado ? 'disabled' : '';
  return `<tr data-fila="${i}" data-id="${f.id || ''}" data-estado="${esc(f.estado || 'PENDIENTE')}" data-bloqueado="${f.bloqueado ? 1 : 0}" class="${f.bloqueado ? 'corr-bloqueada' : ''}">
    <td class="num">${f.numero}</td>
    <td><input name="n_${i}" maxlength="300" value="${esc(f.nombre)}" class="${marca('nombre').trim()}" ${bloq} aria-label="Nombre del entregable ${f.numero}">
      ${f.cita ? `<small class="mut2" style="display:block">TDR: «${esc(f.cita)}»</small>` : ''}</td>
    <td><input name="p_${i}" type="number" min="1" value="${esc(f.plazo ?? '')}" style="width:6.5em" class="${marca('plazo').trim()}" ${bloq} aria-label="Plazo del entregable ${f.numero} en días"></td>
    ${notif ? `<td><input name="f_${i}" type="date" value="${esc(f.fecha || '')}" class="${marca('plazo').trim()}" ${bloq} aria-label="Fecha límite del entregable ${f.numero}"></td>` : ''}
    <td><input name="g_${i}" type="number" min="0" max="100" step="0.01" value="${esc(f.pct ?? '')}" style="width:5.5em" class="${marca('pago').trim()}" ${bloq} aria-label="Porcentaje de pago del entregable ${f.numero}"></td>
    <td>${f.estado && f.estado !== 'PENDIENTE' ? `<span class="badge b-gris" title="Ya no se modifica">🔒 ${esc(ESTADO[f.estado] || f.estado)}</span>` : '<span class="badge b-verde">Pendiente</span>'}</td>
    <td>${f.bloqueado ? '' : `<button type="button" class="btn peq" data-quitar="${i}">Quitar</button>`}</td></tr>`;
};

function contenido(est, k) {
  const notif = k.fecha_notificacion;
  return `<p class="mut" style="margin:0">${notif ? `La fecha límite de cada entregable es la <b>fecha de notificación (${ff(notif)}) más su plazo en días calendario</b>.` : 'La Orden de Servicio aún no se notificó: los plazos se cuentan desde la notificación.'} Corrija lo que difiera del TDR; escriba el plazo o la fecha límite, el otro se calcula. Los entregables ya presentados, observados o con conformidad no se modifican.</p>
    ${est.errores.length ? `<div class="alerta"><span class="badge b-rojo">Revise</span>${est.errores.map((x) => `<div class="d">${esc(x)}</div>`).join('')}</div>` : ''}
    ${est.cotejo ? resumenCotejo(est.cotejo) : ''}
    <div class="tabla-env"><table class="corr-tabla"><thead><tr><th>N.°</th><th>Entregable (producto del TDR)</th><th>Plazo (días)</th>${notif ? '<th>Fecha límite</th>' : ''}<th>% de pago</th><th>Estado</th><th></th></tr></thead>
      <tbody id="corr-filas">${est.filas.map((f, i) => celda(f, i, notif, est.marcas)).join('')}</tbody></table></div>
    <div style="margin:6px 0"><button type="button" class="btn peq" id="corr-mas">Agregar entregable al final</button></div>
    <div class="form">
      <div class="campo"><label>Plazo total de la Orden de Servicio (días)</label><input type="number" name="plazo_os" min="1" value="${esc(est.plazoOS)}" class="${est.marcas && est.marcas.os ? 'corr-cambia' : ''}"><small class="mut2" id="corr-fin"></small></div>
      <div class="campo"><label>Numeral o cláusula del TDR que lo sustenta</label><input name="sustento" maxlength="200" value="${esc(est.sustento)}" placeholder="Ej.: numeral 8, «Entregables y plazos»"></div>
      <div class="campo ancho"><label>Motivo de la corrección (queda en la bitácora)</label><textarea name="motivo" maxlength="600" placeholder="Ej.: Al registrar la OS se tomaron plazos que no corresponden al TDR (los entregables vencen a los 20, 50, 80, 110 y 140 días).">${esc(est.motivo)}</textarea></div></div>`;
}

function resumenCotejo(c) {
  const dif = c.filas.filter((f) => f.difiere.length);
  return `<div class="alerta"><span class="badge ${c.hay_diferencias ? 'b-ambar' : 'b-verde'}">Cotejo con el TDR</span>
    <div class="t">${esc(c.documento)}</div>
    <div class="d">${c.hay_diferencias ? `Se encontraron diferencias en ${dif.length} entregable(s)${c.plazo_dias_tdr && c.plazo_dias_tdr !== c.plazo_dias_os ? ` y en el plazo total (TDR: ${c.plazo_dias_tdr} días; registrado: ${c.plazo_dias_os})` : ''}. Los valores del TDR se cargaron abajo, resaltados: revíselos antes de guardar.` : 'Los plazos y porcentajes registrados coinciden con el TDR.'}</div>
    ${(c.advertencias || []).map((x) => `<div class="d" style="color:var(--ambar)">▲ ${esc(x)}</div>`).join('')}
    ${dif.filter((f) => f.difiere.includes('no_figura_en_tdr')).map((f) => `<div class="d" style="color:var(--ambar)">▲ El entregable ${f.numero} no figura en el TDR: quítelo si corresponde.</div>`).join('')}</div>`;
}

/** Lee el estado actual del formulario (filas, plazo total, sustento y motivo). */
function leer(form, notif, previo) {
  const filas = [...form.querySelectorAll('tr[data-fila]')].map((tr, idx) => {
    const i = tr.dataset.fila;
    const p = form.elements[`p_${i}`].value;
    const base = previo.find((x) => String(x.id || '') === tr.dataset.id && tr.dataset.id) || {};
    return { id: tr.dataset.id ? Number(tr.dataset.id) : null, numero: idx + 1, nombre: form.elements[`n_${i}`].value.trim(), plazo: p, fecha: notif && form.elements[`f_${i}`] ? form.elements[`f_${i}`].value : '', pct: form.elements[`g_${i}`].value, estado: tr.dataset.estado, bloqueado: tr.dataset.bloqueado === '1', cita: base.cita || null };
  });
  return { filas, plazoOS: form.elements.plazo_os.value, sustento: form.elements.sustento.value.trim(), motivo: form.elements.motivo.value.trim() };
}

const aEnvio = (est) => ({
  plazo_dias: est.plazoOS === '' ? undefined : Number(est.plazoOS),
  entregables: est.filas.map((f) => ({ entregable_servicio_id: f.id || undefined, nombre: f.nombre, plazo_dias: f.plazo === '' ? undefined : Number(f.plazo), porcentaje_pago: f.pct === '' ? null : Number(f.pct) })),
});

/** Carga en las filas lo que dice el TDR (solo los pendientes) y marca lo que cambió. */
function aplicarCotejo(est, c) {
  const marcas = {};
  const filas = est.filas.map((f) => ({ ...f }));
  for (const x of c.filas) {
    const i = filas.findIndex((f) => f.id && x.registrado && f.id === x.registrado.entregable_servicio_id);
    if (i >= 0) {
      const f = filas[i];
      if (x.tdr && x.tdr.plazo_texto) f.cita = x.tdr.plazo_texto;
      if (f.bloqueado || !x.tdr) continue;
      marcas[i] = [];
      if (x.tdr.plazo_dias && Number(x.tdr.plazo_dias) !== Number(f.plazo)) { f.plazo = x.tdr.plazo_dias; marcas[i].push('plazo'); }
      if (x.tdr.porcentaje_pago !== null && x.tdr.porcentaje_pago !== undefined && Number(x.tdr.porcentaje_pago) !== Number(f.pct)) { f.pct = x.tdr.porcentaje_pago; marcas[i].push('pago'); }
    } else if (!x.registrado && x.tdr && x.tdr.plazo_dias) {
      filas.push({ id: null, numero: filas.length + 1, nombre: x.tdr.nombre, plazo: x.tdr.plazo_dias, fecha: '', pct: x.tdr.porcentaje_pago ?? '', estado: 'PENDIENTE', bloqueado: false, cita: x.tdr.plazo_texto || null });
      marcas[filas.length - 1] = ['plazo', 'pago', 'nombre'];
    }
  }
  let plazoOS = est.plazoOS;
  if (c.plazo_dias_tdr && Number(c.plazo_dias_tdr) !== Number(est.plazoOS)) { plazoOS = c.plazo_dias_tdr; marcas.os = true; }
  return { ...est, filas, plazoOS, marcas };
}

/** Rellena la fecha límite que corresponde a cada plazo (la ventana se acaba de abrir o las filas cambiaron). */
function sincronizar(form, notif) {
  const cuerpo = form.querySelector('#corr-filas');
  const fin = form.querySelector('#corr-fin');
  const pintarFin = () => { if (fin && notif && form.elements.plazo_os.value) fin.textContent = `Fin del servicio: ${ff(sumar(notif, Number(form.elements.plazo_os.value)))}`; };
  cuerpo.querySelectorAll('tr[data-fila]').forEach((tr) => {
    const i = tr.dataset.fila;
    const p = form.elements[`p_${i}`]; const f = form.elements[`f_${i}`];
    if (notif && f && p.value && !f.value) f.value = sumar(notif, Number(p.value));
  });
  pintarFin();
  if (cuerpo.dataset.enlazado) return;
  cuerpo.dataset.enlazado = '1';
  cuerpo.addEventListener('input', (ev) => {
    const el = ev.target; const tr = el.closest('tr[data-fila]');
    if (!notif || !tr) return;
    const i = tr.dataset.fila;
    if (el.name === `p_${i}` && el.value) form.elements[`f_${i}`].value = sumar(notif, Number(el.value));
    if (el.name === `f_${i}` && el.value) form.elements[`p_${i}`].value = dias(notif, el.value);
  });
  form.elements.plazo_os.addEventListener('input', pintarFin);
  cuerpo.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-quitar]'); if (!b) return;
    b.closest('tr').remove();
    cuerpo.querySelectorAll('tr[data-fila]').forEach((tr, idx) => { tr.querySelector('td').textContent = idx + 1; });
  });
  form.querySelector('#corr-mas').onclick = () => {
    const n = cuerpo.querySelectorAll('tr[data-fila]').length;
    const sig = Math.max(-1, ...[...cuerpo.querySelectorAll('tr[data-fila]')].map((tr) => Number(tr.dataset.fila))) + 1;
    cuerpo.insertAdjacentHTML('beforeend', celda({ id: null, numero: n + 1, nombre: '', plazo: '', fecha: '', pct: '', estado: 'PENDIENTE', bloqueado: false }, sig, notif, null));
  };
}

function confirmacion(vp, est) {
  return `<p class="mut" style="margin:0 0 8px">Se registrarán estos cambios. Las fechas límite, las alertas y los hitos del plan se recalculan.</p>
    ${vp.cambios.map((c) => {
      const a = c.antes; const d = c.despues;
      const linea = c.tipo === 'PLAZO_OS' ? `${a.plazo_dias} → <b>${d.plazo_dias}</b> días${d.fecha_fin ? ` · fin ${a.fecha_fin ? ff(a.fecha_fin) : '—'} → <b>${ff(d.fecha_fin)}</b>` : ''}`
        : c.tipo === 'QUITADO' ? `${esc(a.nombre)} (día ${a.plazo_dias})`
          : c.tipo === 'NUEVO' ? `${esc(d.nombre)}: día ${d.plazo_dias}${d.fecha_limite ? ` · <b>${ff(d.fecha_limite)}</b>` : ''}`
            : `${esc(d.nombre)}: día ${a.plazo_dias} → <b>${d.plazo_dias}</b>${d.fecha_limite ? ` · ${a.fecha_limite ? ff(a.fecha_limite) : '—'} → <b>${ff(d.fecha_limite)}</b>` : ''}${String(a.porcentaje_pago ?? '') !== String(d.porcentaje_pago ?? '') ? ` · pago ${a.porcentaje_pago ?? '—'} % → <b>${d.porcentaje_pago ?? '—'} %</b>` : ''}`;
      return `<div class="alerta"><span class="badge b-ambar">${esc(TIPO[c.tipo] || c.tipo)}${c.numero ? ` · entregable ${c.numero}` : ''}</span><div class="d">${linea}</div></div>`;
    }).join('')}
    ${(vp.advertencias || []).map((x) => `<div class="d" style="color:var(--ambar)">▲ ${esc(x)}</div>`).join('')}
    ${cronograma(vp.cronograma)}
    <div class="mut2" style="margin-top:8px">Sustento: ${esc(est.sustento || 'sin indicar')} · Motivo: ${esc(est.motivo)}</div>`;
}

/** Efecto de la corrección en el cronograma del plan de trabajo (si lo tiene y aún no está aprobado). */
function cronograma(cr) {
  if (!cr) return '';
  if (!cr.aplicable) return `<div class="alerta"><span class="badge b-gris">Plan de trabajo</span><div class="d">El cronograma no se ajusta solo: ${esc(cr.motivo)}</div></div>`;
  if (!cr.cambios.length) return '<div class="alerta"><span class="badge b-verde">Plan de trabajo</span><div class="d">El cronograma ya cumple las nuevas fechas límite: no cambia.</div></div>';
  return `<h3 style="margin:12px 0 4px">El cronograma del plan de trabajo se ajusta</h3>${efectoAjuste(cr)}`;
}

/**
 * `c`: profesional (nombres, contrato_id, …); `d`: respuesta de GET /contratos/:id/entregables.
 * Devuelve true si se guardó alguna corrección.
 */
export async function corregirEntregables(c, d) {
  const k = d.contrato;
  const notif = k.fecha_notificacion || null;
  let est = {
    filas: d.entregables.filter((x) => x.estado !== 'ANULADO').map((x) => ({ id: x.entregable_servicio_id, numero: x.numero, nombre: x.nombre, plazo: x.plazo_dias, fecha: x.fecha_limite || '', pct: x.porcentaje_pago ?? '', estado: x.estado, bloqueado: x.estado !== 'PENDIENTE', cita: null })),
    plazoOS: k.plazo_dias, sustento: '', motivo: '', errores: [], cotejo: null, marcas: null,
  };
  for (;;) {
    const botones = [{ texto: 'Cancelar', valor: null }];
    if (d.tiene_tdr) botones.push({ texto: 'Cotejar con el TDR', valor: 'cotejar' });
    botones.push({ texto: 'Revisar y guardar', clase: 'prim', valor: 'guardar' });
    const espera = modal({ titulo: `Corregir entregables · OS N.° ${k.numero}`, ancho: 1100, contenido: contenido(est, k), botones });
    const form = document.querySelector('.modal form');
    if (form) sincronizar(form, notif);
    const r = await espera;
    if (!r.valor) return false;
    const leido = leer(r.form, notif, est.filas);
    est = { ...est, ...leido, errores: [], marcas: est.filas.length === leido.filas.length ? est.marcas : null };
    if (r.valor === 'cotejar') {
      aviso('Leyendo el TDR…');
      try { const x = await api('POST', `/contratos/${k.contrato_id}/entregables/cotejar-tdr`, {}); est = { ...aplicarCotejo(est, x), cotejo: x }; } catch (err) { fallo(err); }
      continue;
    }
    // r.valor === 'guardar'
    if (est.motivo.length < 10) { est.errores = ['Explique el motivo de la corrección (mínimo 10 caracteres)']; continue; }
    let vp;
    try { vp = await api('POST', `/contratos/${k.contrato_id}/entregables/previsualizar`, aEnvio(est)); } catch (err) { fallo(err); continue; }
    if (vp.errores.length) { est.errores = vp.errores; continue; }
    if (!vp.cambios.length) { est.errores = ['No hay cambios que registrar']; continue; }
    const ok = await modal({ titulo: 'Confirmar la corrección', ancho: 760, contenido: confirmacion(vp, est), botones: [{ texto: 'Volver', valor: 'volver' }, { texto: 'Confirmar y guardar', clase: 'prim', valor: 'ok' }] });
    if (ok.valor !== 'ok') continue;
    try {
      const x = await api('POST', `/contratos/${k.contrato_id}/entregables/corregir`, { ...aEnvio(est), motivo: est.motivo, sustento: est.sustento, revision: k.revision });
      const cr = x.cronograma;
      aviso(`Entregables corregidos · fechas y alertas recalculadas${cr && cr.aplicado ? ` · cronograma del plan ajustado (${cr.aplicado} actividad(es))` : ''}`, 'exito');
      if (cr && !cr.aplicado && cr.motivo) aviso(`El cronograma del plan no se ajustó: ${cr.motivo}`, 'error');
      return true;
    } catch (err) { fallo(err); if (err.estado === 409) return false; est.errores = [err.message]; }
  }
}
