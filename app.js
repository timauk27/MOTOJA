/* MotoJá v6 — app.js (MODO DE TESTE, localStorage)
   Nada aqui está conectado ao Supabase de verdade: SUPABASE_URL/ANON_KEY
   estão vazias em config.js. Sessão, empresas, motoristas e entregas são
   dados de demonstração salvos só neste navegador (prefixo mj3_).
   Status usados (adaptados do schema.sql — deliveries/payments):
   entrega: PENDING, COUNTER_OFFER, WAITING_PAYMENT, PAID, IN_TRANSIT,
            DELIVERED, CANCELLED
   pagamento: WAITING_PAYMENT (aguardando Pix) / PAID (pago)
   motorista: pending / approved / suspended (bloqueado) */
(function () {
  'use strict';
  var CFG = window.MOTOJA_CONFIG || {};
  var PR = (CFG.PRICING || {});
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var brl = function (n) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(+n || 0); };
  var num = function (s) { return parseFloat(String(s == null ? '' : s).trim().replace(',', '.')); };
  var ls = {
    get: function (k, d) { try { var v = localStorage.getItem('mj3_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('mj3_' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('mj3_' + k); } catch (e) {} }
  };
  var tt; function toast(m) { var t = $('#toast'); if (!t) return; t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, 3000); }

  /* Preço da tabela: R$ 10 até 2,5 km + R$ 2,00/km extra (config.js).
     Contraproposta só fora da tabela: acima de 10 km ou carga especial. */
  function priceFor(km) {
    if (!(km > 0)) return null;
    var base = PR.basePrice || 10, baseKm = PR.baseKm || 2.5, extra = PR.perKmExtra == null ? 2 : PR.perKmExtra;
    var total = km <= baseKm ? base : Math.round((base + (km - baseKm) * extra) * 100) / 100;
    return { total: total, confirmed: true, counterAllowed: km > (PR.counterOfferAboveKm || 10) };
  }

  /* Dados de demonstração (seed, só na primeira vez) */
  function seed() {
    if (ls.get('seeded', false)) return;
    ls.set('drivers', [
      { id: 'd1', nome: 'João Silva', cpf: '***.***.***-**', cnh: '***********', placa: 'ABC1D23', foto: 'foto-joao.jpg', status: 'approved', online: true, entregas: 0, avaliacao: null },
      { id: 'd2', nome: 'Ana Souza', cpf: '***.***.***-**', cnh: '***********', placa: 'XYZ2E45', foto: 'foto-ana.jpg', status: 'approved', online: true, entregas: 0, avaliacao: null },
      { id: 'd3', nome: 'Carlos Mendes', cpf: '***.***.***-**', cnh: '***********', placa: 'DEF3G67', foto: 'foto-carlos.jpg', status: 'pending', online: false, entregas: 0, avaliacao: null }
    ]);
    var now = Date.now();
    ls.set('deliveries', [
      { id: 'MJ-1005', store: 'Padaria Pão Quente', origem: 'Rua das Flores, 120 — Centro', destino: 'Rua São José, 45 — Centro', km: 1.8, total: 10.00, status: 'PENDING', payStatus: 'WAITING_PAYMENT', driver: null, counter: null, createdAt: now - 8 * 60000, obs: 'Pão francês e bolo, entregar na portaria.' },
      { id: 'MJ-1004', store: 'Mercado Central', origem: 'Av. Brasil, 800 — Centro', destino: 'Estrada rural, km 12 — zona rural (fora da tabela)', km: 12, total: 29.00, status: 'COUNTER_OFFER', payStatus: 'WAITING_PAYMENT', driver: 'João Silva', counter: 34.00, createdAt: now - 32 * 60000, obs: 'Fora da tabela (>10 km): contraproposta permitida.' },
      { id: 'MJ-1003', store: 'Farmácia Vida', origem: 'Praça da Matriz, 15 — Centro', destino: 'Rua Tiradentes, 90 — Alto do Rosário', km: 2.4, total: 10.00, status: 'IN_TRANSIT', payStatus: 'PAID', driver: 'Ana Souza', counter: null, createdAt: now - 55 * 60000, obs: 'Remédio, entregar com urgência.' },
      { id: 'MJ-1002', store: 'Padaria Pão Quente', origem: 'Rua das Flores, 120 — Centro', destino: 'Rua das Palmeiras, 300 — Bela Vista', km: 2.0, total: 10.00, status: 'DELIVERED', payStatus: 'PAID', driver: 'João Silva', counter: null, createdAt: now - 26 * 3600000, obs: '' },
      { id: 'MJ-1001', store: 'Mercado Central', origem: 'Av. Brasil, 800 — Centro', destino: 'Rua das Acácias, 12 — Centro', km: 3.1, total: 11.20, status: 'CANCELLED', payStatus: 'WAITING_PAYMENT', driver: null, counter: null, createdAt: now - 50 * 3600000, obs: 'Cancelada pela loja — cliente desistiu.' }
    ]);
    ls.set('company', { nome: 'Padaria Pão Quente', razao: 'Padaria Pão Quente LTDA', cnpj: '**.***.***/****-** (demonstração)', tel: '(31) 90000-0000', email: 'loja@demo.com', endereco: 'Rua das Flores, 120 — Centro, Entre Rios de Minas - MG', lat: '-20.6700', lng: '-44.0600' });
    ls.set('accounts', [
      { email: 'loja@demo.com', pass: 'demo123', role: 'store', nome: 'Padaria Pão Quente' },
      { email: 'admin@demo.com', pass: 'admin123', role: 'admin', nome: 'Admin MotoJá' }
    ]);
    ls.set('seeded', true);
  }
  seed();

  var STATUS = {
    PENDING: ['Pendente', 'pending'], COUNTER_OFFER: ['Contraproposta', 'counter'],
    WAITING_PAYMENT: ['Aguardando Pix', 'waiting'], PAID: ['Pago', 'paid'],
    IN_TRANSIT: ['A caminho', 'transit'], DELIVERED: ['Entregue', 'delivered'],
    CANCELLED: ['Cancelada', 'cancelled']
  };
  function statusBadge(s) { var v = STATUS[s] || [s, 'pending']; return '<span class="badge ' + v[1] + '">' + esc(v[0]) + '</span>'; }
  function getDeliveries() { return ls.get('deliveries', []); }
  function getDrivers() { return ls.get('drivers', []); }
  function saveDeliveries(d) { ls.set('deliveries', d); }
  function saveDrivers(d) { ls.set('drivers', d); }
  function session() { return ls.get('session', null); }
  function logout() { ls.del('session'); location.href = 'login.html'; }
  function guard(role) {
    var s = session();
    if (!s) { location.href = 'login.html'; return null; }
    if (role === 'admin' && s.role !== 'admin') { location.href = 'dashboard.html'; return null; }
    return s;
  }
  function when(t) { var m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : 'há ' + Math.round(m / 60) + ' h'; }


  /* ---------- Login rápido (Supabase Auth) — placeholders honestos ----------
     Código pronto para produção; em modo teste (sem SUPABASE_URL/ANON_KEY)
     NENHUM login social acontece de verdade e o aviso abaixo é mostrado.
     Produção: carregar @supabase/supabase-js, criar client com URL+ANON key e:
       supabase.auth.signInWithOAuth({ provider: 'google'|'facebook',
         options: { redirectTo: location.origin + '/login.html' } })
       supabase.auth.signInWithOtp({ phone: '+55...', options: { channel: 'whatsapp' } })
     Segredos (Google client secret / Meta app secret) ficam SÓ no painel do
     Supabase, nunca neste arquivo. */
  function supabaseReady() { return !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY); }
  function authNotReady(name) {
    toast(name + ' ainda não está ligado (modo de teste). Configure no Supabase Auth para ativar. Por enquanto, use o login de demonstração abaixo.');
    return { ok: false, reason: 'not_configured' };
  }
  function signInWithOAuth(provider) {
    if (!supabaseReady() || !window.supabase) return authNotReady(provider === 'google' ? 'Login com Google' : 'Login com Facebook');
    var client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    return client.auth.signInWithOAuth({ provider: provider, options: { redirectTo: location.origin + '/login.html' } });
  }
  function signInWithOtp(phone) {
    if (!supabaseReady() || !window.supabase) return authNotReady('Login por WhatsApp/telefone');
    var client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    return client.auth.signInWithOtp({ phone: phone, options: { channel: 'whatsapp' } });
  }
  /* ---------- WhatsApp (bot/atendimento) ---------- */
  function waLink(text) {
    var n = String(CFG.WHATSAPP_NUMBER || '5500000000000').replace(/\D/g, '');
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
  }
  function waMototaxi(nome, origem, destino) {
    return waLink('Olá! Quero chamar um mototáxi no MotoJá.\nNome: ' + (nome||'') + '\nDe (endereço): ' + (origem||'') + '\nPara (endereço): ' + (destino||''));
  }
  function waEntrega(loja, retirada, destino, produto) {
    return waLink('Olá! Quero uma entrega no MotoJá.\nLoja/origem: ' + (loja||'') + '\nEndereço de retirada: ' + (retirada||'') + '\nCliente/destino: ' + (destino||'') + '\nProduto: ' + (produto||''));
  }
  /* ---------- Pedido guest (passageiro/cliente sem conta) ---------- */
  function guestOrder(o) {
    var pr = priceFor(o.km);
    var rec = Object.assign({ id: 'MJ-' + Math.floor(1000 + Math.random()*9000), guest: true,
      status: 'PENDING', payStatus: 'WAITING_PAYMENT', createdAt: Date.now(),
      total: pr ? pr.total : null, counter: null, driver: null }, o);
    var dels = getDeliveries(); dels.unshift(rec); saveDeliveries(dels);
    ls.set('lastGuestOrder', rec.id);
    return rec;
  }

  window.MJ = { $, $$, esc, brl, num, ls, toast, priceFor, getDeliveries, getDrivers,
    saveDeliveries, saveDrivers, session, logout, guard, statusBadge, when, CFG: CFG,
    signInWithOAuth, signInWithOtp, supabaseReady, waLink, waMototaxi, waEntrega, guestOrder,
    payBadge: function (p) { return p === 'PAID' ? '<span class="badge paid">Pago</span>' : '<span class="badge waiting">Aguardando Pix</span>'; } };
})();
