'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const calc = require('../js/admin-metricas.js');
const monitorApi = require('../api/monitor.js');
const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');

function ev(nome, iso, extra) {
  return Object.assign({ event_name: nome, path: '/', referrer_path: null,
    session_id: 'sessao-1', props: {}, created_at: iso }, extra || {});
}

test('agregar: funil, hora quente/fria, calor, origem e conversão (fuso SP)', () => {
  // 2026-12-15 é terça; 22:00Z = 19:00 em São Paulo.
  const agora = new Date('2026-12-15T23:00:00Z');
  const eventos = [
    ev('page_view', '2026-12-15T22:00:00Z'),
    ev('page_view', '2026-12-15T22:10:00Z', { session_id: 'sessao-2',
      referrer_path: '//www.instagram.com/' }),
    ev('page_view', '2026-12-15T13:00:00Z', { path: '/pedir.html',
      props: { utm_source: 'instagram', utm_medium: 'story' } }),
    ev('pedido_inicio', '2026-12-15T22:05:00Z'),
    ev('pedido_criado', '2026-12-15T22:20:00Z')
  ];
  const r = calc.agregar(eventos, 7, agora);
  assert.equal(r.visitas, 3);
  assert.equal(r.sessoes, 2);
  assert.equal(r.inicios, 1);
  assert.equal(r.pedidos, 1);
  assert.equal(r.convVisitaPedido, 33.3);
  assert.equal(r.convInicioPedido, 100);
  assert.equal(r.horaQuente.hora, 19);
  assert.equal(r.porHora[19].visitas, 2);
  assert.equal(r.porHora[10].visitas, 1);
  assert.equal(r.calor[1][19].visitas, 2); // terça = índice 1
  assert.ok(r.origens.some((o) => o.origem === 'www.instagram.com'));
  assert.ok(r.origens.some((o) => o.origem.startsWith('campanha: instagram')));
  assert.equal(r.paginas[0].pagina, '/');
});

test('agregar vazio: honesto, sem hora quente nem previsão inventada', () => {
  const r = calc.agregar([], 30, new Date('2026-12-15T23:00:00Z'));
  assert.equal(r.totalEventos, 0);
  assert.equal(r.horaQuente, null);
  assert.equal(r.convVisitaPedido, null);
  assert.equal(r.previsao.length, 7);
  assert.ok(r.previsao.every((p) => p.visitas === null && p.amostras === 0));
});

test('previsão: média do mesmo dia da semana nas semanas fechadas', () => {
  const agora = new Date('2026-12-15T23:00:00Z'); // terça
  const eventos = [];
  // Terças passadas: 08/12 com 10 visitas, 01/12 com 20 (15h SP = 18hZ)
  for (let i = 0; i < 10; i++) eventos.push(ev('page_view', '2026-12-08T18:00:00Z'));
  for (let i = 0; i < 20; i++) eventos.push(ev('page_view', '2026-12-01T18:00:00Z'));
  const r = calc.agregar(eventos, 7, agora);
  const proximaTerca = r.previsao.find((p) => p.dia === '2026-12-22');
  assert.equal(proximaTerca.visitas, 15);
  assert.ok(proximaTerca.amostras >= 2);
});

test('csv: seções, separador ; e BOM', () => {
  const r = calc.agregar([ev('page_view', '2026-12-15T22:00:00Z')], 7,
    new Date('2026-12-15T23:00:00Z'));
  const csv = calc.csvDe(r, 7);
  assert.ok(csv.startsWith('\uFEFFsecao;dimensao;visitas;pedidos;extra'));
  assert.ok(csv.includes('por_hora;19h;1;0'));
  assert.ok(csv.includes('previsao;'));
});

test('api/monitor: origem externa vira só domínio; utm limpo; lixo recusado', () => {
  const v = monitorApi._internals.validar({
    kind: 'analytics', event: 'page_view', path: '/',
    referrer_host: 'www.instagram.com',
    props: { utm_source: 'instagram', utm_campaign: 'natal_2026', tipo: 'x' }
  });
  assert.equal(v.referrer_path, '//www.instagram.com/');
  assert.equal(v.props.utm_source, 'instagram');
  assert.equal(v.props.tipo, undefined);
  const lixo = monitorApi._internals.validar({
    kind: 'analytics', event: 'page_view', path: '/',
    referrer_host: 'evil.com/../x', props: { utm_source: 'a b<script>' }
  });
  assert.equal(lixo.referrer_path, null);
  assert.equal(lixo.props.utm_source, undefined);
});

test('tela, menu, permissão e rota admin', () => {
  const html = ler('admin/metricas.html');
  for (const trecho of ['Métricas', 'mapaCalor', 'hora quente', 'csvMetricas',
    'admin-metricas.js', 'Ainda não há eventos']) {
    assert.ok(html.includes(trecho), 'metricas.html sem ' + trecho);
  }
  assert.ok(!/<script(?![^>]*src=)/.test(html), 'script inline na tela');
  const app = ler('app.js');
  assert.ok(app.includes("out.metricas = (profile.admin_role === 'suporte'"));
  assert.ok(app.includes('metricas.html'));
  const vercel = JSON.parse(ler('vercel.json'));
  assert.ok(JSON.stringify(vercel.rewrites).includes('metricas'));
  const mig = ler('supabase/migration-metricas-2026-12-15.sql');
  assert.ok(mig.includes("admin_can('metricas', 'ver')"));
});

test('GA4 ligado com ID da propriedade e só com aceite; CSP mínima', () => {
  assert.ok(ler('config.js').includes('GA4_MEASUREMENT_ID: "G-2SK0WJLMBV"'));
  const monitor = ler('js/monitor.js');
  assert.ok(monitor.includes('gaCarregar'));
  assert.ok(monitor.includes('!consentido()'));
  assert.ok(monitor.includes('anonymize_ip: true'));
  const csp = JSON.parse(ler('vercel.json')).headers
    .flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
  assert.ok(csp.includes('https://www.googletagmanager.com'));
  assert.ok(csp.includes('https://www.google-analytics.com'));
  assert.ok(!csp.includes("'unsafe-inline'") || csp.includes("style-src 'self' 'unsafe-inline'"));
  assert.ok(!/script-src[^;]*unsafe-inline/.test(csp));
});
