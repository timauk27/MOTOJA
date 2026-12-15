-- MotoJá — Pré-cadastro de lojas pela base pública de CNPJ da Receita
-- Federal (dados abertos), SEM filtro de atividade: entra a cidade
-- inteira, todas as atividades, SOMENTE situação cadastral ativa (02);
-- baixada/inapta/suspensa/nula fica fora. Categoria é só
-- etiqueta/ordenação. Pré-cadastro NÃO é loja: fica inativo, sem dono,
-- invisível pro cliente, aguardando o empresário chegar com o CNPJ,
-- confirmar os dados e passar pela aprovação normal.
--
-- Pré-requisitos: migration-admin-permissoes-mfa (admin_can),
-- migration-p0-auditoria (audit_write), migration-gestao-admin
-- (stores.cnpj/approval_status).
-- Depois desta migration, importe o CSV pela tela Admin > Lojas
-- (em lotes). O CSV/seed dos 1.709 NUNCA vai pro GitHub (repo público;
-- telefone/e-mail de MEI é dado de pessoa) — arquivo fora do Git.
-- MINIMIZAÇÃO LGPD: guarda só CNPJ/razão/fantasia/atividade/endereço.
-- Telefone e e-mail da base são descartados. Base legal indicada:
-- legítimo interesse (art. 7º, IX) sobre dado público, PENDENTE de
-- validação do advogado/controlador. Exclusão: função
-- admin_delete_store_pre_registration + política de privacidade.
begin;

do $$ begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'falta admin_can: rode migration-admin-permissoes-mfa antes';
  end if;
  if to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)') is null then
    raise exception 'falta audit_write: rode migration-p0-auditoria antes';
  end if;
end $$;

create table if not exists public.store_pre_registrations (
  id uuid primary key default gen_random_uuid(),
  cnpj text not null unique
    check (cnpj ~ '^[0-9A-Z]{14}$'),
  legal_name text,
  trade_name text,
  cnae_primary text,
  cnae_description text,
  cnae_secondary text,
  category text not null default 'Outros',
  segment text not null default 'other'
    check (segment in ('food', 'market', 'pharmacy', 'other')),
  address text,
  district text,
  cep text,
  city text not null default 'Entre Rios de Minas',
  state text not null default 'MG',
  -- Só ativa entra (02). Baixada/inapta/suspensa/nula não é importada.
  registration_status text not null default '02'
    check (registration_status = '02'),
  registration_status_label text,
  status_date date,
  opened_at date,
  matriz_filial text,
  source text not null default 'Receita Federal — Dados Abertos CNPJ',
  source_date date,
  claim_status text not null default 'pre_cadastro'
    check (claim_status in ('pre_cadastro', 'claimed')),
  claimed_store_id uuid references public.stores (id) on delete set null,
  claimed_by uuid references public.profiles (id) on delete set null,
  claimed_at timestamptz,
  imported_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_store_pre_reg_status
  on public.store_pre_registrations (claim_status, registration_status);
create index if not exists idx_store_pre_reg_category
  on public.store_pre_registrations (category);
comment on table public.store_pre_registrations is
  'Pré-cadastro inativo de empresas da cidade pela base pública da Receita Federal. Não é loja, não tem dono, não aparece pro cliente. O empresário confirma pelo CNPJ e a loja nasce pelo fluxo normal de aprovação.';

alter table public.store_pre_registrations enable row level security;
revoke all on public.store_pre_registrations from public, anon, authenticated;
grant select on public.store_pre_registrations to authenticated;
drop policy if exists store_pre_reg_select_admin on public.store_pre_registrations;
create policy store_pre_reg_select_admin on public.store_pre_registrations
  for select to authenticated
  using ((select public.admin_can('motoristas', 'ver')));

alter table public.stores
  add column if not exists receita_checked_at timestamptz,
  add column if not exists pre_registration_id uuid
    references public.store_pre_registrations (id) on delete set null;

-- Importação em lote pelo admin (tela Admin > Lojas, arquivo CSV da
-- base). Upsert por CNPJ: atualiza dado público, preserva reivindicação.
create or replace function public.admin_import_store_pre_registrations(
  p_rows jsonb, p_source text default 'Receita Federal — Dados Abertos CNPJ',
  p_source_date date default null
) returns table (imported integer, updated integer)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_total integer; v_new integer;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para importar pré-cadastros (motoristas/mexer)';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) = 0 or jsonb_array_length(p_rows) > 6000 then
    raise exception 'lote inválido (1 a 6000 linhas)';
  end if;
  with src as (
    select distinct on (upper(regexp_replace(r->>'cnpj', '[^0-9A-Za-z]', '', 'g')))
      upper(regexp_replace(r->>'cnpj', '[^0-9A-Za-z]', '', 'g')) as cnpj,
      nullif(btrim(coalesce(r->>'legal_name', '')), '') as legal_name,
      nullif(btrim(coalesce(r->>'trade_name', '')), '') as trade_name,
      nullif(btrim(coalesce(r->>'cnae_primary', '')), '') as cnae_primary,
      nullif(btrim(coalesce(r->>'cnae_description', '')), '') as cnae_description,
      nullif(btrim(coalesce(r->>'cnae_secondary', '')), '') as cnae_secondary,
      coalesce(nullif(btrim(coalesce(r->>'category', '')), ''), 'Outros') as category,
      case when r->>'segment' in ('food','market','pharmacy','other')
           then r->>'segment' else 'other' end as segment,
      nullif(btrim(coalesce(r->>'address', '')), '') as address,
      nullif(btrim(coalesce(r->>'district', '')), '') as district,
      nullif(btrim(coalesce(r->>'cep', '')), '') as cep,
      coalesce(nullif(btrim(coalesce(r->>'city', '')), ''), 'Entre Rios de Minas') as city,
      coalesce(nullif(btrim(coalesce(r->>'state', '')), ''), 'MG') as state,
      nullif(btrim(coalesce(r->>'registration_status', '')), '') as registration_status,
      nullif(btrim(coalesce(r->>'registration_status_label', '')), '') as registration_status_label,
      nullif(btrim(coalesce(r->>'status_date', '')), '')::date as status_date,
      nullif(btrim(coalesce(r->>'opened_at', '')), '')::date as opened_at,
      nullif(btrim(coalesce(r->>'matriz_filial', '')), '') as matriz_filial
    from jsonb_array_elements(p_rows) r
    where upper(regexp_replace(coalesce(r->>'cnpj',''), '[^0-9A-Za-z]', '', 'g'))
          ~ '^[0-9A-Z]{14}$'
      and coalesce(nullif(btrim(coalesce(r->>'registration_status', '')), ''), '02') = '02'
  ), up as (
    insert into public.store_pre_registrations as t
      (cnpj, legal_name, trade_name, cnae_primary, cnae_description,
       cnae_secondary, category, segment, address, district, cep, city,
       state, registration_status,
       registration_status_label, status_date, opened_at, matriz_filial,
       source, source_date, imported_by)
    select cnpj, legal_name, trade_name, cnae_primary, cnae_description,
       cnae_secondary, category, segment, address, district, cep, city,
       state, registration_status,
       registration_status_label, status_date, opened_at, matriz_filial,
       coalesce(nullif(btrim(coalesce(p_source,'')), ''),
                'Receita Federal — Dados Abertos CNPJ'),
       p_source_date, auth.uid()
    from src
    on conflict (cnpj) do update set
      legal_name = excluded.legal_name,
      trade_name = excluded.trade_name,
      cnae_primary = excluded.cnae_primary,
      cnae_description = excluded.cnae_description,
      cnae_secondary = excluded.cnae_secondary,
      category = excluded.category,
      segment = excluded.segment,
      address = excluded.address,
      district = excluded.district,
      cep = excluded.cep,
      city = excluded.city,
      state = excluded.state,
      registration_status = excluded.registration_status,
      registration_status_label = excluded.registration_status_label,
      status_date = excluded.status_date,
      opened_at = excluded.opened_at,
      matriz_filial = excluded.matriz_filial,
      source = excluded.source,
      source_date = excluded.source_date,
      imported_by = excluded.imported_by,
      updated_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*)::integer,
         count(*) filter (where inserted)::integer
    into v_total, v_new from up;
  perform public.audit_write(auth.uid(), 'store_pre_registrations_imported',
    'store_pre_registrations', null, null,
    jsonb_build_object('total', v_total, 'new', v_new,
                       'source', p_source, 'source_date', p_source_date));
  return query select v_new, (v_total - v_new);
end;
$$;
revoke all on function public.admin_import_store_pre_registrations(jsonb, text, date)
  from public, anon;
grant execute on function public.admin_import_store_pre_registrations(jsonb, text, date)
  to authenticated;

-- Busca por CNPJ no cadastro da empresa (antes do login): devolve só o
-- pré-cadastro daquele CNPJ exato, dado público da Receita.
create or replace function public.lookup_store_pre_registration(p_cnpj text)
returns table (
  cnpj text, legal_name text, trade_name text, cnae_primary text,
  cnae_description text, category text, segment text, address text,
  district text, cep text, city text, state text,
  registration_status text, registration_status_label text,
  claim_status text, source text, source_date date
)
language sql
security definer
set search_path = public, extensions, pg_temp
stable
as $$
  select t.cnpj, t.legal_name, t.trade_name, t.cnae_primary,
         t.cnae_description, t.category, t.segment, t.address,
         t.district, t.cep, t.city, t.state,
         t.registration_status, t.registration_status_label,
         t.claim_status, t.source, t.source_date
    from public.store_pre_registrations t
   where t.cnpj = upper(regexp_replace(coalesce(p_cnpj, ''), '[^0-9A-Za-z]', '', 'g'))
   limit 1;
$$;
revoke all on function public.lookup_store_pre_registration(text) from public;
grant execute on function public.lookup_store_pre_registration(text)
  to anon, authenticated;

-- Dono confirma: liga a loja recém-criada (aguardando aprovação) ao
-- pré-cadastro e marca conferido na Receita. Não aprova nem ativa.
create or replace function public.claim_store_pre_registration(
  p_cnpj text, p_store_id uuid
) returns table (pre_registration_id uuid, claim_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid; v_cnpj text;
begin
  if auth.uid() is null then raise exception 'login necessário'; end if;
  v_cnpj := upper(regexp_replace(coalesce(p_cnpj, ''), '[^0-9A-Za-z]', '', 'g'));
  if not exists (select 1 from public.stores s
                  where s.id = p_store_id and s.owner_id = auth.uid()) then
    raise exception 'loja não encontrada para este usuário';
  end if;
  update public.store_pre_registrations t
     set claim_status = 'claimed', claimed_store_id = p_store_id,
         claimed_by = auth.uid(), claimed_at = now(), updated_at = now()
   where t.cnpj = v_cnpj and t.claim_status = 'pre_cadastro'
  returning t.id into v_id;
  if v_id is null then
    select t.id into v_id from public.store_pre_registrations t
     where t.cnpj = v_cnpj;
    if v_id is null then raise exception 'pré-cadastro não encontrado'; end if;
    raise exception 'este CNPJ já foi reivindicado por outra loja';
  end if;
  update public.stores
     set cnpj = v_cnpj, receita_checked_at = now(),
         pre_registration_id = v_id
   where id = p_store_id;
  perform public.audit_write(auth.uid(), 'store_pre_registration_claimed',
    'store_pre_registrations', v_id, null,
    jsonb_build_object('cnpj', v_cnpj, 'store_id', p_store_id));
  return query select v_id, 'claimed'::text;
end;
$$;
revoke all on function public.claim_store_pre_registration(text, uuid)
  from public, anon;
grant execute on function public.claim_store_pre_registration(text, uuid)
  to authenticated;


-- ----------------------------------------------------------------------------
-- Referência/responsável/telefone: ouro pro entregador. Lojista confirma
-- no cadastro; snapshot entra no pedido da loja; motorista vê na
-- chamada e na entrega; lojista vê quem vem (nome/moto/placa/telefone).
-- ----------------------------------------------------------------------------
alter table public.stores
  add column if not exists reference_point text,
  add column if not exists responsible_name text,
  add column if not exists responsible_phone text;
alter table public.orders
  add column if not exists store_name text,
  add column if not exists pickup_reference text,
  add column if not exists pickup_responsible_name text,
  add column if not exists pickup_responsible_phone text;

create or replace function public.orders_fill_store_pickup()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_store public.stores%rowtype;
begin
  if new.store_id is not null then
    select * into v_store from public.stores where id = new.store_id;
    if found then
      new.store_name := coalesce(new.store_name, v_store.name);
      new.pickup_reference := coalesce(new.pickup_reference, v_store.reference_point);
      new.pickup_responsible_name := coalesce(new.pickup_responsible_name, v_store.responsible_name);
      new.pickup_responsible_phone := coalesce(new.pickup_responsible_phone,
        v_store.responsible_phone, v_store.phone);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_orders_fill_store_pickup on public.orders;
create trigger trg_orders_fill_store_pickup
  before insert on public.orders
  for each row execute function public.orders_fill_store_pickup();

-- Chamada do motorista com coleta clara: loja, endereço, referência,
-- responsável e telefone da loja (não é telefone do cliente final).
drop function if exists public.driver_my_offer();
create or replace function public.driver_my_offer()
returns table (
  offer_id uuid, kind text, job_id uuid, pickup_address text,
  dropoff_address text, distance_km numeric, price_total numeric,
  driver_amount numeric, payment_method text,
  counter_offer_required boolean, customer_name text, notes text,
  expires_at timestamptz, created_at timestamptz,
  store_name text, pickup_reference text,
  pickup_responsible_name text, pickup_responsible_phone text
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
           f.expires_at, f.created_at,
           o.store_name, o.pickup_reference,
           o.pickup_responsible_name, o.pickup_responsible_phone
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
           f.expires_at, f.created_at,
           null::text, null::text, null::text, null::text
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

-- Lojista sabe quem vem: só dono da loja do pedido, só com motorista
-- já atribuído. Nome, moto, cor, placa e telefone do entregador.
create or replace function public.store_order_driver_info(p_order_id uuid)
returns table (
  driver_name text, vehicle_model text, vehicle_color text,
  plate text, driver_phone text, rating numeric
)
language sql
security definer
set search_path = public, extensions, pg_temp
stable
as $$
  select p.full_name, d.vehicle_model, d.vehicle_color, d.plate,
         p.phone, d.rating
    from public.orders o
    join public.stores s on s.id = o.store_id
    join public.drivers d on d.id = o.driver_id
    join public.profiles p on p.id = d.id
   where o.id = p_order_id and s.owner_id = auth.uid();
$$;
revoke all on function public.store_order_driver_info(uuid) from public, anon;
grant execute on function public.store_order_driver_info(uuid) to authenticated;

-- Exclusão do pré-cadastro a pedido do titular/empresa (LGPD):
-- só admin com motoristas/mexer, motivo obrigatório, com auditoria.
-- Pré-cadastro já reivindicado não é excluído por aqui (é loja).
create or replace function public.admin_delete_store_pre_registration(
  p_cnpj text, p_reason text
) returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid; v_cnpj text;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para excluir pré-cadastro';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'motivo obrigatório';
  end if;
  v_cnpj := upper(regexp_replace(coalesce(p_cnpj, ''), '[^0-9A-Za-z]', '', 'g'));
  delete from public.store_pre_registrations
   where cnpj = v_cnpj and claim_status = 'pre_cadastro'
  returning id into v_id;
  if v_id is null then return false; end if;
  perform public.audit_write(auth.uid(), 'store_pre_registration_deleted',
    'store_pre_registrations', v_id, null,
    jsonb_build_object('cnpj', v_cnpj, 'motivo', p_reason));
  return true;
end;
$$;
revoke all on function public.admin_delete_store_pre_registration(text, text)
  from public, anon;
grant execute on function public.admin_delete_store_pre_registration(text, text)
  to authenticated;

commit;

-- Verificação (depois da importação pelo admin):
--   select claim_status, registration_status_label, count(*)
--     from public.store_pre_registrations group by 1, 2 order by 1, 2;
--   select * from public.lookup_store_pre_registration('00000000000000');
