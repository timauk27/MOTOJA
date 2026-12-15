(function(){
  /* Pausa de pedidos: cliente vê a mensagem do gestor (se a
     migration de gestão já rodou; sem ela, nada aparece). */
  if (window.MJ && MJ.sb()) {
    MJ.sb().from('operation_settings').select('orders_paused,pause_message')
      .eq('id', 1).maybeSingle().then(function(r){
        if (r.data && r.data.orders_paused) {
          var el=document.getElementById('avisoPausa');
          if (el) { el.hidden=false; el.textContent=r.data.pause_message; }
        }
      }).catch(function(){});
  }
  function vals(){ return {tipo:document.getElementById('gTipo').value, nome:document.getElementById('gNome').value.trim(),
    tel:document.getElementById('gTel').value.trim(), origem:document.getElementById('gOrigem').value.trim(),
    destino:document.getElementById('gDestino').value.trim(), destinoPonto:destinoPonto,
    pagamento:document.getElementById('gPag').value, obs:document.getElementById('gObs').value.trim()}; }
  function refresh(){
    document.getElementById('gQ').textContent = '—';
    document.getElementById('gInfo').textContent = 'Toque em "Calcular distância e valor" — o servidor localiza os endereços.';
  }
  ['gOrigem','gDestino'].forEach(function(id){ document.getElementById(id).addEventListener('input',refresh); });
  document.getElementById('gDestino').addEventListener('input',function(){ destinoPonto=null; });
  document.getElementById('gCotar').addEventListener('click',function(){
    var v=vals(), btn=this;
    if(v.origem.length<5||v.destino.length<5){ MJ.toast('Informe origem e destino completos (rua, número, bairro).'); return; }
    btn.disabled=true; document.getElementById('gInfo').textContent='Localizando endereços e calculando a rota…';
    MJ.quoteRoute(v.origem,v.destino,v.destinoPonto).then(function(r){
      btn.disabled=false;
      if(r.error){ document.getElementById('gQ').textContent='—';
        document.getElementById('gInfo').textContent=MJ.errMsg(r.error); return; }
      document.getElementById('gQ').textContent=MJ.brl(r.data.price_total);
      document.getElementById('gInfo').textContent=String(r.data.distance_km).replace('.',',')+' km de rota calculada no servidor'
        +(r.data.counter_offer_required?' · fora da tabela: negociação necessária antes de chamar motorista':' · valor confirmado na criação do pedido');
    });
  });

  /* ----- Primeira tela: onde receber (sem login) ----- */
  var destinoPonto=null, mapaPronto=false;
  function mostrarPedido(destinoLabel, ponto){
    if(destinoLabel) document.getElementById('gDestino').value=destinoLabel;
    destinoPonto=ponto||null;
    document.getElementById('enderecoStep').hidden=true;
    document.getElementById('fGuest').hidden=false;
    document.getElementById('mapaPedir').hidden=false;
    document.getElementById('mapaNota').hidden=false;
    if(window.MJMap && !mapaPronto){
      mapaPronto=true;
      MJMap.init('mapaPedir',{origem:'Você / loja',destino:destinoLabel||'Destino'},
        ponto?{destino:[ponto.lat,ponto.lng]}:null);
    }
    refresh();
    var foco=document.getElementById(destinoLabel?'gNome':'gDestino');
    foco.focus({preventScroll:false});
    document.getElementById('fGuest').scrollIntoView({behavior:'smooth'});
  }
  var busca=document.getElementById('buscaEndereco'),
      sugestoes=document.getElementById('enderecoSugestoes'),
      statusEndereco=document.getElementById('enderecoStatus'),
      timerBusca=null, buscaSeq=0;
  function fecharSugestoes(){ sugestoes.hidden=true; sugestoes.innerHTML='';
    busca.setAttribute('aria-expanded','false'); }
  function mostrarSugestoes(lista){
    if(!lista.length){ fecharSugestoes();
      statusEndereco.textContent='Não achamos esse endereço. Confira rua e número ou digite manualmente abaixo.';
      return; }
    statusEndereco.textContent='';
    sugestoes.innerHTML=lista.map(function(e,i){
      return '<button type="button" role="option" data-i="'+i+'">'+MJ.esc(e.label)+'</button>';
    }).join('');
    sugestoes.hidden=false; busca.setAttribute('aria-expanded','true');
    Array.prototype.forEach.call(sugestoes.querySelectorAll('button'),function(btn){
      btn.addEventListener('click',function(){
        var e=lista[Number(btn.getAttribute('data-i'))];
        fecharSugestoes(); mostrarPedido(e.label,{lat:e.lat,lng:e.lng});
      });
    });
  }
  busca.addEventListener('input',function(){
    var q=busca.value.trim(), seq=++buscaSeq;
    clearTimeout(timerBusca);
    if(q.length<4){ fecharSugestoes(); statusEndereco.textContent=
      q?'Digite pelo menos 4 letras da rua para ver sugestões.':''; return; }
    statusEndereco.textContent='Buscando endereços…';
    timerBusca=setTimeout(function(){
      fetch('api/enderecos?q='+encodeURIComponent(q))
        .then(function(r){ return r.json().catch(function(){ return null; }); })
        .then(function(d){
          if(seq!==buscaSeq) return;
          if(!d||d.ok!==true){ fecharSugestoes();
            statusEndereco.textContent=(d&&d.error)||'Busca indisponível agora. Digite o endereço manualmente abaixo.';
            return; }
          mostrarSugestoes(d.enderecos||[]);
        })
        .catch(function(){ if(seq!==buscaSeq) return; fecharSugestoes();
          statusEndereco.textContent='Sem conexão para buscar. Digite o endereço manualmente abaixo.'; });
    },450);
  });
  busca.addEventListener('keydown',function(e){
    if(e.key==='Enter'){ e.preventDefault();
      var primeiro=sugestoes.querySelector('button');
      if(primeiro && !sugestoes.hidden) primeiro.click();
      else if(busca.value.trim().length>=5) mostrarPedido(busca.value.trim(),null);
    }
    if(e.key==='Escape') fecharSugestoes();
  });
  document.getElementById('enderecoManual').addEventListener('click',function(){
    mostrarPedido(busca.value.trim()||null,null);
  });
  document.getElementById('usarLocalizacao').addEventListener('click',function(){
    var btn=this;
    if(!navigator.geolocation){
      statusEndereco.textContent='Este aparelho não oferece localização. Busque ou digite o endereço.';
      busca.focus(); return; }
    btn.disabled=true; statusEndereco.textContent='Pedindo sua localização… autorize no aparelho.';
    navigator.geolocation.getCurrentPosition(function(pos){
      var lat=pos.coords.latitude, lng=pos.coords.longitude;
      fetch('api/enderecos?lat='+encodeURIComponent(lat)+'&lng='+encodeURIComponent(lng))
        .then(function(r){ return r.json().catch(function(){ return null; }); })
        .then(function(d){
          btn.disabled=false;
          if(d&&d.ok===true&&d.endereco){
            mostrarPedido(d.endereco.label,{lat:d.endereco.lat,lng:d.endereco.lng});
          } else {
            statusEndereco.textContent=(d&&d.error)||'Não deu para identificar o endereço. Busque ou digite manualmente.';
            busca.focus();
          }
        })
        .catch(function(){ btn.disabled=false;
          statusEndereco.textContent='Sem conexão para identificar o endereço. Busque ou digite manualmente.';
          busca.focus(); });
    },function(){
      btn.disabled=false;
      statusEndereco.textContent='Localização não autorizada. Sem problema: busque ou digite o endereço.';
      busca.focus();
    },{timeout:10000,maximumAge:60000});
  });
  var qp=new URLSearchParams(location.search);
  if(qp.get('tipo'))document.getElementById('gTipo').value=qp.get('tipo')==='entrega'?'entrega':'mototaxi';
  if(qp.get('origem'))document.getElementById('gOrigem').value=qp.get('origem');
  if(qp.get('destino'))document.getElementById('gDestino').value=qp.get('destino');
  refresh();
  /* Token de acompanhamento NÃO fica guardado no aparelho: vive só
     nesta aba (memória) e no link ?token=, pra pessoa guardar/compartilhar.
     Apaga o token antigo de versões anteriores, se existir. */
  try{ localStorage.removeItem('mj_guest_token'); }catch(e){}
  var savedToken=qp.get('token')||null;
  /* Acompanhamento com polling: esta tela aberta mantém a fila do
     dispatch andando (o servidor expira a chamada vencida e chama o
     próximo a cada consulta). Para sozinho ao entregar/cancelar. */
  var trackTimer=null;
  function dispatchText(t){
    if(t.status==='delivered'||t.status==='completed') return 'Concluído. Obrigado por usar o MotoJá!';
    if(t.status==='cancelled') return 'Pedido cancelado.';
    if(t.driver_name) return 'Motorista a caminho: <strong>'+MJ.esc(t.driver_name)+'</strong>'
      +(t.vehicle_model?' · '+MJ.esc(t.vehicle_model):'')+(t.vehicle_color?' '+MJ.esc(t.vehicle_color):'')
      +(t.plate?' · placa '+MJ.esc(t.plate):'');
    if(t.dispatch_state==='negotiation') return 'Fora da tabela (acima de 10 km): estamos combinando o valor antes de chamar um motorista. Nenhum motorista foi chamado ainda.';
    if(t.dispatch_state==='calling') return 'Chamando um motorista online agora… ele tem 30 segundos para aceitar; se não aceitar, chamamos o próximo automaticamente.';
    return 'Procurando motorista online e disponível… assim que um ficar online, o sistema chama na hora. Mantenha esta tela aberta.';
  }
  function showTracking(token){
    MJ.guestTracking(token).then(function(r){
      var box=document.getElementById('guestDone');
      if(r.error||!r.data||!r.data.length){ box.innerHTML='<div class="card"><p>Não encontramos acompanhamento para este aparelho. Faça um novo pedido acima.</p></div>'; return; }
      var t=r.data[0];
      var done=['delivered','completed','cancelled'].indexOf(t.status)>=0;
      box.innerHTML='<div class="card"><h3>Acompanhamento do pedido</h3><p>'+MJ.statusBadge(t.status)+'</p>'
        +'<p class="dispatch-state"><span class="dispatch-dot'+(t.driver_name?' assigned':'')+'"></span><span>'+dispatchText(t)+'</span></p>'
        +'<p>Valor confirmado no servidor: <strong>'+MJ.brl(t.price_total)+'</strong>'
        +(t.counter_offer_required?' · fora da tabela: negociação necessária':'')+'</p>'
        +(t.distance_km?'<p class="small mute">Distância calculada pelo servidor: '+MJ.esc(String(t.distance_km).replace('.',','))+' km</p>':'')
        +(done?'':'<p class="small mute">Atualiza sozinho a cada 5 segundos.</p>')
        +'<p><button class="btn btn-dark" type="button" id="refreshTrack">Atualizar agora</button>'
        +(done?'':' <button class="btn btn-line" type="button" id="cancelTrack">Cancelar pedido</button>')
        +'</p></div>';
      document.getElementById('refreshTrack').addEventListener('click',function(){ showTracking(token); });
      var cb=document.getElementById('cancelTrack');
      if(cb)cb.addEventListener('click',function(){
        if(!confirm('Cancelar este pedido?'))return;
        cb.disabled=true;
        MJ.cancelGuestJob(token).then(function(r){
          if(r.error){ MJ.toast('Não foi possível cancelar: '+MJ.errMsg(r.error)); cb.disabled=false; return; }
          MJ.toast('Pedido cancelado.'); showTracking(token);
        });
      });
      if(trackTimer) clearInterval(trackTimer);
      trackTimer=done?null:setInterval(function(){ showTracking(token); },5000);
    });
  }
  if(qp.get('destino')||savedToken){
    document.getElementById('enderecoStep').hidden=true;
    document.getElementById('fGuest').hidden=false;
    document.getElementById('mapaPedir').hidden=false;
    document.getElementById('mapaNota').hidden=false;
    if(window.MJMap&&!mapaPronto){ mapaPronto=true;
      MJMap.init('mapaPedir',{origem:'Você / loja',destino:'Destino'}); }
  }
  if(savedToken) showTracking(savedToken);
  document.getElementById('fGuest').addEventListener('submit',function(e){
    e.preventDefault(); var v=vals(); if(v.origem.length<5||v.destino.length<5){ MJ.toast('Informe origem e destino completos (rua, número, bairro).'); return; }
    var btn=e.target.querySelector('button[type=submit],button.btn'); if(btn) btn.disabled=true;
    var call = v.tipo==='mototaxi' ? MJ.createGuestRide(v) : MJ.createGuestOrder(v);
    call.then(function(r){
      if(btn) btn.disabled=false;
      if(r.error||!r.data||!r.data.length){ MJ.toast('Não foi possível criar o pedido: '+MJ.errMsg(r.error)); return; }
      var rec=r.data[0];
      try{ history.replaceState(null,'',location.pathname+'?token='+encodeURIComponent(rec.tracking_token)); }catch(err){}
      MJ.toast('Pedido criado! Valor confirmado: '+MJ.brl(rec.price_total));
      showTracking(rec.tracking_token);
      document.getElementById('guestDone').scrollIntoView({behavior:'smooth'});
    });
  });
})();
