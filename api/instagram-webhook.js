/* MotoJá — webhook oficial do Instagram Messaging (@motojaapp).
   URL pública pra cadastrar no app Meta MotoJá Direct Teste 1201723012256761:
     https://motoja.eaclique.com.br/api/instagram-webhook
   GET  = verificação da Meta (hub.challenge) com INSTAGRAM_VERIFY_TOKEN.
   POST = mensagens do direct, com assinatura X-Hub-Signature-256
          conferida pelo META_APP_SECRET e idempotência pelo mid:
          a mesma mensagem entregue duas vezes é processada uma só.
   Só respondemos quem chamou. Sem DM em massa, sem automação não
   oficial. A máquina de estados vive em api/_instagram.js. */
'use strict';

var crypto = require('crypto');
var ig = require('./_instagram');
var srv = require('./_instagram-server');

function lerCorpoCru(req) {
  return new Promise(function (resolve, reject) {
    var partes = [];
    var tamanho = 0;
    req.on('data', function (p) {
      tamanho += p.length;
      if (tamanho > 512 * 1024) { reject(new Error('corpo grande')); req.destroy(); return; }
      partes.push(p);
    });
    req.on('end', function () { resolve(Buffer.concat(partes)); });
    req.on('error', reject);
  });
}

/* Extrai as mensagens de texto do payload da Meta (entry/messaging).
   Ignora eco (mensagem nossa), leitura/entrega e anexos sem texto. */
function extrairMensagens(payload) {
  var out = [];
  var entries = (payload && payload.entry) || [];
  entries.forEach(function (entry) {
    ((entry && entry.messaging) || []).forEach(function (ev) {
      if (!ev || !ev.sender || !ev.sender.id || !ev.message) return;
      if (ev.message.is_echo) return;
      var texto = ev.message.text ||
        (ev.message.quick_reply && ev.message.quick_reply.payload) || '';
      if (!String(texto).trim()) return;
      out.push({
        igsid: String(ev.sender.id),
        mid: ev.message.mid || null,
        texto: String(texto).slice(0, 1000)
      });
    });
  });
  return out;
}

async function processar(cliente, msg) {
  /* Idempotência: mid já visto = entrega repetida da Meta, ignora. */
  if (msg.mid) {
    var visto = await cliente.query(
      'select 1 from public.instagram_messages where provider_message_id = $1',
      [msg.mid]);
    if (visto.rows.length) return { duplicada: true };
  }

  var q = await cliente.query(
    'insert into public.instagram_conversations (igsid)' +
    ' values ($1) on conflict (igsid) do update set updated_at = now()' +
    ' returning id, estado, dados, humano, ride_id',
    [msg.igsid]);
  var row = q.rows[0];
  await srv.registrarMensagem(cliente, row.id, 'in', msg.texto, msg.mid);

  var conv = {
    estado: row.estado, dados: row.dados || {},
    humano: !!row.humano, ride_id: row.ride_id
  };
  var resultado = await ig.processarMensagem(
    conv, msg.texto, srv.depsReais(cliente, { conversaId: row.id }));
  conv = resultado.conv;

  await cliente.query(
    'update public.instagram_conversations' +
    ' set estado = $2, dados = $3::jsonb, humano = $4, ride_id = $5,' +
    '     last_message_at = now(), updated_at = now()' +
    ' where id = $1',
    [row.id, conv.estado, JSON.stringify(conv.dados || {}),
     !!conv.humano, conv.ride_id || null]);

  for (var i = 0; i < resultado.respostas.length; i++) {
    var envio = await srv.enviarDirect(msg.igsid, resultado.respostas[i]);
    await srv.registrarMensagem(cliente, row.id, 'out',
      resultado.respostas[i], envio.mid || null);
  }
  return { estado: conv.estado, respostas: resultado.respostas.length };
}


function paginaCallback(res, status, titulo, texto) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  return res.status(status).send(
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>MotoJá — Instagram</title></head><body style="font-family:system-ui;' +
    'background:#0B2A4A;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0">' +
    '<main style="max-width:520px;padding:32px;text-align:center"><h1>' + titulo +
    '</h1><p>' + texto + '</p></main></body></html>');
}

/* OAuth callback do Instagram Login. O code nunca é ecoado, guardado
   em log ou devolvido ao navegador. Sem segredo do app no servidor,
   falha fechado. Com segredo, a troca é só servidor->Meta e o token
   resultante também não é exposto (a ativação grava o token final
   como INSTAGRAM_ACCESS_TOKEN na Vercel, fora desta rota). */
async function callbackOAuth(req, res, url) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }
  if (url.searchParams.get('error')) {
    return paginaCallback(res, 400, 'Conexão não concluída',
      'A autorização foi cancelada ou recusada. Pode fechar esta janela.');
  }
  var code = url.searchParams.get('code');
  if (!code || code.length > 512) {
    return paginaCallback(res, 400, 'Link incompleto',
      'Faltou o código de autorização. Pode fechar esta janela e tentar de novo.');
  }
  var appId = process.env.INSTAGRAM_APP_ID || '1201723012256761';
  var segredo = process.env.META_APP_SECRET;
  if (!segredo) {
    return paginaCallback(res, 503, 'Quase lá',
      'Recebemos o retorno, mas a ativação ainda está pendente no servidor. Pode fechar esta janela.');
  }
  try {
    var corpo = new URLSearchParams({
      client_id: appId,
      client_secret: segredo,
      grant_type: 'authorization_code',
      redirect_uri: 'https://motoja.eaclique.com.br/api/instagram-callback',
      code: code
    });
    var r = await fetch('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: corpo.toString()
    });
    var dados = await r.json().catch(function () { return {}; });
    if (!r.ok || !dados.access_token) throw new Error('troca recusada');
    return paginaCallback(res, 200, 'Conta conectada',
      'Autorização recebida pelo MotoJá. Pode fechar esta janela.');
  } catch (e) {
    return paginaCallback(res, 502, 'Não foi possível concluir',
      'A Meta recusou a troca do código. Pode fechar esta janela e tentar de novo.');
  }
}

function tokenConfere(recebido, esperado) {
  if (!recebido || !esperado) return false;
  var a = Buffer.from(String(recebido));
  var b = Buffer.from(String(esperado));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  var url = new URL(req.url, 'https://motoja.eaclique.com.br');
  if (url.pathname.endsWith('/instagram-callback') ||
      url.searchParams.get('rota') === 'callback') {
    return callbackOAuth(req, res, url);
  }

  if (req.method === 'GET') {
    var modo = url.searchParams.get('hub.mode');
    var token = url.searchParams.get('hub.verify_token');
    var desafio = url.searchParams.get('hub.challenge');
    if (modo === 'subscribe' && desafio &&
        process.env.INSTAGRAM_VERIFY_TOKEN &&
        tokenConfere(token, process.env.INSTAGRAM_VERIFY_TOKEN)) {
      res.setHeader('Content-Type', 'text/plain');
      return res.status(200).send(desafio);
    }
    return res.status(403).json({ ok: false, error: 'verificação recusada' });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'Método não permitido.' });
  }

  var corpoCru;
  try {
    corpoCru = await lerCorpoCru(req);
  } catch (e) {
    return res.status(400).json({ ok: false, error: 'corpo inválido' });
  }
  if (!srv.assinaturaValida(corpoCru, req.headers['x-hub-signature-256'])) {
    return res.status(401).json({ ok: false, error: 'assinatura inválida' });
  }

  var payload;
  try {
    payload = JSON.parse(corpoCru.toString('utf8') || '{}');
  } catch (e) {
    return res.status(400).json({ ok: false, error: 'JSON inválido' });
  }
  if (payload.object && payload.object !== 'instagram' &&
      payload.object !== 'page') {
    return res.status(200).json({ ok: true, ignorado: payload.object });
  }

  var cliente = srv.db();
  if (!cliente) {
    console.error('instagram-webhook: sem POSTGRES_URL');
    return res.status(503).json({ ok: false, error: 'banco indisponível' });
  }

  var mensagens = extrairMensagens(payload);
  for (var i = 0; i < mensagens.length; i++) {
    try {
      await processar(cliente, mensagens[i]);
    } catch (e) {
      /* Erro numa conversa não derruba o webhook: a Meta reentrega
         se respondermos erro, e a idempotência protege o resto. */
      console.error('instagram-webhook:', e && e.message);
    }
  }
  /* Aproveita a visita pra avisar status de corrida pendente. */
  try { await srv.sincronizarStatus(cliente); } catch (e) { /* cron cobre */ }
  return res.status(200).json({ ok: true, mensagens: mensagens.length });
}

handler.extrairMensagens = extrairMensagens;
handler.callbackOAuth = callbackOAuth;
handler.tokenConfere = tokenConfere;
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
