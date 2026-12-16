(function () {
  var docTipo = document.getElementById('docTipo');
  docTipo.addEventListener('change', function () {
    var cpf = docTipo.value === 'cpf';
    document.getElementById('docLabel').textContent = cpf ? 'CPF do responsável' : 'CNPJ';
    document.getElementById('cnpj').placeholder = cpf ? '000.000.000-00' : '00.000.000/0001-00';
  });
  document.getElementById('end').addEventListener('input', function () {
    document.getElementById('mapaLoja').href = 'https://www.google.com/maps/search/' + encodeURIComponent(this.value + ', Entre Rios de Minas - MG');
  });
  var receitaConferido = false;
  /* Google Empresa/Maps é pergunta opt-in no cadastro com CNPJ:
     sim/não, nunca obrigatório. Só ativa (conectado) com sim +
     link válido + autorização; não/sem resposta não ativa nada. */
  function googleChoice() {
    var r = document.querySelector('input[name="googleOptIn"]:checked');
    return r ? r.value : '';
  }
  function googleUrlValida(u) {
    return /^https:\/\/(www\.)?(google\.[a-z.]+|maps\.app\.goo\.gl|g\.page|business\.google\.com)\//i.test(u || '');
  }
  function atualizarGoogleOptIn() {
    var cnpj = docTipo.value === 'cnpj';
    document.getElementById('googleOptIn').hidden = !cnpj;
    document.getElementById('googleOptInCampos').hidden = !(cnpj && googleChoice() === 'sim');
  }
  docTipo.addEventListener('change', atualizarGoogleOptIn);
  Array.prototype.forEach.call(document.querySelectorAll('input[name="googleOptIn"]'), function (r) {
    r.addEventListener('change', atualizarGoogleOptIn);
  });
  atualizarGoogleOptIn();
  function setVal(id, v) { if (v) document.getElementById(id).value = v; }
  function preencher(e) {
    setVal('razao', e.legal_name);
    setVal('nome', e.trade_name || e.legal_name);
    if (e.segment) document.getElementById('segmento').value = e.segment;
    /* Telefone/e-mail da base pública NÃO são guardados nem
       preenchidos (minimização LGPD): lojista informa os dele. */
    setVal('cep', e.cep);
    var end = [e.address, e.district].filter(Boolean).join(' - ');
    setVal('end', end);
    if (end) document.getElementById('mapaLoja').href =
      'https://www.google.com/maps/search/' + encodeURIComponent(end + ', Entre Rios de Minas - MG');
    receitaConferido = true;
  }
  /* Fluxo do Tiago: lojista digita o CNPJ, janela "Consultando..." de
     ~1 segundo e "Os dados conferem?" — mostrando a fonte (dados públicos da Receita), sem revelar pré-cadastro.
     O que importa confirmar/corrigir: endereço + referência,
     responsável pela operação e telefone. */
  var modal = document.getElementById('cnpjModal');
  function abrirModal(titulo, corpoHtml, acoesHtml) {
    document.getElementById('cnpjModalTitulo').textContent = titulo;
    document.getElementById('cnpjModalCorpo').innerHTML = corpoHtml;
    document.getElementById('cnpjModalAcoes').innerHTML = acoesHtml || '';
    modal.hidden = false; modal.style.display = 'flex';
  }
  function fecharModal() { modal.hidden = true; modal.style.display = 'none'; }
  document.getElementById('btnBuscarCnpj').addEventListener('click', function () {
    if (docTipo.value !== 'cnpj') { MJ.toast('Consulta é só para CNPJ.'); return; }
    var cnpj = document.getElementById('cnpj').value.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (cnpj.length !== 14) { MJ.toast('Digite o CNPJ completo (14 caracteres).'); return; }
    abrirModal('Consultando…', '<p class="mute">Um instante, conferindo os dados oficiais da empresa.</p>');
    var inicio = Date.now();
    function espera() {
      var falta = 1000 - (Date.now() - inicio);
      return falta > 0
        ? new Promise(function (res) { setTimeout(res, falta); })
        : Promise.resolve();
    }
    MJ.lookupStorePreRegistration(cnpj).then(function (r) {
      var row = !r.error && r.data && r.data[0];
      if (row) return row;
      return fetch('api/cnpj?cnpj=' + encodeURIComponent(cnpj))
        .then(function (resp) { return resp.json(); })
        .then(function (j) { return j && j.ok ? j.empresa : null; });
    }).catch(function () { return null; }).then(function (e) {
      return espera().then(function () { return e; });
    }).then(function (e) {
      if (!e) {
        abrirModal('Não encontramos esse CNPJ',
          '<p>Confira os números ou preencha os dados da loja manualmente aqui embaixo.</p>',
          '<button type="button" class="btn" id="cnpjModalOk">Preencher manualmente</button>');
        document.getElementById('cnpjModalOk').addEventListener('click', fecharModal);
        return;
      }
      var end = [e.address, e.district, e.city, e.state].filter(Boolean).join(' - ');
      abrirModal('Os dados conferem?',
        '<p class="small mute">Dados públicos da Receita Federal.</p>'
        + '<p><strong>' + MJ.esc(e.trade_name || e.legal_name || '') + '</strong>'
        + (e.legal_name && e.trade_name ? '<br><span class="small mute">' + MJ.esc(e.legal_name) + '</span>' : '')
        + '</p><p><strong>Endereço:</strong> ' + MJ.esc(end || '—')
        + (e.cnae_description ? '<br><strong>Atividade:</strong> ' + MJ.esc(e.cnae_description) : '')
        + '</p><p class="small mute">Ao confirmar, a gente preenche o cadastro. '
        + 'Você ainda confere o endereço e informa ponto de referência, '
        + 'responsável pela operação e telefone — é o que o entregador usa pra te achar.</p>',
        '<button type="button" class="btn" id="cnpjModalSim">Sim, conferem</button>'
        + '<button type="button" class="btn btn-line" id="cnpjModalNao">Corrigir manualmente</button>');
      document.getElementById('cnpjModalSim').addEventListener('click', function () {
        preencher(e); fecharModal();
        document.getElementById('cnpjStatus').textContent =
          'Dados preenchidos. Confira o endereço e complete referência, responsável e telefone.';
        document.getElementById('referencia').focus();
      });
      document.getElementById('cnpjModalNao').addEventListener('click', function () {
        preencher(e); fecharModal();
        document.getElementById('cnpjStatus').textContent =
          'Preenchemos o que encontramos — corrija o que estiver diferente.';
        document.getElementById('end').focus();
      });
    });
  });
  function formData(){
    return { nome:document.getElementById('nome').value.trim(), razao:document.getElementById('razao').value.trim(),
      docTipo:docTipo.value, doc:document.getElementById('cnpj').value.trim(), cep:document.getElementById('cep').value.trim(),
      segmento:document.getElementById('segmento').value, tel:document.getElementById('tel').value.trim(),
      email:document.getElementById('email').value.trim().toLowerCase(),
      endereco:document.getElementById('end').value.trim(), cidade:document.getElementById('cidade').value.trim(),
      referencia:document.getElementById('referencia').value.trim(),
      responsavel:document.getElementById('responsavel').value.trim(),
      telResp:document.getElementById('telResp').value.trim(),
      googleOptIn:docTipo.value==='cnpj' ? googleChoice() : '',
      googleUrl:document.getElementById('googleUrl').value.trim(),
      googleConsent:document.getElementById('googleConsent').checked };
  }
  function saveStore(user,d){
    /* CPF não vai para a descrição da loja (dado sensível); CNPJ e razão social sim. */
    var desc='Razão social: '+d.razao+(d.docTipo==='cnpj'?' · CNPJ: '+d.doc:' · Documento: CPF do responsável (conferência presencial)')+(d.cep?' · CEP: '+d.cep:'');
    var googleAtivo = d.googleOptIn==='sim' && d.googleConsent && googleUrlValida(d.googleUrl);
    var loja = {owner_id:user.id,name:d.nome,segment:d.segmento,description:desc,
      address:d.endereco,city:'Entre Rios de Minas',state:'MG',phone:d.tel,menu_enabled:false,
      reference_point:d.referencia||null,responsible_name:d.responsavel||null,
      responsible_phone:d.telResp||d.tel,
      cnpj:d.docTipo==='cnpj'?d.doc.replace(/[^0-9A-Za-z]/g,'').toUpperCase():null,
      approval_status:'pending',is_active:false,is_open:false,
      google_business_url:googleAtivo ? d.googleUrl : null,
      google_business_status:d.googleOptIn==='nao' ? 'recusou' : (googleAtivo ? 'conectado' : 'pendente'),
      google_business_consent:googleAtivo,
      google_business_consent_at:googleAtivo ? new Date().toISOString() : null};
    return MJ.sb().from('profiles').update({role:'store_owner',full_name:d.razao,phone:d.tel}).eq('id',user.id)
      .then(function(r){ if(r.error) throw r.error;
        return MJ.sb().from('stores').insert(loja).select('id').single()
          .then(function(r2){
            /* Sem a migration do Google, o cadastro não trava:
               grava a loja sem os campos opt-in. */
            if(r2.error && /google_business|schema cache|column/i.test(r2.error.message||'')){
              var semGoogle = Object.assign({}, loja);
              delete semGoogle.google_business_url; delete semGoogle.google_business_status;
              delete semGoogle.google_business_consent; delete semGoogle.google_business_consent_at;
              return MJ.sb().from('stores').insert(semGoogle).select('id').single();
            }
            return r2;
          });
      }).then(function(r){
        if(r.error || !r.data || d.docTipo!=='cnpj' || !receitaConferido) return r;
        /* Liga ao pré-cadastro da Receita; se já reivindicado, a loja
           segue aguardando aprovação e o admin confere. */
        return MJ.claimStorePreRegistration(d.doc, r.data.id)
          .then(function(){ return r; }, function(){ return r; });
      });
  }
  document.getElementById('fCad').addEventListener('submit', function (e) {
    e.preventDefault();
    var d=formData();
    if(d.googleOptIn==='sim' && d.googleUrl && !googleUrlValida(d.googleUrl)){
      MJ.toast('Link do Google inválido: use o link do Perfil da Empresa ou do Google Maps, ou marque Não.');
      return;
    }
    if(d.googleOptIn==='sim' && d.googleUrl && !d.googleConsent){
      MJ.toast('Para ativar o link do Google, marque a autorização — ou escolha Não. O cadastro não depende disso.');
      return;
    }
    MJ.currentUser().then(function(user){
      if(user) return saveStore(user,d);
      var token=MJCaptcha.require(); if(!token) return null;
      return MJ.signUp(d.email, document.getElementById('senha').value, d.razao, d.tel, token).then(function(r){
        MJCaptcha.reset();
        if(r.error) throw r.error;
        if(!r.data.session){
          /* Confirmação de e-mail ligada no painel: rascunho só nesta aba,
             para concluir o cadastro da loja ao voltar logado. */
          try{ sessionStorage.setItem('mj_pending_store', JSON.stringify(d)); }catch(err){}
          MJ.toast('Conta criada! Confirme o e-mail e volte a esta página logado para concluir o cadastro da loja.');
          location.href='login.html?next=cadastro.html'; return null;
        }
        return saveStore(r.data.user,d);
      });
    }).then(function(r){
      if(!r) return;
      if(r.error) throw r.error;
      try{ sessionStorage.removeItem('mj_pending_store'); }catch(err){}
      MJ.toast('Empresa cadastrada! Aguardando aprovação do MotoJá para ativar.');
      location.href='dashboard.html';
    }).catch(function(err){ MJ.toast('Não foi possível cadastrar: '+MJ.errMsg(err)); });
  });
  /* Volta logado após confirmar e-mail: repõe o rascunho desta aba. */
  try{
    var draft=JSON.parse(sessionStorage.getItem('mj_pending_store')||'null');
    if(draft){ document.getElementById('nome').value=draft.nome||''; document.getElementById('razao').value=draft.razao||'';
      document.getElementById('tel').value=draft.tel||''; document.getElementById('email').value=draft.email||'';
      document.getElementById('end').value=draft.endereco||''; document.getElementById('segmento').value=draft.segmento||'other';
      if(draft.googleOptIn){ var gr=document.querySelector('input[name="googleOptIn"][value="'+draft.googleOptIn+'"]'); if(gr) gr.checked=true; }
      document.getElementById('googleUrl').value=draft.googleUrl||'';
      document.getElementById('googleConsent').checked=!!draft.googleConsent;
      atualizarGoogleOptIn();
      MJ.toast('Você voltou logado: confira os dados e toque em Cadastrar para gravar a loja.'); }
  }catch(err){}
})();
