(function () {
  var MAX_DOC = 8 * 1024 * 1024; /* 8 MB por documento */
  var TIPOS_DOC = ['image/jpeg','image/png','image/webp','application/pdf'];
  function ext(file){ var m=/\.([a-z0-9]+)$/i.exec(file.name||''); return m?m[1].toLowerCase():'jpg'; }
  function validaArquivo(file, rotulo){
    if(!file) return null;
    if(file.size > MAX_DOC) return rotulo + ': arquivo maior que 8 MB. Envie uma foto menor.';
    if(TIPOS_DOC.indexOf(file.type) === -1) return rotulo + ': envie imagem (JPG, PNG ou WebP) ou PDF.';
    return null;
  }
  function validaUploads(){
    var checks = [['mFoto','Foto do rosto'],['mCnhFile','Foto da CNH'],['mCursoFile','Comprovante do curso']];
    for(var i=0;i<checks.length;i++){
      var input=document.getElementById(checks[i][0]);
      var erro=validaArquivo(input.files && input.files[0], checks[i][1]);
      if(erro) return erro;
    }
    return null;
  }
  function uploadDoc(user, inputId, docType){
    var input=document.getElementById(inputId);
    var file=input.files && input.files[0];
    if(!file) return Promise.resolve(null);
    var path=user.id+'/'+docType+'.'+ext(file);
    return MJ.sb().storage.from('driver-documents').upload(path,file,{upsert:true,contentType:file.type||undefined})
      .then(function(r){ if(r.error) throw r.error;
        return MJ.registerDriverDocument(docType,path);
      }).then(function(r){ if(r && r.error) throw r.error; return path; });
  }
  document.getElementById('fMot').addEventListener('submit', function (e) {
    e.preventDefault();
    var nasc=new Date(document.getElementById('mNasc').value);
    var idade=Math.floor((Date.now()-nasc.getTime())/(365.25*24*3600*1000));
    if(!(idade>=21)){ MJ.toast('É preciso ter 21 anos completos para motofrete e mototáxi.'); return; }
    var desde=new Date(document.getElementById('mCnhDesde').value);
    var anosA=(Date.now()-desde.getTime())/(365.25*24*3600*1000);
    if(!(anosA>=2)){ MJ.toast('É preciso ter CNH categoria A há pelo menos 2 anos.'); return; }
    var erroUpload=validaUploads();
    if(erroUpload){ MJ.toast(erroUpload); return; }
    if(document.getElementById('mCurso').value==='nao'){ MJ.toast('O curso especializado é obrigatório. Faça o curso e volte para se cadastrar.'); return; }
    var cat=document.getElementById('mCat').value;
    if(cat!=='A'&&cat!=='AB'){ MJ.toast('É preciso CNH categoria A para motofrete e mototáxi.'); return; }
    var nome=document.getElementById('mNome').value.trim();
    var tel=document.getElementById('mTel').value.trim();
    var email=document.getElementById('mEmail').value.trim().toLowerCase();
    MJ.currentUser().then(function(user){
      if(user) return user;
      return MJ.signUp(email,document.getElementById('mSenha').value,nome,tel).then(function(r){
        if(r.error) throw r.error;
        if(!r.data.session) throw new Error('Conta criada! Confirme o e-mail, entre e envie o cadastro de novo para gravar documentos.');
        return r.data.user;
      });
    }).then(function(user){
      return MJ.registerDriver({
            nome:nome, tel:tel,
            cpf:document.getElementById('mCpf').value,
            cnh:document.getElementById('mCnh').value.trim(),
            placa:document.getElementById('mPlaca').value,
            modelo:document.getElementById('mModelo').value.trim()||null,
            cor:document.getElementById('mCor').value.trim()||null,
            ano:parseInt(document.getElementById('mAno').value,10)||null,
            nascimento:document.getElementById('mNasc').value,
            categoria:cat, cnhDesde:document.getElementById('mCnhDesde').value,
            ear:document.getElementById('mEar').checked, curso:true,
            colete:document.getElementById('mColete').checked,
            aluguel:document.getElementById('mAluguel').checked
          }).then(function(r){ if(r.error) throw r.error; return user; });
    }).then(function(user){
      /* Escolha mototáxi/entregador/os dois: grava se a coluna já
         existir (migration-subdominios-publico.sql); sem ela, o
         cadastro segue e a escolha é refeita no painel. */
      var modo=document.getElementById('mServico').value;
      return MJ.setDriverServiceMode(modo).catch(function(){ return null; }).then(function(){ return user; });
    }).then(function(user){
      return uploadDoc(user,'mFoto','photo')
        .then(function(){ return uploadDoc(user,'mCnhFile','cnh'); })
        .then(function(){ return uploadDoc(user,'mCursoFile','course_certificate'); });
    }).then(function(){
      MJ.toast('Cadastro enviado para conferência pessoal e documental. Aguarde a aprovação.');
      location.href='login.html';
    }).catch(function(err){ MJ.toast('Não foi possível cadastrar: '+MJ.errMsg(err)); });
  });
})();
