-- MotoJá — Pacote 1: poderes manuais do admin sobre MOTORISTAS
-- Data: 2026-12-15
-- RODAR MANUALMENTE no Supabase (SQL Editor), arquivo inteiro de uma
-- vez, com o Tiago presente. NÃO foi executada automaticamente.
-- Roteiro e limites: docs/poderes-manuais-admin.md
--
-- PRÉ-REQUISITOS (nesta ordem, se ainda não rodaram):
--   1) migration-subdominios-publico.sql        (drivers.service_mode)
--   2) migration-gestao-motoristas-2026-12-14.sql
--      (registration_state, cpf_valido/telefone_valido/placa_valida,
--       refresh_driver_registration_state, dispatch por modalidade)
--   3) migration-admin-permissoes-mfa-2026-12-14.sql
--      (public.admin_can — a trava fina por área/cargo + MFA)
--   4) migration-gestao-admin-2026-12-14.sql    (admin_reassign_driver)
--   e a base P0 (public.audit_write / audit_log).
-- Se faltar admin_can ou audit_write, o pré-voo ABORTA sem aplicar nada.
--
-- O QUE MUDA
-- 1) Colunas: validade da CNH, suspensão por prazo, arquivamento e
--    anonimização (LGPD) em drivers; anonimização em profiles.
--    Arquivar motorista NÃO arquiva a conta/perfil (a pessoa pode
--    continuar cliente/loja): por isso profiles não ganha archived_*.
-- 2) driver_admin_notes: notas e advertências do admin (leitura só
--    motoristas/ver; escrita só pela RPC).
-- 3) RPCs novas, todas security definer + admin_can('motoristas',
--    'mexer') — documento usa admin_can('documentos','mexer') —,
--    motivo obrigatório onde aplicável e audit_write em audit_log:
--    cadastrar presencial vinculado a conta EXISTENTE (e-mail ou
--    UUID; nunca cria auth user nem senha), editar, substituir
--    documento, suspender por prazo (e encerrar), nota/advertência,
--    forçar offline, arquivar/desarquivar, anonimizar (LGPD) e
--    excluir só sem histórico.
-- 4) Suspensão/arquivo/anonimização/CNH vencida valem de verdade:
--    trigger força offline, dispatch não chama (patch cirúrgico em
--    dispatch_next_internal), aprovar e reatribuir recusam.
--    admin_set_driver_status passa a exigir motoristas/mexer
--    (antes documentos/mexer, pela troca da migration de permissões).
-- Idempotente onde dá: rodar de novo não apaga dado nem desfaz
-- suspensão/arquivo/anonimização já registrados.

begin;
set local lock_timeout = '5s';

-- ----------------------------------------------------------------------------
-- 0) Pré-voo: sem trava fina e sem auditoria, aborta tudo.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql (admin_can não existe)';
  end if;
  if to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)') is null then
    raise exception 'rode antes a migration P0 (audit_write não existe)';
  end if;
  if to_regprocedure('public.cpf_valido(text)') is null
     or to_regprocedure('public.telefone_valido(text)') is null
     or to_regprocedure('public.placa_valida(text)') is null
     or to_regprocedure('public.refresh_driver_registration_state(uuid)') is null then
    raise exception 'rode antes migration-gestao-motoristas-2026-12-14.sql (validações/estado do cadastro não existem)';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'drivers'
                    and column_name = 'service_mode') then
    raise exception 'rode antes migration-subdominios-publico.sql (drivers.service_mode não existe)';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'drivers'
                    and column_name in ('registration_state', 'phone_verified_at'))
     or (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'drivers'
            and column_name in ('registration_state', 'phone_verified_at')) < 2 then
    raise exception 'rode antes migration-gestao-motoristas-2026-12-14.sql (registration_state/phone_verified_at não existem)';
  end if;
  if to_regclass('public.drivers') is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.driver_documents') is null
     or to_regclass('public.dispatch_offers') is null then
    raise exception 'tabelas base de motorista não existem: confira as migrations anteriores';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Colunas novas
-- ----------------------------------------------------------------------------
alter table public.drivers
  add column if not exists cnh_expires_at date,
  add column if not exists suspended_until timestamptz,
  add column if not exists suspension_reason text,
  add column if not exists pre_suspension_status text,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references public.profiles (id) on delete set null,
  add column if not exists archive_reason text,
  add column if not exists anonymized_at timestamptz,
  add column if not exists anonymized_by uuid references public.profiles (id) on delete set null;
comment on column public.drivers.cnh_expires_at is
  'Validade da CNH. Vencida (< hoje) bloqueia aprovação, reatribuição, online e dispatch. NULL = validade ainda não registrada (cadastro antigo): não bloqueia sozinho, mas a tela alerta.';
comment on column public.drivers.suspended_until is
  'Suspensão por prazo: enquanto > now(), status fica suspended, offline, e aprovar/reatribuir/dispatch recusam. Encerrar antes do prazo só pela RPC admin_suspend_driver_until com prazo NULL + motivo.';
comment on column public.drivers.archived_at is
  'Arquivado pelo admin: fora das filas, offline, não aprova/reatribui/dispatch. Desarquivar devolve ao status que já tinha. Não apaga nada.';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'drivers_pre_suspension_status_check'
                    and conrelid = 'public.drivers'::regclass) then
    alter table public.drivers
      add constraint drivers_pre_suspension_status_check
      check (pre_suspension_status is null
             or pre_suspension_status in ('pending', 'approved', 'rejected', 'suspended'))
      not valid;
  end if;
end $$;

alter table public.profiles
  add column if not exists anonymized_at timestamptz,
  add column if not exists anonymized_by uuid references public.profiles (id) on delete set null;
comment on column public.profiles.anonymized_at is
  'Perfil anonimizado (LGPD) pela RPC admin_anonymize_driver: nome/telefone/e-mail substituídos e conta desativada. O login no Supabase Auth NÃO é apagado por SQL: remover no painel Auth se for o caso.';

create index if not exists idx_drivers_cnh_expires
  on public.drivers (cnh_expires_at) where cnh_expires_at is not null;
create index if not exists idx_drivers_suspended_until
  on public.drivers (suspended_until) where suspended_until is not null;

-- ----------------------------------------------------------------------------
-- 2) Notas e advertências do admin sobre o motorista
-- ----------------------------------------------------------------------------
create table if not exists public.driver_admin_notes (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drivers (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('note', 'warning')),
  body text not null check (char_length(btrim(body)) between 3 and 2000),
  reason text,
  created_at timestamptz not null default now()
);
comment on table public.driver_admin_notes is
  'Nota/advertência interna do admin sobre o motorista. Leitura só motoristas/ver; escrita só pela RPC admin_add_driver_note. Não aparece para o motorista.';
create index if not exists idx_driver_admin_notes_driver
  on public.driver_admin_notes (driver_id, created_at desc);

alter table public.driver_admin_notes enable row level security;
drop policy if exists driver_admin_notes_select_admin on public.driver_admin_notes;
create policy driver_admin_notes_select_admin on public.driver_admin_notes
  for select to authenticated
  using ((select public.admin_can('motoristas', 'ver')));
-- Sem policy de escrita: só a RPC (security definer) escreve.
revoke all on public.driver_admin_notes from public, anon, authenticated;
grant select on public.driver_admin_notes to authenticated;

-- ----------------------------------------------------------------------------
-- 3) Helpers internos (sem grant para cliente)
-- ----------------------------------------------------------------------------
-- Motivo pelo qual o motorista NÃO pode ser liberado agora, ou NULL.
create or replace function public.driver_block_reason(p_driver_id uuid)
returns text
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare v public.drivers%rowtype;
begin
  select * into v from public.drivers d where d.id = p_driver_id;
  if not found then return 'motorista não encontrado'; end if;
  if v.anonymized_at is not null then
    return 'motorista anonimizado (LGPD): não pode ser liberado';
  end if;
  if v.archived_at is not null then
    return 'motorista arquivado: desarquive antes de liberar';
  end if;
  if v.suspended_until is not null and v.suspended_until > now() then
    return 'motorista suspenso até '
      || to_char(v.suspended_until at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI')
      || coalesce(' — ' || nullif(btrim(v.suspension_reason), ''), '');
  end if;
  if v.cnh_expires_at is not null and v.cnh_expires_at < current_date then
    return 'CNH vencida em ' || to_char(v.cnh_expires_at, 'DD/MM/YYYY')
      || ': registre a CNH renovada antes de liberar';
  end if;
  return null;
end;
$$;
revoke all on function public.driver_block_reason(uuid)
  from public, anon, authenticated;

-- Validação compartilhada do cadastro/edição manual. Requisito
-- declarado falso NÃO barra gravar (nasce/continua incompleto e a
-- aprovação continua exigindo tudo); formato/idade/categoria/modo
-- inválidos barram, igual ao register_driver.
create or replace function public.admin_driver_validate_manual(
  p_full_name text, p_phone text, p_cpf text, p_cnh_number text,
  p_cnh_category text, p_cnh_category_a_since date,
  p_cnh_expires_at date, p_birth_date date, p_service_mode text,
  p_plate text, p_vehicle_model text, p_vehicle_color text,
  p_vehicle_year integer
) returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if char_length(btrim(coalesce(p_full_name, ''))) not between 2 and 120 then
    raise exception 'nome inválido';
  end if;
  if not public.telefone_valido(p_phone) then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if not public.cpf_valido(p_cpf) then
    raise exception 'CPF inválido: confira os dígitos';
  end if;
  if char_length(regexp_replace(coalesce(p_cnh_number, ''), '\D', '', 'g')) not between 9 and 11 then
    raise exception 'número da CNH inválido';
  end if;
  if upper(coalesce(p_cnh_category, '')) not in ('A', 'AB') then
    raise exception 'é preciso CNH categoria A';
  end if;
  if p_cnh_category_a_since is null
     or p_cnh_category_a_since > (current_date - interval '2 years') then
    raise exception 'é preciso ter CNH categoria A há pelo menos 2 anos';
  end if;
  if p_cnh_expires_at is null then
    raise exception 'informe a validade da CNH';
  end if;
  if p_cnh_expires_at > (current_date + interval '15 years') then
    raise exception 'validade da CNH implausível: confira a data';
  end if;
  if p_birth_date is null or p_birth_date > (current_date - interval '21 years') then
    raise exception 'é preciso ter 21 anos completos';
  end if;
  if p_birth_date < (current_date - interval '100 years') then
    raise exception 'data de nascimento implausível: confira a data';
  end if;
  if coalesce(p_service_mode, '') not in ('entregador', 'mototaxi', 'ambos') then
    raise exception 'modalidade inválida: entregador, mototaxi ou ambos';
  end if;
  if not public.placa_valida(p_plate) then
    raise exception 'placa inválida';
  end if;
  if char_length(coalesce(p_vehicle_model, '')) > 80
     or char_length(coalesce(p_vehicle_color, '')) > 80 then
    raise exception 'modelo/cor da moto muito longos (máx. 80 caracteres)';
  end if;
  if p_vehicle_year is not null and (p_vehicle_year < 1990 or p_vehicle_year > 2100) then
    raise exception 'ano do veículo inválido';
  end if;
end;
$$;
revoke all on function public.admin_driver_validate_manual(
  text, text, text, text, text, date, date, date, text, text, text, text, integer)
  from public, anon, authenticated;

-- Telefone confirmado de verdade? Só se o Auth confirmou ESTE número.
create or replace function public.admin_driver_phone_verified_at(
  p_user_id uuid, p_phone text
) returns timestamptz
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if char_length(v_digits) in (10, 11) then v_digits := '55' || v_digits; end if;
  return (select u.phone_confirmed_at from auth.users u
           where u.id = p_user_id
             and u.phone_confirmed_at is not null
             and regexp_replace(coalesce(u.phone, ''), '\D', '', 'g') = v_digits);
end;
$$;
revoke all on function public.admin_driver_phone_verified_at(uuid, text)
  from public, anon, authenticated;

-- Guard de perfil: as RPCs deste pacote precisam mexer em
-- role/is_active/blocked_* do MOTORISTA sem serem admin total
-- (operador com motoristas/mexer). Elas ligam uma flag local da
-- transação; cliente via PostgREST não consegue ligar essa flag
-- (set_config não é exposto como RPC). Todo o resto continua
-- igual à migration de permissões: poder só muda por admin total.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin_total() then
    return new;
  end if;
  if coalesce(current_setting('motoja.admin_driver_rpc', true), '') = '1' then
    return new;
  end if;
  if new.role is distinct from old.role
     or new.is_active is distinct from old.is_active
     or new.admin_level is distinct from old.admin_level
     or new.admin_role is distinct from old.admin_role
     or new.admin_permissions is distinct from old.admin_permissions
     or new.blocked_reason is distinct from old.blocked_reason
     or new.blocked_at is distinct from old.blocked_at then
    raise exception 'nível, cargo, permissão e bloqueio só mudam por admin total';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_profile_update() from public, anon, authenticated;
drop trigger if exists trg_profiles_guard on public.profiles;
create trigger trg_profiles_guard
  before update on public.profiles
  for each row execute function public.guard_profile_update();

-- Disponibilidade: suspenso por prazo, arquivado, anonimizado ou
-- com CNH vencida NUNCA fica online — nem pelo botão do motorista,
-- nem por heartbeat (o update do heartbeat cai aqui e desliga).
-- Não levanta exceção: só força offline, para não quebrar o
-- heartbeat/dispatch de quem já estava na rua quando venceu.
create or replace function public.guard_driver_availability()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if new.is_online = true and (
       new.anonymized_at is not null
       or new.archived_at is not null
       or (new.suspended_until is not null and new.suspended_until > now())
       or (new.cnh_expires_at is not null and new.cnh_expires_at < current_date)
     ) then
    new.is_online := false;
    new.current_lat := null;
    new.current_lng := null;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_driver_availability()
  from public, anon, authenticated;
drop trigger if exists trg_drivers_availability_p1 on public.drivers;
create trigger trg_drivers_availability_p1
  before insert or update on public.drivers
  for each row execute function public.guard_driver_availability();

-- ----------------------------------------------------------------------------
-- 4) Cadastrar motorista presencial (conta existente, sem inventar login)
-- ----------------------------------------------------------------------------
drop function if exists public.admin_create_driver_manual(
  text, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text);
create or replace function public.admin_create_driver_manual(
  p_account text,               -- e-mail ou UUID da conta JÁ existente
  p_full_name text, p_phone text, p_cpf text, p_cnh_number text,
  p_cnh_category text, p_cnh_category_a_since date,
  p_cnh_expires_at date, p_birth_date date, p_service_mode text,
  p_plate text, p_vehicle_model text, p_vehicle_color text,
  p_vehicle_year integer, p_cnh_ear boolean,
  p_specialized_course boolean, p_reflective_vest boolean,
  p_vehicle_rental_category boolean, p_reason text
) returns table (driver_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_account text := btrim(coalesce(p_account, ''));
  v_profile public.profiles%rowtype;
  v_count integer;
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_cnh text := regexp_replace(coalesce(p_cnh_number, ''), '\D', '', 'g');
  v_plate text := upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para cadastrar motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório: registre a origem do cadastro presencial';
  end if;
  perform public.admin_driver_validate_manual(
    p_full_name, p_phone, p_cpf, p_cnh_number, p_cnh_category,
    p_cnh_category_a_since, p_cnh_expires_at, p_birth_date,
    p_service_mode, p_plate, p_vehicle_model, p_vehicle_color,
    p_vehicle_year);

  -- Localiza a conta existente: UUID direto ou e-mail do perfil.
  -- Nunca cria auth user nem senha: sem conta, a pessoa cria a dela
  -- primeiro (cadastro normal) e o admin vincula depois.
  if v_account ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into v_profile from public.profiles p
     where p.id = v_account::uuid for update;
  elsif v_account like '%@%' then
    select count(*) into v_count from public.profiles p
     where lower(p.email) = lower(v_account);
    if v_count > 1 then
      raise exception 'mais de um perfil com esse e-mail: informe o UUID da conta';
    end if;
    select * into v_profile from public.profiles p
     where lower(p.email) = lower(v_account) for update;
    if not found then
      -- Conta existe no Auth mas nunca entrou (sem perfil): cria o
      -- perfil vinculado. Se o insert falhar por coluna obrigatória
      -- desconhecida, avisa em vez de inventar dado.
      begin
        insert into public.profiles (id, email, full_name, phone, role)
        select u.id, u.email, btrim(p_full_name),
               nullif(btrim(coalesce(p_phone, '')), ''), 'driver'::public.user_role
          from auth.users u where lower(u.email) = lower(v_account)
        returning * into v_profile;
      exception when others then
        raise exception 'conta existe no login mas sem perfil: peça para a pessoa entrar uma vez no MotoJá e tente de novo';
      end;
    end if;
  else
    raise exception 'informe o e-mail ou o UUID da conta já existente do motorista';
  end if;
  if v_profile.id is null then
    raise exception 'conta não encontrada: a pessoa precisa criar a conta dela primeiro (o admin não cria login nem senha)';
  end if;
  if v_profile.role = 'admin' then
    raise exception 'esta conta é de admin: não vira motorista por aqui';
  end if;
  if v_profile.is_active = false then
    raise exception 'conta bloqueada: desbloqueie em Usuários antes de cadastrar como motorista';
  end if;
  if v_profile.anonymized_at is not null then
    raise exception 'conta anonimizada (LGPD): não pode virar motorista';
  end if;
  if exists (select 1 from public.drivers d where d.id = v_profile.id) then
    raise exception 'esta conta já tem cadastro de motorista: abra a ficha e edite, não cadastre de novo';
  end if;
  if exists (select 1 from public.drivers d where d.cpf = v_cpf) then
    raise exception 'este CPF já está cadastrado em outra conta';
  end if;
  if exists (select 1 from public.drivers d
              where regexp_replace(coalesce(d.cnh_number, ''), '\D', '', 'g') = v_cnh) then
    raise exception 'esta CNH já está cadastrada em outra conta';
  end if;
  if exists (select 1 from public.drivers d
              where upper(regexp_replace(coalesce(d.plate, ''), '[^A-Za-z0-9]', '', 'g')) = v_plate) then
    raise exception 'esta placa já está cadastrada em outra conta';
  end if;

  perform set_config('motoja.admin_driver_rpc', '1', true);
  update public.profiles
     set role = 'driver'::public.user_role,
         full_name = btrim(p_full_name),
         phone = nullif(btrim(coalesce(p_phone, '')), '')
   where id = v_profile.id;

  -- Nasce pending/incomplete e offline, SEMPRE: aprovação continua
  -- sendo conferência humana documento a documento, mesmo presencial.
  insert into public.drivers (
    id, cpf, cnh_number, plate, vehicle_model, vehicle_color,
    vehicle_year, status, is_online, birth_date, cnh_category,
    cnh_category_a_since, cnh_expires_at, cnh_ear,
    specialized_course_completed, reflective_vest,
    vehicle_rental_category, service_mode,
    legal_requirements_checked_at, legal_requirements_checked_by,
    registration_state, phone_verified_at
  ) values (
    v_profile.id, v_cpf, v_cnh, v_plate,
    nullif(btrim(coalesce(p_vehicle_model, '')), ''),
    nullif(btrim(coalesce(p_vehicle_color, '')), ''),
    p_vehicle_year, 'pending', false, p_birth_date,
    upper(p_cnh_category), p_cnh_category_a_since, p_cnh_expires_at,
    coalesce(p_cnh_ear, false), coalesce(p_specialized_course, false),
    coalesce(p_reflective_vest, false),
    coalesce(p_vehicle_rental_category, false), p_service_mode,
    null, null, 'incomplete',
    public.admin_driver_phone_verified_at(v_profile.id, p_phone)
  );
  perform public.audit_write(auth.uid(), 'driver_created_manual', 'drivers',
    v_profile.id, null,
    jsonb_build_object('reason', btrim(p_reason),
                       'service_mode', p_service_mode,
                       'status', 'pending'));
  return query select v_profile.id, 'pending'::text;
end;
$$;
revoke all on function public.admin_create_driver_manual(
  text, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text)
  from public, anon;
grant execute on function public.admin_create_driver_manual(
  text, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 5) Editar dados/veículo/requisitos com motivo
--    Mudança sensível em aprovado volta pending/offline e limpa a
--    conferência legal: aprovar de novo exige o checklist inteiro.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_update_driver_manual(
  uuid, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text);
create or replace function public.admin_update_driver_manual(
  p_driver_id uuid,
  p_full_name text, p_phone text, p_cpf text, p_cnh_number text,
  p_cnh_category text, p_cnh_category_a_since date,
  p_cnh_expires_at date, p_birth_date date, p_service_mode text,
  p_plate text, p_vehicle_model text, p_vehicle_color text,
  p_vehicle_year integer, p_cnh_ear boolean,
  p_specialized_course boolean, p_reflective_vest boolean,
  p_vehicle_rental_category boolean, p_reason text
) returns table (driver_id uuid, new_status text, sensitive_change boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_profile public.profiles%rowtype;
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_cnh text := regexp_replace(coalesce(p_cnh_number, ''), '\D', '', 'g');
  v_plate text := upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g'));
  v_sensitive boolean;
  v_status text;
  v_phone_verified timestamptz;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para editar motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para editar o cadastro';
  end if;
  perform public.admin_driver_validate_manual(
    p_full_name, p_phone, p_cpf, p_cnh_number, p_cnh_category,
    p_cnh_category_a_since, p_cnh_expires_at, p_birth_date,
    p_service_mode, p_plate, p_vehicle_model, p_vehicle_color,
    p_vehicle_year);
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if v_old.anonymized_at is not null then
    raise exception 'motorista anonimizado (LGPD) não pode ser editado';
  end if;
  if v_old.archived_at is not null then
    raise exception 'motorista arquivado: desarquive antes de editar';
  end if;
  select * into v_profile from public.profiles p where p.id = p_driver_id for update;
  if exists (select 1 from public.drivers d
              where d.cpf = v_cpf and d.id <> p_driver_id) then
    raise exception 'este CPF já está cadastrado em outra conta';
  end if;
  if exists (select 1 from public.drivers d
              where regexp_replace(coalesce(d.cnh_number, ''), '\D', '', 'g') = v_cnh
                and d.id <> p_driver_id) then
    raise exception 'esta CNH já está cadastrada em outra conta';
  end if;
  if exists (select 1 from public.drivers d
              where upper(regexp_replace(coalesce(d.plate, ''), '[^A-Za-z0-9]', '', 'g')) = v_plate
                and d.id <> p_driver_id) then
    raise exception 'esta placa já está cadastrada em outra conta';
  end if;

  -- Sensível = identidade, documento, veículo, requisito, modalidade
  -- ou telefone. Só nome não derruba aprovação.
  v_sensitive :=
    v_old.cpf is distinct from v_cpf
    or regexp_replace(coalesce(v_old.cnh_number, ''), '\D', '', 'g') is distinct from v_cnh
    or upper(coalesce(v_old.cnh_category, '')) is distinct from upper(p_cnh_category)
    or v_old.cnh_category_a_since is distinct from p_cnh_category_a_since
    or v_old.cnh_expires_at is distinct from p_cnh_expires_at
    or v_old.birth_date is distinct from p_birth_date
    or upper(regexp_replace(coalesce(v_old.plate, ''), '[^A-Za-z0-9]', '', 'g')) is distinct from v_plate
    or coalesce(v_old.vehicle_model, '') is distinct from coalesce(nullif(btrim(coalesce(p_vehicle_model, '')), ''), '')
    or coalesce(v_old.vehicle_color, '') is distinct from coalesce(nullif(btrim(coalesce(p_vehicle_color, '')), ''), '')
    or v_old.vehicle_year is distinct from p_vehicle_year
    or v_old.cnh_ear is distinct from coalesce(p_cnh_ear, false)
    or v_old.specialized_course_completed is distinct from coalesce(p_specialized_course, false)
    or v_old.reflective_vest is distinct from coalesce(p_reflective_vest, false)
    or v_old.vehicle_rental_category is distinct from coalesce(p_vehicle_rental_category, false)
    or coalesce(v_old.service_mode, 'entregador') is distinct from p_service_mode
    or regexp_replace(coalesce(v_profile.phone, ''), '\D', '', 'g')
       is distinct from regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');

  -- Telefone trocado perde a confirmação, salvo se o Auth já
  -- confirmou exatamente o número novo.
  v_phone_verified := public.admin_driver_phone_verified_at(p_driver_id, p_phone);
  if v_phone_verified is null
     and regexp_replace(coalesce(v_profile.phone, ''), '\D', '', 'g')
         = regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') then
    v_phone_verified := v_old.phone_verified_at;
  end if;

  v_status := case
    when v_old.status = 'approved' and v_sensitive then 'pending'
    else v_old.status::text end;

  perform set_config('motoja.admin_driver_rpc', '1', true);
  update public.profiles
     set full_name = btrim(p_full_name),
         phone = nullif(btrim(coalesce(p_phone, '')), '')
   where id = p_driver_id;

  update public.drivers
     set cpf = v_cpf, cnh_number = v_cnh, plate = v_plate,
         vehicle_model = nullif(btrim(coalesce(p_vehicle_model, '')), ''),
         vehicle_color = nullif(btrim(coalesce(p_vehicle_color, '')), ''),
         vehicle_year = p_vehicle_year,
         birth_date = p_birth_date,
         cnh_category = upper(p_cnh_category),
         cnh_category_a_since = p_cnh_category_a_since,
         cnh_expires_at = p_cnh_expires_at,
         cnh_ear = coalesce(p_cnh_ear, false),
         specialized_course_completed = coalesce(p_specialized_course, false),
         reflective_vest = coalesce(p_reflective_vest, false),
         vehicle_rental_category = coalesce(p_vehicle_rental_category, false),
         service_mode = p_service_mode,
         phone_verified_at = v_phone_verified,
         status = v_status::public.driver_status,
         is_online = case when v_status = 'approved' then is_online else false end,
         current_lat = case when v_status = 'approved' then current_lat else null end,
         current_lng = case when v_status = 'approved' then current_lng else null end,
         legal_requirements_checked_at = case
           when v_old.status = 'approved' and v_sensitive then null
           else legal_requirements_checked_at end,
         legal_requirements_checked_by = case
           when v_old.status = 'approved' and v_sensitive then null
           else legal_requirements_checked_by end,
         registration_state = case
           when v_old.status = 'approved' and v_sensitive then 'incomplete'
           else registration_state end,
         registration_completed_at = case
           when v_old.status = 'approved' and v_sensitive then null
           else registration_completed_at end,
         review_reason = case
           when v_old.status = 'approved' and v_sensitive
             then 'Cadastro alterado pelo admin — aguardando nova conferência.'
           else review_reason end
   where id = p_driver_id;

  if v_old.status = 'approved' and v_sensitive then
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = p_driver_id and status = 'offered';
  end if;
  if v_status = 'pending' then
    perform public.refresh_driver_registration_state(p_driver_id);
  end if;
  perform public.audit_write(auth.uid(), 'driver_updated_manual', 'drivers',
    p_driver_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', v_status, 'sensitive_change', v_sensitive,
                       'reason', btrim(p_reason)));
  return query select p_driver_id, v_status, v_sensitive;
end;
$$;
revoke all on function public.admin_update_driver_manual(
  uuid, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text)
  from public, anon;
grant execute on function public.admin_update_driver_manual(
  uuid, text, text, text, text, text, date, date, date, text, text,
  text, text, integer, boolean, boolean, boolean, boolean, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Substituir documento (upload já feito no bucket pela tela)
--    Área documentos/mexer: quem só tem motoristas/mexer NÃO troca
--    documento. Aprovado volta pending/offline até reconferir.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_replace_driver_document(uuid, text, text, text);
create or replace function public.admin_replace_driver_document(
  p_driver_id uuid, p_doc_type text, p_file_path text, p_reason text
) returns table (document_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_driver public.drivers%rowtype;
  v_id uuid;
begin
  if not public.admin_can('documentos', 'mexer') then
    raise exception 'sem permissão para substituir documento (documentos/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para substituir documento';
  end if;
  if coalesce(p_doc_type, '') not in
     ('photo', 'cnh', 'cpf', 'plate', 'course_certificate',
      'vehicle_document', 'inspection') then
    raise exception 'tipo de documento inválido';
  end if;
  select * into v_driver from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if v_driver.anonymized_at is not null then
    raise exception 'motorista anonimizado (LGPD) não recebe documento';
  end if;
  if p_file_path is null
     or split_part(p_file_path, '/', 1) <> p_driver_id::text
     or char_length(p_file_path) > 500
     or p_file_path like '%..%'
     or lower(p_file_path) !~ '\.(jpg|jpeg|png|webp|pdf)$' then
    raise exception 'caminho de documento inválido: use a pasta do motorista e JPG/PNG/WebP/PDF';
  end if;

  insert into public.driver_documents
    (driver_id, doc_type, file_path, status, reviewed_by, reviewed_at, notes)
  values (p_driver_id, p_doc_type::public.document_type, p_file_path,
          'pending', null, null, null)
  on conflict (driver_id, doc_type) do update
    set file_path = excluded.file_path, status = 'pending',
        reviewed_by = null, reviewed_at = null, notes = null
  returning id into v_id;

  if v_driver.status = 'approved' then
    update public.drivers
       set status = 'pending', is_online = false,
           current_lat = null, current_lng = null,
           legal_requirements_checked_at = null,
           legal_requirements_checked_by = null,
           registration_state = 'incomplete',
           registration_completed_at = null,
           review_reason = 'Documento substituído pelo admin — aguardando nova conferência.'
     where id = p_driver_id;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = p_driver_id and status = 'offered';
  end if;
  perform public.refresh_driver_registration_state(p_driver_id);
  perform public.audit_write(auth.uid(), 'driver_document_replaced_admin',
    'driver_documents', v_id, null,
    jsonb_build_object('driver_id', p_driver_id, 'doc_type', p_doc_type,
                       'reason', btrim(p_reason)));
  return query select v_id, 'pending'::text;
end;
$$;
revoke all on function public.admin_replace_driver_document(uuid, text, text, text)
  from public, anon;
grant execute on function public.admin_replace_driver_document(uuid, text, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 7) Suspender por prazo (p_until NULL = encerrar a suspensão)
-- ----------------------------------------------------------------------------
drop function if exists public.admin_suspend_driver_until(uuid, timestamptz, text);
create or replace function public.admin_suspend_driver_until(
  p_driver_id uuid, p_until timestamptz, p_reason text
) returns table (driver_id uuid, new_status text, suspended_until timestamptz)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_status text;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para suspender motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para suspender/encerrar suspensão';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if v_old.anonymized_at is not null then
    raise exception 'motorista anonimizado (LGPD) não pode ser suspenso/liberado';
  end if;

  if p_until is null then
    -- Encerrar: volta ao status de antes da suspensão (ou pending,
    -- para reconferência, se não houver registro).
    if v_old.suspended_until is null and v_old.status <> 'suspended' then
      raise exception 'motorista não está suspenso';
    end if;
    if v_old.archived_at is not null then
      raise exception 'motorista arquivado: desarquive antes de encerrar a suspensão';
    end if;
    v_status := coalesce(nullif(v_old.pre_suspension_status, 'suspended'), 'pending');
    update public.drivers
       set status = v_status::public.driver_status,
           suspended_until = null, suspension_reason = null,
           pre_suspension_status = null, is_online = false,
           current_lat = null, current_lng = null
     where id = p_driver_id;
    perform public.audit_write(auth.uid(), 'driver_suspension_lifted', 'drivers',
      p_driver_id,
      jsonb_build_object('suspended_until', v_old.suspended_until),
      jsonb_build_object('status', v_status, 'reason', btrim(p_reason)));
    return query select p_driver_id, v_status, null::timestamptz;
    return;
  end if;

  if p_until <= now() then
    raise exception 'o prazo da suspensão precisa ser no futuro (para encerrar, deixe o prazo vazio)';
  end if;
  if p_until > now() + interval '5 years' then
    raise exception 'prazo de suspensão implausível (máx. 5 anos): para bloqueio sem prazo use Bloquear';
  end if;
  if v_old.archived_at is not null then
    raise exception 'motorista arquivado já está fora de operação: desarquive antes de suspender';
  end if;
  update public.drivers
     set status = 'suspended', is_online = false,
         current_lat = null, current_lng = null,
         suspended_until = p_until,
         suspension_reason = btrim(p_reason),
         pre_suspension_status = case
           when v_old.status = 'suspended'
             then coalesce(v_old.pre_suspension_status, 'pending')
           else v_old.status::text end
   where id = p_driver_id;
  update public.dispatch_offers set status = 'expired', responded_at = now()
   where driver_id = p_driver_id and status = 'offered';
  perform public.audit_write(auth.uid(), 'driver_suspended_until', 'drivers',
    p_driver_id,
    jsonb_build_object('status', v_old.status::text,
                       'suspended_until', v_old.suspended_until),
    jsonb_build_object('status', 'suspended', 'suspended_until', p_until,
                       'reason', btrim(p_reason)));
  return query select p_driver_id, 'suspended'::text, p_until;
end;
$$;
revoke all on function public.admin_suspend_driver_until(uuid, timestamptz, text)
  from public, anon;
grant execute on function public.admin_suspend_driver_until(uuid, timestamptz, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 8) Nota / advertência interna
-- ----------------------------------------------------------------------------
drop function if exists public.admin_add_driver_note(uuid, text, text, text);
create or replace function public.admin_add_driver_note(
  p_driver_id uuid, p_kind text, p_body text, p_reason text default null
) returns table (note_id uuid, kind text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para anotar motorista (motoristas/mexer)';
  end if;
  if coalesce(p_kind, '') not in ('note', 'warning') then
    raise exception 'tipo inválido: nota ou advertência';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 3 and 2000 then
    raise exception 'escreva a nota/advertência (3 a 2000 caracteres)';
  end if;
  if p_kind = 'warning' and char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para advertência';
  end if;
  if not exists (select 1 from public.drivers d where d.id = p_driver_id) then
    raise exception 'motorista não encontrado';
  end if;
  insert into public.driver_admin_notes (driver_id, author_id, kind, body, reason)
  values (p_driver_id, auth.uid(), p_kind, btrim(p_body),
          nullif(btrim(coalesce(p_reason, '')), ''))
  returning id into v_id;
  perform public.audit_write(auth.uid(),
    case when p_kind = 'warning' then 'driver_warning_added'
         else 'driver_note_added' end,
    'driver_admin_notes', v_id, null,
    jsonb_build_object('driver_id', p_driver_id, 'kind', p_kind));
  return query select v_id, p_kind;
end;
$$;
revoke all on function public.admin_add_driver_note(uuid, text, text, text)
  from public, anon;
grant execute on function public.admin_add_driver_note(uuid, text, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 9) Forçar offline (não muda status; chamada ativa expira)
-- ----------------------------------------------------------------------------
drop function if exists public.admin_force_driver_offline(uuid, text);
create or replace function public.admin_force_driver_offline(
  p_driver_id uuid, p_reason text
) returns table (driver_id uuid, was_online boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_old public.drivers%rowtype;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para tirar motorista de online (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para forçar offline';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  update public.drivers
     set is_online = false, current_lat = null, current_lng = null
   where id = p_driver_id;
  update public.dispatch_offers set status = 'expired', responded_at = now()
   where driver_id = p_driver_id and status = 'offered';
  perform public.audit_write(auth.uid(), 'driver_forced_offline', 'drivers',
    p_driver_id,
    jsonb_build_object('is_online', v_old.is_online),
    jsonb_build_object('is_online', false, 'reason', btrim(p_reason)));
  return query select p_driver_id, coalesce(v_old.is_online, false);
end;
$$;
revoke all on function public.admin_force_driver_offline(uuid, text)
  from public, anon;
grant execute on function public.admin_force_driver_offline(uuid, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 10) Arquivar / desarquivar (não apaga; fora de operação)
-- ----------------------------------------------------------------------------
drop function if exists public.admin_archive_driver(uuid, boolean, text);
create or replace function public.admin_archive_driver(
  p_driver_id uuid, p_archive boolean, p_reason text
) returns table (driver_id uuid, archived boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_old public.drivers%rowtype;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para arquivar motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para arquivar/desarquivar';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if v_old.anonymized_at is not null and not coalesce(p_archive, false) then
    raise exception 'motorista anonimizado (LGPD) não pode ser desarquivado';
  end if;
  if coalesce(p_archive, false) then
    if v_old.archived_at is not null then
      raise exception 'motorista já está arquivado';
    end if;
    update public.drivers
       set archived_at = now(), archived_by = auth.uid(),
           archive_reason = btrim(p_reason),
           is_online = false, current_lat = null, current_lng = null
     where id = p_driver_id;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = p_driver_id and status = 'offered';
  else
    if v_old.archived_at is null then
      raise exception 'motorista não está arquivado';
    end if;
    -- Volta ao status que já tinha; se estava suspenso, continua
    -- suspenso até encerrar a suspensão/desbloquear.
    update public.drivers
       set archived_at = null, archived_by = null, archive_reason = null,
           is_online = false
     where id = p_driver_id;
  end if;
  perform public.audit_write(auth.uid(),
    case when coalesce(p_archive, false) then 'driver_archived'
         else 'driver_unarchived' end,
    'drivers', p_driver_id,
    jsonb_build_object('archived_at', v_old.archived_at),
    jsonb_build_object('archived', coalesce(p_archive, false),
                       'reason', btrim(p_reason)));
  return query select p_driver_id, coalesce(p_archive, false);
end;
$$;
revoke all on function public.admin_archive_driver(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_archive_driver(uuid, boolean, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 11) Anonimizar (LGPD) — irreversível pela tela
--     Apaga o que identifica (perfil, documentos registrados, dados
--     do cadastro, notas) e preserva o histórico operacional/
--     financeiro agregado (orders/rides/payments e totais), sem
--     nome/CPF/CNH/placa ligados. Conta desativada e offline.
--     LIMITE: arquivo no bucket driver-documents não é apagado por
--     SQL (a tela tenta remover os arquivos conhecidos depois, com
--     documentos/mexer) e o login no Supabase Auth continua existindo
--     desativado no perfil — remover no painel Auth se for o caso.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_anonymize_driver(uuid, text, text);
create or replace function public.admin_anonymize_driver(
  p_driver_id uuid, p_reason text, p_confirmation text
) returns table (driver_id uuid, anonymized boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_profile public.profiles%rowtype;
  v_hash text := lpad((abs(hashtext(p_driver_id::text)) % 100000000)::text, 8, '0');
  v_sets text;
  v_col record;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para anonimizar motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para anonimizar (LGPD)';
  end if;
  if coalesce(p_confirmation, '') <> 'ANONIMIZAR' then
    raise exception 'confirmação forte ausente: digite ANONIMIZAR';
  end if;
  if p_driver_id = auth.uid() then
    raise exception 'você não pode anonimizar a própria conta por aqui';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if v_old.anonymized_at is not null then
    raise exception 'motorista já está anonimizado';
  end if;
  select * into v_profile from public.profiles p where p.id = p_driver_id for update;
  if v_profile.role = 'admin' then
    raise exception 'conta de admin não é anonimizada por aqui: tire o poder de admin antes';
  end if;
  if exists (select 1 from public.orders o
              where o.driver_id = p_driver_id
                and o.status in ('accepted', 'preparing', 'picked_up', 'on_way'))
     or exists (select 1 from public.rides r
                 where r.driver_id = p_driver_id
                   and r.status in ('accepted', 'on_way', 'in_progress')) then
    raise exception 'motorista em entrega/corrida ativa: encerre a operação antes de anonimizar';
  end if;

  perform set_config('motoja.admin_driver_rpc', '1', true);
  update public.profiles
     set full_name = 'Motorista anonimizado',
         phone = null,
         email = 'anonimizado+' || p_driver_id::text || '@invalid.local',
         is_active = false,
         blocked_reason = 'Anonimizado (LGPD)',
         blocked_at = now(),
         anonymized_at = now(),
         anonymized_by = auth.uid()
   where id = p_driver_id;

  -- Colunas identificáveis: NULL onde a coluna aceita; onde é NOT
  -- NULL (schema antigo), placeholder sem dado real e único.
  v_sets := '';
  for v_col in
    select c.column_name, c.is_nullable
      from information_schema.columns c
     where c.table_schema = 'public' and c.table_name = 'drivers'
       and c.column_name in ('cpf', 'cnh_number', 'plate', 'birth_date',
                             'cnh_category', 'cnh_category_a_since',
                             'vehicle_model', 'vehicle_color', 'vehicle_year')
  loop
    v_sets := v_sets || ', ' || quote_ident(v_col.column_name) || ' = '
      || case
           when v_col.is_nullable = 'YES' then 'NULL'
           when v_col.column_name = 'cpf' then quote_literal('000' || v_hash)
           when v_col.column_name = 'cnh_number' then quote_literal('111' || v_hash)
           when v_col.column_name = 'plate' then quote_literal('AAA' || substr(v_hash, 1, 4))
           when v_col.column_name = 'birth_date' then quote_literal('1970-01-01') || '::date'
           when v_col.column_name = 'cnh_category' then quote_literal('A')
           when v_col.column_name = 'cnh_category_a_since' then quote_literal('2000-01-01') || '::date'
           when v_col.column_name = 'vehicle_year' then '2000'
           else 'NULL'
         end;
  end loop;
  execute 'update public.drivers set status = ''suspended'', '
    || 'is_online = false, current_lat = null, current_lng = null, '
    || 'registration_state = ''incomplete'', registration_completed_at = null, '
    || 'phone_verified_at = null, cnh_expires_at = null, '
    || 'legal_requirements_checked_at = null, legal_requirements_checked_by = null, '
    || 'suspended_until = null, suspension_reason = ''Anonimizado (LGPD)'', '
    || 'pre_suspension_status = null, review_reason = null, '
    || 'archived_at = coalesce(archived_at, now()), '
    || 'archived_by = coalesce(archived_by, $2), '
    || 'archive_reason = coalesce(archive_reason, ''Anonimizado (LGPD)''), '
    || 'anonymized_at = now(), anonymized_by = $2'
    || v_sets
    || ' where id = $1'
    using p_driver_id, auth.uid();

  -- Registro dos documentos some; o arquivo no bucket é removido
  -- pela tela (best-effort) ou manualmente no painel Storage.
  update public.driver_documents
     set file_path = 'anonimizado/' || id::text,
         status = 'rejected', reviewed_by = null,
         reviewed_at = now(), notes = null
   where driver_id = p_driver_id;
  update public.driver_admin_notes
     set body = '[anonimizado — LGPD]', reason = null
   where driver_id = p_driver_id;
  update public.dispatch_offers set status = 'expired', responded_at = now()
   where driver_id = p_driver_id and status = 'offered';

  perform public.audit_write(auth.uid(), 'driver_anonymized', 'drivers',
    p_driver_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('anonymized', true, 'reason', btrim(p_reason)));
  return query select p_driver_id, true;
end;
$$;
revoke all on function public.admin_anonymize_driver(uuid, text, text)
  from public, anon;
grant execute on function public.admin_anonymize_driver(uuid, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 12) Excluir só sem histórico (senão: arquivar ou anonimizar)
--     Apaga drivers + profiles somente se NENHUMA outra tabela
--     referenciar a conta/motorista. O login no Supabase Auth não é
--     apagado por SQL (remover no painel Auth se for o caso).
-- ----------------------------------------------------------------------------
drop function if exists public.admin_delete_driver_no_history(uuid, text, text);
create or replace function public.admin_delete_driver_no_history(
  p_driver_id uuid, p_reason text, p_confirmation text
) returns table (driver_id uuid, deleted boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.drivers%rowtype;
  v_profile public.profiles%rowtype;
  v_n bigint;
  v_ref record;
  v_blockers text := '';
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para excluir motorista (motoristas/mexer)';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'motivo obrigatório para excluir';
  end if;
  if coalesce(p_confirmation, '') <> 'EXCLUIR' then
    raise exception 'confirmação forte ausente: digite EXCLUIR';
  end if;
  if p_driver_id = auth.uid() then
    raise exception 'você não pode excluir a própria conta por aqui';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  select * into v_profile from public.profiles p where p.id = p_driver_id for update;
  if v_profile.role = 'admin' then
    raise exception 'conta de admin não é excluída por aqui: tire o poder de admin antes';
  end if;

  -- Histórico operacional/financeiro/documental barra a exclusão.
  if to_regclass('public.payments') is not null then
    execute 'select count(*) from public.payments where driver_id = $1'
      into v_n using p_driver_id;
    if v_n > 0 then v_blockers := v_blockers || ' pagamentos;'; end if;
  end if;
  select (select count(*) from public.orders o where o.driver_id = p_driver_id)
       + (select count(*) from public.rides r where r.driver_id = p_driver_id)
       + (select count(*) from public.dispatch_offers f where f.driver_id = p_driver_id)
       + (select count(*) from public.driver_documents dd where dd.driver_id = p_driver_id)
       + (select count(*) from public.driver_admin_notes n where n.driver_id = p_driver_id)
    into v_n;
  if v_n > 0 then
    v_blockers := v_blockers
      || ' entregas/corridas/chamadas/documentos/notas (' || v_n || ');';
  end if;

  -- Qualquer outra FK apontando para profiles/drivers com linha
  -- desta conta também barra (loja, chamado, favorito, push...).
  -- drivers.id -> profiles é a própria linha que vai sair.
  for v_ref in
    select c.conrelid::regclass::text as tbl, a.attname as col,
           c.confrelid::regclass::text as alvo
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f'
       and c.confrelid in ('public.profiles'::regclass, 'public.drivers'::regclass)
       and array_length(c.conkey, 1) = 1
       and c.conrelid::regclass::text not in
           ('drivers', 'public.drivers', 'dispatch_offers',
            'public.dispatch_offers', 'driver_documents',
            'public.driver_documents', 'driver_admin_notes',
            'public.driver_admin_notes')
  loop
    execute format('select count(*) from %s where %I = $1',
                   v_ref.tbl, v_ref.col)
      into v_n using p_driver_id;
    if v_n > 0 then
      v_blockers := v_blockers || ' ' || v_ref.tbl || ' (' || v_n || ');';
    end if;
  end loop;

  if v_blockers <> '' then
    raise exception 'não dá para excluir: existe histórico ligado a esta conta:% arquive ou anonimize (LGPD) em vez de excluir', v_blockers;
  end if;

  delete from public.drivers where id = p_driver_id;
  delete from public.profiles where id = p_driver_id;
  perform public.audit_write(auth.uid(), 'driver_deleted_no_history', 'drivers',
    p_driver_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('deleted', true, 'reason', btrim(p_reason)));
  return query select p_driver_id, true;
end;
$$;
revoke all on function public.admin_delete_driver_no_history(uuid, text, text)
  from public, anon;
grant execute on function public.admin_delete_driver_no_history(uuid, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 13) Aprovar/bloquear respeita suspensão/arquivo/anonimização/CNH
--     Base: migration-gestao-motoristas (checklist completo), com
--     admin_can('motoristas','mexer') e as travas do Pacote 1.
--     Bloquear (sem prazo) limpa a suspensão por prazo; desbloquear
--     (aprovar) durante o prazo é RECUSADO — encerre a suspensão
--     com motivo ou espere o prazo.
-- ----------------------------------------------------------------------------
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
  v_block text;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para alterar status de motorista (motoristas/mexer)';
  end if;
  if p_status not in ('approved', 'suspended', 'rejected', 'pending') then
    raise exception 'status de motorista inválido';
  end if;
  select * into v_old from public.drivers d where d.id = p_driver_id for update;
  if not found then raise exception 'motorista não encontrado'; end if;
  if p_status = 'approved' then
    v_block := public.driver_block_reason(p_driver_id);
    if v_block is not null then
      raise exception 'não dá para aprovar: %', v_block;
    end if;
    select string_agg(req, ', ') into v_missing from (
      select '21 anos' as req where v_old.birth_date is null
        or v_old.birth_date > (current_date - interval '21 years')
      union all select 'CNH categoria A' where upper(coalesce(v_old.cnh_category, '')) not in ('A', 'AB')
      union all select '2 anos de categoria A' where v_old.cnh_category_a_since is null
        or v_old.cnh_category_a_since > (current_date - interval '2 years')
      union all select 'cadastro completo (pronto pra conferir)'
        where coalesce(v_old.registration_state, 'incomplete') <> 'ready'
      union all select 'telefone confirmado por código SMS'
        where v_old.phone_verified_at is null
      union all select 'EAR na CNH' where not v_old.cnh_ear
      union all select 'curso especializado' where not v_old.specialized_course_completed
      union all select 'colete refletivo' where not v_old.reflective_vest
      union all select 'moto categoria aluguel' where not v_old.vehicle_rental_category
      union all select 'documento aprovado: ' || t.doc_type
        from (values ('photo'), ('cnh'), ('course_certificate'), ('vehicle_document')) as t(doc_type)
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
         legal_requirements_checked_by = case when p_status = 'approved' then auth.uid() else legal_requirements_checked_by end,
         suspended_until = case when p_status in ('approved', 'suspended') then null else suspended_until end,
         suspension_reason = case
           when p_status = 'approved' then null
           when p_status = 'suspended' then coalesce(suspension_reason, 'Bloqueado pelo admin (sem prazo)')
           else suspension_reason end,
         pre_suspension_status = case
           when p_status = 'approved' then null
           when p_status = 'suspended' and v_old.status <> 'suspended'
             then v_old.status::text
           else pre_suspension_status end
   where id = p_driver_id;
  if p_status <> 'approved' then
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where driver_id = p_driver_id and status = 'offered';
  end if;
  perform public.audit_write(auth.uid(), 'driver_' || p_status, 'drivers', p_driver_id,
    jsonb_build_object('status', v_old.status::text),
    jsonb_build_object('status', p_status));
  if p_status = 'approved'
     and to_regprocedure('public.dispatch_waiting_internal(integer)') is not null then
    perform public.dispatch_waiting_internal(20);
  end if;
  return query select p_driver_id, p_status;
end;
$$;
revoke all on function public.admin_set_driver_status(uuid, text) from public, anon;
grant execute on function public.admin_set_driver_status(uuid, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 14) Reatribuir na mão também respeita as travas do Pacote 1
--     Base: migration-gestao-admin, + driver_block_reason.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_reassign_driver(text, uuid, uuid);
create or replace function public.admin_reassign_driver(
  p_kind text, p_id uuid, p_driver_id uuid
) returns table (kind text, record_id uuid, driver_id uuid)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_driver public.drivers%rowtype;
  v_old_driver uuid;
  v_block text;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para reatribuir (entregas/mexer)';
  end if;
  select * into v_driver from public.drivers d where d.id = p_driver_id;
  if not found or v_driver.status <> 'approved' then
    raise exception 'motorista não encontrado ou não aprovado';
  end if;
  v_block := public.driver_block_reason(p_driver_id);
  if v_block is not null then
    raise exception 'não dá para reatribuir: %', v_block;
  end if;
  if p_kind = 'order' and coalesce(v_driver.service_mode, 'entregador')
       not in ('entregador', 'ambos') then
    raise exception 'motorista não faz entrega (modalidade)';
  end if;
  if p_kind = 'ride' then
    if coalesce(v_driver.service_mode, 'entregador') not in ('mototaxi', 'ambos') then
      raise exception 'motorista não faz mototáxi (modalidade)';
    end if;
    if to_regprocedure('public.mototaxi_authorized()') is not null
       and not public.mototaxi_authorized() then
      raise exception 'mototáxi aguarda autorização da Prefeitura';
    end if;
  end if;
  if exists (select 1 from public.orders o
              where o.driver_id = p_driver_id
                and o.status in ('accepted', 'preparing', 'picked_up', 'on_way')
                and o.id <> p_id)
     or exists (select 1 from public.rides r
                 where r.driver_id = p_driver_id
                   and r.status in ('accepted', 'on_way', 'in_progress')
                   and r.id <> p_id) then
    raise exception 'motorista já está em outra entrega/corrida';
  end if;
  if p_kind = 'order' then
    select o.driver_id into v_old_driver from public.orders o
     where o.id = p_id for update;
    if not found then raise exception 'entrega não encontrada'; end if;
    update public.orders
       set driver_id = p_driver_id, status = 'accepted',
           counter_offer_required = false,
           accepted_at = coalesce(accepted_at, now())
     where id = p_id and status not in ('delivered', 'cancelled', 'picked_up', 'on_way');
    if not found then raise exception 'entrega já coletada ou encerrada: não reatribui'; end if;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where order_id = p_id and status = 'offered';
  elsif p_kind = 'ride' then
    select r.driver_id into v_old_driver from public.rides r
     where r.id = p_id for update;
    if not found then raise exception 'corrida não encontrada'; end if;
    update public.rides
       set driver_id = p_driver_id, status = 'accepted',
           counter_offer_required = false,
           accepted_at = coalesce(accepted_at, now())
     where id = p_id and status not in ('completed', 'cancelled', 'in_progress');
    if not found then raise exception 'corrida já em andamento ou encerrada: não reatribui'; end if;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where ride_id = p_id and status = 'offered';
  else
    raise exception 'tipo inválido';
  end if;
  perform public.audit_write(auth.uid(), 'admin_reassigned_driver',
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    jsonb_build_object('driver_id', v_old_driver),
    jsonb_build_object('driver_id', p_driver_id));
  return query select p_kind, p_id, p_driver_id;
end;
$$;
revoke all on function public.admin_reassign_driver(text, uuid, uuid) from public, anon;
grant execute on function public.admin_reassign_driver(text, uuid, uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 15) Dispatch não chama suspenso/arquivado/anonimizado/CNH vencida
--     Patch cirúrgico na definição atual de dispatch_next_internal
--     (não reescreve o dispatch inteiro). Se o padrão não for
--     encontrado, avisa no log: o trigger de disponibilidade e as
--     travas de aprovar/reatribuir continuam valendo, mas confira
--     o dispatch manualmente antes de operar com motorista suspenso.
-- ----------------------------------------------------------------------------
do $$
declare
  v_oid oid := to_regprocedure('public.dispatch_next_internal(uuid,uuid)');
  v_def text;
  v_new text;
  v_old text := 'where d.status = ''approved'' and d.is_online = true';
  v_add text := 'where d.status = ''approved'' and d.is_online = true'
    || ' and d.archived_at is null and d.anonymized_at is null'
    || ' and (d.suspended_until is null or d.suspended_until <= now())'
    || ' and (d.cnh_expires_at is null or d.cnh_expires_at >= current_date)';
begin
  if v_oid is null then
    raise notice 'dispatch_next_internal ausente: dispatch não foi alterado (rode a migration de gestão de motoristas e depois esta de novo)';
    return;
  end if;
  v_def := pg_get_functiondef(v_oid);
  if position('d.archived_at is null' in v_def) > 0 then
    raise notice 'dispatch_next_internal já filtra arquivado/suspenso/CNH: nada a fazer';
    return;
  end if;
  if position(v_old in v_def) = 0 then
    raise notice 'ATENÇÃO: padrão do dispatch não encontrado; dispatch NÃO foi alterado. Confira dispatch_next_internal manualmente (suspenso/arquivado/CNH vencida).';
    return;
  end if;
  v_new := replace(v_def, v_old, v_add);
  execute v_new;
  raise notice 'dispatch_next_internal agora filtra arquivado/anonimizado/suspenso por prazo/CNH vencida';
end $$;

commit;

-- ============================================================================
-- VERIFICAÇÃO (rode depois, se quiser; nada aqui altera dado):
--
-- 1) Funções novas existem:
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and proname like 'admin_%driver%'
--    order by proname;
--   -- Esperado: admin_add_driver_note, admin_anonymize_driver,
--   -- admin_archive_driver, admin_create_driver_manual,
--   -- admin_delete_driver_no_history, admin_force_driver_offline,
--   -- admin_replace_driver_document, admin_set_driver_status,
--   -- admin_suspend_driver_until, admin_update_driver_manual.
--
-- 2) Dispatch filtrando (prosrc contém archived_at):
--   select proname, prosrc like '%archived_at is null%' as filtra
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and proname = 'dispatch_next_internal';
--
-- 3) CNH vencendo/vencida e suspensos agora:
--   select id, status, cnh_expires_at, suspended_until, archived_at
--     from public.drivers
--    where (cnh_expires_at is not null
--           and cnh_expires_at <= current_date + interval '30 days')
--       or (suspended_until is not null and suspended_until > now())
--       or archived_at is not null
--    order by cnh_expires_at nulls last;
--
-- 4) Como cada cargo, LOGADO NO APP/API como esse usuário (no SQL
--    Editor auth.uid() é NULL e admin_can volta false):
--   select public.admin_can('motoristas', 'mexer'),
--          public.admin_can('documentos', 'mexer');
