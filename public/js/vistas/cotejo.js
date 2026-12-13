// Cotejo del plan de trabajo de un profesional con la línea base que se le asignó (diseño «Cotejo», db/24).
// Cada actividad pendiente de la línea base debe tener una actividad en el plan (Cubierta) o una exclusión justificada;
// sin ninguna es un hueco, con la sugerencia según su situación. Lo que el plan agrega sin base es «Nueva» y requiere
// control de cambios. Mientras haya huecos, el plan no pasa a aprobación (lo impone el servidor).
import { api, esc, ff, titulo, accionesCabecera, aviso, fallo, modal, puedeProyecto } from '../util.js';
import { SIT, insigniaSit, listaTareas } from './linea-base-comun.js';

const T11 = 'font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted)';
const EST = {
  HUECO: ['Sin actividad', 'var(--warn-fill)', 'var(--warn-ink)', 'var(--warn)', 'dashed', 'Falta en el plan'],
  CUBIERTA: ['Cubierta', 'var(--ok-fill)', 'var(--ok-ink)', 'var(--progress)', 'solid', 'Cubierto por el plan'],
  EXCLUIDA: ['Excluida', 'var(--neutral-fill)', 'var(--ink-muted)', 'var(--none)', 'dotted', 'Excluido con justificación'],
  NUEVA: ['Nueva', 'var(--today-fill)', 'var(--today)', 'var(--today)', 'dashed', 'Nuevo en el plan'],
  REFERENCIA: ['Referencia', 'var(--neutral-fill)', 'var(--ink-muted)', 'var(--line-strong)', 'dotted', 'Solo referencia'],
};
const ORDEN = ['HUECO', 'CUBIERTA', 'EXCLUIDA', 'NUEVA', 'REFERENCIA'];
const caja = 'border:1px solid var(--line-strong);border-radius:10px;padding:12px 14px;background:var(--surface);display:flex;flex-direction:column;gap:6px;min-width:0';

export async function vistaCotejo(el, [proyectoId, consultorId]) {
  const r = await api('GET', `/proyectos/${proyectoId}/cotejo/${consultorId}`);
  const escribe = puedeProyecto(Number(proyectoId));
  titulo(`Cotejo con la línea base · ${r.consultor.nombres}`, `Su plan de trabajo frente a ${r.resumen.asignadas} actividad(es) que la línea base le asigna${r.plan ? '' : '. Aún no tiene plan de trabajo'}`);
  accionesCabecera(`<a class="btn contorno" href="#/linea-base">← Línea base</a><a class="btn prim" href="#/formular/${r.consultor.consultor_id}">Ver plan de trabajo</a>`);
  let ver = null;
  const s = r.resumen;
  const pintar = () => {
    const filas = r.filas.filter((f) => !ver || f.tipo === ver).sort((a, b) => ORDEN.indexOf(a.tipo) - ORDEN.indexOf(b.tipo));
    let previa = null;
    const cuenta = (t) => r.filas.filter((f) => f.tipo === t).length;
    const filasHtml = filas.map((f) => {
      const e = EST[f.tipo]; const lb = f.entregable; const cab = f.tipo !== previa; previa = f.tipo;
      const izquierda = lb ? `<div style="${caja}">
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><b style="color:var(--sidebar-inst)">${esc(lb.requerimiento_codigo || lb.edt)}</b>${insigniaSit(f.situacion)}<span class="mut2" style="font-size:12px;margin-left:auto">Avance ${Math.round(lb.avance_corte)} %${lb.avance_inferido ? '*' : ''}</span></div>
          <span style="font-weight:600;font-size:13px;line-height:18px">${esc(lb.nombre)}</span>${listaTareas(lb)}
          <span class="mut2" style="font-size:12px;line-height:16px">${(lb.hallazgos || []).length ? `<span style="color:var(--warn-ink)">▲ ${esc(lb.hallazgos.join(' · '))}</span>` : esc(SIT[f.situacion] ? SIT[f.situacion].imp : '')}</span></div>`
        : `<div style="border:1.5px dashed var(--line-strong);border-radius:10px;padding:12px 14px;font-size:13px;display:flex;align-items:center" class="mut2">Sin base en el documento</div>`;
      const plan = (a) => `<div style="${caja}">
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center"><b>${esc(a.numero)}</b><span style="font-weight:600;font-size:13px;line-height:18px;flex:1 1 200px">${esc(a.descripcion)}</span><span class="badge" style="background:${f.tipo === 'NUEVA' ? 'var(--today-fill);color:var(--today)' : 'var(--ok-fill);color:var(--ok-ink)'}">${f.tipo === 'NUEVA' ? 'NUEVA' : 'ALINEADA'}</span></div>
          ${a.subactividades.map((x) => `<div style="border-left:2px solid var(--line);padding:2px 0 2px 10px;display:flex;flex-direction:column;gap:3px"><span style="font-size:12px;font-weight:600">${esc(x.texto)}</span>${x.producto ? `<span class="mut2" style="font-size:12px">${esc(x.producto)}</span>` : ''}</div>`).join('') || (a.producto ? `<span class="mut2" style="font-size:12px">${esc(a.producto)}</span>` : '')}
          ${f.tipo === 'NUEVA' ? '<span style="font-size:12px;color:var(--today)">No está en la línea base: el Jefe de Proyecto la acepta con un acta de control de cambios.</span>' : ''}</div>`;
      let derecha = '';
      if (f.tipo === 'CUBIERTA' || f.tipo === 'NUEVA') derecha = `<div style="display:flex;flex-direction:column;gap:8px;min-width:0">${f.actividades.map(plan).join('')}</div>`;
      else if (f.tipo === 'HUECO') derecha = `<div style="border:1.5px dashed var(--warn-line);border-radius:10px;padding:12px 14px;background:var(--warn-fill);display:flex;flex-direction:column;gap:8px;min-width:0">
          <span style="font-size:13px;font-weight:700;color:var(--warn-ink)">● No tiene actividad en el plan</span>
          <span style="font-size:12px;line-height:16px">Sugerencia: <b>${esc(f.sugerencia.texto)}</b></span>
          <div style="display:flex;flex-wrap:wrap;gap:4px">${f.sugerencia.acciones.map((a) => `<span style="font-size:12px;line-height:16px;padding:2px 8px;border-radius:6px;border:1px dashed var(--warn-line);background:var(--surface)">${esc(a)}</span>`).join('')}</div>
          ${escribe ? `<div style="display:flex;flex-wrap:wrap;gap:8px"><a class="btn peq prim" href="#/formular/${r.consultor.consultor_id}">Agregar al plan</a><button type="button" class="btn peq" data-excluir="${lb.entregable_id}">Justificar exclusión</button></div>` : ''}</div>`;
      else if (f.tipo === 'EXCLUIDA') derecha = `<div style="border:1px dotted var(--line-strong);border-radius:10px;padding:12px 14px;font-size:13px;background:var(--surface-sunk)"><b>Exclusión justificada</b>${f.exclusion.fecha ? ` · ${ff(f.exclusion.fecha)}` : ''}<br><span class="mut2">${esc(f.exclusion.motivo || '')}</span></div>`;
      else derecha = '<div style="border:1px solid var(--line);border-radius:10px;padding:12px 14px;font-size:13px;display:flex;align-items:center;background:var(--surface-sunk)" class="mut2">No requiere actividad: queda como antecedente del plan.</div>';
      return `<div style="display:flex;flex-direction:column;gap:6px">
        ${cab ? `<h2 style="margin:10px 0 0;font-size:14px;line-height:20px;color:${e[2]}">${e[5]} · ${cuenta(f.tipo)}</h2>` : ''}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:10px;align-items:stretch">
          ${izquierda}
          <div style="display:flex;flex-direction:column;gap:6px;justify-content:center;min-width:0">
            <div style="display:flex;align-items:center;gap:8px"><span aria-hidden="true" style="flex:1;border-top:2px ${e[4]} ${e[3]}"></span><span class="badge" style="background:${e[1]};color:${e[2]}">${e[0]}</span><span aria-hidden="true" style="flex:1;border-top:2px ${e[4]} ${e[3]}"></span></div>
            ${derecha}</div>
        </div></div>`;
    }).join('');
    const pct = s.abiertas ? Math.round((s.cubiertas * 100) / s.abiertas) : 0;
    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:18px">
      <section aria-label="Resultado del cotejo" style="background:var(--sidebar-inst);border-radius:12px;padding:18px 24px;color:var(--on-inst);display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:16px">
        <div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">Cubiertas por el plan</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${s.cubiertas} <span style="font-size:15px;color:var(--on-inst-muted);font-weight:600">de ${s.abiertas}</span></span><div style="height:6px;border-radius:4px;background:var(--sidebar-inst-line);margin:6px 0 4px;overflow:hidden"><div style="height:6px;width:${pct}%;background:var(--on-inst-progress)"></div></div><span style="font-size:12px;color:var(--on-inst-muted)">${s.referencia ? `${s.referencia} más ${s.referencia === 1 ? 'es' : 'son'} solo referencia (concluidas)` : 'Actividades pendientes que se le asignaron'}</span></div>
        <div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">Sin actividad en el plan</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650;color:${s.huecos ? 'var(--warn-fill)' : 'inherit'}">${s.huecos}</span><span style="font-size:12px;color:var(--on-inst-muted)">${s.excluidas ? `${s.excluidas} excluida(s) con justificación` : 'Agregue una actividad o justifique su exclusión'}</span></div>
        <div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">Nuevas en el plan</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${s.nuevas}</span><span style="font-size:12px;color:var(--on-inst-muted)">Sin base en el documento: requiere control de cambios</span></div>
        <div><span style="display:block;font-size:13px;color:var(--on-inst-muted)">Plan de trabajo</span><span style="display:block;font-size:28px;line-height:34px;font-weight:650">${s.actividades_plan}</span><span style="font-size:12px;color:var(--on-inst-muted)">actividades y ${s.subactividades} subactividades</span></div>
      </section>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span style="${T11};margin-right:4px">Ver</span>
        ${[[null, `Todo · ${r.filas.length}`], ...ORDEN.filter((t) => cuenta(t)).map((t) => [t, `${EST[t][5]} · ${cuenta(t)}`])].map(([k, t]) => `<button type="button" class="btn peq${ver === k ? ' prim' : ''}" data-ver="${k || ''}" aria-pressed="${ver === k}">${esc(t)}</button>`).join('')}</div>
      <section style="background:var(--surface);border:1px solid var(--line-strong);border-radius:12px;padding:16px 20px;display:flex;flex-direction:column;gap:12px">
        <div aria-hidden="true" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(280px,100%),1fr));gap:10px"><span style="${T11}">Línea base (documento)</span><span style="${T11}">Plan de trabajo del profesional</span></div>
        ${filasHtml || '<p class="vacio">Sin actividades con este filtro.</p>'}
      </section>
      <div style="display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:10px;background:var(--today-fill);color:var(--today);font-size:13px;line-height:18px"><b style="flex:none">Regla del cotejo</b><span>Toda actividad pendiente de la línea base debe tener una actividad en el plan o una exclusión justificada. Lo que el plan agregue sin base se acepta con control de cambios. Mientras haya huecos, el plan no pasa a aprobación.</span></div>
    </div>`;
    el.querySelectorAll('[data-ver]').forEach((b) => { b.onclick = () => { ver = b.dataset.ver || null; pintar(); }; });
    el.querySelectorAll('[data-excluir]').forEach((b) => { b.onclick = () => excluir(Number(b.dataset.excluir)); });
  };
  const excluir = async (id) => {
    const f = r.filas.find((x) => x.entregable && x.entregable.entregable_id === id);
    const m = await modal({
      titulo: 'Justificar la exclusión', ancho: 640,
      contenido: `<p style="margin:0"><b>${esc(f.entregable.requerimiento_codigo || f.entregable.edt)}</b> · ${esc(f.entregable.nombre)}</p>
        <p class="mut2" style="margin:6px 0 0;font-size:13px">La actividad no se planificará en este periodo. La exclusión queda en el control de cambios del profesional, con su motivo, y en la bitácora.</p>
        <div class="campo"><label>Motivo de la exclusión (obligatorio)</label><textarea name="motivo" maxlength="1000" rows="3" placeholder="Ej.: La conformidad la tramita el área usuaria; no requiere trabajo del profesional en este periodo"></textarea></div>`,
      botones: [{ texto: 'Cancelar', valor: null }, { texto: 'Registrar exclusión', clase: 'prim', valor: 'ok' }],
    });
    if (m.valor !== 'ok') return;
    if (String(m.datos.motivo || '').trim().length < 10) { aviso('Justifique la exclusión (al menos 10 caracteres)', 'error'); return; }
    try { await api('POST', `/proyectos/${proyectoId}/cotejo/${consultorId}/exclusion`, { entregable_id: id, motivo: m.datos.motivo }); aviso('Exclusión registrada', 'exito'); window.sgfRefrescar(); } catch (err) { fallo(err); }
  };
  pintar();
}
