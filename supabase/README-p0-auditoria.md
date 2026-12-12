# P0 da auditoria 12/12/2026 — como publicar

## Ordem (importante)
1. **Site/API já publicados** (push direto): `api/rota.js`,
   `api/criar-pedido.js`, `api/_rota.js`, telas sem campo de km,
   transições por RPC, ícones PNG do app (`api/icon.js`).
   Antes da migration, a API cria pedidos pela RPC antiga, mas com o
   km **calculado no servidor** (geocodificação + rota) — o km do
   cliente já não vale nada.
2. **Rodar a migration no Supabase** (passo que falta, pelo navegador):
   Dashboard > projeto `projeto_motoja` > SQL Editor > New query >
   colar o conteúdo de
   https://motoja.eaclique.com.br/supabase/migration-p0-auditoria.txt
   > Run. Idempotente: pode rodar de novo.
3. Conferir as verificações no fim do arquivo (funções novas,
   `create_guest_order` sem grant para anon, `orders` sem
   insert/update para authenticated) e testar:
   - pedir sem conta (endereços reais) → motorista online recebe;
   - aprovar motorista só com foto/CNH/certificado aprovados;
   - `https://motoja.eaclique.com.br/api/icon?tam=512` → 200 PNG.

## O que a migration fecha
- **Máquina de estados**: sem INSERT/UPDATE/DELETE direto do cliente
  em `orders/rides/deliveries/drivers/driver_documents` (policy +
  grant + trigger). Transições por RPC com ator + estado conferidos:
  `driver_advance_order/ride`, `cancel_order/ride`,
  `cancel_guest_job`, `register_driver`,
  `register_driver_document`, `admin_review_driver_document`,
  `admin_set_driver_status`, `admin_release_counter_offer`.
  Aceite continua só pela oferta do dispatch.
- **Anti-flood guest**: telefone (2 abertos, 5/h, 10/dia, duplicado
  bloqueado), IP hasheado (10/h, 30/dia), global (60/h), guest
  aguardando 2h+ cancela, `expire_offers` só logado + trava de 5s.
- **Distância no servidor**: criação só pela API (geocodifica no
  OpenStreetMap, rota OSRM, fallback linha reta × 1,3) gravando pelas
  funções `create_*_internal`, que anon/authenticated não executam.
  RPCs antigas de km digitado perdem o grant. Acima de 10 km o
  dispatch **não chama** antes da negociação/liberação do admin.
- **Identidade do motorista**: aprovado não troca CPF/CNH/placa/
  nascimento/categoria; trocar veículo ou reenviar documento de
  identidade volta para `pending` e offline; documento nasce
  `pending`; aprovação exige checklist + documentos aprovados.
- **Token guest**: expira em 24h (2h após encerrar); GPS só com
  trabalho ativo e heartbeat fresco; offline apaga coordenadas.

## Dependências/limites honestos
- A API usa `POSTGRES_URL_NON_POOLING`/`POSTGRES_URL` da integração
  Supabase↔Vercel e o pacote `pg` (`package.json`). Sem essas
  variáveis, cai no fallback pré-migration (e, depois da migration,
  a criação falha até as variáveis existirem — conferir no painel
  da Vercel se algo der errado).
- Geocodificação gratuita (Nominatim/OSRM) em cidade pequena é
  imperfeita: rua sem número pode cair no meio da rua; endereço não
  localizado **não cria pedido** (pede endereço mais completo).
  Evolução: provedor pago de geocodificação quando houver volume.
- Preço, split e decisões legais/comerciais **não** foram alterados.
