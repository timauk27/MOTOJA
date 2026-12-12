-- ============================================================================
-- MotoJá — Migração P0 AUDITORIA 2026-12-12 (segurança / máquina de estados)
-- ----------------------------------------------------------------------------
-- COMO RODAR: Supabase Dashboard > projeto projeto_motoja > SQL Editor >
-- New query > colar este arquivo inteiro > Run. Idempotente.
-- PRÉ-REQUISITOS: schema-v2.sql + migration-dispatch.sql já rodados.
--
-- O QUE FECHA (auditoria 12/12/2026, cena "bandido"):
--  1) Máquina de estados: INSERT/UPDATE/DELETE direto em orders, rides,
--     deliveries, drivers e driver_documents deixa de existir para o
--     cliente (RLS sem policy de escrita + grant revogado + trigger que
--     bloqueia DML direto mesmo se policy voltar). Toda escrita passa
--     por RPC security definer que confere ator + estado atual + campos.
--     Aceite continua só via oferta do dispatch (driver_accept_offer).
--  2) Anti-flood guest: limite por telefone (2 abertos, 5/hora, 10/dia),
--     por IP hasheado (10/hora, 30/dia) e global (60/hora); duplicado
--     aberto do mesmo telefone bloqueado; pedido guest aguardando há
--     mais de 2h sem motorista é cancelado pela manutenção do dispatch;
--     expire_offers() sai do anon e ganha trava de frequência (5s).
--  3) Distância no servidor: km digitado pelo cliente não é mais aceito.
--     A criação (guest e lojista) passa pela API do site (Vercel), que
--     geocodifica origem/destino (OpenStreetMap/Nominatim), calcula a
--     rota (OSRM) e grava coordenadas + km calculado. As funções
--     internas de criação NÃO são executáveis por anon/authenticated:
--     só o servidor (conexão direta do banco) as chama. As RPCs antigas
--     create_guest_order/create_guest_ride perdem o grant público.
--     Acima de 10 km (counter_offer_required) o dispatch NÃO chama
--     motorista antes da negociação/liberação do admin.
--  4) Identidade do motorista: aprovado não troca CPF/CNH/placa/
--     nascimento/categoria nem por RPC (só admin); trocar veículo ou
--     reenviar documento de identidade volta para 'pending' e offline;
--     documento sempre nasce 'pending'; aprovação do motorista exige
--     documentos obrigatórios aprovados + requisitos legais conferidos
--     no servidor (admin_set_driver_status).
--  5) Token guest com expiração: 24h da criação; encerrado o pedido,
--     expira 2h depois. Localização do motorista só com trabalho ativo
--     e heartbeat fresco; motorista offline tem coordenadas apagadas.
--
-- NÃO altera preço, split, tabela nem decisão legal/comercial.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0) Colunas novas
-- ----------------------------------------------------------------------------
alter table public.orders add column if not exists guest_tracking_token_hash text;
alter table public.orders add column if not exists guest_ip_hash text;
alter table public.orders add column if not exists guest_token_expires_at timestamptz;
alter table public.orders add column if not exists distance_source text;
alter table public.rides  add column if not exists guest_tracking_token_hash text;
alter table public.rides  add column if not exists guest_ip_hash text;
alter table public.rides  add column if not exists guest_token_expires_at timestamptz;
alter table public.rides  add column if not exists distance_source text;
comment on column public.orders.guest_ip_hash is 'SHA-256 do IP de criação do pedido guest (anti-flood). Nunca o IP puro.';
comment on column public.orders.guest_token_expires_at is 'Expiração do token de acompanhamento guest: 24h da criação, ou 2h após o encerramento.';
comment on column public.orders.distance_source is 'Como o km foi obtido: osrm (rota), haversine (estimativa por coordenadas) — nunca digitado pelo cliente.';

-- Tokens antigos ganham expiração (24h da criação; encerrados, 2h do fim).
update public.orders
   set guest_token_expires_at = least(
         created_at + interval '24 hours',
         coalesce(delivered_at, cancelled_at, created_at + interval '24 hours') + interval '2 hours')
 where guest_tracking_token_hash is not null and guest_token_expires_at is null;
update public.rides
   set guest_token_expires_at = least(
         created_at + interval '24 hours',
         coalesce(completed_at, cancelled_at, created_at + interval '24 hours') + interval '2 hours')
 where guest_tracking_token_hash is not null and guest_token_expires_at is null;

create index if not exists idx_orders_guest_phone_created
  on public.orders (guest_phone, created_at desc) where guest_phone is not null;
create index if not exists idx_rides_guest_phone_created
  on public.rides (guest_phone, created_at desc) where guest_phone is not null;
create index if not exists idx_orders_guest_ip_created
  on public.orders (guest_ip_hash, created_at desc) where guest_ip_hash is not null;
create index if not exists idx_rides_guest_ip_created
  on public.rides (guest_ip_hash, created_at desc) where guest_ip_hash is not null;

-- Trava de frequência da manutenção do dispatch (anti-DoS do polling).
create table if not exists public.dispatch_maintenance (
  id integer primary key default 1,
  last_run_at timestamptz not null default '-infinity'::timestamptz,
  constraint dispatch_maintenance_singleton check (id = 1)
);
insert into public.dispatch_maintenance (id) values (1) on conflict (id) do nothing;
alter table public.dispatch_maintenance enable row level security;
revoke all on public.dispatch_maintenance from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 1) Helpers internos
-- ----------------------------------------------------------------------------

-- Escrita "do servidor": função security definer (dona = postgres),
-- service_role ou SQL Editor. Cliente PostgREST roda como anon/
-- authenticated e NUNCA passa aqui.
create or replace function public.is_server_write()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select current_user in ('postgres', 'service_role', 'supabase_admin')
      or session_user in ('postgres', 'service_role', 'supabase_admin');
$$;
revoke all on function public.is_server_write() from public, anon, authenticated;

-- Servidor de verdade (conexão direta do banco / SQL Editor /
-- service_role). PostgREST de cliente tem session_user = authenticator
-- e NÃO passa, mesmo dentro de função security definer.
create or replace function public.is_direct_server()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select session_user in ('postgres', 'supabase_admin')
      or current_user = 'service_role';
$$;
revoke all on function public.is_direct_server() from public, anon, authenticated;

create or replace function public.audit_write(
  p_actor uuid, p_action text, p_table text, p_record uuid,
  p_old jsonb default null, p_new jsonb default null
) returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (p_actor, p_action, p_table, p_record, p_old, p_new);
exception when others then
  null; -- auditoria nunca derruba a operação principal
end;
$$;
revoke all on function public.audit_write(uuid, text, text, uuid, jsonb, jsonb)
  from public, anon, authenticated;

-- Distância em linha reta (km) entre coordenadas — último recurso quando
-- a rota (OSRM) não responde; a API multiplica pelo fator viário.
create or replace function public.haversine_km(
  p_lat1 numeric, p_lng1 numeric, p_lat2 numeric, p_lng2 numeric
) returns numeric
language sql
immutable
set search_path = public, pg_temp
as $$
  select round((6371 * 2 * asin(sqrt(
    power(sin(radians((p_lat2 - p_lat1) / 2)), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2))
      * power(sin(radians((p_lng2 - p_lng1) / 2)), 2)
  )))::numeric, 2);
$$;
revoke all on function public.haversine_km(numeric, numeric, numeric, numeric)
  from public, anon, authenticated;

-- Validação de coordenadas: dentro do Brasil e num raio plausível de
-- Entre Rios de Minas (centro aprox. -20.67, -44.06; raio ~120 km).
create or replace function public.valid_job_coords(
  p_lat numeric, p_lng numeric
) returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_lat is not null and p_lng is not null
     and p_lat between -34 and 6 and p_lng between -74 and -34
     and public.haversine_km(-20.67, -44.06, p_lat, p_lng) <= 120;
$$;
revoke all on function public.valid_job_coords(numeric, numeric)
  from public, anon, authenticated;

-- Telefone brasileiro plausível: DDD 11–99 + 8 ou 9 dígitos.
create or replace function public.valid_br_phone(p_phone text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_phone ~ '^[1-9][0-9](9[0-9]{8}|[2-9][0-9]{7})$';
$$;
revoke all on function public.valid_br_phone(text) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2) Anti-flood guest (telefone + IP + global + duplicado)
-- ----------------------------------------------------------------------------
create or replace function public.guest_rate_check(
  p_phone text, p_ip_hash text, p_pickup text, p_dropoff text
) returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_open int; v_hour int; v_day int; v_ip_hour int; v_ip_day int; v_global int;
begin
  -- Serializa criações guest concorrentes do mesmo telefone/IP.
  perform pg_advisory_xact_lock(hashtext('mj_guest_' || p_phone));
  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtext('mj_guest_ip_' || p_ip_hash));
  end if;

  select count(*) into v_open from (
    select 1 from public.orders
     where guest_phone = p_phone
       and status in ('created','waiting_driver','accepted','preparing','picked_up','on_way')
    union all
    select 1 from public.rides
     where guest_phone = p_phone
       and status in ('requested','waiting_driver','accepted','on_way','in_progress')
  ) s;
  if v_open >= 2 then
    raise exception 'você já tem % pedidos em andamento neste telefone. Acompanhe o pedido atual ou aguarde ele terminar.', v_open;
  end if;

  if exists (
    select 1 from public.orders
     where guest_phone = p_phone
       and status in ('created','waiting_driver','accepted','preparing','picked_up','on_way')
       and lower(btrim(pickup_address)) = lower(btrim(p_pickup))
       and lower(btrim(dropoff_address)) = lower(btrim(p_dropoff))
    union all
    select 1 from public.rides
     where guest_phone = p_phone
       and status in ('requested','waiting_driver','accepted','on_way','in_progress')
       and lower(btrim(origin_address)) = lower(btrim(p_pickup))
       and lower(btrim(destination_address)) = lower(btrim(p_dropoff))
  ) then
    raise exception 'já existe um pedido em andamento com estes endereços neste telefone.';
  end if;

  select count(*) into v_hour from (
    select 1 from public.orders where guest_phone = p_phone and created_at > now() - interval '1 hour'
    union all
    select 1 from public.rides where guest_phone = p_phone and created_at > now() - interval '1 hour'
  ) s;
  if v_hour >= 5 then
    raise exception 'muitos pedidos neste telefone na última hora. Tente de novo mais tarde.';
  end if;

  select count(*) into v_day from (
    select 1 from public.orders where guest_phone = p_phone and created_at > now() - interval '24 hours'
    union all
    select 1 from public.rides where guest_phone = p_phone and created_at > now() - interval '24 hours'
  ) s;
  if v_day >= 10 then
    raise exception 'limite diário de pedidos sem conta atingido neste telefone.';
  end if;

  if p_ip_hash is not null then
    select count(*) into v_ip_hour from (
      select 1 from public.orders where guest_ip_hash = p_ip_hash and created_at > now() - interval '1 hour'
      union all
      select 1 from public.rides where guest_ip_hash = p_ip_hash and created_at > now() - interval '1 hour'
    ) s;
    if v_ip_hour >= 10 then
      raise exception 'muitos pedidos desta conexão na última hora. Tente de novo mais tarde.';
    end if;
    select count(*) into v_ip_day from (
      select 1 from public.orders where guest_ip_hash = p_ip_hash and created_at > now() - interval '24 hours'
      union all
      select 1 from public.rides where guest_ip_hash = p_ip_hash and created_at > now() - interval '24 hours'
    ) s;
    if v_ip_day >= 30 then
      raise exception 'limite diário de pedidos sem conta atingido nesta conexão.';
    end if;
  end if;

  select count(*) into v_global from (
    select 1 from public.orders where guest_phone is not null and created_at > now() - interval '1 hour'
    union all
    select 1 from public.rides where guest_phone is not null and created_at > now() - interval '1 hour'
  ) s;
  if v_global >= 60 then
    raise exception 'o MotoJá está com muitos pedidos agora. Tente de novo em alguns minutos.';
  end if;
end;
$$;
revoke all on function public.guest_rate_check(text, text, text, text)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3) Criação interna (SÓ servidor): coordenadas + km já calculados pela
--    API (geocodificação + rota). Preço continua calculado aqui dentro
--    a partir de pricing_config — a API não informa valor.
-- ----------------------------------------------------------------------------
create or replace function public.create_guest_order_internal(
  p_guest_name text, p_guest_phone text,
  p_pickup_address text, p_dropoff_address text,
  p_pickup_lat numeric, p_pickup_lng numeric,
  p_dropoff_lat numeric, p_dropoff_lng numeric,
  p_distance_km numeric, p_distance_source text,
  p_payment_method public.payment_method,
  p_store_id uuid default null, p_notes text default null,
  p_ip_hash text default null
)
returns table (
  order_id uuid, tracking_token text, price_total numeric,
  driver_amount numeric, company_amount numeric,
  counter_offer_required boolean, distance_km numeric
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_guest_phone, ''), '\D', '', 'g');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_price record; v_id uuid;
begin
  if not public.is_direct_server() then
    raise exception 'criação de pedido só pelo servidor do MotoJá';
  end if;
  if char_length(btrim(coalesce(p_guest_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  -- Remove código do país se vier com 55 na frente.
  if char_length(v_phone) in (12, 13) and left(v_phone, 2) = '55' then
    v_phone := substr(v_phone, 3);
  end if;
  if not public.valid_br_phone(v_phone) then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if char_length(btrim(coalesce(p_pickup_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_dropoff_address, ''))) not between 5 and 500 then
    raise exception 'endereço de coleta/entrega inválido';
  end if;
  if lower(btrim(p_pickup_address)) = lower(btrim(p_dropoff_address)) then
    raise exception 'origem e destino são o mesmo endereço';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais';
  end if;
  if not public.valid_job_coords(p_pickup_lat, p_pickup_lng)
     or not public.valid_job_coords(p_dropoff_lat, p_dropoff_lng) then
    raise exception 'não conseguimos localizar estes endereços na região de Entre Rios de Minas. Confira rua, número e bairro.';
  end if;
  if p_distance_km is null or p_distance_km <= 0 or p_distance_km > 50 then
    raise exception 'distância fora da área de atendimento do piloto (até 50 km)';
  end if;
  -- Sanidade: rota não pode ser menor que a linha reta nem absurda.
  if p_distance_km < public.haversine_km(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng) * 0.9
     or p_distance_km > greatest(public.haversine_km(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng) * 3, 5) then
    raise exception 'distância calculada inconsistente com os endereços';
  end if;
  if p_store_id is not null and not exists (
    select 1 from public.stores st where st.id = p_store_id and st.is_active = true
  ) then
    raise exception 'loja não encontrada ou inativa';
  end if;
  perform public.guest_rate_check(v_phone, p_ip_hash, p_pickup_address, p_dropoff_address);
  select * into v_price from public.calculate_price(round(p_distance_km, 2));
  insert into public.orders (
    customer_id, guest_name, guest_phone, guest_tracking_token_hash,
    guest_token_expires_at, guest_ip_hash, counter_offer_required,
    store_id, status, pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng, distance_km, distance_source,
    price_total, driver_amount, company_amount, payment_method, notes
  ) values (
    null, btrim(p_guest_name), v_phone,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + interval '24 hours', p_ip_hash, v_price.counter_offer_required,
    p_store_id, 'created', btrim(p_pickup_address), p_pickup_lat, p_pickup_lng,
    btrim(p_dropoff_address), p_dropoff_lat, p_dropoff_lng,
    round(p_distance_km, 2), coalesce(nullif(p_distance_source, ''), 'osrm'),
    v_price.price_total, v_price.driver_amount, v_price.company_amount,
    p_payment_method, nullif(btrim(coalesce(p_notes, '')), '')
  ) returning id into v_id;
  perform public.audit_write(null, 'guest_order_created', 'orders', v_id, null,
    jsonb_build_object('distance_km', round(p_distance_km, 2), 'price_total', v_price.price_total));
  return query select v_id, v_token, v_price.price_total,
    v_price.driver_amount, v_price.company_amount,
    v_price.counter_offer_required, round(p_distance_km, 2);
end;
$$;
revoke all on function public.create_guest_order_internal(
  text, text, text, text, numeric, numeric, numeric, numeric,
  numeric, text, public.payment_method, uuid, text, text)
  from public, anon, authenticated;

create or replace function public.create_guest_ride_internal(
  p_guest_name text, p_guest_phone text,
  p_origin_address text, p_destination_address text,
  p_origin_lat numeric, p_origin_lng numeric,
  p_destination_lat numeric, p_destination_lng numeric,
  p_distance_km numeric, p_distance_source text,
  p_payment_method public.payment_method,
  p_notes text default null, p_ip_hash text default null
)
returns table (
  ride_id uuid, tracking_token text, price_total numeric,
  driver_amount numeric, company_amount numeric,
  counter_offer_required boolean, distance_km numeric
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_phone text := regexp_replace(coalesce(p_guest_phone, ''), '\D', '', 'g');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_price record; v_id uuid;
begin
  if not public.is_direct_server() then
    raise exception 'criação de corrida só pelo servidor do MotoJá';
  end if;
  if char_length(btrim(coalesce(p_guest_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  if char_length(v_phone) in (12, 13) and left(v_phone, 2) = '55' then
    v_phone := substr(v_phone, 3);
  end if;
  if not public.valid_br_phone(v_phone) then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if char_length(btrim(coalesce(p_origin_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_destination_address, ''))) not between 5 and 500 then
    raise exception 'endereço de origem/destino inválido';
  end if;
  if lower(btrim(p_origin_address)) = lower(btrim(p_destination_address)) then
    raise exception 'origem e destino são o mesmo endereço';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais';
  end if;
  if not public.valid_job_coords(p_origin_lat, p_origin_lng)
     or not public.valid_job_coords(p_destination_lat, p_destination_lng) then
    raise exception 'não conseguimos localizar estes endereços na região de Entre Rios de Minas. Confira rua, número e bairro.';
  end if;
  if p_distance_km is null or p_distance_km <= 0 or p_distance_km > 50 then
    raise exception 'distância fora da área de atendimento do piloto (até 50 km)';
  end if;
  if p_distance_km < public.haversine_km(p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng) * 0.9
     or p_distance_km > greatest(public.haversine_km(p_origin_lat, p_origin_lng, p_destination_lat, p_destination_lng) * 3, 5) then
    raise exception 'distância calculada inconsistente com os endereços';
  end if;
  perform public.guest_rate_check(v_phone, p_ip_hash, p_origin_address, p_destination_address);
  select * into v_price from public.calculate_price(round(p_distance_km, 2));
  insert into public.rides (
    customer_id, guest_name, guest_phone, guest_tracking_token_hash,
    guest_token_expires_at, guest_ip_hash, counter_offer_required, status,
    origin_address, origin_lat, origin_lng,
    destination_address, destination_lat, destination_lng,
    distance_km, distance_source,
    price_total, driver_amount, company_amount, payment_method, notes
  ) values (
    null, btrim(p_guest_name), v_phone,
    encode(digest(v_token, 'sha256'), 'hex'),
    now() + interval '24 hours', p_ip_hash, v_price.counter_offer_required,
    'requested', btrim(p_origin_address), p_origin_lat, p_origin_lng,
    btrim(p_destination_address), p_destination_lat, p_destination_lng,
    round(p_distance_km, 2), coalesce(nullif(p_distance_source, ''), 'osrm'),
    v_price.price_total, v_price.driver_amount, v_price.company_amount,
    p_payment_method, nullif(btrim(coalesce(p_notes, '')), '')
  ) returning id into v_id;
  perform public.audit_write(null, 'guest_ride_created', 'rides', v_id, null,
    jsonb_build_object('distance_km', round(p_distance_km, 2), 'price_total', v_price.price_total));
  return query select v_id, v_token, v_price.price_total,
    v_price.driver_amount, v_price.company_amount,
    v_price.counter_offer_required, round(p_distance_km, 2);
end;
$$;
revoke all on function public.create_guest_ride_internal(
  text, text, text, text, numeric, numeric, numeric, numeric,
  numeric, text, public.payment_method, text, text)
  from public, anon, authenticated;

-- Pedido do lojista logado, também só pelo servidor (API confere o JWT,
-- geocodifica e calcula a rota; preço nasce aqui dentro).
create or replace function public.create_store_order_internal(
  p_customer_id uuid, p_store_id uuid,
  p_pickup_address text, p_dropoff_address text,
  p_pickup_lat numeric, p_pickup_lng numeric,
  p_dropoff_lat numeric, p_dropoff_lng numeric,
  p_distance_km numeric, p_distance_source text,
  p_payment_method public.payment_method, p_notes text default null
)
returns table (
  order_id uuid, price_total numeric, driver_amount numeric,
  company_amount numeric, counter_offer_required boolean, distance_km numeric
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_price record; v_id uuid; v_open int; v_hour int;
begin
  if not public.is_direct_server() then
    raise exception 'criação de pedido só pelo servidor do MotoJá';
  end if;
  if p_customer_id is null or not exists (
    select 1 from public.profiles p where p.id = p_customer_id and p.is_active = true
  ) then
    raise exception 'conta não encontrada ou inativa';
  end if;
  if p_store_id is not null and not exists (
    select 1 from public.stores st
     where st.id = p_store_id and st.owner_id = p_customer_id
  ) then
    raise exception 'loja não pertence a esta conta';
  end if;
  if char_length(btrim(coalesce(p_pickup_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_dropoff_address, ''))) not between 5 and 500 then
    raise exception 'endereço de coleta/entrega inválido';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais';
  end if;
  if not public.valid_job_coords(p_pickup_lat, p_pickup_lng)
     or not public.valid_job_coords(p_dropoff_lat, p_dropoff_lng) then
    raise exception 'não conseguimos localizar estes endereços na região de Entre Rios de Minas. Confira rua, número e bairro.';
  end if;
  if p_distance_km is null or p_distance_km <= 0 or p_distance_km > 50 then
    raise exception 'distância fora da área de atendimento do piloto (até 50 km)';
  end if;
  if p_distance_km < public.haversine_km(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng) * 0.9
     or p_distance_km > greatest(public.haversine_km(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng) * 3, 5) then
    raise exception 'distância calculada inconsistente com os endereços';
  end if;
  perform pg_advisory_xact_lock(hashtext('mj_store_' || p_customer_id::text));
  select count(*) into v_open from public.orders
   where customer_id = p_customer_id
     and status in ('created','waiting_driver','accepted','preparing','picked_up','on_way');
  if v_open >= 20 then
    raise exception 'muitas entregas em andamento nesta conta (%). Aguarde algumas terminarem.', v_open;
  end if;
  select count(*) into v_hour from public.orders
   where customer_id = p_customer_id and created_at > now() - interval '1 hour';
  if v_hour >= 30 then
    raise exception 'muitas entregas criadas na última hora nesta conta.';
  end if;
  select * into v_price from public.calculate_price(round(p_distance_km, 2));
  insert into public.orders (
    customer_id, counter_offer_required, store_id, status,
    pickup_address, pickup_lat, pickup_lng,
    dropoff_address, dropoff_lat, dropoff_lng, distance_km, distance_source,
    price_total, driver_amount, company_amount, payment_method, notes
  ) values (
    p_customer_id, v_price.counter_offer_required, p_store_id, 'created',
    btrim(p_pickup_address), p_pickup_lat, p_pickup_lng,
    btrim(p_dropoff_address), p_dropoff_lat, p_dropoff_lng,
    round(p_distance_km, 2), coalesce(nullif(p_distance_source, ''), 'osrm'),
    v_price.price_total, v_price.driver_amount, v_price.company_amount,
    p_payment_method, nullif(btrim(coalesce(p_notes, '')), '')
  ) returning id into v_id;
  perform public.audit_write(p_customer_id, 'store_order_created', 'orders', v_id, null,
    jsonb_build_object('distance_km', round(p_distance_km, 2), 'price_total', v_price.price_total));
  return query select v_id, v_price.price_total, v_price.driver_amount,
    v_price.company_amount, v_price.counter_offer_required, round(p_distance_km, 2);
end;
$$;
revoke all on function public.create_store_order_internal(
  uuid, uuid, text, text, numeric, numeric, numeric, numeric,
  numeric, text, public.payment_method, text)
  from public, anon, authenticated;

-- RPCs antigas de criação guest (km digitado): sem grant público.
-- Continuam existindo só para histórico; ninguém de fora executa.
revoke all on function public.create_guest_order(
  text, text, text, text, numeric, public.payment_method, uuid, text)
  from public, anon, authenticated;
revoke all on function public.create_guest_ride(
  text, text, text, text, numeric, public.payment_method, text)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4) Máquina de estados — transições só por RPC (ator + estado + campos)
-- ----------------------------------------------------------------------------

-- Motorista avança a entrega dele: accepted/preparing -> picked_up ->
-- on_way -> delivered. Sem pular coleta, sem voltar, sem mexer em
-- pedido de outro. deliveries acompanha na mesma transação.
create or replace function public.driver_advance_order(
  p_order_id uuid, p_next_status text
) returns table (order_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.orders%rowtype;
  v_allowed boolean;
begin
  if auth.uid() is null then raise exception 'faça login como motorista'; end if;
  select * into v_old from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'entrega não encontrada'; end if;
  if v_old.driver_id is distinct from auth.uid() then
    raise exception 'esta entrega não está atribuída a você';
  end if;
  if v_old.status::text = p_next_status then
    return query select v_old.id, v_old.status::text; return; -- idempotente
  end if;
  v_allowed :=
    (v_old.status in ('accepted','preparing') and p_next_status = 'picked_up')
    or (v_old.status = 'picked_up' and p_next_status in ('on_way','delivered'))
    or (v_old.status = 'on_way' and p_next_status = 'delivered');
  if not v_allowed then
    raise exception 'transição inválida: % -> %', v_old.status, p_next_status;
  end if;
  update public.orders
     set status = p_next_status::public.order_status,
         delivered_at = case when p_next_status = 'delivered' then now() else delivered_at end,
         guest_token_expires_at = case
           when p_next_status = 'delivered' and guest_tracking_token_hash is not null
           then least(coalesce(guest_token_expires_at, now() + interval '2 hours'),
                      now() + interval '2 hours')
           else guest_token_expires_at end
   where id = p_order_id;
  update public.deliveries
     set status = p_next_status::public.delivery_status,
         picked_up_at = case when p_next_status = 'picked_up' then coalesce(picked_up_at, now()) else picked_up_at end,
         delivered_at = case when p_next_status = 'delivered' then now() else delivered_at end
   where deliveries.order_id = p_order_id and deliveries.driver_id = auth.uid();
  perform public.audit_write(auth.uid(), 'order_' || p_next_status, 'orders', p_order_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', p_next_status));
  return query select p_order_id, p_next_status;
end;
$$;
revoke all on function public.driver_advance_order(uuid, text) from public, anon;
grant execute on function public.driver_advance_order(uuid, text) to authenticated;

-- Motorista avança a corrida dele: accepted -> on_way -> in_progress
-- -> completed. Sem pular passageiro a bordo.
create or replace function public.driver_advance_ride(
  p_ride_id uuid, p_next_status text
) returns table (ride_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.rides%rowtype;
  v_allowed boolean;
begin
  if auth.uid() is null then raise exception 'faça login como motorista'; end if;
  select * into v_old from public.rides r where r.id = p_ride_id for update;
  if not found then raise exception 'corrida não encontrada'; end if;
  if v_old.driver_id is distinct from auth.uid() then
    raise exception 'esta corrida não está atribuída a você';
  end if;
  if v_old.status::text = p_next_status then
    return query select v_old.id, v_old.status::text; return;
  end if;
  v_allowed :=
    (v_old.status = 'accepted' and p_next_status = 'on_way')
    or (v_old.status = 'on_way' and p_next_status = 'in_progress')
    or (v_old.status = 'in_progress' and p_next_status = 'completed');
  if not v_allowed then
    raise exception 'transição inválida: % -> %', v_old.status, p_next_status;
  end if;
  update public.rides
     set status = p_next_status::public.ride_status,
         started_at = case when p_next_status = 'in_progress' then coalesce(started_at, now()) else started_at end,
         completed_at = case when p_next_status = 'completed' then now() else completed_at end,
         guest_token_expires_at = case
           when p_next_status = 'completed' and guest_tracking_token_hash is not null
           then least(coalesce(guest_token_expires_at, now() + interval '2 hours'),
                      now() + interval '2 hours')
           else guest_token_expires_at end
   where id = p_ride_id;
  perform public.audit_write(auth.uid(), 'ride_' || p_next_status, 'rides', p_ride_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', p_next_status));
  return query select p_ride_id, p_next_status;
end;
$$;
revoke all on function public.driver_advance_ride(uuid, text) from public, anon;
grant execute on function public.driver_advance_ride(uuid, text) to authenticated;

-- Cancelamento com regra por ator:
--  admin: qualquer estado não-terminal.
--  cliente/lojista dono: antes da coleta (created/waiting/accepted/preparing).
--  motorista atribuído: antes da coleta.
create or replace function public.cancel_order(p_order_id uuid)
returns table (order_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.orders%rowtype;
  v_is_admin boolean := public.is_admin();
  v_is_owner boolean;
  v_is_driver boolean;
  v_is_store boolean;
begin
  if auth.uid() is null then raise exception 'faça login para cancelar'; end if;
  select * into v_old from public.orders o where o.id = p_order_id for update;
  if not found then raise exception 'entrega não encontrada'; end if;
  if v_old.status = 'cancelled' then
    return query select v_old.id, 'cancelled'::text; return;
  end if;
  if v_old.status = 'delivered' then
    raise exception 'entrega já entregue não pode ser cancelada';
  end if;
  v_is_owner := v_old.customer_id is not null and v_old.customer_id = auth.uid();
  v_is_driver := v_old.driver_id is not null and v_old.driver_id = auth.uid();
  v_is_store := exists (select 1 from public.stores st
                         where st.id = v_old.store_id and st.owner_id = auth.uid());
  if not (v_is_admin or v_is_owner or v_is_driver or v_is_store) then
    raise exception 'sem permissão para cancelar esta entrega';
  end if;
  if not v_is_admin and v_old.status in ('picked_up','on_way') then
    raise exception 'entrega já coletada: cancelamento só com o suporte/admin';
  end if;
  update public.orders
     set status = 'cancelled', cancelled_at = now(),
         guest_token_expires_at = case
           when guest_tracking_token_hash is not null
           then least(coalesce(guest_token_expires_at, now() + interval '2 hours'),
                      now() + interval '2 hours')
           else guest_token_expires_at end
   where id = p_order_id;
  update public.deliveries d set status = 'cancelled'
   where d.order_id = p_order_id and d.status not in ('delivered','cancelled');
  update public.dispatch_offers f set status = 'expired', responded_at = now()
   where f.order_id = p_order_id and f.status = 'offered';
  perform public.audit_write(auth.uid(), 'order_cancelled', 'orders', p_order_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', 'cancelled', 'by_admin', v_is_admin));
  perform public.dispatch_waiting_internal(20);
  return query select p_order_id, 'cancelled'::text;
end;
$$;
revoke all on function public.cancel_order(uuid) from public, anon;
grant execute on function public.cancel_order(uuid) to authenticated;

create or replace function public.cancel_ride(p_ride_id uuid)
returns table (ride_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.rides%rowtype;
  v_is_admin boolean := public.is_admin();
begin
  if auth.uid() is null then raise exception 'faça login para cancelar'; end if;
  select * into v_old from public.rides r where r.id = p_ride_id for update;
  if not found then raise exception 'corrida não encontrada'; end if;
  if v_old.status = 'cancelled' then
    return query select v_old.id, 'cancelled'::text; return;
  end if;
  if v_old.status = 'completed' then
    raise exception 'corrida já concluída não pode ser cancelada';
  end if;
  if not (v_is_admin
          or (v_old.customer_id is not null and v_old.customer_id = auth.uid())
          or (v_old.driver_id is not null and v_old.driver_id = auth.uid())) then
    raise exception 'sem permissão para cancelar esta corrida';
  end if;
  if not v_is_admin and v_old.status = 'in_progress' then
    raise exception 'corrida em andamento: cancelamento só com o suporte/admin';
  end if;
  update public.rides
     set status = 'cancelled', cancelled_at = now(),
         guest_token_expires_at = case
           when guest_tracking_token_hash is not null
           then least(coalesce(guest_token_expires_at, now() + interval '2 hours'),
                      now() + interval '2 hours')
           else guest_token_expires_at end
   where id = p_ride_id;
  update public.dispatch_offers f set status = 'expired', responded_at = now()
   where f.ride_id = p_ride_id and f.status = 'offered';
  perform public.audit_write(auth.uid(), 'ride_cancelled', 'rides', p_ride_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', 'cancelled', 'by_admin', v_is_admin));
  perform public.dispatch_waiting_internal(20);
  return query select p_ride_id, 'cancelled'::text;
end;
$$;
revoke all on function public.cancel_ride(uuid) from public, anon;
grant execute on function public.cancel_ride(uuid) to authenticated;

-- Guest cancela pelo token (antes da coleta / antes de embarcar).
create or replace function public.cancel_guest_job(p_token text)
returns table (kind text, record_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_hash text;
  v_order public.orders%rowtype;
  v_ride public.rides%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'token de acompanhamento inválido';
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');
  select * into v_order from public.orders o
   where o.guest_tracking_token_hash = v_hash
     and (o.guest_token_expires_at is null or o.guest_token_expires_at > now())
   for update;
  if found then
    if v_order.status = 'cancelled' then
      return query select 'order'::text, v_order.id, 'cancelled'::text; return;
    end if;
    if v_order.status in ('picked_up','on_way','delivered') then
      raise exception 'entrega já coletada não pode ser cancelada por aqui';
    end if;
    update public.orders
       set status = 'cancelled', cancelled_at = now(),
           guest_token_expires_at = least(
             coalesce(guest_token_expires_at, now() + interval '2 hours'),
             now() + interval '2 hours')
     where id = v_order.id;
    update public.deliveries set status = 'cancelled'
     where order_id = v_order.id and status not in ('delivered','cancelled');
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where order_id = v_order.id and status = 'offered';
    perform public.audit_write(null, 'guest_order_cancelled', 'orders', v_order.id,
      jsonb_build_object('status', v_order.status::text),
      jsonb_build_object('status', 'cancelled'));
    perform public.dispatch_waiting_internal(20);
    return query select 'order'::text, v_order.id, 'cancelled'::text;
    return;
  end if;
  select * into v_ride from public.rides r
   where r.guest_tracking_token_hash = v_hash
     and (r.guest_token_expires_at is null or r.guest_token_expires_at > now())
   for update;
  if found then
    if v_ride.status = 'cancelled' then
      return query select 'ride'::text, v_ride.id, 'cancelled'::text; return;
    end if;
    if v_ride.status in ('in_progress','completed') then
      raise exception 'corrida já em andamento não pode ser cancelada por aqui';
    end if;
    update public.rides
       set status = 'cancelled', cancelled_at = now(),
           guest_token_expires_at = least(
             coalesce(guest_token_expires_at, now() + interval '2 hours'),
             now() + interval '2 hours')
     where id = v_ride.id;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where ride_id = v_ride.id and status = 'offered';
    perform public.audit_write(null, 'guest_ride_cancelled', 'rides', v_ride.id,
      jsonb_build_object('status', v_ride.status::text),
      jsonb_build_object('status', 'cancelled'));
    perform public.dispatch_waiting_internal(20);
    return query select 'ride'::text, v_ride.id, 'cancelled'::text;
    return;
  end if;
  raise exception 'pedido não encontrado ou acompanhamento expirado';
end;
$$;
revoke all on function public.cancel_guest_job(text) from public;
grant execute on function public.cancel_guest_job(text) to anon, authenticated;

-- Admin libera pedido/corrida fora da tabela (>10 km) pelo valor já
-- calculado, depois da negociação fora do sistema. Só então o dispatch
-- chama motorista. Não muda preço.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.admin_release_counter_offer(text, uuid);
create or replace function public.admin_release_counter_offer(
  p_kind text, p_id uuid
) returns table (kind text, record_id uuid, dispatch_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_next record;
begin
  if not public.is_admin() then raise exception 'só admin libera fora da tabela'; end if;
  if p_kind = 'order' then
    update public.orders set counter_offer_required = false
     where id = p_id and status in ('created','waiting_driver') and driver_id is null;
    if not found then raise exception 'pedido não está aguardando liberação'; end if;
    perform public.audit_write(auth.uid(), 'counter_offer_released', 'orders', p_id);
    select * into v_next from public.dispatch_next_internal(p_id, null);
  elsif p_kind = 'ride' then
    update public.rides set counter_offer_required = false
     where id = p_id and status in ('requested','waiting_driver') and driver_id is null;
    if not found then raise exception 'corrida não está aguardando liberação'; end if;
    perform public.audit_write(auth.uid(), 'counter_offer_released', 'rides', p_id);
    select * into v_next from public.dispatch_next_internal(null, p_id);
  else
    raise exception 'tipo inválido';
  end if;
  return query select p_kind, p_id, coalesce(v_next.dispatch_status, 'no_driver');
end;
$$;
revoke all on function public.admin_release_counter_offer(text, uuid) from public, anon;
grant execute on function public.admin_release_counter_offer(text, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 5) Motorista: cadastro por RPC, identidade travada, documento pending,
--    aprovação com checklist no servidor
-- ----------------------------------------------------------------------------
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.register_driver(text, text, text, text, text, text, text, integer, date, text, date, boolean, boolean, boolean, boolean);
create or replace function public.register_driver(
  p_full_name text, p_phone text, p_cpf text, p_cnh_number text,
  p_plate text, p_vehicle_model text, p_vehicle_color text,
  p_vehicle_year integer, p_birth_date date, p_cnh_category text,
  p_cnh_category_a_since date, p_cnh_ear boolean,
  p_specialized_course boolean, p_reflective_vest boolean,
  p_vehicle_rental_category boolean
) returns table (driver_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_plate text := upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g'));
  v_status public.driver_status;
  v_identity_changed boolean;
  v_vehicle_changed boolean;
begin
  if auth.uid() is null then raise exception 'faça login para se cadastrar como motorista'; end if;
  if char_length(btrim(coalesce(p_full_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  if char_length(v_cpf) <> 11 then raise exception 'CPF inválido: informe os 11 dígitos'; end if;
  if char_length(btrim(coalesce(p_cnh_number, ''))) not between 5 and 20 then
    raise exception 'número da CNH inválido';
  end if;
  if char_length(v_plate) not between 7 and 8 then raise exception 'placa inválida'; end if;
  if p_birth_date is null or p_birth_date > (current_date - interval '21 years') then
    raise exception 'é preciso ter 21 anos completos';
  end if;
  if upper(coalesce(p_cnh_category, '')) not in ('A','AB') then
    raise exception 'é preciso CNH categoria A';
  end if;
  if p_cnh_category_a_since is null
     or p_cnh_category_a_since > (current_date - interval '2 years') then
    raise exception 'é preciso ter CNH categoria A há pelo menos 2 anos';
  end if;
  if coalesce(p_specialized_course, false) is not true then
    raise exception 'o curso especializado é obrigatório';
  end if;
  if p_vehicle_year is not null and (p_vehicle_year < 1990 or p_vehicle_year > 2100) then
    raise exception 'ano do veículo inválido';
  end if;
  if exists (select 1 from public.drivers d
              where d.cpf = v_cpf and d.id <> auth.uid()) then
    raise exception 'este CPF já está cadastrado em outra conta';
  end if;
  if exists (select 1 from public.drivers d
              where d.cnh_number = btrim(p_cnh_number) and d.id <> auth.uid()) then
    raise exception 'esta CNH já está cadastrada em outra conta';
  end if;

  select * into v_old from public.drivers d where d.id = auth.uid() for update;
  if found and v_old.status = 'approved' then
    v_identity_changed :=
      v_old.cpf is distinct from v_cpf
      or v_old.cnh_number is distinct from btrim(p_cnh_number)
      or upper(regexp_replace(coalesce(v_old.plate,''), '[^A-Za-z0-9]', '', 'g')) is distinct from v_plate
      or v_old.birth_date is distinct from p_birth_date
      or upper(coalesce(v_old.cnh_category,'')) is distinct from upper(p_cnh_category)
      or v_old.cnh_category_a_since is distinct from p_cnh_category_a_since;
    if v_identity_changed then
      raise exception 'motorista aprovado não troca CPF, CNH, placa, nascimento ou categoria pelo cadastro. Fale com o admin do MotoJá.';
    end if;
    v_vehicle_changed :=
      coalesce(v_old.vehicle_model,'') is distinct from coalesce(nullif(btrim(coalesce(p_vehicle_model,'')),''),'')
      or coalesce(v_old.vehicle_color,'') is distinct from coalesce(nullif(btrim(coalesce(p_vehicle_color,'')),''),'')
      or v_old.vehicle_year is distinct from p_vehicle_year
      or v_old.cnh_ear is distinct from coalesce(p_cnh_ear, false)
      or v_old.reflective_vest is distinct from coalesce(p_reflective_vest, false)
      or v_old.vehicle_rental_category is distinct from coalesce(p_vehicle_rental_category, false);
    -- Trocar a moto/equipamento: volta para conferência e sai da fila.
    v_status := case when v_vehicle_changed then 'pending'::public.driver_status
                     else 'approved'::public.driver_status end;
  else
    v_status := 'pending';
    v_vehicle_changed := true;
  end if;

  update public.profiles
     set role = case when role = 'admin' then role else 'driver'::public.user_role end,
         full_name = btrim(p_full_name),
         phone = nullif(btrim(coalesce(p_phone, '')), '')
   where id = auth.uid();
  if not found then raise exception 'perfil não encontrado para esta conta'; end if;

  insert into public.drivers (
    id, cpf, cnh_number, plate, vehicle_model, vehicle_color, vehicle_year,
    status, is_online, birth_date, cnh_category, cnh_category_a_since,
    cnh_ear, specialized_course_completed, reflective_vest,
    vehicle_rental_category,
    legal_requirements_checked_at, legal_requirements_checked_by
  ) values (
    auth.uid(), v_cpf, btrim(p_cnh_number), v_plate,
    nullif(btrim(coalesce(p_vehicle_model, '')), ''),
    nullif(btrim(coalesce(p_vehicle_color, '')), ''),
    p_vehicle_year, v_status, false, p_birth_date,
    upper(p_cnh_category), p_cnh_category_a_since,
    coalesce(p_cnh_ear, false), true,
    coalesce(p_reflective_vest, false), coalesce(p_vehicle_rental_category, false),
    case when v_status = 'approved' then v_old.legal_requirements_checked_at end,
    case when v_status = 'approved' then v_old.legal_requirements_checked_by end
  )
  on conflict (id) do update set
    cpf = excluded.cpf, cnh_number = excluded.cnh_number, plate = excluded.plate,
    vehicle_model = excluded.vehicle_model, vehicle_color = excluded.vehicle_color,
    vehicle_year = excluded.vehicle_year, status = excluded.status,
    is_online = case when excluded.status = 'approved' then public.drivers.is_online else false end,
    current_lat = case when excluded.status = 'approved' then public.drivers.current_lat else null end,
    current_lng = case when excluded.status = 'approved' then public.drivers.current_lng else null end,
    birth_date = excluded.birth_date, cnh_category = excluded.cnh_category,
    cnh_category_a_since = excluded.cnh_category_a_since,
    cnh_ear = excluded.cnh_ear,
    specialized_course_completed = excluded.specialized_course_completed,
    reflective_vest = excluded.reflective_vest,
    vehicle_rental_category = excluded.vehicle_rental_category,
    legal_requirements_checked_at = excluded.legal_requirements_checked_at,
    legal_requirements_checked_by = excluded.legal_requirements_checked_by;
  perform public.audit_write(auth.uid(), 'driver_registered', 'drivers', auth.uid(),
    case when v_old.id is not null then jsonb_build_object('status', v_old.status::text) end,
    jsonb_build_object('status', v_status::text));
  return query select auth.uid(), v_status::text;
end;
$$;
revoke all on function public.register_driver(
  text, text, text, text, text, text, text, integer, date, text,
  date, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.register_driver(
  text, text, text, text, text, text, text, integer, date, text,
  date, boolean, boolean, boolean, boolean) to authenticated;

-- Documento sempre nasce 'pending', sem revisor. Reenviar documento de
-- identidade sendo aprovado derruba para conferência de novo.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.register_driver_document(public.document_type, text);
create or replace function public.register_driver_document(
  p_doc_type public.document_type, p_file_path text
) returns table (document_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_driver public.drivers%rowtype;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'faça login como motorista'; end if;
  select * into v_driver from public.drivers d where d.id = auth.uid() for update;
  if not found then raise exception 'cadastro de motorista não encontrado'; end if;
  if p_file_path is null
     or split_part(p_file_path, '/', 1) <> auth.uid()::text
     or char_length(p_file_path) > 500
     or p_file_path like '%..%' then
    raise exception 'caminho de documento inválido';
  end if;
  insert into public.driver_documents (driver_id, doc_type, file_path, status, reviewed_by, reviewed_at, notes)
  values (auth.uid(), p_doc_type, p_file_path, 'pending', null, null, null)
  on conflict (driver_id, doc_type) do update
    set file_path = excluded.file_path, status = 'pending',
        reviewed_by = null, reviewed_at = null, notes = null
  returning id into v_id;
  if v_driver.status = 'approved'
     and p_doc_type in ('cnh','cpf','plate','course_certificate','vehicle_document','inspection') then
    update public.drivers
       set status = 'pending', is_online = false,
           current_lat = null, current_lng = null,
           legal_requirements_checked_at = null, legal_requirements_checked_by = null
     where id = auth.uid();
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = auth.uid() and status = 'offered';
  end if;
  perform public.audit_write(auth.uid(), 'driver_document_sent', 'driver_documents', v_id,
    null, jsonb_build_object('doc_type', p_doc_type::text));
  return query select v_id, 'pending'::text;
end;
$$;
revoke all on function public.register_driver_document(public.document_type, text)
  from public, anon;
grant execute on function public.register_driver_document(public.document_type, text)
  to authenticated;

-- Admin revisa documento (checklist visual registrado na auditoria).
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.admin_review_driver_document(uuid, text, text);
create or replace function public.admin_review_driver_document(
  p_document_id uuid, p_status text, p_notes text default null
) returns table (document_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_old public.driver_documents%rowtype;
begin
  if not public.is_admin() then raise exception 'só admin revisa documento'; end if;
  if p_status not in ('approved','rejected','pending') then
    raise exception 'status de documento inválido';
  end if;
  select * into v_old from public.driver_documents dd where dd.id = p_document_id for update;
  if not found then raise exception 'documento não encontrado'; end if;
  update public.driver_documents
     set status = p_status::public.document_status,
         reviewed_by = auth.uid(), reviewed_at = now(),
         notes = nullif(btrim(coalesce(p_notes, '')), '')
   where id = p_document_id;
  if p_status = 'rejected' then
    update public.drivers d
       set status = case when d.status = 'approved' then 'pending'::public.driver_status else d.status end,
           is_online = false, current_lat = null, current_lng = null
     where d.id = v_old.driver_id;
  end if;
  perform public.audit_write(auth.uid(), 'driver_document_' || p_status,
    'driver_documents', p_document_id,
    jsonb_build_object('status', v_old.status::text, 'doc_type', v_old.doc_type::text),
    jsonb_build_object('status', p_status));
  return query select p_document_id, p_status;
end;
$$;
revoke all on function public.admin_review_driver_document(uuid, text, text)
  from public, anon;
grant execute on function public.admin_review_driver_document(uuid, text, text)
  to authenticated;

-- Admin aprova/bloqueia/rejeita com checklist no servidor. Aprovar exige:
-- 21+, CNH A/AB há 2+ anos, curso, colete, moto aluguel e documentos
-- obrigatórios (foto, CNH, certificado do curso) aprovados um a um.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.admin_set_driver_status(uuid, text);
create or replace function public.admin_set_driver_status(
  p_driver_id uuid, p_status text
) returns table (driver_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_missing text;
begin
  if not public.is_admin() then raise exception 'só admin altera status de motorista'; end if;
  if p_status not in ('approved','suspended','rejected','pending') then
    raise exception 'status de motorista inválido';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if p_status = 'approved' then
    select string_agg(req, ', ') into v_missing from (
      select '21 anos' as req where v_old.birth_date is null
        or v_old.birth_date > (current_date - interval '21 years')
      union all select 'CNH categoria A' where upper(coalesce(v_old.cnh_category,'')) not in ('A','AB')
      union all select '2 anos de categoria A' where v_old.cnh_category_a_since is null
        or v_old.cnh_category_a_since > (current_date - interval '2 years')
      union all select 'curso especializado' where not v_old.specialized_course_completed
      union all select 'colete refletivo' where not v_old.reflective_vest
      union all select 'moto categoria aluguel' where not v_old.vehicle_rental_category
      union all select 'documento aprovado: ' || t.doc_type
        from (values ('photo'), ('cnh'), ('course_certificate')) as t(doc_type)
       where not exists (select 1 from public.driver_documents dd
                          where dd.driver_id = p_driver_id
                            and dd.doc_type::text = t.doc_type
                            and dd.status = 'approved')
    ) m;
    if v_missing is not null then
      raise exception 'não dá para aprovar: falta conferir %', v_missing;
    end if;
  end if;
  update public.drivers
     set status = p_status::public.driver_status,
         is_online = case when p_status = 'approved' then is_online else false end,
         current_lat = case when p_status = 'approved' then current_lat else null end,
         current_lng = case when p_status = 'approved' then current_lng else null end,
         legal_requirements_checked_at = case when p_status = 'approved' then now() else legal_requirements_checked_at end,
         legal_requirements_checked_by = case when p_status = 'approved' then auth.uid() else legal_requirements_checked_by end
   where id = p_driver_id;
  if p_status <> 'approved' then
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = p_driver_id and status = 'offered';
  end if;
  perform public.audit_write(auth.uid(), 'driver_' || p_status, 'drivers', p_driver_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', p_status));
  if p_status = 'approved' then perform public.dispatch_waiting_internal(20); end if;
  return query select p_driver_id, p_status;
end;
$$;
revoke all on function public.admin_set_driver_status(uuid, text) from public, anon;
grant execute on function public.admin_set_driver_status(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Dispatch: não chama fora da tabela, manutenção com trava de
--    frequência, guest aguardando demais expira, offline apaga GPS
-- ----------------------------------------------------------------------------

-- dispatch_next_internal: mesma lógica da v11 + counter_offer_required
-- não despacha (negociação antes) e status 'negotiation' no retorno.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.dispatch_next_internal(uuid, uuid);
create or replace function public.dispatch_next_internal(
  p_order_id uuid, p_ride_id uuid
)
returns table (offer_id uuid, driver_id uuid, expires_at timestamptz, dispatch_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_kind text; v_status text; v_driver uuid; v_lat numeric; v_lng numeric;
  v_counter boolean;
  v_existing public.dispatch_offers%rowtype;
  v_candidate record; v_offer_id uuid;
  v_expires timestamptz := now() + interval '30 seconds';
begin
  if (p_order_id is null) = (p_ride_id is null) then
    raise exception 'informe exatamente um pedido ou uma corrida';
  end if;
  if p_order_id is not null then
    v_kind := 'order';
    select o.status::text, o.driver_id, o.pickup_lat, o.pickup_lng, o.counter_offer_required
      into v_status, v_driver, v_lat, v_lng, v_counter
      from public.orders o where o.id = p_order_id for update;
  else
    v_kind := 'ride';
    select r.status::text, r.driver_id, r.origin_lat, r.origin_lng, r.counter_offer_required
      into v_status, v_driver, v_lat, v_lng, v_counter
      from public.rides r where r.id = p_ride_id for update;
  end if;
  if not found then
    return query select null::uuid, null::uuid, null::timestamptz, 'not_found'::text; return;
  end if;
  if v_driver is not null then
    return query select null::uuid, v_driver, null::timestamptz, 'already_assigned'::text; return;
  end if;
  if v_status not in ('created', 'requested', 'waiting_driver') then
    return query select null::uuid, null::uuid, null::timestamptz, 'not_waiting'::text; return;
  end if;
  if v_counter then
    -- Fora da tabela: ninguém é chamado antes da negociação/liberação.
    return query select null::uuid, null::uuid, null::timestamptz, 'negotiation'::text; return;
  end if;

  select * into v_existing from public.dispatch_offers f
   where f.status = 'offered'
     and ((v_kind = 'order' and f.order_id = p_order_id)
       or (v_kind = 'ride' and f.ride_id = p_ride_id))
   limit 1;
  if found then
    if v_existing.expires_at > now() then
      return query select v_existing.id, v_existing.driver_id,
                          v_existing.expires_at, 'already_offered'::text;
      return;
    end if;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where id = v_existing.id and status = 'offered';
  end if;

  if v_kind = 'order' then
    update public.orders o set status = 'waiting_driver', last_dispatch_at = now()
     where o.id = p_order_id and o.driver_id is null;
  else
    update public.rides r set status = 'waiting_driver', last_dispatch_at = now()
     where r.id = p_ride_id and r.driver_id is null;
  end if;

  select d.id,
         case when v_lat is not null and v_lng is not null
                   and d.current_lat is not null and d.current_lng is not null
              then public.haversine_km(v_lat, v_lng, d.current_lat, d.current_lng)
         end as dist_km
    into v_candidate
    from public.drivers d
    join public.profiles p on p.id = d.id and p.is_active = true
   where d.status = 'approved' and d.is_online = true
     and d.last_seen_at is not null
     and d.last_seen_at > now() - interval '90 seconds'
     and not exists (select 1 from public.orders o
                      where o.driver_id = d.id
                        and o.status in ('accepted','preparing','picked_up','on_way'))
     and not exists (select 1 from public.rides r
                      where r.driver_id = d.id
                        and r.status in ('accepted','on_way','in_progress'))
     and not exists (select 1 from public.dispatch_offers f
                      where f.driver_id = d.id and f.status = 'offered'
                        and f.expires_at > now())
     and not exists (select 1 from public.dispatch_offers f
                      where f.driver_id = d.id
                        and ((v_kind = 'order' and f.order_id = p_order_id)
                          or (v_kind = 'ride' and f.ride_id = p_ride_id)))
   order by dist_km asc nulls last, d.last_seen_at desc
   limit 1
   for update of d skip locked;

  if not found or v_candidate.id is null then
    return query select null::uuid, null::uuid, null::timestamptz, 'no_driver'::text; return;
  end if;

  insert into public.dispatch_offers
    (order_id, ride_id, driver_id, status, distance_km, expires_at)
  values (p_order_id, p_ride_id, v_candidate.id, 'offered',
          v_candidate.dist_km, v_expires)
  on conflict do nothing
  returning id into v_offer_id;
  if v_offer_id is null then
    return query select null::uuid, null::uuid, null::timestamptz, 'already_offered'::text; return;
  end if;

  if v_kind = 'order' then
    update public.orders o
       set dispatch_attempts = o.dispatch_attempts + 1, last_dispatch_at = now()
     where o.id = p_order_id;
  else
    update public.rides r
       set dispatch_attempts = r.dispatch_attempts + 1, last_dispatch_at = now()
     where r.id = p_ride_id;
  end if;
  return query select v_offer_id, v_candidate.id, v_expires, 'offered'::text;
end;
$$;
revoke all on function public.dispatch_next_internal(uuid, uuid)
  from public, anon, authenticated;

-- Fila de espera ignora fora-da-tabela.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.dispatch_waiting_internal(integer);
create or replace function public.dispatch_waiting_internal(p_limit integer default 20)
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_job record; v_count integer := 0;
begin
  for v_job in
    select 'order'::text as kind, o.id, o.created_at
      from public.orders o
     where o.driver_id is null and o.counter_offer_required = false
       and o.status in ('created', 'waiting_driver')
       and not exists (select 1 from public.dispatch_offers f
                        where f.order_id = o.id and f.status = 'offered'
                          and f.expires_at > now())
    union all
    select 'ride'::text, r.id, r.created_at
      from public.rides r
     where r.driver_id is null and r.counter_offer_required = false
       and r.status in ('requested', 'waiting_driver')
       and not exists (select 1 from public.dispatch_offers f
                        where f.ride_id = r.id and f.status = 'offered'
                          and f.expires_at > now())
    order by created_at asc
    limit greatest(coalesce(p_limit, 20), 1)
  loop
    if v_job.kind = 'order' then
      perform public.dispatch_next_internal(v_job.id, null);
    else
      perform public.dispatch_next_internal(null, v_job.id);
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.dispatch_waiting_internal(integer)
  from public, anon, authenticated;

-- Manutenção: trava de 5s (polling em massa não vira DoS), motorista
-- sumido sai e apaga GPS, guest aguardando há 2h+ é cancelado.
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.expire_offers_internal();
create or replace function public.expire_offers_internal()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_offer record; v_count integer := 0; v_last timestamptz;
begin
  select last_run_at into v_last from public.dispatch_maintenance
   where id = 1 for update skip locked;
  if not found then return 0; end if; -- outra manutenção em andamento
  if v_last > now() - interval '5 seconds' then return 0; end if;
  update public.dispatch_maintenance set last_run_at = now() where id = 1;

  update public.drivers
     set is_online = false, current_lat = null, current_lng = null
   where is_online = true
     and (last_seen_at is null or last_seen_at <= now() - interval '90 seconds');

  -- Guest esperando motorista há mais de 2 horas: cancela (não prende
  -- a fila nem o telefone do cliente para sempre).
  update public.orders
     set status = 'cancelled', cancelled_at = now(),
         guest_token_expires_at = least(
           coalesce(guest_token_expires_at, now() + interval '2 hours'),
           now() + interval '2 hours')
   where guest_phone is not null and driver_id is null
     and status in ('created','waiting_driver')
     and created_at < now() - interval '2 hours';
  update public.rides
     set status = 'cancelled', cancelled_at = now(),
         guest_token_expires_at = least(
           coalesce(guest_token_expires_at, now() + interval '2 hours'),
           now() + interval '2 hours')
   where guest_phone is not null and driver_id is null
     and status in ('requested','waiting_driver')
     and created_at < now() - interval '2 hours';

  for v_offer in
    select f.id, f.order_id, f.ride_id
      from public.dispatch_offers f
     where f.status = 'offered' and f.expires_at <= now()
     order by f.expires_at asc limit 50
     for update skip locked
  loop
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where id = v_offer.id and status = 'offered';
    if found then
      v_count := v_count + 1;
      perform public.dispatch_next_internal(v_offer.order_id, v_offer.ride_id);
    end if;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.expire_offers_internal()
  from public, anon, authenticated;

-- expire_offers pública: só logado (telas do lojista/motorista/admin).
-- O guest mantém a fila pelo get_guest_tracking com o token dele.
-- Recriada do zero: em produção ela existia com retorno diferente
-- (ERROR 42P13 cannot change return type), então drop cascade antes.
drop function if exists public.expire_offers() cascade;
create function public.expire_offers()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return public.expire_offers_internal();
end;
$$;
revoke all on function public.expire_offers() from public, anon;
grant execute on function public.expire_offers() to authenticated;

-- Motorista offline apaga coordenadas (não fica rastreável parado).
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop function if exists public.driver_set_online(boolean, numeric, numeric);
create or replace function public.driver_set_online(
  p_online boolean, p_lat numeric default null, p_lng numeric default null
)
returns table (is_online boolean, driver_status text, last_seen_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_status text;
begin
  if auth.uid() is null then raise exception 'faça login como motorista'; end if;
  select d.status::text into v_status
    from public.drivers d where d.id = auth.uid() for update;
  if not found then
    raise exception 'cadastro de motorista não encontrado para esta conta';
  end if;
  if p_online and v_status <> 'approved' then
    raise exception 'só motorista aprovado pode ficar online (status atual: %)', v_status;
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'latitude inválida';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'longitude inválida';
  end if;
  update public.drivers
     set is_online = coalesce(p_online, false),
         current_lat = case when coalesce(p_online, false)
                            then coalesce(p_lat, current_lat) else null end,
         current_lng = case when coalesce(p_online, false)
                            then coalesce(p_lng, current_lng) else null end,
         last_seen_at = now()
   where id = auth.uid();
  if p_online then
    perform public.expire_offers_internal();
    perform public.dispatch_waiting_internal(20);
  else
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = auth.uid() and status = 'offered';
    perform public.dispatch_waiting_internal(20);
  end if;
  return query
    select d.is_online, d.status::text, d.last_seen_at
      from public.drivers d where d.id = auth.uid();
end;
$$;
-- Revoke/grant defensivos: produção divergiu do arquivo local
-- (assinatura pode não existir -> 42883 derrubava a parte inteira).
-- Se a função/tabela existir, o revoke/grant vale normalmente;
-- só a ausência é ignorada.
do $$
begin
  execute 'revoke all on function public.driver_set_online(boolean, numeric, numeric) from public, anon';
exception when undefined_function or undefined_table then null;
end $$;
do $$
begin
  execute 'grant execute on function public.driver_set_online(boolean, numeric, numeric) to authenticated';
exception when undefined_function or undefined_table then null;
end $$;

-- ----------------------------------------------------------------------------
-- 7) Acompanhamento guest: token expira, GPS só com trabalho ativo e
--    heartbeat fresco, fora-da-tabela aparece como 'negotiation'
-- ----------------------------------------------------------------------------
drop function if exists public.get_guest_tracking(text) cascade;
create or replace function public.get_guest_tracking(p_token text)
returns table (
  kind text, record_id uuid, status text, dispatch_state text,
  price_total numeric, counter_offer_required boolean,
  driver_name text, vehicle_model text, vehicle_color text, plate text,
  driver_lat numeric, driver_lng numeric, created_at timestamptz,
  distance_km numeric, token_expires_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_hash text; v_order_id uuid; v_ride_id uuid;
  v_last_dispatch timestamptz; v_counter boolean; v_status text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'token de acompanhamento inválido';
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');
  select o.id, o.last_dispatch_at, o.counter_offer_required, o.status::text
    into v_order_id, v_last_dispatch, v_counter, v_status
    from public.orders o
   where o.guest_tracking_token_hash = v_hash
     and (o.guest_token_expires_at is null or o.guest_token_expires_at > now());
  if v_order_id is null then
    select r.id, r.last_dispatch_at, r.counter_offer_required, r.status::text
      into v_ride_id, v_last_dispatch, v_counter, v_status
      from public.rides r
     where r.guest_tracking_token_hash = v_hash
       and (r.guest_token_expires_at is null or r.guest_token_expires_at > now());
  end if;
  if v_order_id is null and v_ride_id is null then
    return; -- expirado ou inexistente: nada vaza
  end if;
  -- Polling mantém a fila, mas sem martelar o banco a cada 5s por tela:
  -- manutenção já tem trava de 5s; novo dispatch só se faz >10s ou se
  -- a chamada ativa venceu.
  if v_status in ('created','requested','waiting_driver') and not v_counter then
    perform public.expire_offers_internal();
    if v_last_dispatch is null or v_last_dispatch < now() - interval '10 seconds' then
      perform public.dispatch_next_internal(v_order_id, v_ride_id);
    end if;
  end if;
  return query
    select 'order'::text, o.id, o.status::text,
           case
             when o.status = 'cancelled' then 'cancelled'
             when o.status = 'delivered' then 'done'
             when o.driver_id is not null then 'assigned'
             when o.counter_offer_required then 'negotiation'
             when exists (select 1 from public.dispatch_offers f
                           where f.order_id = o.id and f.status = 'offered'
                             and f.expires_at > now()) then 'calling'
             else 'searching'
           end,
           o.price_total, o.counter_offer_required,
           p.full_name, d.vehicle_model, d.vehicle_color, d.plate,
           case when o.driver_id is not null
                     and o.status in ('accepted','preparing','picked_up','on_way')
                     and d.is_online and d.last_seen_at > now() - interval '90 seconds'
                then d.current_lat end,
           case when o.driver_id is not null
                     and o.status in ('accepted','preparing','picked_up','on_way')
                     and d.is_online and d.last_seen_at > now() - interval '90 seconds'
                then d.current_lng end,
           o.created_at, o.distance_km, o.guest_token_expires_at
      from public.orders o
      left join public.drivers d on d.id = o.driver_id
      left join public.profiles p on p.id = d.id
     where o.id = v_order_id
    union all
    select 'ride'::text, r.id, r.status::text,
           case
             when r.status = 'cancelled' then 'cancelled'
             when r.status = 'completed' then 'done'
             when r.driver_id is not null then 'assigned'
             when r.counter_offer_required then 'negotiation'
             when exists (select 1 from public.dispatch_offers f
                           where f.ride_id = r.id and f.status = 'offered'
                             and f.expires_at > now()) then 'calling'
             else 'searching'
           end,
           r.price_total, r.counter_offer_required,
           p.full_name, d.vehicle_model, d.vehicle_color, d.plate,
           case when r.driver_id is not null
                     and r.status in ('accepted','on_way','in_progress')
                     and d.is_online and d.last_seen_at > now() - interval '90 seconds'
                then d.current_lat end,
           case when r.driver_id is not null
                     and r.status in ('accepted','on_way','in_progress')
                     and d.is_online and d.last_seen_at > now() - interval '90 seconds'
                then d.current_lng end,
           r.created_at, r.distance_km, r.guest_token_expires_at
      from public.rides r
      left join public.drivers d on d.id = r.driver_id
      left join public.profiles p on p.id = d.id
     where r.id = v_ride_id;
end;
$$;
do $$
begin
  execute 'revoke all on function public.get_guest_tracking(text) from public';
exception when undefined_function or undefined_table then null;
end $$;
do $$
begin
  execute 'grant execute on function public.get_guest_tracking(text) to anon, authenticated';
exception when undefined_function or undefined_table then null;
end $$;

-- ----------------------------------------------------------------------------
-- 8) Defesa em profundidade: trigger bloqueia DML direto do cliente em
--    orders/rides/deliveries/drivers/driver_documents mesmo se alguma
--    policy/grant voltar por engano. Servidor (RPC security definer,
--    service_role, SQL Editor) passa.
-- ----------------------------------------------------------------------------
-- ATENÇÃO: security INVOKER de propósito — é assim que o trigger enxerga
-- quem está escrevendo: cliente PostgREST = authenticated/anon (bloqueia);
-- dentro de RPC security definer = postgres (passa).
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop trigger if exists trg_orders_no_direct on public.orders;
drop trigger if exists trg_rides_no_direct on public.rides;
drop trigger if exists trg_deliveries_no_direct on public.deliveries;
drop trigger if exists trg_drivers_no_direct on public.drivers;
drop trigger if exists trg_driver_documents_no_direct on public.driver_documents;
drop function if exists public.guard_no_direct_dml();
create or replace function public.guard_no_direct_dml()
returns trigger
language plpgsql
security invoker
set search_path = public, extensions, pg_temp
as $$
begin
  if public.is_server_write() then
    return coalesce(new, old);
  end if;
  raise exception 'escrita direta em % bloqueada: use o fluxo do MotoJá (RPC)', tg_table_name;
end;
$$;
do $$
begin
  execute 'revoke all on function public.guard_no_direct_dml() from public, anon, authenticated';
exception when undefined_function or undefined_table then null;
end $$;

drop trigger if exists trg_orders_no_direct on public.orders;
create trigger trg_orders_no_direct
  before insert or update or delete on public.orders
  for each row execute function public.guard_no_direct_dml();
drop trigger if exists trg_rides_no_direct on public.rides;
create trigger trg_rides_no_direct
  before insert or update or delete on public.rides
  for each row execute function public.guard_no_direct_dml();
drop trigger if exists trg_deliveries_no_direct on public.deliveries;
create trigger trg_deliveries_no_direct
  before insert or update or delete on public.deliveries
  for each row execute function public.guard_no_direct_dml();
drop trigger if exists trg_drivers_no_direct on public.drivers;
create trigger trg_drivers_no_direct
  before insert or update or delete on public.drivers
  for each row execute function public.guard_no_direct_dml();
drop trigger if exists trg_driver_documents_no_direct on public.driver_documents;
create trigger trg_driver_documents_no_direct
  before insert or update or delete on public.driver_documents
  for each row execute function public.guard_no_direct_dml();


-- Guard do motorista vira INVOKER e reconhece escrita do servidor
-- (RPCs register_driver/admin_set_driver_status precisam mudar status;
-- cliente direto continua bloqueado aqui e no trigger anti-DML).
-- Drop antes de recriar: produção pode ter retorno diferente (42P13).
drop trigger if exists trg_drivers_guard on public.drivers;
drop function if exists public.guard_driver_update();
create or replace function public.guard_driver_update()
returns trigger
language plpgsql
security invoker
set search_path = public, extensions, pg_temp
as $$
begin
  if new.is_online = true and new.status <> 'approved' then
    if public.is_server_write() or public.is_admin() then
      new.is_online := false;
    else
      raise exception 'só motorista aprovado pode ficar online';
    end if;
  end if;
  if public.is_server_write() or public.is_admin() then
    return new;
  end if;
  if new.status is distinct from old.status
     or new.legal_requirements_checked_at is distinct from old.legal_requirements_checked_at
     or new.legal_requirements_checked_by is distinct from old.legal_requirements_checked_by
     or new.rating is distinct from old.rating
     or new.total_rides is distinct from old.total_rides
     or new.total_deliveries is distinct from old.total_deliveries then
    raise exception 'status, conferência legal e estatísticas do motorista só mudam por admin/servidor';
  end if;
  return new;
end;
$$;
do $$
begin
  execute 'revoke all on function public.guard_driver_update() from public, anon, authenticated';
exception when undefined_function or undefined_table then null;
end $$;
drop trigger if exists trg_drivers_guard on public.drivers;
create trigger trg_drivers_guard
  before update on public.drivers
  for each row execute function public.guard_driver_update();

-- Guard antigo de pedido/corrida (autoatribuição) não faz mais sentido:
-- ninguém escreve direto. Remove para não mascarar a máquina de estados.
drop trigger if exists trg_orders_guard on public.orders;
drop trigger if exists trg_rides_guard on public.rides;
drop function if exists public.guard_order_ride_update();

-- ----------------------------------------------------------------------------
-- 9) RLS/grants: leitura continua; escrita do cliente some das tabelas
--    operacionais. (Policies de SELECT do schema-v2 permanecem.)
-- ----------------------------------------------------------------------------
drop policy if exists orders_insert_customer on public.orders;
drop policy if exists orders_update_parties_or_admin on public.orders;
drop policy if exists rides_insert_customer on public.rides;
drop policy if exists rides_update_parties_or_admin on public.rides;
drop policy if exists deliveries_insert_driver_or_admin on public.deliveries;
drop policy if exists deliveries_update_driver_or_admin on public.deliveries;
drop policy if exists drivers_insert_own on public.drivers;
drop policy if exists drivers_update_own_or_admin on public.drivers;
drop policy if exists driver_documents_insert_owner on public.driver_documents;
drop policy if exists driver_documents_update_owner_or_admin on public.driver_documents;

do $$
begin
  execute 'revoke insert, update, delete on public.orders, public.rides, public.deliveries, public.drivers, public.driver_documents from authenticated';
exception when undefined_function or undefined_table then null;
end $$;
do $$
begin
  execute 'revoke all on public.orders, public.rides, public.deliveries, public.drivers, public.driver_documents from public, anon';
exception when undefined_function or undefined_table then null;
end $$;
do $$
begin
  execute 'grant select on public.orders, public.rides, public.deliveries, public.drivers, public.driver_documents to authenticated';
exception when undefined_function or undefined_table then null;
end $$;

-- calculate_price: só servidor (a tela usa /api/rota para estimativa).
do $$
begin
  execute 'revoke all on function public.calculate_price(numeric) from public, anon, authenticated';
exception when undefined_function or undefined_table then null;
end $$;

-- ----------------------------------------------------------------------------
-- 10) Arranque: limpa GPS de offline e expira o que já venceu
-- ----------------------------------------------------------------------------
update public.drivers set current_lat = null, current_lng = null
 where is_online = false and (current_lat is not null or current_lng is not null);
do $$
begin
  execute 'update public.dispatch_maintenance set last_run_at = ''-infinity''::timestamptz where id = 1';
exception when undefined_table then null;
end $$;
do $$
begin
  perform public.expire_offers_internal();
exception when undefined_function then null;
end $$;

-- ============================================================================
-- VERIFICAÇÃO RÁPIDA (rode depois, se quiser):
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and proname in
--      ('driver_advance_order','driver_advance_ride','cancel_order',
--       'cancel_ride','cancel_guest_job','register_driver',
--       'register_driver_document','admin_review_driver_document',
--       'admin_set_driver_status','admin_release_counter_offer',
--       'create_guest_order_internal','create_guest_ride_internal',
--       'create_store_order_internal','get_guest_tracking')
--    order by 1;
--   -- Esperado: as 14 funções acima.
--   select has_function_privilege('anon',
--     'public.create_guest_order(text,text,text,text,numeric,public.payment_method,uuid,text)',
--     'execute');
--   -- Esperado: false (km digitado morreu).
--   select has_table_privilege('authenticated', 'public.orders', 'insert'),
--          has_table_privilege('authenticated', 'public.orders', 'update'),
--          has_table_privilege('authenticated', 'public.orders', 'select');
--   -- Esperado: false, false, true.
-- ============================================================================
