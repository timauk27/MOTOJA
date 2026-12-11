/* MotoJá v3 — app.js (MODO DE TESTE, localStorage)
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

  /* Preço — nunca inventa valor acima de 2,5 km */
  function priceFor(km) {
    if (!(km > 0)) return null;
    if (km <= (PR.baseKm || 2.5)) return { total: PR.basePrice || 10, confirmed: true };
    if (PR.perKmExtra == null) return { total: null, confirmed: false };
    return { total: Math.round(((PR.basePrice || 10) + (km - (PR.baseKm || 2.5)) * PR.perKmExtra) * 100) / 100, confirmed: true };
  }

  /* Dados de demonstração (seed, só na primeira vez) */
  function seed() {
    if (ls.get('seeded', false)) return;
    ls.set('drivers', [
      { id: 'd1', nome: 'João Silva', cpf: '123.456.789-00', cnh: '01234567890', placa: 'ABC1D23', foto: 'foto-joao.jpg', status: 'approved', online: true, entregas: 128, avaliacao: 4.9 },
      { id: 'd2', nome: 'Ana Souza', cpf: '987.654.321-00', cnh: '09876543210', placa: 'XYZ2E45', foto: 'foto-ana.jpg', status: 'approved', online: true, entregas: 96, avaliacao: 4.8 },
      { id: 'd3', nome: 'Carlos Mendes', cpf: '111.222.333-44', cnh: '01112223334', placa: 'DEF3G67', foto: 'foto-carlos.jpg', status: 'pending', online: false, entregas: 0, avaliacao: null }
    ]);
    var now = Date.now();
    ls.set('deliveries', [
      { id: 'MJ-1005', store: 'Padaria Pão Quente', origem: 'Rua das Flores, 120 — Centro', destino: 'Rua São José, 45 — Centro', km: 1.8, total: 10.00, status: 'PENDING', payStatus: 'WAITING_PAYMENT', driver: null, counter: null, createdAt: now - 8 * 60000, obs: 'Pão francês e bolo, entregar na portaria.' },
      { id: 'MJ-1004', store: 'Mercado Central', origem: 'Av. Brasil, 800 — Centro', destino: 'Rua do Rosário, 210 — São José', km: 2.2, total: 10.00, status: 'COUNTER_OFFER', payStatus: 'WAITING_PAYMENT', driver: 'João Silva', counter: 12.00, createdAt: now - 32 * 60000, obs: 'Compras do mês, 3 sacolas.' },
      { id: 'MJ-1003', store: 'Farmácia Vida', origem: 'Praça da Matriz, 15 — Centro', destino: 'Rua Tiradentes, 90 — Alto do Rosário', km: 2.4, total: 10.00, status: 'IN_TRANSIT', payStatus: 'PAID', driver: 'Ana Souza', counter: null, createdAt: now - 55 * 60000, obs: 'Remédio, entregar com urgência.' },
      { id: 'MJ-1002', store: 'Padaria Pão Quente', origem: 'Rua das Flores, 120 — Centro', destino: 'Rua das Palmeiras, 300 — Bela Vista', km: 2.0, total: 10.00, status: 'DELIVERED', payStatus: 'PAID', driver: 'João Silva', counter: null, createdAt: now - 26 * 3600000, obs: '' },
      { id: 'MJ-1001', store: 'Mercado Central', origem: 'Av. Brasil, 800 — Centro', destino: 'Rua das Acácias, 12 — Centro', km: 3.1, total: null, status: 'CANCELLED', payStatus: 'WAITING_PAYMENT', driver: null, counter: null, createdAt: now - 50 * 3600000, obs: 'Cancelada pela loja — cliente desistiu.' }
    ]);
    ls.set('company', { nome: 'Padaria Pão Quente', razao: 'Padaria Pão Quente LTDA', cnpj: '12.345.678/0001-90', tel: '(31) 90000-0000', email: 'loja@demo.com', endereco: 'Rua das Flores, 120 — Centro, Entre Rios de Minas - MG', lat: '-20.6700', lng: '-44.0600' });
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

  window.MJ = { $, $$, esc, brl, num, ls, toast, priceFor, getDeliveries, getDrivers,
    saveDeliveries, saveDrivers, session, logout, guard, statusBadge, when, CFG: CFG,
    payBadge: function (p) { return p === 'PAID' ? '<span class="badge paid">Pago</span>' : '<span class="badge waiting">Aguardando Pix</span>'; } };
})();
