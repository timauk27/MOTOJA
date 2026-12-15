/* MotoJá — lado servidor do atendente Instagram: banco, envio pelo
   canal oficial da Meta e sincronização de status da corrida.
   Envs (Vercel, nunca no repo):
     META_APP_SECRET            segredo do app 2229540071323502 (assinatura do webhook)
     INSTAGRAM_VERIFY_TOKEN     token de verificação do webhook (você inventa)
     INSTAGRAM_ACCESS_TOKEN     token da conta @motojaapp/Página ligada
     INSTAGRAM_GRAPH_BASE       opcional; padrão https://graph.facebook.com/v21.0
                                (Instagram Login: https://graph.instagram.com/v21.0)
   Sem token, nada é enviado: a conversa fica registrada e o painel
   mostra a fila. Só respondemos quem chamou no direct. */
'use strict';

var crypto = require('crypto');
var rota = require('./_rota');
var ig = require('./_instagram');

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
  pool = new PgPool({ connectionString: url, ssl: ssl, max: 2,
    connectionTimeoutMillis: 8000 });
  return pool;
}

function graphBase() {
  return (process.env.INSTAGRAM_GRAPH_BASE ||
    'https://graph.facebook.com/v21.0').replace(/\/$/, '');
}

/* Envia UMA mensagem de texto no direct, só em resposta a quem chamou
   (messaging_type RESPONSE, dentro da janela de 24h da Meta).
   Sem token configurado: devolve {enviado:false, motivo:'sem_token'}
   e NÃO finge envio. */
async function enviarDirect(igsid, texto) {
  var token = process.env.INSTAGRAM_ACCESS_TOKEN;
  if (!token) return { enviado: false, motivo: 'sem_token' };
  var r = await fetch(graphBase() + '/me/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token },
    body: JSON.stringify({
      recipient: { id: String(igsid) },
      messaging_type: 'RESPONSE',
      message: { text: String(texto).slice(0, 1000) }
    })
  });
  var dados = await r.json().catch(function () { return null; });
  if (!r.ok) {
    console.error('instagram enviar:', r.status,
      dados && dados.error && dados.error.message);
    return { enviado: false, motivo: 'graph_' + r.status };
  }
  return { enviado: true, mid: dados && dados.message_id };
}

/* Assinatura do webhook: X-Hub-Signature-256 = sha256=HMAC(corpo cru).
   Sem META_APP_SECRET, recusa (fail closed). */
function assinaturaValida(corpoCru, cabecalho) {
  var segredo = process.env.META_APP_SECRET;
  if (!segredo || !cabecalho) return false;
  var esperado = 'sha256=' + crypto.createHmac('sha256', segredo)
    .update(corpoCru).digest('hex');
  var a = Buffer.from(esperado);
  var b = Buffer.from(String(cabecalho));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---- Link de localização (GPS) de uso único ----
   O token cru só existe na mensagem do direct e na janela que a
   cliente abre; no banco fica só o hash SHA-256, com validade de
   30 minutos e marca de uso. Gerar outro link invalida o anterior. */
var TOKEN_VALIDADE_MIN = 30;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}
function tokenFormatoValido(token) {
  return /^[A-Za-z0-9_-]{32,64}$/.test(String(token || ''));
}
function basePublica() {
  return (process.env.PUBLIC_BASE_URL ||
    'https://motoja.eaclique.com.br').replace(/\/$/, '');
}
async function gerarLinkLocalizacao(cliente, conversaId) {
  var token = crypto.randomBytes(32).toString('base64url');
  await cliente.query(
    'update public.instagram_conversations' +
    ' set loc_token_hash = $2,' +
    "     loc_token_expires_at = now() + ($3 || ' minutes')::interval," +
    '     loc_token_used_at = null, updated_at = now()' +
    ' where id = $1',
    [conversaId, hashToken(token), String(TOKEN_VALIDADE_MIN)]);
  return basePublica() + '/confirmar-corrida.html?t=' + token;
}

/* Preço da tabela no banco (calculate_price); estimativa só se a
   função não responder. O valor que vale é o da criação da corrida. */
async function precoTabela(cliente, km) {
  try {
    var q = await cliente.query(
      'select price_total, counter_offer_required' +
      ' from public.calculate_price($1::numeric)',
      [Math.round(km * 100) / 100]);
    if (q.rows[0]) return Number(q.rows[0].price_total);
  } catch (e) { /* estimativa abaixo */ }
  return rota.estimativaPreco(km).price_total;
}

/* Cria a corrida guest com origem já em coordenada (GPS ou endereço
   geocodificado). SÓ chamar com mototaxi_authorized() true: quem
   chama confere a trava antes. O trigger de dispatch aciona os
   motoristas cadastrados (mototáxi/ambos). */
async function criarCorridaComRota(cliente, dados, r, origemLabel) {
  var obs = 'Pedido pelo Instagram @motojaapp (link de localização).' +
    (dados.referencia ? ' Referência da saída: ' + dados.referencia : '');
  var q = await cliente.query(
    'select * from public.create_guest_ride_internal' +
    '($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',
    [dados.nome, dados.telefone, origemLabel, dados.destino,
     r.origem.lat, r.origem.lng, r.destino.lat, r.destino.lng,
     r.distance_km, r.fonte, 'pix', obs, null]);
  var g = q.rows[0];
  return { ride_id: g.ride_id, price_total: Number(g.price_total),
    tracking_token: g.tracking_token };
}

/* Dependências reais da máquina de estados, ligadas no banco.
   ctx: {conversaId} pra amarrar o link GPS à conversa. */
function depsReais(cliente, ctx) {
  return {
    cotar: async function (origem, destino) {
      var r = await rota.calcularRota(origem, destino);
      return {
        price_total: await precoTabela(cliente, r.distance_km),
        distance_km: r.distance_km,
        origem: r.origem, destino: r.destino, fonte: r.fonte
      };
    },
    gerarLinkLocalizacao: async function () {
      if (!ctx || !ctx.conversaId) throw new Error('sem conversa');
      return gerarLinkLocalizacao(cliente, ctx.conversaId);
    },
    autorizado: async function () {
      var q = await cliente.query(
        'select public.mototaxi_authorized() as ok');
      return !!(q.rows[0] && q.rows[0].ok);
    },
    /* Só é chamado com autorizado() true. Cria a corrida guest pela
       mesma função interna do site: o trigger de dispatch aciona os
       motoristas cadastrados (modalidade mototáxi/ambos). */
    criarCorrida: async function (dados) {
      var r = await rota.calcularRota(dados.origem, dados.destino);
      return criarCorridaComRota(cliente, dados, r, dados.origem);
    },
    cancelarCorrida: async function (rideId) {
      await cliente.query(
        "update public.rides set status = 'cancelled' " +
        "where id = $1 and status in ('requested','waiting_driver')",
        [rideId]);
    }
  };
}

async function registrarMensagem(cliente, conversaId, direcao, texto, mid) {
  await cliente.query(
    'insert into public.instagram_messages' +
    ' (conversation_id, direction, body, provider_message_id)' +
    ' values ($1,$2,$3,$4) on conflict (provider_message_id) do nothing',
    [conversaId, direcao, String(texto || '').slice(0, 2000), mid || null]);
}

/* Manda pro direct as mudanças de status da corrida (procurando,
   aceitou com nome/placa, a caminho, concluída, cancelada).
   Chamado pelo cron /api/instagram-status e a cada mensagem nova. */
async function sincronizarStatus(cliente) {
  var q = await cliente.query(
    'select c.id, c.igsid, c.ride_id, c.last_notified_status,' +
    ' r.status as ride_status, p.full_name as driver_name,' +
    ' d.plate as plate' +
    ' from public.instagram_conversations c' +
    ' join public.rides r on r.id = c.ride_id' +
    ' left join public.drivers d on d.id = r.driver_id' +
    ' left join public.profiles p on p.id = r.driver_id' +
    ' where c.ride_id is not null' +
    '   and coalesce(c.last_notified_status, \'\') <> r.status::text');
  var avisados = 0;
  for (var i = 0; i < q.rows.length; i++) {
    var row = q.rows[i];
    var texto = ig.mensagemStatus(row.ride_status,
      { nome: row.driver_name, placa: row.plate });
    if (texto) {
      var envio = await enviarDirect(row.igsid, texto);
      await registrarMensagem(cliente, row.id, 'out', texto,
        envio.mid || null);
      if (!envio.enviado) continue; /* tenta de novo no próximo cron */
    }
    await cliente.query(
      'update public.instagram_conversations' +
      ' set last_notified_status = $2,' +
      '     estado = case when $2 in (\'completed\',\'cancelled\')' +
      '                   then \'encerrada\' else estado end,' +
      '     ride_id = case when $2 in (\'completed\',\'cancelled\')' +
      '                    then null else ride_id end,' +
      '     updated_at = now()' +
      ' where id = $1',
      [row.id, row.ride_status]);
    avisados++;
  }
  return { pendentes: q.rows.length, avisados: avisados };
}

module.exports = {
  db: db,
  hashToken: hashToken,
  tokenFormatoValido: tokenFormatoValido,
  gerarLinkLocalizacao: gerarLinkLocalizacao,
  precoTabela: precoTabela,
  criarCorridaComRota: criarCorridaComRota,
  TOKEN_VALIDADE_MIN: TOKEN_VALIDADE_MIN,
  enviarDirect: enviarDirect,
  assinaturaValida: assinaturaValida,
  depsReais: depsReais,
  registrarMensagem: registrarMensagem,
  sincronizarStatus: sincronizarStatus
};
