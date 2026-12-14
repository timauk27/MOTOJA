(async function () {
  var s = await MJ.guard('admin');
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email + ' (admin)';
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var r=await MJ.sb().from('payments')
    .select('id,order_id,ride_id,driver_id,amount,driver_amount,company_amount,method,status,created_at')
    .eq('status','paid').order('created_at',{ascending:false}).limit(500);
  if(r.error) MJ.toast('Não foi possível ler pagamentos: '+MJ.errMsg(r.error));
  var paid=r.data||[];
  var total=paid.reduce(function(a,p){return a+(+p.amount||0);},0);
  var taxa=paid.reduce(function(a,p){return a+(+p.company_amount||0);},0);
  var repasse=paid.reduce(function(a,p){return a+(+p.driver_amount||0);},0);
  document.getElementById('fPix').textContent=MJ.brl(total);
  document.getElementById('fTaxa').textContent=MJ.brl(taxa);
  document.getElementById('fRepasse').textContent=MJ.brl(repasse);
  document.getElementById('fEntregas').textContent=paid.length;
  var por={};
  paid.forEach(function(p){var k=p.driver_id||'Sem motorista';por[k]=por[k]||{n:0,repasse:0,taxa:0};por[k].n++;por[k].repasse+=+p.driver_amount||0;por[k].taxa+=+p.company_amount||0;});
  var keys=Object.keys(por);
  document.getElementById('porMotorista').innerHTML=keys.length?'<table><tr><th>Entregador</th><th>Pagamentos</th><th>Repasse</th><th>Taxa</th></tr>'+
    keys.map(function(k){return '<tr><td><strong>'+MJ.esc(k==='Sem motorista'?k:MJ.shortId(k))+'</strong></td><td>'+por[k].n+'</td><td>'+MJ.brl(por[k].repasse)+'</td><td>'+MJ.brl(por[k].taxa)+'</td></tr>';}).join('')+'</table>'
    :'<div class="card"><p><strong>Nenhum pagamento confirmado ainda.</strong></p><p class="small mute">Quando o gateway estiver ativo e o servidor de pagamentos confirmar um Pix/cartão, o repasse aparece aqui.</p></div>';
  document.getElementById('list').innerHTML=paid.length?'<table><tr><th>Pagamento</th><th>Pedido/corrida</th><th>Método</th><th>Valor</th><th>Repasse</th><th>Taxa</th></tr>'+
    paid.map(function(p){return '<tr><td><strong>'+MJ.esc(MJ.shortId(p.id))+'</strong><br><span class="small mute">'+new Date(p.created_at).toLocaleDateString('pt-BR')+'</span></td><td>'+MJ.esc(MJ.shortId(p.order_id||p.ride_id))+'</td><td>'+(p.method==='pix'?'Pix':'Cartão')+'</td><td>'+MJ.brl(p.amount)+'</td><td>'+MJ.brl(p.driver_amount)+'</td><td>'+MJ.brl(p.company_amount)+'</td></tr>';}).join('')+'</table>'
    :'<div class="card"><p class="small mute">Nenhum pagamento confirmado neste momento.</p></div>';
})();
