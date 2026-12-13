# MotoJá — Web Push: avaliação e passo a passo

> Status em 13/12/2026: **não está ativo**. O que existe é só a ponta do
> service worker (`push`/`notificationclick` em `sw.js`, testada em
> `tests/sw-push.test.js`). Não há chaves VAPID, não há tabela de
> assinaturas, não há endpoint, não há botão de assinar e nada é enviado.
> Este documento é o roteiro para ativar quando for decidido.
>
> **Nenhum segredo foi gerado ou commitado.** A chave privada VAPID é um
> segredo novo: ela nasce fora do repo e vai direto para as variáveis de
> ambiente da Vercel.

## Para que serve (e o que não resolve)

Caso principal: **motorista** receber "nova chamada" com o app fechado ou
em segundo plano — hoje ele só vê a oferta se a tela estiver aberta fazendo
polling, e a oferta expira em 30s. Caso secundário: lojista/cliente logado
receber mudança de status do pedido.

Limites honestos:

- Push **não é garantia de entrega em 30s**: o serviço de push do
  navegador/SO pode atrasar (bateria, economia de energia, aparelho
  offline). Push complementa polling/realtime; não substitui.
- Só recebe quem **permitiu** notificação e assinou naquele aparelho.
  Motorista sem permissão continua dependendo da tela aberta.
- Guest (pedido sem conta) fica fora na primeira fase: amarrar assinatura
  a telefone/token de guest exige desenho próprio de privacidade/expiração.
  Começar por usuário logado (motorista primeiro).

## Passo 1 — Gerar as chaves VAPID (fora do repo)

VAPID é o par de chaves que identifica o MotoJá para os serviços de push
(Google/Apple/Mozilla). A **pública** vai para o navegador; a **privada**
assina os envios e é segredo.

```bash
# Numa máquina de confiança, fora do repositório:
npx web-push generate-vapid-keys
```

Saída: `Public Key` e `Private Key` em base64url. Regras:

- **Não** colar a privada em arquivo, chat, issue ou commit — nem "só para
  guardar". Quem tem a privada envia push em nome do MotoJá.
- Gerar **um par para produção** e, se quiser testar, outro para preview.
  Trocar o par depois invalida as assinaturas existentes (todo mundo
  precisa assinar de novo): tratar como chave de longa duração e guardar
  cópia no cofre de senhas do projeto.
- O pacote `web-push` ainda **não** é dependência do projeto; ele entra
  no passo 5 (envio), não agora.

## Passo 2 — Variáveis de ambiente na Vercel

No projeto da Vercel (Settings → Environment Variables), ambiente
**Production** (e Preview só com o par de teste):

| Variável | Valor | Segredo? |
|---|---|---|
| `VAPID_PUBLIC_KEY` | chave pública gerada | Não (vai ao navegador) |
| `VAPID_PRIVATE_KEY` | chave privada gerada | **Sim** — só na Vercel |
| `VAPID_SUBJECT` | `mailto:<e-mail monitorado do projeto>` ou URL `https://` do site | Não |

Depois de salvar, é preciso **novo deploy** para as funções enxergarem as
variáveis. Todo código que ler essas variáveis deve ter guard: sem elas,
responder `503` com `{ ok:false, error:'push_nao_configurado' }` — nunca
quebrar a página nem logar valor de chave.

## Passo 3 — Tabela `push_subscriptions` + RLS (migration futura)

Desenho proposto (ainda **não** aplicado; virar arquivo em `supabase/`
quando for executar, seguindo o padrão das outras migrations):

```sql
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,          -- URL do serviço de push
  p256dh text not null,                    -- chave pública do aparelho
  auth text not null,                      -- segredo da assinatura
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

-- Cada usuário só enxerga/gerencia as próprias assinaturas.
create policy push_subscriptions_select_own
  on public.push_subscriptions for select
  using (auth.uid() = user_id);
create policy push_subscriptions_insert_own
  on public.push_subscriptions for insert
  with check (auth.uid() = user_id);
create policy push_subscriptions_update_own
  on public.push_subscriptions for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy push_subscriptions_delete_own
  on public.push_subscriptions for delete
  using (auth.uid() = user_id);

revoke all on public.push_subscriptions from anon;
```

Notas:

- `endpoint` é único: o mesmo aparelho reassinando faz upsert, não duplica.
  Se um endpoint já existir para **outro** usuário (aparelho compartilhado,
  troca de conta), a transferência só pode acontecer com o novo usuário
  autenticado provando posse da assinatura — nunca confiar em `user_id`
  vindo do corpo da requisição.
- O envio (passo 5) lê as assinaturas pelo servidor (conexão direta/`pg`
  ou service role), fora do alcance do RLS do usuário. `p256dh`/`auth` são
  material criptográfico da assinatura: não expor em API pública, não
  logar.
- Apagar conta apaga assinaturas (`on delete cascade`). Assinatura morta
  (resposta 404/410 do serviço de push) deve ser deletada no envio.

## Passo 4 — Assinatura no cliente + `api/push-subscribe.js`

Cliente (botão explícito, ex.: "Receber chamadas neste aparelho" no painel
do motorista — permissão **só** a partir de toque do usuário):

1. Conferir suporte: `'serviceWorker' in navigator && 'PushManager' in window
   && 'Notification' in window`. Sem suporte, esconder o botão e explicar.
2. Buscar a chave pública: endpoint simples `GET /api/push-config`
   retornando só `{ ok:true, publicKey: process.env.VAPID_PUBLIC_KEY }`
   (503 com guard se não configurado), ou embutir a pública no `config.js`
   — ela não é segredo. Endpoint evita republicar site ao trocar a chave.
3. `Notification.requestPermission()`; se negar, não insistir (o navegador
   bloqueia novo pedido; orientar a liberar nas configurações do aparelho).
4. `registration.pushManager.subscribe({ userVisibleOnly: true,
   applicationServerKey: urlBase64ToUint8Array(publicKey) })`.
5. `POST /api/push-subscribe` com a assinatura
   (`subscription.toJSON()`) + JWT da sessão Supabase no header.

Endpoint `api/push-subscribe.js` (a criar; **não** criado agora para não
existir rota morta sem chave):

- `POST`: exige usuário autenticado (validar o JWT no Supabase; o
  `user_id` sai do token, nunca do corpo). Validar formato: `endpoint`
  é URL `https:`, `keys.p256dh`/`keys.auth` são base64url de tamanho
  plausível. Upsert por `endpoint`. Rate limit por usuário/IP.
- `DELETE`: remove a assinatura do próprio usuário (botão "desativar
  neste aparelho" + `subscription.unsubscribe()` no cliente).
- Guard de configuração: sem `VAPID_PUBLIC_KEY`, `503`.
- Também tratar `pushsubscriptionchange` no service worker no futuro:
  o navegador pode trocar a assinatura; sem endpoint ativo hoje, o
  handler não foi adicionado para não prometer o que não cumpre.

## Passo 5 — Envio no dispatch

O dispatch vive no banco (trigger/RPC + `expire_offers()`), então **não**
dá para enviar push "de dentro" da criação do pedido no navegador — a
oferta também nasce pelo cron, pelo motorista ficando online e pela
expiração da oferta anterior. Desenho recomendado:

1. **Gatilho**: Database Webhook do Supabase (ou `pg_net`) no `INSERT` em
   `public.dispatch_offers`, chamando `POST /api/push-dispatch` na Vercel
   com header secreto compartilhado (outra env, ex.: `PUSH_WEBHOOK_SECRET`,
   comparada em tempo constante). Alternativa: tabela outbox
   (`push_outbox`) + worker agendado — mais peças, só se o webhook falhar
   nos testes.
2. **Endpoint de envio** (`api/push-dispatch.js`, a criar):
   - Valida o segredo do webhook; sem `VAPID_*` configurado, `503`.
   - Relê a oferta no banco: só envia se ainda estiver `offered` e não
     expirada (webhook pode chegar atrasado; push de oferta morta confunde
     o motorista).
   - Busca as assinaturas do `driver_id` da oferta e envia com a lib
     `web-push` (`webpush.setVapidDetails(subject, public, private)` +
     `sendNotification`), `TTL` curto (~25s, dentro da janela de 30s),
     urgência alta e `topic` = id da oferta (colapsa duplicados).
   - Idempotência: registrar envio por `offer_id` (webhook pode repetir);
     não mandar duas vezes a mesma chamada.
   - Limpeza: resposta `404`/`410` → deletar a assinatura; `429`/`5xx` →
     não deletar, registrar e seguir (a oferta expira logo, retry longo
     não ajuda).
3. **Payload mínimo e sem dado pessoal** (aparece na tela bloqueada):
   ```json
   { "title": "Nova chamada no MotoJá",
     "body": "Abra o app para ver e responder.",
     "url": "/motorista.html",
     "tag": "oferta-<id>" }
   ```
   Nada de endereço, nome ou telefone no push. O `sw.js` já consome esse
   formato, valida que `url` é caminho interno e foca/navega a janela
   aberta ao tocar.

Dependência nova nesse passo: `web-push` no `package.json` (implementar
VAPID + criptografia do payload na mão não vale o risco).

## iOS — limitações reais

- Web Push no iPhone/iPad exige **iOS/iPadOS 16.4+** e o site **adicionado
  à Tela de Início** (PWA instalado, `display: standalone` — o
  `manifest.json` atual já atende) e aberto por esse ícone. Numa aba comum
  do Safari, `Notification`/`PushManager` nem existem: o botão de assinar
  deve virar instrução de instalação (a página `instalar.html` já existe).
- A permissão só pode ser pedida em resposta a toque do usuário dentro do
  app instalado.
- Todo push precisa mostrar notificação visível (o handler atual sempre
  mostra, mesmo com payload vazio). Push silencioso repetido pode fazer o
  iOS revogar a assinatura.
- Não precisa de conta Apple Developer nem certificado: é o Web Push
  padrão com VAPID, entregue via APNs (`*.push.apple.com`).
- Android/Chrome é o caminho mais simples (instalar ou não, permissão no
  navegador) — testar primeiro lá, depois iPhone real.

## Ordem sugerida de implementação (quando aprovar)

1. Gerar VAPID + envs na Vercel (passos 1–2). Sem código novo no ar.
2. Migration `push_subscriptions` + RLS (passo 3).
3. `api/push-config.js` + `api/push-subscribe.js` + botão no painel do
   motorista (passo 4). Testar assinar/desassinar em Android e iPhone.
4. Dependência `web-push` + `api/push-dispatch.js` + webhook (passo 5),
   primeiro só para motorista, com log de envio/limpeza.
5. Medir: % de motoristas assinados, taxa de entrega/410, tempo até abrir.
   Só então pensar em cliente/lojista e guest.

## O que já foi deixado pronto

- `sw.js`: handlers `push` (payload JSON `{title, body, url, tag}`,
  fallback seguro, URL só interna) e `notificationclick` (fecha, foca e
  navega a janela aberta ou abre nova). Inertes até existir assinatura —
  nenhum comportamento atual muda.
- `tests/sw-push.test.js`: cobre os handlers sem navegador/rede/segredo.
