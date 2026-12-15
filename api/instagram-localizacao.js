/* MotoJá — janela do link de localização do Instagram (@motojaapp).
   A cliente chamou no direct, o robô coletou destino/referência/
   nome/telefone e mandou um link de uso único. Esta API serve a
   página confirmar-corrida.html:
     GET  ?t=TOKEN            -> dados da conversa (destino etc.)
     POST {t, acao:'cotar', lat, lng}        -> GPS -> endereço +
                                                preço aproximado
     POST {t, acao:'cotar', endereco_origem} -> fallback digitado
     POST {t, acao:'confirmar'}              -> consome o token,
                                                cria a corrida guest
                                                (só com autorização
                                                da Prefeitura) e o
                                                dispatch aciona o
                                                motorista; status
                                                volta pelo direct.
   Segurança: token cru nunca fica no banco (só hash), validade de
   30 min, uso único com consumo atômico, coordenadas conferidas no
   raio da cidade, preço nasce no servidor/banco — a página nunca
   informa valor. Sem mototaxi_authorized(), NÃO cria corrida:
   registra o interesse e avisa com honestidade. */
'use strict';

var ig = require('./_instagram');
var srv = require('./_instagram-server');
var rota = require('./_rota');

function responder(res, status, corpo) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.status(status).json(corpo);
}

function lerCorpo(req) {
  return new Promise(function (resolve, reject) {
    var partes = [];
    var tamanho = 0;
    req.on('data', function (p) {
      tamanho += p.length;
      if (tamanho > 16 * 1024) { reject(new Error('corpo grande')); req.destroy(); return; }
      partes.push(p);
    });
    req.on('end', function () {
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/* Conversa pelo token: hash confere, não expirou, não foi usado e
   ainda está aguardando o GPS. Qualquer falha = link inválido
   (sem dizer qual parte falhou). */
async function conversaDoToken(cliente, token) {
  if (!srv.tokenFormatoValido(token)) return null;
  var q = await cliente.query(
    'select id, igsid, estado, dados, humano, ride_id' +
    ' from public.instagram_conversations' +
    ' where loc_token_hash = $1' +
    '   and loc_token_used_at is null' +
    '   and loc_token_expires_at > now()',
    [srv.hashToken(token)]);
  return q.rows[0] || null;
}

function dadosPublicos(row) {
  var d = row.dados || {};
  return {
    nome: String(d.nome || '').split(' ')[0],
    destino: d.destino || '',
    referencia: d.referencia || null,
    estado: row.estado
  };
}

/* Cotação a partir do GPS (lat/lng) ou do endereço digitado.
   Guarda a cotação no servidor (dados.gps): o confirmar usa ESTA
   rota/coordenada, não o que a página mandar depois. */
async function cotar(cliente, row, corpo) {
  var dados = row.dados || {};
  if (!dados.destino) {
    var e0 = new Error('Faltou o destino. Volta no direct e me conta pra onde você vai, por favor.');
    e0.status = 400; e0.publica = true; throw e0;
  }
  var r, origemLabel;
  if (corpo.lat !== undefined && corpo.lng !== undefined) {
    var ponto = rota.pontoValido({ lat: corpo.lat, lng: corpo.lng });
    if (!ponto) {
      var e1 = new Error('Sua localização ficou fora da região de Entre Rios de Minas. Confira onde você está ou digite o endereço de saída.');
      e1.status = 400; e1.publica = true; throw e1;
    }
    var rev = await rota.enderecoDoPonto(ponto.lat, ponto.lng);
    origemLabel = rev.label;
    r = await rota.calcularRotaDoPonto(ponto, dados.destino);
  } else {
    origemLabel = String(corpo.endereco_origem || '').trim().slice(0, 200);
    if (origemLabel.length < 5) {
      var e2 = new Error('Me passa o endereço de saída com rua, número e bairro, por favor.');
      e2.status = 400; e2.publica = true; throw e2;
    }
    r = await rota.calcularRota(origemLabel, dados.destino);
  }
  var preco = await srv.precoTabela(cliente, r.distance_km);
  dados.origem = origemLabel;
  dados.gps = {
    origem_lat: r.origem.lat, origem_lng: r.origem.lng,
    destino_lat: r.destino.lat, destino_lng: r.destino.lng,
    distance_km: r.distance_km, fonte: r.fonte,
    price_total: preco, cotado_em: new Date().toISOString()
  };
  await cliente.query(
    'update public.instagram_conversations' +
    ' set dados = $2::jsonb, updated_at = now() where id = $1',
    [row.id, JSON.stringify(dados)]);
  return {
    origem: origemLabel,
    destino: dados.destino,
    referencia: dados.referencia || null,
    distance_km: r.distance_km,
    price_total: preco,
    aproximado: true
  };
}

/* Confirmação: consome o token de forma atômica (dois toques /
   duas janelas = uma corrida só), confere a trava da Prefeitura e
   só então cria a corrida e avisa no direct. */
async function confirmar(cliente, row) {
  var dados = row.dados || {};
  if (!dados.gps || !dados.origem) {
    var e = new Error('Antes de confirmar, toca em "Usar minha localização" pra eu ver onde você está.');
    e.status = 400; e.publica = true; throw e;
  }
  var claim = await cliente.query(
    'update public.instagram_conversations' +
    ' set loc_token_used_at = now(), updated_at = now()' +
    ' where id = $1 and loc_token_used_at is null' +
    '   and loc_token_expires_at > now() returning id',
    [row.id]);
  if (!claim.rows.length) {
    var e2 = new Error('Este link já foi usado ou expirou. Volta no direct e escreve "link" que mando outro.');
    e2.status = 410; e2.publica = true; throw e2;
  }

  var autorizado = false;
  try {
    var qa = await cliente.query('select public.mototaxi_authorized() as ok');
    autorizado = !!(qa.rows[0] && qa.rows[0].ok);
  } catch (err) { autorizado = false; }

  if (!autorizado) {
    /* TRAVA: registra o interesse, não cria corrida paga. */
    await cliente.query(
      "update public.instagram_conversations" +
      " set estado = 'aguardando_autorizacao', updated_at = now()" +
      ' where id = $1', [row.id]);
    var texto = ig.msgAguardandoAutorizacao(dados);
    var envio = await srv.enviarDirect(row.igsid, texto);
    await srv.registrarMensagem(cliente, row.id, 'out', texto,
      envio.mid || null);
    return {
      confirmado: true, autorizado: false,
      mensagem: 'Pedido registrado! O mototáxi ainda aguarda a ' +
        'autorização da Prefeitura, então ainda não posso chamar um ' +
        'motorista. Te avisei no direct e uma pessoa da equipe pode ' +
        'te atender por lá. Pode fechar esta janela.'
    };
  }

  var r = {
    origem: { lat: dados.gps.origem_lat, lng: dados.gps.origem_lng },
    destino: { lat: dados.gps.destino_lat, lng: dados.gps.destino_lng },
    distance_km: dados.gps.distance_km, fonte: dados.gps.fonte
  };
  var criada;
  try {
    criada = await srv.criarCorridaComRota(cliente, dados, r, dados.origem);
  } catch (err) {
    /* Libera o token pra tentar de novo: nada foi criado. */
    await cliente.query(
      'update public.instagram_conversations' +
      ' set loc_token_used_at = null, updated_at = now() where id = $1',
      [row.id]);
    throw err;
  }
  await cliente.query(
    "update public.instagram_conversations" +
    " set estado = 'buscando', ride_id = $2," +
    "     last_notified_status = 'waiting_driver', updated_at = now()" +
    ' where id = $1', [row.id, criada.ride_id]);
  var texto2 = ig.mensagemStatus('waiting_driver');
  var envio2 = await srv.enviarDirect(row.igsid, texto2);
  await srv.registrarMensagem(cliente, row.id, 'out', texto2,
    envio2.mid || null);
  return {
    confirmado: true, autorizado: true,
    price_total: criada.price_total,
    mensagem: 'Pronto! Já estou procurando seu motorista. ' +
      'Pode fechar esta janela: te aviso no direct do Instagram ' +
      'assim que alguém aceitar, com nome e placa.'
  };
}

async function handler(req, res) {
  var ip = rota.ipDoPedido(req);
  if (!rota.rateLimitOk(ip, 30, 60 * 1000)) {
    return responder(res, 429, { ok: false,
      error: 'Muitas tentativas. Espera um minutinho e tenta de novo.' });
  }
  var cliente = srv.db();
  if (!cliente) {
    return responder(res, 503, { ok: false,
      error: 'Sistema indisponível agora. Volta no direct que a gente te ajuda.' });
  }
  try {
    if (req.method === 'GET') {
      var url = new URL(req.url, 'https://motoja.eaclique.com.br');
      var row = await conversaDoToken(cliente, url.searchParams.get('t'));
      if (!row) {
        return responder(res, 410, { ok: false,
          error: 'Este link expirou ou já foi usado. Volta no direct do @motojaapp e escreve "link" que mando outro.' });
      }
      return responder(res, 200, { ok: true, dados: dadosPublicos(row) });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return responder(res, 405, { ok: false, error: 'Método não permitido.' });
    }
    var corpo = await lerCorpo(req);
    var row2 = await conversaDoToken(cliente, corpo.t);
    if (!row2) {
      return responder(res, 410, { ok: false,
        error: 'Este link expirou ou já foi usado. Volta no direct do @motojaapp e escreve "link" que mando outro.' });
    }
    if (corpo.acao === 'cotar') {
      var cotacao = await cotar(cliente, row2, corpo);
      return responder(res, 200, { ok: true, cotacao: cotacao });
    }
    if (corpo.acao === 'confirmar') {
      var resultado = await confirmar(cliente, row2);
      return responder(res, 200, Object.assign({ ok: true }, resultado));
    }
    return responder(res, 400, { ok: false, error: 'Ação desconhecida.' });
  } catch (e) {
    if (e && e.publica) {
      return responder(res, e.status || 400, { ok: false, error: e.message });
    }
    /* Migration ainda não rodada (tabela/coluna não existe):
       sistema em ativação, não erro da cliente. */
    if (e && (e.code === '42P01' || e.code === '42703' ||
        /loc_token|instagram_conversations/.test(e.message || ''))) {
      return responder(res, 503, { ok: false,
        error: 'Estamos ativando este atendimento agora. Volta no direct do @motojaapp que uma pessoa te ajuda por lá.' });
    }
    console.error('instagram-localizacao:', e && e.message);
    return responder(res, 502, { ok: false,
      error: 'Não consegui completar agora. Tenta de novo em instantes ou volta no direct.' });
  }
}

handler.conversaDoToken = conversaDoToken;
handler.dadosPublicos = dadosPublicos;
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
