/* MotoJá — criação de pedido/corrida NO SERVIDOR.
   POST /api/criar-pedido
     guest:    {tipo:'mototaxi'|'entrega', nome, tel, origem, destino,
                pagamento, obs}
     lojista:  {tipo:'entrega-loja', origem, destino, pagamento, obs}
               + Authorization: Bearer <JWT do Supabase>
   O cliente nunca informa km nem valor: o servidor geocodifica os
   endereços, calcula a rota e grava pelas funções internas do banco
   (create_*_internal), que só a conexão direta do servidor executa.
   Preço nasce no banco a partir de pricing_config.
   Fallback de transição: se a migration P0 ainda não rodou no banco,
   usa as RPCs antigas com o km JÁ calculado aqui (nunca o do cliente). */
'use strict';

var crypto = require('crypto');
var rota = require('./_rota');

var SUPABASE_URL = process.env.SUPABASE_URL || 'https://mfcnovmcabrxnfkclmeg.supabase.co';
var SUPABASE_ANON = process.env.SUPABASE_ANON_KEY ||
  'sb_publishable_IjRgU67XjupS0essS5suqA_4NHj_HFg';

var pool = null;
function db() {
  if (pool) return pool;
  var url = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
  if (!url) return null;
  var PgPool = require('pg').Pool;
  /* SSL do Postgres: com a env SUPABASE_DB_CA (PEM da CA do Supabase),
     valida o certificado de verdade (rejectUnauthorized: true).
     Sem ela, mantém o comportamento atual (rejectUnauthorized: false)
     para não quebrar produção: a CA do Supabase não está na store
     padrão do Node, então validar sem a CA derrubaria a conexão.
     Para ligar a validação: Supabase Dashboard > Database > SSL
     Configuration, baixar o certificado e colar o PEM na env
     SUPABASE_DB_CA na Vercel (Production), depois redeploy. */
  var ssl = /localhost|127\.0\.0\.1/.test(url) ? false
    : process.env.SUPABASE_DB_CA
      ? { ca: process.env.SUPABASE_DB_CA, rejectUnauthorized: true }
      : { rejectUnauthorized: false };
  pool = new PgPool({
    connectionString: url,
    ssl: ssl,
    max: 2,
    connectionTimeoutMillis: 8000
  });
  return pool;
}

function hashIp(ip) {
  return crypto.createHash('sha256').update('motoja|' + ip).digest('hex');
}

async function usuarioDoJwt(req) {
  var auth = req.headers.authorization || '';
  var token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  var r = await fetch(SUPABASE_URL + '/auth/v1/user', {
    headers: { apikey: SUPABASE_ANON, Authorization: 'Bearer ' + token }
  });
  if (!r.ok) return null;
  var u = await r.json();
  return u && u.id ? { id: u.id, token: token } : null;
}

async function rpcAntiga(nome, params, token) {
  var r = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + nome, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON,
      Authorization: 'Bearer ' + (token || SUPABASE_ANON),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(params)
  });
  var dados = await r.json().catch(function () { return null; });
  if (!r.ok) {
    var msg = (dados && (dados.message || dados.hint)) || 'Não foi possível criar o pedido.';
    var e = new Error(msg); e.status = r.status === 401 ? 401 : 400; e.publica = true;
    throw e;
  }
  return Array.isArray(dados) ? dados[0] : dados;
}

/* Limites de tamanho espelhando os maxlength das telas: texto gigante
   é recusado aqui também, não só no navegador. */
var LIMITES = { nome: 80, tel: 20, origem: 200, destino: 200, obs: 300 };
function validaTamanhos(corpo) {
  for (var campo in LIMITES) {
    var v = corpo[campo];
    if (v == null) continue;
    if (typeof v !== 'string') throw rota.erroUsuario('Dados do pedido inválidos.');
    if (v.length > LIMITES[campo]) {
      throw rota.erroUsuario('Um dos campos passou do tamanho máximo. Encurte e tente de novo.');
    }
  }
}

function erroPublico(e) {
  if (e && e.publica) return { status: e.status || 400, error: e.message };
  /* Erros de regra do banco (raise exception) são mensagens em PT
     feitas para o usuário; o resto vira genérico. */
  if (e && e.code === 'P0001' && e.message) return { status: 400, error: e.message };
  console.error('criar-pedido:', e && e.message);
  return { status: 500, error: 'Não foi possível criar o pedido agora. Tente de novo.' };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  var ip = rota.ipDoPedido(req);
  if (!rota.rateLimitOk(ip, 10, 60000)) {
    return res.status(429).json({ ok: false, error: 'Muitos pedidos seguidos. Aguarde um minuto.' });
  }
  try {
    var corpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    var tipo = corpo.tipo;
    if (['mototaxi', 'entrega', 'entrega-loja'].indexOf(tipo) === -1) {
      throw rota.erroUsuario('Tipo de pedido inválido.');
    }
    validaTamanhos(corpo);
    var pagamento = corpo.pagamento === 'card' ? 'card' : 'pix';
    var r = await rota.calcularRota(corpo.origem, corpo.destino, { lat: corpo.destino_lat, lng: corpo.destino_lng });
    var ipHash = hashIp(ip);
    var cliente = db();

    if (tipo === 'entrega-loja') {
      var usuario = await usuarioDoJwt(req);
      if (!usuario) {
        return res.status(401).json({ ok: false, error: 'Faça login para criar a entrega.' });
      }
      if (cliente) {
        try {
          var loja = await cliente.query(
            'select id from public.stores where owner_id = $1 order by created_at limit 1',
            [usuario.id]);
          var criado = await cliente.query(
            'select * from public.create_store_order_internal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
            [usuario.id, loja.rows[0] ? loja.rows[0].id : null,
             corpo.origem, corpo.destino,
             r.origem.lat, r.origem.lng, r.destino.lat, r.destino.lng,
             r.distance_km, r.fonte, pagamento, corpo.obs || null]);
          var row = criado.rows[0];
          return res.status(200).json({
            ok: true, order_id: row.order_id, price_total: Number(row.price_total),
            distance_km: Number(row.distance_km),
            counter_offer_required: row.counter_offer_required
          });
        } catch (e) {
          if (e.code !== '42883' && e.code !== '42P01') throw e;
          /* migration P0 ainda não rodou: fallback abaixo */
        }
      }
      var est = rota.estimativaPreco(r.distance_km);
      var driver = Math.round(est.price_total * 0.78 * 100) / 100;
      var ins = await fetch(SUPABASE_URL + '/rest/v1/orders', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON, Authorization: 'Bearer ' + usuario.token,
          'Content-Type': 'application/json', Prefer: 'return=representation'
        },
        body: JSON.stringify({
          customer_id: usuario.id, status: 'created',
          pickup_address: corpo.origem, dropoff_address: corpo.destino,
          pickup_lat: r.origem.lat, pickup_lng: r.origem.lng,
          dropoff_lat: r.destino.lat, dropoff_lng: r.destino.lng,
          distance_km: r.distance_km, price_total: est.price_total,
          driver_amount: driver,
          company_amount: Math.round((est.price_total - driver) * 100) / 100,
          counter_offer_required: est.counter_offer_required,
          payment_method: pagamento, notes: corpo.obs || null
        })
      });
      var dadosIns = await ins.json().catch(function () { return null; });
      if (!ins.ok || !dadosIns || !dadosIns[0]) {
        throw rota.erroUsuario((dadosIns && dadosIns.message) ||
          'Não foi possível criar a entrega.');
      }
      return res.status(200).json({
        ok: true, order_id: dadosIns[0].id, price_total: est.price_total,
        distance_km: r.distance_km, counter_offer_required: est.counter_offer_required
      });
    }

    /* Guest: mototáxi ou entrega sem conta. */
    if (cliente) {
      try {
        var q = tipo === 'mototaxi'
          ? await cliente.query(
              'select * from public.create_guest_ride_internal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
              [corpo.nome, corpo.tel, corpo.origem, corpo.destino,
               r.origem.lat, r.origem.lng, r.destino.lat, r.destino.lng,
               r.distance_km, r.fonte, pagamento, corpo.obs || null, ipHash])
          : await cliente.query(
              'select * from public.create_guest_order_internal($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
              [corpo.nome, corpo.tel, corpo.origem, corpo.destino,
               r.origem.lat, r.origem.lng, r.destino.lat, r.destino.lng,
               r.distance_km, r.fonte, pagamento, null, corpo.obs || null, ipHash]);
        var g = q.rows[0];
        return res.status(200).json({
          ok: true,
          order_id: g.order_id || g.ride_id,
          tracking_token: g.tracking_token,
          price_total: Number(g.price_total),
          distance_km: Number(g.distance_km),
          counter_offer_required: g.counter_offer_required
        });
      } catch (e) {
        if (e.code !== '42883' && e.code !== '42P01') throw e;
      }
    }
    /* Fallback pré-migration: RPC antiga com km calculado AQUI. */
    var antiga = tipo === 'mototaxi'
      ? await rpcAntiga('create_guest_ride', {
          p_guest_name: corpo.nome, p_guest_phone: corpo.tel,
          p_origin_address: corpo.origem, p_destination_address: corpo.destino,
          p_distance_km: r.distance_km, p_payment_method: pagamento,
          p_notes: corpo.obs || null })
      : await rpcAntiga('create_guest_order', {
          p_guest_name: corpo.nome, p_guest_phone: corpo.tel,
          p_pickup_address: corpo.origem, p_dropoff_address: corpo.destino,
          p_distance_km: r.distance_km, p_payment_method: pagamento,
          p_store_id: null, p_notes: corpo.obs || null });
    return res.status(200).json({
      ok: true,
      order_id: antiga.order_id || antiga.ride_id,
      tracking_token: antiga.tracking_token,
      price_total: Number(antiga.price_total),
      distance_km: r.distance_km,
      counter_offer_required: antiga.counter_offer_required
    });
  } catch (e) {
    var pub = erroPublico(e);
    return res.status(pub.status).json({ ok: false, error: pub.error });
  }
};
