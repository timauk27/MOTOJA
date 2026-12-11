/* MotoJá v9 — app.js (banco real: Supabase projeto_motoja)
   Sessão, perfil, pedidos, lojas, motoristas e banners vêm do banco,
   protegidos por RLS. Nada de dado salvo só neste navegador como fonte
   principal: no navegador ficam apenas o token de acompanhamento do
   pedido guest (documentado em pedir.html) e a sessão do Supabase Auth
   (gerenciada pela biblioteca oficial).
   A chave usada é a publishable/anon (config.js); service_role nunca
   entra no navegador. */
(function () {
  'use strict';
  var CFG = window.MOTOJA_CONFIG || {};
  var PR = (CFG.PRICING || {});
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var brl = function (n) { return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(+n || 0); };
  var num = function (s) { return parseFloat(String(s == null ? '' : s).trim().replace(',', '.')); };
  var tt; function toast(m) { var t = $('#toast'); if (!t) { console.log(m); return; } t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(function () { t.classList.remove('on'); }, 4200); }
  function errMsg(error, fallback) {
    if (!error) return fallback || 'Algo deu errado. Tente de novo.';
    return error.message || error.error_description || fallback || 'Algo deu errado. Tente de novo.';
  }

  /* ---------- Cliente Supabase único ---------- */
  var client = null;
  function sb() {
    if (client) return client;
    if (!window.supabase || !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return null;
    client = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
    return client;
  }
  function supabaseReady() { return !!sb(); }
  function basePath() { return location.pathname.indexOf('/admin/') !== -1 ? '../' : ''; }

  /* ---------- Preço: estimativa na tela; quem manda é o servidor ---------- */
  function priceFor(km) {
    if (!(km > 0)) return null;
    var base = PR.basePrice || 10, baseKm = PR.baseKm || 2.5, extra = PR.perKmExtra == null ? 2 : PR.perKmExtra;
    var total = km <= baseKm ? base : Math.round((base + (km - baseKm) * extra) * 100) / 100;
    var driver = Math.round(total * ((PR.driverShare || 7.8) / base) * 100) / 100;
    return { total: total, driver: driver, company: Math.round((total - driver) * 100) / 100,
             counterAllowed: km > (PR.counterOfferAboveKm || 10) };
  }

  /* ---------- Status reais do banco ---------- */
  var STATUS = {
    created: ['Criado', 'pending'], waiting_driver: ['Aguardando motorista', 'pending'],
    requested: ['Solicitado', 'pending'], accepted: ['Aceito', 'transit'],
    preparing: ['Preparando', 'transit'], picked_up: ['Coletado', 'transit'],
    on_way: ['A caminho', 'transit'], in_progress: ['Em andamento', 'transit'],
    delivered: ['Entregue', 'delivered'], completed: ['Concluído', 'delivered'],
    cancelled: ['Cancelado', 'cancelled'], failed: ['Falhou', 'cancelled'],
    pending: ['Pendente', 'pending'], approved: ['Aprovado', 'approved'],
    rejected: ['Rejeitado', 'blocked'], suspended: ['Bloqueado', 'blocked']
  };
  function statusBadge(s) { var v = STATUS[s] || [s || '—', 'pending']; return '<span class="badge ' + v[1] + '">' + esc(v[0]) + '</span>'; }
  function payBadge(p) {
    if (p === 'paid') return '<span class="badge paid">Pago</span>';
    if (p === 'failed' || p === 'cancelled' || p === 'refunded') return '<span class="badge cancelled">' + esc(p === 'refunded' ? 'Estornado' : p === 'failed' ? 'Falhou' : 'Cancelado') + '</span>';
    return '<span class="badge waiting">Aguardando pagamento</span>';
  }
  function when(t) {
    var ms = typeof t === 'number' ? t : Date.parse(t);
    if (!isFinite(ms)) return '—';
    var m = Math.round((Date.now() - ms) / 60000);
    return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : new Date(ms).toLocaleDateString('pt-BR');
  }
  function shortId(id) { return id ? '#' + String(id).slice(0, 8) : '—'; }

  /* ---------- Sessão real + perfil/papel ---------- */
  var profileCache = null;
  function currentUser() {
    var c = sb(); if (!c) return Promise.resolve(null);
    return c.auth.getSession().then(function (r) {
      return (r.data && r.data.session && r.data.session.user) || null;
    }).catch(function () { return null; });
  }
  function currentProfile(force) {
    if (profileCache && !force) return Promise.resolve(profileCache);
    return currentUser().then(function (user) {
      if (!user) return null;
      return sb().from('profiles').select('id,email,full_name,phone,role,is_active')
        .eq('id', user.id).maybeSingle().then(function (r) {
          if (r.error || !r.data) return { user: user, profile: null, role: null,
            nome: (user.user_metadata && user.user_metadata.full_name) || user.email || 'Conta MotoJá',
            email: user.email || '' };
          profileCache = { user: user, profile: r.data, role: r.data.role,
            nome: r.data.full_name || user.email || 'Conta MotoJá', email: r.data.email || user.email || '' };
          return profileCache;
        });
    });
  }
  /* Guard assíncrono: sem sessão vai para o login (com retorno);
     admin só entra com profiles.role = 'admin' (RLS reforça no banco). */
  function guard(role) {
    return currentProfile().then(function (s) {
      if (!s || !s.user) {
        var next = encodeURIComponent(location.pathname.split('/').pop() + location.search);
        location.href = basePath() + 'login.html?next=' + next;
        return null;
      }
      if (role === 'admin' && s.role !== 'admin') {
        toast('Esta área é só do administrador do MotoJá.');
        location.href = basePath() + 'dashboard.html';
        return null;
      }
      return s;
    });
  }
  function logout() {
    profileCache = null;
    var c = sb();
    var done = function () { location.href = basePath() + 'login.html'; };
    if (!c) { done(); return Promise.resolve(); }
    return c.auth.signOut().then(done).catch(done);
  }
  function afterLoginUrl(s) {
    var next = new URLSearchParams(location.search).get('next');
    if (next && /^[a-z0-9._-]+\.html(\?.*)?$/i.test(next)) return next;
    if (s && s.role === 'admin') return 'admin/motoristas.html';
    if (s && s.role === 'driver') return 'motorista.html';
    return 'dashboard.html';
  }

  /* ---------- Login real (Supabase Auth) ---------- */
  function signInWithOAuth(provider) {
    var c = sb();
    if (!c) { toast('Conexão com o banco não carregou. Recarregue a página.'); return Promise.resolve({ error: { message: 'sem cliente' } }); }
    return c.auth.signInWithOAuth({ provider: provider,
      options: { redirectTo: location.origin + location.pathname.replace(/[^/]*$/, 'login.html') } })
      .then(function (r) {
        if (r.error) toast('Não foi possível entrar: ' + errMsg(r.error));
        return r;
      });
  }
  function signInWithOtp(phone) {
    var c = sb();
    if (!c) { toast('Conexão com o banco não carregou. Recarregue a página.'); return Promise.resolve({ error: { message: 'sem cliente' } }); }
    return c.auth.signInWithOtp({ phone: phone, options: { channel: (CFG.AUTH && CFG.AUTH.phone && CFG.AUTH.phone.channel) || 'whatsapp' } })
      .then(function (r) {
        if (r.error) toast('Não foi possível enviar o código: ' + errMsg(r.error));
        else toast('Código enviado. Digite o código recebido para entrar.');
        return r;
      });
  }
  function verifyOtp(phone, token) {
    return sb().auth.verifyOtp({ phone: phone, token: token, type: 'sms' });
  }
  function signInPassword(email, password) {
    return sb().auth.signInWithPassword({ email: email, password: password });
  }
  function signUp(email, password, fullName, phone) {
    return sb().auth.signUp({ email: email, password: password,
      options: { data: { full_name: fullName || '', phone: phone || '' },
                 emailRedirectTo: location.origin + location.pathname.replace(/[^/]*$/, 'login.html') } });
  }

  /* ---------- WhatsApp (mensagem pronta; número oficial pendente) ---------- */
  function waLink(text) {
    var n = String(CFG.WHATSAPP_NUMBER || '').replace(/\D/g, '');
    if (!n) return null; /* sem número oficial: nenhum botão de Zap aparece */
    return 'https://wa.me/' + n + '?text=' + encodeURIComponent(text);
  }
  function waMototaxi(nome, origem, destino) {
    return waLink('Olá! Quero chamar um mototáxi no MotoJá.\nNome: ' + (nome || '') + '\nDe (endereço): ' + (origem || '') + '\nPara (endereço): ' + (destino || ''));
  }
  function waEntrega(loja, retirada, destino, produto) {
    return waLink('Olá! Quero uma entrega no MotoJá.\nLoja/origem: ' + (loja || '') + '\nEndereço de retirada: ' + (retirada || '') + '\nCliente/destino: ' + (destino || '') + '\nProduto: ' + (produto || ''));
  }

  /* ---------- Pedido guest pelas RPCs (preço calculado no servidor) ---------- */
  function createGuestOrder(o) {
    return sb().rpc('create_guest_order', {
      p_guest_name: o.nome, p_guest_phone: o.tel,
      p_pickup_address: o.origem, p_dropoff_address: o.destino,
      p_distance_km: o.km, p_payment_method: o.pagamento || 'pix',
      p_store_id: o.storeId || null, p_notes: o.obs || null
    });
  }
  function createGuestRide(o) {
    return sb().rpc('create_guest_ride', {
      p_guest_name: o.nome, p_guest_phone: o.tel,
      p_origin_address: o.origem, p_destination_address: o.destino,
      p_distance_km: o.km, p_payment_method: o.pagamento || 'pix',
      p_notes: o.obs || null
    });
  }
  function guestTracking(token) {
    return sb().rpc('get_guest_tracking', { p_token: token });
  }

  /* ---------- Dispatch: chamada automática de motorista (v11) ----------
     O banco chama um motorista aprovado+online+livre por vez, 30s para
     aceitar; recusa/expiração chama o próximo. expireOffers() mantém a
     fila andando a partir de qualquer tela aberta (polling). */
  function expireOffers() {
    var c = sb(); if (!c) return Promise.resolve({ data: null, error: null });
    return c.rpc('expire_offers').catch(function () { return { data: null, error: null }; });
  }
  function driverSetOnline(online, lat, lng) {
    return sb().rpc('driver_set_online', {
      p_online: !!online,
      p_lat: lat == null ? null : lat,
      p_lng: lng == null ? null : lng
    });
  }
  function driverHeartbeat(lat, lng) {
    return sb().rpc('driver_heartbeat', {
      p_lat: lat == null ? null : lat,
      p_lng: lng == null ? null : lng
    });
  }
  function driverMyOffer() { return sb().rpc('driver_my_offer'); }
  function driverAcceptOffer(offerId) {
    return sb().rpc('driver_accept_offer', { p_offer_id: offerId });
  }
  function driverDeclineOffer(offerId) {
    return sb().rpc('driver_decline_offer', { p_offer_id: offerId });
  }
  function dispatchNext(orderId, rideId) {
    return sb().rpc('dispatch_next', {
      p_order_id: orderId || null, p_ride_id: rideId || null
    });
  }
  /* Motorista chamável de verdade: online E heartbeat fresco (< 90s). */
  function driverIsFresh(d) {
    return !!(d && d.is_online && d.last_seen_at &&
      (Date.now() - Date.parse(d.last_seen_at)) < 90000);
  }

  window.MJ = { $, $$, esc, brl, num, toast, errMsg, priceFor, statusBadge, payBadge, when, shortId,
    CFG: CFG, sb: sb, supabaseReady: supabaseReady, currentUser: currentUser,
    currentProfile: currentProfile, guard: guard, logout: logout, afterLoginUrl: afterLoginUrl,
    signInWithOAuth: signInWithOAuth, signInWithOtp: signInWithOtp, verifyOtp: verifyOtp,
    signInPassword: signInPassword, signUp: signUp,
    waLink: waLink, waMototaxi: waMototaxi, waEntrega: waEntrega,
    createGuestOrder: createGuestOrder, createGuestRide: createGuestRide, guestTracking: guestTracking,
    expireOffers: expireOffers, driverSetOnline: driverSetOnline,
    driverHeartbeat: driverHeartbeat, driverMyOffer: driverMyOffer,
    driverAcceptOffer: driverAcceptOffer, driverDeclineOffer: driverDeclineOffer,
    dispatchNext: dispatchNext, driverIsFresh: driverIsFresh };
})();
