(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var store=null;
  var r=await MJ.sb().from('stores').select('id,name,description,address,phone,lat,lng').eq('owner_id',s.user.id).limit(1).maybeSingle();
  if(r.error) MJ.toast('Não foi possível ler a loja: '+MJ.errMsg(r.error));
  store=r.data;
  if(store){
    document.getElementById('pNome').value=store.name||'';
    document.getElementById('pTel').value=store.phone||'';
    document.getElementById('pEnd').value=store.address||'';
    document.getElementById('pLat').value=store.lat==null?'':store.lat;
    document.getElementById('pLng').value=store.lng==null?'':store.lng;
    var m=/Razão social: ([^·]+)/.exec(store.description||'');
    document.getElementById('pRazao').value=m?m[1].trim():'';
    var c=/CNPJ: ([^·]+)/.exec(store.description||'');
    document.getElementById('pCnpj').value=c?c[1].trim():'';
  }else{
    document.getElementById('pNome').value=s.nome||'';
  }
  document.getElementById('pEmail').value=s.email||'';
  document.getElementById('pEmail').readOnly=true;
  document.getElementById('fPerfil').addEventListener('submit',async function(e){
    e.preventDefault();
    if(!store){MJ.toast('Nenhuma loja ligada a esta conta. Cadastre a empresa primeiro.');return;}
    var razao=document.getElementById('pRazao').value.trim();
    var cnpj=document.getElementById('pCnpj').value.trim();
    var up=await MJ.sb().from('stores').update({
      name:document.getElementById('pNome').value.trim(),
      description:'Razão social: '+razao+(cnpj?' · CNPJ: '+cnpj:''),
      phone:document.getElementById('pTel').value.trim(),
      address:document.getElementById('pEnd').value.trim(),
      lat:MJ.num(document.getElementById('pLat').value)||null,
      lng:MJ.num(document.getElementById('pLng').value)||null
    }).eq('id',store.id);
    if(up.error){MJ.toast('Não foi possível salvar: '+MJ.errMsg(up.error));return;}
    await MJ.sb().from('profiles').update({phone:document.getElementById('pTel').value.trim()}).eq('id',s.user.id);
    MJ.toast('Perfil da loja atualizado!');
  });
  document.getElementById('fSenha').addEventListener('submit',async function(e){
    e.preventDefault();
    var check=await MJ.signInPassword(s.email,document.getElementById('sAtual').value);
    if(check.error){MJ.toast('Senha atual incorreta.');return;}
    var r2=await MJ.sb().auth.updateUser({password:document.getElementById('sNova').value});
    if(r2.error){MJ.toast('Não foi possível alterar: '+MJ.errMsg(r2.error));return;}
    MJ.toast('Senha alterada!'); e.target.reset();
  });
})();
