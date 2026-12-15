-- MotoJá — atendente de mototáxi pelo Instagram (@motojaapp)
-- 2026-12-15. Rodar no SQL Editor do Supabase (projeto motoja).
--
-- O que cria:
--   instagram_conversations  1 linha por cliente do direct (IGSID),
--                            estado da conversa, dados mínimos do
--                            trajeto, pausa pra humano, corrida ligada.
--   instagram_messages       histórico entrada/saída; provider_message_id
--                            único = idempotência do webhook da Meta.
-- Escrita: só o servidor (conexão direta da API, como criar-pedido).
-- Leitura/retomada: painel admin, admin_can('suporte', ...).
-- Nenhuma corrida é criada por esta migration e a trava do mototáxi
-- (mototaxi_authorized) NÃO é tocada.

create table if not exists public.instagram_conversations (
  id uuid primary key default gen_random_uuid(),
  igsid text not null unique,
  username text,
  estado text not null default 'inicio'
    check (estado in ('inicio','origem','destino','referencia','nome',
                      'telefone','aguardando_gps','confirmacao','buscando',
                      'humano','aguardando_autorizacao','encerrada')),
  -- Link de localização (GPS) de uso único: só o hash do token.
  loc_token_hash text,
  loc_token_expires_at timestamptz,
  loc_token_used_at timestamptz,
  dados jsonb not null default '{}'::jsonb,
  humano boolean not null default false,
  ride_id uuid references public.rides (id) on delete set null,
  last_notified_status text,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.instagram_conversations is
  'Conversas do direct @motojaapp atendidas pelo robô de mototáxi. Cliente sem cadastro, identificado pelo IGSID; dados = trajeto mínimo (origem/destino/referência/nome/telefone). humano=true pausa a automação.';
create index if not exists idx_ig_conv_updated
  on public.instagram_conversations (updated_at desc);
create unique index if not exists idx_ig_conv_loc_token
  on public.instagram_conversations (loc_token_hash)
  where loc_token_hash is not null;
create index if not exists idx_ig_conv_ride
  on public.instagram_conversations (ride_id) where ride_id is not null;

create table if not exists public.instagram_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null
    references public.instagram_conversations (id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  body text not null check (char_length(body) <= 2000),
  provider_message_id text unique,
  created_at timestamptz not null default now()
);
comment on table public.instagram_messages is
  'Mensagens do direct (entrada do cliente / saída do MotoJá). provider_message_id único garante que reentrega do webhook da Meta não processa duas vezes.';
create index if not exists idx_ig_msg_conv
  on public.instagram_messages (conversation_id, created_at);

alter table public.instagram_conversations enable row level security;
alter table public.instagram_messages enable row level security;

drop policy if exists ig_conv_select_suporte on public.instagram_conversations;
create policy ig_conv_select_suporte on public.instagram_conversations
  for select to authenticated
  using ((select public.admin_can('suporte', 'ver')));

drop policy if exists ig_conv_update_suporte on public.instagram_conversations;
create policy ig_conv_update_suporte on public.instagram_conversations
  for update to authenticated
  using ((select public.admin_can('suporte', 'mexer')))
  with check ((select public.admin_can('suporte', 'mexer')));

drop policy if exists ig_msg_select_suporte on public.instagram_messages;
create policy ig_msg_select_suporte on public.instagram_messages
  for select to authenticated
  using ((select public.admin_can('suporte', 'ver')));

revoke all on public.instagram_conversations from public, anon;
revoke all on public.instagram_messages from public, anon;
grant select, update on public.instagram_conversations to authenticated;
grant select on public.instagram_messages to authenticated;

-- Retenção: conversa encerrada há mais de 180 dias pode ser apagada
-- (LGPD, dado mínimo). Rodar manualmente ou agendar no pg_cron:
--   delete from public.instagram_conversations
--    where estado = 'encerrada' and updated_at < now() - interval '180 days';
