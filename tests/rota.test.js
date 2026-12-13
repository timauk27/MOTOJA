/* Testes das funções puras de api/_rota.js — sem rede e sem banco.
   calcularRota só é exercitado no caminho que rejeita antes de qualquer
   chamada externa (origem = destino). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const rota = require('../api/_rota');

test('_rota exporta a API esperada', () => {
  for (const nome of ['calcularRota', 'estimativaPreco', 'rateLimitOk', 'ipDoPedido', 'erroUsuario']) {
    assert.equal(typeof rota[nome], 'function', nome);
  }
});

test('estimativaPreco: até 2,5 km é a tarifa base de R$ 10', () => {
  assert.deepEqual(rota.estimativaPreco(0.5), { price_total: 10, counter_offer_required: false });
  assert.deepEqual(rota.estimativaPreco(2.5), { price_total: 10, counter_offer_required: false });
});

test('estimativaPreco: acima de 2,5 km cobra R$ 2,00 por km extra', () => {
  assert.equal(rota.estimativaPreco(3.5).price_total, 12);
  assert.equal(rota.estimativaPreco(5).price_total, 15);
  assert.equal(rota.estimativaPreco(10).price_total, 25);
});

test('estimativaPreco: arredonda para centavos', () => {
  // 10 + (3,333 - 2,5) * 2 = 11,666 -> 11,67
  assert.equal(rota.estimativaPreco(3.333).price_total, 11.67);
});

test('estimativaPreco: contraproposta só acima de 10 km', () => {
  assert.equal(rota.estimativaPreco(10).counter_offer_required, false);
  assert.equal(rota.estimativaPreco(10.01).counter_offer_required, true);
});

test('rateLimitOk: permite até o limite e barra o excedente', () => {
  const ip = '203.0.113.10'; // IP só deste teste (o estado é do módulo)
  assert.equal(rota.rateLimitOk(ip, 3, 60000), true);
  assert.equal(rota.rateLimitOk(ip, 3, 60000), true);
  assert.equal(rota.rateLimitOk(ip, 3, 60000), true);
  assert.equal(rota.rateLimitOk(ip, 3, 60000), false);
});

test('rateLimitOk: IPs diferentes têm janelas independentes', () => {
  assert.equal(rota.rateLimitOk('203.0.113.11', 1, 60000), true);
  assert.equal(rota.rateLimitOk('203.0.113.12', 1, 60000), true);
  assert.equal(rota.rateLimitOk('203.0.113.11', 1, 60000), false);
});

test('ipDoPedido: usa o primeiro IP do x-forwarded-for', () => {
  const req = { headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }, socket: {} };
  assert.equal(rota.ipDoPedido(req), '198.51.100.7');
});

test('ipDoPedido: sem header, cai para o socket; sem socket, "desconhecido"', () => {
  assert.equal(
    rota.ipDoPedido({ headers: {}, socket: { remoteAddress: '192.0.2.5' } }),
    '192.0.2.5'
  );
  assert.equal(rota.ipDoPedido({ headers: {} }), 'desconhecido');
});

test('erroUsuario: erro público com status 400', () => {
  const e = rota.erroUsuario('mensagem para o cliente');
  assert.ok(e instanceof Error);
  assert.equal(e.message, 'mensagem para o cliente');
  assert.equal(e.status, 400);
  assert.equal(e.publica, true);
});

test('calcularRota: origem igual ao destino rejeita sem ir à rede', async () => {
  await assert.rejects(
    rota.calcularRota('Rua A, 100', '  rua a, 100 '),
    (e) => e.status === 400 && /mesmo endereço/.test(e.message)
  );
});
