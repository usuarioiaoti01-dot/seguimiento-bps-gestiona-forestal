'use strict';
/**
 * Seguimiento Actividades Gestiona Forestal 2026
 * Servidor web: API REST + interfaz estática (carpeta public/).
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { crearRepositorio } = require('./datos');
const { crearServicio } = require('./servicio');
const { crearAgente } = require('./ia/agente');
const seg = require('./seguridad');
const { hoyLima, aDia } = require('./motor/calendario');
const { validarEntregables } = require('./motor/plazos');
const { crearPlanesPdf } = require('./planes-pdf');
const { crearDocumentos } = require('./documentos');
const { leer: leerArchivo } = require('./documentos/lector');
const { crearFormulacion } = require('./formulacion');
const { crearActividadDocs } = require('./actividad-docs');
const { plantillaXlsx } = require('./documentos/plantilla');
const { crearAlmacen } = require('./documentos/almacen');
const permisos = require('./permisos');
const modalidades = require('./modalidades');
const { crearContrataciones } = require('./contrataciones');
const { crearProyectos, quitarMontos, sugerirClave } = require('./proyectos');
const { crearLineaBase } = require('./linea-base');
const { crearLectorEntregables } = require('./documentos/entregable');
const { crearSupervision } = require('./supervision');
const { construirPortafolio, totalesMonto } = require('./motor/portafolio');
const { crearCierre } = require('./cierre');
const { construirReporte, generarPdfReporte, rangoMes } = require('./reporte-mensual');
const { construirExpediente } = require('./documentos/expediente');
const { crearAlertasCorreo, crearReporteCorreo } = require('./correo');
const { crearSsoGoogle, COOKIE_OAUTH } = require('./sso-google');

async function crearApp() {
  // El repositorio va envuelto: toda escritura respeta el alcance por proyecto del usuario (permisos.js, db/15)
  let servicio = null;
  const proyectoDeConsultor = async (id) => {
    let d = await servicio.datos();
    let c = d.consultores.find((x) => x.consultor_id === Number(id));
    if (!c) { d = await servicio.datos(true); c = d.consultores.find((x) => x.consultor_id === Number(id)); }
    return c && c.proyecto_id ? Number(c.proyecto_id) : null;
  };
  const repo = permisos.envolverRepositorio(await crearRepositorio(), { proyectoDeConsultor, datos: (forzar) => servicio.datos(forzar) });
  servicio = crearServicio(repo);
  const agente = crearAgente({ servicio });
  await seg.asegurarAdministrador(repo);
  await servicio.recalculoDiario();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.confiarProxy);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    });
    next();
  });
  // Las respuestas de la API no se guardan en caché ni se revalidan (sin ETag): detrás del proxy de IIS una consulta
  // condicional recibía «304» aunque la aplicación respondiera otra cosa, y el navegador reutilizaba la respuesta vieja
  // (p. ej. /api/auth/yo seguía pidiendo elegir el perfil ya elegido). También evita dejar datos confidenciales en caché.
  app.set('etag', false);
  app.use('/api', (req, res, next) => { res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' }); next(); });
  app.use(seg.leerSesion);
  // El perfil, el vínculo con el profesional y el estado de la cuenta se leen de la base en cada petición:
  // desactivar una cuenta, cambiar su perfil o restablecer su clave surte efecto de inmediato.
  app.use('/api', async (req, res, next) => {
    if (!req.usuario) return next();
    try {
      const u = await repo.buscarUsuarioId(req.usuario.id);
      if (!u || !u.activo) { res.clearCookie(seg.COOKIE, { path: '/' }); req.usuario = null; return next(); }
      // perfil elegido al ingresar (Director OTI o Administrador en la misma cuenta); sin elegir, actúa con el de la cuenta
      const perfiles = seg.perfilesDe(u);
      const elegido = perfiles.includes(req.usuario.perfil) ? req.usuario.perfil : null;
      const perfil = elegido || u.rol;
      Object.assign(req.usuario, { correo: u.correo, nombre: u.nombre, rol: seg.rolDePerfil(perfil), perfil, perfiles, perfilElegido: elegido, elegirPerfil: perfiles.length > 1 && !elegido, consultor_id: u.consultor_id ?? null, cambiar: !!u.debe_cambiar_clave });
      // proyectos de su equipo: un Jefe de Proyecto solo escribe en ellos (se leen en cada petición, como el perfil)
      req.usuario.proyectos = u.rol === 'JEFE_PROYECTO' ? await repo.proyectosDeUsuario(u.usuario_id) : [];
      next();
    } catch (err) { next(err); }
  });
  app.use('/api', seg.exigirCabeceraApp);

  // Perfil PROFESIONAL: solo su ficha, el PDF de su plan, su bitácora, el asistente (acotado a su información)
  // y las acciones ejecutadas de sus actividades (con su avance y documentos). Todo lo demás se rechaza aquí, antes de la ruta.
  app.use('/api', async (req, res, next) => {
    if (!req.usuario || req.usuario.rol !== 'PROFESIONAL' || req.path.startsWith('/auth/')) return next();
    const mio = req.usuario.consultor_id;
    const denegar = (msg = 'Su perfil solo permite consultar y actualizar su propia información') => res.status(403).json({ error: msg });
    try {
      if (!mio) return denegar('Su cuenta no está vinculada a un profesional');
      const p = req.path; const m = req.method; let g;
      if (m === 'GET' && p === '/parametros') return next();
      if (p.startsWith('/formulacion/')) return next(); // formular su plan; el servicio exige que sea el suyo y su etapa
      if (m === 'POST' && p === '/ia/mensaje') return next();
      if (m === 'POST' && (g = p.match(/^\/consultores\/(\d+)\/alertas\/(vistas|restaurar)$/))) return Number(g[1]) === mio ? next() : denegar(); // quitar o restaurar alertas de su propia lista
      if (m === 'GET' && (g = p.match(/^\/consultores\/(\d+)$/))) return Number(g[1]) === mio ? next() : denegar();
      if (m === 'GET' && p === '/bitacora') return String(req.query.consultor_id) === String(mio) ? next() : denegar();
      if (m === 'GET' && (g = p.match(/^\/planes\/(\d+)\/pdf$/))) {
        const plan = (await servicio.datos()).planes.find((x) => x.plan_id === Number(g[1]));
        return plan && plan.consultor_id === mio ? next() : denegar();
      }
      // acciones ejecutadas de sus actividades (el servicio verifica que la actividad sea suya) y sus documentos
      if ((m === 'GET' || m === 'POST') && /^\/actividades\/\d+\/acciones$/.test(p)) return next();
      if (m === 'PUT' && /^\/actividades\/\d+\/acciones\/\d+$/.test(p)) return next(); // editar una acción que él registró
      if (m === 'POST' && p === '/acciones/temporales') return next();
      if (m === 'GET' && (g = p.match(/^\/documentos\/(\d+)\/(?:archivo|contenido)$/))) {
        const f = almacen.buscar(g[1]);
        return f && !f.confidencial && f.entidad === 'parte_diario' && Number(f.consultor_id) === mio ? next() : denegar();
      }
      // el plan en seguimiento no se edita: el avance se registra con «Acciones» (queda la acción, su fecha y sus documentos)
      if (m === 'PATCH' && /^\/actividades\/\d+(?:\/subactividades\/\d+)?$/.test(p)) return denegar('El plan en seguimiento no se edita: registre lo que hizo y su avance con «Acciones» de cada actividad');
      return denegar();
    } catch (err) { return next(err); }
  });

  // Perfil JEFE_PROYECTO: solo ve los proyectos que tiene designados (su equipo, db/15; decisión del 17/12/2026). Solo el
  // Director OTI y el Administrador ven todos a la vez. Toda petición que nombra un registro de otro proyecto (en la
  // ruta, en la consulta o en el cuerpo) se rechaza aquí, antes de la ruta; las listas se filtran en cada ruta
  // (permisos.proyectosVisibles). Las escrituras las sigue vigilando además el repositorio envuelto (permisos.js).
  const RECURSOS_JEFE = [
    [/^\/proyectos\/(\d+)(?:\/|$)/, 'proyecto'], [/^\/consultores\/(\d+)(?:\/|$)/, 'consultor'],
    [/^\/formulacion\/actividades\/(\d+)(?:\/|$)/, 'actividad'], [/^\/formulacion\/(\d+)(?:\/|$)/, 'consultor'],
    [/^\/planes\/(\d+)(?:\/|$)/, 'plan_trabajo'], [/^\/adendas\/(\d+)(?:\/|$)/, 'adenda'], [/^\/contratos\/(\d+)(?:\/|$)/, 'contrato'],
    [/^\/actividades\/(\d+)(?:\/|$)/, 'actividad'], [/^\/entregables\/(\d+)(?:\/|$)/, 'entregable_servicio'],
    [/^\/linea-base\/(\d+)(?:\/|$)/, 'linea_base_entregable'], [/^\/controles-cambio\/(\d+)(?:\/|$)/, 'control_cambio'],
  ];
  app.use('/api', async (req, res, next) => {
    if (!req.usuario || req.usuario.rol !== 'JEFE_PROYECTO' || req.path.startsWith('/auth/')) return next();
    try {
      const pedidos = []; // [entidad, id]
      const p = req.path; let g;
      for (const [re, entidad] of RECURSOS_JEFE) { if ((g = p.match(re))) { pedidos.push([entidad, g[1]]); break; } }
      if ((g = p.match(/^\/historial\/([a-z_]+)\/(\d+)$/))) pedidos.push([g[1], g[2]]);
      const num = (v) => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
      const b = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body : {};
      for (const fuente of [req.query || {}, b]) {
        if (num(fuente.proyecto_id) !== null) pedidos.push(['proyecto', num(fuente.proyecto_id)]);
        if (num(fuente.consultor_id) !== null) pedidos.push(['consultor', num(fuente.consultor_id)]);
      }
      if (req.query && req.query.entidad && num(req.query.entidad_id) !== null) pedidos.push([String(req.query.entidad), num(req.query.entidad_id)]);
      if (p === '/simular' && Array.isArray(b.cambios)) for (const c of b.cambios) if (num(c && c.actividad_id) !== null) pedidos.push(['actividad', num(c.actividad_id)]);
      if ((g = p.match(/^\/documentos\/(\d+)\/(?:archivo|contenido)$/))) {
        const f = almacen.buscar(g[1]);
        if (f && !permisos.puedeVerProyecto(req.usuario, f.proyecto_id)) return res.status(403).json({ error: permisos.MENSAJE_LECTURA });
      }
      for (const [entidad, id] of pedidos) {
        if (entidad === 'proyecto') { if (!permisos.puedeVerProyecto(req.usuario, id)) return res.status(403).json({ error: permisos.MENSAJE_LECTURA }); continue; }
        const proys = await repo.proyectosDeRegistro(entidad, id); // null: no existe (la ruta responde 404) o la entidad no es de proyecto
        if (proys && proys.some((x) => !permisos.puedeVerProyecto(req.usuario, x))) return res.status(403).json({ error: permisos.MENSAJE_LECTURA });
      }
      return next();
    } catch (err) { return next(err); }
  });

  // Almacén documental único (db/14): los PDF nuevos van a DOCUMENTOS_RAIZ con sus metadatos en sgf.documento;
  // los que ya estaban en las carpetas anteriores se siguen encontrando (adaptador `coleccion`).
  const almacen = crearAlmacen({
    repo, resolverProyecto: proyectoDeConsultor,
    raices: { ALMACEN: config.almacen, PLANES_PDF: config.planesPdf, ADENDAS_PDF: config.adendasPdf, ACTIVIDADES_PDF: config.actividadesPdf, CONTRATOS_PDF: config.contratosPdf, PLANES_ORIGEN: config.planesOrigen, DOCUMENTOS: config.documentos },
  });
  await almacen.cargar();
  const planesPdf = almacen.coleccion({ tipo: 'PLAN_TRABAJO', entidad: 'plan_trabajo', legado: crearPlanesPdf({ dir: config.planesPdf }) });
  const adendasPdf = almacen.coleccion({ tipo: 'ADENDA', entidad: 'adenda', legado: crearPlanesPdf({ dir: config.adendasPdf, prefijo: 'adenda' }) });
  // Orden de Servicio o contrato del personal: confidencial (monto, datos del contratado), decisión D4 y criterio C10
  const contratosPdf = almacen.coleccion({ tipos: ['ORDEN_SERVICIO', 'CONTRATO'], entidad: 'contrato', legado: crearPlanesPdf({ dir: config.contratosPdf, prefijo: 'contrato' }), confidencial: true });
  const tdrPdf = almacen.coleccion({ tipo: 'TDR', entidad: 'contrato', legado: crearPlanesPdf({ dir: config.contratosPdf, prefijo: 'tdr' }) }); // Términos de Referencia
  const documentos = crearDocumentos({ servicio, repo, dir: config.documentos, adendasPdf, almacen, extraerConIA: (a) => agente.extraerDocumento(a) });
  const actividadDocs = crearActividadDocs({ dir: config.actividadesPdf });
  const formulacion = crearFormulacion({ servicio, repo, docs: actividadDocs, planesPdf, almacen, leerDocumento: leerArchivo, extraerPlanConIA: config.ia.claveApi ? (a) => agente.extraerDocumento({ ...a, modo: a.modo || 'plan' }) : null, dirOrigen: config.planesOrigen });
  const ctxF = (req) => ({ ...ctx(req), consultor_id: req.usuario.consultor_id, proyectos: req.usuario.rol === 'JEFE_PROYECTO' ? req.usuario.proyectos || [] : undefined });
  const ctx = (req) => ({ usuario: req.usuario.correo, nombre: req.usuario.nombre, rol: req.usuario.rol, origen: 'UI', motivo: (req.body && req.body.motivo) || null });
  // Cada manejador corre dentro del alcance del usuario (permisos.js): el repositorio rechaza escrituras fuera de su equipo
  const h = (fn) => (req, res, next) => permisos.ejecutarConAlcance(permisos.alcanceDe(req.usuario), () => Promise.resolve().then(() => fn(req, res)))
    .then((r) => { if (!res.headersSent) res.json(r ?? { ok: true }); }).catch(next);
  const contrataciones = crearContrataciones({ servicio, repo, almacen, leerDocumento: leerArchivo, extraerTdrConIA: (a) => agente.extraerDocumento({ ...a, modo: 'tdr' }), cronograma: formulacion });
  const supervision = crearSupervision({ servicio, repo, almacen, contrataciones });
  const lineaBase = crearLineaBase({ servicio, repo, almacen, contrataciones, leerDocumento: leerArchivo, quitarMontos, extraerConIA: config.ia.claveApi ? (a, modo) => agente.extraerDocumento({ ...a, modo }) : null,
    seleccionarConIA: config.ia.claveApi ? (a) => agente.seleccionarLineaBase(a) : null });
  const proyectos = crearProyectos({ servicio, almacen, contrataciones, lineaBase, leerDocumento: leerArchivo, extraerConIA: config.ia.claveApi ? (a, modo = 'proyecto') => agente.extraerDocumento({ ...a, modo }) : null });
  const lectorEntregables = crearLectorEntregables({ servicio, contrataciones, leerDocumento: leerArchivo, extraerConIA: config.ia.claveApi ? (a, modo) => agente.extraerDocumento({ ...a, modo }) : null });
  const cierre = crearCierre({ servicio, repo, almacen, contrataciones });
  // El monto de la Orden de Servicio es confidencial (D4): solo el Director OTI y el equipo del proyecto lo ven
  const verMonto = async (req, consultorId) => permisos.puedeVerConfidencial(req.usuario, consultorId ? await proyectoDeConsultor(consultorId) : null);
  const sinMonto = (k) => { if (k) delete k.monto; return k; };
  const motivoDe = (req) => { let m = ''; try { m = decodeURIComponent(req.get('X-Motivo') || '').trim(); } catch { /* cabecera mal codificada */ } return m; };
  const nombreDe = (req) => { let n = ''; try { n = decodeURIComponent(req.get('X-Nombre') || '').trim(); } catch { /* cabecera mal codificada */ } return n.slice(0, 200); };

  // Recalcular una vez al día con la primera consulta
  let ultimoDia = hoyLima();
  app.use('/api', (req, _res, next) => {
    const hoy = hoyLima();
    if (hoy !== ultimoDia) { ultimoDia = hoy; servicio.recalculoDiario().catch((e) => console.error('[recalculo diario]', e.message)); }
    next();
  });

  // ------------------------------------------------------------ autenticación
  app.post('/api/auth/ingresar', seg.limitarIngreso, h(async (req, res) => {
    const { correo, clave } = req.body || {};
    const u = correo ? await repo.buscarUsuario(String(correo).trim()) : null;
    const ok = u && u.activo && (await seg.bcrypt.compare(String(clave || ''), u.clave_hash));
    if (!ok) { res.status(401).json({ error: 'Correo o clave incorrectos' }); return; }
    req.limpiarIntentos();
    await repo.actualizarUsuario(u.usuario_id, { ultimo_acceso: new Date() });
    seg.emitirSesion(res, u);
    await repo.registrarBitacora({ usuario: u.correo, entidad: 'sesion', accion: 'ACCESO', origen: 'UI' });
    const perfiles = seg.perfilesDe(u);
    return { usuario: { correo: u.correo, nombre: u.nombre, rol: u.rol, perfil: u.rol, perfiles, elegirPerfil: perfiles.length > 1, cambiarClave: !!u.debe_cambiar_clave } };
  }));
  app.post('/api/auth/salir', (req, res) => { res.clearCookie(seg.COOKIE, { path: '/' }); res.json({ ok: true }); });

  // Ingreso con Google Workspace (sso-google.js). Solo cuentas ya creadas por el Administrador y activas.
  const sso = crearSsoGoogle({ config: config.sso, secreto: seg.claveDerivada('oauth') });
  const COOKIE_SSO = { path: '/api/auth/google' };
  app.get('/api/auth/opciones', (req, res) => res.json({ google: sso.activo(), dominio: config.sso.dominio }));
  app.get('/api/auth/google', (req, res) => {
    if (!sso.activo()) return res.status(404).json({ error: 'El ingreso con Google no está habilitado' });
    const { url, cookie } = sso.iniciar();
    res.cookie(COOKIE_OAUTH, cookie, { ...COOKIE_SSO, httpOnly: true, sameSite: 'lax', secure: config.sesion.cookieSegura, maxAge: 10 * 60000 });
    return res.redirect(302, url);
  });
  app.get('/api/auth/google/retorno', seg.limitarIngreso, async (req, res) => {
    const volver = (codigo) => res.redirect(302, `/?sso_error=${encodeURIComponent(codigo)}`);
    const cookie = req.cookies && req.cookies[COOKIE_OAUTH];
    res.clearCookie(COOKIE_OAUTH, COOKIE_SSO);
    try {
      const g = await sso.retorno({ code: req.query.code, state: req.query.state, error: req.query.error, cookie });
      const u = await repo.buscarUsuario(g.correo);
      if (!u || !u.activo) {
        await repo.registrarBitacora({ usuario: g.correo, entidad: 'sesion', accion: 'ACCESO_RECHAZADO', origen: 'UI', motivo: `Ingreso con Google: ${u ? 'cuenta desactivada' : 'cuenta no registrada en la aplicación'}` });
        return volver(u ? 'inactivo' : 'no_registrado');
      }
      req.limpiarIntentos();
      const cambios = { ultimo_acceso: new Date() };
      // Si tenía una clave temporal sin cambiar, deja de valer: quien entra con Google no la necesita y nadie más debe usarla
      if (u.debe_cambiar_clave) Object.assign(cambios, { clave_hash: await seg.bcrypt.hash(require('crypto').randomBytes(32).toString('hex'), 11), debe_cambiar_clave: 0 });
      await repo.actualizarUsuario(u.usuario_id, cambios);
      seg.emitirSesion(res, { ...u, debe_cambiar_clave: 0 });
      await repo.registrarBitacora({ usuario: u.correo, entidad: 'sesion', accion: 'ACCESO', origen: 'UI', motivo: 'Ingreso con Google Workspace' });
      return res.redirect(302, '/');
    } catch (err) {
      if (!err.codigo || err.codigo === 'google') console.warn('[sso google]', err.message);
      return volver(err.codigo || 'google');
    }
  });
  const datosSesion = (x) => ({ correo: x.correo, nombre: x.nombre, rol: x.rol, perfil: x.perfil, perfiles: x.perfiles, elegirPerfil: !!x.elegirPerfil, consultor_id: x.consultor_id ?? null, proyectos: x.proyectos || [], cambiarClave: !!x.cambiar });
  app.get('/api/auth/yo', (req, res) => {
    if (!req.usuario) return res.status(401).json({ error: 'Sesión no iniciada' });
    res.json({ usuario: datosSesion(req.usuario), ia: !!config.ia.claveApi, modo: repo.tipo });
  });
  // Elegir el perfil con el que se accede (cuentas con más de uno: Director OTI y Administrador). Queda en la sesión.
  const NOMBRE_PERFIL = { DIRECTOR_OTI: 'Director OTI', ADMIN: 'Administrador', JEFE_PROYECTO: 'Jefe de Proyecto', PROFESIONAL: 'Profesional' };
  app.post('/api/auth/perfil', seg.requiere('LECTOR'), h(async (req, res) => {
    const perfil = String((req.body || {}).perfil || '');
    if (!req.usuario.perfiles.includes(perfil)) { res.status(400).json({ error: 'Su cuenta no tiene ese perfil' }); return; }
    const u = await repo.buscarUsuarioId(req.usuario.id);
    seg.emitirSesion(res, u, perfil);
    await repo.registrarBitacora({ usuario: u.correo, entidad: 'sesion', accion: 'ACCESO', origen: 'UI', motivo: `Ingresó con el perfil ${NOMBRE_PERFIL[perfil]}` });
    return { usuario: datosSesion({ ...req.usuario, rol: seg.rolDePerfil(perfil), perfil, elegirPerfil: false }) };
  }));
  app.post('/api/auth/cambiar-clave', seg.requiere('LECTOR'), h(async (req, res) => {
    const { actual, nueva } = req.body || {};
    const u = await repo.buscarUsuarioId(req.usuario.id);
    if (!u || !(await seg.bcrypt.compare(String(actual || ''), u.clave_hash))) { res.status(400).json({ error: 'La clave actual no es correcta' }); return; }
    if (!seg.claveValida(nueva)) { res.status(400).json({ error: 'La nueva clave debe tener al menos 10 caracteres, con letras y números' }); return; }
    const act = await repo.actualizarUsuario(u.usuario_id, { clave_hash: await seg.bcrypt.hash(nueva, 11), debe_cambiar_clave: 0 });
    seg.emitirSesion(res, { ...u, ...act, debe_cambiar_clave: 0 }, req.usuario.perfilElegido);
    return { ok: true };
  }));

  // ------------------------------------------------------------ usuarios (solo el Administrador)
  const esAdminPrincipal = (correo) => !!config.admin.correo && String(correo).toLowerCase() === config.admin.correo.trim().toLowerCase();
  const correoValido = (c) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c || '').trim());
  const err400 = (msg, estado = 400) => Object.assign(new Error(msg), { estado });
  /** Perfil PROFESIONAL: exige un consultor existente y sin otra cuenta; los demás perfiles no se vinculan. */
  async function vinculo(rol, consultorId, exceptoUsuarioId = null) {
    if (rol !== 'PROFESIONAL') return null;
    const id = Number(consultorId);
    const c = id && (await servicio.datos()).consultores.find((x) => x.consultor_id === id && x.activo !== 0 && x.activo !== false);
    if (!c) throw err400('Seleccione el profesional al que pertenece la cuenta');
    if ((await repo.listarUsuarios()).some((u) => u.consultor_id === id && u.usuario_id !== exceptoUsuarioId)) throw err400('Ese profesional ya tiene una cuenta', 409);
    return c;
  }
  // director_oti: 1 si la cuenta también ingresa como Director OTI (el administrador principal, siempre); principal: no se degrada
  const conPerfiles = (u) => ({ ...u, director_oti: seg.perfilesDe(u).includes(seg.DIRECTOR_OTI) ? 1 : 0, principal: esAdminPrincipal(u.correo) });
  app.get('/api/usuarios', seg.requiere('ADMIN'), h(async () => (await repo.listarUsuarios()).map(conPerfiles)));
  app.post('/api/usuarios', seg.requiere('ADMIN'), h(async (req) => {
    const { correo, rol, consultor_id } = req.body || {};
    if (!correoValido(correo) || !seg.PERFILES.includes(rol)) throw err400('Correo y perfil válidos son obligatorios');
    const c = await vinculo(rol, consultor_id);
    const nombre = String((req.body && req.body.nombre) || (c && c.nombres) || '').trim();
    if (!nombre) throw err400('El nombre es obligatorio');
    if (req.body.director_oti && rol !== 'ADMIN') throw err400('Solo la cuenta de un Administrador puede tener también el perfil Director OTI');
    const director_oti = rol === 'ADMIN' && req.body.director_oti ? 1 : 0;
    const temporal = seg.generarClaveTemporal();
    const u = await repo.crearUsuario({ correo: correo.trim().toLowerCase(), nombre, rol, director_oti, consultor_id: c ? c.consultor_id : null, clave_hash: await seg.bcrypt.hash(temporal, 11), debe_cambiar_clave: 1 });
    await repo.registrarBitacora({ usuario: req.usuario.correo, entidad: 'usuario', entidad_id: u.usuario_id, accion: 'CREAR', cambios_json: { correo: u.correo, rol, director_oti, consultor_id: u.consultor_id ?? null } });
    return { usuario: conPerfiles(u), clave_temporal: temporal };
  }));
  // Alta de varias cuentas PROFESIONAL a la vez (una por consultor, con su correo). Se valida todo antes de crear nada.
  app.post('/api/usuarios/profesionales', seg.requiere('ADMIN'), h(async (req) => {
    const cuentas = Array.isArray(req.body && req.body.cuentas) ? req.body.cuentas : [];
    if (!cuentas.length || cuentas.length > 50) throw err400('Indique entre 1 y 50 cuentas');
    const existentes = new Set((await repo.listarUsuarios()).map((u) => u.correo.toLowerCase()));
    const vistos = new Set();
    const plan = [];
    for (const x of cuentas) {
      const correo = String(x.correo || '').trim().toLowerCase();
      const c = await vinculo('PROFESIONAL', x.consultor_id);
      if (!correoValido(correo)) throw err400(`Correo no válido para ${c.nombres}`);
      if (existentes.has(correo) || vistos.has(correo)) throw err400(`El correo ${correo} ya está en uso`, 409);
      if (plan.some((p) => p.c.consultor_id === c.consultor_id)) throw err400(`${c.nombres} aparece dos veces`);
      vistos.add(correo); plan.push({ c, correo });
    }
    const creadas = [];
    for (const { c, correo } of plan) {
      const temporal = seg.generarClaveTemporal();
      const u = await repo.crearUsuario({ correo, nombre: c.nombres, rol: 'PROFESIONAL', consultor_id: c.consultor_id, clave_hash: await seg.bcrypt.hash(temporal, 11), debe_cambiar_clave: 1 });
      await repo.registrarBitacora({ usuario: req.usuario.correo, entidad: 'usuario', entidad_id: u.usuario_id, accion: 'CREAR', cambios_json: { correo, rol: 'PROFESIONAL', consultor_id: c.consultor_id } });
      creadas.push({ usuario_id: u.usuario_id, consultor_id: c.consultor_id, clave: c.clave, nombre: c.nombres, correo, clave_temporal: temporal });
    }
    return { cuentas: creadas };
  }));
  app.patch('/api/usuarios/:id', seg.requiere('ADMIN'), h(async (req) => {
    const id = Number(req.params.id);
    const destino = await repo.buscarUsuarioId(id);
    if (!destino) throw err400('Usuario no encontrado', 404);
    const b = req.body || {};
    const cambios = {};
    const principal = esAdminPrincipal(destino.correo);
    const propio = destino.usuario_id === req.usuario.id;
    if (b.rol !== undefined && b.rol !== destino.rol) {
      if (!seg.PERFILES.includes(b.rol)) throw err400('Perfil no válido');
      if (principal || propio) throw err400('No puede cambiar el perfil del administrador principal ni el de su propia cuenta');
      cambios.rol = b.rol;
    }
    const rolFinal = cambios.rol || destino.rol;
    // perfil Director OTI: solo en cuentas de Administrador; el principal lo tiene siempre y la propia cuenta no se cambia
    const dirActual = destino.director_oti === true || Number(destino.director_oti) === 1 ? 1 : 0;
    if (b.director_oti !== undefined && !principal) {
      const dir = b.director_oti ? 1 : 0;
      if (dir && rolFinal !== 'ADMIN') throw err400('Solo la cuenta de un Administrador puede tener también el perfil Director OTI');
      if (dir !== dirActual) {
        if (propio) throw err400('No puede cambiar los perfiles de su propia cuenta');
        cambios.director_oti = dir;
      }
    }
    if (rolFinal !== 'ADMIN' && dirActual) cambios.director_oti = 0;
    if (b.activo !== undefined) {
      const activo = b.activo ? 1 : 0;
      if (!activo && (principal || propio)) throw err400('No puede desactivar al administrador principal ni su propia cuenta');
      if (activo !== (destino.activo ? 1 : 0)) cambios.activo = activo;
    }
    if (b.nombre && b.nombre !== destino.nombre) cambios.nombre = String(b.nombre).trim();
    // vínculo con el profesional: solo el perfil PROFESIONAL lo tiene
    const activoFinal = cambios.activo ?? (destino.activo ? 1 : 0);
    if (rolFinal === 'PROFESIONAL') {
      const nuevo = b.consultor_id !== undefined ? Number(b.consultor_id) || null : (destino.consultor_id ?? null);
      if (nuevo || activoFinal) await vinculo(rolFinal, nuevo, id);
      if (nuevo !== (destino.consultor_id ?? null)) cambios.consultor_id = nuevo;
    } else if (destino.consultor_id) cambios.consultor_id = null;
    let temporal = null;
    if (b.restablecer) { temporal = seg.generarClaveTemporal(); cambios.clave_hash = await seg.bcrypt.hash(temporal, 11); cambios.debe_cambiar_clave = 1; }
    const { clave_hash: _h, ...sinClave } = destino;
    const u = Object.keys(cambios).length ? await repo.actualizarUsuario(id, cambios) : sinClave;
    await repo.registrarBitacora({ usuario: req.usuario.correo, entidad: 'usuario', entidad_id: id, accion: 'MODIFICAR', cambios_json: { correo: destino.correo, ...cambios, clave_hash: cambios.clave_hash ? '(restablecida)' : undefined } });
    return { usuario: conPerfiles(u), clave_temporal: temporal };
  }));

  // ------------------------------------------------------------ consultas
  // Entregables de la OS vigente (para la tarjeta del profesional y la línea de vigencia): sin montos
  const listaEntregables = (it) => it.entregables.filter((x) => !it.contrato || x.contrato_id === it.contrato.contrato_id).map((x) => ({
    numero: x.numero, nombre: x.nombre, estado: x.estado, fecha_limite: x.fecha_limite || null, fecha_presentacion: x.fecha_presentacion || null,
    fecha_subsanacion: x.fecha_subsanacion || null, fecha_conformidad: x.fecha_conformidad || null, porcentaje_pago: x.porcentaje_pago ?? null,
    semaforo: x.semaforo, vencido: !!x.vencido, dias_atraso: x.dias_atraso ?? null,
  }));
  app.get('/api/estado', seg.requiere('LECTOR'), h(async (req) => {
    const e = await servicio.estado({ corte: req.query.corte, proyecto_id: req.query.proyecto_id, proyectos: permisos.proyectosVisibles(req.usuario) });
    return {
      corte: e.corte, metodo: e.metodo, indicadores: e.indicadores, alertas: e.alertas, resumen_entregables: e.entregables,
      consultores: e.consultores.map((it) => ({
        consultor_id: it.consultor.consultor_id, clave: it.consultor.clave, nombres: it.consultor.nombres, perfil: it.consultor.perfil, proyecto_id: it.consultor.proyecto_id ?? null,
        contrato: it.contrato && it.contrato.numero, expediente: it.contrato && it.contrato.expediente,
        vigencia: { ...it.vigencia },
        historial_adendas: it.adendas.filter((a) => a.estado === 'CONCLUIDA').sort((a, b) => a.numero - b.numero)
          .map((a) => ({ numero: a.numero, fecha_inicio: a.fecha_inicio, fecha_fin: a.fecha_fin, plazo_dias: a.plazo_dias ?? null, plazo_solicitado_dias: a.plazo_solicitado_dias ?? null })),
        cobertura: it.cobertura,
        plan: it.plan && { plan_id: it.plan.plan_id, estado: it.plan.estado, nombre: it.plan.nombre, fecha_aprobacion: it.plan.fecha_aprobacion || null, fecha_subsanacion: it.plan.fecha_subsanacion || null, observacion_revision: it.plan.observacion_revision || null, tiene_pdf: planesPdf.info(it.plan.plan_id).existe,
          dias_aprobacion: (() => { const a = it.plan.fecha_aprobacion && it.adendas.find((x) => x.adenda_id === it.plan.adenda_id); return a && a.fecha_suscripcion ? aDia(it.plan.fecha_aprobacion) - aDia(a.fecha_suscripcion) : null; })() },
        pronostico: it.pronostico && { ...it.pronostico, actividades: undefined },
        atrasadas: it.pronostico ? Object.values(it.pronostico.actividades).filter((a) => ['ATRASADA', 'SIN_INICIAR_VENCIDA'].includes(a.situacion)).length : 0,
        alertas: e.alertas.filter((a) => a.consultor_id === it.consultor.consultor_id).length,
        estado_contratacion: it.contrato ? it.contrato.estado_contratacion || null : null,
        entregables: { total: it.entregables.length, vencidos: it.entregables.filter((x) => x.vencido).length, semaforo: it.semaforo_entregables, lista: listaEntregables(it) },
      })),
    };
  }));
  app.get('/api/consultores/:id', seg.requiere('LECTOR'), h(async (req) => {
    const det = await servicio.detalleConsultor(req.params.id, { verPersonales: req.usuario.rol === 'ADMIN', corte: req.query.corte });
    if (!(await verMonto(req, det.consultor.consultor_id))) { det.contrato = sinMonto(det.contrato && { ...det.contrato }); det.contrataciones = (det.contrataciones || []).map((k) => sinMonto({ ...k })); }
    // alertas: cada una con su clave; las que este usuario ya quitó de su lista van aparte (se pueden restaurar)
    const vistas = new Set((await repo.alertasVistas(req.usuario.correo, det.consultor.consultor_id)).map((x) => x.clave));
    const conClave = det.alertas.map((a) => ({ ...a, clave_alerta: servicio.claveAlerta(a) }));
    // acciones registradas por actividad (para el desplegable de cada actividad en la ficha)
    const acciones = det.consultor.proyecto_id ? await supervision.accionesDeConsultor(det.consultor.proyecto_id, det.consultor.consultor_id, ctxF(req)) : {};
    return { ...det, acciones, alertas: conClave.filter((a) => !vistas.has(a.clave_alerta)), alertas_quitadas: conClave.filter((a) => vistas.has(a.clave_alerta)).length, plan_pdf: det.plan ? planesPdf.info(det.plan.plan_id) : { existe: false } };
  }));
  app.post('/api/consultores/:id/alertas/vistas', seg.requiere('PROFESIONAL'), h((req) => servicio.marcarAlertasVistas(req.params.id, (req.body || {}).claves, ctx(req))));
  app.post('/api/consultores/:id/alertas/restaurar', seg.requiere('PROFESIONAL'), h((req) => servicio.restaurarAlertas(req.params.id, ctx(req))));

  // PDF del plan aprobado: se muestra en el visor de la ficha (iframe del mismo origen) y lo adjunta un EDITOR.
  const planDe = async (id) => {
    const plan = (await servicio.datos()).planes.find((p) => p.plan_id === Number(id) && p.activo !== 0 && p.activo !== false);
    if (!plan) throw Object.assign(new Error('Plan no encontrado'), { estado: 404 });
    return plan;
  };
  app.get('/api/planes/:id/pdf', seg.requiere('LECTOR'), (req, res, next) => {
    planDe(req.params.id).then((plan) => {
      if (!planesPdf.info(plan.plan_id).existe) throw Object.assign(new Error('El plan no tiene un PDF adjunto'), { estado: 404 });
      res.set({
        'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="plan-${plan.plan_id}.pdf"`, 'Cache-Control': 'private, no-store',
        'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'",
      });
      res.sendFile(planesPdf.ruta(plan.plan_id), (err) => { if (err && !res.headersSent) next(err); });
    }).catch(next);
  });
  // PUT y POST: algunos IIS (módulo WebDAV) rechazan PUT; el cliente usa POST
  const guardarPdfPlan = h(async (req) => {
    const plan = await planDe(req.params.id);
    const motivo = motivoDe(req);
    if (motivo.length < 5) throw Object.assign(new Error('Indique el motivo (mínimo 5 caracteres)'), { estado: 400, requiereMotivo: true });
    await planesPdf.guardar(plan.plan_id, req.body, { usuario: req.usuario.correo, motivo, origen: 'UI', consultor_id: plan.consultor_id, nombre: nombreDe(req) || `plan-${plan.plan_id}.pdf` });
    return { ok: true, ...planesPdf.info(plan.plan_id) };
  });
  for (const metodo of ['put', 'post']) app[metodo]('/api/planes/:id/pdf', seg.requiere('EDITOR'), express.raw({ type: 'application/pdf', limit: planesPdf.MAX_BYTES }), guardarPdfPlan);
  // Formulación del plan de trabajo (plantilla del cronograma): cada dato se graba al registrarlo; el flujo y los permisos los impone el servicio.
  app.get('/api/formulacion/historial', seg.requiere('EDITOR'), h((req) => formulacion.historialGeneral(ctxF(req))));
  app.get('/api/formulacion/:id', seg.requiere('LECTOR'), h((req) => formulacion.detalle(req.params.id, ctxF(req))));
  app.put('/api/formulacion/:id/cabecera', seg.requiere('LECTOR'), h((req) => formulacion.guardarCabecera(req.params.id, req.body || {}, ctxF(req))));
  // Registrar un plan ya elaborado en un documento (Excel/CSV, PDF o Word): vista previa y confirmación
  app.post('/api/formulacion/:id/plan-documento/previsualizar', seg.requiere('LECTOR'), express.raw({ type: 'application/octet-stream', limit: 50 * 1024 * 1024 }), h((req) => {
    let nombre = '';
    try { nombre = decodeURIComponent(req.get('X-Nombre') || '').trim(); } catch { /* cabecera mal codificada */ }
    if (!nombre) throw Object.assign(new Error('Falta el nombre del archivo'), { estado: 400 });
    return formulacion.previsualizarPlan(req.params.id, { buffer: req.body, nombre: nombre.slice(0, 200) }, ctxF(req));
  }));
  app.post('/api/formulacion/:id/plan-documento/aplicar', seg.requiere('LECTOR'), h((req) => formulacion.aplicarPlan(req.params.id, req.body || {}, ctxF(req))));
  // Asistente de formulación: documentos de la sesión → análisis (COMPLETO / PARCIAL / INSUFICIENTE) → generar el plan
  app.get('/api/formulacion/:id/asistente', seg.requiere('LECTOR'), h((req) => formulacion.asistenteContexto(req.params.id, ctxF(req))));
  app.post('/api/formulacion/:id/asistente/documentos', seg.requiere('LECTOR'), express.raw({ type: 'application/octet-stream', limit: 50 * 1024 * 1024 }), h((req) => {
    let nombre = '';
    try { nombre = decodeURIComponent(req.get('X-Nombre') || '').trim(); } catch { /* cabecera mal codificada */ }
    if (!nombre) throw Object.assign(new Error('Falta el nombre del archivo'), { estado: 400 });
    return formulacion.asistenteSubir(req.params.id, { buffer: req.body, nombre: nombre.slice(0, 200), sesion_id: req.get('X-Sesion') || null }, ctxF(req));
  }));
  app.post('/api/formulacion/:id/asistente/documentos/quitar', seg.requiere('LECTOR'), h((req) => formulacion.asistenteQuitar(req.params.id, req.body || {}, ctxF(req))));
  app.post('/api/formulacion/:id/asistente/analizar', seg.requiere('LECTOR'), h((req) => formulacion.asistenteAnalizar(req.params.id, req.body || {}, ctxF(req))));
  app.post('/api/formulacion/:id/asistente/generar', seg.requiere('LECTOR'), h((req) => formulacion.asistenteGenerar(req.params.id, req.body || {}, ctxF(req))));
  app.get('/api/formulacion/:id/plan-documento', seg.requiere('LECTOR'), (req, res, next) => {
    formulacion.rutaOrigen(req.params.id, ctxF(req)).then(({ archivo, nombre }) => {
      const pdf = /\.pdf$/i.test(archivo);
      res.set({ 'Content-Type': pdf ? 'application/pdf' : 'application/octet-stream', 'Content-Disposition': `${pdf ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(nombre)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
      res.sendFile(archivo, (err) => { if (err && !res.headersSent) next(err); });
    }).catch(next);
  });
  app.post('/api/formulacion/:id/actividades', seg.requiere('LECTOR'), h((req) => formulacion.agregarActividad(req.params.id, req.body || {}, ctxF(req))));
  app.patch('/api/formulacion/actividades/:id', seg.requiere('LECTOR'), h((req) => formulacion.modificarActividad(req.params.id, req.body || {}, ctxF(req))));
  // Documentos PDF de respaldo de cada actividad
  app.post('/api/formulacion/actividades/:id/documentos', seg.requiere('LECTOR'), express.raw({ type: 'application/pdf', limit: actividadDocs.MAX_BYTES }), h((req) => {
    let nombre = ''; try { nombre = decodeURIComponent(req.get('X-Nombre') || ''); } catch { /* cabecera mal codificada */ }
    return formulacion.agregarDocumento(req.params.id, req.body, nombre, ctxF(req));
  }));
  app.post('/api/formulacion/actividades/:id/documentos/:n/quitar', seg.requiere('LECTOR'), h((req) => formulacion.quitarDocumento(req.params.id, req.params.n, ctxF(req))));
  app.get('/api/formulacion/actividades/:id/documentos/:n', seg.requiere('LECTOR'), (req, res, next) => {
    formulacion.rutaDocumento(req.params.id, req.params.n, ctxF(req)).then((r) => {
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${encodeURIComponent(r.nombre)}"`, 'Cache-Control': 'private, no-store', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'" });
      res.sendFile(r.archivo, (err) => { if (err && !res.headersSent) next(err); });
    }).catch(next);
  });
  app.post('/api/formulacion/actividades/:id/quitar', seg.requiere('LECTOR'), h((req) => formulacion.quitarActividad(req.params.id, ctxF(req))));
  // ajustar el cronograma a las fechas límite de los entregables: vista previa (GET) y aplicación (POST)
  app.get('/api/formulacion/:id/ajuste-plazos', seg.requiere('LECTOR'), h((req) => formulacion.ajusteCronograma(req.params.id, {}, ctxF(req))));
  app.post('/api/formulacion/:id/ajuste-plazos', seg.requiere('LECTOR'), h((req) => formulacion.ajustarCronograma(req.params.id, { motivo: 'Cronograma ajustado a las fechas límite de los entregables (Formular plan de trabajo)' }, ctxF(req))));
  app.post('/api/formulacion/:id/transicion', seg.requiere('LECTOR'), h((req) => formulacion.transicion(req.params.id, (req.body || {}).accion, (req.body || {}).comentario, ctxF(req), { fechas: (req.body || {}).fechas })));
  // PDF del plan aprobado: lo genera solo el Administrador y queda como el PDF del plan (versión anterior conservada)
  app.post('/api/formulacion/:id/pdf', seg.requiere('ADMIN'), h(async (req) => {
    const g = await formulacion.generarPdf(req.params.id, ctxF(req));
    await planesPdf.guardar(g.plan_id, g.buffer, { usuario: req.usuario.correo, motivo: 'PDF del plan de trabajo aprobado generado por el Director OTI', origen: 'UI', consultor_id: g.consultor_id, nombre: `plan-trabajo-${g.plan_id}.pdf` });
    return { ok: true, plan_id: g.plan_id, ...planesPdf.info(g.plan_id) };
  }));
  // Revisión del plan: aprobarlo u observarlo (con observación y plazo para subsanar). Exige el PDF del plan.
  app.post('/api/planes/:id/revision', seg.requiere('EDITOR'), h(async (req) => {
    const plan = await planDe(req.params.id);
    if (!planesPdf.info(plan.plan_id).existe) throw Object.assign(new Error('Cargue primero el PDF del plan de trabajo'), { estado: 400 });
    return servicio.revisarPlan(plan.plan_id, req.body || {}, ctx(req));
  }));
  // PDF de cada adenda: lo muestra el visor de Contratos y adendas y lo adjunta un EDITOR (mismo mecanismo que el plan).
  const adendaDe = async (id) => {
    const d = await servicio.datos();
    const a = d.adendas.find((x) => x.adenda_id === Number(id) && x.activo !== 0 && x.activo !== false);
    if (!a) throw Object.assign(new Error('Adenda no encontrada'), { estado: 404 });
    return { a, consultor_id: (d.contratos.find((k) => k.contrato_id === a.contrato_id) || {}).consultor_id };
  };
  app.get('/api/adendas/:id/pdf', seg.requiere('LECTOR'), (req, res, next) => {
    adendaDe(req.params.id).then(({ a }) => {
      if (!adendasPdf.info(a.adenda_id).existe) throw Object.assign(new Error('SIN ADENDA REGISTRADA EN EL SISTEMA'), { estado: 404 });
      res.set({
        'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="adenda-${a.adenda_id}.pdf"`, 'Cache-Control': 'private, no-store',
        'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'",
      });
      res.sendFile(adendasPdf.ruta(a.adenda_id), (err) => { if (err && !res.headersSent) next(err); });
    }).catch(next);
  });
  const guardarPdfAdenda = h(async (req) => {
    const { a, consultor_id } = await adendaDe(req.params.id);
    const motivo = motivoDe(req);
    if (motivo.length < 5) throw Object.assign(new Error('Indique el motivo (mínimo 5 caracteres)'), { estado: 400, requiereMotivo: true });
    await adendasPdf.guardar(a.adenda_id, req.body, { usuario: req.usuario.correo, motivo, origen: 'UI', consultor_id, nombre: nombreDe(req) || `adenda-${a.adenda_id}.pdf` });
    return { ok: true, ...adendasPdf.info(a.adenda_id) };
  });
  // PUT y POST: algunos IIS (módulo WebDAV) rechazan PUT con 405; la interfaz usa POST.
  for (const metodo of ['put', 'post']) app[metodo]('/api/adendas/:id/pdf', seg.requiere('EDITOR'), express.raw({ type: 'application/pdf', limit: adendasPdf.MAX_BYTES }), guardarPdfAdenda);
  app.get('/api/linea-base', seg.requiere('LECTOR'), h((req) => servicio.lineaBase({ proyecto_id: req.query.proyecto_id, proyectos: permisos.proyectosVisibles(req.usuario) })));
  // Plan de trabajo aprobado de la adenda (si su PDF existe): la lista de adendas lo muestra en «Documento»
  const planAprobadoDe = (d, a) => {
    const p = d.planes.filter((x) => x.adenda_id === a.adenda_id && x.estado === 'APROBADO' && x.activo !== 0 && x.activo !== false).sort((x, y) => y.plan_id - x.plan_id)[0];
    return p && planesPdf.info(p.plan_id).existe ? { plan_aprobado: { plan_id: p.plan_id, fecha_aprobacion: p.fecha_aprobacion || null } } : {};
  };
  app.get('/api/adendas', seg.requiere('LECTOR'), h(async (req) => {
    const d = await servicio.datos();
    const pid = req.query.proyecto_id ? Number(req.query.proyecto_id) : null;
    const visibles = permisos.proyectosVisibles(req.usuario); // el Jefe de Proyecto: solo sus proyectos
    const enProyecto = (a) => { if (!pid && !visibles) return true; const k = d.contratos.find((x) => x.contrato_id === a.contrato_id); const c = k && d.consultores.find((x) => x.consultor_id === k.consultor_id); return !!c && (!pid || c.proyecto_id === pid) && (!visibles || visibles.includes(Number(c.proyecto_id))); };
    // solo adendas vigentes de profesionales y contratos activos (los dados de baja no se listan)
    const vigente = (a) => { const k = d.contratos.find((x) => x.contrato_id === a.contrato_id && x.activo !== 0 && x.activo !== false); return !!k && d.consultores.some((x) => x.consultor_id === k.consultor_id && x.activo !== 0 && x.activo !== false); };
    return d.adendas.filter((a) => a.activo !== 0 && a.activo !== false && vigente(a) && enProyecto(a)).map((a) => {
      const k = d.contratos.find((x) => x.contrato_id === a.contrato_id) || {};
      const c = d.consultores.find((x) => x.consultor_id === k.consultor_id) || {};
      return { ...a, contrato: k.numero, consultor_id: c.consultor_id, clave: c.clave, nombres: c.nombres, tiene_pdf: adendasPdf.info(a.adenda_id).existe, ...planAprobadoDe(d, a) };
    }).sort((x, y) => (x.clave || '').localeCompare(y.clave || '') || x.numero - y.numero);
  }));
  app.get('/api/bitacora', seg.requiere('LECTOR'), h(async (req) => {
    const filtro = { consultor_id: req.query.consultor_id, entidad: req.query.entidad, entidad_id: req.query.entidad_id, proyecto_id: req.query.proyecto_id, limite: req.query.limite };
    const visibles = permisos.proyectosVisibles(req.usuario);
    // el Jefe de Proyecto sin un proyecto, profesional o registro elegido: la bitácora de cada uno de sus proyectos (no la general)
    const general = visibles && !filtro.proyecto_id && !filtro.consultor_id && !(filtro.entidad && filtro.entidad_id);
    // (más lo que registró él mismo, p. ej. una carga de documento, que no es de un proyecto)
    const propias = async () => (await repo.listarBitacora(filtro)).filter((f) => String(f.usuario || '').toLowerCase() === String(req.usuario.correo).toLowerCase());
    const filas = general
      ? [...new Map([...(await Promise.all(visibles.map((pid) => repo.listarBitacora({ ...filtro, proyecto_id: pid })))).flat(), ...(await propias())].map((f) => [f.bitacora_id ?? `${f.fecha}|${f.entidad}|${f.entidad_id}|${f.accion}`, f])).values()]
        .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, Number(filtro.limite) || 200)
      : await repo.listarBitacora(filtro);
    const d = await servicio.datos();
    const proyectoDe = new Map(d.consultores.map((c) => [c.consultor_id, c.proyecto_id]));
    return servicio.sanearBitacora(filas, { verPersonales: req.usuario.rol === 'ADMIN', verMonto: (f) => permisos.puedeVerConfidencial(req.usuario, f.consultor_id ? proyectoDe.get(f.consultor_id) ?? null : null) });
  }));
  app.get('/api/historial/:entidad/:id', seg.requiere('LECTOR'), h(async (req) => {
    const filas = await repo.historialEntidad(req.params.entidad, req.params.id);
    if (req.usuario.rol !== 'ADMIN') for (const f of filas) { delete f.dni; delete f.telefono; delete f.correo_personal; }
    if (req.params.entidad === 'contrato' && filas.length && !(await verMonto(req, filas[0].consultor_id))) for (const f of filas) delete f.monto;
    return filas;
  }));
  app.get('/api/parametros', seg.requiere('LECTOR'), h(async () => { const d = await servicio.datos(); return { parametros: d.parametros, feriados: d.feriados, corte_vigente: await servicio.corteVigente() }; }));
  app.get('/api/ia/uso', seg.requiere('JEFE_PROYECTO'), h(() => repo.usoIA()));

  // Exportación CSV (abre en Excel con separador ;)
  app.get('/api/exportar/actividades.csv', seg.requiere('LECTOR'), async (req, res, next) => {
    try {
      const e = await servicio.estado({ proyecto_id: req.query.proyecto_id, proyectos: permisos.proyectosVisibles(req.usuario) });
      const cols = ['clave', 'consultor', 'numero', 'descripcion', 'clasificacion', 'edt', 'inicio_plan', 'fin_plan', 'inicio_real', 'fin_real', 'avance', 'estado', 'inicio_probable', 'fin_probable', 'desvio_dias', 'situacion', 'critica', 'fin_vigencia'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const filas = [cols.join(';')];
      for (const it of e.consultores) for (const a of it.actividades) {
        const p = it.pronostico && it.pronostico.actividades[a.actividad_id];
        filas.push([it.consultor.clave, it.consultor.nombres, a.numero, a.descripcion, a.clasificacion, a.edt_ref, a.inicio_plan, a.fin_plan, a.inicio_real, a.fin_real, a.avance, a.estado, p && p.inicio_probable, p && p.fin_probable, p && p.desvio_dias, p && p.situacion, p && p.critica ? 'SI' : '', it.vigencia.fin_vigencia].map(esc).join(';'));
      }
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="actividades_corte_${e.corte}.csv"` });
      res.send(`﻿${filas.join('\r\n')}`);
    } catch (err) { next(err); }
  });

  // ------------------------------------------------------------ escrituras (EDITOR)
  app.patch('/api/actividades/:id', seg.requiere('PROFESIONAL'), (req, res, next) => (req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('JEFE_PROYECTO')(req, res, next)), h((req) => servicio.actualizarActividad(req.params.id, req.body, ctx(req))));
  app.post('/api/planes/:id/actividades', seg.requiere('EDITOR'), h((req) => servicio.crearActividad(req.params.id, req.body, ctx(req))));
  app.post('/api/actividades/:id/anular', seg.requiere('EDITOR'), h((req) => servicio.anularActividad(req.params.id, ctx(req))));
  app.patch('/api/actividades/:id/subactividades/:k', seg.requiere('PROFESIONAL'), (req, res, next) => (req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('JEFE_PROYECTO')(req, res, next)), h((req) => (req.body && req.body.dias !== undefined
    ? servicio.cambiarDiasSubactividad(req.params.id, req.params.k, req.body.dias, req.body.revision, ctx(req)) // corregir sus días (reprogramación, con motivo)
    : servicio.actualizarSubactividad(req.params.id, req.params.k, req.body.avance, req.body.revision, ctx(req)))));
  app.put('/api/actividades/:id/predecesoras', seg.requiere('EDITOR'), h((req) => servicio.definirDependencias(req.params.id, req.body.predecesoras, ctx(req))));
  app.post('/api/planes/:id/adoptar-pronostico', seg.requiere('EDITOR'), h((req) => servicio.adoptarPronostico(req.params.id, ctx(req))));
  app.post('/api/simular', seg.requiere('LECTOR'), h((req) => servicio.simular(req.body.cambios, { corte: req.body.corte, proyectos: permisos.proyectosVisibles(req.usuario) })));
  app.post('/api/recalcular', seg.requiere('EDITOR'), h((req) => servicio.recalcularYGuardar(req.usuario.correo, (req.body && req.body.motivo) || 'Recálculo manual')));

  // Proyectos: lista con sus cifras y alta de profesionales dentro de un proyecto (Jefe de Proyecto y Administrador)
  app.get('/api/proyectos', seg.requiere('LECTOR'), h(async (req) => {
    const d = await servicio.datos();
    const e = await servicio.estado();
    const alcance = permisos.alcanceDe(req.usuario);
    const vivos = d.proyectos.filter((p) => p.activo !== 0 && p.activo !== false && permisos.puedeVerProyecto(req.usuario, p.proyecto_id)); // el Jefe: solo los suyos
    const equipos = Object.fromEntries(await Promise.all(vivos.map(async (p) => [p.proyecto_id, await servicio.equipoDe(p.proyecto_id)])));
    return vivos.map((p) => {
      const items = e.consultores.filter((it) => it.consultor.proyecto_id === p.proyecto_id);
      const equipo = equipos[p.proyecto_id].map(({ miembro_id, usuario_id, nombre, es_responsable }) => ({ miembro_id, usuario_id, nombre, es_responsable }));
      // Documentos del proyecto (TDR, Orden de Servicio y, en contrato con adendas, la adenda; la versión vigente); la OS es confidencial (D4)
      const documentos = ['TDR', 'ORDEN_SERVICIO', 'CONTRATO', 'ADENDA'].map((t) => almacen.vigente(t, 'proyecto', p.proyecto_id)).filter(Boolean)
        .map((f) => (f.confidencial && !permisos.puedeVerConfidencial(req.usuario, p.proyecto_id) ? { tipo: f.tipo, oculto: true } : { documento_id: f.documento_id, tipo: f.tipo, nombre_original: f.nombre_original, version: f.version, subido_en: f.subido_en }));
      return {
        ...p, documentos, profesionales: items.length, activos: items.filter((it) => it.consultor.estado === 'ACTIVO').length, planes_aprobados: items.filter((it) => it.plan && it.plan.estado === 'APROBADO').length,
        equipo, responsable: (equipo.find((m) => m.es_responsable) || {}).nombre || null, escribe: req.usuario.rol !== 'PROFESIONAL' && permisos.puedeEscribirProyecto(alcance, p.proyecto_id),
      };
    });
  }));
  // Equipo del proyecto (db/15): lo ven todos los perfiles de la OTI; solo el Administrador lo define
  app.get('/api/proyectos/:id/equipo', seg.requiere('EDITOR'), h((req) => servicio.equipoDe(req.params.id)));
  app.post('/api/proyectos/:id/equipo', seg.requiere('ADMIN'), h((req) => servicio.agregarMiembro(req.params.id, req.body || {}, ctx(req))));
  app.patch('/api/proyectos/:id/equipo/:mid', seg.requiere('ADMIN'), h((req) => servicio.actualizarMiembro(req.params.id, req.params.mid, req.body || {}, ctx(req))));
  app.post('/api/proyectos/:id/equipo/:mid/quitar', seg.requiere('ADMIN'), h((req) => servicio.quitarMiembro(req.params.id, req.params.mid, { ...ctx(req), revision: req.body?.revision })));
  // Documentos del almacén (db/14): lista por entidad y descarga con control de permiso (los confidenciales, solo el equipo)
  const docPublico = (f) => ({ documento_id: f.documento_id, tipo: f.tipo, entidad: f.entidad, entidad_id: f.entidad_id, proyecto_id: f.proyecto_id, nombre_original: f.nombre_original, tipo_mime: f.tipo_mime, bytes: f.bytes, sha256: f.sha256, version: f.version, confidencial: !!f.confidencial, subido_por: f.subido_por, subido_en: f.subido_en });
  app.get('/api/documentos', seg.requiere('EDITOR'), h((req) => {
    if (!req.query.entidad) throw Object.assign(new Error('Indique la entidad'), { estado: 400 });
    return almacen.deEntidad(String(req.query.entidad), req.query.entidad_id ? Number(req.query.entidad_id) : null).filter(f => (!f.confidencial || permisos.puedeVerConfidencial(req.usuario, f.proyecto_id)) && permisos.puedeVerProyecto(req.usuario, f.proyecto_id)).map(docPublico);
  }));
  app.get('/api/documentos/:id(\\d+)/archivo', (req, res, next) => (req.usuario && req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('EDITOR')(req, res, next)), (req, res, next) => { // el PROFESIONAL: solo las evidencias de sus acciones (lista blanca)
    try {
      const f = almacen.buscar(req.params.id);
      if (!f) throw Object.assign(new Error('Documento no encontrado'), { estado: 404 });
      if (f.confidencial && !permisos.puedeVerConfidencial(req.usuario, f.proyecto_id)) throw Object.assign(new Error('Documento confidencial: solo lo ven el Director OTI y el equipo del proyecto'), { estado: 403 });
      const archivo = almacen.rutaAbsoluta(f);
      if (!archivo) throw Object.assign(new Error('Ubicación del documento no válida'), { estado: 404 });
      const enLinea = /^(application\/pdf|image\/)/.test(f.tipo_mime) && req.query.descargar !== '1';
      res.set({ 'Content-Type': f.tipo_mime, 'Content-Disposition': `${enLinea ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.nombre_original)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'" });
      res.sendFile(archivo, (err) => { if (err && !res.headersSent) next(Object.assign(new Error('El archivo no está en disco'), { estado: 404 })); });
    } catch (e) { next(e); }
  });
  // Texto de un documento Word del almacén, para verlo en la aplicación (el navegador no muestra .docx). Mismos permisos que /archivo.
  app.get('/api/documentos/:id(\\d+)/contenido', (req, res, next) => (req.usuario && req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('EDITOR')(req, res, next)), h(async (req) => {
    const f = almacen.buscar(req.params.id);
    if (!f) throw Object.assign(new Error('Documento no encontrado'), { estado: 404 });
    if (f.confidencial && !permisos.puedeVerConfidencial(req.usuario, f.proyecto_id)) throw Object.assign(new Error('Documento confidencial: solo lo ven el Director OTI y el equipo del proyecto'), { estado: 403 });
    if (!/\.docx$/i.test(f.nombre_original) && !/wordprocessingml/.test(f.tipo_mime)) throw Object.assign(new Error('Solo se extrae el texto de documentos Word'), { estado: 400 });
    const archivo = almacen.rutaAbsoluta(f);
    if (!archivo || !fs.existsSync(archivo)) throw Object.assign(new Error('El archivo no está en disco'), { estado: 404 });
    const leido = await leerArchivo(fs.readFileSync(archivo), f.nombre_original);
    return { nombre: f.nombre_original, texto: String(leido.texto || '').slice(0, 60000) };
  }));
  // Expediente del proyecto (§8 del plan): todos sus documentos por tipo, con lo que respalda cada uno y su versión
  app.get('/api/proyectos/:id/expediente', seg.requiere('EDITOR'), h(async (req) => {
    const d = await servicio.datos();
    const proy = d.proyectos.find((p) => p.proyecto_id === Number(req.params.id) && p.activo !== 0 && p.activo !== false);
    if (!proy) throw Object.assign(new Error('Proyecto no encontrado'), { estado: 404 });
    const docs = almacen.deProyecto(proy.proyecto_id);
    const partes = docs.some((f) => f.entidad === 'parte_diario') ? await repo.listarPartes({ proyecto_id: proy.proyecto_id, limite: 1000 }) : [];
    const r = construirExpediente({ documentos: docs, datos: d, proyecto_id: proy.proyecto_id, partes, verConfidencial: permisos.puedeVerConfidencial(req.usuario, proy.proyecto_id) });
    return { proyecto: { proyecto_id: proy.proyecto_id, codigo: proy.codigo, nombre: proy.nombre }, ...r };
  }));
  app.get('/api/proyectos/jefes', seg.requiere('LECTOR'), h(() => servicio.JEFES_PROYECTO));
  app.get('/api/proyectos/areas', seg.requiere('LECTOR'), h(() => servicio.AREAS_TECNICAS));
  // Profesionales de un proyecto con el vencimiento de su Orden de Servicio / contrato y sus documentos
  app.get('/api/proyectos/:id/profesionales', seg.requiere('LECTOR'), h(async (req) => {
    const d = await servicio.datos();
    const proy = d.proyectos.find((p) => p.proyecto_id === Number(req.params.id) && p.activo !== 0);
    if (!proy) throw Object.assign(new Error('Proyecto no encontrado'), { estado: 404 });
    const e = await servicio.estado({ proyecto_id: proy.proyecto_id });
    const conMonto = permisos.puedeVerConfidencial(req.usuario, proy.proyecto_id);
    return e.consultores.map((it) => {
      const k = it.contrato; const v = it.vigencia;
      const dias = v.dias_restantes;
      const situacion = k && k.estado_contratacion === 'REGISTRADA' && dias === null ? 'SIN_NOTIFICAR' : dias === null || dias === undefined ? 'SIN_PERIODO' : dias < 0 ? 'VENCIDA' : dias <= e.umbralVigencia ? 'POR_VENCER' : 'VIGENTE';
      const pendientes = it.entregables.filter((x) => !['CONFORME', 'ANULADO'].includes(x.estado) && (!k || x.contrato_id === k.contrato_id));
      const notif = k && almacen.vigente('NOTIFICACION', 'contrato', k.contrato_id);
      return {
        consultor_id: it.consultor.consultor_id, clave: it.consultor.clave, nombres: it.consultor.nombres, perfil: it.consultor.perfil, estado: it.consultor.estado,
        contrato_id: k ? k.contrato_id : null, numero: k ? k.numero : null, tipo_documento: (k && k.tipo_documento) || 'CONTRATO',
        estado_contratacion: k ? k.estado_contratacion || null : null, fecha_registro: k ? k.fecha_registro || null : null,
        fecha_notificacion: k ? k.fecha_notificacion || null : null, medio_notificacion: k ? k.medio_notificacion || null : null,
        plazo_dias: k ? k.plazo_dias ?? null : null, fecha_inicio: k ? k.fecha_inicio || null : null, fecha_fin: k ? k.fecha_fin || null : null,
        monto: conMonto && k ? k.monto ?? null : undefined, contrataciones: it.contratos.length, revision: k ? k.revision : null,
        fin_vigencia: v.fin_vigencia, dias_restantes: dias ?? null, situacion,
        documento: k ? contratosPdf.info(k.contrato_id) : { existe: false }, tdr: k ? tdrPdf.info(k.contrato_id) : { existe: false },
        notificacion: notif ? { existe: true, documento_id: notif.documento_id } : { existe: false },
        entregables: { total: it.entregables.filter((x) => !k || x.contrato_id === k.contrato_id).length, pendientes: pendientes.length, vencidos: pendientes.filter((x) => x.vencido).length, semaforo: it.semaforo_entregables,
          lista: listaEntregables(it),
          proximo: pendientes.filter((x) => x.fecha_limite && ['PENDIENTE', 'OBSERVADO'].includes(x.estado)).sort((a, b) => a.fecha_limite.localeCompare(b.fecha_limite)).map((x) => ({ numero: x.numero, nombre: x.nombre, fecha_limite: x.fecha_limite, semaforo: x.semaforo, motivo: x.motivo }))[0] || null },
      };
    });
  }));
  // ------------------------------------------------------------ contrataciones por Orden de Servicio (Etapa 2, db/17)
  app.get('/api/modalidades', seg.requiere('LECTOR'), h(() => modalidades.publico()));
  // PDF que se sube antes de registrar la OS o la notificación (queda en memoria una hora; se guarda al registrar)
  // ?formato=evidencia admite también imágenes, Word y Excel (partes diarios y entregables, Etapa 3)
  app.post('/api/documentos/temporales', seg.requiere('EDITOR'), express.raw({ type: () => true, limit: 15 * 1024 * 1024 }), h((req) => contrataciones.subirTemporal(req.body, nombreDe(req), ctx(req), { evidencia: req.query.formato === 'evidencia', lineaBase: req.query.formato === 'linea_base' })));
  // Lectura del TDR con IA para precargar el registro (no escribe nada; el usuario revisa y confirma)
  app.post('/api/contrataciones/leer-tdr', seg.requiere('EDITOR'), h((req) => contrataciones.leerTdr((req.body || {}).documento, ctx(req))));
  // Lee la OS y el TDR (los del proyecto o PDF temporales) y propone los datos del registro; no escribe. La OS es
  // confidencial: solo el Director OTI y el equipo del proyecto la leen (y reciben el monto que declara).
  app.post('/api/proyectos/:id/contrataciones/leer-documentos', seg.requiere('EDITOR'), h((req) => {
    if (!permisos.puedeVerConfidencial(req.usuario, Number(req.params.id))) throw Object.assign(new Error('Solo el Director OTI y el equipo del proyecto leen su Orden de Servicio'), { estado: 403 });
    return proyectos.leerOrdenServicio(req.params.id, (req.body || {}).documentos, ctx(req));
  }));
  app.post('/api/proyectos/:id/contrataciones', seg.requiere('EDITOR'), h(async (req) => {
    const r = await contrataciones.registrar(req.params.id, req.body || {}, ctx(req));
    return { ...r, contrato: { ...r.contrato } };
  }));
  app.get('/api/contratos/:id/entregables', seg.requiere('EDITOR'), h(async (req) => {
    const d = await servicio.datos();
    const k = d.contratos.find((x) => x.contrato_id === Number(req.params.id) && x.activo !== 0);
    if (!k) throw Object.assign(new Error('Orden de Servicio no encontrada'), { estado: 404 });
    const e = await servicio.estado();
    const it = e.consultores.find((x) => x.consultor.consultor_id === k.consultor_id);
    const contrato = { ...k };
    if (!(await verMonto(req, k.consultor_id))) delete contrato.monto;
    const docs = (x) => almacen.deEntidad('entregable_servicio', x.entregable_servicio_id).map((f) => ({ documento_id: f.documento_id, tipo: f.tipo, nombre: f.nombre_original, tipo_mime: f.tipo_mime || null, subido_en: f.subido_en }));
    // coherencia de lo registrado (último entregable frente al plazo de la OS, % de pago…): invita a verificar con el TDR
    const proy = d.proyectos.find((p) => p.proyecto_id === (d.consultores.find((c) => c.consultor_id === k.consultor_id) || {}).proyecto_id);
    const vivos = d.entregables_servicio.filter((x) => x.contrato_id === k.contrato_id && x.activo !== 0 && x.estado !== 'ANULADO').sort((a, b) => a.numero - b.numero);
    const coherencia = ['REGISTRADA', 'EN_EJECUCION'].includes(k.estado_contratacion) ? validarEntregables({ plazo_dias: k.plazo_dias, entregables: vivos }) : { errores: [], advertencias: [] };
    const tieneTdr = !!(almacen.vigente('TDR', 'contrato', k.contrato_id) || (proy && almacen.vigente('TDR', 'proyecto', proy.proyecto_id)));
    return { contrato, entregables: it ? it.entregables.filter((x) => x.contrato_id === k.contrato_id).map((x) => ({ ...x, documentos: docs(x) })) : [], corte: e.corte, verificar: [...coherencia.errores, ...coherencia.advertencias], tiene_tdr: tieneTdr };
  }));
  app.post('/api/contratos/:id/entregables', seg.requiere('EDITOR'), h((req) => contrataciones.reemplazarEntregables(req.params.id, (req.body || {}).entregables, (req.body || {}).revision, ctx(req))));
  // Corrección de los entregables (OS registrada o en ejecución): vista previa, aplicación y cotejo con el TDR guardado
  app.post('/api/contratos/:id/entregables/previsualizar', seg.requiere('EDITOR'), h((req) => contrataciones.previsualizarCorreccion(req.params.id, req.body || {}, ctxF(req))));
  app.post('/api/contratos/:id/entregables/corregir', seg.requiere('EDITOR'), h((req) => contrataciones.corregirEntregables(req.params.id, req.body || {}, ctxF(req))));
  app.post('/api/contratos/:id/entregables/cotejar-tdr', seg.requiere('EDITOR'), h((req) => contrataciones.cotejarTdr(req.params.id, ctx(req))));
  app.post('/api/contratos/:id/notificacion/previsualizar', seg.requiere('EDITOR'), h((req) => contrataciones.previsualizarNotificacion(req.params.id, req.body || {})));
  app.post('/api/contratos/:id/notificacion', seg.requiere('EDITOR'), h((req) => contrataciones.notificar(req.params.id, req.body || {}, ctx(req))));
  // ------------------------------------------------------------ tablero general (Etapa 4): todos los proyectos
  // Lo ven el Administrador y los Jefes de Proyecto (D2: todos los proyectos). El monto, solo en los proyectos propios (D4).
  async function portafolio(req, corte = req.query.corte) {
    const visibles = permisos.proyectosVisibles(req.usuario); // el Jefe de Proyecto: solo los proyectos que tiene designados
    const todo = await servicio.datos();
    const d = visibles ? { ...todo, proyectos: todo.proyectos.filter((p) => visibles.includes(Number(p.proyecto_id))) } : todo;
    const e = await servicio.estado({ corte, proyectos: visibles });
    const vivos = d.proyectos.filter((p) => p.activo !== 0 && p.activo !== false);
    const equipos = Object.fromEntries(await Promise.all(vivos.map(async (p) => [p.proyecto_id, await servicio.equipoDe(p.proyecto_id)])));
    const r = construirPortafolio(d, e, { equipos });
    const alcance = permisos.alcanceDe(req.usuario);
    for (const f of r.proyectos) {
      f.escribe = permisos.puedeEscribirProyecto(alcance, f.proyecto_id);
      f.mio = req.usuario.rol === 'ADMIN' || (req.usuario.proyectos || []).includes(f.proyecto_id);
      if (!permisos.puedeVerConfidencial(req.usuario, f.proyecto_id)) { delete f.monto_comprometido; delete f.monto_conforme; }
    }
    return { ...r, montos: totalesMonto(r.proyectos), datos: d, estado: e };
  }
  const sinInternos = ({ datos, estado, ...r }) => r; // la foto y el estado completos no salen por la API
  app.get('/api/portafolio', seg.requiere('EDITOR'), h(async (req) => sinInternos(await portafolio(req))));
  // Reporte mensual para Gerencia (Etapa 5): corte al último día del mes (o hoy si el mes está en curso)
  // sinMontos: quita los montos del reporte aunque el usuario pueda verlos (envío por correo sin REPORTE_MENSUAL_MONTOS)
  async function reporteMensual(usuario, mesPedido, { sinMontos = false } = {}) {
    const hoy = hoyLima();
    const mes = mesPedido || hoy.slice(0, 7);
    const { desde, hasta } = rangoMes(mes);
    if (desde > hoy) throw Object.assign(new Error('El mes aún no empieza'), { estado: 400 });
    const p = await portafolio({ usuario, query: {} }, hasta < hoy ? hasta : hoy);
    if (sinMontos) { for (const f of p.proyectos) { delete f.monto_comprometido; delete f.monto_conforme; } p.montos = null; }
    const visibles = permisos.proyectosVisibles(usuario);
    const delConsultor = new Map(p.datos.consultores.map((c) => [c.consultor_id, Number(c.proyecto_id)]));
    const partes = (await repo.listarPartes({ desde, hasta, limite: 1000 })).filter((x) => !visibles || visibles.includes(delConsultor.get(x.consultor_id)));
    return construirReporte({ mes, datos: p.datos, estado: p.estado, portafolio: p, partes, montos: p.montos, generado_por: usuario.nombre || usuario.correo, generado_en: new Date().toLocaleString('es-PE', { timeZone: 'America/Lima' }) });
  }
  app.get('/api/reportes/mensual', seg.requiere('EDITOR'), h((req) => reporteMensual(req.usuario, req.query.mes)));
  app.get('/api/reportes/mensual.pdf', seg.requiere('EDITOR'), (req, res, next) => {
    permisos.ejecutarConAlcance(permisos.alcanceDe(req.usuario), () => reporteMensual(req.usuario, req.query.mes)).then(generarPdfReporte).then((buf) => {
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="reporte-mensual-${req.query.mes || hoyLima().slice(0, 7)}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'" });
      res.send(buf);
    }).catch(next);
  });
  app.get('/api/portafolio.csv', seg.requiere('EDITOR'), (req, res, next) => {
    permisos.ejecutarConAlcance(permisos.alcanceDe(req.usuario), () => portafolio(req)).then((r) => {
      const cols = ['codigo', 'proyecto', 'modalidad', 'estado', 'gestion', 'unidad_usuaria', 'responsable', 'avance', 'semaforo', 'os_en_ejecucion', 'os_sin_notificar', 'entregables_pendientes', 'entregables_vencidos', 'conformidades_fuera_de_plazo', 'proximo_entregable', 'fecha_limite', 'ultimo_parte', 'alertas_altas', 'monto_comprometido', 'monto_conforme'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const num = (n) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
      const filas = [cols.join(';'), ...r.proyectos.map((f) => [f.codigo, f.nombre, f.modalidad, f.estado, f.area_tecnica, f.unidad_usuaria, f.responsable, num(f.avance), f.semaforo, f.os_en_ejecucion, f.os_sin_notificar,
        f.entregables.pendientes, f.entregables.vencidos, f.entregables.revision_vencida, f.proximo_entregable ? `${f.proximo_entregable.numero}. ${f.proximo_entregable.nombre}` : '', f.proximo_entregable ? f.proximo_entregable.fecha_limite : '',
        f.ultimo_parte, f.alertas.altas, num(f.monto_comprometido), num(f.monto_conforme)].map(esc).join(';'))];
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="tablero_general_${r.resumen.corte}.csv"`, 'Cache-Control': 'private, no-store' });
      res.send(`\ufeff${filas.join('\r\n')}`);
    }).catch(next);
  });

  // ------------------------------------------------------------ supervisión diaria y entregables (Etapa 3, db/18)
  // Cada parte indica quién lo registró: el profesional con su cuenta («Acciones ejecutadas») o el equipo del proyecto
  // (supervisión). Solo lectura; con ello la vista distingue la supervisión diaria del registro del profesional.
  app.get('/api/proyectos/:id/partes', seg.requiere('EDITOR'), h(async (req) => {
    const partes = await supervision.listarPartes(req.params.id, { consultor_id: req.query.consultor_id, desde: req.query.desde, hasta: req.query.hasta, limite: req.query.limite });
    const cuentas = new Map((await repo.listarUsuarios()).filter((u) => u.rol === 'PROFESIONAL' && u.consultor_id).map((u) => [String(u.correo).toLowerCase(), Number(u.consultor_id)]));
    return partes.map((p) => ({ ...p, autor: cuentas.get(String(p.modificado_por || '').toLowerCase()) === Number(p.consultor_id) ? 'PROFESIONAL' : 'EQUIPO' }));
  }));
  // Acciones ejecutadas por actividad (el profesional o el equipo): un parte diario de esa actividad con su avance y documentos
  app.get('/api/actividades/:id/acciones', seg.requiere('PROFESIONAL'), h((req) => supervision.accionesDeActividad(req.params.id, ctxF(req))));
  app.post('/api/actividades/:id/acciones', seg.requiere('PROFESIONAL'), (req, res, next) => (req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('JEFE_PROYECTO')(req, res, next)), h((req) => supervision.registrarAccion(req.params.id, req.body || {}, ctxF(req))));
  app.put('/api/actividades/:id/acciones/:parte(\\d+)', seg.requiere('PROFESIONAL'), (req, res, next) => (req.usuario.rol === 'PROFESIONAL' ? next() : seg.requiere('JEFE_PROYECTO')(req, res, next)), h((req) => supervision.corregirAccion(req.params.id, req.params.parte, req.body || {}, ctxF(req))));
  app.post('/api/acciones/temporales', seg.requiere('PROFESIONAL'), express.raw({ type: () => true, limit: 15 * 1024 * 1024 }), h((req) => contrataciones.subirTemporal(req.body, nombreDe(req), ctx(req), { evidencia: true })));
  app.post('/api/proyectos/:id/partes', seg.requiere('EDITOR'), h((req) => supervision.registrarParte(req.params.id, req.body || {}, ctx(req))));
  // Lee el documento del entregable (temporal) y propone la fecha de presentación y la observación; no escribe
  app.post('/api/entregables/:id/leer-documento', seg.requiere('EDITOR'), h((req) => lectorEntregables.leer(req.params.id, (req.body || {}).documento, ctx(req))));
  app.post('/api/entregables/:id/presentar', seg.requiere('EDITOR'), h((req) => supervision.presentar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/entregables/:id/observar', seg.requiere('EDITOR'), h((req) => supervision.observar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/entregables/:id/conformidad', seg.requiere('EDITOR'), h((req) => supervision.conformidad(req.params.id, req.body || {}, ctx(req))));
  // término anticipado de una OS y cierre formal del proyecto (Etapa 5): son decisiones sobre el proyecto y las toma el
  // Director OTI; el equipo consulta los requisitos del cierre para informarle
  app.post('/api/contratos/:id/resolver', seg.requiere('ADMIN'), h((req) => contrataciones.resolver(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/contratos/:id/anular', seg.requiere('EDITOR'), h((req) => contrataciones.anular(req.params.id, req.body || {}, ctx(req))));
  app.get('/api/proyectos/:id/cierre', seg.requiere('EDITOR'), h((req) => cierre.evaluar(req.params.id)));
  app.post('/api/proyectos/:id/cierre', seg.requiere('ADMIN'), h((req) => cierre.cerrar(req.params.id, req.body || {}, ctx(req))));
  // eliminación (baja lógica; distinta del cierre): solo el Director OTI o el Administrador
  app.get('/api/proyectos/:id/eliminacion', seg.requiere('ADMIN'), h((req) => cierre.evaluarEliminacion(req.params.id)));
  app.post('/api/proyectos/:id/eliminar', seg.requiere('ADMIN'), h((req) => cierre.eliminar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/contratos/:id/ampliacion', seg.requiere('EDITOR'), h((req) => contrataciones.ampliarPlazo(req.params.id, req.body || {}, ctx(req))));
  // PDF de la Orden de Servicio (o contrato) y de los Términos de Referencia de cada profesional: contrato_id
  const contratoDe = async (id) => {
    const d = await servicio.datos();
    const k = d.contratos.find((x) => x.contrato_id === Number(id) && x.activo !== 0 && x.activo !== false);
    if (!k) throw Object.assign(new Error('Contrato u Orden de Servicio no encontrado'), { estado: 404 });
    return k;
  };
  for (const [ruta, coleccion, rotulo] of [['documento', contratosPdf, 'documento de contratación'], ['tdr', tdrPdf, 'Términos de Referencia']]) {
    const guardar = h(async (req) => {
      const k = await contratoDe(req.params.id);
      const previo = coleccion.info(k.contrato_id).existe;
      const tipo = ruta === 'tdr' ? 'TDR' : k.tipo_documento === 'ORDEN_SERVICIO' ? 'ORDEN_SERVICIO' : 'CONTRATO';
      await coleccion.guardar(k.contrato_id, req.body, { tipo, usuario: req.usuario.correo, motivo: `${previo ? 'Reemplazo' : 'Carga'} del PDF: ${rotulo} (${k.numero})`, origen: 'UI', consultor_id: k.consultor_id, nombre: nombreDe(req) || `${ruta}-${k.numero}.pdf` });
      return { ok: true, ...coleccion.info(k.contrato_id) };
    });
    for (const metodo of ['put', 'post']) app[metodo](`/api/contratos/:id/${ruta}`, seg.requiere('EDITOR'), express.raw({ type: 'application/pdf', limit: coleccion.MAX_BYTES }), guardar);
    app.get(`/api/contratos/:id/${ruta}`, seg.requiere('LECTOR'), (req, res, next) => {
      contratoDe(req.params.id).then(async (k) => {
        if (!coleccion.info(k.contrato_id).existe) throw Object.assign(new Error('Aún no se adjuntó este documento'), { estado: 404 });
        // la Orden de Servicio / contrato es confidencial: solo el Director OTI y el equipo del proyecto (D4, C10)
        if (ruta === 'documento' && !permisos.puedeVerConfidencial(req.usuario, await proyectoDeConsultor(k.consultor_id))) throw Object.assign(new Error('Documento confidencial: solo lo ven el Director OTI y el equipo del proyecto'), { estado: 403 });
        res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${ruta}-${k.contrato_id}.pdf"`, 'Cache-Control': 'private, no-store', 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'" });
        res.sendFile(coleccion.ruta(k.contrato_id), (err) => { if (err && !res.headersSent) next(err); });
      }).catch(next);
    });
  }
  app.post('/api/proyectos/:id/profesionales/:cid/renovar', seg.requiere('EDITOR'), h((req) => servicio.ampliarOrdenServicio(req.params.cid, req.body, ctx(req))));
  // «Registrar profesional» (contrato con adendas): lee la adenda o el contrato y propone los datos (no escribe)
  app.post('/api/proyectos/:id/profesionales/leer-documento', seg.requiere('EDITOR'), h((req) => proyectos.leerDocumentoProfesional(req.params.id, (req.body || {}).documento, ctx(req))));
  // «Registrar adenda» de un profesional ya registrado: lee el PDF de la adenda y propone sus datos (no escribe)
  app.post('/api/consultores/:id/adendas/leer-documento', seg.requiere('EDITOR'), h(async (req) => {
    const c = (await servicio.datos()).consultores.find((x) => x.consultor_id === Number(req.params.id) && x.activo !== 0);
    if (!c) throw Object.assign(new Error('Profesional no encontrado'), { estado: 404 });
    return proyectos.leerDocumentoProfesional(c.proyecto_id, (req.body || {}).documento, ctx(req), { consultor_id: c.consultor_id });
  }));
  // «Eliminar registro» de un profesional cuyo registro no se completó (baja lógica; exige motivo)
  app.post('/api/consultores/:id/eliminar-registro', seg.requiere('EDITOR'), h((req) => servicio.eliminarRegistroProfesional(req.params.id, ctx(req))));
  // clave propuesta con los nombres (iniciales que no se repitan en la base); la confirma el registro
  app.post('/api/profesionales/sugerir-clave', seg.requiere('EDITOR'), h(async (req) => {
    const d = await servicio.datos();
    return { clave: sugerirClave(String((req.body || {}).nombres || '').slice(0, 150), d.consultores.map((c) => c.clave)) };
  }));
  app.post('/api/proyectos/:id/profesionales', seg.requiere('EDITOR'), h((req) => servicio.registrarProfesional({ ...(req.body || {}), proyecto_id: req.params.id }, ctx(req))));
  // Proyectos (solo la Dirección OTI): el periodo se calcula con inicio y plazo; la OS y el TDR quedan como documentos del proyecto
  app.post('/api/proyectos/leer-documentos', seg.requiere('ADMIN'), h((req) => proyectos.leerDocumentos((req.body || {}).documentos, ctx(req))));
  // documentos de un profesional que aún no tiene proyecto (registro del proyecto continuo): TDR, OS, adendas o contrato
  app.post('/api/profesionales/leer-documentos', seg.requiere('ADMIN'), h((req) => proyectos.leerProfesional((req.body || {}).documentos, ctx(req))));
  app.post('/api/proyectos', seg.requiere('ADMIN'), h((req) => proyectos.registrar(req.body, ctx(req))));
  // Línea base (db/26, decisión del 14/12/2026): la registra SOLO el Director OTI y sin crear un proyecto; queda para
  // usarla al registrar uno o más proyectos (toda o en parte; el asistente de IA propone lo útil) y para planificar por
  // año. El equipo del proyecto asigna a sus profesionales lo que el proyecto tomó (permisos.js: solo su equipo).
  app.post('/api/lineas-base/leer', seg.requiere('ADMIN'), h((req) => lineaBase.leer((req.body || {}).documento, ctx(req))));
  app.post('/api/proyectos/leer-linea-base', seg.requiere('ADMIN'), h((req) => lineaBase.leer((req.body || {}).documento, ctx(req))));
  // Líneas base registradas (no son de un proyecto): el Jefe de Proyecto no ve el nombre de los proyectos ajenos que las tomaron
  const sinProyectosAjenos = (req, x) => {
    if (!permisos.proyectosVisibles(req.usuario)) return x;
    const ajeno = (p) => p && typeof p === 'object' && 'proyecto_id' in p && 'codigo' in p && !permisos.puedeVerProyecto(req.usuario, p.proyecto_id);
    const recorrer = (v) => (Array.isArray(v) ? v.map((p) => (ajeno(p) ? { proyecto_id: null, codigo: 'Otro proyecto', nombre: 'Otro proyecto' } : recorrer(p)))
      : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).map(([k, y]) => [k, recorrer(y)])) : v);
    return recorrer(x);
  };
  app.get('/api/lineas-base', seg.requiere('EDITOR'), h(async (req) => sinProyectosAjenos(req, await lineaBase.registro.listar())));
  app.post('/api/lineas-base', seg.requiere('ADMIN'), h((req) => lineaBase.registro.registrar(req.body || {}, ctx(req))));
  app.post('/api/lineas-base/sugerir', seg.requiere('ADMIN'), h((req) => lineaBase.registro.sugerir(req.body || {}, ctx(req))));
  app.get('/api/lineas-base/:id', seg.requiere('EDITOR'), h(async (req) => sinProyectosAjenos(req, await lineaBase.registro.detalle(req.params.id))));
  app.patch('/api/lineas-base/:id', seg.requiere('ADMIN'), h((req) => lineaBase.registro.editar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/lineas-base/:id/anio', seg.requiere('ADMIN'), h((req) => lineaBase.registro.programarAnio(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/lineas-base/:id/baja', seg.requiere('ADMIN'), h((req) => lineaBase.registro.baja(req.params.id, req.body || {}, ctx(req))));
  // correcciones de la línea base registrada: actividades (corregir, agregar, mover de requerimiento, retirar) y requerimientos
  app.patch('/api/lineas-base/:id/actividades/:eid', seg.requiere('ADMIN'), h((req) => lineaBase.registro.corregirActividad(req.params.id, req.params.eid, req.body || {}, ctx(req))));
  app.post('/api/lineas-base/:id/actividades', seg.requiere('ADMIN'), h((req) => lineaBase.registro.agregarActividad(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/lineas-base/:id/actividades/:eid/baja', seg.requiere('ADMIN'), h((req) => lineaBase.registro.quitarActividad(req.params.id, req.params.eid, req.body || {}, ctx(req))));
  app.patch('/api/lineas-base/:id/requerimientos', seg.requiere('ADMIN'), h((req) => lineaBase.registro.editarRequerimiento(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/proyectos/:id/linea-base/incorporar', seg.requiere('ADMIN'), h((req) => lineaBase.registro.incorporar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/proyectos/:id/linea-base', seg.requiere('ADMIN'), h((req) => lineaBase.registrar(req.params.id, req.body || {}, ctx(req))));
  app.post('/api/proyectos/:id/linea-base/asignar', seg.requiere('EDITOR'), h((req) => lineaBase.asignar(req.params.id, req.body || {}, ctx(req))));
  // Separar una actividad de la línea base con varios requerimientos o responsables (Revisión de consistencia; Director OTI)
  app.post('/api/linea-base/:id/separar', seg.requiere('ADMIN'), h((req) => lineaBase.separar(req.params.id, req.body || {}, ctx(req))));
  // Cotejo del plan de un profesional con su línea base (vista «Cotejo») y exclusión justificada de una actividad pendiente
  app.get('/api/proyectos/:id/cotejo/:consultor', seg.requiere('EDITOR'), h((req) => lineaBase.cotejo(req.params.id, req.params.consultor)));
  app.post('/api/proyectos/:id/cotejo/:consultor/exclusion', seg.requiere('EDITOR'), h((req) => lineaBase.excluir(req.params.id, req.params.consultor, req.body || {}, ctx(req))));
  app.patch('/api/proyectos/:id', seg.requiere('ADMIN'), h((req) => proyectos.actualizar(req.params.id, req.body, ctx(req))));
  const RUTAS_ENTIDAD = { proyectos: 'proyecto', adendas: 'adenda', contratos: 'contrato', planes: 'plan_trabajo', 'linea-base': 'linea_base_entregable', 'controles-cambio': 'control_cambio', consultores: 'consultor' };
  for (const [ruta, entidad] of Object.entries(RUTAS_ENTIDAD)) {
    // los proyectos los crea y modifica solo el Director OTI; la línea base también la corrige solo él (db/26)
    const nivel = entidad === 'proyecto' || entidad === 'linea_base_entregable' ? 'ADMIN' : 'EDITOR';
    if (entidad === 'proyecto') continue; // rutas propias, arriba
    app.patch(`/api/${ruta}/:id`, seg.requiere(nivel), h((req) => servicio.actualizarEntidad(entidad, req.params.id, req.body, ctx(req))));
    if (entidad !== 'consultor' && entidad !== 'linea_base_entregable' && entidad !== 'contrato') {
      app.post(`/api/${ruta}`, seg.requiere(nivel), h((req) => servicio.crearEntidad(entidad, req.body, ctx(req))));
    }
  }

  // ------------------------------------------------------------ correo diario de alertas (P11, Google Workspace; solo el Administrador)
  const alertasCorreo = crearAlertasCorreo({ config: config.correo, servicio, repo });
  alertasCorreo.programar();
  const sinHtml = ({ html, ...c }) => c;
  app.get('/api/alertas-correo', seg.requiere('ADMIN'), h(async (req) => ({
    configuracion: alertasCorreo.publico(), ultimo_envio: await alertasCorreo.ultimoEnvio(),
    correos: (await alertasCorreo.vistaPrevia()).map(req.query.html === '1' ? (c) => c : sinHtml),
  })));
  app.post('/api/alertas-correo/probar-conexion', seg.requiere('ADMIN'), h(() => alertasCorreo.probarConexion()));
  // prueba: solo el correo que le tocaría al Administrador que la pide (no se registra como envío del día)
  app.post('/api/alertas-correo/enviar', seg.requiere('ADMIN'), h((req) => alertasCorreo.enviar((req.body || {}).prueba ? { soloA: req.usuario.correo } : { usuario: req.usuario.correo, origen: 'UI' })));

  // ------------------------------------------------------------ reporte mensual para Gerencia por correo (solo el Administrador)
  // Lo arma el sistema con alcance de Administrador (todos los proyectos); los montos solo con REPORTE_MENSUAL_MONTOS=true.
  const USUARIO_REPORTE = { rol: 'ADMIN', correo: 'sistema/reporte', nombre: 'Envío automático del Seguimiento de Proyectos', proyectos: [] };
  const generarReporteCorreo = (mes) => permisos.ejecutarConAlcance(permisos.alcanceDe(USUARIO_REPORTE), async () => {
    const reporte = await reporteMensual(USUARIO_REPORTE, mes, { sinMontos: !config.reporte.montos });
    return { reporte, pdf: await generarPdfReporte(reporte) };
  });
  const reporteCorreo = crearReporteCorreo({ config: config.reporte, correo: alertasCorreo, generar: generarReporteCorreo, servicio, repo });
  reporteCorreo.programar();
  app.get('/api/reporte-correo', seg.requiere('ADMIN'), h(async () => {
    const p = await reporteCorreo.programacion();
    return { configuracion: reporteCorreo.publico(), destinatarios: await reporteCorreo.destinatarios(), ultimo_envio: await reporteCorreo.ultimoEnvio(), ...p, enviado: await reporteCorreo.enviadoMes(p.mes) };
  }));
  // prueba: solo al Administrador que la pide (no se registra); envío: a los destinatarios, queda como el del mes
  app.post('/api/reporte-correo/enviar', seg.requiere('ADMIN'), h((req) => {
    const b = req.body || {};
    if (b.mes) rangoMes(b.mes);
    return reporteCorreo.enviar(b.prueba ? { mes: b.mes, soloA: req.usuario.correo } : { mes: b.mes, usuario: req.usuario.correo, origen: 'UI' });
  }));

  // ------------------------------------------------------------ configuración global (Director OTI / Administrador): rige todos los proyectos
  app.put('/api/parametros/:codigo', seg.requiere('ADMIN'), h(async (req) => {
    const r = await repo.guardarParametro(req.params.codigo, req.body.valor ?? '', req.usuario.correo);
    await servicio.recalcularYGuardar(req.usuario.correo, `Parámetro ${req.params.codigo} actualizado`);
    return r;
  }));
  app.post('/api/feriados', seg.requiere('ADMIN'), h(async (req) => {
    const { fecha, descripcion, tipo } = req.body || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || !descripcion) throw Object.assign(new Error('Fecha (AAAA-MM-DD) y descripción son obligatorias'), { estado: 400 });
    await repo.guardarFeriado({ fecha, descripcion, tipo: tipo === 'NO_LABORABLE' ? 'NO_LABORABLE' : 'FERIADO' }, req.usuario.correo);
    await servicio.recalcularYGuardar(req.usuario.correo, 'Calendario actualizado');
  }));
  app.delete('/api/feriados/:fecha', seg.requiere('ADMIN'), h(async (req) => {
    await repo.eliminarFeriado(req.params.fecha, req.usuario.correo);
    await servicio.recalcularYGuardar(req.usuario.correo, 'Calendario actualizado');
  }));

  // ------------------------------------------------------------ carga de documentos (Jefe de Proyecto y Administrador)
  const MAX_DOCUMENTO = 50 * 1024 * 1024;
  // ?proyecto_id=: plantilla del proyecto (su nombre, sus profesionales y, sin adendas, sin esa hoja)
  app.get('/api/documentos/plantilla.xlsx', seg.requiere('JEFE_PROYECTO'), (req, res, next) => {
    (async () => {
      const d = await servicio.datos();
      const proyecto = req.query.proyecto_id ? d.proyectos.find((p) => p.proyecto_id === Number(req.query.proyecto_id) && p.activo !== 0 && p.activo !== false) || null : null;
      const profesionales = proyecto ? d.consultores.filter((c) => c.proyecto_id === proyecto.proyecto_id && c.activo !== 0 && c.activo !== false).sort((a, b) => a.clave.localeCompare(b.clave)).map((c) => ({ clave: c.clave, nombres: c.nombres })) : [];
      const buf = await plantillaXlsx({ proyecto, profesionales });
      const archivo = `plantilla-actualizacion${proyecto ? `-${String(proyecto.codigo).replace(/[^A-Za-z0-9-]/g, '')}` : ''}.xlsx`;
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${archivo}"`, 'Cache-Control': 'no-store' });
      res.send(buf);
    })().catch(next);
  });
  app.post('/api/documentos/previsualizar', seg.requiere('JEFE_PROYECTO'), express.raw({ type: 'application/octet-stream', limit: MAX_DOCUMENTO }), h(async (req) => {
    let nombre = '';
    try { nombre = decodeURIComponent(req.get('X-Nombre') || '').trim(); } catch { /* cabecera mal codificada */ }
    if (!nombre) throw Object.assign(new Error('Falta el nombre del archivo'), { estado: 400 });
    return documentos.previsualizar({ buffer: req.body, nombre: nombre.slice(0, 200), usuario: req.usuario, consultor_id: req.get('X-Profesional') || null, tipo: req.get('X-Tipo') === 'adenda' ? 'adenda' : null });
  }));
  app.post('/api/documentos/aplicar', seg.requiere('JEFE_PROYECTO'), h((req) => documentos.aplicar({ carga_id: req.body && req.body.carga_id, ids: req.body && req.body.ids, ajustes: req.body && req.body.ajustes, usuario: req.usuario })));

  // ------------------------------------------------------------ Actualizar desde archivo (Jefe de Proyecto y Administrador)
  app.post('/api/actualizar-archivo', seg.requiere('JEFE_PROYECTO'), express.raw({ type: 'application/octet-stream', limit: MAX_DOCUMENTO }), h(async (req) => {
    let nombre = '';
    try { nombre = decodeURIComponent(req.get('X-Nombre') || '').trim(); } catch { /* cabecera mal codificada */ }
    if (!nombre) throw Object.assign(new Error('Falta el nombre del archivo'), { estado: 400 });
    return documentos.actualizarDesdeArchivo({ buffer: req.body, nombre: nombre.slice(0, 200), usuario: req.usuario });
  }));
  // El índice no dice de qué proyecto es cada archivo: el Jefe de Proyecto ve solo los que él subió (17/12/2026)
  const archivoPropio = (req, entrada) => req.usuario.rol !== 'JEFE_PROYECTO' || String(entrada.usuario || '').toLowerCase() === String(req.usuario.correo).toLowerCase();
  const exigirArchivoPropio = (req) => { const { entrada } = documentos.buscarArchivo(req.params.id); if (!archivoPropio(req, entrada)) throw Object.assign(new Error('Solo puede ver los archivos que usted subió'), { estado: 403 }); };
  app.get('/api/actualizar-archivo', seg.requiere('JEFE_PROYECTO'), h((req) => documentos.listarArchivos().filter((x) => archivoPropio(req, x))));
  app.get('/api/actualizar-archivo/:id/contenido', seg.requiere('JEFE_PROYECTO'), h((req) => { exigirArchivoPropio(req); return documentos.contenidoArchivo(req.params.id); }));
  app.get('/api/actualizar-archivo/:id/archivo', seg.requiere('JEFE_PROYECTO'), (req, res, next) => {
    try {
      exigirArchivoPropio(req);
      const { entrada, archivo } = documentos.buscarArchivo(req.params.id);
      const inline = entrada.formato === 'pdf' && req.query.descargar !== '1';
      res.set({ 'Content-Type': entrada.formato === 'pdf' ? 'application/pdf' : 'application/octet-stream', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(entrada.archivo)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.sendFile(archivo);
    } catch (e) { next(e); }
  });

  // ------------------------------------------------------------ asistente de IA
  app.post('/api/ia/mensaje', seg.requiere('LECTOR'), h(async (req) => {
    const texto = String((req.body && req.body.texto) || '').trim();
    if (!texto) throw Object.assign(new Error('Escriba una consulta'), { estado: 400 });
    if (texto.length > 4000) throw Object.assign(new Error('La consulta es demasiado larga'), { estado: 400 });
    return agente.conversar({ conversacion_id: req.body.conversacion_id, texto, usuario: req.usuario, consultor_id: req.body.consultor_id, proyecto_id: req.body.proyecto_id });
  }));
  app.post('/api/ia/aplicar', seg.requiere('EDITOR'), h((req) => agente.aplicarPropuesta(req.body.propuesta_id, req.usuario)));

  // ------------------------------------------------------------ estáticos y errores
  // Interfaz: el navegador vuelve a validar cada archivo al abrir la aplicación (no-cache: responde 304 si no cambió),
  // así un cambio publicado se ve sin Ctrl+F5. Antes, con max-age, el navegador seguía usando las pantallas anteriores
  // (en producción, hasta una hora después de actualizar). Las imágenes y fuentes sí se guardan un día.
  app.use(express.static(path.join(config.raiz, 'public'), {
    index: 'index.html',
    setHeaders: (res, ruta) => res.setHeader('Cache-Control', /\.(png|jpe?g|svg|webp|ico|woff2?)$/i.test(ruta) ? 'public, max-age=86400' : 'no-cache'),
  }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const estado = err.estado || (err.status >= 400 && err.status < 500 ? err.status : 0) || (err.codigo === 'CICLO_DEPENDENCIAS' ? 400 : 500);
    if (estado >= 500) console.error('[error]', err);
    res.status(estado).json({ error: estado >= 500 && config.produccion ? 'Error interno. Revise el registro del servidor.' : err.message, requiereMotivo: err.requiereMotivo, actual: err.actual, requiereLineaBase: err.requiereLineaBase, actividades: err.actividades, pendientes: err.pendientes });
  });

  return { app, repo, servicio, generarReporteCorreo };
}

if (require.main === module) {
  crearApp().then(({ app, repo }) => {
    app.listen(config.puerto, () => {
      console.log(`Seguimiento Actividades Gestiona Forestal 2026 → http://localhost:${config.puerto}  (datos: ${repo.tipo}${config.ia.claveApi ? ', asistente IA activo' : ', asistente IA sin clave'})`);
    });
  }).catch((err) => { console.error('No se pudo iniciar:', err.message); process.exit(1); });
}

module.exports = { crearApp };
