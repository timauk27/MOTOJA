(function () {
  /* Link de recuperação do e-mail: sessão de recuperação permite trocar a senha. */
  var params=new URLSearchParams(location.search);
  if(params.get('type')==='recovery'||location.hash.indexOf('type=recovery')!==-1){
    document.querySelector('h1').textContent='Criar senha nova';
    document.getElementById('fRec').innerHTML='<label for="nova">Senha nova</label><input id="nova" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="Mínimo 8 caracteres"><p style="margin-top:14px"><button class="btn" style="width:100%">Salvar senha nova</button></p>';
    document.getElementById('fRec').addEventListener('submit',function(e){
      e.preventDefault();
      MJ.sb().auth.updateUser({password:document.getElementById('nova').value}).then(function(r){
        if(r.error){ MJ.toast('Não foi possível trocar a senha: '+MJ.errMsg(r.error)); return; }
        MJ.toast('Senha alterada! Entre com a senha nova.'); location.href='login.html';
      });
    });
    return;
  }
  document.getElementById('fRec').addEventListener('submit', function (e) {
    e.preventDefault();
    var email = document.getElementById('email').value.trim();
    var token = MJCaptcha.require(); if(!token) return;
    MJ.sb().auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname+'?type=recovery',captchaToken:token}).then(function(r){
      MJCaptcha.reset();
      if(r.error){ MJ.toast('Não foi possível enviar: '+MJ.errMsg(r.error)); return; }
      document.getElementById('okEmail').textContent = email;
      document.getElementById('okBox').hidden = false;
      MJ.toast('Se o e-mail estiver cadastrado, o link foi enviado.');
    });
  });
})();
