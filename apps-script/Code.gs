/**
 * NK Search — read-only medicine lookup for a Telegram Mini App.
 * One job: verify the Telegram user, search the Catalog tab, return the best matches.
 *
 * Script Properties (Project Settings → Script Properties):
 *   BOT_TOKEN        required — token from @BotFather, used to verify Telegram sessions
 *   SPREADSHEET_ID   optional — only needed if this script is NOT bound to the sheet
 */

var CONFIG = {
  CATALOG_SHEET: 'Catalog',
  USERS_SHEET: 'Users',
  // Header text in row 1 of the Catalog tab → field name. Rename here if the sheet's headers change.
  CATALOG_COLUMNS: {
    name: 'Medicine Name',
    salt: 'Salt / Composition',
    status: 'Status'
  },
  // Used once by setupSearchWorkbook() to rename the imported tab to Catalog.
  IMPORTED_TAB_NAME: 'Medicines & Salts',
  CACHE_SECONDS: 600,
  SESSION_MAX_AGE_SECONDS: 172800
};

var USER_HEADERS = ['Telegram User ID', 'Name', 'Active'];
var CACHE_KEYS = { catalog: 'catalog_v1', users: 'users_v1' };

// ── HTTP ──────────────────────────────────────────────────────────────

/**
 * The page POSTs a JSON body as text/plain (no CORS preflight), so the signed
 * Telegram session never appears in a URL or server log.
 *   {action: 'hello',  initData}          → {ok, user, catalogSize}
 *   {action: 'search', initData, query}   → {ok, query, total, results}
 */
function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var user = requireAllowedUser_(String(body.initData || '').trim());

    if (body.action === 'hello') {
      return json_({ ok: true, user: user, catalogSize: getCatalog_().length });
    }
    if (body.action === 'search') {
      var query = String(body.query || '').slice(0, 100);
      var found = searchCatalog_(getCatalog_(), query, SEARCH_LIMIT);
      return json_({ ok: true, query: found.query, total: found.total, results: found.results });
    }
    return json_({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    return json_({ ok: false, error: err.message, code: err.code || 'error' });
  }
}

/** A plain GET just confirms the deployment is alive. It never returns catalog data. */
function doGet() {
  return json_({ ok: true, service: 'nk-search' });
}

function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── Data (cached; edits to the sheet clear the cache) ────────────────

function getCatalog_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(CACHE_KEYS.catalog);
  var rows = hit ? JSON.parse(hit) : null;
  if (!rows) {
    rows = readCatalogRows_();
    var payload = JSON.stringify(rows);
    if (payload.length < 90000) cache.put(CACHE_KEYS.catalog, payload, CONFIG.CACHE_SECONDS);
  }
  return prepareCatalog_(rows);
}

function readCatalogRows_() {
  var sheet = requireSheet_(CONFIG.CATALOG_SHEET);
  var values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];
  var header = values[0].map(function (h) { return String(h).trim().toLowerCase(); });
  var idx = {};
  Object.keys(CONFIG.CATALOG_COLUMNS).forEach(function (field) {
    idx[field] = header.indexOf(CONFIG.CATALOG_COLUMNS[field].toLowerCase());
  });
  if (idx.name < 0) {
    throw new Error('Catalog tab has no "' + CONFIG.CATALOG_COLUMNS.name + '" column. Check CONFIG.CATALOG_COLUMNS.');
  }
  var rows = [];
  for (var r = 1; r < values.length; r += 1) {
    var v = values[r];
    if (!String(v[idx.name] || '').trim()) continue;
    rows.push({
      name: v[idx.name],
      salt: idx.salt >= 0 ? v[idx.salt] : '',
      status: idx.status >= 0 ? v[idx.status] : ''
    });
  }
  return rows;
}

function getAllowedUsers_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get(CACHE_KEYS.users);
  if (hit) return JSON.parse(hit);
  var values = requireSheet_(CONFIG.USERS_SHEET).getDataRange().getValues();
  var users = {};
  for (var r = 1; r < values.length; r += 1) {
    var id = normalizeId_(values[r][0]);
    var active = values[r][2] === true || String(values[r][2]).toUpperCase() === 'TRUE';
    if (id && active) users[id] = String(values[r][1] || '');
  }
  cache.put(CACHE_KEYS.users, JSON.stringify(users), CONFIG.CACHE_SECONDS);
  return users;
}

/** Simple trigger: any edit in the spreadsheet drops the cache so changes show up immediately. */
function onEdit() {
  clearCache();
}

function clearCache() {
  CacheService.getScriptCache().removeAll([CACHE_KEYS.catalog, CACHE_KEYS.users]);
}

// ── Access ────────────────────────────────────────────────────────────

function requireAllowedUser_(initData) {
  var tgUser = validateTelegramInitData_(initData);
  var id = normalizeId_(tgUser.id);
  var users = getAllowedUsers_();
  if (!Object.prototype.hasOwnProperty.call(users, id)) {
    throw codedError_('denied', 'Access denied. Ask the admin to add Telegram ID ' + id + ' to the Users tab.');
  }
  return { id: id, name: users[id] || tgUser.first_name || tgUser.username || id };
}

/** Verifies Telegram's signed Mini App session (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app). */
function validateTelegramInitData_(initData) {
  if (!initData) throw codedError_('no_session', 'Open this app from the Telegram bot.');
  var token = getRequiredProperty_('BOT_TOKEN');
  var parsed = parseQueryString_(initData);
  if (!parsed.hash) throw codedError_('bad_session', 'Telegram session is missing its signature.');

  var pairs = [];
  Object.keys(parsed).sort().forEach(function (key) {
    if (key !== 'hash') pairs.push(key + '=' + parsed[key]);
  });
  var secretKey = Utilities.computeHmacSha256Signature(token, 'WebAppData');
  var computed = bytesToHex_(Utilities.computeHmacSignature(
    Utilities.MacAlgorithm.HMAC_SHA_256,
    Utilities.newBlob(pairs.join('\n'), 'UTF-8').getBytes(),
    secretKey
  ));
  if (computed !== parsed.hash) throw codedError_('bad_session', 'Telegram session could not be verified.');

  var authDate = Number(parsed.auth_date || 0);
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > CONFIG.SESSION_MAX_AGE_SECONDS) {
    throw codedError_('expired', 'Telegram session expired. Close and reopen the app.');
  }
  var user = parsed.user ? JSON.parse(parsed.user) : null;
  if (!user || !user.id) throw codedError_('bad_session', 'Telegram user data is missing.');
  return user;
}

// ── One-time setup (run from the Apps Script editor) ─────────────────

/**
 * Renames the imported tab to Catalog, creates the Users tab, and reports what it found.
 * Safe to run more than once.
 */
function setupSearchWorkbook() {
  var ss = getSpreadsheet_();
  if (!ss.getSheetByName(CONFIG.CATALOG_SHEET)) {
    var imported = ss.getSheetByName(CONFIG.IMPORTED_TAB_NAME) || ss.getSheets()[0];
    imported.setName(CONFIG.CATALOG_SHEET);
  }
  var users = ss.getSheetByName(CONFIG.USERS_SHEET);
  if (!users) {
    users = ss.insertSheet(CONFIG.USERS_SHEET);
    users.getRange(1, 1, 1, USER_HEADERS.length).setValues([USER_HEADERS]);
    users.getRange(2, 1, 1, USER_HEADERS.length).setValues([['PASTE_TELEGRAM_USER_ID', 'Rahul', true]]);
    users.getRange('A:A').setNumberFormat('@');
    users.getRange('C2:C200').insertCheckboxes();
    users.setFrozenRows(1);
    users.getRange(1, 1, 1, USER_HEADERS.length).setFontWeight('bold');
  }
  clearCache();
  var count = readCatalogRows_().length;
  var msg = 'OK: Catalog has ' + count + ' medicines. Add approved Telegram user IDs to the Users tab.';
  Logger.log(msg);
  return msg;
}

/** Run from the editor to check search without Telegram. */
function testSearch() {
  ['panto', 'para', 'panto domp', 'ketocon', 'dolo'].forEach(function (q) {
    var r = searchCatalog_(getCatalog_(), q, 5);
    Logger.log(q + ' → ' + r.total + ' hits: ' + r.results.map(function (x) { return x.name; }).join(' | '));
  });
}

// ── Helpers ───────────────────────────────────────────────────────────

function getSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  var active = SpreadsheetApp.getActive();
  if (!active) throw new Error('Missing Script Property: SPREADSHEET_ID');
  return active;
}

function requireSheet_(name) {
  var sheet = getSpreadsheet_().getSheetByName(name);
  if (!sheet) throw new Error('Missing tab "' + name + '". Run setupSearchWorkbook first.');
  return sheet;
}

function getRequiredProperty_(key) {
  var value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) throw new Error('Server setup incomplete: missing Script Property ' + key + '.');
  return value;
}

function codedError_(code, message) {
  var err = new Error(message);
  err.code = code;
  return err;
}

function normalizeId_(value) {
  if (typeof value === 'number') return String(Math.trunc(value));
  return String(value || '').trim();
}

function parseQueryString_(value) {
  var parsed = {};
  String(value).split('&').forEach(function (part) {
    var eq = part.indexOf('=');
    if (eq < 0) return;
    parsed[decodeURIComponent(part.slice(0, eq).replace(/\+/g, ' '))] =
      decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' '));
  });
  return parsed;
}

function bytesToHex_(bytes) {
  return bytes.map(function (b) {
    return ('0' + ((b < 0 ? b + 256 : b).toString(16))).slice(-2);
  }).join('');
}
