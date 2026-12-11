/**
 * HABI RECORDER
 *
 * Web App con una página de inicio que abre el grabador en una ventana aparte
 * SOLO cuando se pulsa «Abrir grabador» (no se abre solo).
 * Dentro del grabador, el botón «Mantener encima de otras ventanas» lo deja
 * flotando fijo sobre cualquier ventana o pestaña.
 *
 * Archivos del proyecto:
 *  - Index.html      Página de inicio (botón «Abrir grabador» + vista previa).
 *  - Grabador.html   El grabador completo.
 *  - Extension.html  (opcional) Carpeta de descargas por NID.
 */

/**
 * Ícono de la pestaña de la Web App. Apps Script solo acepta URLs de imagen
 * (.png, .ico, .gif, .jpg) públicas. Pon primero la que prefieras; si una no
 * es válida se prueba la siguiente y, si ninguna sirve, la Web App abre igual.
 */
var FAVICON_URLS = [
  'https://www.habi.co/favicon.ico',
  'https://habi.co/favicon.ico'
];

function doGet(e) {
  var pagina = (e && e.parameter && e.parameter.page) ? e.parameter.page : 'index';

  if (pagina === 'grabador') {
    var contenido = HtmlService.createHtmlOutputFromFile('Grabador')
      .setTitle('HABI RECORDER — Grabador')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
    for (var j = 0; j < FAVICON_URLS.length; j++) {
      try { contenido.setFaviconUrl(FAVICON_URLS[j]); break; } catch (e2) {}
    }
    return contenido;
  }

  var salida = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('HABI RECORDER')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  for (var i = 0; i < FAVICON_URLS.length; i++) {
    try { salida.setFaviconUrl(FAVICON_URLS[i]); break; } catch (e) {}
  }
  return salida;
}

/**
 * ID del archivo del grabador en Drive (respaldo si falta Grabador.html).
 */
var ID_ARCHIVO_GRABADOR = '1wBh8Y5zrm22HSLUI1nYkBVVXYpsRJNAC';

/** Inserta Extension.html (si existe) antes del último </body>, sin duplicarlo. */
/** Pon true solo si quieres cargar Extension.html (carpeta por NID). */
var USAR_EXTENSION = false;

function inyectarExtension_(html) {
  if (!USAR_EXTENSION) { return html; }
  if (html.indexOf('habiExtScript') !== -1) { return html; }
  try {
    var ext = HtmlService.createHtmlOutputFromFile('Extension').getContent();
    var i = html.lastIndexOf('</body>');
    return i === -1 ? html + ext : html.slice(0, i) + ext + '\n' + html.slice(i);
  } catch (e) {
    return html;
  }
}

/**
 * Entrega el HTML del grabador para escribirlo en la ventana emergente.
 * Prioriza Grabador.html del proyecto; si falla, usa el archivo de Drive.
 * Devuelve { html, origen: 'proyecto' | 'drive' | 'respaldo', motivo? }.
 */
function obtenerHtmlGrabador() {
  try {
    var contenido = HtmlService.createHtmlOutputFromFile('Grabador').getContent();
    if (contenido && contenido.indexOf('<html') !== -1) {
      return { html: inyectarExtension_(contenido), origen: 'proyecto' };
    }
  } catch (errProyecto) {
    console.warn('No se pudo cargar Grabador.html desde el proyecto: ' + errProyecto);
  }

  var motivo = '';
  try {
    var html = DriveApp.getFileById(ID_ARCHIVO_GRABADOR).getBlob().getDataAsString('UTF-8');
    if (html && html.indexOf('<html') !== -1 && html.indexOf('MediaRecorder') !== -1) {
      return { html: inyectarExtension_(html), origen: 'drive' };
    }
    motivo = 'El archivo de Drive no parece ser el grabador.';
  } catch (err) {
    motivo = String(err && err.message ? err.message : err);
  }
  return { html: 'Grabador no disponible', origen: 'respaldo', motivo: motivo };
}

/**
 * Guarda un video grabado en una carpeta de Google Drive ("Mi unidad > HABI RECORDER > YYYY-MM-DD").
 * Si la carpeta no existe, la crea automáticamente.
 *
 * @param {string} base64Data Contenido del video en base64.
 * @param {string} nombreArchivo Nombre del archivo (ej. Sala_2026-11-17_12-30.webm).
 * @param {string} mimeType Tipo MIME (ej. video/webm).
 * @return {object} { exito: boolean, id?: string, url?: string, nombre?: string, error?: string }
 */
function guardarVideoEnDrive(base64Data, nombreArchivo, mimeType) {
  try {
    if (!base64Data) {
      throw new Error('No se recibieron datos de video para guardar.');
    }

    var nombreCarpetaPrincipal = 'HABI RECORDER';
    var carpetas = DriveApp.getFoldersByName(nombreCarpetaPrincipal);
    var carpetaPrincipal = carpetas.hasNext() ? carpetas.next() : DriveApp.createFolder(nombreCarpetaPrincipal);

    // Subcarpeta por fecha de hoy (ej. 2026-11-17) para mantener ordenadas las inspecciones
    var zonaHoraria = Session.getScriptTimeZone() || 'America/Bogota';
    var hoy = Utilities.formatDate(new Date(), zonaHoraria, 'yyyy-MM-dd');
    var subcarpetas = carpetaPrincipal.getFoldersByName(hoy);
    var carpetaDestino = subcarpetas.hasNext() ? subcarpetas.next() : carpetaPrincipal.createFolder(hoy);

    // Decodificar Base64 y crear el archivo en Drive
    var bytes = Utilities.base64Decode(base64Data);
    var blob = Utilities.newBlob(bytes, mimeType || 'video/webm', nombreArchivo);
    var archivo = carpetaDestino.createFile(blob);

    return {
      exito: true,
      id: archivo.getId(),
      nombre: archivo.getName(),
      url: archivo.getUrl(),
      carpeta: carpetaDestino.getName()
    };
  } catch (error) {
    console.error('Error al guardar video en Drive: ' + error);
    return {
      exito: false,
      error: error.message || String(error)
    };
  }
}

/**
 * Inicia una sesión de subida resumible en Google Drive (para videos de gran tamaño).
 * Permite que el navegador suba el archivo directamente a Google Drive sin límite de payload.
 */
function iniciarSubidaResumible(nombreArchivo, mimeType) {
  try {
    var nombreCarpetaPrincipal = 'HABI RECORDER';
    var carpetas = DriveApp.getFoldersByName(nombreCarpetaPrincipal);
    var carpetaPrincipal = carpetas.hasNext() ? carpetas.next() : DriveApp.createFolder(nombreCarpetaPrincipal);

    var zonaHoraria = Session.getScriptTimeZone() || 'America/Bogota';
    var hoy = Utilities.formatDate(new Date(), zonaHoraria, 'yyyy-MM-dd');
    var subcarpetas = carpetaPrincipal.getFoldersByName(hoy);
    var carpetaDestino = subcarpetas.hasNext() ? subcarpetas.next() : carpetaPrincipal.createFolder(hoy);

    var metadata = {
      name: nombreArchivo,
      mimeType: mimeType || 'video/webm',
      parents: [carpetaDestino.getId()]
    };

    var url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable';
    var options = {
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: {
        Authorization: 'Bearer ' + ScriptApp.getOAuthToken()
      },
      payload: JSON.stringify(metadata),
      muteHttpExceptions: true
    };

    var response = UrlFetchApp.fetch(url, options);
    var headers = response.getHeaders();
    var location = headers['Location'] || headers['location'];

    if (location) {
      return { exito: true, uploadUrl: location, carpeta: carpetaDestino.getName() };
    }
    return { exito: false, error: 'No se obtuvo URL de subida resumible: ' + response.getContentText() };
  } catch (err) {
    return { exito: false, error: err.message || String(err) };
  }
}

/**
 * Función auxiliar para sincronizar el contenido de Grabador.html en el archivo de respaldo de Drive.
 */
function sincronizarGrabadorEnDrive() {
  try {
    var contenido = HtmlService.createHtmlOutputFromFile('Grabador').getContent();
    DriveApp.getFileById(ID_ARCHIVO_GRABADOR).setContent(contenido);
    return 'Grabador sincronizado correctamente en Drive.';
  } catch (err) {
    return 'Error al sincronizar en Drive: ' + (err.message || err);
  }
}

/**
 * Prueba rápida (opcional): ejecútala desde el editor y mira el registro de ejecución
 * para confirmar si el script puede leer el archivo del grabador en Drive.
 */
function probarLecturaDrive() {
  var r = obtenerHtmlGrabador();
  console.log('Origen: ' + r.origen + ' | Caracteres: ' + r.html.length + ' | Con ventana flotante: ' + (r.html.indexOf('btnFlotante') !== -1) + (r.motivo ? ' | Motivo: ' + r.motivo : ''));
}

/**
 * Dirección real de la Web App (la usa «Abrir grabador» para abrirlo en una pestaña nueva).
 */
function obtenerUrlApp() {
  return ScriptApp.getService().getUrl();
}