/* Google Empresa/Maps: pergunta opt-in sim/não no cadastro com
   CNPJ e na ficha do atendente. Não obrigatório; link só ativa
   com sim + link válido + consentimento. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const raiz = path.join(__dirname, '..');
const ler = (p) => fs.readFileSync(path.join(raiz, p), 'utf8');
const cadHtml = ler('cadastro.html');
const cadJs = ler('js/cadastro.js');
const lojas = ler('js/admin-lojas.js');
const sqlAtendente = ler('supabase/migration-atendente-rua-lojas-2026-12-16.sql');
const sqlOptIn = ler('supabase/migration-google-opt-in-2026-12-16.sql');

test('cadastro empresa: pergunta sim/não, opcional, sem senha Google', () => {
  assert.ok(cadHtml.includes('Quer colocar seu Google como link aqui?'));
  assert.ok(cadHtml.includes('name="googleOptIn" value="sim"'));
  assert.ok(cadHtml.includes('name="googleOptIn" value="nao"'));
  assert.ok(cadHtml.includes('não é obrigatório'));
  assert.ok(cadHtml.includes('Nunca pedimos sua senha do Google'));
  assert.ok(!/name="googleOptIn"[^>]*required/.test(cadHtml), 'opt-in virou obrigatório');
  assert.ok(!/id="googleUrl"[^>]*required/.test(cadHtml), 'link virou obrigatório');
});

test('cadastro empresa: só ativa com sim+link válido+consentimento', () => {
  assert.ok(cadJs.includes("d.googleOptIn==='sim' && d.googleConsent && googleUrlValida(d.googleUrl)"));
  assert.ok(cadJs.includes("google_business_status:d.googleOptIn==='nao' ? 'recusou'"));
  assert.ok(cadJs.includes("google_business_url:googleAtivo ? d.googleUrl : null"));
  assert.ok(cadJs.includes('googleOptInCampos'), 'campos não escondem no não');
  assert.ok(cadJs.includes("docTipo.value === 'cnpj'"), 'pergunta fora do fluxo CNPJ');
});

test('ficha atendente: pergunta sim/não e não limpa o link', () => {
  assert.ok(lojas.includes('Quer colocar seu Google como link aqui?'));
  assert.ok(lojas.includes('name="pfGoogleOptIn" value="sim"'));
  assert.ok(lojas.includes('name="pfGoogleOptIn" value="nao"'));
  assert.ok(lojas.includes("googleStatus: 'recusou', googleConsent: false"));
  assert.ok(lojas.includes("googleStatus: 'pendente', googleConsent: false"),
    'sem resposta tinha que ficar pendente sem link');
  assert.ok(lojas.includes('Google só ativa com sim + link + consentimento do dono'));
});

test('servidor: trava opt-in nas duas tabelas', () => {
  assert.ok(sqlAtendente.includes('Google só ativa com sim + link + consentimento do dono'));
  assert.ok(sqlOptIn.includes('google_opt_in_guard'));
  assert.ok(sqlOptIn.includes('trg_stores_google_opt_in'));
  assert.ok(sqlOptIn.includes('trg_store_pre_reg_google_opt_in'));
  assert.ok(sqlOptIn.includes("new.google_business_status in ('recusou','sem_perfil')"));
  assert.ok(sqlOptIn.includes('migration-atendente-rua-lojas-2026-12-16 antes'),
    'ordem das migrations não avisada');
});
