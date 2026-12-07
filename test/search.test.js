// Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { prepareCatalog_, searchCatalog_, splitSalts_, normalizeText_ } = require('../apps-script/Search.js');

const sample = prepareCatalog_(require('../sample/catalog.sample.json'));
const names = (q, cat = sample) => searchCatalog_(cat, q).results.map(r => r.name);

test('normalizes case, punctuation and spaces', () => {
  assert.equal(normalizeText_('  Omega-3   (Fish Oil) '), 'omega 3 fish oil');
});

test('splits compositions on +, and, comma, &', () => {
  assert.deepEqual(splitSalts_('Pantoprazole + Mosapride'), ['pantoprazole', 'mosapride']);
  assert.deepEqual(splitSalts_('Tamsulosin and Dutasteride'), ['tamsulosin', 'dutasteride']);
  assert.deepEqual(splitSalts_('A, B & C'), ['a', 'b', 'c']);
});

test('fewer than 2 characters returns nothing', () => {
  assert.equal(searchCatalog_(sample, 'p').results.length, 0);
  assert.equal(searchCatalog_(sample, '   ').results.length, 0);
});

test('"para" puts the plain paracetamol product first, then combinations', () => {
  const r = names('para');
  assert.equal(r[0], 'DOLO 650 1X15');
  assert.deepEqual(new Set(r), new Set([
    'DOLO 650 1X15', 'ACEFLAM P TAB 1X10', 'DOLOCOLD TAB 1X10', 'MEGACECLO SP TAB 1X10X2'
  ]));
  assert.deepEqual(r.slice(1), ['ACEFLAM P TAB 1X10', 'DOLOCOLD TAB 1X10', 'MEGACECLO SP TAB 1X10X2']);
});

test('"panto" finds every pantoprazole product, case-insensitive', () => {
  assert.deepEqual(new Set(names('PANTO')), new Set([
    'MOZA PLUS 10 CAP 1*10CAP TAB', 'PANTOS DSR CAP 1X10C', 'PANTOS L CAP 1X10'
  ]));
});

test('two salt fragments narrow to the combination', () => {
  assert.deepEqual(names('panto domp'), ['PANTOS DSR CAP 1X10C']);
  assert.deepEqual(names('domp  panto'), ['PANTOS DSR CAP 1X10C']);
});

test('"and" in the composition counts as a separator', () => {
  assert.deepEqual(names('tamsu'), ['UROMAG-D TAB 1X15']);
  assert.deepEqual(new Set(names('dutast')), new Set(['UROMAG-D TAB 1X15', 'SILOSWIFT D8 TAB']));
});

test('exact salt ranks above prefix matches', () => {
  assert.equal(names('aceclofenac')[0], 'REACTIN 100 SR TAB');
});

test('medicine names are searchable too', () => {
  assert.deepEqual(names('dolo'), ['DOLO 650 1X15', 'DOLOCOLD TAB 1X10']);
  assert.deepEqual(names('platigud'), ['PLATIGUD SYRUP 150ML']);
});

test('"metro" does not match metoclopramide', () => {
  assert.deepEqual(names('metro'), ['METROGYL ER 600 1X15']);
});

test('mid-word fragments still match (contains tier, ranked last)', () => {
  assert.deepEqual(new Set(names('conazole')), new Set(['DANFREE SHAMPOO 2% 100ML', 'KETOSCORE SHAMPOO 100ML']));
});

test('no match returns empty', () => {
  assert.deepEqual(names('zzzz'), []);
});

// Runs only when the real catalog has been exported locally (data/ is gitignored).
const realPath = path.join(__dirname, '..', 'data', 'catalog.json');
test('real catalog spot checks', { skip: !fs.existsSync(realPath) && 'no data/catalog.json' }, () => {
  const real = prepareCatalog_(JSON.parse(fs.readFileSync(realPath, 'utf8')));
  const top = q => names(q, real);
  assert.equal(top('paracetamol')[0], 'DOLO 650 1X15');
  assert.deepEqual(new Set(top('levosul')), new Set(['LEPIVIL TAB', 'MICROPRIDE 25MG 1X10', 'PANTOS L CAP 1X10']));
  assert.deepEqual(new Set(top('panto domp')), new Set(['PANTOS DSR CAP 1X10C']));
  assert.ok(top('ketocon').includes('KETOSCORE SHAMPOO 100ML'));
  assert.ok(searchCatalog_(real, 'a').results.length === 0);
  assert.ok(searchCatalog_(real, 'ta').results.length <= 20);
});

test('1–2 letter query words only match at the start of a word', () => {
  assert.deepEqual(names('vit e'), ['EVION 400 CAP 1X20']);
});
