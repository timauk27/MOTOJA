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
    autorizado: async () => autorizado,
    criarCorrida: async (dados) => {
      registro.criadas.push(dados);
      return { ride_id: 'ride-teste-1', price_total: 10 };
    },
    cancelarCorrida: async (id) => { registro.canceladas.push(id); }
  };
}

async function conversa(autorizado) {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(autorizado, registro);
  let conv = ig.novaConversa();
  const falas = [];
  for (const texto of [
    'oi, quero um mototáxi',
    'Rua Padre Vitor, 120, Centro',
    'Avenida Tiradentes, 500, Centro',
    'casa amarela do lado da padaria',
    'Zé Cliente',
    '31 99999-8888',
    'sim'
  ]) {
    const r = await ig.processarMensagem(conv, texto, d);
    conv = r.conv;
    falas.push(...r.respostas);
  }
  return { conv, falas, registro };
}

test('conversa completa sem autorização: registra interesse, NÃO cria corrida', async () => {
  const { conv, falas, registro } = await conversa(false);
  assert.equal(registro.criadas.length, 0);
  assert.equal(conv.estado, 'aguardando_autorizacao');
  assert.equal(conv.ride_id, null);
  assert.match(falas[0], /sem cadastro/);
  assert.match(falas.join('\n'), /R\$ 10,00/);
  assert.match(falas[falas.length - 1], /autorização da Prefeitura/);
  assert.match(falas[falas.length - 1], /atendente/);
});

test('conversa completa autorizada: cria corrida guest e procura motorista', async () => {
  const { conv, falas, registro } = await conversa(true);
  assert.equal(registro.criadas.length, 1);
  assert.equal(registro.criadas[0].nome, 'Zé Cliente');
  assert.equal(registro.criadas[0].telefone, '31999998888');
  assert.equal(registro.criadas[0].referencia, 'casa amarela do lado da padaria');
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

test('telefone inválido e endereço não localizado pedem correção', async () => {
  const registro = { criadas: [], canceladas: [] };
  const d = deps(true, registro);
  d.cotar = async () => { throw new Error('não localizado'); };
  let conv = ig.novaConversa();
  for (const t of ['oi', 'Rua A, 1, Centro', 'Rua B, 2, Centro',
                   'não tem', 'Zé', '123']) {
    conv = (await ig.processarMensagem(conv, t, d)).conv;
  }
  assert.equal(conv.estado, 'telefone');
  const r = await ig.processarMensagem(conv, '31 99999-8888', d);
  assert.equal(r.conv.estado, 'origem');
  assert.match(r.respostas[0], /Não consegui localizar/);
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
  assert.ok(fs.existsSync(path.join(raiz, 'admin/instagram.html')));
  assert.ok(fs.existsSync(path.join(raiz, 'js/admin-instagram.js')));
  const vercel = JSON.parse(fs.readFileSync(
    path.join(raiz, 'vercel.json'), 'utf8'));
  assert.ok(vercel.functions['api/instagram-webhook.js']);
});
