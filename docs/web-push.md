# MotoJá — Web Push: estado e passo a passo para ligar

> Status em 14/12/2026 (noite): **escrito, não provado em aparelho real
> e ainda desligado**. O código existe e tem teste automatizado
> (`tests/bastidores.test.js`, `tests/sw-push.test.js`), mas nada é
> enviado até os pendentes abaixo existirem:
>
> 1. **Pendente (ambiente):** variáveis `VAPID_PUBLIC_KEY`,
>    `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` e `CRON_SECRET` na Vercel.
>    Nenhuma chave foi gerada ou gravada em arquivo/chat.
> 2. **Pendente (banco):** rodar `supabase/migration-bastidores-2026-12-14.sql`
>    no Supabase (cria `push_subscriptions` e
>    `dispatch_offers.push_notified_at`, entre outras coisas).
> 3. **Pendente (integração):** agendar o cron que chama
>    `GET /api/push?action=dispatch` (ou POST `{action:'dispatch'}`)
>    com `Authorization: Bearer $CRON_SECRET`, a cada minuto ou menos.
>    Sem cron, oferta nova não vira push (a tela aberta continua
>    recebendo por polling, como hoje).
>
> Sem env, os endpoints respondem `503 push_nao_configurado`; sem a
> migration, `503 push_tabela_ausente`. Nada quebra para quem usa.

## O que está escrito

| Peça | Onde | O que faz |
|---|---|---|
| Criptografia + VAPID | `api/_push.js` | JWT ES256 (RFC 8292) e payload `aes128gcm` (RFC 8291/8188) só com Node `crypto` — **sem dependência nova** (nada de pacote `web-push`) |
| Endpoint | `api/push.js` | `GET` chave pública; `POST subscribe/unsubscribe/test` com JWT do Supabase (user_id sai do token); `POST/GET dispatch` protegido por `CRON_SECRET` varrendo `dispatch_offers` pendentes não notificadas |
| Cliente | `js/push.js` | Botão/estado, permissão só no toque, assina/desassina, teste para si |
| Tela | `motorista.html` + `js/motorista.js` | Card "Notificações neste aparelho" (ativar/desativar + enviar teste) |
| Service worker | `sw.js` (cache v33) | `push` com `vibrate` + `requireInteraction`, `notificationclick` foca/navega; URL só interna |
| Banco | migration bastidores | `push_subscriptions` + RLS própria, `push_notified_at`, limpeza de assinatura morta (404/410) no envio e retenção de 180 dias sem uso |

Como o envio funciona: o cron chama o dispatch; ele reivindica até 50
ofertas `offered` não expiradas e ainda sem `push_notified_at` num
UPDATE atômico (`SKIP LOCKED`, at-most-once — dois crons não duplicam),
manda push para as assinaturas do motorista com TTL até a oferta
expirar, urgência alta e `topic` = oferta. Payload mínimo, sem dado
pessoal (aparece na tela bloqueada):

```json
{ "title": "Nova chamada no MotoJá",
  "body": "Você tem uma chamada esperando. Abra o app para ver e responder.",
  "url": "/motorista.html", "tag": "oferta-<id>" }
```

Limites honestos:

- Push **não garante entrega em 30s** (bateria/economia do aparelho,
  offline). Complementa polling/realtime; não substitui a tela aberta.
- Só recebe quem permitiu e assinou naquele aparelho. Guest fica fora
  nesta fase (assinatura é de usuário logado; motorista primeiro).
- Oferta de motorista sem assinatura é marcada como notificada mesmo
  assim (não fica revarrendo); o contador `sem_assinatura` do dispatch
  mostra quantas foram.
- Falha transitória de envio não tem retry: a oferta expira em 30s.

## Passo 1 — Gerar as chaves VAPID (fora do repo)

VAPID é o par que identifica o MotoJá para os serviços de push
(Google/Apple/Mozilla). Pública: ponto P-256 não comprimido (65 bytes)
em base64url. Privada: escalar de 32 bytes em base64url — **segredo**.

```bash
# Numa máquina de confiança, fora do repositório:
npx web-push generate-vapid-keys
```

(O pacote é só a ferramenta de gerar; ele **não** vira dependência do
projeto — o envio é o `api/_push.js`.)

- **Não** colar a privada em arquivo, chat, issue ou commit.
- Um par para produção (e outro para preview, se for testar lá).
  Trocar o par invalida as assinaturas existentes: tratar como chave
  de longa duração e guardar cópia no cofre de senhas do projeto.

## Passo 2 — Variáveis de ambiente na Vercel

Production (Preview só com o par de teste), depois **novo deploy**:

| Variável | Valor | Segredo? |
|---|---|---|
| `VAPID_PUBLIC_KEY` | chave pública gerada | Não (vai ao navegador via `GET /api/push`) |
| `VAPID_PRIVATE_KEY` | chave privada gerada | **Sim** — só na Vercel |
| `VAPID_SUBJECT` | `mailto:<e-mail monitorado>` ou URL `https://` do site | Não |
| `CRON_SECRET` | segredo aleatório longo do cron do dispatch | **Sim** |

## Passo 3 — Migration + cron

1. Rodar `supabase/migration-bastidores-2026-12-14.sql` no SQL Editor
   (com backup; é idempotente).
2. Agendar o cron (Vercel Cron ou equivalente) chamando
   `GET /api/push?action=dispatch` com
   `Authorization: Bearer $CRON_SECRET` — quanto menor o intervalo,
   menor o atraso do push (a oferta vive 30s; 1 min é o teto útil do
   plano gratuito, avaliar plano/trigger depois).
3. Testar em Android real: ativar no painel do motorista, "Enviar
   teste para mim", fechar o app, criar pedido de teste e ver a
   chamada chegar. Depois iPhone real (abaixo).

## iOS — limitações reais

- Exige **iOS/iPadOS 16.4+** e o site **adicionado à Tela de Início**,
  aberto pelo ícone. Em aba comum do Safari não há
  `Notification`/`PushManager`: o botão vira instrução de instalação
  (`instalar.html`).
- Permissão só em resposta a toque, dentro do app instalado.
- Todo push mostra notificação visível (o `sw.js` sempre mostra).
- Sem conta Apple Developer nem certificado: é o Web Push padrão com
  VAPID, entregue via APNs.

## Cron de dispatch (2026-12-15)
A conta Vercel Hobby só aceita cron diário; o cron de 1 minuto derrubou o deploy e foi removido do vercel.json. O disparo periódico das ofertas deve vir do pg_cron do Supabase chamando /api/push?action=dispatch com o CRON_SECRET, junto da migration de bastidores.
