const SITE_URL = 'https://fund.murmurs.world/';
const ALLOWED_REDIRECTS = [
  'https://fund.murmurs.world/',
  'https://fund.murmurs.world/index.html',
  'https://murmurlab.github.io/',
  'https://murmurlab.github.io/index.html',
];

function kim_() {
  try {
    const email = String(Session.getActiveUser().getEmail() || '')
      .trim()
      .toLowerCase();
    if (!email || email !== Session.getEffectiveUser().getEmail().trim().toLowerCase()) return '';
    return email;
  } catch (e) {
    return '';
  }
}

function kilit_(fn) {
  const l = LockService.getScriptLock();
  l.waitLock(15000);
  try {
    return fn(PropertiesService.getScriptProperties());
  } finally {
    l.releaseLock();
  }
}

function metin_(v, max) {
  const t = String(v == null ? '' : v).trim();
  if (t.length > max) throw Error('Metin çok uzun. Sınır ' + max + ' karakter.');
  return t;
}

function kurus_(v) {
  const n = Number(String(v).replace(',', '.'));
  if (
    !(
      n > 0 &&
      n <= 100000000 &&
      Math.round(n * 100) > 0 &&
      Math.abs(n * 100 - Math.round(n * 100)) < 0.00001
    )
  )
    throw Error('Tutarı en fazla iki ondalık basamakla girin.');
  return Math.round(n * 100);
}

function hesap_(v) {
  return metin_(v, 60).replace(/\s/g, '').toUpperCase();
}

function odeme_(r) {
  if (!['Elden', 'IBAN'].includes(r.method)) throw Error('Ödeme yöntemi eksik.');
  const kind = r.kind ?? 'Ödeme';
  if (!['Bağış', 'Ödeme'].includes(kind)) throw Error('Kayıt türünü seçin.');
  return {
    kind,
    name: metin_(r.name, 120),
    hideName: r.hideName !== false,
    publicNote: metin_(r.publicNote, 320),
    amount: kurus_(r.amount),
    method: r.method,
    date: metin_(r.date, 30),
    note: metin_(r.note, 320),
  };
}

// Bağımsız projede yalnızca ilk kurulum gerektiğinde editörden çalıştırılır.
function kurulum() {
  const me = kim_();
  if (!me) throw Error('Google hesabınızla Apps Script editöründen çalıştırın.');
  kilit_((p) => {
    p.setProperty('ozet', 'null');
    if (p.getProperty('kampanya')) return;
    p.setProperty(
      'kampanya',
      JSON.stringify({
        admin: me,
        goal: 0,
        iban: '',
        owner: '',
        title: 'Baskı makinesi',
        allowed: [],
        rev: 0,
      })
    );
  });
  console.log('Yönetici hesabı ' + me);
}

// Yalnızca bilinen metin alanlarını ve renkleri yayınla.
function tasarim_(v) {
  const fields =
    'total goal left reached unset donors emptyDonors plans emptyPlans planned note signin hint login bank copy link watch footer'.split(
      ' '
    );
  const text = {},
    colors = {};
  fields.forEach((key) => {
    text[key] = metin_(v.text[key], 240);
    if (!text[key]) throw Error('Sayfa metinleri boş bırakılamaz.');
  });
  ['page', 'surface', 'ink', 'hero', 'accent'].forEach((key) => {
    const value = metin_(v.colors[key], 7);
    if (!/^#[a-f0-9]{6}$/i.test(value)) throw Error('Geçersiz renk.');
    colors[key] = value;
  });
  const order = v.order;
  if (
    !Array.isArray(order) ||
    order.length !== 4 ||
    !['campaign', 'transfer', 'paid', 'planned'].every((k) => order.includes(k))
  )
    throw Error('Bölüm sırasını kontrol et.');
  if (!['printer', 'heart', 'star', 'none'].includes(v.icon)) throw Error('Geçersiz simge.');
  const value = JSON.stringify({
    text,
    colors,
    order,
    icon: v.icon,
    productsFirst: v.productsFirst === true,
    summary: metin_(v.summary, 800),
  });
  if (encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, '_').length > 8800)
    throw Error('Sayfa metinlerini kısalt.');
  return value;
}

function urunLinki_(link) {
  const eskiLinkler = [
    'https://www.teknofinal.com/ekonomik-girisimci-isi-transfer-baski-seti0',
    'https://www.teknofinal.com/best-transfer-baski-setleri0',
  ];
  return eskiLinkler.includes(link) ? link.slice(0, -1) : link;
}

function detaylar_(input, update) {
  const title = metin_(input.title, 100);
  if (!title) throw Error('Bölüm başlığı gerekli.');
  if (!Array.isArray(input.blocks) || input.blocks.length > 30)
    throw Error('En fazla 30 bölüm ekleyebilirsin.');
  input.blocks.forEach((block, index) => {
    const heading = metin_(block.heading, 150);
    const link = urunLinki_(metin_(block.link, 800));
    const video = metin_(block.video, 11);
    const image = metin_(block.image, 1200);
    const alt = metin_(block.alt, 150);
    if (image && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s\\]*)?$/i.test(image))
      throw Error('Geçerli bir HTTPS görsel bağlantısı gir.');
    if (link && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:[/?#][^\s\\]*)?$/i.test(link))
      throw Error('Ürün bağlantısı https:// ile başlamalı.');
    if (video && !/^[\w-]{11}$/.test(video)) throw Error('Geçersiz YouTube videosu.');
    if (!Array.isArray(block.runs)) throw Error('Geçersiz açıklama.');
    const runs = block.runs.map((run) => {
      if (typeof run.text !== 'string') throw Error('Geçersiz metin.');
      return {
        text: run.text,
        bold: run.bold === true,
        italic: run.italic === true,
        underline: run.underline === true,
      };
    });
    if (!heading && !video && !link && !image && !runs.some((part) => part.text.trim()))
      throw Error('Boş bölümü doldur veya kaldır.');
    const value = JSON.stringify({ heading, link, video, runs, image, alt });
    if (encodeURIComponent(value).replace(/%[0-9A-F]{2}/g, '_').length > 8800)
      throw Error(index + 1 + '. bölüm çok uzun. Metni iki bölüme ayır.');
    update['detay_' + index] = value;
  });
  update.detaylar = JSON.stringify({ title, count: input.blocks.length });
}

function baslat42_(state) {
  const uid = PropertiesService.getScriptProperties().getProperty('INTRA_UID');
  if (!uid || typeof state !== 'string' || !/^[a-f0-9-]{36}$/.test(state)) throw Error('42 girişi yapılandırılmadı.');
  CacheService.getScriptCache().put('state42:' + state, '1', 600);
  return 'https://api.intra.42.fr/oauth/authorize?response_type=code&scope=public&client_id=' +
    encodeURIComponent(uid) + '&redirect_uri=' + encodeURIComponent(SITE_URL) + '&state=' + state;
}

function giris42_(callback) {
  let stage = 'STATE';
  function fail(reason) {
    // Only internal labels and HTTP status numbers may reach logs or the UI.
    const diagnostic = '42-' + stage + '-' + reason;
    console.warn(diagnostic);
    return { diagnostic };
  }
  try {
    const { state, code } = callback;
    if (typeof code !== 'string' || !code || code.length > 1024 || typeof state !== 'string' || !/^[a-f0-9-]{36}$/.test(state)) return fail('INVALID');
    const cache = CacheService.getScriptCache();
    const valid = kilit_(() => {
      const key = 'state42:' + state;
      const exists = cache.get(key);
      cache.remove(key);
      return exists;
    });
    if (!valid) return fail('EXPIRED');
    stage = 'CONFIG';
    const props = PropertiesService.getScriptProperties();
    const uid = props.getProperty('INTRA_UID');
    const secret = props.getProperty('INTRA_SECRET');
    if (!uid || !secret) return fail('MISSING');
    stage = 'TOKEN';
    const response = UrlFetchApp.fetch('https://api.intra.42.fr/oauth/token', {
      method: 'post',
      muteHttpExceptions: true,
      followRedirects: false,
      payload: {
        grant_type: 'authorization_code',
        client_id: uid,
        client_secret: secret,
        redirect_uri: SITE_URL,
        code,
      },
    });
    const status = response.getResponseCode();
    if (status !== 200) {
      let reason = String(status);
      try {
        const error = JSON.parse(response.getContentText()).error;
        if (error === 'invalid_client') reason += '-CLIENT';
        if (error === 'invalid_grant') reason += '-GRANT';
      } catch (_) {}
      return fail(reason);
    }
    stage = 'TOKEN_BODY';
    const token = JSON.parse(response.getContentText()).access_token;
    if (!token) return fail('MISSING');
    stage = 'PROFILE';
    const profile = UrlFetchApp.fetch('https://api.intra.42.fr/v2/me', {
      headers: { Authorization: 'Bearer ' + token },
      followRedirects: false,
      muteHttpExceptions: true,
    });
    if (profile.getResponseCode() !== 200) return fail(profile.getResponseCode());
    stage = 'PROFILE_BODY';
    if (!JSON.parse(profile.getContentText()).id) return fail('MISSING');
    stage = 'SESSION';
    const session = Utilities.getUuid();
    cache.put('intra:' + session, '1', 21600);
    return { session };
  } catch (err) {
    const permission = /script[.]external_request|permission to call UrlFetchApp/i.test(String(err));
    return fail(permission ? 'PERMISSION' : 'ERROR');
  }
}

function yetki42_(token) {
  return typeof token === 'string' && /^[a-f0-9-]{36}$/.test(token) &&
    CacheService.getScriptCache().get('intra:' + token) === '1';
}

function durum_(p, me, intra) {
  const data = p.getProperties();
  if (!data.kampanya) throw Error('Önce yönetici kurulum işlevini çalıştırmalı.');
  const c = JSON.parse(data.kampanya);
  const admin = !!me && me === c.admin;
  const rows = Object.keys(data)
    .filter((k) => k.startsWith('odeme_'))
    .map((id) => ({ id, kind: 'Ödeme', ...JSON.parse(data[id]) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const result = { title: c.title, goal: c.goal, total, email: me };
  if (c.people > 0 && c.goal > 0) {
    const donated = rows.reduce((sum, row) => sum + (row.kind === 'Bağış' ? row.amount : 0), 0);
    result.people = c.people;
    result.perPerson = Math.round(Math.max(0, c.goal - donated) / c.people);
  }
  if (data.tasarim) result.design = JSON.parse(data.tasarim);
  if (yetki42_(intra)) {
    result.intra = intra;
    result.extraProducts = data.EXTRA_PRODUCT_DETAILS || '';
  }
  if (data.detaylar) {
    const { title, count } = JSON.parse(data.detaylar);
    result.details = {
      title,
      blocks: Array.from({ length: count }, (_, i) => {
        const block = JSON.parse(data['detay_' + i]);
        block.link = urunLinki_(block.link);
        return block;
      }),
    };
  }
  result.plans = Object.keys(data)
    .filter((key) => key.startsWith('plan_'))
    .map((id) => {
      const { name, amount, note } = JSON.parse(data[id]);
      return admin ? { id, name, amount, note } : { name, amount, note };
    });
  // Yalnızca açıkça yayınlanan isimleri ve herkese açık notları gönder.
  result.donations = rows.map((r) => ({
    kind: r.kind,
    name: r.hideName === false && r.name ? r.name : 'Anonim',
    amount: r.amount,
    note: r.publicNote || '',
  }));
  if (!me) result.login = c.login || '';
  if (me && !admin && !c.allowed.includes(me)) result.denied = true;
  if (me && (admin || c.allowed.includes(me)) && c.iban && c.owner && total < c.goal) {
    result.iban = c.iban;
    result.owner = c.owner;
  }
  if (admin) result.panel = { ...c, rows, extraProducts: data.EXTRA_PRODUCT_DETAILS || '' };
  return result;
}

// API dağıtımı anonim olduğundan oturum sahibi CacheService üzerinden doğrulanır.
function oturum_(token) {
  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token)) return '';
  return CacheService.getScriptCache().get('oturum:' + token) || '';
}

function oku(token, ticket, intra) {
  return kilit_((p) => {
    if (ticket) {
      const cache = CacheService.getScriptCache();
      const valid = typeof ticket === 'string' && /^[a-f0-9-]{36}$/.test(ticket);
      const email = valid ? cache.get('giris:' + ticket) : null;
      if (email) cache.remove('giris:' + ticket);
      const view = durum_(p, email || '', intra);
      if (email) {
        view.session = Utilities.getUuid();
        cache.put('oturum:' + view.session, email, 21600);
      } else {
        view.notice = 'Giriş bağlantısının süresi doldu. Tekrar giriş yap.';
      }
      return view;
    }
    return durum_(p, oturum_(token), intra);
  });
}

function cikis(token, intra) {
  return kilit_((p) => {
    if (typeof token === 'string' && /^[a-f0-9-]{36}$/.test(token))
      CacheService.getScriptCache().remove('oturum:' + token);
    return durum_(p, '', intra);
  });
}

function kaydet(input, intra) {
  return kilit_((p) => {
    if (!input || typeof input !== 'object') throw Error('Geçersiz istek.');
    const me = oturum_(input.session),
      c = JSON.parse(p.getProperty('kampanya'));
    if (!me || !c || me !== c.admin) throw Error('Yönetici yetkisi gerekli.');
    if (input.rev !== c.rev) throw Error('Kayıtlar değişti. Sayfayı yenileyin.');
    const update = {};
    if (input.type === 'details') {
      detaylar_(input, update);
      if (input.extraProducts !== undefined) {
        const extra = metin_(input.extraProducts, 4000);
        if (encodeURIComponent(extra).replace(/%[0-9A-F]{2}/g, '_').length > 8800)
          throw Error('Ek ürün detayları çok uzun.');
        update.EXTRA_PRODUCT_DETAILS = extra;
      }
      if (input.design) {
        update.tasarim = tasarim_(input.design);
        c.title = metin_(input.campaignTitle, 100);
        if (!c.title) throw Error('Kampanya başlığı gerekli.');
      }
    } else if (input.type === 'plan' || input.type === 'removePlan') {
      const id = input.id;
      if (id && (typeof id !== 'string' || !/^plan_[a-z0-9-]+$/.test(id) || !p.getProperty(id)))
        throw Error('Planlanan ödeme bulunamadı.');
      if (input.type === 'removePlan') {
        if (!id) throw Error('Ödeme seçin.');
        p.deleteProperty(id);
      } else {
        const name = metin_(input.name, 120);
        if (!name) throw Error('İsim gerekli.');
        update[id || 'plan_' + Utilities.getUuid()] = JSON.stringify({
          name,
          amount: kurus_(input.amount),
          note: metin_(input.note, 320),
        });
      }
    } else if (input.type === 'settings') {
      const allowed = [
        ...new Set(
          metin_(input.allowed, 4000)
            .toLowerCase()
            .split(/[\s,;]+/)
            .filter(Boolean)
        ),
      ];
      if (allowed.some((s) => !/^[-a-z0-9._+%]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s)))
        throw Error('E-posta listesini kontrol edin.');
      const iban = hesap_(input.iban),
        owner = metin_(input.owner, 120);
      if (iban && !owner) throw Error('Alıcı adını girin.');
      const login = metin_(input.login === undefined ? c.login : input.login, 500);
      const people = Number(input.people ?? c.people ?? 0);
      if (!Number.isSafeInteger(people) || people < 0)
        throw Error('Kişi sayısını pozitif bir tam sayı olarak girin.');
      if (
        login &&
        !/^https:\/\/script\.google\.com\/(?:a\/[^\/?#]+\/)?macros\/(?:s|d)\/[A-Za-z0-9_-]+\/exec$/.test(
          login
        )
      )
        throw Error('Google giriş dağıtımının /exec bağlantısını girin.');
      Object.assign(c, {
        people,
        login,
        allowed,
        iban,
        owner,
        goal: kurus_(input.goal),
      });
    } else if (input.type === 'payment' || input.type === 'remove') {
      const id = input.id;
      if (id && (typeof id !== 'string' || !/^odeme_[a-z0-9-]+$/.test(id) || !p.getProperty(id)))
        throw Error('Kayıt bulunamadı.');
      if (input.type === 'remove') {
        if (!id) throw Error('Ödeme seçin.');
        p.deleteProperty(id);
      } else {
        const r = odeme_(input);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) throw Error('Tarihi kontrol edin.');
        update[id || 'odeme_' + Utilities.getUuid()] = JSON.stringify(r);
      }
    } else throw Error('Geçersiz işlem.');
    c.rev++;
    update.kampanya = JSON.stringify(c);
    const oldCount =
      input.type === 'details' ? JSON.parse(p.getProperty('detaylar') || '{"count":0}').count : 0;
    p.setProperties(update);
    if (input.type === 'details') {
      for (let i = input.blocks.length; i < oldCount; i++) p.deleteProperty('detay_' + i);
    }
    return durum_(p, me, intra);
  });
}

function redirectUrl_(raw) {
  const candidate = String(raw || '').trim();
  return ALLOWED_REDIRECTS.includes(candidate) ? candidate : SITE_URL;
}

function json_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents;
    const body = JSON.parse(raw || '{}');
    if (body.action === 'login42') return json_({ ok: true, data: baslat42_(body.state) });
    if (yetki42_(body.exit42)) CacheService.getScriptCache().remove('intra:' + body.exit42);
    const login = body.callback42 ? giris42_(body.callback42) : null;
    const intra = login ? login.session : body.intra;
    if (body.action === 'oku') {
      const data = oku(body.session, body.ticket, intra);
      if (login && !data.intra) {
        data.notice = '42 girişi başarısız (' + (login.diagnostic || '42-SESSION-EXPIRED') + '). Tekrar deneyin.';
      }
      return json_({ ok: true, data });
    }
    if (body.action === 'kaydet') return json_({ ok: true, data: kaydet(body.payload, intra) });
    if (body.action === 'cikis') return json_({ ok: true, data: cikis(body.session, intra) });
    throw Error('Geçersiz işlem.');
  } catch (err) {
    return json_({ ok: false, error: err && err.message ? err.message : 'Sunucu hatası.' });
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const target = redirectUrl_(params.redirect);
  const wantLogin = params.redirect !== undefined || params.mode === 'login';
  let dest = target;
  if (wantLogin) {
    const me = kim_();
    if (me) {
      const ticket = Utilities.getUuid();
      CacheService.getScriptCache().put('giris:' + ticket, me, 120);
      dest = target + '?ticket=' + encodeURIComponent(ticket);
    }
  }
  const safeJsonDest = JSON.stringify(dest).replace(/</g, '\\u003c');
  const safeAttrDest = dest.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const html =
    '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Yönlendiriliyor…</title>' +
    '<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f7f5f0;color:#1b1d1b}a{display:inline-block;margin-top:12px;padding:10px 18px;border-radius:10px;background:#16544b;color:#fff;text-decoration:none;font-weight:600}</style>' +
    '</head><body><main style="text-align:center;padding:24px"><p>Sayfaya yönlendiriliyorsunuz…</p>' +
    '<a id="go" href="' +
    safeAttrDest +
    '" target="_top" rel="noopener">Devam et</a></main>' +
    '<script>try{window.top.location.replace(' +
    safeJsonDest +
    ');}catch(e){}</script></body></html>';
  return HtmlService.createHtmlOutput(html)
    .setTitle('Yönlendiriliyor…')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Run manually in the script editor with the account that deployed the API.
function izin42() {
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [
    'https://www.googleapis.com/auth/script.external_request',
  ]);
  const response = UrlFetchApp.fetch('https://api.intra.42.fr/', {
    followRedirects: false,
    muteHttpExceptions: true,
  });
  console.log('Dış bağlantı izni doğrulandı. HTTP ' + response.getResponseCode());
}
