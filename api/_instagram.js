/* MotoJá — atendente de MOTOTÁXI pelo direct do Instagram (@motojaapp).
   Máquina de estados da conversa, humanizada e com o mínimo de dados:
   o cliente não tem cadastro, é identificado pelo canal (IGSID) e o
   servidor cria a corrida guest e aciona o dispatch que já existe.
   A resposta volta pelo mesmo direct.

   TRAVA LEGAL (não remover): mototáxi só roda com autorização da
   Prefeitura. Enquanto public.mototaxi_authorized() for false, o
   atendente NÃO cria corrida, NÃO chama motorista e NÃO promete
   preço fechado de corrida paga: ele coleta o trajeto, registra o
   interesse e oferece atendimento humano. A criação da corrida só
   acontece no ramo autorizado (deps.autorizado() === true).

   Só responde quem chamou: nada de DM em massa nem automação não
   oficial. "atendente"/"humano" transfere e pausa a automação. */
'use strict';

var ESTADOS = ['inicio', 'origem', 'destino', 'referencia', 'nome',
  'telefone', 'confirmacao', 'buscando', 'humano',
  'aguardando_autorizacao', 'encerrada'];

function normalizar(texto) {
  return String(texto || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').trim();
}

function querHumano(texto) {
  var t = normalizar(texto);
  return /(^|\b)(atendente|humano|pessoa de verdade|falar com alguem)(\b|$)/.test(t);
}
function querCancelar(texto) {
  var t = normalizar(texto);
  return /^(cancelar|cancela|desistir|desisto|nao quero mais)\b/.test(t);
}
function querReiniciar(texto) {
  var t = normalizar(texto);
  return /^(menu|reiniciar|recomecar|nova corrida|outra corrida|oi|ola|bom dia|boa tarde|boa noite)\b/.test(t);
}
function confirmou(texto) {
  var t = normalizar(texto);
  return /^(sim|s|confirmo|confirmar|pode|pode chamar|isso|certo|ok|fechado|manda|chama)\b/.test(t);
}
function negou(texto) {
  var t = normalizar(texto);
  return /^(nao|n|errado|corrigir|mudar)\b/.test(t);
}

/* Telefone BR: DDD + 8 ou 9 dígitos (aceita +55). Devolve só dígitos
   sem o 55, ou null. Mesmo critério de public.valid_br_phone. */
function telefoneValido(texto) {
  var d = String(texto || '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.slice(0, 2) === '55') d = d.slice(2);
  if (!/^[1-9][0-9](9\d{8}|\d{8})$/.test(d)) return null;
  return d;
}

function brl(v) {
  return 'R$ ' + Number(v).toFixed(2).replace('.', ',');
}

function saudacao() {
  return 'Oi! Aqui é o atendimento do MotoJá 🏍️\n' +
    'Posso te ajudar a chamar um mototáxi aqui em Entre Rios de Minas, ' +
    'sem cadastro e sem baixar aplicativo.\n\n' +
    'De onde você vai sair? Me passa rua, número e bairro ' +
    '(ex.: Rua Padre Vitor, 120, Centro).';
}

function msgHumano() {
  return 'Claro! Já chamei uma pessoa da nossa equipe pra te atender ' +
    'por aqui mesmo. Só um instante, tá? 🙏\n' +
    'Enquanto isso, se quiser, já deixa seu trajeto escrito aqui.';
}

function msgAguardandoAutorizacao(dados) {
  return 'Anotei seu trajeto: de ' + dados.origem + ' para ' + dados.destino + '.\n\n' +
    'Preciso ser bem honesto com você: o mototáxi do MotoJá ainda está ' +
    'aguardando a autorização da Prefeitura pra rodar com passageiro, ' +
    'então eu ainda não posso chamar um motorista nem fechar a corrida.\n\n' +
    'Seu pedido ficou registrado aqui e uma pessoa da equipe pode te ' +
    'atender por este direct. Quer que eu chame um atendente? ' +
    'É só escrever "atendente".';
}

function msgConfirmacao(dados, cotacao) {
  var linhas = [
    'Confere comigo, por favor:',
    '📍 Saída: ' + dados.origem,
    '🏁 Destino: ' + dados.destino
  ];
  if (dados.referencia) linhas.push('👀 Referência: ' + dados.referencia);
  linhas.push('👤 ' + dados.nome + ' · 📱 ' + dados.telefone);
  linhas.push('💰 Valor pela tabela: ' + brl(cotacao.price_total) +
    ' (' + Number(cotacao.distance_km).toFixed(1).replace('.', ',') + ' km)');
  linhas.push('Pagamento combinado na confirmação, por Pix ou cartão.');
  linhas.push('');
  linhas.push('Posso chamar o motorista? Responde "sim" pra confirmar ' +
    'ou "corrigir" pra mudar alguma coisa.');
  return linhas.join('\n');
}

/* Status da corrida -> texto pro direct. motorista: {nome, placa}. */
function mensagemStatus(status, motorista) {
  var m = motorista || {};
  switch (status) {
    case 'requested':
    case 'waiting_driver':
      return 'Pronto! Já estou procurando um motorista pra você 🔎\n' +
        'Assim que alguém aceitar, te aviso aqui com nome e placa.';
    case 'accepted':
      return 'Motorista a caminho! 🏍️\n' +
        (m.nome ? 'Quem vem: ' + m.nome + '\n' : '') +
        (m.placa ? 'Placa da moto: ' + m.placa + '\n' : '') +
        'Fica no ponto combinado, por favor. Qualquer coisa, escreve aqui.';
    case 'on_way':
      return 'Seu motorista já está a caminho do seu ponto de saída. 🏍️';
    case 'in_progress':
      return 'Corrida em andamento. Boa viagem! 🏍️';
    case 'completed':
      return 'Corrida concluída. Obrigado por andar com o MotoJá! 🙏\n' +
        'Se precisar de outra, é só chamar aqui.';
    case 'cancelled':
      return 'Sua corrida foi cancelada. Se quiser chamar outra, ' +
        'é só escrever "nova corrida".';
    default:
      return null;
  }
}

function novaConversa() {
  return { estado: 'inicio', dados: {}, humano: false, ride_id: null };
}

/* Processa UMA mensagem recebida.
   conv: {estado, dados, humano, ride_id}
   deps: {
     cotar(origem, destino) -> {price_total, distance_km, ...} (throw = endereço não localizado)
     autorizado() -> boolean (mototaxi_authorized no banco)
     criarCorrida(dados, cotacao) -> {ride_id, price_total, tracking_token}
     cancelarCorrida(ride_id) -> void (opcional)
   }
   Devolve {conv, respostas: [textos]}. Não envia nada: quem envia é
   o webhook, pelo canal oficial. */
async function processarMensagem(conv, texto, deps) {
  conv = conv || novaConversa();
  conv.dados = conv.dados || {};
  var bruto = String(texto || '').trim().slice(0, 1000);
  var respostas = [];

  /* Humano atendendo: automação pausada, silêncio (a pessoa responde
     pelo direct/painel). Só o painel retoma a automação. */
  if (conv.humano || conv.estado === 'humano') {
    return { conv: conv, respostas: [] };
  }

  if (querHumano(bruto)) {
    conv.estado = 'humano';
    conv.humano = true;
    respostas.push(msgHumano());
    return { conv: conv, respostas: respostas };
  }

  if (querCancelar(bruto)) {
    if (conv.ride_id && deps && deps.cancelarCorrida) {
      try { await deps.cancelarCorrida(conv.ride_id); } catch (e) { /* segue */ }
      respostas.push('Corrida cancelada, sem custo. Se precisar de novo, é só chamar aqui. 🙏');
    } else {
      respostas.push('Tudo bem, cancelei por aqui. Quando quiser chamar um mototáxi, é só mandar um "oi". 🙏');
    }
    conv.estado = 'encerrada';
    conv.ride_id = null;
    conv.dados = {};
    return { conv: conv, respostas: respostas };
  }

  /* Corrida já criada: status volta pelo direct (webhook/cron), aqui
     só acolhe e orienta. */
  if (conv.estado === 'buscando' && conv.ride_id) {
    respostas.push('Sua corrida já está registrada e eu te aviso aqui ' +
      'assim que o motorista aceitar. Se quiser cancelar, escreve "cancelar". ' +
      'Pra falar com uma pessoa, escreve "atendente".');
    return { conv: conv, respostas: respostas };
  }

  if (conv.estado === 'inicio' || conv.estado === 'encerrada' ||
      conv.estado === 'aguardando_autorizacao' || querReiniciar(bruto) &&
      ['origem', 'destino', 'referencia', 'nome', 'telefone', 'confirmacao']
        .indexOf(conv.estado) === -1) {
    conv.estado = 'origem';
    conv.dados = {};
    conv.ride_id = null;
    respostas.push(saudacao());
    return { conv: conv, respostas: respostas };
  }

  switch (conv.estado) {
    case 'origem':
      if (bruto.length < 5) {
        respostas.push('Me passa o endereço de saída um pouquinho mais completo? Rua, número e bairro, por favor.');
        break;
      }
      conv.dados.origem = bruto.slice(0, 200);
      conv.estado = 'destino';
      respostas.push('Anotado! E pra onde você vai? Rua, número e bairro do destino, por favor.');
      break;

    case 'destino':
      if (bruto.length < 5) {
        respostas.push('Me passa o destino um pouquinho mais completo? Rua, número e bairro, por favor.');
        break;
      }
      if (normalizar(bruto) === normalizar(conv.dados.origem)) {
        respostas.push('O destino ficou igual à saída. Pra onde você vai mesmo?');
        break;
      }
      conv.dados.destino = bruto.slice(0, 200);
      conv.estado = 'referencia';
      respostas.push('Tem algum ponto de referência pra saída? ' +
        'Cor da casa/prédio, número bem visível, comércio do lado… ' +
        'Isso ajuda demais o motorista a te achar. ' +
        'Se não tiver, escreve "não tem".');
      break;

    case 'referencia':
      conv.dados.referencia = /^(nao tem|não tem|sem|nenhum|pular)$/i.test(normalizar(bruto))
        ? null : bruto.slice(0, 200);
      conv.estado = 'nome';
      respostas.push('Perfeito. Qual é o seu nome, pra eu passar pro motorista?');
      break;

    case 'nome':
      if (bruto.length < 2) {
        respostas.push('Como posso te chamar? Me passa seu nome, por favor.');
        break;
      }
      conv.dados.nome = bruto.slice(0, 80);
      conv.estado = 'telefone';
      respostas.push('Prazer, ' + conv.dados.nome.split(' ')[0] + '! ' +
        'Me passa seu telefone com DDD, por favor? ' +
        'É só pro motorista te encontrar se precisar.');
      break;

    case 'telefone': {
      var tel = telefoneValido(bruto);
      if (!tel) {
        respostas.push('Esse telefone não conferiu. Me passa com DDD, ' +
          'tipo 31 99999-8888, por favor?');
        break;
      }
      conv.dados.telefone = tel;
      var cotacao;
      try {
        cotacao = await deps.cotar(conv.dados.origem, conv.dados.destino);
      } catch (e) {
        conv.estado = 'origem';
        respostas.push('Não consegui localizar esse trajeto aqui em ' +
          'Entre Rios de Minas. Vamos tentar de novo: de onde você ' +
          'vai sair? Rua, número e bairro, por favor.');
        break;
      }
      conv.dados.cotacao = {
        price_total: Number(cotacao.price_total),
        distance_km: Number(cotacao.distance_km)
      };
      conv.estado = 'confirmacao';
      respostas.push(msgConfirmacao(conv.dados, conv.dados.cotacao));
      break;
    }

    case 'confirmacao':
      if (negou(bruto)) {
        conv.estado = 'origem';
        conv.dados = {};
        respostas.push('Sem problema, vamos corrigir. De onde você vai sair? Rua, número e bairro.');
        break;
      }
      if (!confirmou(bruto)) {
        respostas.push('Posso chamar o motorista por ' +
          brl(conv.dados.cotacao.price_total) + '? Responde "sim" pra ' +
          'confirmar ou "corrigir" pra mudar.');
        break;
      }
      /* TRAVA: sem autorização da Prefeitura, não cria corrida. */
      var autorizado = false;
      try { autorizado = !!(await deps.autorizado()); } catch (e) { autorizado = false; }
      if (!autorizado) {
        conv.estado = 'aguardando_autorizacao';
        respostas.push(msgAguardandoAutorizacao(conv.dados));
        break;
      }
      try {
        var criada = await deps.criarCorrida(conv.dados, conv.dados.cotacao);
        conv.ride_id = criada.ride_id;
        conv.estado = 'buscando';
        respostas.push(mensagemStatus('waiting_driver'));
      } catch (e) {
        respostas.push('Não consegui registrar a corrida agora. ' +
          'Escreve "atendente" que uma pessoa te ajuda por aqui, tá?');
        conv.estado = 'humano';
        conv.humano = true;
      }
      break;

    default:
      conv.estado = 'origem';
      conv.dados = {};
      respostas.push(saudacao());
  }

  return { conv: conv, respostas: respostas };
}

module.exports = {
  ESTADOS: ESTADOS,
  normalizar: normalizar,
  querHumano: querHumano,
  querCancelar: querCancelar,
  telefoneValido: telefoneValido,
  brl: brl,
  saudacao: saudacao,
  msgConfirmacao: msgConfirmacao,
  msgAguardandoAutorizacao: msgAguardandoAutorizacao,
  mensagemStatus: mensagemStatus,
  novaConversa: novaConversa,
  processarMensagem: processarMensagem
};
