/* Testes de api/health.js com req/res fake — sem rede e sem banco. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const handler = require('../api/health');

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

test('health: GET responde 200 com ok e sem cache', () => {
  const res = fakeRes();
  handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.service, 'motoja');
  assert.equal(res.body.check, 'health');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.match(res.headers['Content-Type'], /application\/json/);
  assert.ok(!Number.isNaN(Date.parse(res.body.timestamp)), 'timestamp ISO válido');
});

test('health: HEAD também é aceito', () => {
  const res = fakeRes();
  handler({ method: 'HEAD', headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
});

test('health: método diferente de GET/HEAD responde 405 com Allow', () => {
  for (const metodo of ['POST', 'PUT', 'DELETE']) {
    const res = fakeRes();
    handler({ method: metodo, headers: {} }, res);
    assert.equal(res.statusCode, 405, metodo);
    assert.equal(res.body.ok, false, metodo);
    assert.equal(res.headers.Allow, 'GET, HEAD', metodo);
    assert.equal(res.headers['Cache-Control'], 'no-store', metodo);
  }
});

test('health: sem env da Vercel, environment é "local" e region é null', () => {
  const envAntes = process.env.VERCEL_ENV;
  const regiaoAntes = process.env.VERCEL_REGION;
  delete process.env.VERCEL_ENV;
  delete process.env.VERCEL_REGION;
  try {
    const res = fakeRes();
    handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.body.environment, 'local');
    assert.equal(res.body.region, null);
  } finally {
    if (envAntes !== undefined) process.env.VERCEL_ENV = envAntes;
    if (regiaoAntes !== undefined) process.env.VERCEL_REGION = regiaoAntes;
  }
});

test('health: não vaza segredo nem nome de variável sensível', () => {
  const res = fakeRes();
  handler({ method: 'GET', headers: {} }, res);
  assert.deepEqual(
    Object.keys(res.body).sort(),
    ['check', 'environment', 'ok', 'region', 'service', 'timestamp']
  );
});
