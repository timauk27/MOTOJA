-- MotoJá — link de localização (GPS) do atendente Instagram
-- 2026-12-15. Rodar no SQL Editor do Supabase DEPOIS de
-- migration-instagram-mototaxi-2026-12-15.sql (se ela ainda não
-- rodou, já inclui estas colunas e este arquivo é só conferência:
-- tudo aqui é idempotente).
--
-- O robô do direct coleta destino/referência/nome/telefone e manda
-- um link de uso único pra cliente confirmar a saída pelo GPS.
-- No banco fica SÓ o hash SHA-256 do token, com validade de
-- 30 minutos e marca de uso (consumo atômico no confirmar).
-- A trava do mototáxi (mototaxi_authorized) NÃO é tocada.

alter table public.instagram_conversations
  add column if not exists loc_token_hash text,
  add column if not exists loc_token_expires_at timestamptz,
  add column if not exists loc_token_used_at timestamptz;

create unique index if not exists idx_ig_conv_loc_token
  on public.instagram_conversations (loc_token_hash)
  where loc_token_hash is not null;

-- Estado novo: aguardando_gps (link enviado, esperando a cliente
-- confirmar na janela). Recria o check com a lista completa.
alter table public.instagram_conversations
  drop constraint if exists instagram_conversations_estado_check;
alter table public.instagram_conversations
  add constraint instagram_conversations_estado_check
  check (estado in ('inicio','origem','destino','referencia','nome',
                    'telefone','aguardando_gps','confirmacao','buscando',
                    'humano','aguardando_autorizacao','encerrada'));

comment on column public.instagram_conversations.loc_token_hash is
  'Hash SHA-256 do token do link de localização (GPS) enviado no direct. Token cru nunca é gravado. Uso único, 30 min.';
