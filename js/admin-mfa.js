/* Segurança / MFA do admin (2026-12-14): TOTP do Supabase Auth
   (auth.mfa.enroll/challenge/verify/listFactors/unenroll e
   getAuthenticatorAssuranceLevel). Cada admin gerencia só o fator
   da própria conta — total ou limitado, sem depender de cargo.
   QR code e chave secreta vivem só nesta tela, em memória: nunca
   vão para localStorage, console, URL ou log, e são apagados da
   tela ao confirmar, cancelar ou sair do fluxo. */
(async function () {
  'use strict';
  var s = await MJ.guardAdmin(); /* sem área: MFA é da própria conta */
  if (!s) return;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });

  var aalEstado = document.getElementById('aalEstado');
  var aalDetalhe = document.getElementById('aalDetalhe');
  var listaBox = document.getElementById('listaFatores');
  var nomeInput = document.getElementById('nomeFator');
  var btnNovo = document.getElementById('btnNovoFator');
  var enrollBox = document.getElementById('enrollBox');
  var enrollTitulo = document.getElementById('enrollTitulo');
  var qrBox = document.getElementById('qrBox');
  var qrImg = document.getElementById('qrImg');
  var segredoTexto = document.getElementById('segredoTexto');
  var codigoInput = document.getElementById('codigoMfa');
  var btnConfirmar = document.getElementById('btnConfirmarCodigo');
  var btnCancelar = document.getElementById('btnCancelarEnroll');
  var statusBox = document.getElementById('mfaStatus');

  var fatores = [];
  /* Fluxo aberto: { factorId, modo: 'enroll' | 'sessao' }. */
  var pendente = null;
  var ocupado = false;

  function status(msg) { statusBox.textContent = msg || ''; }
  function mfa() {
    var c = MJ.sb();
    return c && c.auth && c.auth.mfa ? c.auth.mfa : null;
  }
  function travado(v) {
    ocupado = v;
    btnNovo.disabled = v;
    btnConfirmar.disabled = v;
    btnCancelar.disabled = v;
  }

  /* Apaga QR/chave da tela e fecha o fluxo. O segredo não fica
     guardado em variável depois disso. */
  function fecharFluxo() {
    pendente = null;
    qrImg.removeAttribute('src');
    segredoTexto.textContent = '';
    codigoInput.value = '';
    enrollBox.hidden = true;
    qrBox.hidden = false;
  }

  function rotuloAal(nivel) {
    if (nivel === 'aal2') return 'AAL2 (reforçada, com código do autenticador)';
    if (nivel === 'aal1') return 'AAL1 (comum, só senha/login)';
    return nivel || 'desconhecido';
  }

  function renderAal(dados) {
    if (!dados) {
      aalEstado.textContent = 'Não foi possível conferir o nível da sessão.';
      aalDetalhe.textContent = 'Recarregue a página. Se continuar, confira se o MFA está habilitado no Supabase Auth do projeto.';
      return;
    }
    var atual = dados.currentLevel;
    var proximo = dados.nextLevel;
    aalEstado.textContent = 'Sessão atual: ' + rotuloAal(atual);
    if (atual === 'aal2') {
      aalDetalhe.textContent = 'O código do autenticador já foi confirmado nesta sessão.';
    } else if (proximo === 'aal2') {
      aalDetalhe.textContent = 'Você tem fator ativo, mas esta sessão ainda não confirmou o código. '
        + 'Use “Confirmar código nesta sessão” no fator abaixo para reforçar a sessão (AAL2).';
    } else {
      aalDetalhe.textContent = 'Nenhum fator ativo ainda: cadastre um autenticador abaixo para '
        + 'proteger a conta além da senha.';
    }
  }

  function renderFatores() {
    if (!fatores.length) {
      listaBox.innerHTML = '<div class="gm-vazio">Nenhum fator cadastrado ainda. '
        + 'Gere o QR code abaixo para ativar a verificação em duas etapas.</div>';
      return;
    }
    listaBox.innerHTML = '<div class="gm-lista">' + fatores.map(function (f) {
      var ativo = f.status === 'verified';
      var nome = f.friendly_name || 'Autenticador sem nome';
      var tipo = f.factor_type === 'totp' ? 'Aplicativo autenticador (TOTP)' : (f.factor_type || 'Fator');
      return '<div class="gm-row">'
        + '<span class="gm-row-main"><strong>' + MJ.esc(nome) + '</strong>'
        + '<span class="gm-row-sub">' + MJ.esc(tipo)
        + (f.created_at ? ' · criado ' + MJ.esc(MJ.when(f.created_at)) : '')
        + '</span></span>'
        + '<span class="gm-badge ' + (ativo ? 'gm-badge-aprovado' : 'gm-badge-incompleto') + '">'
        + (ativo ? 'Ativo' : 'Pendente') + '</span>'
        + (ativo
            ? '<button class="btn btn-line btn-sm" type="button" data-sessao="'
              + MJ.esc(f.id) + '">Confirmar código nesta sessão</button>'
            : '')
        + '<button class="btn btn-line btn-sm" type="button" data-remover="'
        + MJ.esc(f.id) + '">Remover</button>'
        + '</div>';
    }).join('') + '</div>';
  }

  async function carregar() {
    var api = mfa();
    if (!api) {
      aalEstado.textContent = 'Conexão com o banco não carregou.';
      listaBox.innerHTML = '<div class="gm-vazio">Recarregue a página para tentar de novo.</div>';
      return;
    }
    var rFatores = await api.listFactors();
    if (rFatores.error) {
      MJ.toast('Não foi possível listar os fatores: ' + MJ.errMsg(rFatores.error));
      fatores = [];
    } else {
      var dados = rFatores.data || {};
      fatores = dados.all || dados.totp || [];
    }
    renderFatores();
    var rAal = await api.getAuthenticatorAssuranceLevel();
    renderAal(rAal.error ? null : rAal.data);
  }

  /* Abre a confirmação de código para um fator já ativo (step-up
     da sessão para AAL2). Sem QR nem chave: só o código. */
  function abrirConfirmacaoSessao(fator) {
    fecharFluxo();
    pendente = { factorId: fator.id, modo: 'sessao' };
    enrollTitulo.textContent = 'Confirmar código de “'
      + (fator.friendly_name || 'autenticador') + '” nesta sessão';
    qrBox.hidden = true;
    enrollBox.hidden = false;
    status('Digite o código atual do aplicativo autenticador.');
    codigoInput.focus();
  }

  async function gerarQr() {
    if (ocupado) return;
    var api = mfa();
    if (!api) { MJ.toast('Conexão com o banco não carregou. Recarregue a página.'); return; }
    var nome = nomeInput.value.trim() || 'Autenticador MotoJá';
    travado(true);
    status('Gerando o fator…');
    var r = await api.enroll({ factorType: 'totp', friendlyName: nome });
    travado(false);
    if (r.error || !r.data || !r.data.totp) {
      status('');
      MJ.toast('Não foi possível gerar o QR code: ' + MJ.errMsg(r.error,
        'confira se o MFA/TOTP está habilitado no Supabase Auth.'));
      return;
    }
    fecharFluxo();
    pendente = { factorId: r.data.id, modo: 'enroll' };
    enrollTitulo.textContent = 'Escaneie e confirme';
    /* QR só entra na tela se for imagem embutida (data:) vinda do
       Supabase; qualquer outro formato é descartado. A chave vai
       por textContent, nunca por innerHTML. */
    var qr = r.data.totp.qr_code || '';
    if (/^data:image\/(svg\+xml|png);/.test(qr)) qrImg.src = qr;
    else qrImg.removeAttribute('src');
    segredoTexto.textContent = r.data.totp.secret || '';
    enrollBox.hidden = false;
    status('QR code gerado. Escaneie com o aplicativo e digite o código de 6 dígitos para ativar. '
      + 'Se fechar sem confirmar, o fator fica pendente e pode ser removido na lista.');
    codigoInput.focus();
    carregar();
  }

  async function confirmarCodigo() {
    if (ocupado || !pendente) return;
    var api = mfa();
    if (!api) { MJ.toast('Conexão com o banco não carregou. Recarregue a página.'); return; }
    var codigo = codigoInput.value.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(codigo)) {
      MJ.toast('Digite o código de 6 dígitos do aplicativo autenticador.');
      codigoInput.focus();
      return;
    }
    travado(true);
    status('Conferindo o código…');
    var desafio = await api.challenge({ factorId: pendente.factorId });
    if (desafio.error || !desafio.data) {
      travado(false);
      status('');
      MJ.toast('Não foi possível iniciar a conferência: ' + MJ.errMsg(desafio.error));
      return;
    }
    var r = await api.verify({
      factorId: pendente.factorId,
      challengeId: desafio.data.id,
      code: codigo
    });
    travado(false);
    if (r.error) {
      status('Código não aceito. Confira o relógio do celular e digite o código atual (ele muda a cada 30 segundos).');
      MJ.toast('Código não aceito: ' + MJ.errMsg(r.error));
      codigoInput.select();
      return;
    }
    var eraEnroll = pendente.modo === 'enroll';
    fecharFluxo(); /* apaga QR e chave da tela */
    status(eraEnroll
      ? 'Autenticador ativado. A partir de agora sua conta tem verificação em duas etapas.'
      : 'Código confirmado: esta sessão está reforçada (AAL2).');
    MJ.toast(eraEnroll ? 'MFA ativado na sua conta.' : 'Sessão reforçada (AAL2).');
    carregar();
  }

  async function cancelarFluxo() {
    if (ocupado || !pendente) { fecharFluxo(); return; }
    var api = mfa();
    /* Cancelar um enroll remove o fator pendente para não deixar
       lixo na lista; cancelar step-up só fecha a caixa. */
    if (pendente.modo === 'enroll' && api) {
      travado(true);
      var r = await api.unenroll({ factorId: pendente.factorId });
      travado(false);
      if (r.error) {
        MJ.toast('Não foi possível remover o fator pendente: ' + MJ.errMsg(r.error)
          + ' Ele continua na lista como pendente e pode ser removido por lá.');
      }
    }
    fecharFluxo();
    status('Fluxo cancelado. QR code e chave foram apagados desta tela.');
    carregar();
  }

  async function removerFator(fator) {
    if (ocupado) return;
    var api = mfa();
    if (!api) { MJ.toast('Conexão com o banco não carregou. Recarregue a página.'); return; }
    var nome = fator.friendly_name || 'autenticador sem nome';
    var ativos = fatores.filter(function (f) { return f.status === 'verified'; }).length;
    var aviso = 'Remover o fator “' + nome + '”?';
    if (fator.status === 'verified' && ativos <= 1) {
      aviso += '\n\nÉ o ÚNICO fator ativo: sua conta volta a entrar só com senha, '
        + 'sem a verificação em duas etapas.';
    } else if (fator.status !== 'verified') {
      aviso += '\n\nEle está pendente (nunca foi confirmado), então não protege a conta hoje.';
    }
    aviso += '\n\nO código desse autenticador deixa de valer na hora.';
    if (!confirm(aviso)) return;
    travado(true);
    var r = await api.unenroll({ factorId: fator.id });
    travado(false);
    if (r.error) {
      MJ.toast('Não foi possível remover: ' + MJ.errMsg(r.error));
      return;
    }
    if (pendente && pendente.factorId === fator.id) fecharFluxo();
    status('Fator “' + nome + '” removido.');
    MJ.toast('Fator removido.');
    carregar();
  }

  btnNovo.addEventListener('click', gerarQr);
  btnConfirmar.addEventListener('click', confirmarCodigo);
  btnCancelar.addEventListener('click', cancelarFluxo);
  codigoInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); confirmarCodigo(); }
  });
  listaBox.addEventListener('click', function (e) {
    var btnSessao = e.target.closest('[data-sessao]');
    var btnRemover = e.target.closest('[data-remover]');
    var id = btnSessao ? btnSessao.dataset.sessao
      : btnRemover ? btnRemover.dataset.remover : null;
    if (!id) return;
    var fator = fatores.filter(function (f) { return f.id === id; })[0];
    if (!fator) return;
    if (btnSessao) abrirConfirmacaoSessao(fator);
    else removerFator(fator);
  });

  carregar();
})();
