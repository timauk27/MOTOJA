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
  function formData(){
    return { nome:document.getElementById('nome').value.trim(), razao:document.getElementById('razao').value.trim(),
      docTipo:docTipo.value, doc:document.getElementById('cnpj').value.trim(), cep:document.getElementById('cep').value.trim(),
      segmento:document.getElementById('segmento').value, tel:document.getElementById('tel').value.trim(),
      email:document.getElementById('email').value.trim().toLowerCase(),
      endereco:document.getElementById('end').value.trim(), cidade:document.getElementById('cidade').value.trim() };
  }
  function saveStore(user,d){
    /* CPF não vai para a descrição da loja (dado sensível); CNPJ e razão social sim. */
    var desc='Razão social: '+d.razao+(d.docTipo==='cnpj'?' · CNPJ: '+d.doc:' · Documento: CPF do responsável (conferência presencial)')+(d.cep?' · CEP: '+d.cep:'');
    return MJ.sb().from('profiles').update({role:'store_owner',full_name:d.razao,phone:d.tel}).eq('id',user.id)
      .then(function(r){ if(r.error) throw r.error;
        return MJ.sb().from('stores').insert({owner_id:user.id,name:d.nome,segment:d.segmento,description:desc,
          address:d.endereco,city:'Entre Rios de Minas',state:'MG',phone:d.tel,menu_enabled:false}).select('id').single();
      });
  }
  document.getElementById('fCad').addEventListener('submit', function (e) {
    e.preventDefault();
    var d=formData();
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
      MJ.toast('Empresa cadastrada! Bem-vindo ao painel.');
      location.href='dashboard.html';
    }).catch(function(err){ MJ.toast('Não foi possível cadastrar: '+MJ.errMsg(err)); });
  });
  /* Volta logado após confirmar e-mail: repõe o rascunho desta aba. */
  try{
    var draft=JSON.parse(sessionStorage.getItem('mj_pending_store')||'null');
    if(draft){ document.getElementById('nome').value=draft.nome||''; document.getElementById('razao').value=draft.razao||'';
      document.getElementById('tel').value=draft.tel||''; document.getElementById('email').value=draft.email||'';
      document.getElementById('end').value=draft.endereco||''; document.getElementById('segmento').value=draft.segmento||'other';
      MJ.toast('Você voltou logado: confira os dados e toque em Cadastrar para gravar a loja.'); }
  }catch(err){}
})();
