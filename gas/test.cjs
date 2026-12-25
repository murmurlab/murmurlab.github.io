const fs = require('fs');
const assert = require('assert/strict');
const path = require('path');

const gasDir = __dirname;
const src = fs.readFileSync(path.join(gasDir, 'src/Code.gs'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(gasDir, 'src/appsscript.json'), 'utf8'));
const htmlPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');

// 1. Static checks: no Sheets dependency, no google.script.* in frontend
assert(!src.includes('SpreadsheetApp'), 'Code.gs must not reference SpreadsheetApp');
assert(!src.includes('@OnlyCurrentDoc'), 'Code.gs must not have @OnlyCurrentDoc');
assert.deepEqual(manifest.oauthScopes, [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/script.external_request',
]);
assert(!html.includes('google.script'), 'index.html must not depend on google.script.*');
assert(!html.includes('PropertiesService'));

// Check DOM IDs and syntax of index.html
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (m) => m[1]);
assert.equal(new Set(ids).size, ids.length, 'Duplicate DOM IDs found');
for (const [, id] of html.matchAll(/el\('([^']+)'\)/g)) {
  assert(ids.includes(id), 'Missing DOM id: ' + id);
}
new Function(html.split('<script>')[1].split('</script>')[0]);
console.log('Static & frontend syntax checks OK');

// 2. Runtime mock for GAS
eval(src);

const db = {};
const cache = new Map();
let uuidCounter = 0;
let activeUser = '';
let effectiveUser = 'admin@example.com';

global.LockService = {
  getScriptLock: () => ({ waitLock() {}, releaseLock() {} }),
};
global.PropertiesService = {
  getScriptProperties: () => ({
    getProperties: () => ({ ...db }),
    getProperty: (k) => (k in db ? db[k] : null),
    setProperty: (k, v) => {
      db[k] = String(v);
    },
    setProperties: (obj) => {
      for (const [k, v] of Object.entries(obj)) db[k] = String(v);
    },
    deleteProperty: (k) => {
      delete db[k];
    },
  }),
};
global.CacheService = {
  getScriptCache: () => ({
    put: (k, v) => cache.set(k, v),
    get: (k) => (cache.has(k) ? cache.get(k) : null),
    remove: (k) => cache.delete(k),
  }),
};
global.Utilities = {
  getUuid: () => {
    uuidCounter += 1;
    return uuidCounter.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
  },
};
global.Session = {
  getActiveUser: () => ({ getEmail: () => activeUser }),
  getEffectiveUser: () => ({ getEmail: () => effectiveUser }),
};
global.ContentService = {
  MimeType: { JSON: 'JSON' },
  createTextOutput: (text) => ({
    text,
    setMimeType(type) {
      this.mimeType = type;
      return this;
    },
  }),
};
global.HtmlService = {
  createHtmlOutput: (out) => ({
    html: out,
    setTitle(t) {
      this.title = t;
      return this;
    },
    addMetaTag(k, v) {
      this[k] = v;
      return this;
    },
  }),
};

function post(body) {
  const res = doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(res.text);
}

// kurulum fails when anonymous
assert.throws(() => kurulum(), /Google hesabınızla/);

// kurulum succeeds as admin
activeUser = 'admin@example.com';
effectiveUser = 'admin@example.com';
kurulum();
assert.equal(JSON.parse(db.kampanya).admin, 'admin@example.com');

// Now simulate anonymous API endpoint (USER_DEPLOYING, visitor has no ActiveUser)
activeUser = '';
effectiveUser = 'admin@example.com';

const anonView = post({ action: 'oku' });
assert.equal(anonView.ok, true);
assert.equal(anonView.data.email, '');
assert.equal(anonView.data.total, 0);
assert(!('panel' in anonView.data));
assert(!('iban' in anonView.data));

// Simulate Login deployment (USER_ACCESSING) for admin
activeUser = 'admin@example.com';
effectiveUser = 'admin@example.com';
const loginPage = doGet({ parameter: { redirect: 'https://fund.murmurs.world/' } });
const ticketMatch = loginPage.html.match(/\?ticket=([a-f0-9-]{36})/);
assert(ticketMatch, 'Expected ticket in login redirect');
assert(loginPage.html.includes('https://fund.murmurs.world/?ticket='));
const adminTicket = ticketMatch[1];

// Open Redirect protection test
const evilPage = doGet({ parameter: { redirect: 'https://evil.example.com/steal' } });
assert(!evilPage.html.includes('evil.example.com'), 'Open redirect must be blocked');
assert(evilPage.html.includes('https://fund.murmurs.world/?ticket='));

// API endpoint exchanges ticket -> session even when ActiveUser is empty!
activeUser = '';
effectiveUser = 'admin@example.com';
const adminAuth = post({ action: 'oku', ticket: adminTicket });
assert.equal(adminAuth.ok, true);
assert.equal(adminAuth.data.email, 'admin@example.com');
assert(adminAuth.data.panel, 'Admin must receive panel');
assert(adminAuth.data.session, 'Must receive session token');
const adminSession = adminAuth.data.session;

// Single-use ticket check: reusing same ticket fails
const reuse = post({ action: 'oku', ticket: adminTicket });
assert.equal(reuse.ok, true);
assert.equal(reuse.data.email, '');
assert.match(reuse.data.notice, /süresi doldu/);

// Admin saves settings (goal, iban, owner, allowed, people, login)
const loginExec = 'https://script.google.com/macros/s/TEST_LOGIN/exec';
const sRes = post({
  action: 'kaydet',
  payload: {
    type: 'settings',
    session: adminSession,
    rev: 0,
    goal: 1000,
    iban: 'TR' + '1'.repeat(24),
    owner: 'Test Alıcı',
    allowed: 'member@example.com',
    people: 4,
    login: loginExec,
  },
});
assert.equal(sRes.ok, true);
assert.equal(sRes.data.perPerson, 25000);
assert.equal(sRes.data.iban, 'TR' + '1'.repeat(24));

// Admin adds a Bağış (reduces perPerson) and an Ödeme (does not reduce perPerson)
const p1 = post({
  action: 'kaydet',
  payload: {
    type: 'payment',
    session: adminSession,
    rev: 1,
    kind: 'Bağış',
    name: 'Hayırsever',
    hideName: false,
    publicNote: 'Hayırlı olsun',
    amount: 200,
    method: 'IBAN',
    date: '2026-12-25',
    note: 'Gizli not',
  },
});
assert.equal(p1.ok, true);
assert.equal(p1.data.total, 20000);
assert.equal(p1.data.perPerson, 20000); // (1000 - 200) / 4 = 200

const p2 = post({
  action: 'kaydet',
  payload: {
    type: 'payment',
    session: adminSession,
    rev: 2,
    kind: 'Ödeme',
    name: 'Üye 1',
    hideName: true,
    publicNote: '',
    amount: 200,
    method: 'Elden',
    date: '2026-12-25',
    note: 'Elden alındı',
  },
});
assert.equal(p2.ok, true);
assert.equal(p2.data.total, 40000);
assert.equal(p2.data.perPerson, 20000);

// Anonymous view hides private notes & hidden names
const pub = post({ action: 'oku' });
assert.equal(pub.data.login, loginExec);
assert.equal(pub.data.donations.length, 2);
assert(!JSON.stringify(pub.data).includes('Gizli not'));
assert(!JSON.stringify(pub.data).includes('Üye 1'));

// Member login & IBAN access
activeUser = 'member@example.com';
effectiveUser = 'member@example.com';
const memLogin = doGet({ parameter: { redirect: 'https://murmurlab.github.io/' } });
const memTicket = memLogin.html.match(/\?ticket=([a-f0-9-]{36})/)[1];
activeUser = '';
effectiveUser = 'admin@example.com';
const memView = post({ action: 'oku', ticket: memTicket });
assert.equal(memView.data.email, 'member@example.com');
assert.equal(memView.data.iban, 'TR' + '1'.repeat(24));
assert(!('panel' in memView.data));
assert.equal(
  post({ action: 'kaydet', payload: { type: 'settings', session: memView.data.session, rev: 3 } })
    .error,
  'Yönetici yetkisi gerekli.'
);

// Denied user
activeUser = 'outsider@example.com';
effectiveUser = 'outsider@example.com';
const outLogin = doGet({ parameter: { redirect: 'https://murmurlab.github.io/' } });
const outTicket = outLogin.html.match(/\?ticket=([a-f0-9-]{36})/)[1];
activeUser = '';
effectiveUser = 'admin@example.com';
const outView = post({ action: 'oku', ticket: outTicket });
assert.equal(outView.data.denied, true);
assert(!('iban' in outView.data));

// Logout invalidates session
const out = post({ action: 'cikis', session: adminSession });
assert.equal(out.ok, true);
assert.equal(out.data.email, '');
const afterLogout = post({ action: 'oku', session: adminSession });
assert.equal(afterLogout.data.email, '');
assert(!('panel' in afterLogout.data));

console.log('All standalone GAS JSON API + ticket/session + security tests passed!');

db.INTRA_UID = 'test';
db.INTRA_SECRET = 'mock-secret';
db.tasarim = JSON.stringify({ summary: 'public' });
db.EXTRA_PRODUCT_DETAILS = 'private';
const state = Utilities.getUuid();
assert(post({ action: 'login42', state }).ok);
const callback42 = { state, code: 'mock-code' };
global.UrlFetchApp = {
  fetch: (url) => ({
    getResponseCode: () => 200,
    getContentText: () => JSON.stringify(url.endsWith('/me') ? { id: 42 } : { access_token: 'mock' }),
  }),
};
const read42 = (options) => post({ action: 'oku', ...options }).data;
assert(!read42({}).extraProducts);
assert.equal(read42({}).design.summary, 'public');
const { intra } = read42({ callback42 });
assert(intra);
assert.equal(read42({ intra }).extraProducts, 'private');

assert(!read42({ callback42 }).extraProducts);
assert(!read42({ exit42: intra, intra }).extraProducts);
assert(!read42({ intra }).extraProducts);
console.log('42 access, replay and logout OK');

// Admin editing of EXTRA_PRODUCT_DETAILS via type: 'details'
function loginAs(email) {
  activeUser = email;
  effectiveUser = email;
  const page = doGet({ parameter: { redirect: 'https://fund.murmurs.world/' } });
  const ticket = page.html.match(/\?ticket=([a-f0-9-]{36})/)[1];
  activeUser = '';
  effectiveUser = 'admin@example.com';
  return post({ action: 'oku', ticket }).data;
}

const adminData = loginAs('admin@example.com');
assert.equal(adminData.panel.extraProducts, 'private');
assert(!('extraProducts' in adminData));
const freshAdminSession = adminData.session;
let curRev = adminData.panel.rev;

const anonCheck = read42({});
assert(!('panel' in anonCheck));
assert(!('extraProducts' in anonCheck));

const memberData = loginAs('member@example.com');
assert(!('panel' in memberData));
assert(!('extraProducts' in memberData));

// Fresh 42 session to verify gated visibility after edits
const state2 = Utilities.getUuid();
assert(post({ action: 'login42', state: state2 }).ok);
const intra2 = read42({ callback42: { state: state2, code: 'mock-code-2' } }).intra;
assert(intra2);

// Non-admin with valid 42 token cannot save extraProducts
assert.equal(
  post({
    action: 'kaydet',
    intra: intra2,
    payload: {
      type: 'details',
      session: memberData.session,
      rev: curRev,
      title: 'Ürün detayları',
      blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
      extraProducts: 'hacked',
    },
  }).error,
  'Yönetici yetkisi gerekli.'
);

// Admin saves extraProducts via details
const saveExtra = post({
  action: 'kaydet',
  payload: {
    type: 'details',
    session: freshAdminSession,
    rev: curRev,
    title: 'Ürün detayları',
    blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
    extraProducts: 'Yeni ek detaylar',
  },
});
assert.equal(saveExtra.ok, true);
assert.equal(saveExtra.data.panel.extraProducts, 'Yeni ek detaylar');
assert(!('extraProducts' in saveExtra.data));
assert.equal(read42({ intra: intra2 }).extraProducts, 'Yeni ek detaylar');
assert(!read42({}).extraProducts);
curRev = saveExtra.data.panel.rev;

// Saving details with extraProducts omitted preserves existing value
const saveOmitted = post({
  action: 'kaydet',
  payload: {
    type: 'details',
    session: freshAdminSession,
    rev: curRev,
    title: 'Ürün detayları',
    blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
  },
});
assert.equal(saveOmitted.ok, true);
assert.equal(saveOmitted.data.panel.extraProducts, 'Yeni ek detaylar');
assert.equal(read42({ intra: intra2 }).extraProducts, 'Yeni ek detaylar');
curRev = saveOmitted.data.panel.rev;

// Validation: overlong (> 4000 chars) and (> 8800 UTF-8 bytes within 4000 chars)
const tooLongChars = post({
  action: 'kaydet',
  payload: {
    type: 'details',
    session: freshAdminSession,
    rev: curRev,
    title: 'Ürün detayları',
    blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
    extraProducts: 'a'.repeat(4001),
  },
});
assert.equal(tooLongChars.ok, false);
assert.match(tooLongChars.error, /4000/);

const tooLongBytes = post({
  action: 'kaydet',
  payload: {
    type: 'details',
    session: freshAdminSession,
    rev: curRev,
    title: 'Ürün detayları',
    blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
    extraProducts: '€'.repeat(3000),
  },
});
assert.equal(tooLongBytes.ok, false);
assert.equal(tooLongBytes.error, 'Ek ürün detayları çok uzun.');

// Saving details with extraProducts: '' clears EXTRA_PRODUCT_DETAILS
const saveCleared = post({
  action: 'kaydet',
  payload: {
    type: 'details',
    session: freshAdminSession,
    rev: curRev,
    title: 'Ürün detayları',
    blocks: [{ heading: 'Set', link: '', video: '', image: '', alt: '', runs: [] }],
    extraProducts: '',
  },
});
assert.equal(saveCleared.ok, true);
assert.equal(saveCleared.data.panel.extraProducts, '');
assert.equal(read42({ intra: intra2 }).extraProducts, '');

// Clean up sessions & restore extra property for diagnostic checks
post({ action: 'cikis', session: freshAdminSession, exit42: intra2 });
post({ action: 'cikis', session: memberData.session });
console.log('Extra product details editing & validation OK');

const warn = console.warn;
function checkFailure42(fetch, expected) {
  const logs = [];
  console.warn = (...args) => logs.push(args);
  try {
    const state = Utilities.getUuid();
    assert(post({ action: 'login42', state }).ok);
    global.UrlFetchApp.fetch = fetch;
    const result = read42({ callback42: { state, code: 'private-code' } });
    assert.equal(result.notice, '42 girişi başarısız (' + expected + '). Tekrar deneyin.');
    assert.deepEqual(logs, [[expected]]);
    assert(!result.extraProducts && !result.intra);
  } finally {
    console.warn = warn;
  }
}
checkFailure42(() => { throw Error('script.external_request private-code'); }, '42-TOKEN-PERMISSION');
checkFailure42(() => ({
  getResponseCode: () => 401,
  getContentText: () => JSON.stringify({ error: 'invalid_client', description: 'private-code' }),
}), '42-TOKEN-401-CLIENT');
checkFailure42(url => ({
  getResponseCode: () => url.endsWith('/me') ? 403 : 200,
  getContentText: () => '{"access_token":"private-token"}',
}), '42-PROFILE-403');
delete db.INTRA_SECRET;
checkFailure42(() => assert.fail(), '42-CONFIG-MISSING');
console.log('42 diagnostic redaction OK');
