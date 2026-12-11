// Formularios que se completan leyendo un documento (PDF): «Registrar profesional» y «Registrar adenda».
// Al adjuntarlo se analiza; lo leído completa los campos vacíos o que el usuario no escribió («· leído del documento»),
// donde el documento difiere de lo escrito se ofrece «Usar», y lo que no se pudo leer queda resaltado en otro tono
// («· por completar») hasta que se ingresa a mano.
import { api, esc } from '../util.js';
import { subirArchivo } from './proyecto-continuo.js';

const etiqueta = (campo) => campo.closest('.campo') && campo.closest('.campo').querySelector('label');

/**
 * Enlaza la lectura del documento a un formulario abierto.
 * - `form`: el formulario; `archivo`: el input de tipo archivo; `estado`: el elemento donde se informa la lectura.
 * - `campos`: [[clave de la respuesta, nombre del campo, rótulo]].
 * - `ruta`: ruta de la API que lee el documento (recibe `{ documento: token }`).
 * - `rotulo`: qué es el documento (para los mensajes); `excluir`: nombres de campos que nunca se resaltan.
 * - `alLeer(r, marcar)`: campos propios (p. ej. la clave); `alUsar(nombre)`: tras pulsar «Usar».
 * Devuelve `{ archivo: () => File | null }` con el documento adjunto.
 */
export function enlazarLecturaDocumento({ form, archivo, estado, campos, ruta, rotulo = 'el documento', excluir = [], alLeer = null, alUsar = null, previo = null }) {
  const el = form.elements;
  // un campo se completa con lo leído si está vacío o si el usuario no lo escribió (p. ej., un valor sugerido)
  for (const c of form.querySelectorAll('input, select, textarea')) c.addEventListener('input', () => { c.dataset.tocado = '1'; });
  const pendiente = (campo, si) => {
    campo.style.background = si ? 'var(--warn-fill)' : ''; campo.style.borderColor = si ? 'var(--warn-line)' : '';
    const lab = etiqueta(campo); const nota = lab && lab.querySelector('.rp-falta');
    if (si && lab && !nota) lab.insertAdjacentHTML('beforeend', ' <small class="rp-falta" style="color:var(--warn-ink)">· por completar</small>');
    if (!si && nota) nota.remove();
  };
  const porCompletar = () => [...form.querySelectorAll('input')].filter((c) => c.name && !c.name.startsWith('__') && !excluir.includes(c.name) && c.type !== 'file' && c.type !== 'hidden' && !c.disabled);
  let analizado = false;
  for (const c of porCompletar()) for (const ev of ['input', 'change', 'rp-valor']) c.addEventListener(ev, () => { if (analizado) pendiente(c, !String(c.value).trim()); });
  const resaltarPendientes = () => { analizado = true; let n = 0; for (const c of porCompletar()) { const falta = !String(c.value).trim(); pendiente(c, falta); n += falta ? 1 : 0; } return n; };
  const marcar = (campo) => {
    pendiente(campo, false);
    const lab = etiqueta(campo);
    if (lab && !lab.querySelector('.rp-leido')) lab.insertAdjacentHTML('beforeend', ' <small class="rp-leido" style="color:var(--brand)">· leído del documento</small>');
  };
  const leyenda = (n) => (n ? `<div style="color:var(--warn-ink)"><span style="display:inline-block;width:12px;height:12px;vertical-align:-1px;border:1px solid var(--warn-line);background:var(--warn-fill);border-radius:3px"></span> Los campos resaltados no se pudieron leer del documento: complételos a mano (los opcionales pueden quedar vacíos).</div>` : '');
  let adjunto = previo;
  archivo.addEventListener('change', async () => {
    const f = archivo.files[0]; if (!f) return;
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { estado.innerHTML = '<span style="color:var(--risk-ink)">El documento debe ser un PDF</span>'; return; }
    adjunto = f;
    estado.textContent = `Analizando ${f.name}…`;
    try {
      const token = await subirArchivo(f, rotulo);
      const r = await api('POST', ruta, { documento: token });
      const completados = []; const distintos = [];
      for (const [k, nombre, rot] of campos) {
        const campo = el[nombre]; const valor = r[k];
        if (!campo || campo.disabled || valor === null || valor === undefined || valor === '') continue;
        const actual = String(campo.value || '').trim();
        if (!actual || !campo.dataset.tocado) { campo.value = valor; marcar(campo); completados.push(rot); } else if (actual.toLowerCase() !== String(valor).toLowerCase()) distintos.push([nombre, rot, valor]);
      }
      if (alLeer) alLeer(r, marcar, completados);
      const origen = r.origen === 'IA' ? 'el asistente de IA' : r.origen === 'TEXTO' ? 'el texto del documento' : null;
      estado.innerHTML = `${origen ? `<div>Leído con ${origen}: ${completados.length ? `se completó ${esc(completados.join(', '))}` : 'no había campos vacíos por completar'}.</div>` : ''}
        ${distintos.map(([, rot, valor], i) => `<div>El documento indica <b>${esc(String(valor))}</b> en «${esc(rot)}». <button type="button" class="btn peq" data-usar="${i}">Usar</button></div>`).join('')}
        ${(r.advertencias || []).map((a) => `<div style="color:var(--warn-ink)">• ${esc(a)}</div>`).join('')}
        ${leyenda(resaltarPendientes())}`;
      estado.querySelectorAll('[data-usar]').forEach((b) => { b.onclick = () => { const [nombre, , valor] = distintos[b.dataset.usar]; el[nombre].value = valor; marcar(el[nombre]); if (alUsar) alUsar(nombre); b.closest('div').remove(); }; });
    } catch (err) { estado.innerHTML = `<span style="color:var(--risk-ink)">${esc(err.message)}</span> · complete los datos a mano.${leyenda(resaltarPendientes())}`; }
  });
  return { archivo: () => adjunto };
}

/** Sube el PDF de una adenda ya registrada (queda en su historial y en la bitácora con el motivo). */
export async function subirPdfAdenda(adendaId, archivo, motivo) {
  const x = await fetch(`/api/adendas/${adendaId}/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-SGF': '1', 'X-Motivo': encodeURIComponent(motivo), 'X-Nombre': encodeURIComponent(archivo.name) }, body: archivo, credentials: 'same-origin' });
  if (!x.ok) throw new Error((await x.json().catch(() => ({}))).error || `Error ${x.status}`);
}
