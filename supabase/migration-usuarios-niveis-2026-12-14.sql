-- MotoJá — Usuários e níveis com escalabilidade (2026-12-14)
-- RODAR MANUALMENTE no Supabase (SQL Editor) com o Tiago presente.
-- NÃO foi executada automaticamente.
--
-- O que muda no servidor:
-- 1) Admin TOTAL (quem já é admin hoje) cria admin LIMITADO por cargo:
--    operador, suporte, financeiro ou assistente com permissão
--    ver/mexer por aba (motoristas, entregas, financeiro, banners,
--    usuarios). Limitado NUNCA gerencia usuários/permissões.
-- 2) RPCs de gestão só para admin total: trocar nível/cargo,
--    bloquear/desbloquear com motivo, forçar logout, nota interna.
--    Toda ação grava em audit_log (histórico da ficha).
-- 3) Trigger de perfil: admin limitado não altera role, is_active
--    nem campos de permissão de ninguém (nem dele mesmo).
--
-- Honestidade: as policies antigas usam is_admin() (total OU
-- limitado) para leitura operacional; a trava fina por aba nas
-- tabelas de cada área é passo seguinte. O que esta migration
-- trava já: gestão de usuários, cargos, bloqueio, sessões, notas
-- e auditoria. Menu/tela já respeitam a permissão no front.

alter table public.profiles
  add column if not exists admin_level text
    check (admin_level in ('total', 'limitado')),
  add column if not exists admin_role text
    check (admin_role in ('operador', 'suporte', 'financeiro', 'assistente')),
  add column if not exists admin_permissions jsonb,
  add column if not exists blocked_reason text,
  add column if not exists blocked_at timestamptz,
  add column if not exists last_activity_at timestamptz;

-- Quem já é admin hoje é admin total.
update public.profiles
   set admin_level = 'total'
 where role = 'admin' and admin_level is null;

comment on column public.profiles.admin_level is
  'total = vê/mexe em tudo e cria admin; limitado = cargo com permissão por aba. NULL fora do admin.';
comment on column public.profiles.admin_permissions is
  'JSON {motoristas,entregas,financeiro,banners,usuarios: nenhum|ver|mexer}. usuarios é sempre nenhum para limitado.';

create or replace function public.is_admin_total()
returns boolean
language sql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role = 'admin' and p.is_active = true
       and coalesce(p.admin_level, 'total') = 'total'
  );
$$;
revoke all on function public.is_admin_total() from public;
grant execute on function public.is_admin_total() to anon, authenticated;

create or replace function public.admin_can(p_area text, p_acao text default 'ver')
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare
  v_profile public.profiles%rowtype;
  v_nivel text;
begin
  if auth.uid() is null then return false; end if;
  select * into v_profile from public.profiles
   where id = auth.uid() and role = 'admin' and is_active = true;
  if not found then return false; end if;
  if coalesce(v_profile.admin_level, 'total') = 'total' then return true; end if;
  if p_area = 'usuarios' then return false; end if;
  v_nivel := coalesce(v_profile.admin_permissions ->> p_area, 'nenhum');
  if p_acao = 'mexer' then return v_nivel = 'mexer'; end if;
  return v_nivel in ('ver', 'mexer');
end;
$$;
revoke all on function public.admin_can(text, text) from public;
grant execute on function public.admin_can(text, text) to anon, authenticated;

-- Auditoria de gestão (histórico da ficha).
create or replace function public.admin_audit(
  p_action text, p_record uuid, p_old jsonb, p_new jsonb)
returns void
language sql
security definer
set search_path = public, extensions, pg_temp
as $$
  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (auth.uid(), p_action, 'profiles', p_record, p_old, p_new);
$$;
revoke all on function public.admin_audit(text, uuid, jsonb, jsonb)
  from public, anon, authenticated;

-- Trigger: limitado não mexe em poder de ninguém.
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

-- Nota interna (a pessoa não vê; só admin total lê/escreve).
create table if not exists public.admin_user_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  note text not null check (char_length(btrim(note)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists idx_admin_user_notes_user
  on public.admin_user_notes (user_id, created_at desc);
alter table public.admin_user_notes enable row level security;
drop policy if exists admin_user_notes_total_select on public.admin_user_notes;
create policy admin_user_notes_total_select on public.admin_user_notes
  for select to authenticated using (public.is_admin_total());
drop policy if exists admin_user_notes_total_insert on public.admin_user_notes;
create policy admin_user_notes_total_insert on public.admin_user_notes
  for insert to authenticated
  with check (public.is_admin_total() and author_id = auth.uid());
-- Sem policy de update/delete: nota não se edita nem apaga pela tela.

create or replace function public.admin_add_user_note(p_user_id uuid, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid;
begin
  if not public.is_admin_total() then
    raise exception 'nota interna só para admin total';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) = 0 then
    raise exception 'escreva a nota';
  end if;
  insert into public.admin_user_notes (user_id, author_id, note)
  values (p_user_id, auth.uid(), btrim(p_note))
  returning id into v_id;
  perform public.admin_audit('nota_interna', p_user_id, null,
    jsonb_build_object('nota_id', v_id));
  return v_id;
end;
$$;
revoke all on function public.admin_add_user_note(uuid, text) from public, anon;
grant execute on function public.admin_add_user_note(uuid, text) to authenticated;

-- Trocar nível/cargo/permissões (só admin total).
create or replace function public.admin_set_user_access(
  p_user_id uuid, p_role text, p_admin_level text default null,
  p_admin_role text default null, p_permissions jsonb default null)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.profiles%rowtype;
  v_perms jsonb;
  v_totais integer;
begin
  if not public.is_admin_total() then
    raise exception 'gestão de usuários só para admin total';
  end if;
  if p_role not in ('customer', 'driver', 'store_owner', 'admin') then
    raise exception 'nível inválido: %', p_role;
  end if;
  select * into v_old from public.profiles where id = p_user_id for update;
  if not found then raise exception 'usuário não encontrado'; end if;

  if p_role = 'admin' then
    if coalesce(p_admin_level, 'total') not in ('total', 'limitado') then
      raise exception 'admin_level inválido';
    end if;
    if p_admin_level = 'limitado' then
      if coalesce(p_admin_role, '') not in
         ('operador', 'suporte', 'financeiro', 'assistente') then
        raise exception 'cargo de admin limitado inválido';
      end if;
      v_perms := coalesce(p_permissions, '{}'::jsonb)
        || '{"usuarios":"nenhum"}'::jsonb;
    else
      v_perms := null;
    end if;
  end if;

  -- Nunca ficar sem admin total ativo, nem se rebaixar.
  if v_old.role = 'admin' and coalesce(v_old.admin_level, 'total') = 'total'
     and v_old.is_active
     and not (p_role = 'admin' and coalesce(p_admin_level, 'total') = 'total') then
    if p_user_id = auth.uid() then
      raise exception 'você não pode rebaixar o próprio usuário';
    end if;
    select count(*) into v_totais from public.profiles
     where role = 'admin' and coalesce(admin_level, 'total') = 'total'
       and is_active = true;
    if v_totais <= 1 then
      raise exception 'não dá pra ficar sem nenhum admin total';
    end if;
  end if;

  update public.profiles
     set role = p_role::public.user_role,
         admin_level = case when p_role = 'admin'
                            then coalesce(p_admin_level, 'total') end,
         admin_role = case when p_role = 'admin' and p_admin_level = 'limitado'
                           then p_admin_role end,
         admin_permissions = case when p_role = 'admin' and p_admin_level = 'limitado'
                                  then v_perms end
   where id = p_user_id;

  perform public.admin_audit('nivel_cargo', p_user_id,
    jsonb_build_object('role', v_old.role, 'admin_level', v_old.admin_level,
                       'admin_role', v_old.admin_role),
    jsonb_build_object('role', p_role, 'admin_level', p_admin_level,
                       'admin_role', p_admin_role, 'permissoes', v_perms));
end;
$$;
revoke all on function public.admin_set_user_access(uuid, text, text, text, jsonb)
  from public, anon;
grant execute on function public.admin_set_user_access(uuid, text, text, text, jsonb)
  to authenticated;

-- Bloquear/desbloquear com motivo (só admin total).
create or replace function public.admin_set_user_blocked(
  p_user_id uuid, p_blocked boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old public.profiles%rowtype;
  v_totais integer;
begin
  if not public.is_admin_total() then
    raise exception 'bloqueio só para admin total';
  end if;
  if p_blocked and char_length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'escreva o motivo do bloqueio';
  end if;
  if p_blocked and p_user_id = auth.uid() then
    raise exception 'você não pode bloquear a si mesmo';
  end if;
  select * into v_old from public.profiles where id = p_user_id for update;
  if not found then raise exception 'usuário não encontrado'; end if;
  if p_blocked and v_old.role = 'admin'
     and coalesce(v_old.admin_level, 'total') = 'total' and v_old.is_active then
    select count(*) into v_totais from public.profiles
     where role = 'admin' and coalesce(admin_level, 'total') = 'total'
       and is_active = true;
    if v_totais <= 1 then
      raise exception 'não dá pra bloquear o último admin total';
    end if;
  end if;
  update public.profiles
     set is_active = not p_blocked,
         blocked_reason = case when p_blocked then btrim(p_reason) end,
         blocked_at = case when p_blocked then now() end
   where id = p_user_id;
  if p_blocked then
    delete from auth.refresh_tokens where user_id = p_user_id::text;
    delete from auth.sessions where user_id = p_user_id;
  end if;
  perform public.admin_audit(
    case when p_blocked then 'bloqueio' else 'desbloqueio' end, p_user_id,
    jsonb_build_object('is_active', v_old.is_active),
    jsonb_build_object('is_active', not p_blocked, 'motivo', p_reason));
end;
$$;
revoke all on function public.admin_set_user_blocked(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_set_user_blocked(uuid, boolean, text)
  to authenticated;

-- Forçar logout: derruba sessões e refresh tokens (só admin total).
create or replace function public.admin_force_logout(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_n integer;
begin
  if not public.is_admin_total() then
    raise exception 'forçar logout só para admin total';
  end if;
  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics v_n = row_count;
  perform public.admin_audit('forcar_logout', p_user_id, null,
    jsonb_build_object('sessoes_derrubadas', v_n));
  return v_n;
end;
$$;
revoke all on function public.admin_force_logout(uuid) from public, anon;
grant execute on function public.admin_force_logout(uuid) to authenticated;
