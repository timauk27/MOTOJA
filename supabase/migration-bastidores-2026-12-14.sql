-- ============================================================================
-- MotoJá — Migration BASTIDORES (2026-12-14): Web Push, monitoramento,
-- endereços favoritos/recorrência da loja e avaliação do motorista.
-- ----------------------------------------------------------------------------
-- PREPARADA, NÃO EXECUTADA. Rodar manualmente no Supabase (SQL Editor)
-- com o Tiago presente, depois de backup. Idempotente: pode rodar de
-- novo sem duplicar (IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY
-- IF EXISTS).
--
-- PRÉ-REQUISITOS (nesta ordem): schema-v2.sql, migration-dispatch.sql
-- (dispatch_offers) e migration-p0-auditoria.sql (token guest com
-- expiração, is_server_write, escrita só via RPC/servidor).
--
-- O QUE CRIA:
--  1) push_subscriptions + RLS (cada usuário só as próprias; envio lê
--     via pg direto no servidor, fora do RLS) e
--     dispatch_offers.push_notified_at (marca atômica do api/push.js).
--  2) analytics_events + client_errors (monitoramento próprio, sem
--     cookie, sem IP cru — só ip_hash com sal do dia). Leitura só
--     admin; escrita só servidor (pg). Retenção: função de limpeza
--     (analytics 180 dias, erros 90 dias, assinatura push sem uso
--     há 180 dias) para agendar no pg_cron quando quiser.
--  3) store_favorite_addresses + store_recurring_orders (lojista
--     salva endereços e entregas recorrentes; RLS por dono da loja).
--     A CRIAÇÃO automática do pedido recorrente NÃO está aqui: falta
--     o worker que chama a criação no servidor (preço nasce no banco).
--     Fica a consulta interna de vencidos para esse worker futuro.
--  4) Avaliação: orders.rating/rating_comment/rated_at,
--     rides.rating_comment/rated_at (rides.rating já existia) e a RPC
--     rate_guest_job(token, nota, comentário) — o guest avalia pelo
--     mesmo token de acompanhamento (hash sha256, igual ao
--     get_guest_tracking). Uma avaliação por trabalho, só depois de
--     entregue/concluído, até 7 dias depois do fim (o token de
--     ACOMPANHAMENTO expira antes; aqui ele só vale para avaliar,
--     não reabre rastreio). Atualiza drivers.rating (média de
--     entregas + corridas avaliadas).
--
-- NÃO altera preço, split, dispatch nem decisão legal/comercial.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1) Web Push: assinaturas por usuário/aparelho
-- ----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://'),
  constraint push_subscriptions_endpoint_len check (char_length(endpoint) <= 2048),
  constraint push_subscriptions_keys_len check (
    char_length(p256dh) between 80 and 120 and char_length(auth) between 20 and 90)
);
comment on table public.push_subscriptions is 'Assinaturas Web Push por aparelho. p256dh/auth são material criptográfico da assinatura: nunca expor em API pública nem logar. Escrita pelo api/push.js (pg direto, user_id do JWT); RLS abaixo é defesa em profundidade.';
create index if not exists idx_push_subscriptions_user
  on public.push_subscriptions (user_id, last_seen_at desc);
drop trigger if exists trg_push_subscriptions_updated_at on public.push_subscriptions;
create trigger trg_push_subscriptions_updated_at
  before update on public.push_subscriptions
  for each row execute function public.set_updated_at();

alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_select_own on public.push_subscriptions;
create policy push_subscriptions_select_own
  on public.push_subscriptions for select
  using (auth.uid() = user_id);
drop policy if exists push_subscriptions_insert_own on public.push_subscriptions;
create policy push_subscriptions_insert_own
  on public.push_subscriptions for insert
  with check (auth.uid() = user_id);
drop policy if exists push_subscriptions_update_own on public.push_subscriptions;
create policy push_subscriptions_update_own
  on public.push_subscriptions for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists push_subscriptions_delete_own on public.push_subscriptions;
create policy push_subscriptions_delete_own
  on public.push_subscriptions for delete
  using (auth.uid() = user_id);
revoke all on public.push_subscriptions from public, anon;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Marca de "push já tentado" da oferta: o api/push.js reivindica as
-- ofertas pendentes com UPDATE ... SKIP LOCKED nesta coluna, então
-- dois crons simultâneos não mandam a mesma chamada duas vezes.
alter table public.dispatch_offers
  add column if not exists push_notified_at timestamptz;
comment on column public.dispatch_offers.push_notified_at is 'Quando o servidor tentou avisar o motorista por Web Push (at-most-once). NULL = ainda não tentou.';
create index if not exists idx_dispatch_offers_push_pendente
  on public.dispatch_offers (created_at)
  where status = 'offered' and push_notified_at is null;

-- ----------------------------------------------------------------------------
-- 2) Monitoramento próprio (analytics com consentimento + erros técnicos)
-- ----------------------------------------------------------------------------
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  event_name text not null check (event_name in
    ('page_view', 'pedido_inicio', 'pedido_criado')),
  path text not null check (char_length(path) <= 200),
  referrer_path text check (referrer_path is null or char_length(referrer_path) <= 200),
  session_id text check (session_id is null or char_length(session_id) between 8 and 64),
  props jsonb not null default '{}'::jsonb check (jsonb_typeof(props) = 'object'),
  ip_hash text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 200),
  created_at timestamptz not null default now()
);
comment on table public.analytics_events is 'Funil próprio sem cookie, só com consentimento aceito no banner (js/monitor.js). Sem IP cru (ip_hash com sal do dia), sem query string, sem dado pessoal. Escrita só via pg no api/monitor.js.';
create index if not exists idx_analytics_events_created
  on public.analytics_events (created_at desc);
create index if not exists idx_analytics_events_funil
  on public.analytics_events (event_name, created_at desc);

create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  message text not null check (char_length(message) between 1 and 300),
  path text not null check (char_length(path) <= 200),
  source_path text check (source_path is null or char_length(source_path) <= 200),
  line_no integer check (line_no is null or line_no >= 0),
  col_no integer check (col_no is null or col_no >= 0),
  ip_hash text,
  user_agent text check (user_agent is null or char_length(user_agent) <= 200),
  created_at timestamptz not null default now()
);
comment on table public.client_errors is 'Erros técnicos mínimos do navegador, mensagem já limpa de e-mail/token/query no cliente e de novo no servidor. Sem stack, sem IP cru.';
create index if not exists idx_client_errors_created
  on public.client_errors (created_at desc);

alter table public.analytics_events enable row level security;
alter table public.client_errors enable row level security;
drop policy if exists analytics_events_select_admin on public.analytics_events;
create policy analytics_events_select_admin
  on public.analytics_events for select
  using (public.is_admin());
drop policy if exists client_errors_select_admin on public.client_errors;
create policy client_errors_select_admin
  on public.client_errors for select
  using (public.is_admin());
-- Sem policy de escrita para anon/authenticated: quem grava é o
-- servidor (pg direto). Grant de select só para a policy do admin valer.
revoke all on public.analytics_events from public, anon, authenticated;
revoke all on public.client_errors from public, anon, authenticated;
grant select on public.analytics_events to authenticated;
grant select on public.client_errors to authenticated;

-- Retenção: apaga o que passou do prazo. Só servidor/cron executa
-- (revoke de todo mundo; pg direto e SQL Editor rodam como dono).
create or replace function public.cleanup_monitoring_data()
returns table (analytics_apagados bigint, erros_apagados bigint, push_apagadas bigint)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_a bigint; v_e bigint; v_p bigint;
begin
  delete from public.analytics_events where created_at < now() - interval '180 days';
  get diagnostics v_a = row_count;
  delete from public.client_errors where created_at < now() - interval '90 days';
  get diagnostics v_e = row_count;
  delete from public.push_subscriptions where last_seen_at < now() - interval '180 days';
  get diagnostics v_p = row_count;
  return query select v_a, v_e, v_p;
end;
$$;
revoke all on function public.cleanup_monitoring_data() from public, anon, authenticated;
-- Agendamento sugerido (rodar à mão, uma vez, se pg_cron estiver ativo):
--   select cron.schedule('motoja-limpeza-monitoramento', '17 4 * * *',
--     $$select public.cleanup_monitoring_data()$$);

-- ----------------------------------------------------------------------------
-- 3) Loja: endereços favoritos + entregas recorrentes
-- ----------------------------------------------------------------------------
create table if not exists public.store_favorite_addresses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60),
  address text not null check (char_length(btrim(address)) between 5 and 200),
  lat numeric(10, 7) check (lat is null or (lat >= -90 and lat <= 90)),
  lng numeric(10, 7) check (lng is null or (lng >= -180 and lng <= 180)),
  phone text check (phone is null or char_length(phone) <= 20),
  notes text check (notes is null or char_length(notes) <= 300),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.store_favorite_addresses is 'Endereços que a loja usa sempre (coleta/entrega), salvos pelo lojista dono da loja.';
create unique index if not exists idx_store_favorite_label
  on public.store_favorite_addresses (store_id, lower(btrim(label)));
create unique index if not exists idx_store_favorite_default
  on public.store_favorite_addresses (store_id) where is_default;
create index if not exists idx_store_favorite_store
  on public.store_favorite_addresses (store_id, created_at desc);
drop trigger if exists trg_store_favorite_addresses_updated_at
  on public.store_favorite_addresses;
create trigger trg_store_favorite_addresses_updated_at
  before update on public.store_favorite_addresses
  for each row execute function public.set_updated_at();

create table if not exists public.store_recurring_orders (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  favorite_address_id uuid references public.store_favorite_addresses (id)
    on delete set null,
  label text check (label is null or char_length(btrim(label)) between 1 and 60),
  recipient_phone text check (recipient_phone is null or char_length(recipient_phone) <= 20),
  pickup_address text not null check (char_length(btrim(pickup_address)) between 5 and 200),
  dropoff_address text not null check (char_length(btrim(dropoff_address)) between 5 and 200),
  pickup_lat numeric(10, 7), pickup_lng numeric(10, 7),
  dropoff_lat numeric(10, 7), dropoff_lng numeric(10, 7),
  payment_method public.payment_method not null default 'pix',
  notes text check (notes is null or char_length(notes) <= 300),
  -- 0 = domingo ... 6 = sábado (extract(dow) do Postgres).
  days_of_week integer[] not null check (
    cardinality(days_of_week) between 1 and 7
    and days_of_week <@ array[0, 1, 2, 3, 4, 5, 6]),
  time_of_day time not null,
  timezone text not null default 'America/Sao_Paulo'
    check (char_length(timezone) <= 60),
  is_active boolean not null default true,
  next_run_at timestamptz,
  last_created_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.store_recurring_orders is 'Entrega recorrente da loja (dias + horário). Só o cadastro/agenda: quem cria o pedido na hora certa é worker futuro no servidor, pelo mesmo caminho de preço do api/criar-pedido.';
create index if not exists idx_store_recurring_store
  on public.store_recurring_orders (store_id, is_active);
create index if not exists idx_store_recurring_due
  on public.store_recurring_orders (next_run_at) where is_active;
drop trigger if exists trg_store_recurring_orders_updated_at
  on public.store_recurring_orders;
create trigger trg_store_recurring_orders_updated_at
  before update on public.store_recurring_orders
  for each row execute function public.set_updated_at();

alter table public.store_favorite_addresses enable row level security;
alter table public.store_recurring_orders enable row level security;

drop policy if exists store_favorite_addresses_owner_or_admin
  on public.store_favorite_addresses;
create policy store_favorite_addresses_owner_or_admin
  on public.store_favorite_addresses for all
  using (public.is_admin() or exists (
    select 1 from public.stores s
     where s.id = store_id and s.owner_id = auth.uid()))
  with check (public.is_admin() or exists (
    select 1 from public.stores s
     where s.id = store_id and s.owner_id = auth.uid()));

drop policy if exists store_recurring_orders_owner_or_admin
  on public.store_recurring_orders;
create policy store_recurring_orders_owner_or_admin
  on public.store_recurring_orders for all
  using (public.is_admin() or exists (
    select 1 from public.stores s
     where s.id = store_id and s.owner_id = auth.uid()))
  with check (public.is_admin() or exists (
    select 1 from public.stores s
     where s.id = store_id and s.owner_id = auth.uid()));

revoke all on public.store_favorite_addresses from public, anon;
revoke all on public.store_recurring_orders from public, anon;
grant select, insert, update, delete
  on public.store_favorite_addresses to authenticated;
grant select, insert, update, delete
  on public.store_recurring_orders to authenticated;

-- Vencidos para o worker futuro: só servidor (pg direto/SQL Editor).
create or replace function public.store_recurring_orders_due_internal()
returns setof public.store_recurring_orders
language sql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
  select * from public.store_recurring_orders
   where is_active and next_run_at is not null and next_run_at <= now()
   order by next_run_at
   limit 100;
$$;
revoke all on function public.store_recurring_orders_due_internal()
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4) Avaliação do motorista pelo guest (token de acompanhamento)
-- ----------------------------------------------------------------------------
alter table public.orders add column if not exists rating integer;
alter table public.orders add column if not exists rating_comment text;
alter table public.orders add column if not exists rated_at timestamptz;
alter table public.rides add column if not exists rating integer;
alter table public.rides add column if not exists rating_comment text;
alter table public.rides add column if not exists rated_at timestamptz;
-- Colunas do token (idempotente com a P0, para esta migration não
-- depender da ordem exata de execução das duas).
alter table public.orders add column if not exists guest_token_expires_at timestamptz;
alter table public.rides add column if not exists guest_token_expires_at timestamptz;

do $$ begin
  alter table public.orders add constraint orders_rating_range
    check (rating is null or (rating >= 1 and rating <= 5));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_rating_comment_len
    check (rating_comment is null or char_length(rating_comment) <= 500);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.rides add constraint rides_rating_comment_len
    check (rating_comment is null or char_length(rating_comment) <= 500);
exception when duplicate_object then null; end $$;
comment on column public.orders.rating is 'Nota 1-5 do cliente para o motorista, via rate_guest_job. NULL = não avaliado.';
comment on column public.rides.rating is 'Nota 1-5 do passageiro para o motorista, via rate_guest_job. NULL = não avaliado.';

-- Nota/comentário só mudam pela RPC (security definer = current_user
-- dono) ou admin/servidor — nunca por update direto do cliente.
create or replace function public.guard_rating_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin')
     or public.is_admin() then
    return new;
  end if;
  if new.rating is distinct from old.rating
     or new.rating_comment is distinct from old.rating_comment
     or new.rated_at is distinct from old.rated_at then
    raise exception 'avaliação só entra pela função de avaliação';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_rating_update() from public, anon, authenticated;
drop trigger if exists trg_orders_guard_rating on public.orders;
create trigger trg_orders_guard_rating
  before update on public.orders
  for each row execute function public.guard_rating_update();
drop trigger if exists trg_rides_guard_rating on public.rides;
create trigger trg_rides_guard_rating
  before update on public.rides
  for each row execute function public.guard_rating_update();

-- Recalcula drivers.rating = média das notas (entregas + corridas).
create or replace function public.recompute_driver_rating_internal(p_driver_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_media numeric;
begin
  select round(avg(nota), 2) into v_media from (
    select rating as nota from public.orders
     where driver_id = p_driver_id and rating is not null
    union all
    select rating as nota from public.rides
     where driver_id = p_driver_id and rating is not null
  ) notas;
  update public.drivers
     set rating = coalesce(v_media, 0)
   where id = p_driver_id;
  return coalesce(v_media, 0);
end;
$$;
revoke all on function public.recompute_driver_rating_internal(uuid)
  from public, anon, authenticated;

create or replace function public.rate_guest_job(
  p_token text, p_rating integer, p_comment text default null)
returns table (kind text, record_id uuid, rating integer, driver_rating numeric)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_hash text;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_order public.orders%rowtype;
  v_ride public.rides%rowtype;
  v_driver_rating numeric;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'token de acompanhamento inválido';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    raise exception 'nota deve ser de 1 a 5';
  end if;
  if v_comment is not null and char_length(v_comment) > 500 then
    raise exception 'comentário passou de 500 caracteres';
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');

  select * into v_order from public.orders o
   where o.guest_tracking_token_hash = v_hash
   for update;
  if found then
    if v_order.status <> 'delivered' or v_order.driver_id is null then
      raise exception 'só dá para avaliar depois da entrega concluída';
    end if;
    if v_order.rated_at is not null then
      raise exception 'este trabalho já foi avaliado';
    end if;
    if v_order.delivered_at is null
       or v_order.delivered_at < now() - interval '7 days' then
      raise exception 'prazo de avaliação encerrado';
    end if;
    update public.orders
       set rating = p_rating, rating_comment = v_comment, rated_at = now()
     where id = v_order.id;
    v_driver_rating := public.recompute_driver_rating_internal(v_order.driver_id);
    return query select 'order'::text, v_order.id, p_rating, v_driver_rating;
    return;
  end if;

  select * into v_ride from public.rides r
   where r.guest_tracking_token_hash = v_hash
   for update;
  if found then
    if v_ride.status <> 'completed' or v_ride.driver_id is null then
      raise exception 'só dá para avaliar depois da corrida concluída';
    end if;
    if v_ride.rated_at is not null then
      raise exception 'este trabalho já foi avaliado';
    end if;
    if v_ride.completed_at is null
       or v_ride.completed_at < now() - interval '7 days' then
      raise exception 'prazo de avaliação encerrado';
    end if;
    update public.rides
       set rating = p_rating, rating_comment = v_comment, rated_at = now()
     where id = v_ride.id;
    v_driver_rating := public.recompute_driver_rating_internal(v_ride.driver_id);
    return query select 'ride'::text, v_ride.id, p_rating, v_driver_rating;
    return;
  end if;

  raise exception 'token de acompanhamento inválido ou expirado';
end;
$$;
comment on function public.rate_guest_job(text, integer, text) is 'Guest avalia o motorista com o token de acompanhamento (hash sha256). Uma vez só, após entregue/concluído, até 7 dias. Não reabre o rastreio.';
revoke all on function public.rate_guest_job(text, integer, text) from public;
grant execute on function public.rate_guest_job(text, integer, text)
  to anon, authenticated;

-- ============================================================================
-- VERIFICAÇÃO RÁPIDA (rode depois, se quiser):
--   select to_regclass('public.push_subscriptions'),
--          to_regclass('public.analytics_events'),
--          to_regclass('public.client_errors'),
--          to_regclass('public.store_favorite_addresses'),
--          to_regclass('public.store_recurring_orders');
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'dispatch_offers'
--      and column_name = 'push_notified_at';
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and proname in
--      ('rate_guest_job', 'cleanup_monitoring_data',
--       'store_recurring_orders_due_internal');
-- ============================================================================
