/**
 * HABI WORKSPACE — PROYECTO UNIFICADO
 *
 * Reúne en un solo script lo que antes eran proyectos separados:
 *   - WhatsHabi (marcador -> buzón de visita, sala de Google Meet, mensaje)
 *   - Carpetas (crear carpeta del NID, SEGUNDA VISITA, agenda, historial)
 *   - Comparativos (búsqueda de hasta 3 carpetas de fotos)
 * Editor y Recorder siguen siendo proyectos aparte y se abren en otra pestaña.
 *
 * Todas las funciones originales se conservan con el mismo nombre y la misma lógica.
 * Lo nuevo está al final de la sección CARPETAS: procesarVisita y resolverVisitaExistente.
 */

/**
 * VERSIÓN DE LA APP — CAMBIA ESTOS DOS VALORES CON CADA MEJORA.
 * Los usuarios que tengan la página abierta verán un aviso para actualizarla
 * (se revisa cada minuto y al volver a la pestaña).
 */
var APP_VERSION = '2026-12-06.1';
var APP_NOVEDADES = 'hora en Visita activa y desplegable, y sugerencias de ciudad/municipio al crear carpeta';

function obtenerVersionApp() {
  return { version: APP_VERSION, novedades: APP_NOVEDADES };
}

/**
 * Punto de entrada único de la Web App.
 *  - ?visita=...  -> el marcador deja la visita elegida en el buzón (WhatsHabi).
 *  - ?agenda=...  -> el marcador deja la agenda completa en el buzón (Carpetas).
 *  - sin parámetros -> la pantalla única.
 */
function doGet(e) {
  var p = (e && e.parameter) ? e.parameter : {};

  // El marcador comprueba en silencio si este usuario ya autorizó la app (si no, Google nunca ejecuta esto)
  if (p.ping && p.callback && /^__whAck\d{6,20}$/.test(String(p.callback))) {
    return ContentService
      .createTextOutput(p.callback + '("ping");')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  // Ventana que abre el marcador la primera vez: al llegar aquí, Google ya mostró y el usuario aceptó los permisos
  if (p.permisos) {
    return HtmlService.createHtmlOutput('<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<style>body{font-family:Arial,sans-serif;background:#0b0914;color:#f3f0fc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center}h2{margin:0 0 8px}</style>'
      + '</head><body><div><h2>✅ Permisos concedidos</h2><p>Ya puedes cerrar esta ventana y pulsar de nuevo el marcador WH.</p></div>'
      + '<script>setTimeout(function(){try{window.top.close()}catch(e){}},1800)</script></body></html>')
      .setTitle('Permisos de Habi Workspace')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  }
  if (p.visita) {
    return guardarVisitaDesdeMarcador_(p.visita, p.callback);
  }
  if (p.agenda) {
    return guardarAgendaDesdeMarcador_(p);
  }

  const faviconUrl = "https://drive.google.com/uc?id=1Q4kse7WXNq049i-oY5jUtS4S0IX-3znf&export=download&format=.png";

  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Habi Workspace')
    .setFaviconUrl(faviconUrl)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0');
}

/**
 * URL de esta Web App (la usa el marcador para enviar la visita y la agenda).
 */
function obtenerUrlApp() {
  var url = ScriptApp.getService().getUrl() || '';
  return url.replace(/\/dev$/, '/exec');
}


/* ============================================================================================
 * SECCIÓN WHATSHABI (Meet, usuario, buzón de visita del marcador)
 * ============================================================================================ */

/**
 * Crea una reunión oficial en Google Calendar con sala de Google Meet
 * vinculando el NID en el título para que inspector y cliente se unan a la misma videollamada.
 * Se programa para la fecha y hora exacta escaneada de la agenda.
 * Duración configurada: 30 minutos.
 * 
 * El evento se crea en el calendario PRINCIPAL DEL USUARIO que usa la app (executeAs:
 * USER_ACCESSING; cada usuario autoriza sus permisos de Calendar la primera vez).
 */
function crearReunionMeetOficial(nid, horaStr, fechaStr, emailInspector) {
  /* REGLA ESTRICTA: la reunión SOLO se crea en el calendario del usuario que usa la app. Se bloquea únicamente
     cuando se PRUEBA que no es así:
       (a) la app corre como otra cuenta (usuario activo y cuenta de ejecución conocidos y distintos), o
       (b) el calendario donde se crearía NO es el del correo del inspector configurado en Ajustes.
     Si Google no entrega los correos (falta el permiso de correo), no se bloquea: con "Ejecutar como: Usuario que
     accede a la aplicación" el calendario 'primary' ya es el de quien usa la app. */
  var activo = '', efectivo = '', calId = '';
  try { activo = String(Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (eA) {}
  try { efectivo = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (eE) {}
  try { calId = String(Calendar.Calendars.get('primary').id || '').toLowerCase(); } catch (eC) {}
  var declarado = String(emailInspector || '').trim().toLowerCase();
  if (activo && efectivo && activo !== efectivo) {
    throw new Error('REUNION_BLOQUEADA: la app se está ejecutando con otra cuenta (' + efectivo + ') y no con la tuya (' + activo + '). La implementación debe estar en "Ejecutar como: Usuario que accede a la aplicación".');
  }
  if (declarado && declarado.indexOf('@') !== -1 && calId && declarado !== calId) {
    throw new Error('REUNION_BLOQUEADA: la reunión se crearía en el calendario de ' + calId + ' y no en el tuyo (' + declarado + '). La implementación debe estar en "Ejecutar como: Usuario que accede a la aplicación".');
  }
  try {
    let inicio = new Date();

    // 1. Asignar la fecha exacta detectada de la agenda (DD/MM/AAAA)
    if (fechaStr && fechaStr.trim() !== "") {
      const partes = fechaStr.trim().split('/');
      if (partes.length === 3) {
        const dia = parseInt(partes[0], 10);
        const mes = parseInt(partes[1], 10) - 1;
        const anio = parseInt(partes[2], 10);
        inicio = new Date(anio, mes, dia, 0, 0, 0);
      }
    }

    // 2. Asignar la hora exacta detectada de la agenda
    if (horaStr && horaStr.trim() !== "") {
      let horaLimpia = horaStr.trim();
      const esPM = /pm/i.test(horaLimpia);
      const esAM = /am/i.test(horaLimpia);

      horaLimpia = horaLimpia.replace(/am|pm/ig, '').trim();
      const partesHora = horaLimpia.split(':');

      let horas = parseInt(partesHora[0], 10);
      let minutos = parseInt(partesHora[1] || "0", 10);

      if (esPM && horas < 12) horas += 12;
      if (esAM && horas === 12) horas = 0;

      inicio.setHours(horas, minutos, 0, 0);
    }

    // 3. Duración de 30 minutos exactos
    const fin = new Date(inicio.getTime() + (30 * 60 * 1000));
    
    const titulo = nid ? "Visita Técnica Habi - NID " + nid : "Visita Técnica Habi";

    // Formatear en la zona horaria de Bogotá (-05:00) para evitar desfases
    const tz = "America/Bogota";
    const inicioIso = Utilities.formatDate(inicio, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");
    const finIso = Utilities.formatDate(fin, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");

    var correoDestino = activo || calId || declarado;

    // Si esta visita (mismo NID, fecha y hora) ya tiene reunión en el calendario de este usuario, se reutiliza su enlace de Meet
    try {
      var existentes = Calendar.Events.list('primary', {
        timeMin: inicioIso,
        timeMax: finIso,
        q: titulo,
        singleEvents: true,
        maxResults: 25
      });
      var listaEx = (existentes && existentes.items) || [];
      for (var ie = 0; ie < listaEx.length; ie++) {
        var ev = listaEx[ie];
        if (!ev || ev.status === 'cancelled' || String(ev.summary || '').trim() !== titulo) continue;
        var iniEv = ev.start && ev.start.dateTime ? new Date(ev.start.dateTime).getTime() : 0;
        if (Math.abs(iniEv - inicio.getTime()) > 60000) continue;
        var linkEx = ev.hangoutLink || '';
        if (!linkEx && ev.conferenceData && ev.conferenceData.entryPoints) {
          for (var ip = 0; ip < ev.conferenceData.entryPoints.length; ip++) {
            if (ev.conferenceData.entryPoints[ip].entryPointType === 'video') { linkEx = ev.conferenceData.entryPoints[ip].uri; break; }
          }
        }
        if (linkEx) return linkEx;
      }
    } catch (eBuscar) {
      Logger.log("No se pudo buscar una reunión existente: " + eBuscar.toString());
    }

    const eventoConfig = {
      summary: titulo,
      description: "Reunión técnica virtual generada desde Habi Workspace.\nNID: " + (nid || "No especificado") + (correoDestino ? "\nInspector responsable: " + correoDestino : ""),
      start: {
        dateTime: inicioIso
      },
      end: {
        dateTime: finIso
      },
      conferenceData: {
        createRequest: {
          requestId: Utilities.getUuid(),
          conferenceSolutionKey: {
            type: "hangoutsMeet"
          }
        }
      }
    };

    // Sin invitados y sin correos: el evento vive solo en el calendario principal del usuario.
    const eventoCreado = Calendar.Events.insert(eventoConfig, 'primary', {
      conferenceDataVersion: 1,
      sendUpdates: 'none'
    });

    if (eventoCreado && eventoCreado.hangoutLink) {
      return eventoCreado.hangoutLink;
    }

    if (eventoCreado && eventoCreado.conferenceData && eventoCreado.conferenceData.entryPoints) {
      for (let i = 0; i < eventoCreado.conferenceData.entryPoints.length; i++) {
        if (eventoCreado.conferenceData.entryPoints[i].entryPointType === 'video') {
          return eventoCreado.conferenceData.entryPoints[i].uri;
        }
      }
    }

    return "";
  } catch (error) {
    Logger.log("Error creando la sala oficial de Meet: " + error.toString());
    if (String(error && error.message).indexOf('REUNION_BLOQUEADA') === 0) { throw error; }
    return "";
  }
}

/**
 * Retorna el correo del usuario actualmente autenticado en el dominio de Habi.
 */
function obtenerUsuarioActual() {
  try {
    var email = Session.getActiveUser().getEmail() || '';
    return { email: email.toLowerCase() };
  } catch (e) {
    return { email: '' };
  }
}


/* ===================== BUZÓN WHATSHABI (marcador en Habi -> WhatsHabi) ===================== */

/**
 * Recibe la visita enviada por el marcador desde la página de Habi y la deja en el buzón
 * del canal del inspector (se conserva 15 minutos). WhatsHabi la recoge sola.
 */
/** Cola de visitas pendientes por inspector (varias visitas marcadas a la vez llegan todas, en orden). */
function encolarVisita_(canal, obj) {
  var cache = CacheService.getScriptCache();
  var clave = 'whv_' + canal;
  var lock = LockService.getScriptLock();
  lock.waitLock(8000);
  try {
    var cola = [];
    if (!obj.vacia) {
      try { cola = JSON.parse(cache.get(clave) || '[]'); } catch (e) { cola = []; }
      if (!Array.isArray(cola)) { cola = (cola && cola.nid) ? [cola] : []; }
      cola = cola.filter(function (x) { return x && !x.vacia && x.id !== obj.id; });
    }
    cola.push(obj);
    cola.sort(function (a, b) {
      var la = String(a.lote || ''), lb = String(b.lote || '');
      if (la !== lb) { return la < lb ? -1 : 1; }
      return (Number(a.ord) || 0) - (Number(b.ord) || 0);
    });
    cache.put(clave, JSON.stringify(cola.slice(-15)), 900);
  } finally {
    lock.releaseLock();
  }
}

function guardarVisitaDesdeMarcador_(texto, callback) {
  var ok = false;
  var nid = '';
  var idVisita = '';
  try {
    var obj = JSON.parse(texto);
    var canal = String(obj.canal || '');
    if (/^[A-Za-z0-9]{16,64}$/.test(canal) && (obj.nid || obj.vacia === true)) {
      delete obj.canal;
      if (obj.vacia === true) { obj = { vacia: true, id: obj.id }; }
      encolarVisita_(canal, obj);
      nid = String(obj.nid || '').replace(/[^0-9A-Za-z]/g, '');
      idVisita = String(obj.id || '').replace(/[^0-9A-Za-z]/g, '');
      ok = true;
    }
  } catch (err) {
    ok = false;
  }

  // Envío silencioso desde el marcador: responde con una llamada JavaScript de confirmación
  if (callback && /^__whAck\d{6,20}$/.test(String(callback))) {
    return ContentService
      .createTextOutput(callback + '(' + JSON.stringify(ok ? idVisita : '') + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  var cuerpo = ok
    ? '<h2>💜 Visita ' + nid + ' enviada a WhatsHabi</h2>'
    : '<h2>⚠️ No se pudo enviar la visita</h2>';
  var html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<style>body{font-family:Arial,sans-serif;background:#0b0914;color:#f3f0fc;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;}h2{font-size:18px;}</style>'
    + '</head><body><div>' + cuerpo + '</div></body></html>';

  return HtmlService.createHtmlOutput(html)
    .setTitle('WhatsHabi')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * Devuelve (y vacía) la visita pendiente del canal del inspector, o "" si no hay.
 */
function leerVisitaPendiente(canal) {
  canal = String(canal || '');
  if (!/^[A-Za-z0-9]{16,64}$/.test(canal)) { return ''; }
  var cache = CacheService.getScriptCache();
  var clave = 'whv_' + canal;
  if (!cache.get(clave)) { return ''; }
  var lock = LockService.getScriptLock();
  lock.waitLock(5000);
  var valor = '';
  try {
    valor = cache.get(clave);
    if (valor) { cache.remove(clave); }
  } finally {
    lock.releaseLock();
  }
  return valor || '';
}


/* ============================================================================================
 * SECCIÓN CARPETAS (crear carpeta del NID, SEGUNDA VISITA, agenda, historial, realizados)
 * ============================================================================================ */

const COLOR_PRINCIPAL = '#6300CC';

// ID extraído del enlace proporcionado
const ID_PLANTILLA_SHEET = "1fqwIG8owme0g1Kz2xsO9B6A7BfLlFGkj"; 

// BÚSQUEDA ULTRA RÁPIDA DE NID
function buscarNID(nid) {
  if (!nid) return null;
  const searchQuery = "mimeType = 'application/vnd.google-apps.folder' and title contains '" + nid.toString().trim() + "' and trashed = false";
  
  const folders = DriveApp.searchFolders(searchQuery);
  if (folders.hasNext()) {
    const folder = folders.next();
    return {
      nombre: folder.getName(),
      url: folder.getUrl()
    };
  }
  return null;
}

function crearCarpetas(data) {
  let mainFolder;
  let nombreCarpetaRegistro;

  // Capitalización formateada
  const nidCap = capitalize(data.nid);
  const conjuntoCap = capitalize(data.conjunto);
  const direccionCap = capitalize(data.direccion);
  const ciudadCap = capitalize(data.ciudad);

  if (data.esSegundaVisita) {
    // 1. Extraer ID de la carpeta destino (Carpeta raíz de la propiedad existente)
    const parentId = extraerFolderId(data.folderUrl);
    if (!parentId) {
      throw new Error("El enlace o ID de la carpeta destino no es válido.");
    }
    const destinoFolder = DriveApp.getFolderById(parentId);

    // 2. Crear carpeta "SEGUNDA VISITA" dentro de la carpeta seleccionada
    mainFolder = destinoFolder.createFolder("SEGUNDA VISITA");
    nombreCarpetaRegistro = `${nidCap}
${conjuntoCap} (SEGUNDA VISITA)`;

  } else {
    // 1. Crear carpeta principal normal en la raíz asignada
    const parentId = "1Tlsw6NJ5mbZLT-7X666s76n4kUaUaT3b";
    const parentFolder = DriveApp.getFolderById(parentId);
    const nombreCarpeta = `${nidCap}
- 
${conjuntoCap}
- 
${direccionCap}
- 
${ciudadCap}`;
    mainFolder = parentFolder.createFolder(nombreCarpeta);
    nombreCarpetaRegistro = nombreCarpeta;
  }

  // 4. Preparar subcarpetas estándar dentro de la carpeta activa (Principal o SEGUNDA VISITA)
  const subcarpetas = ["Medidores y vistas", "Fotos comerciales o 360", "Fotos y videos", "AUTOVISITA"];
  if (data.documentos) subcarpetas.push("Documentos");
  if (data.alerta) subcarpetas.push("Alerta");

  // Crear subcarpetas
  for (let i = 0; i < subcarpetas.length; i++) {
    mainFolder.createFolder(subcarpetas[i]);
  }

  // 5-6. Copia del multiformato: solo para visitas Virtual o Presencial (la Autovisita no lleva multiformato)
  const copiarMultiformato = !(data.tipo && /autovisita/i.test(String(data.tipo)));
  if (copiarMultiformato) {
  // 5. Obtener el archivo original y hacer la copia con formato NID - CONJUNTO
  const archivoPlantilla = DriveApp.getFileById(ID_PLANTILLA_SHEET);
  const nombreArchivoFormateado = (data.nid + " - " + data.conjunto).toUpperCase();
  
  const copiaArchivo = archivoPlantilla.makeCopy(nombreArchivoFormateado, mainFolder);

  // 6. Modificar la celda B3 del Spreadsheet
  try {
    const sheet = SpreadsheetApp.open(copiaArchivo).getSheets()[0];
    const range = sheet.getRange("B3");
    range.setValue(range.getValue() + " " + nombreArchivoFormateado);
  } catch (error) {
    Logger.log("Nota sobre edición de la celda: " + error.toString());
  }
  }

  const registro = {
    nombre: nombreCarpetaRegistro,
    url: mainFolder.getUrl(),
    nid: String(data.nid || ''),
    fecha: new Date().toISOString()
  };

  // Guardados en segundo plano
  guardarHistorial(registro, data.canal);
  if (!data.esSegundaVisita) {
    guardarEnMemoriaConjuntos(data);
  }

  return registro;
}

// Función auxiliar para extraer el ID de la carpeta desde un enlace o texto de ID
/**
 * Lee el nombre ACTUAL de una carpeta en Drive (por si lo cambiaste directamente allá).
 * Devuelve { ok, nombre, papelera }.
 */
function sincronizarCarpeta(url) {
  try {
    var id = extraerFolderId(url);
    if (!id) return { ok: false };
    var f = DriveApp.getFolderById(id);
    return { ok: true, nombre: f.getName(), papelera: f.isTrashed() };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
}

function extraerFolderId(urlOrId) {
  if (!urlOrId) return null;
  const match = urlOrId.match(/[-\w]{25,}/);
  return match ? match[0] : urlOrId.trim();
}

// MEMORIA COMPARTIDA PARA TODOS LOS USUARIOS (ScriptProperties)
function guardarEnMemoriaConjuntos(data) {
  const props = PropertiesService.getScriptProperties();
  let memoria = JSON.parse(props.getProperty("MEMORIA_CONJUNTOS") || "[]");
  
  const existe = memoria.findIndex(item => item.conjunto.toLowerCase() === data.conjunto.toLowerCase());
  
  const nuevoDato = {
    conjunto: capitalize(data.conjunto),
    direccion: capitalize(data.direccion),
    ciudad: capitalize(data.ciudad)
  };

  if (existe !== -1) {
    memoria[existe] = nuevoDato;
  } else {
    memoria.push(nuevoDato);
  }
  
  props.setProperty("MEMORIA_CONJUNTOS", JSON.stringify(memoria));
}

function obtenerMemoriaConjuntos() {
  const props = PropertiesService.getScriptProperties();
  return JSON.parse(props.getProperty("MEMORIA_CONJUNTOS") || "[]");
}

// HISTORIAL INDIVIDUAL POR INSPECTOR
// La app se ejecuta con la cuenta de quien la publica, por eso el historial NO puede guardarse en
// UserProperties (sería el mismo para todos). Se guarda por "canal" personal de cada inspector.
const MAX_HISTORIAL = 25;

function canalValido_(canal) {
  return /^[A-Za-z0-9]{16,64}$/.test(String(canal || ''));
}

function guardarHistorialLista_(canal, historial) {
  historial = (historial || []).slice(0, MAX_HISTORIAL);
  while (JSON.stringify(historial).length > 8500 && historial.length > 1) { historial.pop(); }
  PropertiesService.getScriptProperties().setProperty('HIST_' + canal, JSON.stringify(historial));
}

function guardarHistorial(registro, canal) {
  if (!canalValido_(canal)) { return; }
  const props = PropertiesService.getScriptProperties();
  const clave = 'HIST_' + canal;
  let historial = [];
  try { historial = JSON.parse(props.getProperty(clave) || "[]"); } catch (e) { historial = []; }

  historial.unshift(registro);
  historial = historial.slice(0, MAX_HISTORIAL);
  while (JSON.stringify(historial).length > 8500 && historial.length > 1) { historial.pop(); }

  props.setProperty(clave, JSON.stringify(historial));
}

function obtenerHistorial(canal) {
  if (!canalValido_(canal)) { return []; }
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty('HIST_' + canal) || "[]");
  } catch (e) {
    return [];
  }
}

/* ===================== REALIZADOS (visitas ya terminadas) ===================== */
// Lista por inspector (canal) de NIDs marcados como REALIZADOS: salen de la Agenda de Habi
// y su carpeta queda en "Mis carpetas creadas".
const MAX_REALIZADOS = 300;

function realizadosCanal_(canal) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('REAL_' + canal) || '[]'); } catch (e) { return []; }
}

function marcarRealizado(canal, nid) {
  canal = String(canal || '');
  nid = String(nid || '').replace(/\D/g, '');
  if (!canalValido_(canal)) { throw new Error('Abre Carpetas desde WORK SPACE HABI para poder marcar visitas como realizadas.'); }
  if (nid.length < 5) { throw new Error('NID inv\u00e1lido.'); }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var lista = realizadosCanal_(canal);
    if (lista.indexOf(nid) === -1) { lista.unshift(nid); }
    PropertiesService.getScriptProperties().setProperty('REAL_' + canal, JSON.stringify(lista.slice(0, MAX_REALIZADOS)));

    var hist = obtenerHistorial(canal);
    var hubo = false;
    hist.forEach(function (r) { if (String(r.nid || '') === nid) { r.realizado = true; hubo = true; } });
    if (!hubo) {
      var ex = buscarNID(nid);
      if (ex) { hist.unshift({ nombre: ex.nombre, url: ex.url, nid: nid, fecha: new Date().toISOString(), realizado: true }); }
    }
    guardarHistorialLista_(canal, hist);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

var RX_ESTADO_HECHA = /finaliz|realizad|cancel|no\s*asist/i;

function marcarVariosRealizados_(canal, nids) {
  var lock = LockService.getScriptLock();
  lock.waitLock(8000);
  try {
    var lista = realizadosCanal_(canal);
    var nuevos = nids.filter(function (n) { return lista.indexOf(n) === -1; });
    if (!nuevos.length) { return; }
    lista = nuevos.concat(lista).slice(0, MAX_REALIZADOS);
    PropertiesService.getScriptProperties().setProperty('REAL_' + canal, JSON.stringify(lista));
    var hist = obtenerHistorial(canal);
    hist.forEach(function (r) { if (nuevos.indexOf(String(r.nid || '')) !== -1) { r.realizado = true; } });
    guardarHistorialLista_(canal, hist);
  } finally {
    lock.releaseLock();
  }
}

/** NIDs con check de este inspector. */
function estadoRealizados(canal) {
  canal = String(canal || '');
  if (!canalValido_(canal)) { return []; }
  return realizadosCanal_(canal);
}

function desmarcarRealizado(canal, nid) {
  canal = String(canal || '');
  nid = String(nid || '').replace(/\D/g, '');
  if (!canalValido_(canal) || nid.length < 5) { throw new Error('Datos inv\u00e1lidos.'); }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var lista = realizadosCanal_(canal).filter(function (x) { return x !== nid; });
    PropertiesService.getScriptProperties().setProperty('REAL_' + canal, JSON.stringify(lista));
    var hist = obtenerHistorial(canal);
    hist.forEach(function (r) { if (String(r.nid || '') === nid) { delete r.realizado; } });
    guardarHistorialLista_(canal, hist);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function capitalize(text) {
  if (!text) return "";
  text = text.toString().toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}


/* ===================== AGENDA DESDE HABI (marcador) ===================== */

function lim_(t) {
  return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 160);
}

/**
 * Recibe (por partes) la lista de visitas que ve el marcador en Habi y la guarda
 * en el buzón del canal del inspector. Solo guarda datos de la carpeta (sin datos del cliente).
 */
function guardarAgendaDesdeMarcador_(p) {
  var ok = false;
  var lote = '';
  try {
    var canal = String(p.canal || '');
    var obj = JSON.parse(p.agenda);
    if (/^[A-Za-z0-9]{16,64}$/.test(canal) && obj && Array.isArray(obj.visitas) && obj.lote) {
      lote = String(obj.lote).replace(/[^0-9A-Za-z]/g, '').slice(0, 40);
      var cache = CacheService.getScriptCache();
      var clave = 'agd_' + canal;
      var i = parseInt(obj.i, 10) || 0;
      var n = parseInt(obj.n, 10) || 1;
      var visitas = [];
      if (i > 0) {
        var previo = cache.get(clave);
        if (previo) {
          var po = JSON.parse(previo);
          if (po && po.lote === lote) { visitas = po.visitas || []; }
        }
      }
      obj.visitas.slice(0, 10).forEach(function (v) {
        var nid = String((v && v.nid) || '').replace(/\D/g, '');
        if (nid.length < 5 || nid.length > 20) { return; }
        visitas.push({
          nid: nid,
          conjunto: lim_(v.conjunto),
          direccion: lim_(v.direccion),
          ciudad: lim_(v.ciudad),
          tipoTexto: lim_(v.tipoTexto),
          fechaHora: lim_(v.fechaHora),
          estado: lim_(v.estado)
        });
      });
      cache.put(clave, JSON.stringify({ lote: lote, visitas: visitas.slice(0, 60), completo: (i + 1 >= n), ts: Date.now() }), 21600);
      ok = true;
      // Check automático: las visitas que Habi ya muestra como finalizadas / no realizadas quedan marcadas al instante
      try {
        var hechas = obj.visitas.filter(function (v) { return v && RX_ESTADO_HECHA.test(String(v.estado || '')); })
          .map(function (v) { return String(v.nid || '').replace(/\D/g, ''); }).filter(function (x) { return x.length >= 5; });
        if (hechas.length) { marcarVariosRealizados_(canal, hechas); }
      } catch (eChk) {}
    }
  } catch (err) {
    ok = false;
  }

  var cb = String(p.callback || '');
  if (!/^__whAck\d{6,20}$/.test(cb)) {
    return ContentService.createTextOutput(ok ? 'ok' : 'error');
  }
  return ContentService
    .createTextOutput(cb + '(' + JSON.stringify(ok ? lote : '') + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/**
 * Devuelve la agenda guardada si es distinta a la que ya vio el cliente, o "" si no hay novedades.
 */
function leerAgenda(canal, loteVisto) {
  canal = String(canal || '');
  if (!/^[A-Za-z0-9]{16,64}$/.test(canal)) { return ''; }
  var v = CacheService.getScriptCache().get('agd_' + canal);
  if (!v) { return ''; }
  try {
    var o = JSON.parse(v);
    if (!o.completo) { return ''; }
    if (String(o.lote) === String(loteVisto || '')) { return ''; }
    var hechos = realizadosCanal_(canal);
    if (hechos.length && Array.isArray(o.visitas)) {
      o.visitas = o.visitas.filter(function (x) { return hechos.indexOf(String(x.nid)) === -1; });
      return JSON.stringify(o);
    }
  } catch (e) {
    return '';
  }
  return v;
}

/**
 * Para cada NID indica si ya existe su carpeta (y su SEGUNDA VISITA, si la tiene).
 */
function estadoAgenda(nids) {
  var salida = {};
  (nids || []).slice(0, 40).forEach(function (nid) {
    var n = String(nid || '').replace(/\D/g, '');
    if (n.length < 5) { return; }
    var r = buscarNID(n);
    if (!r) { salida[n] = { existe: false }; return; }
    var info = { existe: true, nombre: r.nombre, url: r.url };
    try {
      var seg = DriveApp.getFolderById(extraerFolderId(r.url)).getFoldersByName('SEGUNDA VISITA');
      if (seg.hasNext()) { info.segundaUrl = seg.next().getUrl(); }
    } catch (e) {}
    salida[n] = info;
  });
  return salida;
}

/**
 * Normaliza una dirección para compararla: sin tildes, Cra=Carrera, Cl=Calle..., y separa letras de números
 * ("73sur" = "73 sur", "70C" = "70 c").
 */
function normalizarDirBusqueda_(s) {
  var t = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[^a-z0-9]+/g, ' ');
  t = t.replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2');
  var ab = { carrera: 'cra', carr: 'cra', cra: 'cra', kr: 'cra', cr: 'cra', krr: 'cra', calle: 'cl', cll: 'cl', cl: 'cl', avenida: 'av', aven: 'av', av: 'av', transversal: 'tv', transv: 'tv', trans: 'tv', tv: 'tv', diagonal: 'dg', diag: 'dg', dg: 'dg' };
  var ign = { no: 1, nro: 1, numero: 1, n: 1 };
  return t.trim().split(/\s+/).filter(function (x) { return x && !ign[x]; }).map(function (x) { return ab[x] || x; }).join(' ');
}

/**
 * Palabras de la dirección que llevan números (las más largas primero) para filtrar en Drive.
 */
function tokensDriveDireccion_(dir) {
  var crudos = String(dir || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  var conDigito = crudos.filter(function (t) { return /\d/.test(t); });
  conDigito.sort(function (a, b) { return b.length - a.length; });
  return conDigito.slice(0, 2);
}

/**
 * Busca en Drive carpetas con la misma dirección y devuelve los nombres de conjunto que tienen
 * ("NID - CONJUNTO - DIRECCIÓN - CIUDAD"), para sugerirlos cuando Habi no trae el conjunto.
 */
function buscarConjuntosPorDireccion(direccion) {
  var objetivo = normalizarDirBusqueda_(direccion);
  var tokens = tokensDriveDireccion_(direccion);
  if (objetivo.length < 5 || !tokens.length) { return []; }

  var porConjunto = {};
  var orden = [];
  var vistos = {};
  for (var t = 0; t < tokens.length; t++) {
    var it = DriveApp.searchFolders("mimeType = 'application/vnd.google-apps.folder' and title contains '" + tokens[t] + "' and trashed = false");
    var n = 0;
    while (it.hasNext() && n < 400) {
      n++;
      var carpeta = it.next();
      var urlCarpeta = carpeta.getUrl();
      if (vistos[urlCarpeta]) { continue; }
      vistos[urlCarpeta] = true;
      var nombre = String(carpeta.getName()).replace(/\s*\r?\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
      if (!/^\d{5,}\s*-\s*/.test(nombre) || /segunda visita/i.test(nombre)) { continue; }
      var resto = nombre.replace(/^\d{5,}\s*-\s*/, '');
      if ((' ' + normalizarDirBusqueda_(resto) + ' ').indexOf(' ' + objetivo + ' ') === -1) { continue; }
      var partes = resto.split(' - ');
      var conjunto = String(partes[0] || '').trim();
      if (!conjunto || /^\d+$/.test(conjunto)) { continue; }
      var ciudad = partes.length > 2 ? String(partes[partes.length - 1]).trim() : '';
      var clave = conjunto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
      if (!porConjunto[clave]) {
        porConjunto[clave] = { conjunto: conjunto, ciudad: ciudad, cantidad: 0, nid: nombre.match(/^\d+/)[0], url: carpeta.getUrl() };
        orden.push(clave);
      }
      porConjunto[clave].cantidad++;
    }
  }

  return orden.map(function (k) { return porConjunto[k]; })
    .sort(function (a, b) { return b.cantidad - a.cantidad; })
    .slice(0, 5);
}

function conjuntoDesdeNombre_(nombre) {
  var partes = String(nombre || '').replace(/\s*\r?\n\s*/g, ' ').split(' - ');
  return partes.length > 1 ? partes[1].trim() : '';
}

/**
 * Crea la carpeta de un NID desde la agenda (o su SEGUNDA VISITA), con las mismas subcarpetas
 * y la misma lógica de siempre. No crea duplicados si otra persona ya la creó.
 * item: { nid, conjunto, direccion, ciudad, tipo, segunda }
 */
function crearDesdeAgenda(item) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var nid = String((item && item.nid) || '').replace(/\D/g, '');
    if (nid.length < 5) { throw new Error('NID inválido.'); }
    var existente = buscarNID(nid);

    if (item.segunda) {
      if (!existente) { throw new Error('No existe la carpeta principal de este NID para crear la SEGUNDA VISITA.'); }
      var idPrincipal = extraerFolderId(existente.url);
      var yaSeg = DriveApp.getFolderById(idPrincipal).getFoldersByName('SEGUNDA VISITA');
      if (yaSeg.hasNext()) {
        return { ok: true, yaExistia: true, segundaUrl: yaSeg.next().getUrl() };
      }
      var conjuntoSeg = String(item.conjunto || '').trim() || conjuntoDesdeNombre_(existente.nombre);
      var regSeg = crearCarpetas({
        nid: nid,
        conjunto: conjuntoSeg,
        direccion: '',
        ciudad: '',
        documentos: false,
        alerta: false,
        esSegundaVisita: true,
        folderUrl: existente.url,
        tipo: item.tipo || '',
        canal: item.canal || ''
      });
      return { ok: true, nombre: regSeg.nombre, segundaUrl: regSeg.url };
    }

    if (existente) {
      return { ok: true, yaExistia: true, nombre: existente.nombre, url: existente.url };
    }

    var conjunto = String(item.conjunto || '').trim();
    var direccion = String(item.direccion || '').trim();
    var ciudad = String(item.ciudad || '').trim();
    if (!conjunto || !direccion || !ciudad) {
      throw new Error('Faltan datos: conjunto, dirección y ciudad son obligatorios.');
    }
    var reg = crearCarpetas({
      nid: nid,
      conjunto: conjunto,
      direccion: direccion,
      ciudad: ciudad,
      documentos: false,
      alerta: false,
      esSegundaVisita: false,
      tipo: item.tipo || '',
        canal: item.canal || ''
    });
    return { ok: true, nombre: reg.nombre, url: reg.url };
  } finally {
    lock.releaseLock();
  }
}


/* ============================================================================================
 * NUEVO: VISITA UNIFICADA — carpeta automática y detección de 1ª / 2ª visita
 *
 * Se ejecuta sola cuando llega la visita elegida en el marcador. Reglas:
 *   - NID sin carpeta                      -> crea la carpeta completa (1ª visita).
 *   - NID con carpeta y la misma visita     -> no duplica, solo devuelve la carpeta.
 *   - NID con carpeta y visita DISTINTA cuya primera visita ya pasó -> 2ª visita: crea (o ubica)
 *     "SEGUNDA VISITA" dentro de la carpeta principal.
 *   - NID con carpeta sin registro (creada antes de esta versión) o cuya primera visita aún no ha
 *     ocurrido (puede ser una reprogramación) -> pide confirmar una sola vez, para no crear una
 *     SEGUNDA VISITA por error.
 * La visita que originó cada carpeta se guarda en ScriptProperties como V1_<nid> / V2_<nid>.
 * ============================================================================================ */

var RX_SEGUNDA_TEXTO = /segunda\s+visita|2\s*[ªº]?\s*(da|a)?\s*visita|revisita|re-visita/i;

function idVisita_(item) {
  return String((item && item.fechaHora) || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'sin-fecha';
}

/** Marca de tiempo (ms) de la visita a partir de fecha "dd/mm/aaaa" y hora "HH:mm"; 0 si no se puede. */
function marcaTiempoVisita_(item) {
  try {
    var f = String((item && item.fecha) || '').split('/');
    var h = String((item && item.hora24) || '').split(':');
    if (f.length !== 3 || h.length < 2) { return 0; }
    var d = new Date(parseInt(f[2], 10), parseInt(f[1], 10) - 1, parseInt(f[0], 10), parseInt(h[0], 10), parseInt(h[1], 10), 0, 0);
    var t = d.getTime();
    return isNaN(t) ? 0 : t;
  } catch (e) {
    return 0;
  }
}

function leerRegistroVisita_(clave) {
  try {
    var v = PropertiesService.getScriptProperties().getProperty(clave);
    return v ? JSON.parse(v) : null;
  } catch (e) {
    return null;
  }
}

function guardarRegistroVisita_(clave, item) {
  PropertiesService.getScriptProperties().setProperty(clave, JSON.stringify({ id: idVisita_(item), ts: marcaTiempoVisita_(item) }));
}

function carpetaSegundaUrl_(urlPrincipal) {
  try {
    var it = DriveApp.getFolderById(extraerFolderId(urlPrincipal)).getFoldersByName('SEGUNDA VISITA');
    return it.hasNext() ? it.next().getUrl() : '';
  } catch (e) {
    return '';
  }
}

function abrirSegundaVisita_(nid, existente, item) {
  var r = crearDesdeAgenda({
    nid: nid,
    conjunto: String(item.conjunto || '').trim(),
    tipo: item.tipoTexto || '',
    segunda: true,
    canal: item.canal || ''
  });
  guardarRegistroVisita_('V2_' + nid, item);
  return {
    estado: 'segunda',
    visita: 2,
    nombre: existente.nombre,
    url: existente.url,
    segundaUrl: r.segundaUrl || carpetaSegundaUrl_(existente.url),
    yaExistia: !!r.yaExistia
  };
}

/**
 * item: { nid, conjunto, direccion, ciudad, tipoTexto, estado, fechaHora, fecha, hora24, canal }
 */
function procesarVisita(item) {
  var r = procesarVisitaCore_(item);
  // Deja la carpeta registrada al instante en el historial del inspector (para la lista de carpetas pasadas).
  try {
    var canal = String((item && item.canal) || '');
    if (r && r.url && canalValido_(canal)) {
      var nidH = String(item.nid || '').replace(/\D/g, '');
      var hist = obtenerHistorial(canal);
      var ya = hist.some(function (x) { return String(x.nid || '') === nidH; });
      if (!ya) {
        hist.unshift({ nombre: r.nombre, url: r.url, nid: nidH, fecha: new Date().toISOString() });
        guardarHistorialLista_(canal, hist);
      }
    }
  } catch (eH) {}
  return r;
}

/**
 * Lista de carpetas del inspector (las más recientes primero) con su estado de check (realizado).
 */
function obtenerPasadas(canal) {
  canal = String(canal || '');
  if (!canalValido_(canal)) { return []; }
  var hechos = realizadosCanal_(canal);
  return obtenerHistorial(canal).map(function (r) {
    return {
      nid: String(r.nid || ''),
      nombre: String(r.nombre || '').replace(/\s*\r?\n\s*/g, ' ').trim(),
      url: r.url || '',
      fecha: r.fecha || '',
      realizado: !!r.realizado || hechos.indexOf(String(r.nid || '')) !== -1
    };
  });
}

function procesarVisitaCore_(item) {
  item = item || {};
  var nid = String(item.nid || '').replace(/\D/g, '');
  if (nid.length < 5) { throw new Error('NID inválido.'); }
  item.nid = nid;

  var visita = idVisita_(item);
  var existente = buscarNID(nid);

  // 1) Sin carpeta: es una 1ª visita.
  if (!existente) {
    var conjunto = String(item.conjunto || '').trim();
    var direccion = String(item.direccion || '').trim();
    var ciudad = String(item.ciudad || '').trim();
    var faltan = [];
    if (!conjunto) { faltan.push('conjunto'); }
    if (!direccion) { faltan.push('direccion'); }
    if (!ciudad) { faltan.push('ciudad'); }
    if (faltan.length) {
      var sugerencias = [];
      if (!conjunto && direccion) {
        try { sugerencias = buscarConjuntosPorDireccion(direccion); } catch (eSug) { sugerencias = []; }
      }
      return { estado: 'faltan', faltan: faltan, sugerencias: sugerencias };
    }
    var r = crearDesdeAgenda({
      nid: nid, conjunto: conjunto, direccion: direccion, ciudad: ciudad,
      tipo: item.tipoTexto || '', segunda: false, canal: item.canal || ''
    });
    if (!leerRegistroVisita_('V1_' + nid)) { guardarRegistroVisita_('V1_' + nid, item); }
    return { estado: 'creada', visita: 1, nombre: r.nombre, url: r.url, yaExistia: !!r.yaExistia };
  }

  // 2) Con carpeta: decidir si es la misma visita o una 2ª visita.
  var rec1 = leerRegistroVisita_('V1_' + nid);
  var rec2 = leerRegistroVisita_('V2_' + nid);
  var segUrl = carpetaSegundaUrl_(existente.url);
  var base = { nombre: existente.nombre, url: existente.url, segundaUrl: segUrl };

  var dicenSegunda = RX_SEGUNDA_TEXTO.test(String(item.tipoTexto || '') + ' ' + String(item.estado || ''));

  if (dicenSegunda) { return abrirSegundaVisita_(nid, existente, item); }

  if (rec1 && rec1.id === visita) {
    return { estado: 'existente', visita: 1, nombre: base.nombre, url: base.url, segundaUrl: segUrl };
  }
  if (rec2 && rec2.id === visita && segUrl) {
    return { estado: 'segunda', visita: 2, nombre: base.nombre, url: base.url, segundaUrl: segUrl, yaExistia: true };
  }

  // La primera visita ya ocurrió y esta es otra -> 2ª visita automática.
  if (rec1 && rec1.ts && rec1.ts < Date.now()) {
    return abrirSegundaVisita_(nid, existente, item);
  }

  // Carpeta sin registro (creada antes) o primera visita todavía pendiente (¿reprogramada?): preguntar una vez.
  return { estado: 'confirmar', nombre: base.nombre, url: base.url, segundaUrl: segUrl, reprogramada: !!rec1 };
}

/**
 * Respuesta del usuario cuando procesarVisita pidió confirmar.
 *  esSegunda = true  -> crea/ubica SEGUNDA VISITA.
 *  esSegunda = false -> es la misma visita (o reprogramada): se registra y no se crea nada.
 */
function resolverVisitaExistente(item, esSegunda) {
  item = item || {};
  var nid = String(item.nid || '').replace(/\D/g, '');
  if (nid.length < 5) { throw new Error('NID inválido.'); }
  item.nid = nid;
  var existente = buscarNID(nid);
  if (!existente) { throw new Error('No se encontró la carpeta de este NID.'); }

  if (esSegunda) { return abrirSegundaVisita_(nid, existente, item); }

  guardarRegistroVisita_('V1_' + nid, item);
  return { estado: 'existente', visita: 1, nombre: existente.nombre, url: existente.url, segundaUrl: carpetaSegundaUrl_(existente.url) };
}


/* ============================================================================================
 * SECCIÓN COMPARATIVOS (búsqueda de hasta 3 carpetas de fotos)
 * ============================================================================================ */

/**
 * Lista de IDs de las carpetas/unidades de Google Drive donde se realizará la búsqueda.
 */
const CARPETAS_BUSQUEDA_IDS = [
  "0AOqKGwavPYSVUk9PVA",
  "0AImftOqwiceIUk9PVA",
  "0AC_n0gS6r-FkUk9PVA",
  "0AJZuyn3bbekOUk9PVA",
  "0AMOhUINkj3ZdUk9PVA",
  "0ALK6cbkhSUUSUk9PVA",
  "0AGaA2z-1S9W0Uk9PVA",
  "0ALEYSHhDK0A0Uk9PVA",
  "1Tlsw6NJ5mbZLT-7X666s76n4kUaUaT3b",
  "1zjmhkZmdwsebOoDyiiZlo1xNiRSWqo6M"
];

/** Cantidad de comparativos que se devuelven. */
const MAX_COMPARATIVOS = 3;

/** Máximo de resultados de Drive que se recorren por unidad. */
const MAX_RESULTADOS_POR_UNIDAD = 300;

/** Máximo de carpetas de conjunto (las más recientes primero) a las que se les revisa la carpeta de fotos. */
const MAX_REVISAR = 30;

/** Profundidad máxima para encontrar "FOTOS COMERCIALES" / "360" dentro del conjunto. */
const PROFUNDIDAD_BUSQUEDA_FOTOS = 2;

/** Profundidad máxima para comprobar que dentro de la carpeta de fotos haya imágenes. */
const PROFUNDIDAD_VERIFICAR_IMAGENES = 2;

/** Mensajes del comentario. */
const MSG_SIN_COMPARATIVOS = "NO HAY COMPARATIVOS";
const MSG_NO_HAY_MAS = "NO HAY MÁS COMPARATIVOS";

/** Palabras que se ignoran al comparar nombres de conjunto ("La Estancia" = "Estancia"). */
const PALABRAS_GENERICAS_NOMBRE = {
  conjunto: 1, residencial: 1, agrupacion: 1, urbanizacion: 1,
  la: 1, el: 1, los: 1, las: 1
};

/** Palabras que no se usan como filtro en la consulta a Drive. */
const PALABRAS_VACIAS_QUERY = { de: 1, del: 1, y: 1 };

/** Abreviaturas de direcciones. */
const ABREVIATURAS_DIRECCION = {
  carrera: "cra", carr: "cra", cra: "cra", kr: "cra", cr: "cra", krr: "cra",
  calle: "cl", cll: "cl", cl: "cl",
  avenida: "av", aven: "av", av: "av",
  transversal: "tv", transv: "tv", trans: "tv", tv: "tv",
  diagonal: "dg", diag: "dg", dg: "dg"
};
const TOKENS_IGNORADOS_DIRECCION = { no: 1, nro: 1, numero: 1, n: 1 };

/* ===================== UTILIDADES DE TEXTO ===================== */

/**
 * Limpia el texto para usarlo dentro de una consulta de Drive.
 */
function prepararTextoQuery(texto) {
  if (!texto) return "";
  return String(texto).replace(/['"\\]/g, "").trim();
}

/**
 * Normaliza texto: minúsculas y sin tildes.
 */
function normalizarTexto(str) {
  if (!str) return "";
  return String(str)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Minúsculas, sin tildes, sin signos: solo letras y números separados por un espacio.
 */
function normalizarBasico_(str) {
  return normalizarTexto(str).replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Normaliza un nombre de conjunto quitando palabras genéricas (conjunto, residencial, la, el...).
 */
function normalizarNombre_(str) {
  var tokens = normalizarBasico_(str).split(" ");
  var salida = [];
  for (var i = 0; i < tokens.length; i++) {
    if (tokens[i] && !PALABRAS_GENERICAS_NOMBRE[tokens[i]]) salida.push(tokens[i]);
  }
  return salida.join(" ");
}

/**
 * Normaliza una dirección: Carrera/Kr/Cr -> cra, Calle/Cll -> cl, "34 A" -> "34a", sin "No", "#", puntos...
 */
function normalizarDireccion_(str) {
  var tokens = normalizarBasico_(str).split(" ");
  var salida = [];
  for (var i = 0; i < tokens.length; i++) {
    var t = tokens[i];
    if (!t || TOKENS_IGNORADOS_DIRECCION[t]) continue;
    salida.push(ABREVIATURAS_DIRECCION[t] || t);
  }
  return salida.join(" ").replace(/(\d)\s+([a-z])(?=\s|$)/g, "$1$2");
}

/* ===================== NOMBRE DE LA CARPETA ===================== */

/**
 * ¿El nombre corresponde a una carpeta de conjunto (NID - CONJUNTO - DIRECCIÓN - CIUDAD)?
 * El NID es el número que va al INICIO del nombre (con o sin la palabra "NID" antes).
 * Se piden 5 o más dígitos para no confundirlo con numeraciones como "04. HOLDING".
 */
function esCarpetaConjunto_(nombre) {
  var n = normalizarTexto(nombre);
  if (!/^(nid[\s:#._-]*)?\d{5,}/.test(n)) return false;
  if (/holding/.test(n)) return false;
  return true;
}

/**
 * Quita el NID del inicio del nombre de la carpeta.
 */
function quitarNid_(nombre) {
  return String(nombre).replace(/^\s*(?:nid[\s:#._-]*)?\d{5,}[\s:._|–—-]*/i, "");
}

/**
 * Separa "CONJUNTO - DIRECCIÓN - CIUDAD" en segmentos (admite guiones, barras y saltos de línea).
 */
function segmentosCarpeta_(nombre) {
  var partes = quitarNid_(nombre).split(/\s*(?:[-–—|]|\r?\n)\s*/);
  var salida = [];
  for (var i = 0; i < partes.length; i++) {
    var p = partes[i].trim();
    if (p) salida.push(p);
  }
  return salida;
}

/**
 * ¿El nombre del conjunto de la carpeta es EXACTAMENTE el buscado?
 * Se compara el primer segmento (o los dos/tres primeros, por si el nombre lleva guiones).
 */
function coincideNombreExacto_(nombreCarpeta, consultaNombre) {
  var segmentos = segmentosCarpeta_(nombreCarpeta);

  if (segmentos.length <= 1) {
    var texto = " " + normalizarNombre_(segmentos.join(" ")) + " ";
    return texto.indexOf(" " + consultaNombre + " ") !== -1;
  }

  for (var k = 1; k <= 3 && k <= segmentos.length; k++) {
    if (normalizarNombre_(segmentos.slice(0, k).join(" ")) === consultaNombre) return true;
  }
  return false;
}

/**
 * ¿La dirección buscada aparece (normalizada) en el nombre de la carpeta?
 */
function coincideDireccion_(nombreCarpeta, consultaDireccion) {
  var texto = " " + normalizarDireccion_(quitarNid_(nombreCarpeta)) + " ";
  return texto.indexOf(" " + consultaDireccion + " ") !== -1;
}

/* ===================== FUNCIÓN PRINCIPAL ===================== */

/**
 * Busca hasta 3 comparativos a partir del nombre del conjunto y/o la dirección.
 * Devuelve el vínculo de la carpeta de fotos de cada uno y el comentario armado.
 */
function buscarComparativos(nombreConjunto, direccion, nidActual) {
  const nom = prepararTextoQuery(nombreConjunto);
  const dir = prepararTextoQuery(direccion);

  if (!nom && !dir) {
    return { exito: false, error: "Debes ingresar al menos el nombre del conjunto o la dirección." };
  }

  try {
    var candidatas = buscarCarpetasCandidatas_(nom, dir);
    // La carpeta de ESTA misma visita (mismo NID) no sirve como comparativo: se descarta
    var nidExcluir = String(nidActual || '').replace(/\D/g, '');
    if (nidExcluir.length >= 5) {
      var rxNid = new RegExp('(^|\\D)' + nidExcluir + '(\\D|$)');
      candidatas = candidatas.filter(function (carp) { return !rxNid.test(String(carp.getName())); });
    }
    const comparativos = [];
    const sinFotos = [];
    const limite = Math.min(candidatas.length, MAX_REVISAR);

    for (var i = 0; i < limite; i++) {
      if (comparativos.length >= MAX_COMPARATIVOS) break;

      var candidata = candidatas[i];
      var fotos = null;
      try {
        fotos = resolverCarpetaFotos_(candidata);
      } catch (errFotos) {
        console.warn("Error revisando " + candidata.getName() + ": " + errFotos.message);
      }

      if (fotos) {
        comparativos.push({
          conjunto: candidata.getName(),
          urlConjunto: candidata.getUrl(),
          carpetaFotos: fotos.getName(),
          url: fotos.getUrl(),
          origen: "FOTOS COMERCIALES / 360"
        });
      } else {
        sinFotos.push(candidata.getName());
      }
    }

    const msgs = construirMensajes_(!!nom, !!dir, candidatas.length, comparativos.length);

    return {
      exito: true,
      totalEncontradas: candidatas.length,
      comparativos: comparativos,
      sinFotos: sinFotos,
      mensaje: msgs.mensaje,
      sugerencia: msgs.sugerencia,
      comentario: armarComentario_(comparativos)
    };

  } catch (error) {
    return { exito: false, error: "Error en la consulta: " + error.message };
  }
}

/**
 * Mensajes para la pantalla: qué pasó y qué debe intentar el usuario.
 */
function construirMensajes_(huboNombre, huboDireccion, totalCarpetas, totalComparativos) {
  var mensaje = "";
  var sugerencia = "";

  if (totalComparativos === 0) {
    if (totalCarpetas === 0) {
      if (huboNombre && huboDireccion) mensaje = "No se encontró ninguna carpeta con ese nombre exacto y esa dirección.";
      else if (huboNombre) mensaje = "No se encontró ninguna carpeta con ese nombre exacto.";
      else mensaje = "No se encontró ninguna carpeta con esa dirección.";
    } else {
      mensaje = "Se encontraron " + totalCarpetas + (totalCarpetas === 1 ? " carpeta" : " carpetas") +
        ", pero ninguna tiene una carpeta FOTOS COMERCIALES o 360 con fotos.";
    }

    if (huboNombre && huboDireccion) sugerencia = "Intenta buscar solo con el nombre o solo con la dirección.";
    else if (huboNombre) sugerencia = "Intenta buscar con la dirección.";
    else sugerencia = "Intenta buscar con el nombre del conjunto.";

  } else if (totalComparativos < MAX_COMPARATIVOS) {
    if (huboNombre && !huboDireccion) sugerencia = "Si faltan comparativos, prueba también buscando con la dirección.";
    else if (huboDireccion && !huboNombre) sugerencia = "Si faltan comparativos, prueba también buscando con el nombre del conjunto.";
  }

  return { mensaje: mensaje, sugerencia: sugerencia };
}

/**
 * Arma el texto del comentario:
 *  - Sin comparativos:  "COMPARATIVOS:" + "NO HAY COMPARATIVOS"
 *  - 1 o 2 comparativos: los vínculos + "NO HAY MÁS COMPARATIVOS"
 *  - 3 comparativos:     solo los vínculos
 */
function armarComentario_(comparativos) {
  var texto = "COMPARATIVOS:\n";

  if (comparativos.length === 0) {
    return texto + MSG_SIN_COMPARATIVOS + "\n";
  }

  for (var i = 0; i < comparativos.length; i++) {
    texto += comparativos[i].url + "\n";
  }

  if (comparativos.length < MAX_COMPARATIVOS) {
    texto += MSG_NO_HAY_MAS + "\n";
  }

  return texto;
}

/* ===================== BÚSQUEDA DE CARPETAS ===================== */

/**
 * Palabras del nombre para filtrar en Drive (sin genéricas ni vacías, conservando tildes).
 */
function tokensNombreParaDrive_(nom) {
  var crudos = String(nom).toLowerCase().split(/[^a-z0-9áéíóúüñ]+/);
  var tokens = [];
  for (var i = 0; i < crudos.length; i++) {
    var t = crudos[i];
    if (!t) continue;
    var n = normalizarBasico_(t);
    if (PALABRAS_GENERICAS_NOMBRE[n] || PALABRAS_VACIAS_QUERY[n]) continue;
    tokens.push(t);
  }
  if (tokens.length === 0) {
    tokens = String(nom).toLowerCase().split(/[^a-z0-9áéíóúüñ]+/).filter(function (x) { return x; });
  }
  return tokens.slice(0, 5);
}

/**
 * Palabra más distintiva de la dirección para filtrar en Drive (prioriza la que lleva números).
 */
function tokenDireccionParaDrive_(dir) {
  var tokens = normalizarBasico_(dir).split(" ").filter(function (x) { return x; });
  var mejor = "";
  var i;

  for (i = 0; i < tokens.length; i++) {
    if (/\d/.test(tokens[i]) && tokens[i].length > mejor.length) mejor = tokens[i];
  }
  if (mejor) return mejor;

  for (i = 0; i < tokens.length; i++) {
    if (!ABREVIATURAS_DIRECCION[tokens[i]] && tokens[i].length > mejor.length) mejor = tokens[i];
  }
  return mejor;
}

/**
 * Busca las carpetas de conjunto que coinciden con el nombre exacto y/o la dirección.
 * Devuelve las más recientes primero.
 */
function buscarCarpetasCandidatas_(nom, dir) {
  var consultaNombre = nom ? normalizarNombre_(nom) : "";
  if (nom && !consultaNombre) consultaNombre = normalizarBasico_(nom);
  var consultaDireccion = dir ? normalizarDireccion_(dir) : "";

  var condiciones = ["mimeType = 'application/vnd.google-apps.folder'", "trashed = false"];
  if (nom) {
    var tokensNombre = tokensNombreParaDrive_(nom);
    for (var t = 0; t < tokensNombre.length; t++) {
      condiciones.push("title contains '" + tokensNombre[t] + "'");
    }
  }
  if (dir) {
    var tokenDir = tokenDireccionParaDrive_(dir);
    if (tokenDir) condiciones.push("title contains '" + tokenDir + "'");
  }
  var queryFinal = condiciones.join(" and ");

  var candidatas = [];
  var idsRegistrados = {};

  for (var i = 0; i < CARPETAS_BUSQUEDA_IDS.length; i++) {
    try {
      var carpetaPadre = DriveApp.getFolderById(CARPETAS_BUSQUEDA_IDS[i]);
      var carpetas = carpetaPadre.searchFolders(queryFinal);
      var recorridas = 0;

      while (carpetas.hasNext() && recorridas < MAX_RESULTADOS_POR_UNIDAD) {
        var carpeta = carpetas.next();
        recorridas++;

        var id = carpeta.getId();
        if (idsRegistrados[id]) continue;
        idsRegistrados[id] = true;

        var nombre = carpeta.getName();
        if (!esCarpetaConjunto_(nombre)) continue;
        if (consultaNombre && !coincideNombreExacto_(nombre, consultaNombre)) continue;
        if (consultaDireccion && !coincideDireccion_(nombre, consultaDireccion)) continue;

        candidatas.push({ carpeta: carpeta, fecha: carpeta.getDateCreated().getTime() });
      }
    } catch (errCarpeta) {
      console.warn("No se pudo consultar el ID: " + CARPETAS_BUSQUEDA_IDS[i] + " - " + errCarpeta.message);
    }
  }

  candidatas.sort(function (a, b) { return b.fecha - a.fecha; });
  return candidatas.map(function (c) { return c.carpeta; });
}

/* ===================== CARPETA DE FOTOS ===================== */

/**
 * Devuelve la carpeta "FOTOS COMERCIALES" o "360" (con fotos) de un conjunto, o null.
 * Prioriza "FOTOS COMERCIALES" sobre "360".
 */
function resolverCarpetaFotos_(carpetaConjunto) {
  var encontradas = [];
  var cola = [{ carpeta: carpetaConjunto, nivel: 0 }];

  while (cola.length > 0) {
    var actual = cola.shift();
    var hijas = listarSubcarpetas_(actual.carpeta);

    for (var i = 0; i < hijas.length; i++) {
      var prioridad = prioridadCarpetaFotos_(hijas[i].getName());
      if (prioridad > 0) {
        encontradas.push({ carpeta: hijas[i], prioridad: prioridad });
      } else if (actual.nivel + 1 < PROFUNDIDAD_BUSQUEDA_FOTOS && !esCarpetaIgnorada_(hijas[i].getName())) {
        cola.push({ carpeta: hijas[i], nivel: actual.nivel + 1 });
      }
    }
  }

  encontradas.sort(function (a, b) { return a.prioridad - b.prioridad; });

  for (var j = 0; j < encontradas.length; j++) {
    if (contieneImagenes_(encontradas[j].carpeta, 0)) {
      return encontradas[j].carpeta;
    }
  }

  return null;
}

/**
 * 1 = "FOTOS COMERCIALES", 2 = "360", 0 = otra carpeta (mayúsculas/minúsculas/tildes no importan).
 */
function prioridadCarpetaFotos_(nombre) {
  var n = normalizarTexto(nombre);
  if (/fotos?\s*comerciales?/.test(n)) return 1;
  if (/(^|[^0-9])360([^0-9]|$)/.test(n)) return 2;
  return 0;
}

/**
 * Carpetas administrativas en las que no se busca.
 */
function esCarpetaIgnorada_(nombre) {
  return /holding|servicios|pago|factura|recibo|escritura|certificad|contrato|plano|document/.test(normalizarTexto(nombre));
}

/* ===================== AYUDAS DE DRIVE ===================== */

/**
 * Lista las subcarpetas directas de una carpeta.
 */
function listarSubcarpetas_(carpeta) {
  var lista = [];
  var it = carpeta.getFolders();
  while (it.hasNext()) lista.push(it.next());
  return lista;
}

/**
 * Indica si la carpeta tiene al menos una imagen (directamente o en subcarpetas cercanas).
 */
function contieneImagenes_(carpeta, nivel) {
  if (tieneImagenes_(carpeta)) return true;
  if (nivel >= PROFUNDIDAD_VERIFICAR_IMAGENES) return false;

  var hijas = listarSubcarpetas_(carpeta);
  for (var i = 0; i < hijas.length; i++) {
    if (contieneImagenes_(hijas[i], nivel + 1)) return true;
  }
  return false;
}

/**
 * Indica si la carpeta tiene al menos una imagen directamente dentro.
 */
function tieneImagenes_(carpeta) {
  try {
    return carpeta.searchFiles("mimeType contains 'image/' and trashed = false").hasNext();
  } catch (e) {
    return false;
  }
}

