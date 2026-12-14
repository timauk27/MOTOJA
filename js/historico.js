(async function () {
  var s = await MJ.guard();
  if (!s) return;
  document.getElementById('who').textContent = s.nome + ' · ' + s.email;
  document.getElementById('logoutLink').addEventListener('click', function (e) { e.preventDefault(); MJ.logout(); });
  var all=[];
  var r=await MJ.sb().from('orders').select('id,dropoff_address,status,driver_id,price_total,created_at')
    .in('status',['delivered','cancelled']).order('created_at',{ascending:false}).limit(500);
  if(r.error) MJ.toast('Não foi possível ler o histórico: '+MJ.errMsg(r.error));
  all=r.data||[];
  function render(){
    var ini=document.getElementById('dIni').value, fim=document.getElementById('dFim').value, st=document.getElementById('fStatus').value;
    var dels=all.slice();
    if(ini)dels=dels.filter(function(d){return new Date(d.created_at)>=new Date(ini+'T00:00:00');});
    if(fim)dels=dels.filter(function(d){return new Date(d.created_at)<=new Date(fim+'T23:59:59');});
    if(st!=='todos')dels=dels.filter(function(d){return d.status===st;});
    var ent=dels.filter(function(d){return d.status==='delivered';});
    var can=dels.filter(function(d){return d.status==='cancelled';});
    var gasto=ent.reduce(function(a,d){return a+(+d.price_total||0);},0);
    document.getElementById('tEntregues').textContent=ent.length;
    document.getElementById('tCanceladas').textContent=can.length;
    document.getElementById('tGasto').textContent=MJ.brl(gasto);
    document.getElementById('tMedia').textContent=ent.length?MJ.brl(gasto/ent.length):'—';
    document.getElementById('list').innerHTML=dels.length?'<table><tr><th>Pedido</th><th>Destino</th><th>Data</th><th>Status</th><th>Motorista</th><th>Valor</th><th></th></tr>'+
      dels.map(function(d){return '<tr><td><strong>'+MJ.esc(MJ.shortId(d.id))+'</strong></td><td>'+MJ.esc(d.dropoff_address)+'</td><td>'+new Date(d.created_at).toLocaleDateString('pt-BR')+'</td><td>'+MJ.statusBadge(d.status)+'</td><td>'+(d.driver_id?'Atribuído':'—')+'</td><td>'+MJ.brl(d.price_total)+'</td><td><a href="entrega.html?id='+MJ.esc(d.id)+'">Ver</a></td></tr>';}).join('')+'</table>'
      :'<div class="card"><p><strong>Nenhum pedido ainda neste filtro.</strong></p><p class="small mute">Suas entregas concluídas e canceladas aparecem aqui.</p></div>';
  }
  document.getElementById('fFiltro').addEventListener('submit',function(e){e.preventDefault();render();});
  render();
})();
