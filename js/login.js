document.getElementById('btnGoogle').addEventListener('click',function(){ MJ.signInWithOAuth('google'); });
document.getElementById('btnFacebook').addEventListener('click',function(){ MJ.signInWithOAuth('facebook'); });
document.getElementById('btnPhone').addEventListener('click',function(){
  document.getElementById('fOtp').hidden=false;
  document.getElementById('otpTel').focus();
});
function otpPhone(){ var d=document.getElementById('otpTel').value.replace(/\D/g,''); return d.indexOf('55')===0?'+'+d:'+55'+d; }
document.getElementById('btnSendOtp').addEventListener('click',function(){
  var token=MJCaptcha.require(); if(!token) return;
  MJ.signInWithOtp(otpPhone(),token).then(function(){ MJCaptcha.reset(); });
});
document.getElementById('fOtp').addEventListener('submit',function(e){
  e.preventDefault();
  MJ.verifyOtp(otpPhone(), document.getElementById('otpCode').value.trim()).then(function(r){
    if(r.error){ MJ.toast('Código não aceito: '+MJ.errMsg(r.error)); return; }
    return MJ.currentProfile(true).then(function(s){ location.href=MJ.afterLoginUrl(s); });
  });
});
document.getElementById('fLogin').addEventListener('submit',function(e){
  e.preventDefault();
  var email=document.getElementById('email').value.trim().toLowerCase();
  var senha=document.getElementById('senha').value;
  var token=MJCaptcha.require(); if(!token) return;
  MJ.signInPassword(email,senha,token).then(function(r){
    MJCaptcha.reset();
    if(r.error){ MJ.toast('Não foi possível entrar: '+MJ.errMsg(r.error)); return; }
    return MJ.currentProfile(true).then(function(s){ MJ.toast('Bem-vindo'+(s&&s.nome?', '+s.nome:'')+'!'); location.href=MJ.afterLoginUrl(s); });
  });
});
/* Retorno de Google/Facebook ou sessão já aberta: segue para o painel. */
MJ.currentProfile().then(function(s){ if(s&&s.user) location.href=MJ.afterLoginUrl(s); });
