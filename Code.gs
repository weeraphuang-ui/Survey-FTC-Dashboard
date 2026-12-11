/**
 * Survey Tracker - Google Apps Script API
 * Paste into: Google Sheet > Extensions > Apps Script
 * Then set Script Property API_KEY (Project Settings > Script Properties)
 * and Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
 */
const SHEET_NAME = 'Work Tracking';

function doGet(e) {
  const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!key || !e || !e.parameter || e.parameter.key !== key) {
    return out_({ error: 'unauthorized' });
  }
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  if (!sh) return out_({ error: 'sheet not found: ' + SHEET_NAME });
  const values = sh.getDataRange().getDisplayValues()
    .filter(function (r, i) { return i === 0 || r.join('').trim() !== ''; });
  return out_({ values: values, at: new Date().toISOString() });
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor to test (View > Logs). */
function testApi() {
  const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
  const r = doGet({ parameter: { key: key } });
  Logger.log(r.getContent().slice(0, 500));
}
