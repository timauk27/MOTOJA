/* Testes dos handlers push/notificationclick do sw.js, carregando o
   arquivo num contexto fake (sem navegador, sem rede, sem segredo). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function carregarSw() {
  const handlers = {};
  const mostradas = [];
  const self = {
    location: { origin: 'https://motoja.eaclique.com.br' },
    addEventListener(nome, fn) { handlers[nome] = fn; },
    registration: {
      showNotification(titulo, opcoes) {
        mostradas.push({ titulo, opcoes });
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () => Promise.resolve([]),
      openWindow: (url) => Promise.resolve({ url }),
      claim: () => Promise.resolve(),
    },
    skipWaiting: () => Promise.resolve(),
  };
  const codigo = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  vm.runInNewContext(codigo, { self, URL, console });
  return { handlers, mostradas, self };
}

function eventoPush(payload) {
  let promessa;
  return {
    data: payload === null ? null : {
      json: () => payload,
      text: () => JSON.stringify(payload),
    },
    waitUntil(p) { promessa = p; },
    get promessa() { return promessa; },
  };
}

test('sw registra handlers de push e notificationclick', () => {
  const { handlers } = carregarSw();
  assert.equal(typeof handlers.push, 'function');
  assert.equal(typeof handlers.notificationclick, 'function');
  assert.equal(typeof handlers.fetch, 'function');
});

test('push com payload JSON mostra título/corpo e guarda a URL interna', async () => {
  const { handlers, mostradas } = carregarSw();
  const ev = eventoPush({
    title: 'Nova chamada',
    body: 'Abra o MotoJá para ver.',
    url: '/motorista.html',
    tag: 'oferta-123',
  });
  handlers.push(ev);
  await ev.promessa;
  assert.equal(mostradas.length, 1);
  assert.equal(mostradas[0].titulo, 'Nova chamada');
  assert.equal(mostradas[0].opcoes.body, 'Abra o MotoJá para ver.');
  assert.equal(mostradas[0].opcoes.tag, 'oferta-123');
  assert.equal(mostradas[0].opcoes.data.url, '/motorista.html');
});

test('push sem payload ainda mostra notificação (exigência do iOS)', async () => {
  const { handlers, mostradas } = carregarSw();
  const ev = eventoPush(null);
  handlers.push(ev);
  await ev.promessa;
  assert.equal(mostradas.length, 1);
  assert.equal(mostradas[0].titulo, 'MotoJá');
  assert.equal(mostradas[0].opcoes.data.url, '/');
});

test('push com URL externa é reduzido para a home', async () => {
  const { handlers, mostradas } = carregarSw();
  for (const url of ['https://exemplo.com/x', '//exemplo.com/x', 'javascript:alert(1)']) {
    const ev = eventoPush({ title: 'x', url });
    handlers.push(ev);
    await ev.promessa;
  }
  assert.deepEqual(mostradas.map((m) => m.opcoes.data.url), ['/', '/', '/']);
});

test('notificationclick sem janela aberta abre a URL do payload', async () => {
  const { handlers, self } = carregarSw();
  let aberta = null;
  self.clients.openWindow = (url) => { aberta = url; return Promise.resolve(); };
  let promessa;
  let fechou = false;
  handlers.notificationclick({
    notification: {
      data: { url: '/motorista.html' },
      close() { fechou = true; },
    },
    waitUntil(p) { promessa = p; },
  });
  await promessa;
  assert.equal(fechou, true);
  assert.equal(aberta, 'https://motoja.eaclique.com.br/motorista.html');
});

test('notificationclick com janela aberta navega e foca nela', async () => {
  const { handlers, self } = carregarSw();
  const chamadas = [];
  const janela = {
    url: 'https://motoja.eaclique.com.br/',
    navigate(url) { chamadas.push(['navigate', url]); this.url = url; return Promise.resolve(this); },
    focus() { chamadas.push(['focus']); return Promise.resolve(this); },
  };
  self.clients.matchAll = () => Promise.resolve([janela]);
  let promessa;
  handlers.notificationclick({
    notification: { data: { url: '/motorista.html' }, close() {} },
    waitUntil(p) { promessa = p; },
  });
  await promessa;
  assert.deepEqual(chamadas, [
    ['navigate', 'https://motoja.eaclique.com.br/motorista.html'],
    ['focus'],
  ]);
});
