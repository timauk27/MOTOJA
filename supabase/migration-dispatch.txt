-- ============================================================================
-- MotoJá — Migração DISPATCH (chamada automática de motorista) — v11
-- ----------------------------------------------------------------------------
-- COMO RODAR: Supabase Dashboard > projeto projeto_motoja > SQL Editor >
-- New query > colar este arquivo inteiro > Run. Idempotente: pode rodar
-- de novo sem duplicar nada (IF NOT EXISTS / CREATE OR REPLACE / DROP
-- POLICY IF EXISTS). Faça backup antes, como em qualquer migração.
--
-- REGRAS (Tiago, 2026-12-11):
--   • Cliente/passageiro pede SEM conta (guest) ou logado.
--   • Motorista TEM conta, cadastro aprovado pelo admin e botão
--     "Estou online". Só motorista aprovado + online + livre é chamado.
--   • Sistema chama um motorista por vez (o mais próximo, quando há
--     coordenadas), com 30 segundos para aceitar. Recusou ou venceu o
--     tempo: chama o próximo automaticamente, até alguém aceitar ou
--     acabarem os motoristas online.
--   • Aceite é atômico: só um motorista trava o pedido/corrida.
--   • Motorista que some (fecha o app, perde sinal) sai da fila:
--     heartbeat a cada ~20s; sem sinal há mais de 90s, o sistema marca
--     offline e não chama.
--
-- À PROVA DE FALHAS (desenho):
--   • O dispatch dispara por TRIGGER na criação do pedido/corrida
--     (guest, logado, loja ou admin) — não depende do navegador.
--   • Quando um motorista fica online, o sistema procura pedidos
--     aguardando sem chamada ativa e chama (cobre o caso "ninguém
--     online na hora do pedido").
--   • expire_offers() expira chamadas vencidas, marca motoristas
--     sumidos como offline e chama o próximo. Ela é chamada pelo
--     polling do cliente (acompanhamento guest), do motorista e do
--     admin — ou seja, qualquer tela aberta mantém a fila andando.
--     Se NENHUMA tela estiver aberta, a expiração acontece na próxima
--     abertura/polling (limitação honesta do piloto sem cron no banco;
--     dá para agendar pg_cron depois, sem mudar este desenho).
--   • Índices únicos parciais impedem duas chamadas ativas para o
--     mesmo pedido e duas chamadas ativas para o mesmo motorista,
--     mesmo sob concorrência. Locks (FOR UPDATE SKIP LOCKED) evitam
--     dois dispatches simultâneos escolherem o mesmo motorista.
--   • Ninguém aceita/recusa chamada de outro: as RPCs conferem
--     driver_id = auth.uid(). Motorista não aprovado não fica online
--     (RPC + trigger de proteção, nem por update direto na tabela).
--   • dispatch_offers tem RLS: motorista só lê as próprias chamadas;
--     escrita só pelas RPCs security definer (sem policy de escrita).
--
-- PRÉ-REQUISITO: schema-v2.sql já rodado (tabelas orders/rides/drivers,
-- enums com 'waiting_driver', is_admin(), guards). Este arquivo NÃO
-- apaga dados e NÃO altera preços, split nem documentos.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1) Colunas novas (idempotente)
-- ----------------------------------------------------------------------------
alter table public.drivers add column if not exists is_online boolean not null default false;
alter table public.drivers add column if not exists current_lat numeric(10, 7);
alter table public.drivers add column if not exists current_lng numeric(10, 7);
alter table public.drivers add column if not exists last_seen_at timestamptz;
comment on column public.drivers.last_seen_at is 'Último heartbeat do motorista online. Sem sinal há mais de 90s, o dispatch considera o motorista indisponível e marca offline.';

alter table public.orders add column if not exists dispatch_attempts integer not null default 0;
alter table public.orders add column if not exists last_dispatch_at timestamptz;
alter table public.rides add column if not exists dispatch_attempts integer not null default 0;
alter table public.rides add column if not exists last_dispatch_at timestamptz;
comment on column public.orders.dispatch_attempts is 'Quantas chamadas (ofertas) o dispatch já fez para este pedido.';
comment on column public.rides.dispatch_attempts is 'Quantas chamadas (ofertas) o dispatch já fez para esta corrida.';

create index if not exists idx_drivers_dispatch
  on public.drivers (status, is_online, last_seen_at desc);
create index if not exists idx_orders_waiting
  on public.orders (status, created_at) where driver_id is null;
create index if not exists idx_rides_waiting
  on public.rides (status, created_at) where driver_id is null;

-- ----------------------------------------------------------------------------
-- 2) Tabela de chamadas (ofertas) do dispatch
-- ----------------------------------------------------------------------------
do $$ begin
  create type dispatch_offer_status as enum ('offered', 'accepted', 'declined', 'expired');
exception when duplicate_object then null; end $$;

create table if not exists public.dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete cascade,
  ride_id uuid references public.rides (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  status dispatch_offer_status not null default 'offered',
  -- Distância motorista -> coleta/origem no momento da chamada (km),
  -- quando havia coordenadas dos dois lados. NULL = sem coordenada.
  distance_km numeric(8, 2),
  expires_at timestamptz not null,
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dispatch_offers_one_target check (
    (order_id is not null and ride_id is null)
    or (order_id is null and ride_id is not null)
  )
);
comment on table public.dispatch_offers is 'Chamadas do dispatch: uma oferta por vez para um motorista aprovado+online+livre, 30s para aceitar. Recusa/expiração chama o próximo. Escrita só via RPC security definer.';

create index if not exists idx_dispatch_offers_order on public.dispatch_offers (order_id, created_at desc);
create index if not exists idx_dispatch_offers_ride on public.dispatch_offers (ride_id, created_at desc);
create index if not exists idx_dispatch_offers_driver on public.dispatch_offers (driver_id, status, created_at desc);
create index if not exists idx_dispatch_offers_expiring
  on public.dispatch_offers (expires_at) where status = 'offered';
-- À prova de concorrência: no máximo UMA chamada ativa por pedido,
-- por corrida e por motorista.
create unique index if not exists idx_dispatch_one_active_per_order
  on public.dispatch_offers (order_id) where status = 'offered' and order_id is not null;
create unique index if not exists idx_dispatch_one_active_per_ride
  on public.dispatch_offers (ride_id) where status = 'offered' and ride_id is not null;
create unique index if not exists idx_dispatch_one_active_per_driver
  on public.dispatch_offers (driver_id) where status = 'offered';

drop trigger if exists trg_dispatch_offers_updated_at on public.dispatch_offers;
create trigger trg_dispatch_offers_updated_at
  before update on public.dispatch_offers
  for each row execute function public.set_updated_at();

alter table public.dispatch_offers enable row level security;
drop policy if exists dispatch_offers_select_own_or_admin on public.dispatch_offers;
create policy dispatch_offers_select_own_or_admin on public.dispatch_offers
  for select to authenticated
  using (driver_id = auth.uid() or public.is_admin());
-- Sem policy de INSERT/UPDATE/DELETE: só as RPCs abaixo escrevem.
revoke all on public.dispatch_offers from public, anon;
grant select on public.dispatch_offers to authenticated;

-- ----------------------------------------------------------------------------
-- 3) Guard do motorista: não aprovado NUNCA fica online (nem por update
--    direto na tabela, contornando a RPC). Mantém as proteções do schema-v2.
-- ----------------------------------------------------------------------------
create or replace function public.guard_driver_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  -- Mesmo suspenso/rejeitado/pendente, is_online tem que cair.
  if new.is_online = true and new.status <> 'approved' then
    if auth.uid() is null or public.is_admin() then
      new.is_online := false;
    else
      raise exception 'só motorista aprovado pode ficar online';
    end if;
  end if;
  if auth.uid() is null or public.is_admin() then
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
revoke all on function public.guard_driver_update() from public, anon, authenticated;
drop trigger if exists trg_drivers_guard on public.drivers;
create trigger trg_drivers_guard
  before update on public.drivers
  for each row execute function public.guard_driver_update();

-- ----------------------------------------------------------------------------
-- 4) Núcleo do dispatch (interno — sem grant para cliente)
--    Escolhe o motorista aprovado + online (heartbeat < 90s) + livre
--    (sem pedido/corrida ativo e sem outra chamada ativa), que ainda não
--    recusou/expirou neste pedido, mais próximo da coleta/origem.
--    Sem coordenadas: qualquer online, pelo heartbeat mais recente.
-- ----------------------------------------------------------------------------
create or replace function public.dispatch_next_internal(
  p_order_id uuid,
  p_ride_id uuid
)
returns table (
  offer_id uuid,
  driver_id uuid,
  expires_at timestamptz,
  dispatch_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_kind text;
  v_status text;
  v_driver uuid;
  v_lat numeric;
  v_lng numeric;
  v_existing public.dispatch_offers%rowtype;
  v_candidate record;
  v_offer_id uuid;
  v_expires timestamptz := now() + interval '30 seconds';
begin
  if (p_order_id is null) = (p_ride_id is null) then
    raise exception 'informe exatamente um pedido ou uma corrida';
  end if;

  -- Trava o pedido/corrida: dois dispatches ao mesmo tempo se serializam.
  if p_order_id is not null then
    v_kind := 'order';
    select o.status::text, o.driver_id, o.pickup_lat, o.pickup_lng
      into v_status, v_driver, v_lat, v_lng
      from public.orders o where o.id = p_order_id for update;
  else
    v_kind := 'ride';
    select r.status::text, r.driver_id, r.origin_lat, r.origin_lng
      into v_status, v_driver, v_lat, v_lng
      from public.rides r where r.id = p_ride_id for update;
  end if;
  if not found then
    return query select null::uuid, null::uuid, null::timestamptz, 'not_found'::text;
    return;
  end if;
  if v_driver is not null then
    return query select null::uuid, v_driver, null::timestamptz, 'already_assigned'::text;
    return;
  end if;
  if v_status not in ('created', 'requested', 'waiting_driver') then
    return query select null::uuid, null::uuid, null::timestamptz, 'not_waiting'::text;
    return;
  end if;

  -- Já existe chamada ativa? Devolve ela (não chama dois ao mesmo tempo).
  select * into v_existing
    from public.dispatch_offers f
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
    update public.dispatch_offers
       set status = 'expired', responded_at = now()
     where id = v_existing.id and status = 'offered';
  end if;

  -- Marca aguardando motorista já, mesmo se ninguém estiver online:
  -- o cliente vê "procurando motorista" e o próximo que ficar online
  -- é chamado pelo driver_set_online.
  if v_kind = 'order' then
    update public.orders o
       set status = 'waiting_driver', last_dispatch_at = now()
     where o.id = p_order_id and o.driver_id is null;
  else
    update public.rides r
       set status = 'waiting_driver', last_dispatch_at = now()
     where r.id = p_ride_id and r.driver_id is null;
  end if;

  -- Candidato: aprovado, online com heartbeat fresco, perfil ativo,
  -- livre (sem trabalho ativo, sem outra chamada ativa) e que ainda
  -- não foi chamado para este pedido/corrida.
  select d.id,
         case when v_lat is not null and v_lng is not null
                   and d.current_lat is not null and d.current_lng is not null
              then round((6371 * 2 * asin(sqrt(
                     power(sin(radians((d.current_lat - v_lat) / 2)), 2)
                     + cos(radians(v_lat)) * cos(radians(d.current_lat))
                       * power(sin(radians((d.current_lng - v_lng) / 2)), 2)
                   )))::numeric, 2)
         end as dist_km
    into v_candidate
    from public.drivers d
    join public.profiles p on p.id = d.id and p.is_active = true
   where d.status = 'approved'
     and d.is_online = true
     and d.last_seen_at is not null
     and d.last_seen_at > now() - interval '90 seconds'
     and not exists (
       select 1 from public.orders o
        where o.driver_id = d.id
          and o.status in ('accepted', 'preparing', 'picked_up', 'on_way')
     )
     and not exists (
       select 1 from public.rides r
        where r.driver_id = d.id
          and r.status in ('accepted', 'on_way', 'in_progress')
     )
     and not exists (
       select 1 from public.dispatch_offers f
        where f.driver_id = d.id and f.status = 'offered'
          and f.expires_at > now()
     )
     and not exists (
       select 1 from public.dispatch_offers f
        where f.driver_id = d.id
          and ((v_kind = 'order' and f.order_id = p_order_id)
            or (v_kind = 'ride' and f.ride_id = p_ride_id))
     )
   order by dist_km asc nulls last, d.last_seen_at desc
   limit 1
   for update of d skip locked;

  if not found or v_candidate.id is null then
    return query select null::uuid, null::uuid, null::timestamptz, 'no_driver'::text;
    return;
  end if;

  insert into public.dispatch_offers
    (order_id, ride_id, driver_id, status, distance_km, expires_at)
  values (p_order_id, p_ride_id, v_candidate.id, 'offered',
          v_candidate.dist_km, v_expires)
  on conflict do nothing
  returning id into v_offer_id;

  if v_offer_id is null then
    -- Corrida rara vencida pelo índice único: outra chamada já existe.
    return query select null::uuid, null::uuid, null::timestamptz, 'already_offered'::text;
    return;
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

-- Procura pedidos/corridas aguardando SEM chamada ativa e chama.
-- Usado quando um motorista fica online / volta a dar sinal.
create or replace function public.dispatch_waiting_internal(p_limit integer default 20)
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_job record;
  v_count integer := 0;
begin
  for v_job in
    select 'order'::text as kind, o.id, o.created_at
      from public.orders o
     where o.driver_id is null
       and o.status in ('created', 'waiting_driver')
       and not exists (
         select 1 from public.dispatch_offers f
          where f.order_id = o.id and f.status = 'offered'
            and f.expires_at > now()
       )
    union all
    select 'ride'::text, r.id, r.created_at
      from public.rides r
     where r.driver_id is null
       and r.status in ('requested', 'waiting_driver')
       and not exists (
         select 1 from public.dispatch_offers f
          where f.ride_id = r.id and f.status = 'offered'
            and f.expires_at > now()
       )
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

-- Expira chamadas vencidas, marca motorista sumido como offline e
-- chama o próximo para cada pedido afetado. Retorna quantas expiraram.
create or replace function public.expire_offers_internal()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_offer record;
  v_count integer := 0;
begin
  -- Motorista sem heartbeat há mais de 90s: fora da fila.
  update public.drivers
     set is_online = false
   where is_online = true
     and (last_seen_at is null or last_seen_at <= now() - interval '90 seconds');

  for v_offer in
    select f.id, f.order_id, f.ride_id
      from public.dispatch_offers f
     where f.status = 'offered' and f.expires_at <= now()
     order by f.expires_at asc
     limit 50
     for update skip locked
  loop
    update public.dispatch_offers
       set status = 'expired', responded_at = now()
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

-- ----------------------------------------------------------------------------
-- 5) RPCs públicas do dispatch
-- ----------------------------------------------------------------------------

-- Chamar o próximo motorista (admin, dono do pedido/loja). Guest não
-- chama direto: o trigger já dispara na criação e o acompanhamento
-- (get_guest_tracking) mantém a fila andando pelo token.
create or replace function public.dispatch_next(
  p_order_id uuid default null,
  p_ride_id uuid default null
)
returns table (
  offer_id uuid,
  driver_id uuid,
  expires_at timestamptz,
  dispatch_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'faça login para chamar motorista';
  end if;
  if not public.is_admin()
     and not exists (
       select 1 from public.orders o
        where o.id = p_order_id
          and (o.customer_id = auth.uid()
            or exists (select 1 from public.stores st
                        where st.id = o.store_id and st.owner_id = auth.uid()))
     )
     and not exists (
       select 1 from public.rides r
        where r.id = p_ride_id and r.customer_id = auth.uid()
     ) then
    raise exception 'sem permissão para despachar este pedido/corrida';
  end if;
  perform public.expire_offers_internal();
  return query select * from public.dispatch_next_internal(p_order_id, p_ride_id);
end;
$$;
revoke all on function public.dispatch_next(uuid, uuid) from public, anon;
grant execute on function public.dispatch_next(uuid, uuid) to authenticated;

-- Expirar chamadas vencidas e chamar o próximo. Qualquer tela aberta
-- (cliente guest, motorista, admin) pode chamar: ela só expira o que
-- já venceu e avança a fila — não expõe dado nenhum.
create or replace function public.expire_offers()
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return public.expire_offers_internal();
end;
$$;
revoke all on function public.expire_offers() from public;
grant execute on function public.expire_offers() to anon, authenticated;

-- Motorista liga/desliga disponibilidade. Só aprovado fica online.
-- Ao ficar online, procura pedidos aguardando e chama na hora.
create or replace function public.driver_set_online(
  p_online boolean,
  p_lat numeric default null,
  p_lng numeric default null
)
returns table (is_online boolean, driver_status text, last_seen_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'faça login como motorista';
  end if;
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
         current_lat = coalesce(p_lat, current_lat),
         current_lng = coalesce(p_lng, current_lng),
         last_seen_at = now()
   where id = auth.uid();

  if p_online then
    -- Limpa chamadas vencidas e pega pedido aguardando, se houver.
    perform public.expire_offers_internal();
    perform public.dispatch_waiting_internal(20);
  else
    -- Saiu: a chamada ativa dele expira já e o próximo é chamado.
    update public.dispatch_offers
       set status = 'expired', responded_at = now()
     where driver_id = auth.uid() and status = 'offered';
    perform public.dispatch_waiting_internal(20);
  end if;

  return query
    select d.is_online, d.status::text, d.last_seen_at
      from public.drivers d where d.id = auth.uid();
end;
$$;
revoke all on function public.driver_set_online(boolean, numeric, numeric)
  from public, anon;
grant execute on function public.driver_set_online(boolean, numeric, numeric)
  to authenticated;

-- Heartbeat de localização/presença (a cada ~20s com a tela aberta).
create or replace function public.driver_heartbeat(
  p_lat numeric default null,
  p_lng numeric default null
)
returns table (is_online boolean, last_seen_at timestamptz)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_was_stale boolean;
begin
  if auth.uid() is null then
    raise exception 'faça login como motorista';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then
    raise exception 'latitude inválida';
  end if;
  if p_lng is not null and (p_lng < -180 or p_lng > 180) then
    raise exception 'longitude inválida';
  end if;

  select (d.last_seen_at is null
          or d.last_seen_at <= now() - interval '90 seconds')
    into v_was_stale
    from public.drivers d where d.id = auth.uid();
  if not found then
    raise exception 'cadastro de motorista não encontrado para esta conta';
  end if;

  update public.drivers
     set current_lat = coalesce(p_lat, current_lat),
         current_lng = coalesce(p_lng, current_lng),
         last_seen_at = now()
   where id = auth.uid()
     and status = 'approved'
     and is_online = true;

  -- Voltou a dar sinal depois de sumir: pode ter pedido esperando.
  if v_was_stale then
    perform public.expire_offers_internal();
    perform public.dispatch_waiting_internal(20);
  end if;

  return query
    select d.is_online, d.last_seen_at
      from public.drivers d where d.id = auth.uid();
end;
$$;
revoke all on function public.driver_heartbeat(numeric, numeric)
  from public, anon;
grant execute on function public.driver_heartbeat(numeric, numeric)
  to authenticated;

-- Chamada ativa do motorista logado, com o mínimo para decidir.
-- Telefone do cliente NÃO vai antes do aceite (privacidade).
create or replace function public.driver_my_offer()
returns table (
  offer_id uuid,
  kind text,
  job_id uuid,
  pickup_address text,
  dropoff_address text,
  distance_km numeric,
  price_total numeric,
  driver_amount numeric,
  payment_method text,
  counter_offer_required boolean,
  customer_name text,
  notes text,
  expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'faça login como motorista';
  end if;
  perform public.expire_offers_internal();
  return query
    select f.id, 'order'::text, o.id, o.pickup_address, o.dropoff_address,
           o.distance_km, o.price_total, o.driver_amount,
           o.payment_method::text, o.counter_offer_required,
           coalesce(o.guest_name, p.full_name), o.notes,
           f.expires_at, f.created_at
      from public.dispatch_offers f
      join public.orders o on o.id = f.order_id
      left join public.profiles p on p.id = o.customer_id
     where f.driver_id = auth.uid() and f.status = 'offered'
       and f.expires_at > now()
    union all
    select f.id, 'ride'::text, r.id, r.origin_address, r.destination_address,
           r.distance_km, r.price_total, r.driver_amount,
           r.payment_method::text, r.counter_offer_required,
           coalesce(r.guest_name, p.full_name), r.notes,
           f.expires_at, f.created_at
      from public.dispatch_offers f
      join public.rides r on r.id = f.ride_id
      left join public.profiles p on p.id = r.customer_id
     where f.driver_id = auth.uid() and f.status = 'offered'
       and f.expires_at > now()
    limit 1;
end;
$$;
revoke all on function public.driver_my_offer() from public, anon;
grant execute on function public.driver_my_offer() to authenticated;

-- Aceite atômico: trava chamada + pedido; só o motorista chamado,
-- só uma vez, só dentro dos 30s. Expira qualquer outra chamada.
create or replace function public.driver_accept_offer(p_offer_id uuid)
returns table (kind text, job_id uuid, job_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_offer public.dispatch_offers%rowtype;
  v_kind text;
  v_job_driver uuid;
  v_job_status text;
begin
  if auth.uid() is null then
    raise exception 'faça login como motorista';
  end if;
  select * into v_offer
    from public.dispatch_offers f where f.id = p_offer_id for update;
  if not found then
    raise exception 'chamada não encontrada';
  end if;
  if v_offer.driver_id <> auth.uid() then
    raise exception 'esta chamada é de outro motorista';
  end if;
  if v_offer.status <> 'offered' then
    raise exception 'esta chamada já foi respondida (%)', v_offer.status;
  end if;
  if v_offer.expires_at <= now() then
    update public.dispatch_offers
       set status = 'expired', responded_at = now()
     where id = v_offer.id;
    perform public.dispatch_next_internal(v_offer.order_id, v_offer.ride_id);
    raise exception 'tempo da chamada esgotado; o próximo motorista já foi chamado';
  end if;
  if not exists (
    select 1 from public.drivers d
     where d.id = auth.uid() and d.status = 'approved'
  ) then
    raise exception 'só motorista aprovado pode aceitar chamada';
  end if;

  if v_offer.order_id is not null then
    v_kind := 'order';
    select o.driver_id, o.status::text into v_job_driver, v_job_status
      from public.orders o where o.id = v_offer.order_id for update;
    if v_job_driver is not null or v_job_status not in ('created', 'waiting_driver') then
      update public.dispatch_offers
         set status = 'expired', responded_at = now()
       where id = v_offer.id;
      raise exception 'este pedido já tem motorista ou foi encerrado';
    end if;
    update public.orders
       set driver_id = auth.uid(), status = 'accepted', accepted_at = now()
     where id = v_offer.order_id and driver_id is null;
    if not found then
      raise exception 'este pedido já tem motorista';
    end if;
    insert into public.deliveries (order_id, driver_id, status)
    values (v_offer.order_id, auth.uid(), 'accepted')
    on conflict (order_id) do nothing;
    return query select v_kind, v_offer.order_id, 'accepted'::text;
  else
    v_kind := 'ride';
    select r.driver_id, r.status::text into v_job_driver, v_job_status
      from public.rides r where r.id = v_offer.ride_id for update;
    if v_job_driver is not null or v_job_status not in ('requested', 'waiting_driver') then
      update public.dispatch_offers
         set status = 'expired', responded_at = now()
       where id = v_offer.id;
      raise exception 'esta corrida já tem motorista ou foi encerrada';
    end if;
    update public.rides
       set driver_id = auth.uid(), status = 'accepted', accepted_at = now()
     where id = v_offer.ride_id and driver_id is null;
    if not found then
      raise exception 'esta corrida já tem motorista';
    end if;
    return query select v_kind, v_offer.ride_id, 'accepted'::text;
  end if;

  update public.dispatch_offers
     set status = 'accepted', responded_at = now()
   where id = v_offer.id;
  update public.dispatch_offers
     set status = 'expired', responded_at = now()
   where status = 'offered' and id <> v_offer.id
     and ((v_offer.order_id is not null and order_id = v_offer.order_id)
       or (v_offer.ride_id is not null and ride_id = v_offer.ride_id));
end;
$$;
revoke all on function public.driver_accept_offer(uuid) from public, anon;
grant execute on function public.driver_accept_offer(uuid) to authenticated;

-- Recusa: marca e chama o próximo na mesma transação.
create or replace function public.driver_decline_offer(p_offer_id uuid)
returns table (dispatch_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_offer public.dispatch_offers%rowtype;
  v_next record;
begin
  if auth.uid() is null then
    raise exception 'faça login como motorista';
  end if;
  select * into v_offer
    from public.dispatch_offers f where f.id = p_offer_id for update;
  if not found then
    raise exception 'chamada não encontrada';
  end if;
  if v_offer.driver_id <> auth.uid() then
    raise exception 'esta chamada é de outro motorista';
  end if;
  if v_offer.status <> 'offered' then
    raise exception 'esta chamada já foi respondida (%)', v_offer.status;
  end if;
  update public.dispatch_offers
     set status = 'declined', responded_at = now()
   where id = v_offer.id;
  select * into v_next
    from public.dispatch_next_internal(v_offer.order_id, v_offer.ride_id);
  return query select coalesce(v_next.dispatch_status, 'no_driver');
end;
$$;
revoke all on function public.driver_decline_offer(uuid) from public, anon;
grant execute on function public.driver_decline_offer(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Disparo automático na criação (guest, logado, loja ou admin)
-- ----------------------------------------------------------------------------
create or replace function public.dispatch_on_job_created()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if new.driver_id is null
     and new.status::text in ('created', 'requested', 'waiting_driver') then
    if tg_table_name = 'orders' then
      perform public.dispatch_next_internal(new.id, null);
    else
      perform public.dispatch_next_internal(null, new.id);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.dispatch_on_job_created()
  from public, anon, authenticated;
drop trigger if exists trg_orders_dispatch on public.orders;
create trigger trg_orders_dispatch
  after insert on public.orders
  for each row execute function public.dispatch_on_job_created();
drop trigger if exists trg_rides_dispatch on public.rides;
create trigger trg_rides_dispatch
  after insert on public.rides
  for each row execute function public.dispatch_on_job_created();

-- Pedido/corrida cancelado ou encerrado: a chamada ativa morre junto,
-- e o motorista chamado volta a ficar livre para o próximo pedido.
create or replace function public.dispatch_on_job_closed()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if new.status::text in ('cancelled', 'delivered', 'completed')
     and old.status::text is distinct from new.status::text then
    if tg_table_name = 'orders' then
      update public.dispatch_offers
         set status = 'expired', responded_at = now()
       where order_id = new.id and status = 'offered';
    else
      update public.dispatch_offers
         set status = 'expired', responded_at = now()
       where ride_id = new.id and status = 'offered';
    end if;
    -- Trabalho terminou: pode ter outro pedido esperando motorista.
    perform public.dispatch_waiting_internal(20);
  end if;
  return new;
end;
$$;
revoke all on function public.dispatch_on_job_closed()
  from public, anon, authenticated;
drop trigger if exists trg_orders_dispatch_closed on public.orders;
create trigger trg_orders_dispatch_closed
  after update of status on public.orders
  for each row execute function public.dispatch_on_job_closed();
drop trigger if exists trg_rides_dispatch_closed on public.rides;
create trigger trg_rides_dispatch_closed
  after update of status on public.rides
  for each row execute function public.dispatch_on_job_closed();

-- ----------------------------------------------------------------------------
-- 7) Acompanhamento guest mantém a fila andando e mostra o estado da
--    chamada. Recriada com colunas novas (drop necessário p/ mudar retorno).
--    dispatch_state: searching | calling | assigned | done | cancelled
--    Localização do motorista só depois do aceite (motorista a caminho).
-- ----------------------------------------------------------------------------
drop function if exists public.get_guest_tracking(text);
create or replace function public.get_guest_tracking(p_token text)
returns table (
  kind text,
  record_id uuid,
  status text,
  dispatch_state text,
  price_total numeric,
  counter_offer_required boolean,
  driver_name text,
  vehicle_model text,
  vehicle_color text,
  plate text,
  driver_lat numeric,
  driver_lng numeric,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_hash text;
  v_order_id uuid;
  v_ride_id uuid;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'token de acompanhamento inválido';
  end if;
  v_hash := encode(digest(p_token, 'sha256'), 'hex');

  select o.id into v_order_id from public.orders o
   where o.guest_tracking_token_hash = v_hash;
  select r.id into v_ride_id from public.rides r
   where r.guest_tracking_token_hash = v_hash;

  -- Polling do cliente = motor da fila: expira vencidas, chama próximo
  -- e, se estava aguardando sem chamada (ninguém online na criação),
  -- tenta de novo agora.
  if v_order_id is not null or v_ride_id is not null then
    perform public.expire_offers_internal();
    perform public.dispatch_next_internal(v_order_id, v_ride_id);
  end if;

  return query
    select 'order'::text, o.id, o.status::text,
           case
             when o.status = 'cancelled' then 'cancelled'
             when o.status = 'delivered' then 'done'
             when o.driver_id is not null then 'assigned'
             when exists (select 1 from public.dispatch_offers f
                           where f.order_id = o.id and f.status = 'offered'
                             and f.expires_at > now()) then 'calling'
             else 'searching'
           end,
           o.price_total, o.counter_offer_required,
           p.full_name, d.vehicle_model, d.vehicle_color, d.plate,
           case when o.driver_id is not null then d.current_lat end,
           case when o.driver_id is not null then d.current_lng end,
           o.created_at
      from public.orders o
      left join public.drivers d on d.id = o.driver_id
      left join public.profiles p on p.id = d.id
     where o.guest_tracking_token_hash = v_hash
    union all
    select 'ride'::text, r.id, r.status::text,
           case
             when r.status = 'cancelled' then 'cancelled'
             when r.status = 'completed' then 'done'
             when r.driver_id is not null then 'assigned'
             when exists (select 1 from public.dispatch_offers f
                           where f.ride_id = r.id and f.status = 'offered'
                             and f.expires_at > now()) then 'calling'
             else 'searching'
           end,
           r.price_total, r.counter_offer_required,
           p.full_name, d.vehicle_model, d.vehicle_color, d.plate,
           case when r.driver_id is not null then d.current_lat end,
           case when r.driver_id is not null then d.current_lng end,
           r.created_at
      from public.rides r
      left join public.drivers d on d.id = r.driver_id
      left join public.profiles p on p.id = d.id
     where r.guest_tracking_token_hash = v_hash;
end;
$$;
revoke all on function public.get_guest_tracking(text) from public;
grant execute on function public.get_guest_tracking(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 8) Realtime (opcional; o site usa polling como base à prova de falha).
--    Adiciona as tabelas à publicação se ela existir, sem erro se já estiver.
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['dispatch_offers', 'orders', 'rides', 'drivers']
    loop
      if not exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public' and tablename = t
      ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 9) Arranque: pedidos já aguardando entram na fila; motoristas marcados
--    online sem heartbeat recente saem da fila.
-- ----------------------------------------------------------------------------
select public.expire_offers_internal() as chamadas_expiradas_no_arranque;
select public.dispatch_waiting_internal(50) as pedidos_aguardando_despachados;

-- ============================================================================
-- VERIFICAÇÃO RÁPIDA (rode depois, se quiser):
--   select tablename, rowsecurity from pg_tables
--    where schemaname = 'public' and tablename = 'dispatch_offers';
--   -- Esperado: dispatch_offers | true
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and proname like '%dispatch%'
--       or proname like 'driver_%offer%' or proname like 'driver_set%'
--       or proname like 'driver_heartbeat%' or proname = 'expire_offers'
--    order by 1;
--   -- Esperado: dispatch_next, dispatch_next_internal,
--   --   dispatch_on_job_closed, dispatch_on_job_created,
--   --   dispatch_waiting_internal, driver_accept_offer,
--   --   driver_decline_offer, driver_heartbeat, driver_my_offer,
--   --   driver_set_online, expire_offers, expire_offers_internal
--   select count(*) from public.drivers
--    where status = 'approved' and is_online
--      and last_seen_at > now() - interval '90 seconds';
--   -- Motoristas realmente chamáveis agora.
-- ============================================================================
