# Segurança — correções de 2026-12-14

Aprovadas pelo Tiago e aplicadas no site (site-v11):

1. **Scripts inline extraídos** para `js/<página>.js`; `script-src` da CSP
   (vercel.json) sem `'unsafe-inline'`. Handlers `onclick` viraram
   `data-mj-cookies`/`data-mj-reload` com listener em arquivo externo.
   `style-src` mantém `'unsafe-inline'` porque as páginas usam `style=`
   em vários pontos; tirar isso exige migrar estilos para o CSS.
2. **Token de acompanhamento** não fica mais em `localStorage`: vive na
   memória da aba e no link `?token=`. Token antigo é apagado ao abrir
   `pedir.html`.
3. **maxlength** em todos os campos de texto/textarea (nome 80, endereço
   200, observação 300, e-mail 254, senha 128, telefone 20 etc.) e a API
   `api/criar-pedido.js` recusa campo acima do limite.
4. **Upload**: tela valida tamanho (8 MB) e tipo (JPG/PNG/WebP/PDF nos
   documentos; JPG/PNG/WebP no banner). O bucket `driver-documents` já
   tinha limite e tipos no schema; a migration abaixo alinha para 8 MB.
   Conferência de assinatura interna do arquivo não é possível só com o
   Storage do Supabase — o bucket valida tipo declarado e tamanho.
5. **Idade/CNH**: formulário já exigia nascimento e categoria A desde,
   com conferência de 21 anos/2 anos no envio. A migration impede
   aprovar motorista sem esses dados no banco.
6. **Logout** limpa sessão do Supabase, rascunhos e token antigo do
   aparelho (escolha de cookies fica).

## Depende do painel (não dá pra fazer pelo código)

- Rodar `supabase/migration-seguranca-2026-12-14.sql` no SQL Editor do
  Supabase e, se a conferência voltar vazia, validar a constraint.
- Supabase Auth: MFA para a conta admin, senha mínima 8, CAPTCHA no
  cadastro e tempo de expiração da sessão (Authentication > Settings).
  A sessão continua guardada no navegador pelo Supabase; com a CSP sem
  script inline, o risco de roubo por script injetado cai muito.
- Repositório GitHub privado (continua pendente).
