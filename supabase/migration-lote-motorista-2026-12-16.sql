-- ============================================================================
-- MotoJá — lote do motorista (2026-12-16)
-- Suporte no painel, extrato do motorista e chave Pix do repasse.
--
-- O que esta migration faz:
-- 1) driver_payout_accounts: chave Pix registrada pelo próprio motorista
--    para o acerto manual futuro. NÃO há gateway nem transferência
--    automática aqui. A chave completa só o dono lê (RLS); o admin vê
--    apenas a versão mascarada pela RPC admin_driver_pix_masked, que
--    exige admin_can('financeiro','ver') ou admin_can('motoristas','ver').
-- 2) driver_set_pix_key: escrita só por RPC security definer, validando
--    formato, titular igual ao nome do cadastro e, se a chave for CPF,
--    o CPF do próprio motorista. Auditoria grava tipo/máscara, nunca a
--    chave completa.
-- 3) financial_adjustments: o motorista passa a ler os próprios bônus,
--    multas e ajustes (extrato). Desconto/reembolso de cliente não entra.
-- 4) support_tickets: categorias do motorista (cadastro/conta/veículo/
--    segurança), inserção do dono com limites de tamanho e atualização
--    só por quem tem suporte/mexer — o dono não muda status nem resolução.
-- 5) Anonimizar o motorista apaga a chave Pix registrada.
--
-- Pré-requisitos (já rodados no painel): admin_can, audit_write,
-- financial_adjustments, support_tickets.category e drivers.anonymized_at.
-- Se faltar algum, aborta sem aplicar nada pela metade.
-- ============================================================================

begin;

do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql (admin_can não existe)';
  end if;
  if to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)') is null then
    raise exception 'rode antes a migration P0 (audit_write não existe)';
  end if;
  if to_regclass('public.financial_adjustments') is null then
    raise exception 'rode antes migration-poderes-pedido-manual-2026-12-15.sql (financial_adjustments não existe)';
  end if;
  if to_regclass('public.support_tickets') is null
     or to_regclass('public.drivers') is null
     or to_regclass('public.profiles') is null then
    raise exception 'tabelas base não existem: confira as migrations anteriores';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'support_tickets'
       and column_name = 'category'
  ) then
    raise exception 'rode antes migration-gestao-admin-2026-12-14.sql (support_tickets.category não existe)';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'drivers'
       and column_name = 'anonymized_at'
  ) then
    raise exception 'rode antes migration-poderes-motoristas-2026-12-15.sql (drivers.anonymized_at não existe)';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Chave Pix do repasse (registro; sem gateway)
-- ----------------------------------------------------------------------------
create table if not exists public.driver_payout_accounts (
  driver_id uuid primary key references public.drivers (id) on delete cascade,
  pix_key_type text not null
    check (pix_key_type in ('cpf', 'email', 'phone', 'random')),
  pix_key text not null
    check (char_length(btrim(pix_key)) between 5 and 254),
  holder_name text not null
    check (char_length(btrim(holder_name)) between 5 and 120),
  holder_confirmed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.driver_payout_accounts is
  'Chave Pix do motorista para acerto manual do repasse. Sem gateway/transferência automática. Chave completa só o dono lê; admin só vê mascarada via RPC.';
create index if not exists idx_driver_payout_updated
  on public.driver_payout_accounts (updated_at desc);

alter table public.driver_payout_accounts enable row level security;
revoke all on public.driver_payout_accounts from public, anon, authenticated;
grant select on public.driver_payout_accounts to authenticated;
drop policy if exists driver_payout_select_own on public.driver_payout_accounts;
create policy driver_payout_select_own
  on public.driver_payout_accounts
  for select to authenticated
  using (driver_id = auth.uid());
-- Sem policy de escrita: só driver_set_pix_key (security definer) grava.

-- Normalização de nome para comparar titular x cadastro sem depender de
-- extensão unaccent: minúsculas, sem acentos comuns e espaços únicos.
create or replace function public.mj_normalize_name(p_name text)
returns text
language sql
immutable
as $$
  select regexp_replace(
    translate(lower(btrim(coalesce(p_name, ''))),
      'áàâãäéèêëíìîïóòôõöúùûüçñ',
      'aaaaaeeeeiiiiooooouuuucn'),
    '\s+', ' ', 'g');
$$;
revoke all on function public.mj_normalize_name(text) from public, anon, authenticated;

create or replace function public.mj_pix_key_mask(p_type text, p_key text)
returns text
language sql
immutable
as $$
  select case
    when p_key is null or btrim(p_key) = '' then null
    when p_type = 'cpf' then '***.***.***-' || right(regexp_replace(p_key, '\D', '', 'g'), 2)
    when p_type = 'phone' then '+55 (**) *****-' || right(regexp_replace(p_key, '\D', '', 'g'), 4)
    when p_type = 'email' then
      left(split_part(lower(p_key), '@', 1), 2) || '***@' || split_part(lower(p_key), '@', 2)
    when p_type = 'random' then
      left(lower(p_key), 8) || '-****-****-****-********' || right(lower(p_key), 4)
    else '***' || right(p_key, 4)
  end;
$$;
revoke all on function public.mj_pix_key_mask(text, text) from public, anon, authenticated;

create or replace function public.driver_set_pix_key(
  p_pix_key_type text,
  p_pix_key text,
  p_holder_name text,
  p_holder_confirmed boolean
)
returns table (
  pix_key_type text,
  pix_key_masked text,
  holder_name text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_driver public.drivers%rowtype;
  v_profile_name text;
  v_key text;
  v_old public.driver_payout_accounts%rowtype;
  v_now timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'entre na sua conta para registrar a chave Pix';
  end if;
  if not coalesce(p_holder_confirmed, false) then
    raise exception 'confirme que a conta Pix está no seu nome';
  end if;

  select * into v_driver from public.drivers d where d.id = auth.uid();
  if not found then
    raise exception 'cadastro de motorista não encontrado nesta conta';
  end if;
  if v_driver.anonymized_at is not null then
    raise exception 'cadastro anonimizado não registra chave Pix';
  end if;

  select p.full_name into v_profile_name
    from public.profiles p where p.id = auth.uid();
  if public.mj_normalize_name(p_holder_name) = ''
     or public.mj_normalize_name(p_holder_name)
        <> public.mj_normalize_name(v_profile_name) then
    raise exception 'o titular da conta Pix precisa ser o mesmo nome do cadastro do motorista';
  end if;

  if p_pix_key_type = 'cpf' then
    v_key := regexp_replace(coalesce(p_pix_key, ''), '\D', '', 'g');
    if v_key !~ '^[0-9]{11}$'
       or v_key ~ '^([0-9])\1{10}$'
       or v_key <> regexp_replace(coalesce(v_driver.cpf, ''), '\D', '', 'g') then
      raise exception 'a chave CPF precisa ser o seu CPF cadastrado';
    end if;
  elsif p_pix_key_type = 'email' then
    v_key := lower(btrim(coalesce(p_pix_key, '')));
    if v_key !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or char_length(v_key) > 254 then
      raise exception 'e-mail da chave Pix inválido';
    end if;
  elsif p_pix_key_type = 'phone' then
    v_key := regexp_replace(coalesce(p_pix_key, ''), '\D', '', 'g');
    if left(v_key, 2) = '55' and char_length(v_key) in (12, 13) then
      v_key := substr(v_key, 3);
    end if;
    if v_key !~ '^[1-9][0-9]9[0-9]{8}$'
       and v_key !~ '^[1-9][0-9][0-9]{8}$' then
      raise exception 'telefone da chave Pix inválido: use DDD + número';
    end if;
    v_key := '+55' || v_key;
  elsif p_pix_key_type = 'random' then
    v_key := lower(btrim(coalesce(p_pix_key, '')));
    if v_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'chave aleatória Pix inválida: cole o código completo do banco';
    end if;
  else
    raise exception 'tipo de chave Pix inválido';
  end if;

  select * into v_old from public.driver_payout_accounts a
   where a.driver_id = auth.uid();

  insert into public.driver_payout_accounts (
    driver_id, pix_key_type, pix_key, holder_name,
    holder_confirmed_at, updated_at
  ) values (
    auth.uid(), p_pix_key_type, v_key, btrim(p_holder_name), v_now, v_now
  )
  on conflict (driver_id) do update
     set pix_key_type = excluded.pix_key_type,
         pix_key = excluded.pix_key,
         holder_name = excluded.holder_name,
         holder_confirmed_at = excluded.holder_confirmed_at,
         updated_at = excluded.updated_at;

  perform public.audit_write(
    auth.uid(), 'driver_pix_key_registered', 'driver_payout_accounts', auth.uid(),
    case when v_old.driver_id is null then null else jsonb_build_object(
      'pix_key_type', v_old.pix_key_type,
      'pix_key_masked', public.mj_pix_key_mask(v_old.pix_key_type, v_old.pix_key)
    ) end,
    jsonb_build_object(
      'pix_key_type', p_pix_key_type,
      'pix_key_masked', public.mj_pix_key_mask(p_pix_key_type, v_key),
      'holder_name', btrim(p_holder_name)
    )
  );

  return query select p_pix_key_type,
    public.mj_pix_key_mask(p_pix_key_type, v_key),
    btrim(p_holder_name), v_now;
end;
$$;
revoke all on function public.driver_set_pix_key(text, text, text, boolean)
  from public, anon;
grant execute on function public.driver_set_pix_key(text, text, text, boolean)
  to authenticated;

create or replace function public.admin_driver_pix_masked(p_driver_id uuid)
returns table (
  pix_key_type text,
  pix_key_masked text,
  holder_name text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not (public.admin_can('financeiro', 'ver')
          or public.admin_can('motoristas', 'ver')) then
    raise exception 'sem permissão para ver a chave Pix mascarada';
  end if;
  return query
    select a.pix_key_type,
           public.mj_pix_key_mask(a.pix_key_type, a.pix_key),
           a.holder_name, a.updated_at
      from public.driver_payout_accounts a
     where a.driver_id = p_driver_id;
end;
$$;
revoke all on function public.admin_driver_pix_masked(uuid) from public, anon;
grant execute on function public.admin_driver_pix_masked(uuid) to authenticated;

-- Anonimização apaga a chave: dado de pagamento não sobrevive ao LGPD.
create or replace function public.mj_delete_pix_on_anonymize()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.anonymized_at is not null and old.anonymized_at is null then
    delete from public.driver_payout_accounts where driver_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.mj_delete_pix_on_anonymize()
  from public, anon, authenticated;
drop trigger if exists trg_drivers_delete_pix_on_anonymize on public.drivers;
create trigger trg_drivers_delete_pix_on_anonymize
  after update of anonymized_at on public.drivers
  for each row execute function public.mj_delete_pix_on_anonymize();

-- ----------------------------------------------------------------------------
-- 2) Extrato do motorista: próprios bônus/multas/ajustes
-- ----------------------------------------------------------------------------
drop policy if exists financial_adjustments_select_driver_own
  on public.financial_adjustments;
create policy financial_adjustments_select_driver_own
  on public.financial_adjustments
  for select to authenticated
  using (
    driver_id = auth.uid()
    and kind in ('bonus', 'penalty', 'adjustment')
  );
-- A policy financeiro/ver existente continua valendo para o admin.
-- payments já libera payer/motorista/admin financeiro (migration de
-- permissões): o extrato lê driver_amount e payout_status daí.

-- ----------------------------------------------------------------------------
-- 3) Suporte do motorista nas ocorrências existentes
-- ----------------------------------------------------------------------------
alter table public.support_tickets
  drop constraint if exists support_category_check;
alter table public.support_tickets
  add constraint support_category_check
  check (category in (
    'reclamacao', 'atraso', 'acidente', 'pagamento', 'outro',
    'cadastro', 'conta', 'veiculo', 'seguranca'
  ));

drop policy if exists support_insert_owner on public.support_tickets;
create policy support_insert_owner
  on public.support_tickets
  for insert to authenticated
  with check (
    (
      user_id = auth.uid()
      and channel = 'in_app'
      and status = 'open'
      and priority between 1 and 5
      and char_length(btrim(subject)) between 3 and 160
      and char_length(btrim(message)) between 3 and 2000
      and category in (
        'reclamacao', 'atraso', 'acidente', 'pagamento', 'outro',
        'cadastro', 'conta', 'veiculo', 'seguranca'
      )
      and resolution_note is null
      and resolved_by is null
      and resolved_at is null
    )
    or (select public.admin_can('suporte', 'mexer'))
  );

-- O dono lê o chamado e a resolução, mas não altera status/nota:
-- quem trata é suporte/mexer (RPC admin_update_ticket).
drop policy if exists support_update_owner_or_admin on public.support_tickets;
drop policy if exists support_update_admin on public.support_tickets;
create policy support_update_admin
  on public.support_tickets
  for update to authenticated
  using ((select public.admin_can('suporte', 'mexer')))
  with check ((select public.admin_can('suporte', 'mexer')));

commit;

-- Conferência rápida (SQL Editor, como admin total):
--   select public.admin_can('financeiro', 'ver');
--   select count(*) from public.driver_payout_accounts;
--   select polname from pg_policy
--    where polrelid = 'public.financial_adjustments'::regclass;
