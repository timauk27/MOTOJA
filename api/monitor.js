/* MotoJá — recebe monitoramento do navegador (js/monitor.js).
   POST /api/monitor
     analytics: {kind:'analytics', event:'page_view'|'pedido_inicio'|
                 'pedido_criado', path, referrer_path, session_id, props}
     erro:      {kind:'erro', message, path, source_path, line, col}
   Valida com lista fechada, limita tamanho e frequência, limpa
   query/token/e-mail de qualquer texto e NUNCA guarda IP cru
   (só hash com sal do dia — não vira identificador permanente).
   Grava via pg em analytics_events/client_errors quando as tabelas
   existem (migration bastidores); sem banco/tabela, log estruturado
   e 202 — monitoramento nunca quebra a página de quem visita. */
'use strict';

var crypto = require('crypto');
var rota = require('./_rota');
var expansao = require('./_expansao');

var EVENTOS = ['page_view', 'pedido_inicio', 'pedido_criado'];
var TIPOS = ['mototaxi', 'entrega', 'entrega-loja'];
var MAX_CORPO = 4096;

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

/* Hash do IP com a data (UTC) no sal: serve para contar/abuso no dia,
   sem virar rastreador permanente da pessoa. */
function hashIp(ip, agora) {
  var dia = (agora || new Date()).toISOString().slice(0, 10);
  return crypto.createHash('sha256')
    .update('motoja-monitor|' + dia + '|' + ip).digest('hex');
}

/* Só caminho interno limpo: sem query/fragmento (podem carregar
   token), segmentos que parecem id/token viram ':id'. */
function caminhoLimpo(valor) {
  if (typeof valor !== 'string' || !valor) return null;
  var caminho = valor.split(/[?#]/)[0];
  if (caminho.charAt(0) !== '/' || caminho.charAt(1) === '/') return null;
  if (caminho.length > 200) caminho = caminho.slice(0, 200);
  return caminho.split('/').map(function (parte) {
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(parte) || /^[0-9a-f]{16,}$/i.test(parte)) {
      return ':id';
    }
    return parte;
  }).join('/');
}

function textoLimpo(valor, max) {
  if (typeof valor !== 'string') return null;
  var limpo = valor
    .replace(/https?:\/\/[^\s'")]+/g, function (u) {
      var c = caminhoLimpo(u.replace(/^https?:\/\/[^/]+/, '') || '/');
      return c || '[url]';
    })
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\b[0-9a-f]{16,}\b/gi, '[token]')
    .replace(/\b\d{8,}\b/g, '[numero]')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
  return limpo || null;
}

function inteiroLimitado(valor, max) {
  var n = Math.floor(Number(valor));
  return isFinite(n) && n >= 0 && n <= max ? n : null;
}

/* Valida e normaliza o corpo. null = recusar (400). */
function validar(corpo) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return null;
  if (corpo.kind === 'analytics') {
    if (EVENTOS.indexOf(corpo.event) === -1) return null;
    var props = {};
    if (corpo.props && TIPOS.indexOf(corpo.props.tipo) !== -1) {
      props.tipo = corpo.props.tipo;
    }
    ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) {
      var v = corpo.props && corpo.props[k];
      if (typeof v === 'string' && /^[a-z0-9._-]{1,60}$/.test(v)) props[k] = v;
    });
    /* Origem externa: só hostname validado, guardado como
       '//dominio/' em referrer_path (sem URL completa). */
    var host = typeof corpo.referrer_host === 'string' &&
      /^[a-z0-9.-]{3,120}$/i.test(corpo.referrer_host) &&
      corpo.referrer_host.indexOf('..') === -1
      ? corpo.referrer_host.toLowerCase() : null;
    var sessao = typeof corpo.session_id === 'string' &&
      /^[A-Za-z0-9-]{8,64}$/.test(corpo.session_id) ? corpo.session_id : null;
    return {
      kind: 'analytics', event: corpo.event,
      path: caminhoLimpo(corpo.path) || '/',
      referrer_path: host ? '//' + host + '/' : caminhoLimpo(corpo.referrer_path),
      session_id: sessao, props: props
    };
  }
  if (corpo.kind === 'erro') {
    var mensagem = textoLimpo(corpo.message, 300);
    if (!mensagem) return null;
    return {
      kind: 'erro', message: mensagem,
      path: caminhoLimpo(corpo.path) || '/',
      source_path: caminhoLimpo(corpo.source_path),
      line: inteiroLimitado(corpo.line, 1000000),
      col: inteiroLimitado(corpo.col, 1000000)
    };
  }
  return null;
}

async function gravar(cliente, dado, ipHash, userAgent) {
  if (dado.kind === 'analytics') {
    await cliente.query(
      'insert into public.analytics_events ' +
      '(event_name, path, referrer_path, session_id, props, ip_hash, user_agent) ' +
      'values ($1,$2,$3,$4,$5::jsonb,$6,$7)',
      [dado.event, dado.path, dado.referrer_path, dado.session_id,
       JSON.stringify(dado.props), ipHash, userAgent]);
  } else {
    await cliente.query(
      'insert into public.client_errors ' +
      '(message, path, source_path, line_no, col_no, ip_hash, user_agent) ' +
      'values ($1,$2,$3,$4,$5,$6,$7)',
      [dado.message, dado.path, dado.source_path, dado.line, dado.col,
       ipHash, userAgent]);
  }
}

async function handler(req, res) {
  /* Hobby limita 12 funções: /api/expansao chega aqui por rewrite
     do vercel.json e é despachado pro módulo de leads. */
  if (String(req.url || '').split('?')[0].endsWith('/expansao')) {
    return expansao(req, res);
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'metodo_nao_permitido' });
  }
  var ip = rota.ipDoPedido(req);
  if (!rota.rateLimitOk('monitor|' + ip, 60, 60000)) {
    return res.status(429).json({ ok: false, error: 'muitas_requisicoes' });
  }
  var bruto = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (bruto.length > MAX_CORPO) {
    return res.status(413).json({ ok: false, error: 'corpo_grande_demais' });
  }
  var corpo;
  try { corpo = JSON.parse(bruto || '{}'); } catch (e) {
    return res.status(400).json({ ok: false, error: 'corpo_invalido' });
  }
  var dado = validar(corpo);
  if (!dado) {
    return res.status(400).json({ ok: false, error: 'evento_invalido' });
  }
  var ipHash = hashIp(ip);
  var userAgent = String(req.headers['user-agent'] || '').slice(0, 200) || null;
  var cliente = db();
  if (cliente) {
    try {
      await gravar(cliente, dado, ipHash, userAgent);
      return res.status(202).json({ ok: true, stored: true });
    } catch (e) {
      if (e.code !== '42P01' && e.code !== '42703') {
        console.error('monitor:', e && e.message);
      }
      /* Tabela ainda não existe (migration pendente): cai no log. */
    }
  }
  console.log(JSON.stringify(Object.assign(
    { tipo: 'mj_monitor', ip_hash: ipHash }, dado)));
  return res.status(202).json({ ok: true, stored: false });
}

module.exports = handler;
module.exports._internals = {
  validar: validar, caminhoLimpo: caminhoLimpo,
  textoLimpo: textoLimpo, hashIp: hashIp, EVENTOS: EVENTOS
};
