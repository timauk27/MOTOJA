/* MotoJá — janela do link de localização (Instagram @motojaapp).
   Captura o GPS com consentimento, mostra saída/destino/valor
   aproximado e confirma. O token fica só na memória desta aba:
   sai da barra de endereço na abertura e nunca vai pro
   armazenamento do aparelho. Preço e corrida nascem no servidor. */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var token = params.get('t') || '';
  if (token && history.replaceState) {
    history.replaceState(null, '', location.pathname);
  }

  function $(id) { return document.getElementById(id); }
  var erroEl = $('ccErro'), infoEl = $('ccInfo');

  function mostrarErro(msg) {
    erroEl.textContent = msg;
    erroEl.hidden = false;
    infoEl.hidden = true;
  }
  function mostrarInfo(msg) {
    infoEl.textContent = msg;
    infoEl.hidden = false;
    erroEl.hidden = true;
  }
  function limparAvisos() { erroEl.hidden = true; infoEl.hidden = true; }

  function passo(n) {
    document.querySelectorAll('#ccPassos li').forEach(function (li) {
      var p = Number(li.getAttribute('data-passo'));
      li.className = p < n ? 'feito' : (p === n ? 'ativo' : '');
    });
  }

  function brl(v) {
    return 'R$ ' + Number(v).toFixed(2).replace('.', ',');
  }

  async function api(metodo, corpo) {
    var url = '/api/instagram-localizacao' +
      (metodo === 'GET' ? '?t=' + encodeURIComponent(token) : '');
    var r = await fetch(url, {
      method: metodo,
      headers: { 'Content-Type': 'application/json' },
      body: metodo === 'GET' ? undefined
        : JSON.stringify(Object.assign({ t: token }, corpo || {}))
    });
    var dados = await r.json().catch(function () { return null; });
    if (!r.ok || !dados || !dados.ok) {
      throw new Error((dados && dados.error) ||
        'Não consegui completar agora. Tenta de novo em instantes.');
    }
    return dados;
  }

  function mostrarCotacao(c) {
    limparAvisos();
    $('ccOrigem').textContent = c.origem;
    $('ccDestino2').textContent = c.destino;
    $('ccReferencia').textContent = c.referencia
      ? 'Referência: ' + c.referencia : '';
    $('ccDistancia').textContent =
      Number(c.distance_km).toFixed(1).replace('.', ',') + ' km aprox.';
    $('ccValor').textContent = brl(c.price_total);
    $('ccEtapaGps').hidden = true;
    $('ccEtapaConfirma').hidden = false;
    passo(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function cotar(corpo, botao, textoOriginal) {
    limparAvisos();
    botao.disabled = true;
    botao.textContent = 'Calculando…';
    try {
      var r = await api('POST', Object.assign({ acao: 'cotar' }, corpo));
      mostrarCotacao(r.cotacao);
    } catch (e) {
      mostrarErro(e.message);
    } finally {
      botao.disabled = false;
      botao.textContent = textoOriginal;
    }
  }

  $('ccUsarGps').addEventListener('click', function () {
    var botao = this;
    limparAvisos();
    if (!navigator.geolocation) {
      mostrarErro('Seu aparelho não liberou a localização aqui. ' +
        'Digita o endereço de saída logo abaixo, por favor.');
      $('ccManual').hidden = false;
      return;
    }
    botao.disabled = true;
    botao.textContent = 'Localizando você…';
    navigator.geolocation.getCurrentPosition(function (pos) {
      cotar({ lat: pos.coords.latitude, lng: pos.coords.longitude },
        botao, '📍 Usar minha localização');
    }, function () {
      botao.disabled = false;
      botao.textContent = '📍 Usar minha localização';
      mostrarErro('Não consegui pegar sua localização. Confere se a ' +
        'permissão está liberada ou digita o endereço de saída abaixo.');
      $('ccManual').hidden = false;
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  $('ccMostrarManual').addEventListener('click', function () {
    $('ccManual').hidden = false;
    $('ccEndereco').focus();
  });

  $('ccCotarManual').addEventListener('click', function () {
    var endereco = $('ccEndereco').value.trim();
    if (endereco.length < 5) {
      mostrarErro('Me passa o endereço de saída com rua, número e bairro, por favor.');
      return;
    }
    cotar({ endereco_origem: endereco }, this, 'Ver valor aproximado');
  });

  $('ccCorrigir').addEventListener('click', function () {
    limparAvisos();
    $('ccEtapaConfirma').hidden = true;
    $('ccEtapaGps').hidden = false;
    passo(1);
  });

  $('ccConfirmar').addEventListener('click', async function () {
    var botao = this;
    limparAvisos();
    botao.disabled = true;
    botao.textContent = 'Chamando seu motorista…';
    try {
      var r = await api('POST', { acao: 'confirmar' });
      $('ccEtapaConfirma').hidden = true;
      $('ccEtapaFim').hidden = false;
      $('ccFimTitulo').textContent = r.autorizado
        ? 'Procurando seu motorista! 🏍️' : 'Pedido registrado!';
      $('ccFimTexto').textContent = r.mensagem;
      passo(3);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      mostrarErro(e.message);
      botao.disabled = false;
      botao.textContent = 'Confirmar e chamar motorista';
    }
  });

  (async function iniciar() {
    if (!token) {
      mostrarErro('Este link veio incompleto. Volta no direct do ' +
        '@motojaapp e escreve "link" que mando outro.');
      $('ccUsarGps').disabled = true;
      return;
    }
    try {
      var r = await api('GET');
      $('ccDestino').textContent = r.dados.destino || '—';
      if (r.dados.nome) {
        $('ccSaudacao').textContent = 'Oi, ' + r.dados.nome + '! ' +
          'Um toque e a gente confirma seu ponto de saída pelo GPS — ' +
          'sem digitar endereço.';
      }
    } catch (e) {
      mostrarErro(e.message);
      $('ccUsarGps').disabled = true;
      $('ccMostrarManual').disabled = true;
    }
  })();
})();
