/* Testes de api/rota.js (handler) só nos caminhos sem rede:
   método errado e origem = destino (rejeita antes de geocodificar). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const handler = require('../api/rota');

function fakeRes() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(nome, valor) { this.headers[nome] = valor; return this; },
    status(codigo) { this.statusCode = codigo; return this; },
    json(corpo) { this.body = corpo; return this; },
  };
}

test('rota handler: GET responde 405 com Allow: POST', async () => {
  const res = fakeRes();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.body.ok, false);
  assert.equal(res.headers.Allow, 'POST');
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('rota handler: origem igual ao destino responde 400 sem rede', async () => {
  const res = fakeRes();
  await handler({
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.99' },
    body: { origem: 'Rua A, 100', destino: 'rua a, 100' },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.ok, false);
  assert.match(res.body.error, /mesmo endereço/);
});
