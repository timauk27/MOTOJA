/* Testes dos bastidores: Web Push (VAPID + aes128gcm sem dependência),
   monitoramento com consentimento e presença da migration.
   Chaves aqui são efêmeras, geradas no teste e descartadas — nenhuma
   chave real é gerada, gravada ou lida. Sem rede e sem banco. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const push = require('../api/_push');
const pushHandler = require('../api/push');
const monitor = require('../api/monitor');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

function parEfemero() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: push.b64url(ecdh.getPublicKey(null, 'uncompressed')),
    privateKey: push.b64url(ecdh.getPrivateKey()),
    ecdh,
  };
}

function assinaturaFake() {
  const ua = parEfemero();
  const auth = crypto.randomBytes(16);
  return {
    ua,
    authB64: push.b64url(auth),
    subscription: {
      endpoint: 'https://push.exemplo.com/sub/abc123',
      keys: { p256dh: ua.publicKey, auth: push.b64url(auth) },
    },
  };
}

function mockRes() {
  return {
    statusCode: null, corpo: null, headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(c) { this.corpo = c; return this; },
  };
}

let contadorIp = 0;
function mockReq(extra) {
  contadorIp += 1;
  return Object.assign({
    method: 'GET', url: '/api/push', headers: {}, body: null,
    socket: { remoteAddress: '10.0.0.' + contadorIp },
  }, extra || {});
}

async function comEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) {
    antes[k] = process.env[k];
    if (vars[k] == null) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try { return await fn(); } finally {
    for (const k of Object.keys(vars)) {
      if (antes[k] == null) delete process.env[k];
      else process.env[k] = antes[k];
    }
  }
}

/* ---------------- VAPID ---------------- */

test('configFromEnv: sem env ou par trocado devolve null (503, sem quebrar)', () => {
  assert.equal(push.configFromEnv({}), null);
  const a = parEfemero(); const b = parEfemero();
  assert.equal(push.configFromEnv({
    VAPID_PUBLIC_KEY: a.publicKey, VAPID_PRIVATE_KEY: b.privateKey,
  }), null);
  assert.equal(push.publicKeyFromEnv({ VAPID_PUBLIC_KEY: 'lixo' }), null);
  assert.equal(push.publicKeyFromEnv({ VAPID_PUBLIC_KEY: a.publicKey }), a.publicKey);
});

test('JWT VAPID: ES256 verificável, aud da origem, exp <= 24h, sub do env', () => {
  const par = parEfemero();
  const config = push.configFromEnv({
    VAPID_PUBLIC_KEY: par.publicKey,
    VAPID_PRIVATE_KEY: par.privateKey,
    VAPID_SUBJECT: 'mailto:contato@exemplo.com',
  });
  assert.ok(config);
  const agora = 1800000000;
  const jwt = push.criarJwtVapid(config, 'https://fcm.googleapis.com/fcm/send/xyz', agora);
  const [h, c, s] = jwt.split('.');
  const header = JSON.parse(push.b64urlDecode(h).toString());
  const claims = JSON.parse(push.b64urlDecode(c).toString());
  assert.deepEqual(header, { typ: 'JWT', alg: 'ES256' });
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'mailto:contato@exemplo.com');
  assert.ok(claims.exp > agora && claims.exp - agora <= 24 * 3600);
  const pub = push.b64urlDecode(par.publicKey);
  const chavePublica = crypto.createPublicKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: push.b64url(pub.subarray(1, 33)), y: push.b64url(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + c),
    { key: chavePublica, dsaEncoding: 'ieee-p1363' }, push.b64urlDecode(s)));
});

/* ---------------- aes128gcm (RFC 8291) ---------------- */

test('aes128gcm: roundtrip criptografar/descriptografar e estrutura do corpo', () => {
  const { ua, authB64, subscription } = assinaturaFake();
  const payload = JSON.stringify({ title: 'Nova chamada', url: '/motorista.html' });
  const corpo = push.criptografarPayload(payload, subscription.keys.p256dh, authB64);
  /* salt(16) || rs(4)=4096 || idlen(1)=65 || chave efêmera(65) || cifrado+tag */
  assert.equal(corpo.readUInt32BE(16), 4096);
  assert.equal(corpo[20], 65);
  assert.equal(corpo[21], 0x04);
  assert.equal(corpo.length, 21 + 65 + Buffer.byteLength(payload) + 1 + 16);
  const aberto = push.descriptografarPayload(corpo, ua.ecdh.getPrivateKey(), authB64);
  assert.equal(aberto.toString(), payload);
});

test('aes128gcm: corpo adulterado ou auth errado não abre; payload gigante recusa', () => {
  const { ua, authB64, subscription } = assinaturaFake();
  const corpo = push.criptografarPayload('oi', subscription.keys.p256dh, authB64);
  const adulterado = Buffer.from(corpo);
  adulterado[adulterado.length - 1] ^= 1;
  assert.throws(() => push.descriptografarPayload(adulterado, ua.ecdh.getPrivateKey(), authB64));
  assert.throws(() => push.descriptografarPayload(
    corpo, ua.ecdh.getPrivateKey(), push.b64url(crypto.randomBytes(16))));
  assert.throws(() => push.criptografarPayload(
    'x'.repeat(push.MAX_PAYLOAD + 1), subscription.keys.p256dh, authB64));
});

test('HKDF-SHA256 bate com o vetor A.1 da RFC 5869', () => {
  const { hkdfExtract, hkdfExpand } = push._internals;
  const prk = hkdfExtract(
    Buffer.from('000102030405060708090a0b0c', 'hex'), Buffer.alloc(22, 0x0b));
  assert.equal(prk.toString('hex'),
    '077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5');
  const okm = hkdfExpand(prk, Buffer.from('f0f1f2f3f4f5f6f7f8f9', 'hex'), 42);
  assert.equal(okm.toString('hex'),
    '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865');
});

test('validarAssinatura: aceita forma do navegador, recusa http/chave ruim', () => {
  const { subscription } = assinaturaFake();
  const ok = push.validarAssinatura(subscription);
  assert.equal(ok.endpoint, subscription.endpoint);
  assert.equal(push.validarAssinatura({
    endpoint: 'http://push.exemplo.com/x', keys: subscription.keys,
  }), null);
  assert.equal(push.validarAssinatura({
    endpoint: subscription.endpoint, keys: { p256dh: 'AA', auth: subscription.keys.auth },
  }), null);
  assert.equal(push.validarAssinatura(null), null);
});

test('enviarPush: headers VAPID/aes128gcm/TTL/Topic e 410 vira gone', async () => {
  const par = parEfemero();
  const config = push.configFromEnv({
    VAPID_PUBLIC_KEY: par.publicKey, VAPID_PRIVATE_KEY: par.privateKey,
  });
  const { subscription } = assinaturaFake();
  let capturado = null;
  const fetchFake = async (url, opts) => {
    capturado = { url, opts };
    return { status: 410 };
  };
  const r = await push.enviarPush(config,
    { endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
    { title: 'x' }, { ttl: 25, urgency: 'high', topic: 'oferta1', fetchImpl: fetchFake });
  assert.deepEqual(r, { status: 410, ok: false, gone: true });
  assert.match(capturado.opts.headers.Authorization, /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
  assert.equal(capturado.opts.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(capturado.opts.headers.TTL, '25');
  assert.equal(capturado.opts.headers.Urgency, 'high');
  assert.equal(capturado.opts.headers.Topic, 'oferta1');
});

/* ---------------- api/push (sem banco/rede) ---------------- */

test('api/push GET: sem VAPID 503; com chave pública devolve só ela', async () => {
  await comEnv({ VAPID_PUBLIC_KEY: null }, async () => {
    const res = mockRes();
    await pushHandler(mockReq(), res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.corpo.error, 'push_nao_configurado');
  });
  const par = parEfemero();
  await comEnv({ VAPID_PUBLIC_KEY: par.publicKey }, async () => {
    const res = mockRes();
    await pushHandler(mockReq(), res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.corpo, { ok: true, publicKey: par.publicKey });
  });
});

test('api/push dispatch: sem CRON_SECRET ou com segredo errado é 401', async () => {
  await comEnv({ CRON_SECRET: null }, async () => {
    const res = mockRes();
    await pushHandler(mockReq({
      method: 'POST', body: { action: 'dispatch' },
      headers: { authorization: 'Bearer qualquer' },
    }), res);
    assert.equal(res.statusCode, 401);
  });
  await comEnv({ CRON_SECRET: 'segredo-de-teste-longo' }, async () => {
    const res = mockRes();
    await pushHandler(mockReq({
      method: 'GET', url: '/api/push?action=dispatch',
      headers: { authorization: 'Bearer errado' },
    }), res);
    assert.equal(res.statusCode, 401);
    assert.equal(pushHandler._internals.cronAutorizado(mockReq({
      headers: { authorization: 'Bearer segredo-de-teste-longo' },
    })), true);
  });
});

test('api/push subscribe sem login é 401 (user_id nunca vem do corpo)', async () => {
  const { subscription } = assinaturaFake();
  const res = mockRes();
  await pushHandler(mockReq({
    method: 'POST',
    body: { action: 'subscribe', subscription, user_id: 'invasor' },
  }), res);
  assert.equal(res.statusCode, 401);
});

/* ---------------- monitoramento ---------------- */

test('monitor validar: funil fechado, props só tipo, caminho sem query/token', () => {
  const { validar } = monitor._internals;
  const ok = validar({
    kind: 'analytics', event: 'pedido_criado',
    path: '/pedir.html?token=abc123', referrer_path: '/index.html',
    session_id: 'sessao-1234', props: { tipo: 'entrega', nome: 'Fulano' },
  });
  assert.equal(ok.path, '/pedir.html');
  assert.deepEqual(ok.props, { tipo: 'entrega' });
  assert.equal(validar({ kind: 'analytics', event: 'clique_qualquer', path: '/' }), null);
  assert.equal(validar({ kind: 'outro' }), null);
  assert.equal(validar(null), null);
  const comId = validar({
    kind: 'analytics', event: 'page_view',
    path: '/entrega/123e4567-e89b-12d3-a456-426614174000',
  });
  assert.equal(comId.path, '/entrega/:id');
});

test('monitor erro: mensagem limpa de e-mail/token/número e limites', () => {
  const { validar, textoLimpo } = monitor._internals;
  const limpo = textoLimpo(
    'falha para fulano@exemplo.com token abcdef0123456789abcdef tel 31999998888', 300);
  assert.ok(!limpo.includes('@exemplo.com'));
  assert.ok(!limpo.includes('abcdef0123456789'));
  assert.ok(!limpo.includes('31999998888'));
  const erro = validar({
    kind: 'erro', message: 'TypeError x', path: '/motorista.html?t=1',
    source_path: 'https://motoja.eaclique.com.br/js/motorista.js?v=25',
    line: 42, col: -1,
  });
  assert.equal(erro.path, '/motorista.html');
  assert.equal(erro.line, 42);
  assert.equal(erro.col, null);
});

test('monitor hashIp: nunca é o IP e muda com o dia', () => {
  const { hashIp } = monitor._internals;
  const h1 = hashIp('203.0.113.9', new Date('2026-12-14T12:00:00Z'));
  const h2 = hashIp('203.0.113.9', new Date('2026-12-15T12:00:00Z'));
  assert.match(h1, /^[0-9a-f]{64}$/);
  assert.notEqual(h1, h2);
});

test('api/monitor: inválido 400; válido sem banco/tabela 202 stored:false', async () => {
  await comEnv({ POSTGRES_URL: null, POSTGRES_URL_NON_POOLING: null }, async () => {
    const resRuim = mockRes();
    await monitor(mockReq({
      method: 'POST', url: '/api/monitor', body: { kind: 'analytics', event: 'x' },
    }), resRuim);
    assert.equal(resRuim.statusCode, 400);

    const logOriginal = console.log;
    console.log = () => {};
    try {
      const res = mockRes();
      await monitor(mockReq({
        method: 'POST', url: '/api/monitor',
        body: { kind: 'analytics', event: 'page_view', path: '/index.html' },
      }), res);
      assert.equal(res.statusCode, 202);
      assert.deepEqual(res.corpo, { ok: true, stored: false });
    } finally { console.log = logOriginal; }
  });
});

test('js/monitor.js: analytics só com aceite salvo; funil por clique e evento', () => {
  const codigo = ler('js/monitor.js');
  assert.match(codigo, /mj_cookies_escolha/);
  assert.match(codigo, /escolha === 'aceito'/);
  assert.match(codigo, /if \(!consentido\(\)\) return false/);
  assert.match(codigo, /pedido_inicio/);
  assert.match(codigo, /mj:pedido_criado/);
  assert.match(codigo, /a\[href\*="pedir\.html"\]/);
  assert.ok(!/document\.cookie/.test(codigo), 'sem cookie');
  for (const pagina of ['index.html', 'ajuda.html', 'instalar.html', 'login.html']) {
    assert.match(ler(pagina), /js\/monitor\.js\?v=1/, pagina + ' inclui monitor');
  }
});

/* ---------------- integração + migration ---------------- */

test('motorista + sw: botão push, vibração/requireInteraction, cache v33', () => {
  const html = ler('motorista.html');
  assert.match(html, /id="pushToggle"/);
  assert.match(html, /js\/push\.js\?v=1/);
  assert.match(ler('js/motorista.js'), /MJPush\.ligar/);
  const sw = ler('sw.js');
  assert.match(sw, /motoja-pwa-v33/);
  assert.match(sw, /vibrate: \[300, 150, 300, 150, 500\]/);
  assert.match(sw, /requireInteraction: true/);
});

test('migration bastidores: tabelas, RLS, rating por token hash, retenção', () => {
  const sql = ler('supabase/migration-bastidores-2026-12-14.sql');
  for (const trecho of [
    'create table if not exists public.push_subscriptions',
    'push_notified_at',
    'create table if not exists public.analytics_events',
    'create table if not exists public.client_errors',
    'create table if not exists public.store_favorite_addresses',
    'create table if not exists public.store_recurring_orders',
    'alter table public.orders add column if not exists rating integer',
    'alter table public.orders add column if not exists rating_comment',
    'alter table public.orders add column if not exists rated_at',
    'alter table public.rides add column if not exists rating_comment',
    'alter table public.rides add column if not exists rated_at',
    'create or replace function public.rate_guest_job',
    "encode(digest(p_token, 'sha256'), 'hex')",
    'recompute_driver_rating_internal',
    'cleanup_monitoring_data',
    'enable row level security',
    'revoke all on public.analytics_events from public, anon, authenticated',
    'NÃO EXECUTADA',
  ]) {
    assert.ok(sql.includes(trecho), 'migration contém: ' + trecho);
  }
  /* Avaliação uma vez só, depois do fim, com prazo. */
  assert.match(sql, /rated_at is not null/);
  assert.match(sql, /interval '7 days'/);
});

test('docs/web-push.md: estado escrito/pendente e envs nomeadas', () => {
  const doc = ler('docs/web-push.md');
  for (const env of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT', 'CRON_SECRET']) {
    assert.ok(doc.includes(env), env);
  }
  assert.match(doc, /escrito, não provado/);
  assert.match(doc, /migration-bastidores-2026-12-14\.sql/);
});
