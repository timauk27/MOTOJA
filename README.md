# MotoJá

Plataforma de entrega e mototáxi para Entre Rios de Minas - MG.
A loja chama a moto; o cliente pede sem precisar baixar aplicativo.

## Endereços

| Público | Endereço |
| --- | --- |
| Cliente | https://motoja.eaclique.com.br |
| Empresas (lojas) | https://empresas.motoja.eaclique.com.br |
| Motorista | https://motorista.motoja.eaclique.com.br |
| Administração | https://admin.motoja.eaclique.com.br |

Cada público tem login, telas e regras próprios no seu subdomínio.

## Como funciona hoje

- **Cliente** pede sem conta: informa o endereço de entrega primeiro,
  recebe a cotação calculada no servidor e acompanha pelo link do pedido.
- **Loja** cadastra-se, chama a moto pelo painel e acompanha a entrega.
- **Motorista** cadastra-se escolhendo entregador, mototaxista ou os dois.
  Cadastro incompleto não entra na fila de aprovação: telefone confirmado
  por código SMS, requisitos legais e documentos são conferidos antes.
- **Dispatch automático**: o sistema chama motoristas online aprovados um
  a um, do mais próximo, com oferta de 30 segundos; aceite trava o pedido.
- **Admin** gere motoristas, entregas, financeiro, banners da home e
  usuários/níveis, com cargos limitados por área abaixo do admin total.

## Preço

- **R$ 10,00 até 2,5 km**
- Acima disso: **R$ 10,00 + R$ 2,00 por km extra**
- O preço é sempre calculado no servidor, nunca no navegador.

## Tecnologia

- HTML/CSS/JavaScript sem framework, PWA instalável
- Vercel: hospedagem e funções serverless em `api/`
- Supabase: banco Postgres com RLS, Auth (e-mail, Google, Facebook,
  telefone/SMS), Storage privado de documentos e pg_cron
  (fila de ofertas a cada minuto)
- Cloudflare Turnstile no login e nos cadastros
- Mapa embutido no painel, sem tirar o motorista do aplicativo

## Estrutura do repositório

```text
*.html              páginas públicas (cliente, loja, motorista)
admin/              telas da administração
api/                funções serverless (pedido, endereços, rota, OG)
js/                 scripts das páginas (sem script inline)
app.js, styles.css  base compartilhada
assets/             imagens e ícones
supabase/           schema e migrations (fora do deploy)
docs/               documentação interna (fora do deploy)
tests/              testes automatizados (node --test)
vercel.json         rotas por subdomínio, headers de segurança e CSP
```

## Rodar os testes

```bash
npm test
```

## Segurança

- Nenhuma chave secreta neste repositório. O navegador usa só a chave
  pública (anon/publishable) do Supabase; segredos vivem nas variáveis
  de ambiente da Vercel e no painel do Supabase.
- `.gitignore` barra `.env`, `node_modules` e arquivos locais.
- Documentos de motorista ficam em bucket privado, com acesso por
  link assinado e limite de tamanho/tipo.

## Estado do projeto

Piloto em construção, ainda com dados de teste. Pagamento Pix com split,
número oficial de WhatsApp, CNPJ e autorização municipal do mototáxi
são pendências conhecidas antes da operação com público real.
