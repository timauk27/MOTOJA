# Dispatch MotoJá (v11) — chamada automática de motorista

## Como publicar (ordem importa)

1. **Banco primeiro:** Supabase Dashboard → projeto `projeto_motoja` →
   SQL Editor → New query → colar `migration-dispatch.sql` inteiro → Run.
   É idempotente (pode rodar de novo). Sem a migração, o painel do
   motorista mostra erro ao ficar online (as RPCs ainda não existem),
   mas o resto do site continua funcionando.
2. **Site depois:** push do conteúdo de `site-v11/` para o GitHub
   (Vercel atualiza sozinha). Anti-cache já em `?v=16`.
3. **Teste de ponta a ponta (2 celulares):**
   - Motorista aprovado entra em `/motorista.html`, toca
     "Ficar online e receber chamadas" e aceita o GPS.
   - Cliente pede sem conta em `/pedir.html` (mototáxi ou entrega).
   - A chamada aparece no painel do motorista com som/vibração e
     contagem de 30s. Aceitar → cliente vê "Motorista a caminho" com
     nome/veículo/placa. Recusar/não responder → próximo motorista
     online é chamado automaticamente.
   - Sem nenhum motorista online: cliente vê "Procurando motorista…"
     e, quando um ficar online, é chamado na hora.

## Como funciona

- Trigger na criação do pedido/corrida dispara o dispatch (guest,
  logado, loja ou admin) — não depende do navegador de quem pediu.
- Um motorista por vez: aprovado + online (heartbeat < 90s) + livre,
  o mais próximo da coleta/origem quando há coordenadas.
- 30 segundos para aceitar. Recusa ou expiração chama o próximo,
  sem repetir quem já recusou/expirou naquele pedido.
- Aceite atômico no banco: só um motorista trava o pedido.
- Motorista sem sinal há mais de 90s sai da fila (marcado offline).
- `expire_offers()` roda pelo polling das telas abertas (cliente a
  cada 5s, motorista a cada 3s, admin/dashboard a cada 15s).

## Limitações honestas do piloto

- **Sem tela aberta, a fila pausa:** se ninguém estiver com o site
  aberto (cliente, motorista ou admin), uma chamada vencida só expira
  e chama o próximo na próxima abertura/polling. Correção futura sem
  mudar o desenho: agendar `select public.expire_offers();` no
  pg_cron do Supabase a cada minuto.
- **Sem push de verdade:** a chamada só chega com o painel do
  motorista aberto no navegador (som/vibração dependem do aparelho e
  de o motorista ter tocado em "Ficar online"). Push em segundo plano
  exige app/PWA com notificações — próximo passo.
- **GPS é do navegador:** sem permissão de localização o motorista
  continua chamável, mas sem prioridade de proximidade; com a tela
  apagada, o heartbeat pode parar e ele sai da fila em 90s.
- **Telefone do cliente** não é mostrado ao motorista antes do
  aceite (privacidade); depois do aceite, o contato segue o fluxo
  atual (painel/WhatsApp oficial quando definido).
- Pagamento Pix/cartão continua como estava (gateway pendente);
  o dispatch não mexe em preço nem split.
