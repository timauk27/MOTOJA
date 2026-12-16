/* Cadastro de motorista — barreira estilo iFood (caminho 1).
   Incompleto NÃO entra na fila de aprovação: a tela lista exatamente
   o que falta e volta na hora. Telefone é confirmado por código SMS
   de 6 dígitos (Supabase Auth + Twilio) antes de gravar o cadastro.
   Quando o número oficial existir, código e boas-vindas migram para
   o WhatsApp oficial da Meta. O servidor repete a conferência na
   migration-gestao-motoristas-2026-12-14.sql. */
(function () {
  var MAX_DOC = 8 * 1024 * 1024;
  var TIPOS_DOC = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  function $(id) { return document.getElementById(id); }
  function val(id) { return $(id).value.trim(); }
  function ext(file) { var m = /\.([a-z0-9]+)$/i.exec(file.name || ''); return m ? m[1].toLowerCase() : 'jpg'; }

  /* Máscaras: telefone, CPF e placa enquanto digita. */
  function mascara(id, fn) {
    $(id).addEventListener('input', function () { this.value = fn(this.value); });
  }
  mascara('mTel', function (v) {
    var d = v.replace(/\D/g, '').slice(0, 11);
    if (d.length > 6) return '(' + d.slice(0, 2) + ') ' + d.slice(2, d.length > 10 ? 7 : 6) + '-' + d.slice(d.length > 10 ? 7 : 6);
    if (d.length > 2) return '(' + d.slice(0, 2) + ') ' + d.slice(2);
    return d;
  });
  mascara('mCpf', function (v) {
    var d = v.replace(/\D/g, '').slice(0, 11);
    return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  });
  mascara('mPlaca', function (v) {
    var p = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 7);
    return p.length > 3 ? p.slice(0, 3) + '-' + p.slice(3) : p;
  });
  mascara('otpCodigo', function (v) { return v.replace(/\D/g, '').slice(0, 6); });

  function arquivo(id) { var i = $(id); return i.files && i.files[0]; }
  function erroArquivo(id, rotulo, obrigatorio) {
    var f = arquivo(id);
    if (!f) return obrigatorio ? rotulo : null;
    if (f.size > MAX_DOC) return rotulo + ' menor que 8 MB';
    if (TIPOS_DOC.indexOf(f.type) === -1) return rotulo + ' em JPG, PNG, WebP ou PDF';
    return null;
  }

  /* Lista completa do que falta — mesma régua do admin (MJ.driverMissing
     cobre o registro gravado; aqui é o formulário antes de gravar). */
  function faltando() {
    var falta = [];
    var modo = val('mServico');
    if (!modo) falta.push('modalidade: entregador, mototaxista ou os dois');
    if (val('mNome').split(/\s+/).filter(Boolean).length < 2) falta.push('nome completo');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val('mEmail'))) falta.push('e-mail válido');
    if ($('mSenha').value.length < 8) falta.push('senha com pelo menos 8 caracteres');
    var idade = MJ.anosDesde(val('mNasc'));
    if (idade === null) falta.push('data de nascimento');
    else if (idade < 21) falta.push('21 anos completos (você tem ' + idade + ')');
    if (!MJ.telefoneValido(val('mTel'))) falta.push('telefone/WhatsApp válido com DDD');
    if (!MJ.cpfValido(val('mCpf'))) falta.push('CPF válido');
    if (!MJ.cnhValida(val('mCnh'))) falta.push('número da CNH válido');
    var cat = val('mCat');
    if (cat !== 'A' && cat !== 'AB') falta.push('CNH categoria A');
    var anosA = MJ.anosDesde(val('mCnhDesde'));
    if (anosA === null) falta.push('data em que tirou a categoria A');
    else if (anosA < 2) falta.push('CNH categoria A há pelo menos 2 anos');
    if (!$('mEar').checked) falta.push('EAR na CNH (marque a caixinha)');
    var curso = val('mCurso');
    if (!curso || curso === 'nao') falta.push('curso especializado concluído');
    else if (modo === 'entregador' && curso === 'mototaxi') falta.push('curso de motofrete (você escolheu entregador)');
    else if (modo === 'mototaxi' && curso === 'motofrete') falta.push('curso de mototáxi (você escolheu mototaxista)');
    else if (modo === 'ambos' && curso !== 'ambos') falta.push('cursos de motofrete e mototáxi (você escolheu os dois)');
    if (!MJ.placaValida(val('mPlaca'))) falta.push('placa válida (ABC-1234 ou ABC1D23)');
    if (!$('mAluguel').checked) falta.push('moto categoria aluguel com inspeção em dia (marque a caixinha)');
    if (!$('mColete').checked) falta.push('colete refletivo (marque a caixinha)');
    if (!val('mModelo')) falta.push('modelo da moto');
    if (!val('mCor')) falta.push('cor da moto');
    var ano = parseInt(val('mAno'), 10);
    if (!(ano >= 1990 && ano <= new Date().getFullYear() + 1)) falta.push('ano da moto válido');
    [['mFoto', 'foto do rosto', true], ['mCnhFile', 'foto da CNH', true],
     ['mCursoFile', 'comprovante do curso especializado', true],
     ['mMotoFile', 'documento da moto (CRLV)', true],
     ['mInspFile', 'comprovante de inspeção/Detran', false]
    ].forEach(function (c) {
      var e = erroArquivo(c[0], c[1], c[2]);
      if (e) falta.push(e);
    });
    if (!$('aceito').checked) falta.push('aceite dos Termos e da Privacidade (LGPD)');
    return falta;
  }
  function mostrarFalta(falta) {
    var box = $('cadErros');
    box.hidden = false;
    box.innerHTML = '<strong>Ainda falta para entrar na fila de aprovação:</strong><ul>'
      + falta.map(function (f) { return '<li>' + MJ.esc(f) + '</li>'; }).join('') + '</ul>';
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* Cadastro em etapas + rascunho local seguro. O rascunho guarda só
     dados de contato/escolha neste aparelho por 7 dias. Senha,
     documentos, CPF, número/data da CNH e nascimento nunca são salvos. */
  var DRAFT_KEY = 'mj_driver_signup_draft_v1';
  var DRAFT_FIELDS = ['mServico', 'mNome', 'mEmail', 'mTel', 'mCat',
    'mCurso', 'mPlaca', 'mModelo', 'mCor', 'mAno'];
  var DRAFT_CHECKS = ['mEar', 'mAluguel', 'mColete'];
  var STEP_NAMES = ['Seus dados', 'CNH, curso e moto', 'Documentos',
    'Confirmar e enviar'];
  var currentStep = 1;

  function stepMissing(step) {
    var keys = {
      1: ['modalidade', 'nome completo', 'e-mail', 'senha',
        'data de nascimento', '21 anos', 'telefone'],
      2: ['CPF', 'CNH', 'EAR', 'curso', 'placa', 'moto categoria',
        'colete', 'modelo', 'cor da moto', 'ano da moto'],
      3: ['foto do rosto', 'foto da CNH', 'comprovante', 'documento da moto'],
      4: ['aceite']
    }[step] || [];
    return faltando().filter(function (f) {
      return keys.some(function (k) { return f.indexOf(k) !== -1; });
    });
  }
  function saveDraft() {
    try {
      var data = { saved_at: Date.now(), step: currentStep, fields: {}, checks: {} };
      DRAFT_FIELDS.forEach(function (id) { data.fields[id] = $(id).value; });
      DRAFT_CHECKS.forEach(function (id) { data.checks[id] = !!$(id).checked; });
      localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    } catch (e) { /* aparelho sem armazenamento: cadastro segue normal */ }
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }
  function restoreDraft() {
    try {
      var raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (!data || !data.saved_at
          || Date.now() - data.saved_at > 7 * 24 * 3600 * 1000) {
        clearDraft(); return;
      }
      DRAFT_FIELDS.forEach(function (id) {
        if (data.fields && typeof data.fields[id] === 'string') {
          $(id).value = data.fields[id];
          $(id).dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      DRAFT_CHECKS.forEach(function (id) {
        if (data.checks) $(id).checked = !!data.checks[id];
      });
      if (data.step >= 1 && data.step <= 4) currentStep = data.step;
      $('draftStatus').firstChild.textContent =
        'Rascunho recuperado neste aparelho. Senha, documentos, CPF, CNH e nascimento precisam ser preenchidos de novo. ';
    } catch (e) { clearDraft(); }
  }
  function showStep(step) {
    currentStep = Math.max(1, Math.min(4, step));
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-signup-step]'), function (el) {
        el.hidden = +el.getAttribute('data-signup-step') !== currentStep;
      });
    Array.prototype.forEach.call(
      document.querySelectorAll('[data-step-label]'), function (el) {
        var n = +el.getAttribute('data-step-label');
        el.classList.toggle('on', n === currentStep);
        el.classList.toggle('done', n < currentStep);
      });
    $('signupStepLabel').textContent = 'Etapa ' + currentStep + ' de 4 — '
      + STEP_NAMES[currentStep - 1];
    $('signupProgressBar').style.width = (currentStep * 25) + '%';
    $('btnPrevStep').hidden = currentStep === 1;
    $('btnNextStep').hidden = currentStep === 4;
    $('btnEnviarCad').hidden = currentStep !== 4
      || !$('otpBox').hidden;
    saveDraft();
  }
  function nextStep() {
    var falta = stepMissing(currentStep);
    if (falta.length) { mostrarFalta(falta); return false; }
    $('cadErros').hidden = true;
    showStep(currentStep + 1);
    $('fMot').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  $('btnNextStep').addEventListener('click', nextStep);
  $('btnPrevStep').addEventListener('click', function () {
    $('cadErros').hidden = true;
    showStep(currentStep - 1);
  });
  $('btnClearDraft').addEventListener('click', function () {
    clearDraft();
    DRAFT_FIELDS.forEach(function (id) { $(id).value = ''; });
    DRAFT_CHECKS.forEach(function (id) { $(id).checked = false; });
    showStep(1);
    clearDraft();
    MJ.toast('Rascunho apagado deste aparelho.');
  });
  $('fMot').addEventListener('input', saveDraft);
  $('fMot').addEventListener('change', saveDraft);
  restoreDraft();
  showStep(currentStep);

  function uploadDoc(user, inputId, docType) {
    var file = arquivo(inputId);
    if (!file) return Promise.resolve(null);
    var path = user.id + '/' + docType + '.' + ext(file);
    return MJ.sb().storage.from('driver-documents')
      .upload(path, file, { upsert: true, contentType: file.type || undefined })
      .then(function (r) {
        if (r.error) throw r.error;
        return MJ.registerDriverDocument(docType, path);
      }).then(function (r) { if (r && r.error) throw r.error; return path; });
  }

  var pendente = null; /* dados validados aguardando o código SMS */

  function gravarCadastro(user) {
    return MJ.registerDriver({
      nome: val('mNome'), tel: val('mTel'),
      cpf: val('mCpf'), cnh: val('mCnh'), placa: val('mPlaca'),
      modelo: val('mModelo') || null, cor: val('mCor') || null,
      ano: parseInt(val('mAno'), 10) || null,
      nascimento: val('mNasc'), categoria: val('mCat'),
      cnhDesde: val('mCnhDesde'), ear: $('mEar').checked, curso: true,
      colete: $('mColete').checked, aluguel: $('mAluguel').checked
    }).then(function (r) {
      if (r.error) throw r.error;
      return MJ.setDriverServiceMode(val('mServico')).catch(function () { return null; });
    }).then(function () {
      return uploadDoc(user, 'mFoto', 'photo')
        .then(function () { return uploadDoc(user, 'mCnhFile', 'cnh'); })
        .then(function () { return uploadDoc(user, 'mCursoFile', 'course_certificate'); })
        .then(function () { return uploadDoc(user, 'mMotoFile', 'vehicle_document'); })
        .then(function () { return uploadDoc(user, 'mInspFile', 'inspection'); });
    });
  }

  function enviarCodigo(user) {
    var tel = val('mTel');
    var jaConfirmado = user.phone
      && MJ.telefoneE164(user.phone) === MJ.telefoneE164(tel)
      && user.phone_confirmed_at;
    if (jaConfirmado) return Promise.resolve('confirmado');
    return MJ.startPhoneVerification(tel).then(function (r) {
      if (r.error) throw new Error('Não foi possível enviar o código SMS: '
        + MJ.errMsg(r.error) + ' Confira o número e tente de novo.');
      pendente = user;
      $('otpTel').textContent = tel;
      $('otpBox').hidden = false;
      $('btnEnviarCad').hidden = true;
      $('otpBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
      MJ.toast('Código enviado por SMS. Digite os 6 dígitos para continuar.');
      return 'aguardando-codigo';
    });
  }

  $('fMot').addEventListener('submit', function (e) {
    e.preventDefault();
    if (currentStep < 4) { nextStep(); return; }
    var falta = faltando();
    if (falta.length) { mostrarFalta(falta); return; }
    $('cadErros').hidden = true;
    var email = val('mEmail').toLowerCase();
    MJ.currentUser().then(function (user) {
      if (user) return user;
      var token = MJCaptcha.require();
      if (!token) throw new Error('Aguarde a verificação de segurança concluir e envie de novo.');
      return MJ.signUp(email, $('mSenha').value, val('mNome'), val('mTel'), token)
        .then(function (r) {
          MJCaptcha.reset();
          if (r.error) throw r.error;
          if (!r.data.session) throw new Error('Conta criada! Confirme o e-mail, entre e envie o cadastro de novo.');
          return r.data.user;
        });
    }).then(enviarCodigo).then(function (estado) {
      if (estado !== 'confirmado') return null;
      return MJ.currentUser().then(gravarCadastro).then(function () {
        clearDraft();
        MJ.toast('Cadastro completo enviado. Meta de conferência: até 2 dias úteis. Acompanhe no painel.');
        location.href = 'login.html';
      });
    }).catch(function (err) { MJ.toast(MJ.errMsg(err)); });
  });

  $('btnOtp').addEventListener('click', function () {
    var codigo = val('otpCodigo');
    if (codigo.length !== 6) { MJ.toast('Digite o código de 6 dígitos recebido por SMS.'); return; }
    if (!pendente) { MJ.toast('Envie o cadastro de novo para receber o código.'); return; }
    MJ.confirmPhoneVerification(val('mTel'), codigo).then(function (r) {
      if (r.error) throw new Error('Código não confere: ' + MJ.errMsg(r.error));
      return MJ.currentUser();
    }).then(function (user) {
      return gravarCadastro(user || pendente);
    }).then(function () {
      pendente = null;
      clearDraft();
      MJ.toast('Telefone confirmado e cadastro completo enviado. Meta de conferência: até 2 dias úteis. Acompanhe no painel.');
      location.href = 'login.html';
    }).catch(function (err) {
      MJ.toast(MJ.errMsg(err) + ' Seu cadastro ainda não entrou na fila — corrija e tente de novo.');
    });
  });
  $('btnOtpReenviar').addEventListener('click', function () {
    if (!pendente) return;
    enviarCodigo(pendente).catch(function (err) { MJ.toast(MJ.errMsg(err)); });
  });
})();
