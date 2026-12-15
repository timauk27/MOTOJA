/* Atendente de mototáxi no Instagram: conversa completa simulada
   com dados de teste, nos dois ramos da trava da Prefeitura.
   Nenhuma DM real é enviada nestes testes. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ig = require('../api/_instagram');
const webhook = require('../api/instagram-webhook');

function deps(autorizado, registro) {
  return {
    cotar: async () => ({ price_total: 10, distance_km: 2.1 }),
    gerarLinkLocalizacao: async () => {
      registro.links = (registro.links || 0) + 1;
      return 'https://motoja.eaclique.com.br/confirmar-corrida.html?t=TOKEN_TESTE';
    },
    autorizado: async () => autorizado,
    criarCorrida: async (dados) => {
      registro.criadas.push(dados);
      return { ride_id: 'ride-teste-1', price_total: 10 };
    },
    cancelarCorrida: async (id) => { registro.canceladas.push(id); }
  };
}

async function conversa(autorizado) {
  const registro = { criadas: [], canceladas: [], links: 0 };
  const d = deps(autorizado, registro);
  let conv = ig.novaConversa();
  const falas = [];
  for (const texto of [
    'oi, quero um mototáxi',
    'Avenida Tiradentes, 500, Centro',
    'casa amarela do lado da padaria',
    'Zé Cliente',
    '31 99999-8888'
  ]) {
    const r = await ig.processarMensagem(conv, texto, d);
    conv = r.conv;
    falas.push(...r.respostas);
  }
  return { conv, falas, registro };
}

test('direct coleta destino/referência/telefone e manda link GPS', async () => {
  const { conv, falas, registro } = await conversa(false);
  assert.equal(conv.estado, 'aguardando_gps');
  assert.equal(conv.dados.destino, 'Avenida Tiradentes, 500, Centro');
  assert.equal(conv.dados.referencia, 'casa amarela do lado da padaria');
  assert.equal(conv.dados.nome, 'Zé Cliente');
  assert.equal(conv.dados.telefone, '31999998888');
  assert.equal(registro.links, 1);
  assert.equal(registro.criadas.length, 0);
  assert.match(falas[0], /Pra onde você vai/);
  assert.match(falas[0], /GPS/);
  const ultima = falas[falas.length - 1];
  assert.match(ultima, /confirmar-corrida\.html\?t=TOKEN_TESTE/);
  assert.match(ultima, /pode fechar a janela/);
  assert.match(ultima, /nome e placa/);
});

test('aguardando GPS: orienta, regenera link, humano e cancelar valem', async () => {
  const registro = { criadas: [], canceladas: [], links: 0 };
  const d = deps(true, registro);
  let conv = { estado: 'aguardando_gps', humano: false, ride_id: null,
    dados: { destino: 'Av. Tiradentes, 500', nome: 'Zé' } };
  let r = await ig.processarMensagem(conv, 'e aí?', d);
  assert.equal(r.conv.estado, 'aguardando_gps');
  assert.match(r.respostas[0], /tocar no link/);
  r = await ig.processarMensagem(r.conv, 'link', d);
  assert.equal(registro.links, 1);
  assert.match(r.respostas[0], /confirmar-corrida/);
  r = await ig.processarMensagem(r.conv, 'atendente', d);
  assert.equal(r.conv.estado, 'humano');
});

test('sem gerador de link, fallback digita origem e confirma no direct', async () => {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(false, registro);
  delete d.gerarLinkLocalizacao;
  let conv = ig.novaConversa();
  const falas = [];
  for (const texto of ['oi', 'Avenida Tiradentes, 500, Centro',
    'casa amarela', 'Zé Cliente', '31 99999-8888',
    'Rua Padre Vitor, 120, Centro', 'sim']) {
    const r = await ig.processarMensagem(conv, texto, d);
    conv = r.conv; falas.push(...r.respostas);
  }
  assert.match(falas.join('\n'), /R\$ 10,00/);
  assert.equal(conv.estado, 'aguardando_autorizacao');
  assert.equal(registro.criadas.length, 0);
  assert.match(falas[falas.length - 1], /autorização da Prefeitura/);
});

test('fallback autorizado cria corrida guest e procura motorista', async () => {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(true, registro);
  delete d.gerarLinkLocalizacao;
  let conv = ig.novaConversa();
  const falas = [];
  for (const texto of ['oi', 'Avenida Tiradentes, 500, Centro',
    'casa amarela do lado da padaria', 'Zé Cliente', '31 99999-8888',
    'Rua Padre Vitor, 120, Centro', 'sim']) {
    const r = await ig.processarMensagem(conv, texto, d);
    conv = r.conv; falas.push(...r.respostas);
  }
  assert.equal(registro.criadas.length, 1);
  assert.equal(registro.criadas[0].origem, 'Rua Padre Vitor, 120, Centro');
  assert.equal(conv.estado, 'buscando');
  assert.equal(conv.ride_id, 'ride-teste-1');
  assert.match(falas[falas.length - 1], /procurando um motorista/);
});

test('status volta pelo direct com nome e placa', () => {
  assert.match(ig.mensagemStatus('waiting_driver'), /procurando/);
  const aceitou = ig.mensagemStatus('accepted',
    { nome: 'Zé Motorista', placa: 'ABC1D23' });
  assert.match(aceitou, /Zé Motorista/);
  assert.match(aceitou, /ABC1D23/);
  assert.match(ig.mensagemStatus('cancelled'), /cancelada/);
  assert.match(ig.mensagemStatus('completed'), /concluída/);
});

test('"atendente" transfere pra humano e pausa a automação', async () => {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(true, registro);
  let r = await ig.processarMensagem(ig.novaConversa(), 'quero um humano', d);
  assert.equal(r.conv.estado, 'humano');
  assert.equal(r.conv.humano, true);
  assert.match(r.respostas[0], /pessoa da nossa equipe/);
  r = await ig.processarMensagem(r.conv, 'oi?', d);
  assert.deepEqual(r.respostas, []);
});

test('cancelar com corrida chama o cancelamento', async () => {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(true, registro);
  const conv = { estado: 'buscando', dados: {}, humano: false, ride_id: 'r1' };
  const r = await ig.processarMensagem(conv, 'cancelar', d);
  assert.deepEqual(registro.canceladas, ['r1']);
  assert.equal(r.conv.estado, 'encerrada');
});

test('telefone inválido pede correção e não manda link', async () => {
  const registro = { criadas: [], canceladas: [], links: 0 };
  const d = deps(true, registro);
  let conv = ig.novaConversa();
  for (const t of ['oi', 'Avenida Tiradentes, 500, Centro',
                   'não tem', 'Zé', '123']) {
    conv = (await ig.processarMensagem(conv, t, d)).conv;
  }
  assert.equal(conv.estado, 'telefone');
  assert.equal(registro.links, 0);
  const r = await ig.processarMensagem(conv, '31 99999-8888', d);
  assert.equal(r.conv.estado, 'aguardando_gps');
  assert.equal(registro.links, 1);
});

test('token do link: formato, hash e página bonitinha existem', () => {
  const srv = require('../api/_instagram-server');
  assert.equal(srv.tokenFormatoValido('a'.repeat(43)), true);
  assert.equal(srv.tokenFormatoValido('curto'), false);
  assert.equal(srv.tokenFormatoValido('tem espaço aqui tem espaço aqui!!'), false);
  assert.match(srv.hashToken('abc'), /^[0-9a-f]{64}$/);
  assert.notEqual(srv.hashToken('abc'), srv.hashToken('abd'));
  const raiz = path.join(__dirname, '..');
  const pagina = fs.readFileSync(
    path.join(raiz, 'confirmar-corrida.html'), 'utf8');
  assert.match(pagina, /Usar minha localização/);
  assert.match(pagina, /Valor aproximado/);
  assert.match(pagina, /#0B2A4A/);
  assert.match(pagina, /#FFC400/);
  assert.match(pagina, /noindex/);
  assert.doesNotMatch(pagina, /<script>(?!\s*<\/script>)/);
  const js = fs.readFileSync(
    path.join(raiz, 'js/confirmar-corrida.js'), 'utf8');
  assert.match(js, /getCurrentPosition/);
  assert.match(js, /replaceState/);
  assert.doesNotMatch(js, /localStorage\./);
  const api = fs.readFileSync(
    path.join(raiz, 'api/instagram-localizacao.js'), 'utf8');
  assert.match(api, /loc_token_used_at is null/);
  assert.match(api, /mototaxi_authorized/);
  assert.match(api, /aguardando_autorizacao/);
  assert.match(api, /pontoValido/);
});

test('webhook: extrai só mensagem de quem chamou, ignora eco', () => {
  const msgs = webhook.extrairMensagens({ object: 'instagram', entry: [{
    messaging: [
      { sender: { id: '111' }, message: { mid: 'm1', text: 'oi' } },
      { sender: { id: '222' }, message: { mid: 'm2', text: 'eco', is_echo: true } },
      { sender: { id: '333' }, delivery: { mids: ['m3'] } }
    ]
  }] });
  assert.deepEqual(msgs, [{ igsid: '111', mid: 'm1', texto: 'oi' }]);
});

test('webhook: assinatura HMAC confere e recusa adulterada', () => {
  process.env.META_APP_SECRET = 'segredo-teste';
  const srv = require('../api/_instagram-server');
  const corpo = Buffer.from('{"object":"instagram"}');
  const boa = 'sha256=' + crypto.createHmac('sha256', 'segredo-teste')
    .update(corpo).digest('hex');
  assert.equal(srv.assinaturaValida(corpo, boa), true);
  assert.equal(srv.assinaturaValida(corpo, 'sha256=deadbeef'), false);
  assert.equal(srv.assinaturaValida(corpo, null), false);
  delete process.env.META_APP_SECRET;
  assert.equal(srv.assinaturaValida(corpo, boa), false);
});

test('migration e painel existem, trava da Prefeitura intacta', () => {
  const raiz = path.join(__dirname, '..');
  const mig = fs.readFileSync(path.join(raiz,
    'supabase/migration-instagram-mototaxi-2026-12-15.sql'), 'utf8');
  assert.match(mig, /instagram_conversations/);
  assert.match(mig, /provider_message_id text unique/);
  assert.match(mig, /admin_can\('suporte'/);
  assert.doesNotMatch(mig, /mototaxi_authorized\(\)\s*returns|select true/);
  assert.match(mig, /loc_token_hash/);
  assert.match(mig, /aguardando_gps/);
  const migGps = fs.readFileSync(path.join(raiz,
    'supabase/migration-instagram-gps-2026-12-15.sql'), 'utf8');
  assert.match(migGps, /add column if not exists loc_token_hash/);
  assert.ok(fs.existsSync(path.join(raiz, 'admin/instagram.html')));
  assert.ok(fs.existsSync(path.join(raiz, 'js/admin-instagram.js')));
  const vercel = JSON.parse(fs.readFileSync(
    path.join(raiz, 'vercel.json'), 'utf8'));
  assert.ok(vercel.functions['api/instagram-webhook.js']);
  assert.ok(vercel.functions['api/instagram-localizacao.js']);
});

test('callback OAuth: fail-closed sem segredo e nunca ecoa o code', async () => {
  delete process.env.META_APP_SECRET;
  function mockRes() {
    return { headers: {}, codigo: null, corpo: '',
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.codigo = c; return this; },
      send(b) { this.corpo = String(b); return this; },
      json(b) { this.corpo = JSON.stringify(b); return this; } };
  }
  let res = mockRes();
  await webhook({ method: 'GET', headers: {},
    url: '/api/instagram-callback?code=CODIGO-SECRETO-TESTE' }, res);
  assert.equal(res.codigo, 503);
  assert.doesNotMatch(res.corpo, /CODIGO-SECRETO-TESTE/);
  res = mockRes();
  await webhook({ method: 'GET', headers: {},
    url: '/api/instagram-webhook?rota=callback' }, res);
  assert.equal(res.codigo, 400);
  assert.equal(webhook.tokenConfere('abc', 'abc'), true);
  assert.equal(webhook.tokenConfere('abc', 'abd'), false);
  assert.equal(webhook.tokenConfere(null, 'abc'), false);
  const vercel = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  assert.ok(vercel.rewrites.some(r =>
    r.source === '/api/instagram-callback'));
});
