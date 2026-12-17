'use strict';
/**
 * Registro del proyecto a partir de sus documentos (Orden de Servicio y TDR; en la modalidad contrato con adendas,
 * también la adenda).
 *
 * - leerDocumentos: lee los PDF temporales y propone nombre, objetivo, descripción, unidad usuaria, financiador y
 *   plazo. Con el asistente de IA (sin datos personales: redactarPersonales en el agente) y, si no está disponible o
 *   falla, leyendo el texto directamente (extraerDatosSinIA, función pura). No escribe nada: el usuario revisa.
 * - PROYECTO CONTINUO (`tipo_registro: 'CONTINUO'`, continuidad de uno anterior): los datos y el periodo los registra el
 *   usuario y la OS, el TDR y la modalidad los complementan (los documentos no son obligatorios); la línea base
 *   (linea-base.js) es opcional: si llega, se crea con el proyecto y se asigna a los profesionales cuando se incorporan;
 *   si no, se carga después desde «Línea base». El PROYECTO
 *   INMEDIATO (el registro de siempre) no cambia.
 * - registrar / actualizar: el periodo se calcula con el inicio y el plazo (fin = inicio + plazo − 1, días
 *   calendario, como los plazos de la OS) y los PDF se guardan en el almacén como documentos del proyecto
 *   (la Orden de Servicio, confidencial). Toda validación del proyecto sigue en servicio.js.
 */
const { aDia, aFecha } = require('./motor/calendario');
const { validarEntregables } = require('./motor/plazos');
const { normalizarEntregables } = require('./linea-base');
const config = require('./config');

const error = (estado, mensaje, extra = {}) => Object.assign(new Error(mensaje), { estado, ...extra });
const PLAZO_MAX = 3650;
// el contrato lo usa el proyecto continuo (sus cuatro documentos complementan lo que registra el usuario)
const DOCUMENTOS = [['TDR', 'los Términos de Referencia'], ['ORDEN_SERVICIO', 'la Orden de Servicio'], ['CONTRATO', 'el contrato'], ['ADENDA', 'la adenda']];
const TEXTO_DE = { TDR: 'tdr', ORDEN_SERVICIO: 'os', CONTRATO: 'contrato', ADENDA: 'adenda' };
// documentos que declaran el monto: confidenciales (solo el Director OTI y el equipo del proyecto)
const CONFIDENCIALES = ['ORDEN_SERVICIO', 'CONTRATO'];

// ---------------------------------------------------------------- lectura del texto sin IA (pura)
const limpiar = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:.\-–—]+/, '').trim();
const recortar = (s, max) => { const t = limpiar(s); if (t.length <= max) return t; const c = t.slice(0, max); const p = Math.max(c.lastIndexOf('. '), c.lastIndexOf('; ')); return (p > max * 0.5 ? c.slice(0, p + 1) : c.slice(0, max - 1) + '…').trim(); };
// Encabezado de sección: línea numerada («3.», «3.1», «III.», «a)») o en mayúsculas
const ENCABEZADO = /\n\s*(?:(?:\d{1,2}(?:\.\d{1,2})*\.?|[IVX]{1,5}\.|[a-h]\))\s+[A-ZÁÉÍÓÚÑ][^\n]{2,90}|[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ .,/()-]{5,90}:?)\s*\n/;

/** Texto que sigue a un encabezado (hasta el siguiente encabezado), o null. */
function seccion(texto, nombres) {
  const t = `\n${String(texto || '').replace(/\r/g, '')}\n`;
  for (const n of nombres) {
    const re = new RegExp(`\\n[\\s\\d.IVX)a-h-]*${n}[^\\n:]{0,40}:?[ \\t]*`, 'i');
    const m = re.exec(t);
    if (!m) continue;
    const resto = t.slice(m.index + m[0].length);
    const fin = ENCABEZADO.exec(resto.slice(1));
    const cuerpo = limpiar(fin ? resto.slice(0, fin.index + 1) : resto.slice(0, 1500));
    if (cuerpo.length >= 10) return cuerpo;
  }
  return null;
}

/** Plazo total en días calendario: «plazo de ejecución … noventa (90) días calendario». */
function plazoDe(texto) {
  const t = limpiar(texto);
  const re = /plazo[^.]{0,160}?\(?\b(\d{1,4})\b\)?\s*d[ií]as(?:\s+(calendario|calendarios|h[aá]biles))?/gi;
  let m;
  while ((m = re.exec(t))) {
    const n = Number(m[1]);
    if (n >= 1 && n <= PLAZO_MAX && !/h[aá]bil/i.test(m[2] || '')) return n;
  }
  return null;
}

// ---------------------------------------------------------------- adenda (pura)
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, setiembre: 9, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const FECHA_TXT = '(\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}\\s+de\\s+[a-záéíóú]+\\s+(?:de|del)\\s+\\d{4})';
/** «15/10/2026», «15-10-2026» o «15 de octubre de 2026» → '2026-10-15' (null si no es una fecha válida). */
function aFechaTexto(s) {
  const t = String(s || '').toLowerCase().trim();
  let d; let m; let a;
  const num = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  const txt = /^(\d{1,2})\s+de\s+([a-záéíóú]+)\s+(?:de|del)\s+(\d{4})$/.exec(t);
  if (num) [d, m, a] = [Number(num[1]), Number(num[2]), Number(num[3])];
  else if (txt && MESES[txt[2]]) [d, m, a] = [Number(txt[1]), MESES[txt[2]], Number(txt[3])];
  else return null;
  const iso = `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const x = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(x.getTime()) && x.getUTCDate() === d && x.getUTCMonth() + 1 === m ? iso : null;
}

/**
 * Datos de una adenda leyendo su texto, sin IA: número, contrato, periodo («del … al …», «desde … hasta …») y plazo.
 * Si hay periodo y no plazo, el plazo es fin − inicio + 1 (días calendario). null si no reconoce nada.
 */
/** Número de la adenda según el título del documento («ADENDA N° 04 AL CONTRATO N° …», al inicio del texto) o null. */
function numeroDelTitulo(texto) {
  const m = /adenda\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*0*(\d{1,3})\s+al\s+contrato/i.exec(String(texto || '').slice(0, 800));
  return m ? Number(m[1]) : null;
}

function datosAdendaSinIA(texto) {
  const t = limpiar(texto);
  if (!t) return null;
  const numero = (/adenda\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*0*(\d{1,3})\b/i.exec(t) || [])[1] || null;
  const contrato = ((/contrato\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*([A-Z0-9][\w./-]{1,40})/i.exec(t) || [])[1] || '').replace(/[.,;:/-]+$/, '') || null;
  // La adenda cita primero el periodo de la anterior («…ampliar el plazo… desde el 18 de mayo hasta el 15 de agosto») y
  // después fija el suyo («A) PERIODO DE LA AMPLIACIÓN … es del 16 de agosto hasta el 14 de octubre»): si existe esa
  // sección, manda su periodo y el plazo se calcula con él (el «(NN) días» que aparece primero es el de la anterior)
  const reTramo = `(?:del|desde(?:\\s+el)?)\\s+${FECHA_TXT}\\s+(?:al|hasta(?:\\s+el)?)\\s+${FECHA_TXT}`;
  const seccionAmpliacion = /periodo\s+de\s+(?:la\s+)?ampliaci[oó]n/i.exec(t);
  const deAmpliacion = seccionAmpliacion ? new RegExp(reTramo, 'i').exec(t.slice(seccionAmpliacion.index, seccionAmpliacion.index + 400)) : null;
  const per = deAmpliacion || new RegExp(reTramo, 'i').exec(t);
  let inicio = per ? aFechaTexto(per[1]) : null; let fin = per ? aFechaTexto(per[2]) : null;
  if (inicio && fin && fin < inicio) { inicio = null; fin = null; }
  let plazo = deAmpliacion && inicio && fin ? aDia(fin) - aDia(inicio) + 1 : plazoDe(t);
  if (!plazo && inicio && fin) plazo = aDia(fin) - aDia(inicio) + 1;
  const r = { numero: numero ? String(Number(numero)) : null, contrato, fecha_inicio: inicio, fecha_fin: fin, plazo_dias: plazo && plazo <= PLAZO_MAX ? plazo : null };
  return Object.values(r).some((v) => v !== null) ? r : null;
}

/**
 * Propuesta de datos del proyecto leyendo el texto de la OS y del TDR, sin IA. Prefiere el TDR para el contenido
 * y la OS para el plazo (es el documento que obliga). Lo que no encuentra queda en null.
 */
function extraerDatosSinIA({ tdr = '', os = '', contrato = '', adenda = '' } = {}) {
  const ad = adenda ? datosAdendaSinIA(adenda) : null;
  const ambos = `${tdr}\n${os}`;
  const nombre = seccion(tdr, ['denominaci[oó]n de la contrataci[oó]n', 'denominaci[oó]n del servicio', 'objeto de la contrataci[oó]n', 'objeto del servicio', 'nombre del servicio'])
    || seccion(os, ['descripci[oó]n del servicio', 'concepto', 'por el servicio de'])
    || seccion(contrato, ['objeto del contrato', 'objeto']);
  const objetivo = seccion(tdr, ['objetivo general', 'objetivo de la contrataci[oó]n', 'objetivos?', 'finalidad p[uú]blica', 'finalidad']);
  const descripcion = seccion(tdr, ['antecedentes', 'justificaci[oó]n', 'alcance del servicio', 'descripci[oó]n del servicio']);
  const unidad = seccion(tdr, ['[aá]rea usuaria', 'unidad usuaria', '[oó]rgano que requiere', 'dependencia que requiere', 'unidad org[aá]nica que requiere'])
    || seccion(os, ['[aá]rea usuaria', 'unidad usuaria', 'dependencia']);
  const financiador = seccion(ambos, ['fuente de financiamiento', 'financiamiento']);
  const numero = (/orden\s+de\s+servicio\s*(?:n[°ºo.]*|nro\.?|n[uú]mero)\s*:?\s*([A-Z0-9][\w./-]{2,40})/i.exec(os) || [])[1] || null;
  const numeroContrato = contrato ? (((/contrato\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*([A-Z0-9][\w./-]{1,40})/i.exec(contrato) || [])[1] || '').replace(/[.,;:/-]+$/, '') || null) : null;
  return {
    nombre: nombre ? recortar(nombre.split(/(?<=\.)\s/)[0], 300) : null,
    objetivo: objetivo ? recortar(objetivo, 1000) : null,
    descripcion: descripcion ? recortar(descripcion, 1000) : null,
    unidad_usuaria: unidad ? recortar(unidad.split(/(?<=\.)\s/)[0], 200) : null,
    financiador: financiador ? recortar(financiador.split(/(?<=\.)\s/)[0], 150) : null,
    plazo_dias: plazoDe(os) || plazoDe(contrato) || plazoDe(tdr) || (ad && ad.plazo_dias) || null,
    numero_os: numero,
    numero_contrato: numeroContrato,
    adenda: ad,
  };
}

// ---------------------------------------------------------------- Orden de Servicio del profesional (pura)
const sinCeros = (s) => (s && /^\d+$/.test(s) ? String(Number(s)) : s || null);

/** «24,000.00», «24.000,00», «24000» → 24000 (null si no es un monto). */
function aMonto(s) {
  let t = String(s || '').replace(/\s/g, '');
  if (!/\d/.test(t)) return null;
  const coma = t.lastIndexOf(','); const punto = t.lastIndexOf('.');
  if (coma >= 0 && punto >= 0) t = coma > punto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (coma >= 0) t = /,\d{2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (punto >= 0 && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 && n < 1e10 ? Math.round(n * 100) / 100 : null;
}

/** Monto total de la OS: el que acompaña a «TOTAL» o, si no hay, el mayor importe en soles. */
function montoDe(texto) {
  const t = String(texto || '');
  const total = /\btotal(?:\s+(?:general|a\s+pagar|s\/\.?))*[^\d\n]{0,20}((?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?)/gi;
  const totales = [...t.matchAll(total)].map((m) => aMonto(m[1])).filter(Boolean);
  if (totales.length) return Math.max(...totales);
  const soles = [...t.matchAll(/(?:S\/\.?|PEN)\s*((?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?)/gi)].map((m) => aMonto(m[1])).filter(Boolean);
  return soles.length ? Math.max(...soles) : null;
}

/** Oculta los importes antes de enviar el texto al asistente: el monto es confidencial y se lee sin IA. */
function quitarMontos(texto) {
  return String(texto || '')
    .replace(/(?:S\/\.?|PEN|US\$|\$)\s*(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{2})?/gi, '[MONTO]')
    .replace(/\b\d{1,3}(?:[.,]\d{3})+[.,]\d{2}\b(?!\s*%)/g, '[MONTO]');
}

const PARTICULAS = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'E', 'SAN', 'SANTA']);
/** Clave de 2 a 5 letras con las iniciales («JUAN JOSE ARAMBULO AQUIJES» → JJA) que no esté usada. */
function sugerirClave(nombres, existentes = []) {
  const usadas = new Set(existentes.map((c) => String(c || '').toUpperCase()));
  const palabras = String(nombres || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/[^A-ZÑ]+/).filter((p) => p && !PARTICULAS.has(p));
  if (palabras.length < 2) return null;
  const ini = palabras.map((p) => p[0]);
  const candidatas = [ini.slice(0, 3).join(''), ini.slice(0, 4).join(''), ini[0] + ini[2] + (ini[3] || ''), ini[0] + ini[1] + (palabras[2] || palabras[1]).slice(0, 2), ini.slice(0, 2).join('') + (palabras[3] || palabras[1]).slice(0, 2)];
  return candidatas.find((c) => c.length >= 2 && c.length <= 5 && /^[A-ZÑ]+$/.test(c) && !usadas.has(c)) || null;
}

const ORDINALES = { primer: 1, primero: 1, segundo: 2, tercer: 3, tercero: 3, cuarto: 4, quinto: 5, sexto: 6, septimo: 7, octavo: 8, noveno: 9, decimo: 10, unico: 1 };
/** Entregables con su plazo: «Primer entregable: plan de trabajo, hasta los 10 días calendario». */
function entregablesDe(texto) {
  const t = limpiar(texto);
  const re = /\b(primer|primero|segundo|tercer|tercero|cuarto|quinto|sexto|s[eé]ptimo|octavo|noveno|d[eé]cimo|[uú]nico)\s+(?:entregable|producto|informe)\b\s*[:\-–(]?\s*([^.;]{0,200}?)\s*,?\s*(?:hasta\s+(?:los\s+)?|a\s+los\s+|dentro\s+de\s+los\s+|en\s+un\s+plazo\s+(?:m[aá]ximo\s+)?de\s+)(?:[a-záéíóúñ]+\s+){0,3}\(?(\d{1,4})\)?\s*d[ií]as/gi;
  const lista = [];
  for (const m of t.matchAll(re)) {
    const n = ORDINALES[m[1].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()];
    const nombre = limpiar(m[2]).replace(/[,:\-–]+$/, '').trim();
    if (!lista.some((x) => x.numero === n)) lista.push({ numero: n, nombre: nombre ? recortar(nombre[0].toUpperCase() + nombre.slice(1), 300) : `Entregable ${n}`, plazo_dias: Number(m[3]) });
  }
  return lista.sort((a, b) => a.numero - b.numero);
}

const SIN_TILDES = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
/** Lo que sigue al nombre en la misma línea de la OS (otra columna u otro rótulo) y se debe cortar. */
const TRAS_NOMBRE = /\s+(?:R\.?\s?U\.?\s?C\.?|D\.?\s?N\.?\s?I\.?|Direcci[oó]n|Domicilio|Tel[eé]fono|Fax|CCI|C\.?C\.?I\.?|N[º°]|Nro\.?|Cuadro|Tipo\s+de|Moneda|Concepto|Fecha|Contrato|\d)(?=[\s.:º°]|$).*$/i;
const EMPRESA = /\b(?:S\.?\s?A\.?\s?C\.?|S\.?\s?R\.?\s?L\.?|E\.?\s?I\.?\s?R\.?\s?L\.?|S\.?\s?A\.?\s?A\.?|S\.?\s?A\.?|SOCIEDAD|EMPRESA|CONSORCIO|ASOCIACI[OÓ]N|CORPORACI[OÓ]N|COMPA[ÑN][IÍ]A|INC\.?|LTDA\.?)(?=\s|$)/i;
function nombreDeCelda(s) {
  const v = limpiar(String(s || '').split(/\s{2,}|\t/)[0].replace(TRAS_NOMBRE, '')).replace(/[\s,;:-]+$/, '');
  return /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ .'&-]{3,149}$/.test(v) && v.includes(' ') ? v.toUpperCase() : null;
}
/**
 * Persona contratada tal como figura en la Orden de Servicio: el campo «Señor(es)» del bloque «1. DATOS DEL PROVEEDOR»
 * (formato SIGA: APELLIDOS NOMBRES). Solo se lee de la OS; el TDR menciona a otras personas (área usuaria, firmas).
 */
function proveedorDeOS(os) {
  const t = String(os || '').replace(/\r/g, '');
  const i = t.search(/datos\s+del\s+proveedor/i);
  const zonas = i >= 0 ? [t.slice(i), t] : [t];
  const re = /(?:se[ñn]or\s*\(?\s*es\s*\)?|se[ñn]ores|proveedor|contratista|locador|nombre\s+o\s+raz[oó]n\s+social|raz[oó]n\s+social)[ \t]*:[ \t]*([^\n]*)(?:\n[ \t]*([^\n]*))?/gi;
  for (const z of zonas) {
    for (const m of z.matchAll(re)) {
      const v = nombreDeCelda(m[1]) || (!limpiar(m[1]) ? nombreDeCelda(m[2]) : null);
      if (v) return v;
    }
  }
  return null;
}
/** «ARAMBULO AQUIJES JUAN JOSE» → «JUAN JOSE ARAMBULO AQUIJES» (dos apellidos primero, como en la OS); una empresa no cambia. */
function ordenarNombre(nombre) {
  const v = limpiar(nombre).toUpperCase();
  if (!v || EMPRESA.test(v)) return v || null;
  const grupos = []; let acc = [];
  for (const p of v.split(' ')) { acc.push(p); if (!PARTICULAS.has(SIN_TILDES(p))) { grupos.push(acc.join(' ')); acc = []; } }
  if (acc.length) grupos.push(acc.join(' '));
  return grupos.length < 3 ? v : [...grupos.slice(2), ...grupos.slice(0, 2)].join(' ');
}
/** Cada palabra de `a` (3 letras o más, sin tildes) está en `b`: «Jennry Montalban» en «JENNRY YUNIOR MONTALBAN FARROÑAN». */
function palabrasIncluidas(a, b) {
  const w = (x) => SIN_TILDES(x).split(/[^A-ZÑ]+/).filter((p) => p.length >= 3);
  const pa = w(a); const pb = new Set(w(b));
  return pa.length > 0 && pa.every((p) => pb.has(p));
}
/** Mismas palabras en cualquier orden (sin tildes): la IA solo pudo reordenar el nombre de la OS. */
function mismaPersona(a, b) {
  const w = (x) => SIN_TILDES(x).split(/[^A-ZÑ]+/).filter(Boolean).sort().join(' ');
  return !!a && !!b && w(a) === w(b);
}

/**
 * Propuesta para «Registrar Orden de Servicio» leyendo el texto de la OS y del TDR, sin IA: número, expediente,
 * monto (solo aquí: nunca va al asistente), nombre del profesional, objeto, perfil, plazo y entregables.
 */
function extraerOrdenServicioSinIA({ os = '', tdr = '', claves = [] } = {}) {
  const o = String(os || '');
  const numero = (/orden\s+de\s+servicio\s*(?:n[°ºo.]*|nro\.?|n[uú]mero)?\s*:?\s*([0-9][\w-]{0,30})/i.exec(o) || [])[1] || null;
  const expediente = (/\bexp(?:ediente)?\.?\s*(?:siaf|siga|sgd)?\s*(?:n[°ºo.]*|nro\.?)?\s*:?\s*(\d{1,12})\b/i.exec(o) || [])[1] || null;
  const proveedor = proveedorDeOS(o);
  const nombres = proveedor ? ordenarNombre(proveedor) : null;
  const objeto = seccion(tdr, ['denominaci[oó]n de la contrataci[oó]n', 'denominaci[oó]n del servicio', 'objeto de la contrataci[oó]n', 'objeto del servicio'])
    || seccion(o, ['concepto', 'descripci[oó]n del servicio', 'por el servicio de']);
  const perfil = seccion(tdr, ['perfil del (?:profesional|proveedor|consultor|locador)', 'cargo']);
  return {
    nombres,
    clave: sugerirClave(nombres, claves),
    numero: sinCeros(numero),
    expediente: sinCeros(expediente),
    titulo_tdr: objeto ? recortar(objeto.split(/(?<=\.)\s/)[0], 300) : null,
    perfil: perfil && perfil.split(/(?<=\.)\s/)[0].length <= 120 ? limpiar(perfil.split(/(?<=\.)\s/)[0]).replace(/\.$/, '') : null,
    monto: montoDe(o),
    plazo_dias: plazoDe(o) || plazoDe(tdr),
    entregables: entregablesDe(tdr).length ? entregablesDe(tdr) : entregablesDe(o),
  };
}

/**
 * Junta los textos de varios documentos para el asistente sin pasar de `max` caracteres y sin que uno extenso (p. ej. un
 * TDR de muchas páginas) deje fuera a los demás: si no caben, el espacio se reparte en partes iguales y lo que un
 * documento breve no usa pasa a los otros; de cada documento recortado se envía su primera parte. Pura.
 * partes: [[rotulo, texto]] → { texto, recortados: [rotulos] }
 */
function repartirTextos(partes, max) {
  const lista = partes.filter(([, t]) => t).map(([rotulo, t]) => ({ rotulo, t: String(t) }));
  const asignado = new Map();
  let resto = Math.max(0, Math.floor(max) - lista.reduce((s, x) => s + x.rotulo.length + 12, 0)); // marcas «=== … ===»
  [...lista].sort((a, b) => a.t.length - b.t.length).forEach((x, i, orden) => {
    const n = Math.min(x.t.length, Math.floor(resto / (orden.length - i)));
    asignado.set(x, n); resto -= n;
  });
  const recortados = lista.filter((x) => asignado.get(x) < x.t.length).map((x) => x.rotulo);
  const texto = lista.map((x) => `=== ${x.rotulo} ===\n${x.t.slice(0, asignado.get(x))}`).join('\n\n');
  return { texto, recortados };
}

/** fin = inicio + plazo − 1 (días calendario), o error si faltan datos. */
function finPorPlazo(inicio, plazo) {
  const n = Number(plazo);
  if (!Number.isInteger(n) || n < 1 || n > PLAZO_MAX) throw error(400, `El plazo va en días calendario, de 1 a ${PLAZO_MAX}`);
  if (!inicio || !/^\d{4}-\d{2}-\d{2}$/.test(String(inicio).slice(0, 10))) throw error(400, 'Indique la fecha de inicio para calcular el periodo con el plazo');
  return aFecha(aDia(String(inicio).slice(0, 10)) + n - 1);
}

function crearProyectos({ servicio, almacen, contrataciones, lineaBase = null, leerDocumento = null, extraerConIA = null }) {
  /** Toma los PDF temporales indicados ({ TDR, ORDEN_SERVICIO }); valida antes de escribir nada. */
  function tomar(documentos, ctx) {
    const d = documentos || {};
    return DOCUMENTOS.filter(([t]) => d[t]).map(([tipo, rotulo]) => ({ tipo, rotulo, token: d[tipo], archivo: contrataciones.tomarTemporal(d[tipo], ctx, rotulo) }));
  }

  /** Guarda los PDF en el almacén como documentos del proyecto; lo que falle se informa, el proyecto ya existe. */
  async function guardarDocumentos(proyecto_id, tomados, ctx) {
    const guardados = []; const pendientes = [];
    for (const x of tomados) {
      try {
        const f = await almacen.guardar({ tipo: x.tipo, entidad: 'proyecto', entidad_id: Number(proyecto_id), proyecto_id: Number(proyecto_id), buffer: x.archivo.buffer, nombre: x.archivo.nombre, confidencial: CONFIDENCIALES.includes(x.tipo) }, { usuario: ctx.usuario, origen: ctx.origen });
        contrataciones.liberarTemporal(x.token);
        guardados.push({ documento_id: f.documento_id, tipo: f.tipo, nombre_original: f.nombre_original, version: f.version });
      } catch (e) { pendientes.push(`${x.rotulo[0].toUpperCase()}${x.rotulo.slice(1)}: ${e.message}`); }
    }
    return { guardados, pendientes };
  }

  function periodo(datos, previa = {}) {
    const f = { ...datos };
    if (f.plazo_dias !== undefined && f.plazo_dias !== null && f.plazo_dias !== '') {
      f.fecha_fin = finPorPlazo(f.fecha_inicio !== undefined ? f.fecha_inicio : previa.fecha_inicio, f.plazo_dias);
    }
    delete f.plazo_dias;
    return f;
  }

  /**
   * Alta del proyecto con su periodo y sus documentos (TDR y OS). Con `tipo_registro: 'CONTINUO'` admite la línea base
   * (opcional): `linea_base: { incorporar: [ids] }` toma lo elegido de las líneas base registradas por el Director OTI (db/26);
   * la forma anterior `{ documento, entregables, fecha_corte }` la registra y la toma completa. Se valida antes de crear nada.
   */
  async function registrar(entrada, ctx) {
    const { documentos, tipo_registro: tipo, linea_base: lb, ...resto } = entrada || {};
    const continuo = tipo === 'CONTINUO';
    if (continuo) {
      resto.modalidad = resto.modalidad || 'ORDEN_SERVICIO';
      if (!['ORDEN_SERVICIO', 'CONTRATO_ADENDAS'].includes(resto.modalidad)) throw error(400, 'Un proyecto continuo se registra con la modalidad Orden de Servicio o Contrato con adendas');
      if (!lineaBase) throw error(503, 'El registro de la línea base no está disponible');
      // db/26: lo elegido de las líneas base registradas (`incorporar`) o, en la forma anterior, lo leído de un documento
      if (lb && Array.isArray(lb.incorporar)) { if (!lb.incorporar.length) throw error(400, 'Elija al menos una actividad de la línea base registrada o registre el proyecto sin línea base'); }
      else if (lb && !normalizarEntregables(lb.entregables).filas.length) throw error(400, 'La línea base no tiene entregables con nombre: revise el documento o regístrelo sin línea base');
      resto.es_continuidad = true; // con línea base (en la modalidad Orden de Servicio la fija la continuidad)
    }
    const datos = periodo(resto);
    const tomados = tomar(documentos, ctx);
    const p = await servicio.crearEntidad('proyecto', datos, ctx);
    const { guardados, pendientes } = await guardarDocumentos(p.proyecto_id, tomados, ctx);
    let lineaBaseRegistrada = null;
    if (continuo && lb) {
      try {
        lineaBaseRegistrada = await lineaBase.registrar(p.proyecto_id, lb, ctx);
        pendientes.push(...lineaBaseRegistrada.pendientes);
      } catch (e) { pendientes.push(`Línea base: ${e.message} (cárguela desde «Línea base» del proyecto)`); }
    }
    const fila = continuo ? ((await servicio.datos(true)).proyectos.find((x) => x.proyecto_id === p.proyecto_id) || p) : p;
    return { ...fila, tipo_registro: continuo ? 'CONTINUO' : 'INMEDIATO', documentos: guardados, documentos_pendientes: pendientes, linea_base: lineaBaseRegistrada };
  }

  /** Edición: si llega el plazo, el fin se vuelve a calcular con el inicio (el enviado o el registrado). */
  async function actualizar(id, entrada, ctx) {
    const { documentos, ...resto } = entrada || {};
    const d = await servicio.datos(true);
    const previa = d.proyectos.find((p) => p.proyecto_id === Number(id));
    if (!previa) throw error(404, 'Proyecto no encontrado');
    const tomados = tomar(documentos, ctx);
    const r = await servicio.actualizarEntidad('proyecto', id, periodo(resto, previa), ctx);
    const { guardados, pendientes } = await guardarDocumentos(previa.proyecto_id, tomados, ctx);
    const fila = (await servicio.datos(true)).proyectos.find((p) => p.proyecto_id === previa.proyecto_id) || {};
    return { ...r, ...fila, documentos: guardados, documentos_pendientes: pendientes };
  }

  /** Texto de cada PDF ({ os, tdr }) y advertencias de los que no tienen texto (escaneados). */
  async function leerTextos(tomados, advertencias) {
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const textos = {};
    for (const x of tomados) {
      const l = await leerDocumento(x.archivo.buffer, x.archivo.nombre).catch(() => null);
      const t = (l && l.texto) || '';
      if (t.trim().length < 50) advertencias.push(`No se pudo leer texto de ${x.rotulo} (¿es un PDF escaneado?): complete los datos a mano`);
      else textos[TEXTO_DE[x.tipo]] = t;
    }
    return textos;
  }
  // los documentos juntos caben en lo que lee el asistente (config.ia.maxCaracteresDocumento), con un margen para lo que
  // agregan la redacción de datos personales y la de montos; ninguno deja fuera a los demás (repartirTextos)
  const limiteIA = Math.floor((config.ia.maxCaracteresDocumento || 300000) * 0.97);
  const juntar = (textos) => repartirTextos([['ORDEN DE SERVICIO', textos.os], ['TÉRMINOS DE REFERENCIA', textos.tdr], ['CONTRATO', textos.contrato], ['ADENDA', textos.adenda]], limiteIA);
  const NOMBRE_DOC = { 'ORDEN DE SERVICIO': 'la Orden de Servicio', 'TÉRMINOS DE REFERENCIA': 'los Términos de Referencia', CONTRATO: 'el contrato', ADENDA: 'la adenda' };
  /** Advertencia si el asistente no leyó todo: qué documentos se recortaron (o, si no se sabe, que fueron extensos). */
  const avisoExtension = (j, r, advertencias) => {
    if (j.recortados.length) advertencias.push(`Por su extensión, el asistente leyó solo la primera parte de ${j.recortados.map((x) => NOMBRE_DOC[x] || x).join(' y ')}: revise lo propuesto con el documento`);
    else if (r.truncado) advertencias.push('Los documentos son extensos: el asistente leyó solo la primera parte');
  };
  const lleno = (v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);

  /** Lee la OS, el TDR y, si llega, la adenda (PDF temporales) y propone los datos del proyecto; nada se graba. */
  async function leerDocumentos(documentos, ctx) {
    const tomados = tomar(documentos, ctx);
    if (!tomados.length) throw error(400, 'Adjunte la Orden de Servicio y los Términos de Referencia (PDF)');
    const advertencias = [];
    const textos = await leerTextos(tomados, advertencias);
    if (!textos.tdr && !textos.os && !textos.contrato && !textos.adenda) return { origen: null, advertencias, datos_personales_omitidos: 0 };
    const directo = extraerDatosSinIA(textos);
    let propuesta = directo; let origen = 'TEXTO'; let omitidos = 0;
    if (extraerConIA) {
      try {
        // el monto es confidencial: se quita del texto antes de enviarlo al asistente (la OS y la adenda pueden declararlo)
        const j = juntar(textos);
        const r = await extraerConIA({ texto: quitarMontos(j.texto), usuario: { correo: ctx.usuario } }, 'proyecto');
        const ia = r.proyecto || {};
        propuesta = Object.fromEntries(Object.keys({ ...directo, ...ia }).map((k) => [k, lleno(ia[k]) ? ia[k] : directo[k] ?? null]));
        // adenda: lo que lea el asistente prevalece campo por campo sobre la lectura directa
        const a = { ...(directo.adenda || {}) };
        for (const [k, v] of Object.entries(ia.adenda || {})) if (lleno(v)) a[k] = v;
        propuesta.adenda = textos.adenda && Object.values(a).some(lleno) ? a : null;
        origen = 'IA'; omitidos = r.omitidos || 0;
        avisoExtension(j, r, advertencias);
      } catch (e) {
        advertencias.push(`No se pudo usar el asistente de IA (${e.message}): los datos se tomaron del texto de los documentos`);
      }
    }
    if (!propuesta.plazo_dias) advertencias.push('No se identificó el plazo de ejecución: indíquelo para calcular el periodo');
    for (const [k, t] of [['nombre', 'el nombre'], ['objetivo', 'el objetivo'], ['descripcion', 'la descripción']]) if (!propuesta[k]) advertencias.push(`No se identificó ${t}: complételo`);
    return { ...propuesta, origen, advertencias, datos_personales_omitidos: omitidos };
  }

  /** Nombre del contratista en una adenda o un contrato (sin IA): «EL CONTRATISTA / LOCADOR …, identificado…». */
  const contratistaDe = (texto) => {
    const t = String(texto || '').replace(/\s+/g, ' ');
    // la palabra clave sin distinguir mayúsculas; el nombre, con iniciales en mayúscula (palabras con mayúscula inicial)
    const clave = /(?:contratista|locador(?:a)?|consultor(?:a)?|proveedor(?:a)?)\s*[,:]?\s*(?:(?:el|la)\s+)?(?:señor(?:a)?|sr\.?|sra\.?|don|doña)?\s*/ig;
    let m;
    while ((m = clave.exec(t))) {
      const n = /^([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ]+){1,4})\s*(?:,|identificad|con\s+(?:DNI|RUC|D\.N\.I|dni|ruc))/.exec(t.slice(m.index + m[0].length));
      if (n) return n[1].trim(); // en la adenda y el contrato el nombre va en orden natural (nombres y apellidos)
    }
    return null;
  };

  /**
   * «Registrar profesional» en la modalidad contrato con adendas: lee la adenda (o el contrato) del profesional y propone
   * nombres, clave, perfil, número de contrato, expediente, N.° de adenda, periodo, plazo y suscripción. No escribe nada;
   * lo que no se lea se completa a mano. Al asistente el texto va sin datos personales ni importes.
   */
  async function leerDocumentoProfesional(proyecto_id, token, ctx, opciones = {}) {
    const d = await servicio.datos(true);
    const proy = d.proyectos.find((p) => p.proyecto_id === Number(proyecto_id) && p.activo !== 0);
    if (!proy) throw error(404, 'Proyecto no encontrado');
    const archivo = contrataciones.tomarTemporal(token, ctx, 'la adenda o el contrato del profesional');
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const advertencias = [];
    const l = await leerDocumento(archivo.buffer, archivo.nombre).catch(() => null);
    const texto = (l && l.texto) || '';
    if (texto.trim().length < 50) return { origen: null, advertencias: ['No se pudo leer texto del documento (¿es un PDF escaneado?): complete los datos a mano'] };
    const ad = datosAdendaSinIA(texto) || {};
    const directo = {
      nombres: contratistaDe(texto), perfil: null,
      contrato_numero: ad.contrato || ((/contrato\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*([A-Z0-9][\w./-]{1,40})/i.exec(texto) || [])[1] || '').replace(/[.,;:/-]+$/, '') || null,
      expediente: ((/expediente\s*(?:n[°ºo.]*|nro\.?)?\s*:?\s*([A-Z0-9][\w./-]{3,30})/i.exec(texto) || [])[1] || '').replace(/[.,;:/-]+$/, '') || null,
      adenda_numero: ad.numero ? Number(ad.numero) : null, fecha_inicio: ad.fecha_inicio || null, fecha_fin: ad.fecha_fin || null, plazo_dias: ad.plazo_dias || null, fecha_suscripcion: null,
    };
    let propuesta = directo; let origen = 'TEXTO';
    if (extraerConIA) {
      try {
        const r = await extraerConIA({ texto: quitarMontos(texto), usuario: { correo: ctx.usuario } }, 'adenda_profesional');
        const ia = r.profesional || {};
        propuesta = Object.fromEntries(Object.keys(directo).map((k) => [k, lleno(ia[k]) ? ia[k] : directo[k]]));
        origen = 'IA';
        if (r.truncado) advertencias.push('El documento es extenso: el asistente leyó solo la primera parte');
      } catch (e) { advertencias.push(`No se pudo usar el asistente de IA (${e.message}): los datos se tomaron del texto del documento`); }
    }
    // el número de la adenda es el de su título («ADENDA N° 04 AL CONTRATO…»): el documento cita también las adendas
    // anteriores («suscribieron la Adenda N° 03…») y el asistente puede confundirlas; el título manda
    const delTitulo = numeroDelTitulo(texto);
    if (delTitulo && Number(propuesta.adenda_numero) !== delTitulo) propuesta.adenda_numero = delTitulo;
    if (propuesta.fecha_inicio && propuesta.plazo_dias && !propuesta.fecha_fin) propuesta.fecha_fin = finPorPlazo(propuesta.fecha_inicio, propuesta.plazo_dias);
    const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    // nombre propuesto para el campo «Documento» de la adenda
    const n2 = (x) => String(x).padStart(2, '0');
    const documento_ref = propuesta.adenda_numero ? `Adenda N.° ${n2(propuesta.adenda_numero)}${propuesta.contrato_numero ? ` al Contrato N.° ${propuesta.contrato_numero}` : ''}` : null;
    if (opciones.consultor_id) {
      // «Registrar adenda» de un profesional ya registrado: se coteja con su contrato, sus adendas y su nombre
      const c = d.consultores.find((x) => x.consultor_id === Number(opciones.consultor_id) && x.activo !== 0);
      if (!c || c.proyecto_id !== proy.proyecto_id) throw error(404, 'Profesional no encontrado en el proyecto');
      const k = d.contratos.find((x) => x.consultor_id === c.consultor_id && x.activo !== 0);
      if (propuesta.contrato_numero && k && !igual(k.numero, propuesta.contrato_numero)) advertencias.push(`El documento indica el contrato N.° ${propuesta.contrato_numero}, pero el del profesional es el N.° ${k.numero}: revise que sea su adenda`);
      if (propuesta.nombres && !mismaPersona(propuesta.nombres, c.nombres) && !palabrasIncluidas(propuesta.nombres, c.nombres)) advertencias.push(`El documento parece de otra persona (${propuesta.nombres}): el profesional es ${c.nombres}`);
      const previa = k && propuesta.adenda_numero && d.adendas.find((a) => a.contrato_id === k.contrato_id && a.activo !== 0 && a.estado !== 'ANULADA' && Number(a.numero) === Number(propuesta.adenda_numero));
      if (previa) advertencias.push(`La Adenda N.° ${n2(propuesta.adenda_numero)} ya está registrada (${{ EN_TRAMITE: 'en trámite', FIRMADA: 'firmada', ANUNCIADA: 'anunciada', CONCLUIDA: 'concluida' }[previa.estado] || String(previa.estado).toLowerCase()}): si es la misma, actualícela desde la lista en lugar de registrarla otra vez`);
      if (!propuesta.adenda_numero) advertencias.push('No se identificó el número de adenda: complételo');
      if (!propuesta.fecha_inicio) advertencias.push('No se identificó el inicio del periodo: complételo');
      return { origen, documento: archivo.nombre, ...propuesta, documento_ref, advertencias };
    }
    const clave = propuesta.nombres ? sugerirClave(propuesta.nombres, d.consultores.map((c) => c.clave)) : null;
    const repetido = propuesta.contrato_numero && d.contratos.some((k) => igual(k.numero, propuesta.contrato_numero));
    if (repetido) advertencias.push(`El contrato N.° ${propuesta.contrato_numero} ya está registrado: si es otro profesional, revise el número`);
    for (const [k, t] of [['nombres', 'los nombres y apellidos'], ['fecha_inicio', 'el inicio del periodo'], ['contrato_numero', 'el número de contrato']]) if (!propuesta[k]) advertencias.push(`No se identificó ${t}: complételo`);
    return { origen, documento: archivo.nombre, ...propuesta, documento_ref, clave, advertencias };
  }

  /**
   * «Registrar Orden de Servicio»: lee la OS y el TDR (los del proyecto con «PROYECTO» o PDF temporales) y propone
   * el profesional, el número, el expediente, el objeto, el monto, el plazo y los entregables; nada se graba.
   * El monto se lee sin IA y al asistente se le envía el texto sin importes ni datos personales.
   */
  async function leerOrdenServicio(proyecto_id, documentos, ctx) {
    const d = await servicio.datos();
    const proy = d.proyectos.find((p) => p.proyecto_id === Number(proyecto_id) && p.activo !== 0 && p.activo !== false);
    if (!proy) throw error(404, 'Proyecto no encontrado');
    const docs = documentos || {};
    const tomados = DOCUMENTOS.filter(([t]) => docs[t]).map(([tipo, rotulo]) => ({ tipo, rotulo, archivo: contrataciones.tomarDocumento(docs[tipo], proy, tipo, ctx, rotulo) }));
    if (!tomados.length) throw error(400, 'Adjunte la Orden de Servicio y los Términos de Referencia (PDF)');
    const advertencias = [];
    const textos = await leerTextos(tomados, advertencias);
    if (!textos.tdr && !textos.os) return { origen: null, advertencias, datos_personales_omitidos: 0 };
    const claves = d.consultores.map((c) => c.clave);
    const directo = extraerOrdenServicioSinIA({ ...textos, claves });
    let propuesta = directo; let origen = 'TEXTO'; let omitidos = 0;
    if (extraerConIA) {
      try {
        const j = juntar(textos);
        const r = await extraerConIA({ texto: quitarMontos(j.texto), usuario: { correo: ctx.usuario } }, 'orden_servicio');
        const ia = { ...(r.orden || {}) };
        delete ia.monto; delete ia.clave; // el monto solo se lee del texto; la clave se calcula aquí
        propuesta = Object.fromEntries(Object.keys({ ...directo, ...ia }).map((k) => [k, lleno(ia[k]) ? ia[k] : directo[k] ?? null]));
        // La persona contratada es la del campo «Señor(es)» de la OS: la IA solo puede reordenar ese nombre, no cambiarlo
        if (directo.nombres) {
          if (lleno(ia.nombres) && !mismaPersona(ia.nombres, directo.nombres)) advertencias.push(`El asistente propuso «${ia.nombres}», pero la Orden de Servicio indica «${proveedorDeOS(textos.os)}» en «Señor(es)»: se usó el de la Orden de Servicio`);
          propuesta.nombres = lleno(ia.nombres) && mismaPersona(ia.nombres, directo.nombres) ? ia.nombres : directo.nombres;
        }
        for (const [k, t] of [['numero', 'el N.° de Orden de Servicio'], ['expediente', 'el expediente']]) {
          if (directo[k] && lleno(ia[k]) && String(ia[k]) !== String(directo[k])) advertencias.push(`Verifique ${t}: el asistente leyó «${ia[k]}» y el texto de la Orden de Servicio dice «${directo[k]}»`);
        }
        propuesta.clave = sugerirClave(propuesta.nombres, claves) || directo.clave;
        origen = 'IA'; omitidos = r.omitidos || 0;
        avisoExtension(j, r, advertencias);
      } catch (e) {
        advertencias.push(`No se pudo usar el asistente de IA (${e.message}): los datos se tomaron del texto de los documentos`);
      }
    }
    const repetida = propuesta.numero && d.contratos.some((k) => k.activo !== 0 && k.activo !== false && String(k.numero).toLowerCase() === String(propuesta.numero).toLowerCase());
    if (repetida) advertencias.push(`La Orden de Servicio N.° ${propuesta.numero} ya está registrada: si es otra contratación, adjunte su Orden de Servicio y su TDR`);
    for (const [k, t] of [['numero', 'el número de la Orden de Servicio'], ['nombres', 'el nombre del profesional'], ['monto', 'el monto'], ['plazo_dias', 'el plazo total']]) if (!propuesta[k]) advertencias.push(`No se identificó ${t}: complételo`);
    if (!lleno(propuesta.entregables)) advertencias.push('No se identificaron entregables: regístrelos a mano');
    else if (propuesta.plazo_dias) {
      const { errores, advertencias: adv } = validarEntregables({ plazo_dias: propuesta.plazo_dias, entregables: propuesta.entregables.filter((x) => x.plazo_dias) });
      advertencias.push(...errores, ...adv);
    }
    return { ...propuesta, repetida: !!repetida, origen, advertencias, datos_personales_omitidos: omitidos };
  }

  /**
   * Documentos de un profesional que aún no tiene proyecto (registro del proyecto continuo, paso 2): uno o más PDF —TDR,
   * Orden de Servicio, adenda(s) o contrato—, cada uno con su tipo o reconocido por su nombre y su texto. Propone
   * nombres, clave, perfil, N.° de la OS o del contrato, la adenda más reciente, plazo y entregables, y un `contexto`
   * breve (perfil, objeto y entregables, sin datos personales ni montos) para cruzarlo con la línea base. No escribe.
   * entrada: [{ token, tipo? }]
   */
  async function leerProfesional(entrada, ctx) {
    const lista = Array.isArray(entrada) ? entrada.filter((x) => x && x.token) : [];
    if (!lista.length) throw error(400, 'Adjunte al menos un documento del profesional: TDR, Orden de Servicio, adenda o contrato (PDF)');
    if (lista.length > 8) throw error(400, 'Adjunte hasta 8 documentos por profesional');
    if (!leerDocumento) throw error(503, 'La lectura de documentos no está disponible');
    const d = await servicio.datos(true);
    const claves = d.consultores.map((c) => c.clave);
    const advertencias = []; const documentos = [];
    const textos = { os: [], tdr: [], adenda: [], contrato: [] };
    const CLAVE = { ORDEN_SERVICIO: 'os', TDR: 'tdr', ADENDA: 'adenda', CONTRATO: 'contrato' };
    for (const x of lista) {
      const archivo = contrataciones.tomarTemporal(x.token, ctx, 'el documento del profesional');
      const l = await leerDocumento(archivo.buffer, archivo.nombre).catch(() => null);
      const texto = (l && l.texto) || '';
      const tipo = CLAVE[x.tipo] ? x.tipo : tipoDeDocumento(archivo.nombre, texto);
      documentos.push({ token: x.token, nombre: archivo.nombre, tipo, leido: texto.trim().length >= 50 });
      if (texto.trim().length < 50) { advertencias.push(`No se pudo leer texto de ${archivo.nombre} (¿es un PDF escaneado?): complete los datos a mano`); continue; }
      if (!tipo) { advertencias.push(`No se reconoció qué documento es ${archivo.nombre}: indique si es TDR, Orden de Servicio, adenda o contrato`); continue; }
      textos[CLAVE[tipo]].push(texto);
    }
    const r = { origen: 'TEXTO', documentos, advertencias };
    if (textos.os.length || textos.tdr.length) {
      const os = textos.os.join('\n\n'); const tdr = textos.tdr.join('\n\n');
      const directo = extraerOrdenServicioSinIA({ os, tdr, claves });
      let o = directo;
      if (extraerConIA) {
        try {
          const j = juntar({ os, tdr });
          const res = await extraerConIA({ texto: quitarMontos(j.texto), usuario: { correo: ctx.usuario } }, 'orden_servicio');
          const ia = { ...(res.orden || {}) }; delete ia.monto; delete ia.clave; // el monto solo se lee del texto
          o = Object.fromEntries(Object.keys({ ...directo, ...ia }).map((k) => [k, lleno(ia[k]) ? ia[k] : directo[k] ?? null]));
          if (directo.nombres) o.nombres = lleno(ia.nombres) && mismaPersona(ia.nombres, directo.nombres) ? ia.nombres : directo.nombres; // manda la OS
          r.origen = 'IA';
          avisoExtension(j, res, advertencias);
        } catch (e) { advertencias.push(`No se pudo usar el asistente de IA (${e.message}): los datos se tomaron del texto de los documentos`); }
      }
      Object.assign(r, { nombres: o.nombres || null, perfil: o.perfil || null, numero_os: textos.os.length ? o.numero || null : null, expediente: o.expediente || null,
        titulo_tdr: o.titulo_tdr || null, monto: o.monto || null, plazo_dias: o.plazo_dias || null, entregables: Array.isArray(o.entregables) ? o.entregables : [] });
    }
    if (textos.adenda.length || textos.contrato.length) {
      // la adenda más reciente (el mayor número de su título) es la vigente; sin adenda, el contrato
      const adendas = textos.adenda.map((t) => ({ t, ad: datosAdendaSinIA(t) || {}, n: numeroDelTitulo(t) })).map((x) => ({ ...x, n: x.n || Number(x.ad.numero) || 0 })).sort((a, b) => b.n - a.n);
      const base = adendas.length ? adendas[0] : { t: textos.contrato[0], ad: datosAdendaSinIA(textos.contrato[0]) || {}, n: 0 };
      if (!r.nombres) r.nombres = contratistaDe(base.t) || (textos.contrato[0] ? contratistaDe(textos.contrato[0]) : null);
      r.numero_contrato = base.ad.contrato || ((/contrato\s*(?:nro\.?|n[uú]mero|n[°ºo.]*)\s*:?\s*([A-Z0-9][\w./-]{1,40})/i.exec(textos.contrato[0] || base.t) || [])[1] || '').replace(/[.,;:/-]+$/, '') || null;
      if (adendas.length) {
        const a = base.ad;
        r.adenda = { numero: base.n || null, fecha_inicio: a.fecha_inicio || null, plazo_dias: a.plazo_dias || null, fecha_fin: a.fecha_fin || (a.fecha_inicio && a.plazo_dias ? finPorPlazo(a.fecha_inicio, a.plazo_dias) : null) };
        if (adendas.length > 1) advertencias.push(`Se adjuntaron ${adendas.length} adendas: se toma la N.° ${String(base.n).padStart(2, '0')} como la vigente`);
      }
    }
    // objeto del servicio que declara la adenda o el contrato («… el servicio de analista programador para …»)
    if (textos.adenda.length || textos.contrato.length) {
      const t = [...textos.adenda, ...textos.contrato].join(' ').replace(/\s+/g, ' ');
      const m = /servicios?\s+(?:de|para|como)\s+([^.;]{10,300})/i.exec(t);
      if (m) r.objeto = m[1].trim();
    }
    if (r.nombres) r.clave = sugerirClave(r.nombres, claves);
    if (!r.nombres) advertencias.push('No se identificó el nombre del profesional: escríbalo');
    // para el asistente de la línea base: perfil, objeto y entregables (sin datos personales ni montos)
    r.contexto = quitarMontos([r.perfil, r.titulo_tdr, r.objeto, (r.entregables || []).map((e) => e.nombre).filter(Boolean).join('; ')].filter(Boolean).join(' · ')).slice(0, 1500) || null;
    return r;
  }

  return { registrar, actualizar, leerDocumentos, leerOrdenServicio, leerDocumentoProfesional, leerProfesional };
}

/** Tipo de un documento del profesional por su nombre de archivo y, si no, por el comienzo de su texto. */
function tipoDeDocumento(nombre, texto = '') {
  const n = String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\btdr\b|terminos?[\s_-]*de[\s_-]*referencia/.test(n)) return 'TDR';
  if (/adenda/.test(n)) return 'ADENDA';
  if (/orden[\s_-]*de[\s_-]*servicio|\bos[\s_-]*\d|^os\b/.test(n)) return 'ORDEN_SERVICIO';
  if (/contrato/.test(n)) return 'CONTRATO';
  const t = String(texto || '').slice(0, 1500).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/ADENDA\s*(N|NRO|NUMERO)?[^A-Z]{0,8}\d{1,3}\s+AL\s+CONTRATO/.test(t)) return 'ADENDA';
  if (/TERMINOS\s+DE\s+REFERENCIA/.test(t)) return 'TDR';
  if (/ORDEN\s+DE\s+SERVICIO/.test(t)) return 'ORDEN_SERVICIO';
  if (/\bCONTRATO\b/.test(t)) return 'CONTRATO';
  return null;
}

module.exports = { crearProyectos, repartirTextos, tipoDeDocumento, extraerDatosSinIA, datosAdendaSinIA, aFechaTexto, extraerOrdenServicioSinIA, proveedorDeOS, ordenarNombre, mismaPersona, sugerirClave, quitarMontos, aMonto, finPorPlazo, plazoDe };
