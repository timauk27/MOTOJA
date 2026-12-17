(function () {
  'use strict';
  var busca = document.getElementById('busca');
  var box = document.getElementById('stores');
  var empty = document.getElementById('storesEmpty');
  var catAtual = 'todas';
  var SEG = {food:['comida','Comida','cover-food','🍽'],market:['mercado','Mercado','cover-market','🛒'],
             pharmacy:['farmacia','Farmácia','cover-pharm','💊'],other:['outros','Outros','cover-other','📦']};
  function norm(s){return (s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
  function filtrar(){
    var q=norm(busca.value.trim()), vis=0;
    Array.prototype.forEach.call(box.children,function(card){
      var show=(catAtual==='todas'||card.getAttribute('data-cat')===catAtual)&&(!q||norm(card.getAttribute('data-name')).indexOf(q)!==-1);
      card.hidden=!show; if(show)vis++;
    });
    empty.hidden=vis!==0;
    if(!vis) empty.textContent='Nenhuma loja nessa busca ou categoria ainda.';
  }
  /* Lojas reais do banco (RLS libera as ativas com vitrine habilitada). */
  if(window.MJ&&MJ.sb()){
    MJ.sb().from('stores').select('id,name,segment,address,city,is_open')
      .eq('is_active',true).eq('menu_enabled',true).order('name').limit(60)
      .then(function(r){
        var rows=(r&&r.data)||[];
        if(rows.length){
          document.getElementById('lojas').hidden=false;
          document.getElementById('categoriasSec').hidden=false;
          document.getElementById('leva-e-traz').hidden=true;
        }
        box.innerHTML=rows.map(function(s){
          var seg=SEG[s.segment]||SEG.other;
          return '<article class="store" data-cat="'+seg[0]+'" data-name="'+MJ.esc(norm(s.name+' '+seg[1]+' '+(s.address||'')))+'">'
            +'<div class="store-cover '+seg[2]+'"><span class="store-badge">Entrega MotoJá</span><span class="store-emoji-ico" aria-hidden="true">'+seg[3]+'</span></div>'
            +'<div class="store-body"><h3>'+MJ.esc(s.name)+'</h3><p class="store-meta">'+seg[1]+' · '+MJ.esc(s.city||'Entre Rios de Minas')+(s.is_open?' · aberta':' · fechada agora')+'</p>'
            +'<p class="store-delivery"><strong>R$ 10,00</strong><span>até 2,5 km · +R$ 2,00/km extra</span></p>'
            +'<p><a href="pedir.html?tipo=entrega&origem='+encodeURIComponent(s.address||s.name)+'">Pedir entrega desta loja →</a></p></div></article>';
        }).join('');
        filtrar();
      }).catch(function(){ filtrar(); });
  }
  document.getElementById('buscaForm').addEventListener('submit',function(e){
    e.preventDefault(); filtrar();
    document.getElementById('lojas').scrollIntoView({behavior:'smooth'});
  });
  busca.addEventListener('input',filtrar);
  document.getElementById('cats').addEventListener('click',function(e){
    var btn=e.target.closest('.cat'); if(!btn)return;
    catAtual=btn.getAttribute('data-cat');
    Array.prototype.forEach.call(this.children,function(b){
      var on=b===btn; b.classList.toggle('is-on',on); b.setAttribute('aria-pressed',on);
    });
    filtrar();
  });
  var priceEl=document.getElementById('ridePrice'),infoEl=document.getElementById('rideInfo');
  document.getElementById('rideCotar').addEventListener('click',function(){
    var origem=document.getElementById('rideFrom').value.trim();
    var destino=document.getElementById('rideTo').value.trim();
    if(origem.length<5||destino.length<5){priceEl.textContent='—';infoEl.textContent='Informe origem e destino completos (rua, número, bairro).';return;}
    infoEl.textContent='Localizando endereços e calculando a rota…';
    MJ.quoteRoute(origem,destino).then(function(r){
      if(r.error){priceEl.textContent='—';infoEl.textContent=MJ.errMsg(r.error);return;}
      priceEl.textContent=MJ.brl(r.data.price_total);
      infoEl.textContent=String(r.data.distance_km).replace('.',',')+' km de rota calculada no servidor'
        +(r.data.counter_offer_required?' · fora da tabela: negociação necessária':'');
    });
  });
  document.getElementById('rideForm').addEventListener('submit',function(e){
    e.preventDefault();
    var q=new URLSearchParams({tipo:'mototaxi',
      origem:document.getElementById('rideFrom').value.trim(),
      destino:document.getElementById('rideTo').value.trim()});
    window.location.href='pedir.html?'+q.toString();
  });
})();

(function () {
  var tabs = document.querySelectorAll('.aud-tab');
  var panels = document.querySelectorAll('.aud-panel');
  if (!tabs.length || !panels.length) return;
  function activate(target) {
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-aud') === target;
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panels.forEach(function (p) {
      var on = p.getAttribute('data-aud-panel') === target;
      p.hidden = !on;
    });
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      activate(t.getAttribute('data-aud'));
    });
  });
})();

(function () {
  var items = document.querySelectorAll('.leva-card, .step4, .band, .social-card, .driver-strip');
  if (!items.length) return;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) {
    items.forEach(function (el) { el.classList.add('is-in'); });
    return;
  }
  var delays = [0, 55, 100, 135];
  items.forEach(function (el) {
    el.classList.add('mj-reveal');
    var parent = el.parentElement;
    if (parent) {
      var idx = Array.prototype.indexOf.call(parent.children, el);
      if (idx > 0 && idx < delays.length) {
        el.style.transitionDelay = delays[idx] + 'ms';
      }
    }
  });
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -24px 0px' });
  items.forEach(function (el) { io.observe(el); });
})();
