/* Admin como ferramenta de gestão, itens 1 a 8: Agora, mapa,
   detalhe/dispatch, Pix manual/acerto, preço, ocorrências, lojas,
   relatórios CSV — tudo com admin_can por área na migration. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const app = ler('app.js');
const sql = ler('supabase/migration-gestao-admin-2026-12-14.sql');
const vercel = ler('vercel.json');

test('item 1: painel Agora com auto-refresh, som opcional e pausa', () => {
  const js = ler('js/admin-agora.js');
  const html = ler('admin/agora.html');
  for (const trecho of ['guardAdmin(\'agora\')', 'setInterval', '15000',
    'AudioContext', 'btnSom', 'adminSetOrdersPaused', 'nSemMotorista',
    'nContra', 'nAprovacao', 'nOnline', 'pause_message']) {
    assert.ok(js.includes(trecho) || html.includes(trecho), 'Agora sem: ' + trecho);
  }
  assert.ok(sql.includes('operation_settings'), 'migration sem operation_settings');
  assert.ok(sql.includes("admin_can('entregas', 'mexer')"), 'pausa sem trava entregas/mexer');
  assert.ok(sql.includes('guard_orders_paused'), 'pausa não barra pedido novo');
  assert.ok(ler('pedir.html').includes('avisoPausa'), 'cliente não vê mensagem de pausa');
  assert.ok(vercel.includes('"/agora.html"'), 'raiz do admin não abre no Agora');
});

test('item 2: mapa ao vivo Leaflet local com motoristas e pedidos', () => {
  const js = ler('js/admin-agora.js');
  const html = ler('admin/agora.html');
  assert.ok(html.includes('assets/vendor/leaflet-1.9.4/leaflet.js'), 'Leaflet não é local');
  assert.ok(!html.includes('unpkg') && !html.includes('jsdelivr'), 'CDN no mapa');
  for (const trecho of ['circleMarker', 'driverIsFresh', 'current_lat', 'pickup_lat']) {
    assert.ok(js.includes(trecho), 'mapa sem: ' + trecho);
  }
  /* Centro errado já abriu o mapa em área rural sem cidade. */
  assert.ok(js.includes('MAP_CENTER'), 'Agora não usa o centro da config');
  assert.ok(js.includes('setView(CENTRO_CIDADE, 15)'), 'Agora sem zoom urbano 15');
  assert.ok(!js.includes('-44.3103'), 'centro rural antigo voltou');
  assert.ok(ler('config.js').includes('MAP_CENTER: [-20.6708, -44.0658]'),
    'config sem centro de Entre Rios de Minas');
  assert.ok(ler('mapa.js').includes('[-20.6708, -44.0658]'), 'mapa público fora da cidade');
});

test('item 3: detalhe com timeline, reatribuir, cancelar com motivo, Zap, busca', () => {
  const js = ler('js/admin-entregas.js');
  const html = ler('admin/entregas.html');
  for (const trecho of ['dispatch_offers', 'recusou', 'ignorou / expirou',
    'adminReassignDriver', 'adminCancelJob', 'waPersonLink',
    'Zap do cliente', 'Zap do motorista', 'filtroStatus', 'busca']) {
    assert.ok(js.includes(trecho) || html.includes(trecho), 'Entregas sem: ' + trecho);
  }
  assert.ok(sql.includes('admin_reassign_driver'), 'migration sem reatribuir');
  assert.ok(sql.includes('cancel_reason'), 'migration sem motivo de cancelamento');
  assert.ok(sql.includes('mototaxi_authorized'), 'reatribuir fura trava do mototáxi');
});

test('item 4: confirmar Pix manual com comprovante e acerto semanal', () => {
  const js = ler('js/admin-financeiro.js');
  /* Pacote 3: Pix com referência + motivo e acerto semanal novo
     (adminWeeklySettlement) substituíram as chamadas antigas na
     tela; as RPCs antigas continuam na migration de gestão. */
  for (const trecho of ['adminConfirmPixWithReason', 'proof',
    'adminWeeklySettlement', 'semanaAnterior', 'Marcar acerto pago',
    'payout_status']) {
    assert.ok(js.includes(trecho), 'Financeiro sem: ' + trecho);
  }
  assert.ok(sql.includes("admin_can('financeiro', 'mexer')"), 'Pix/acerto sem trava financeiro');
  assert.ok(sql.includes('proof_note'), 'migration sem comprovante');
  assert.ok(sql.includes('payout_paid_by'), 'migration sem quem marcou repasse');
});

test('item 5: editor de preços grava pricing_config, mexer só total', () => {
  const js = ler('js/admin-financeiro.js');
  for (const trecho of ['adminUpdatePricing', 'prBase', 'prExtra', 'prContra',
    'só do admin total']) {
    assert.ok(js.includes(trecho), 'editor sem: ' + trecho);
  }
  assert.ok(sql.includes("admin_can('precos', 'mexer')"), 'preço sem trava precos/mexer');
  assert.ok(sql.includes('insert into public.pricing_config'), 'não grava pricing_config');
});

test('item 6: ocorrências em support_tickets ligadas ao pedido', () => {
  const js = ler('js/admin-ocorrencias.js');
  for (const trecho of ['guardAdmin(\'ocorrencias\')', 'adminCreateTicket',
    'adminUpdateTicket', 'acidente', 'orderId']) {
    assert.ok(js.includes(trecho), 'Ocorrências sem: ' + trecho);
  }
  assert.ok(sql.includes("admin_can('suporte', 'mexer')"), 'ocorrência sem trava suporte');
  assert.ok(sql.includes('support_tickets'), 'migration sem support_tickets');
});

test('item 7: lojas aprovar, ativar/desativar, cadastrar assistido', () => {
  const js = ler('js/admin-lojas.js');
  for (const trecho of ['guardAdmin(\'lojas\')', 'adminCreateStore',
    'adminReviewStore', 'adminSetStoreActive', 'atendimento assistido']) {
    assert.ok(js.includes(trecho), 'Lojas sem: ' + trecho);
  }
  for (const trecho of ['approval_status', 'admin_create_store',
    'admin_review_store', 'admin_set_store_active']) {
    assert.ok(sql.includes(trecho), 'migration lojas sem: ' + trecho);
  }
});

test('item 8: relatórios por dia/motorista/loja com CSV', () => {
  const js = ler('js/admin-relatorios.js');
  for (const trecho of ['guardAdmin(\'relatorios\')', 'porDia', 'porMotorista',
    'porLoja', 'text/csv', 'csvGeral', 'Blob']) {
    assert.ok(js.includes(trecho), 'Relatórios sem: ' + trecho);
  }
});

test('áreas novas no menu com teto derivado, sem script inline', () => {
  for (const area of ['agora', 'lojas', 'ocorrencias', 'relatorios']) {
    assert.ok(app.includes("'" + area + "'"), 'app.js sem área ' + area);
  }
  assert.ok(app.includes('out.agora ='), 'Agora sem teto de entregas');
  assert.ok(app.includes('out.lojas ='), 'Lojas sem teto de motoristas');
  assert.ok(app.includes('out.relatorios ='), 'Relatórios sem teto');
  for (const pagina of ['agora', 'lojas', 'ocorrencias', 'relatorios',
    'entregas', 'financeiro']) {
    const html = ler('admin/' + pagina + '.html');
    assert.ok(!/<script(?![^>]*src=)/.test(html), pagina + ' com script inline');
    assert.ok(!/ on\w+=/.test(html), pagina + ' com handler inline');
    assert.ok(vercel.includes(pagina), 'vercel sem rota ' + pagina);
  }
  assert.ok(sql.includes('admin_can não existe'), 'migration sem pré-voo');
  assert.ok(!sql.includes('is_admin()'), 'migration nova usando is_admin()');
});
