/* MotoJá — Web Push: assinatura, teste e envio das chamadas do dispatch.
   GET  /api/push                      -> { ok, publicKey } (chave pública VAPID)
   GET  /api/push?action=dispatch      -> cron (Authorization: Bearer CRON_SECRET)
   POST /api/push {action:'subscribe',   subscription:{endpoint,keys:{p256dh,auth}}}
   POST /api/push {action:'unsubscribe', endpoint}
   POST /api/push {action:'test'}      -> push de teste só para si mesmo
   POST /api/push {action:'dispatch'}  -> protegido por CRON_SECRET
   subscribe/unsubscribe/test exigem JWT do Supabase; o user_id sai do
   token, nunca do corpo. Gravação via pg direto (mesmo padrão de
   api/criar-pedido.js), fora do alcance do RLS do usuário.
   Sem VAPID_* no ambiente: 503 push_nao_configurado (nada quebra).
   Sem a migration bastidores no banco: 503 push_tabela_ausente. */
'use strict';

var crypto = require('crypto');
var push = require('./_push');
var rota = require('./_rota');

var pool = null;
function db() {
  if (pool) return pool;
  var url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!url) return null;
  var PgPool = require('pg').Pool;
  var ssl = /localhost|127\.0\.0\.1/.test(url) ? false
    : process.env.SUPABASE_DB_CA
      ? { ca: process.env.SUPABASE_DB_CA, rejectUnauthorized: true }
      : { rejectUnauthorized: false };
  pool = new PgPool({ connectionString: url, ssl: ssl, max: 2, connectionTimeoutMillis: 8000 });
  return pool;
}

function supabaseUrl() {
  return process.env.SUPABASE_URL || 'https://mfcnovmcabrxnfkclmeg.supabase.co';
}
function supabaseAnon() {
  return process.env.SUPABASE_ANON_KEY || 'sb_publishable_IjRgU67XjupS0essS5suqA_4NHj_HFg';
}

async function usuarioDoJwt(req) {
  var token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  var r = await fetch(supabaseUrl() + '/auth/v1/user', {
    headers: { apikey: supabaseAnon(), Authorization: 'Bearer ' + token }
  });
  if (!r.ok) return null;
  var u = await r.json().catch(function () { return null; });
  return u && u.id ? { id: u.id } : null;
}

/* Comparação em tempo constante do segredo do cron. Aceita
   Authorization: Bearer <CRON_SECRET> (padrão Vercel Cron) ou
   header x-cron-secret. Sem CRON_SECRET no ambiente: ninguém passa. */
function cronAutorizado(req) {
  var esperado = process.env.CRON_SECRET || '';
  if (!esperado) return false;
  var recebido = String(req.headers['x-cron-secret'] || '') ||
    String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!recebido) return false;
  var a = Buffer.from(recebido);
  var b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function tabelaAusente(e) {
  return e && (e.code === '42P01' || e.code === '42703');
}

async function apagarMortas(cliente, endpoints) {
  if (!endpoints.length) return;
  await cliente.query(
    'delete from public.push_subscriptions where endpoint = any($1::text[])',
    [endpoints]).catch(function () { /* limpeza é melhor esforço */ });
}

/* Envia para todas as assinaturas de um usuário (teto 5 aparelhos).
   Devolve contadores; apaga assinaturas mortas (404/410). */
async function enviarParaUsuario(cliente, config, userId, payload, opts) {
  var q = await cliente.query(
    'select endpoint, p256dh, auth from public.push_subscriptions ' +
    'where user_id = $1 order by last_seen_at desc limit 5', [userId]);
  var resultado = { assinaturas: q.rows.length, enviados: 0, mortos: 0, falhas: 0 };
  var mortas = [];
  for (var i = 0; i < q.rows.length; i++) {
    try {
      var r = await push.enviarPush(config, q.rows[i], payload, opts);
      if (r.ok) resultado.enviados += 1;
      else if (r.gone) { resultado.mortos += 1; mortas.push(q.rows[i].endpoint); }
      else resultado.falhas += 1;
    } catch (e) {
      resultado.falhas += 1; /* rede/timeout: não apaga, não loga endpoint */
    }
  }
  await apagarMortas(cliente, mortas);
  return resultado;
}

/* Varre ofertas pendentes ainda não notificadas e manda push ao
   motorista. A marca push_notified_at é feita ANTES do envio, num
   UPDATE atômico com SKIP LOCKED: dois crons simultâneos não mandam
   duplicado (at-most-once; oferta vive 30s, retry longo não ajuda).
   Payload mínimo, sem dado pessoal (aparece na tela bloqueada). */
async function dispatchPush(res) {
  var config = push.configFromEnv();
  if (!config) {
    return res.status(503).json({ ok: false, error: 'push_nao_configurado' });
  }
  var cliente = db();
  if (!cliente) {
    return res.status(503).json({ ok: false, error: 'banco_nao_configurado' });
  }
  var ofertas;
  try {
    var q = await cliente.query(
      'update public.dispatch_offers d set push_notified_at = now() ' +
      'where d.id in (' +
      '  select id from public.dispatch_offers ' +
      "  where status = 'offered' and expires_at > now() " +
      '    and push_notified_at is null ' +
      '  order by created_at limit 50 for update skip locked' +
      ') returning d.id, d.driver_id, d.expires_at');
    ofertas = q.rows;
  } catch (e) {
    if (tabelaAusente(e)) {
      return res.status(503).json({ ok: false, error: 'push_tabela_ausente' });
    }
    throw e;
  }
  var total = { ofertas: ofertas.length, enviados: 0, mortos: 0, falhas: 0, sem_assinatura: 0 };
  for (var i = 0; i < ofertas.length; i++) {
    var oferta = ofertas[i];
    var ttl = Math.max(5, Math.min(60,
      Math.floor((new Date(oferta.expires_at).getTime() - Date.now()) / 1000)));
    var r = await enviarParaUsuario(cliente, config, oferta.driver_id, {
      title: 'Nova chamada no MotoJá',
      body: 'Você tem uma chamada esperando. Abra o app para ver e responder.',
      url: '/motorista.html',
      tag: 'oferta-' + oferta.id
    }, { ttl: ttl, urgency: 'high', topic: String(oferta.id).replace(/-/g, '').slice(0, 32) });
    total.enviados += r.enviados;
    total.mortos += r.mortos;
    total.falhas += r.falhas;
    if (!r.assinaturas) total.sem_assinatura += 1;
  }
  return res.status(200).json(Object.assign({ ok: true }, total));
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  var url = new URL(req.url || '/', 'http://localhost');
  var acaoQuery = url.searchParams.get('action');

  if (req.method === 'GET' && acaoQuery !== 'dispatch') {
    var publica = push.publicKeyFromEnv();
    if (!publica) {
      return res.status(503).json({ ok: false, error: 'push_nao_configurado' });
    }
    return res.status(200).json({ ok: true, publicKey: publica });
  }

  var corpo = {};
  if (req.method === 'POST') {
    try {
      corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    } catch (e) {
      return res.status(400).json({ ok: false, error: 'corpo_invalido' });
    }
  }
  var acao = corpo.action || acaoQuery;

  if (acao === 'dispatch' && (req.method === 'POST' || req.method === 'GET')) {
    if (!cronAutorizado(req)) {
      return res.status(401).json({ ok: false, error: 'nao_autorizado' });
    }
    try {
      return await dispatchPush(res);
    } catch (e) {
      console.error('push dispatch:', e && e.message);
      return res.status(500).json({ ok: false, error: 'push_falhou' });
    }
  }

  if (req.method !== 'POST' ||
      ['subscribe', 'unsubscribe', 'test'].indexOf(acao) === -1) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'metodo_nao_permitido' });
  }

  var ip = rota.ipDoPedido(req);
  if (!rota.rateLimitOk('push|' + ip, 30, 60000)) {
    return res.status(429).json({ ok: false, error: 'muitas_requisicoes' });
  }

  var usuario = await usuarioDoJwt(req).catch(function () { return null; });
  if (!usuario) {
    return res.status(401).json({ ok: false, error: 'faca_login' });
  }
  var cliente = db();
  if (!cliente) {
    return res.status(503).json({ ok: false, error: 'banco_nao_configurado' });
  }

  try {
    if (acao === 'subscribe') {
      if (!push.publicKeyFromEnv()) {
        return res.status(503).json({ ok: false, error: 'push_nao_configurado' });
      }
      var assinatura = push.validarAssinatura(corpo.subscription);
      if (!assinatura) {
        return res.status(400).json({ ok: false, error: 'assinatura_invalida' });
      }
      var ua = String(req.headers['user-agent'] || '').slice(0, 300) || null;
      /* Upsert por endpoint: mesmo aparelho reassinando atualiza; troca
         de conta no aparelho transfere para quem provou posse agora
         (autenticado + chaves da assinatura). */
      await cliente.query(
        'insert into public.push_subscriptions ' +
        '  (user_id, endpoint, p256dh, auth, user_agent, last_seen_at) ' +
        'values ($1,$2,$3,$4,$5,now()) ' +
        'on conflict (endpoint) do update set ' +
        '  user_id = excluded.user_id, p256dh = excluded.p256dh, ' +
        '  auth = excluded.auth, user_agent = excluded.user_agent, ' +
        '  last_seen_at = now(), updated_at = now()',
        [usuario.id, assinatura.endpoint, assinatura.p256dh, assinatura.auth, ua]);
      return res.status(200).json({ ok: true, subscribed: true });
    }

    if (acao === 'unsubscribe') {
      var endpoint = typeof corpo.endpoint === 'string' ? corpo.endpoint
        : (corpo.subscription && corpo.subscription.endpoint);
      if (typeof endpoint !== 'string' || endpoint.length > 2048) {
        return res.status(400).json({ ok: false, error: 'endpoint_invalido' });
      }
      var del = await cliente.query(
        'delete from public.push_subscriptions where endpoint = $1 and user_id = $2',
        [endpoint, usuario.id]);
      return res.status(200).json({ ok: true, removed: del.rowCount });
    }

    /* test: só para as próprias assinaturas, com teto por usuário. */
    if (!rota.rateLimitOk('push-test|' + usuario.id, 5, 60000)) {
      return res.status(429).json({ ok: false, error: 'muitos_testes' });
    }
    var config = push.configFromEnv();
    if (!config) {
      return res.status(503).json({ ok: false, error: 'push_nao_configurado' });
    }
    var r = await enviarParaUsuario(cliente, config, usuario.id, {
      title: 'MotoJá — teste de notificação',
      body: 'Funcionou! É assim que a nova chamada vai aparecer neste aparelho.',
      url: '/motorista.html',
      tag: 'motoja-teste'
    }, { ttl: 60, urgency: 'high' });
    return res.status(200).json(Object.assign({ ok: true }, r));
  } catch (e) {
    if (tabelaAusente(e)) {
      return res.status(503).json({ ok: false, error: 'push_tabela_ausente' });
    }
    console.error('push:', e && e.message);
    return res.status(500).json({ ok: false, error: 'push_falhou' });
  }
}

module.exports = handler;
module.exports._internals = { cronAutorizado: cronAutorizado };
