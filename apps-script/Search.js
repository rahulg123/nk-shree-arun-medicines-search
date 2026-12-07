/**
 * Catalog search — shared by the Apps Script backend, the local preview and the tests.
 * Plain functions in global scope (Apps Script concatenates files); exported for Node at the bottom.
 */

var SEARCH_LIMIT = 20;
var SEARCH_MIN_CHARS = 2;

/** Lowercase, turn punctuation into spaces, collapse whitespace. "Omega-3 (Fish Oil)" -> "omega 3 fish oil" */
function normalizeText_(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "Pantoprazole + Mosapride" / "Tamsulosin and Dutasteride" -> ["pantoprazole", "mosapride"] */
function splitSalts_(composition) {
  return String(composition == null ? '' : composition)
    .split(/\s*(?:\+|,|&|\band\b)\s*/i)
    .map(normalizeText_)
    .filter(function (s) { return s; });
}

/**
 * Turn raw catalog rows ({name, salt, status}) into search-ready entries.
 * Done once per cache fill, not per query.
 */
function prepareCatalog_(rows) {
  var out = [];
  for (var i = 0; i < rows.length; i += 1) {
    var row = rows[i];
    var name = String(row.name || '').trim();
    if (!name) continue;
    var salt = String(row.salt || '').trim();
    var nName = normalizeText_(name);
    var salts = splitSalts_(salt);
    var hay = (nName + ' ' + salts.join(' ')).trim();
    out.push({
      name: name,
      salt: salt,
      status: String(row.status || '').trim(),
      n: nName,
      ns: salts,
      words: hay.split(' '),
      hay: hay
    });
  }
  return out;
}

/**
 * Rank tiers (lower is better):
 *   0  exact      — query equals the medicine name or one whole salt
 *   1  starts     — the medicine name or a salt starts with the query
 *   2  words      — every query word starts some word in the name/salts
 *   3  contains   — every query word appears somewhere in the name/salts
 * Ties: fewer salts first (plain products before combinations), then name A–Z.
 */
function scoreEntry_(entry, q, qWords) {
  if (entry.n === q || entry.ns.indexOf(q) >= 0) return 0;
  if (entry.n.indexOf(q) === 0) return 1;
  for (var i = 0; i < entry.ns.length; i += 1) {
    if (entry.ns[i].indexOf(q) === 0) return 1;
  }
  var allPrefix = true;
  for (var w = 0; w < qWords.length && allPrefix; w += 1) {
    var found = false;
    for (var k = 0; k < entry.words.length; k += 1) {
      if (entry.words[k].indexOf(qWords[w]) === 0) { found = true; break; }
    }
    allPrefix = found;
  }
  if (allPrefix) return 2;
  // Mid-word matching only for words of 3+ letters; "e" in "vit e" must start a word, not hit "forte".
  for (var c = 0; c < qWords.length; c += 1) {
    var qw = qWords[c];
    var ok = qw.length >= 3
      ? entry.hay.indexOf(qw) >= 0
      : (' ' + entry.hay).indexOf(' ' + qw) >= 0;
    if (!ok) return -1;
  }
  return 3;
}

/** Returns {query, total, results:[{name, salt, status}]} with at most `limit` results. */
function searchCatalog_(prepared, rawQuery, limit) {
  var q = normalizeText_(rawQuery);
  var max = limit || SEARCH_LIMIT;
  if (q.replace(/ /g, '').length < SEARCH_MIN_CHARS) {
    return { query: q, total: 0, results: [] };
  }
  var qWords = q.split(' ');
  var hits = [];
  for (var i = 0; i < prepared.length; i += 1) {
    var tier = scoreEntry_(prepared[i], q, qWords);
    if (tier >= 0) hits.push({ tier: tier, e: prepared[i] });
  }
  hits.sort(function (a, b) {
    return (a.tier - b.tier) ||
      ((a.e.ns.length || 99) - (b.e.ns.length || 99)) ||
      (a.e.name < b.e.name ? -1 : a.e.name > b.e.name ? 1 : 0);
  });
  return {
    query: q,
    total: hits.length,
    results: hits.slice(0, max).map(function (h) {
      return { name: h.e.name, salt: h.e.salt, status: h.e.status };
    })
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    normalizeText_: normalizeText_,
    splitSalts_: splitSalts_,
    prepareCatalog_: prepareCatalog_,
    searchCatalog_: searchCatalog_
  };
}
