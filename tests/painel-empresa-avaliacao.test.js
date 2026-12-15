/* Painel da empresa (favoritos, repetir, recorrentes, extrato) e
   avaliação pós-entrega — garantias estáticas de honestidade:
   fallback local avisado, recorrente manual, RPC de avaliação com
   fallback sem fingir sucesso e token nunca guardado. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');

test('dashboard: favoritos e recorrentes tentam a tabela e caem no aparelho por usuário', () => {
  const js = ler('js/dashboard.js');
  assert.match(js, /store_favorite_addresses/);
  assert.match(js, /store_recurring_orders/);
  assert.match(js, /mj_store_favs_' \+ uid/);
  assert.match(js, /mj_store_recurring_' \+ uid/);
  assert.match(js, /só neste aparelho/);
  assert.match(js, /Salvo na sua conta/);
});

test('dashboard: recorrente é lembrete manual, sem promessa de disparo automático', () => {
  const html = ler('dashboard.html');
  assert.match(html, /lembrete manual/);
  assert.match(html, /Não dispara pedido sozinho/);
  assert.match(html, /Usar agora|usar agora/i);
  const js = ler('js/dashboard.js');
  assert.match(js, /rec-usar/);
  assert.match(js, /preencherFormulario/);
  assert.match(js, /nada foi enviado ainda/);
});

test('dashboard: repetir última entrega e extrato 7/30 dias a partir de orders', () => {
  const html = ler('dashboard.html');
  for (const id of ['ultimaEntrega', 'favLista', 'recLista', 'ex7', 'ex30', 'exTotal', 'exEntregues', 'exCanceladas', 'exMedia', 'exLista']) {
    assert.ok(html.includes(`id="${id}"`), `faltou #${id} no dashboard.html`);
  }
  assert.match(html, /Não é nota fiscal nem cobrança automática/);
  const js = ler('js/dashboard.js');
  assert.match(js, /extratoDias = 7/);
  assert.match(js, /extratoDias = 30/);
  assert.match(js, /from\('orders'\)/);
});

test('histórico: atalhos 7/30 dias e repetir pelo dashboard', () => {
  const html = ler('historico.html');
  for (const id of ['q7', 'q30', 'qLimpar']) assert.ok(html.includes(`id="${id}"`), id);
  const js = ler('js/historico.js');
  assert.match(js, /dashboard\.html\?repetir=/);
  assert.match(ler('js/dashboard.js'), /get\('repetir'\)/);
});

test('pedir: avaliação 1-5 chama rate_guest_job e é honesta se a RPC não existir', () => {
  const js = ler('js/pedir.js');
  assert.match(js, /rpc\('rate_guest_job',\{p_token:token,p_rating:notaSelecionada/);
  assert.match(js, /p_comment:/);
  assert.match(js, /status==='delivered'\|\|t\.status==='completed'|t\.status!=='delivered'&&t\.status!=='completed'/);
  assert.match(js, /sua nota não foi registrada/);
  assert.match(js, /data-nota/);
});

test('pedir: token de acompanhamento nunca é guardado no aparelho', () => {
  const js = ler('js/pedir.js');
  assert.doesNotMatch(js, /localStorage\.setItem\([^)]*token/i);
  assert.doesNotMatch(js, /sessionStorage\.setItem\([^)]*token/i);
});
