/* MotoJá — chip "Entre Rios de Minas MG" clicável (sem mudar o
   layout): pergunta se a pessoa quer levar o MotoJá pra cidade
   dela; se sim, formulário simples nome + telefone + cidade.
   Lead vai pra /api/expansao. Ninguém é contatado automaticamente. */
(function () {
  'use strict';

  var overlay = document.getElementById('expansaoOverlay');
  if (!overlay) return;
  var botoes = document.querySelectorAll('[data-mj-expansao]');
  if (!botoes.length) return;

  var passoPergunta = document.getElementById('expPassoPergunta');
  var passoForm = document.getElementById('expPassoForm');
  var passoObrigado = document.getElementById('expPassoObrigado');
  var form = document.getElementById('expForm');
  var erro = document.getElementById('expErro');
  var btnEnviar = document.getElementById('expEnviar');
  var ultimoFoco = null;

  function mostrar(passo) {
    [passoPergunta, passoForm, passoObrigado].forEach(function (el) {
      el.hidden = el !== passo;
    });
    var alvo = passo.querySelector('input, button');
    if (alvo) alvo.focus();
  }

  function abrir() {
    ultimoFoco = document.activeElement;
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    erro.textContent = '';
    mostrar(passoPergunta);
  }

  function fechar() {
    overlay.hidden = true;
    document.body.style.overflow = '';
    if (ultimoFoco && ultimoFoco.focus) ultimoFoco.focus();
  }

  botoes.forEach(function (b) { b.addEventListener('click', abrir); });
  overlay.querySelectorAll('[data-exp-fechar]').forEach(function (b) {
    b.addEventListener('click', fechar);
  });
  overlay.addEventListener('click', function (e) {
    if (e.target === overlay) fechar();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !overlay.hidden) fechar();
  });

  document.getElementById('expSim').addEventListener('click', function () {
    mostrar(passoForm);
  });
  document.getElementById('expNao').addEventListener('click', fechar);

  /* Máscara leve de telefone BR enquanto digita. */
  var tel = document.getElementById('expTelefone');
  tel.addEventListener('input', function () {
    var d = tel.value.replace(/\D/g, '').slice(0, 11);
    if (d.length > 6) {
      tel.value = '(' + d.slice(0, 2) + ') ' + d.slice(2, d.length - 4) +
        '-' + d.slice(d.length - 4);
    } else if (d.length > 2) {
      tel.value = '(' + d.slice(0, 2) + ') ' + d.slice(2);
    } else {
      tel.value = d;
    }
  });

  function telefoneOk(valor) {
    var d = valor.replace(/\D/g, '');
    if (d.length !== 10 && d.length !== 11) return false;
    var ddd = Number(d.slice(0, 2));
    if (!(ddd >= 11 && ddd <= 99)) return false;
    if (d.length === 11 && d.charAt(2) !== '9') return false;
    return true;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var nome = document.getElementById('expNome').value.trim();
    var cidade = document.getElementById('expCidade').value.trim();
    erro.textContent = '';
    if (nome.length < 2) {
      erro.textContent = 'Escreva seu nome pra gente saber com quem falar.';
      document.getElementById('expNome').focus();
      return;
    }
    if (!telefoneOk(tel.value)) {
      erro.textContent = 'Confira o telefone: DDD + número, ex.: (31) 99999-9999.';
      tel.focus();
      return;
    }
    if (cidade.length < 2) {
      erro.textContent = 'Escreva a cidade pra onde você quer levar o MotoJá.';
      document.getElementById('expCidade').focus();
      return;
    }
    btnEnviar.disabled = true;
    btnEnviar.textContent = 'Enviando…';
    fetch('/api/expansao', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nome: nome,
        telefone: tel.value,
        cidade: cidade,
        site: document.getElementById('expSite').value
      })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j.ok) {
          throw new Error(j.error || 'Não deu pra enviar agora. Tenta de novo em instantes.');
        }
        return j;
      });
    }).then(function () {
      form.reset();
      mostrar(passoObrigado);
    }).catch(function (err) {
      erro.textContent = err.message;
    }).finally(function () {
      btnEnviar.disabled = false;
      btnEnviar.textContent = 'Quero o MotoJá na minha cidade';
    });
  });
})();
