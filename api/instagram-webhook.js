/* MotoJá — webhook oficial do Instagram Messaging (@motojaapp).
   URL pública pra cadastrar no app Meta 2229540071323502:
     https://motoja.eaclique.com.br/api/instagram-webhook
   GET  = verificação da Meta (hub.challenge) com INSTAGRAM_VERIFY_TOKEN.
   POST = mensagens do direct, com assinatura X-Hub-Signature-256
          conferida pelo META_APP_SECRET e idempotência pelo mid:
          a mesma mensagem entregue duas vezes é processada uma só.
   Só respondemos quem chamou. Sem DM em massa, sem automação não
   oficial. A máquina de estados vive em api/_instagram.js. */
'use strict';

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

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  var url = new URL(req.url, 'https://motoja.eaclique.com.br');

  if (req.method === 'GET') {
    var modo = url.searchParams.get('hub.mode');
    var token = url.searchParams.get('hub.verify_token');
    var desafio = url.searchParams.get('hub.challenge');
    if (modo === 'subscribe' && desafio &&
        process.env.INSTAGRAM_VERIFY_TOKEN &&
        token === process.env.INSTAGRAM_VERIFY_TOKEN) {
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
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
