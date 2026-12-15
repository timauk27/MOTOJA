-- MotoJá — Permissões de admin por área + MFA (TOTP) opcional
-- Data: 2026-12-14
-- RODAR MANUALMENTE no Supabase (SQL Editor), arquivo inteiro de uma
-- vez, com o Tiago presente. NÃO foi executada automaticamente.
-- Roteiro e ordem segura do MFA: docs/admin-permissoes-mfa.md
--
-- O QUE MUDA
-- 1) As policies e funções admin deixam de usar public.is_admin()
--    (que liberava QUALQUER admin, total ou limitado, em tudo) e
--    passam a usar public.admin_can(area, acao), com área =
--    motoristas | documentos | entregas | financeiro | banners |
--    usuarios | precos | auditoria | suporte e acao = ver | mexer.
-- 2) PADRÃO SEGURO (inverte o desenho anterior): admin_level NULL,
--    vazio ou inválido = LIMITADO sem permissão nenhuma. Só é total
--    quem tiver admin_level = 'total' EXPLICITAMENTE. Não há
--    backfill promovendo ninguém: admin sem nível vira 'limitado'
--    (normalizado abaixo) e continua sem acesso até o admin total
--    dar cargo/permissão pela tela de usuários.
--    Trava anti-lockout: se não existir NENHUM admin ativo com
--    admin_level = 'total' explícito, esta migration ABORTA sem
--    aplicar nada (transação). Promova o Tiago antes, à mão, no
--    SQL Editor (comando no doc), conferindo o e-mail.
-- 3) Teto por cargo, além do JSON admin_permissions (vale o MENOR
--    dos dois; JSON não fura o teto):
--      operador   motoristas/entregas mexer (+ documentos, derivado
--                 de motoristas); sem financeiro, banners, preço,
--                 usuários, auditoria.
--      suporte    motoristas/entregas só ver; chamados (suporte)
--                 mexer; SEM financeiro, documentos, preço,
--                 usuários, auditoria, banners.
--      financeiro financeiro mexer, entregas só ver, preço só ver
--                 (derivado de financeiro); sem motoristas,
--                 documentos, banners, usuários, auditoria.
--      assistente motoristas/entregas/banners conforme o JSON;
--                 SEM financeiro, documentos, preço, usuários,
--                 auditoria (mesmo se o JSON disser o contrário).
--      sem cargo / cargo desconhecido: nada.
--    usuarios, auditoria e precos/mexer: SÓ admin total, sempre.
--    profiles (e-mail/telefone de todo mundo): só o próprio ou
--    admin total. Limitado não lista perfis.
-- 4) MFA: public.mfa_ok() lê o claim "aal" do JWT (aal2 = passou
--    pelo segundo fator). A EXIGÊNCIA nasce DESATIVADA:
--    public.admin_security_config.admin_mfa_required = false.
--    is_admin_total()/admin_can()/is_admin() só exigem aal2 quando
--    a flag estiver true. Ligar a flag é passo manual posterior,
--    depois de o Tiago cadastrar o TOTP e testar (ver doc) —
--    ligar antes tranca todos os admins fora do painel.
--
-- PRÉ-REQUISITOS (nesta ordem, já rodados no painel):
--   schema-v2.sql, migration-dispatch.sql,
--   migration-p0-auditoria.sql, migration-subdominios-publico.sql,
--   migration-gestao-motoristas-2026-12-14.sql,
--   migration-seguranca-2026-12-14.sql,
--   migration-usuarios-niveis-2026-12-14.sql
-- Se faltar tabela/função dessas, o pré-voo abaixo aborta nomeando
-- o que falta. Se alguma migration antiga for RE-rodada depois
-- desta, ela reintroduz is_admin(): rode esta de novo por último.
--
-- Idempotente onde dá: rodar de novo não promove ninguém, não
-- apaga permissão e NÃO desliga a flag de MFA se ela já estiver
-- ligada (insert ... on conflict do nothing).

begin;
set local lock_timeout = '5s';

-- ----------------------------------------------------------------------------
-- 0) Colunas de nível/cargo (se a migration de usuários não criou)
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists admin_level text,
  add column if not exists admin_role text,
  add column if not exists admin_permissions jsonb,
  add column if not exists blocked_reason text,
  add column if not exists blocked_at timestamptz;

-- Checks só se ainda não existirem; NOT VALID para dado antigo
-- fora do padrão não travar a migration (ele é tratado como
-- limitado/sem cargo pelas funções, que é o lado seguro).
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'profiles_admin_level_check'
                    and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles
      add constraint profiles_admin_level_check
      check (admin_level is null or admin_level in ('total', 'limitado'))
      not valid;
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'profiles_admin_role_check'
                    and conrelid = 'public.profiles'::regclass) then
    alter table public.profiles
      add constraint profiles_admin_role_check
      check (admin_role is null or admin_role in
             ('operador', 'suporte', 'financeiro', 'assistente'))
      not valid;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Configuração de segurança do admin (flag do MFA, nasce desligada)
-- ----------------------------------------------------------------------------
create table if not exists public.admin_security_config (
  id integer primary key default 1,
  admin_mfa_required boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null,
  constraint admin_security_config_singleton check (id = 1)
);
comment on table public.admin_security_config is
  'Configuração de segurança do admin (linha única id=1). admin_mfa_required=false: MFA não é exigido. Só vira true manualmente, depois de o admin total cadastrar TOTP e testar aal2 (docs/admin-permissoes-mfa.md). Sem policy: só SQL Editor/service_role e as funções security definer leem.';
-- on conflict do nothing: re-rodar a migration nunca desliga o MFA.
insert into public.admin_security_config (id, admin_mfa_required)
values (1, false)
on conflict (id) do nothing;
alter table public.admin_security_config enable row level security;
revoke all on public.admin_security_config from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2) MFA: leitura do aal e a trava (só morde com a flag ligada)
-- ----------------------------------------------------------------------------
-- aal1 = só senha/login; aal2 = segundo fator (TOTP) confirmado
-- nesta sessão. Sem JWT (SQL Editor, service_role) retorna false.
create or replace function public.mfa_ok()
returns boolean
language sql
stable
set search_path = public, extensions, pg_temp
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;
comment on function public.mfa_ok() is
  'true se a sessão atual passou pelo segundo fator (claim aal=aal2 no JWT). Não diz se o MFA é exigido; quem decide é admin_mfa_required().';
revoke all on function public.mfa_ok() from public;
grant execute on function public.mfa_ok() to anon, authenticated;

create or replace function public.admin_mfa_required()
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare v_required boolean;
begin
  select c.admin_mfa_required into v_required
    from public.admin_security_config c where c.id = 1;
  return coalesce(v_required, false);
end;
$$;
comment on function public.admin_mfa_required() is
  'true se a exigência de MFA para admin está ligada (admin_security_config). Nasce false; ligar só depois do TOTP cadastrado e testado.';
revoke all on function public.admin_mfa_required() from public, anon;
grant execute on function public.admin_mfa_required() to authenticated;

-- Trava interna: passa se o MFA não é exigido OU se a sessão é aal2.
create or replace function public.mfa_gate_ok()
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
begin
  return not public.admin_mfa_required() or public.mfa_ok();
end;
$$;
revoke all on function public.mfa_gate_ok() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 3) Pré-voo: sem admin total EXPLÍCITO, aborta sem aplicar nada.
--    Também exige as migrations anteriores (tabelas/funções reais).
-- ----------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(x, ', ') into v_missing
    from (values
      ('public.dispatch_offers'),
      ('public.admin_user_notes'),
      ('public.home_banners'),
      ('public.pricing_config'),
      ('public.audit_log'),
      ('public.payments')
    ) as t(x)
   where to_regclass(x) is null;
  if v_missing is not null then
    raise exception 'faltam tabelas das migrations anteriores: %. Rode schema-v2/dispatch/p0/usuarios-niveis antes (ver cabeçalho).', v_missing;
  end if;

  select string_agg(x, ', ') into v_missing
    from (values
      ('public.admin_audit(text,uuid,jsonb,jsonb)'),
      ('public.dispatch_next(uuid,uuid)'),
      ('public.cancel_order(uuid)'),
      ('public.cancel_ride(uuid)'),
      ('public.admin_release_counter_offer(text,uuid)'),
      ('public.admin_review_driver_document(uuid,text,text)'),
      ('public.admin_set_driver_status(uuid,text)'),
      ('public.admin_review_driver_registration(uuid,text,text)'),
      ('public.guard_driver_update()')
    ) as t(x)
   where to_regprocedure(x) is null;
  if v_missing is not null then
    raise exception 'faltam funções das migrations anteriores: %. Rode dispatch/p0/gestao-motoristas/usuarios-niveis antes (ver cabeçalho).', v_missing;
  end if;

  if not exists (
    select 1 from public.profiles p
     where p.role = 'admin' and p.is_active = true
       and p.admin_level = 'total'
  ) then
    raise exception 'nenhum admin ativo com admin_level=''total'' explícito: abortando para não trancar o painel. Confira quem é admin (select id, email, admin_level from public.profiles where role=''admin''), promova o Tiago à mão no SQL Editor e rode de novo. Ver docs/admin-permissoes-mfa.md.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 4) Normalização segura (sem promover ninguém)
--    Admin sem nível -> 'limitado' explícito (a tela também passa a
--    enxergar limitado; o banco já trataria NULL como limitado).
--    Quem já é 'total' explícito continua total — é o único
--    "backfill", e ele não muda nada.
-- ----------------------------------------------------------------------------
update public.profiles
   set admin_level = 'limitado'
 where role = 'admin'
   and (admin_level is null or btrim(admin_level) = '');

-- JSON de limitado nunca carrega usuarios; suporte/assistente
-- nunca carregam financeiro (o teto em admin_can já barraria,
-- isto só evita a tela mostrar aba que o banco vai negar).
update public.profiles
   set admin_permissions =
         coalesce(admin_permissions, '{}'::jsonb)
         || '{"usuarios":"nenhum"}'::jsonb
         || case when admin_role in ('suporte', 'assistente')
                 then '{"financeiro":"nenhum"}'::jsonb
                 else '{}'::jsonb end
 where role = 'admin' and admin_level = 'limitado';

comment on column public.profiles.admin_level is
  'total = tudo + gerencia usuários (só com este valor explícito); limitado = cargo com permissão por área. NULL/vazio/inválido é tratado como limitado SEM permissão (padrão seguro).';
comment on column public.profiles.admin_permissions is
  'JSON {motoristas,entregas,financeiro,banners,usuarios: nenhum|ver|mexer} do admin limitado. Vale o menor entre JSON e teto do cargo (admin_can). usuarios é sempre nenhum para limitado; documentos/preço derivam de motoristas/financeiro conforme o cargo.';

-- ----------------------------------------------------------------------------
-- 5) Quem pode o quê: is_admin_total() e admin_can(area, acao)
-- ----------------------------------------------------------------------------
create or replace function public.is_admin_total()
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then return false; end if;
  -- MFA só é exigido com a flag ligada (nasce desligada).
  if not public.mfa_gate_ok() then return false; end if;
  return exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role = 'admin' and p.is_active = true
       and p.admin_level = 'total'   -- explícito; NULL NÃO é total
  );
end;
$$;
comment on function public.is_admin_total() is
  'Admin total explícito (admin_level=''total''), ativo, e com aal2 se o MFA estiver exigido. NULL/vazio nunca é total.';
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
  v_area text := lower(btrim(coalesce(p_area, '')));
  v_req integer;          -- 1 = ver, 2 = mexer
  v_json integer := 0;    -- nível vindo do JSON (0 nenhum, 1 ver, 2 mexer)
  v_teto integer := 0;    -- teto do cargo para a área
begin
  -- Apelidos aceitos para a mesma área.
  v_area := case v_area
    when 'preco' then 'precos'
    when 'pricing' then 'precos'
    when 'pricing_config' then 'precos'
    when 'audit' then 'auditoria'
    when 'audit_log' then 'auditoria'
    else v_area end;
  if v_area not in ('motoristas', 'documentos', 'entregas',
                    'financeiro', 'banners', 'usuarios',
                    'precos', 'auditoria', 'suporte') then
    return false;  -- área desconhecida: nega até para total (erro de digitação não libera)
  end if;
  v_req := case lower(btrim(coalesce(p_acao, 'ver')))
             when 'ver' then 1
             when 'mexer' then 2
             else 0 end;
  if v_req = 0 or auth.uid() is null then return false; end if;
  if not public.mfa_gate_ok() then return false; end if;

  select * into v_profile from public.profiles
   where id = auth.uid() and role = 'admin' and is_active = true;
  if not found then return false; end if;

  -- Total explícito pode tudo (respeitado o MFA acima).
  if v_profile.admin_level = 'total' then return true; end if;

  -- Daqui para baixo: limitado (inclui NULL/vazio/inválido).
  -- Usuários e auditoria são só do total, sem exceção de cargo/JSON.
  if v_area in ('usuarios', 'auditoria') then return false; end if;

  -- Nível do JSON para uma chave (valor inválido = nenhum).
  -- (expressão repetida via case nas áreas derivadas abaixo)
  v_json := case coalesce(v_profile.admin_permissions ->> v_area, 'nenhum')
              when 'ver' then 1
              when 'mexer' then 2
              else 0 end;

  if v_area = 'precos' then
    -- Preço: mexer só total (acima). Ver a configuração inativa,
    -- só cargo financeiro com financeiro ver/mexer no JSON.
    -- (A configuração ATIVA continua legível por qualquer logado,
    -- como já era: é o preço público da corrida/entrega.)
    return v_req = 1
       and v_profile.admin_role = 'financeiro'
       and (case coalesce(v_profile.admin_permissions ->> 'financeiro', 'nenhum')
              when 'ver' then 1 when 'mexer' then 2 else 0 end) >= 1;
  end if;

  if v_area = 'documentos' then
    -- Documentos do motorista (tabela + bucket driver-documents):
    -- só operador, no nível que ele tiver em motoristas.
    -- Suporte e assistente NUNCA, mesmo com motoristas=mexer.
    return v_profile.admin_role = 'operador'
       and (case coalesce(v_profile.admin_permissions ->> 'motoristas', 'nenhum')
              when 'ver' then 1 when 'mexer' then 2 else 0 end) >= v_req;
  end if;

  if v_area = 'suporte' then
    -- Chamados: cargo suporte mexe; os demais seguem o nível de
    -- entregas (com o teto do cargo aplicado logo abaixo via
    -- v_json/v_teto de entregas).
    if v_profile.admin_role = 'suporte' then return true; end if;
    v_json := case coalesce(v_profile.admin_permissions ->> 'entregas', 'nenhum')
                when 'ver' then 1 when 'mexer' then 2 else 0 end;
    v_area := 'entregas';  -- cai no teto de entregas abaixo
  end if;

  -- Teto por cargo (JSON não fura): motoristas/entregas/financeiro/banners.
  v_teto := case v_profile.admin_role
    when 'operador' then
      case v_area when 'motoristas' then 2 when 'entregas' then 2 else 0 end
    when 'suporte' then
      case v_area when 'motoristas' then 1 when 'entregas' then 1 else 0 end
    when 'financeiro' then
      case v_area when 'financeiro' then 2 when 'entregas' then 1 else 0 end
    when 'assistente' then
      case v_area when 'motoristas' then 2 when 'entregas' then 2
                  when 'banners' then 2 else 0 end
    else 0 end;  -- sem cargo/desconhecido: nada

  return least(v_json, v_teto) >= v_req;
end;
$$;
comment on function public.admin_can(text, text) is
  'Permissão por área (motoristas|documentos|entregas|financeiro|banners|usuarios|precos|auditoria|suporte) e ação (ver|mexer). Total explícito pode tudo; limitado vale o menor entre admin_permissions e teto do cargo; suporte/assistente sem financeiro/documentos/preço; usuarios/auditoria/precos-mexer só total. Com MFA exigido, pede aal2.';
revoke all on function public.admin_can(text, text) from public;
grant execute on function public.admin_can(text, text) to anon, authenticated;

-- is_admin() continua existindo SÓ para compatibilidade de tela
-- ("esta conta é admin?"). NÃO autoriza nada sozinha: policy e
-- função nova usam admin_can()/is_admin_total(). Se algum código
-- antigo ainda chamar is_admin() para liberar dado, ele libera
-- qualquer admin limitado — por isso as policies/funções abaixo
-- foram todas trocadas e o doc manda conferir o resíduo.
create or replace function public.is_admin()
returns boolean
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then return false; end if;
  if not public.mfa_gate_ok() then return false; end if;
  return exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.role = 'admin' and p.is_active = true
  );
end;
$$;
comment on function public.is_admin() is
  'COMPATIBILIDADE DE TELA apenas: conta é admin (total ou limitado) e passou no MFA se exigido. Não usar para autorizar dado — usar admin_can(area, acao) ou is_admin_total().';
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6) Guards de perfil/loja e gestão de usuários com o padrão seguro
-- ----------------------------------------------------------------------------
-- Limitado (e qualquer não-total) não altera poder de ninguém.
-- auth.uid() NULL = SQL Editor/service_role: passa (é o dono).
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

-- Loja: dono, menu e ativa/inativa só mudam por admin total
-- (não há área própria de lojistas; operador/assistente não mexem).
create or replace function public.guard_store_update()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null or public.is_admin_total() then
    return new;
  end if;
  if new.owner_id is distinct from old.owner_id
     or new.menu_enabled is distinct from old.menu_enabled
     or new.is_active is distinct from old.is_active then
    raise exception 'dono, menu_enabled e is_active da loja só mudam por admin total';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_store_update() from public, anon, authenticated;
drop trigger if exists trg_stores_guard on public.stores;
create trigger trg_stores_guard
  before update on public.stores
  for each row execute function public.guard_store_update();

-- Trocar nível/cargo/permissões (só admin total). Diferenças para
-- a versão da migration de usuários: admin_level passa a ser
-- OBRIGATÓRIO e explícito para virar admin (NULL não vira total),
-- a contagem de totais só conta 'total' explícito e o JSON de
-- suporte/assistente nasce sem financeiro.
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
    if p_admin_level is null or p_admin_level not in ('total', 'limitado') then
      raise exception 'informe admin_level explicitamente: total ou limitado (vazio nunca vira total)';
    end if;
    if p_admin_level = 'limitado' then
      if coalesce(p_admin_role, '') not in
         ('operador', 'suporte', 'financeiro', 'assistente') then
        raise exception 'cargo de admin limitado inválido';
      end if;
      v_perms := coalesce(p_permissions, '{}'::jsonb)
        || '{"usuarios":"nenhum"}'::jsonb
        || case when p_admin_role in ('suporte', 'assistente')
                then '{"financeiro":"nenhum"}'::jsonb
                else '{}'::jsonb end;
    else
      v_perms := null;
    end if;
  end if;

  -- Nunca ficar sem admin total ativo, nem se rebaixar.
  if v_old.role = 'admin' and v_old.admin_level = 'total'
     and v_old.is_active
     and not (p_role = 'admin' and p_admin_level = 'total') then
    if p_user_id = auth.uid() then
      raise exception 'você não pode rebaixar o próprio usuário';
    end if;
    select count(*) into v_totais from public.profiles
     where role = 'admin' and admin_level = 'total'
       and is_active = true;
    if v_totais <= 1 then
      raise exception 'não dá pra ficar sem nenhum admin total';
    end if;
  end if;

  update public.profiles
     set role = p_role::public.user_role,
         admin_level = case when p_role = 'admin' then p_admin_level end,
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

-- ----------------------------------------------------------------------------
-- 7) Policies por área (mesmos nomes de antes, sem duplicar)
--    (select public.admin_can(...)) = avaliado uma vez por consulta.
-- ----------------------------------------------------------------------------

-- profiles: e-mail/telefone de todos só para admin total; cada um
-- lê/edita o próprio. Limitado NÃO lista perfis (nem suporte,
-- nem assistente) — a ficha de usuário é área do total.
drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = auth.uid() or (select public.is_admin_total()));
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (id = auth.uid() and role <> 'admin');
drop policy if exists profiles_update_own_or_admin on public.profiles;
create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (id = auth.uid() or (select public.is_admin_total()))
  with check (id = auth.uid() or (select public.is_admin_total()));

-- customers: endereço padrão é dado pessoal; só o próprio ou total.
drop policy if exists customers_select_own_or_admin on public.customers;
create policy customers_select_own_or_admin on public.customers
  for select to authenticated
  using (id = auth.uid() or (select public.is_admin_total()));
drop policy if exists customers_insert_own on public.customers;
create policy customers_insert_own on public.customers
  for insert to authenticated with check (id = auth.uid());
drop policy if exists customers_update_own_or_admin on public.customers;
create policy customers_update_own_or_admin on public.customers
  for update to authenticated
  using (id = auth.uid() or (select public.is_admin_total()))
  with check (id = auth.uid() or (select public.is_admin_total()));

-- drivers: próprio ou quem tem motoristas/ver. ATENÇÃO (risco
-- conhecido, ver doc): a linha inclui cpf, cnh_number, birth_date
-- e localização; RLS é por linha, não por coluna — quem tem
-- motoristas/ver lê essas colunas pela API mesmo se a tela esconde.
drop policy if exists drivers_select_own_approved_or_admin on public.drivers;
drop policy if exists drivers_select_own_or_admin on public.drivers;
create policy drivers_select_own_or_admin on public.drivers
  for select to authenticated
  using (id = auth.uid() or (select public.admin_can('motoristas', 'ver')));

-- driver_documents: dono ou documentos/ver (total ou operador).
-- Suporte/assistente/financeiro não leem documento nenhum.
drop policy if exists driver_documents_select_owner_or_admin on public.driver_documents;
create policy driver_documents_select_owner_or_admin on public.driver_documents
  for select to authenticated
  using (
    (select public.admin_can('documentos', 'ver'))
    or exists (select 1 from public.drivers d
                where d.id = driver_documents.driver_id and d.id = auth.uid())
  );

-- Escrita direta do cliente nas tabelas operacionais continua
-- proibida (desenho da migration P0): só RPC security definer.
-- Repetido aqui para nenhuma policy antiga com is_admin() voltar.
drop policy if exists drivers_insert_own on public.drivers;
drop policy if exists drivers_update_own_or_admin on public.drivers;
drop policy if exists driver_documents_insert_owner on public.driver_documents;
drop policy if exists driver_documents_update_owner_or_admin on public.driver_documents;
drop policy if exists orders_insert_customer on public.orders;
drop policy if exists orders_update_parties_or_admin on public.orders;
drop policy if exists rides_insert_customer on public.rides;
drop policy if exists rides_update_parties_or_admin on public.rides;
drop policy if exists deliveries_insert_driver_or_admin on public.deliveries;
drop policy if exists deliveries_update_driver_or_admin on public.deliveries;
revoke insert, update, delete on
  public.drivers, public.driver_documents,
  public.orders, public.rides, public.deliveries
  from authenticated;
revoke all on
  public.drivers, public.driver_documents,
  public.orders, public.rides, public.deliveries
  from public, anon;
grant select on
  public.drivers, public.driver_documents,
  public.orders, public.rides, public.deliveries
  to authenticated;

-- Bucket privado driver-documents: dono (primeira pasta = uid) ou
-- documentos na ação correspondente. URL assinada de documento
-- exige select aqui, então suporte/assistente nem assinam.
drop policy if exists driver_documents_storage_select on storage.objects;
create policy driver_documents_storage_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or (select public.admin_can('documentos', 'ver')))
  );
drop policy if exists driver_documents_storage_insert on storage.objects;
create policy driver_documents_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or (select public.admin_can('documentos', 'mexer')))
  );
drop policy if exists driver_documents_storage_update on storage.objects;
create policy driver_documents_storage_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or (select public.admin_can('documentos', 'mexer')))
  )
  with check (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or (select public.admin_can('documentos', 'mexer')))
  );
drop policy if exists driver_documents_storage_delete on storage.objects;
create policy driver_documents_storage_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'driver-documents'
    and ((storage.foldername(name))[1] = auth.uid()::text
         or (select public.admin_can('documentos', 'mexer')))
  );

-- stores/products: leitura operacional de quem tem entregas/ver
-- (além do dono e da vitrine pública ativa); escrita de admin só
-- total (sem área própria de lojistas nesta etapa).
drop policy if exists stores_select_public_active_or_owner_or_admin on public.stores;
create policy stores_select_public_active_or_owner_or_admin on public.stores
  for select to authenticated
  using (
    owner_id = auth.uid()
    or (select public.admin_can('entregas', 'ver'))
    or (is_active = true and menu_enabled = true)
  );
drop policy if exists stores_insert_owner on public.stores;
create policy stores_insert_owner on public.stores
  for insert to authenticated
  with check (
    owner_id = auth.uid()
    and (menu_enabled = false or (select public.is_admin_total()))
  );
drop policy if exists stores_update_owner_or_admin on public.stores;
create policy stores_update_owner_or_admin on public.stores
  for update to authenticated
  using (owner_id = auth.uid() or (select public.is_admin_total()))
  with check (owner_id = auth.uid() or (select public.is_admin_total()));

drop policy if exists products_select_available_or_owner_or_admin on public.products;
create policy products_select_available_or_owner_or_admin on public.products
  for select to authenticated
  using (
    (select public.admin_can('entregas', 'ver'))
    or exists (select 1 from public.stores s
                where s.id = products.store_id and s.owner_id = auth.uid())
    or (is_available = true
        and exists (select 1 from public.stores s
                     where s.id = products.store_id
                       and s.is_active = true and s.menu_enabled = true))
  );
drop policy if exists products_insert_store_owner on public.products;
create policy products_insert_store_owner on public.products
  for insert to authenticated
  with check (
    (select public.is_admin_total())
    or exists (select 1 from public.stores s
                where s.id = products.store_id and s.owner_id = auth.uid())
  );
drop policy if exists products_update_store_owner_or_admin on public.products;
create policy products_update_store_owner_or_admin on public.products
  for update to authenticated
  using (
    (select public.is_admin_total())
    or exists (select 1 from public.stores s
                where s.id = products.store_id and s.owner_id = auth.uid())
  )
  with check (
    (select public.is_admin_total())
    or exists (select 1 from public.stores s
                where s.id = products.store_id and s.owner_id = auth.uid())
  );
drop policy if exists products_delete_store_owner_or_admin on public.products;
create policy products_delete_store_owner_or_admin on public.products
  for delete to authenticated
  using (
    (select public.is_admin_total())
    or exists (select 1 from public.stores s
                where s.id = products.store_id and s.owner_id = auth.uid())
  );

-- orders/rides/deliveries/dispatch_offers: partes ou entregas/ver.
-- ATENÇÃO: a linha do pedido/corrida traz guest_phone e valores;
-- quem tem entregas/ver lê telefone do guest e preço do pedido
-- pela API (financeiro aqui é a tabela payments). Ver doc.
drop policy if exists orders_select_parties_or_admin on public.orders;
create policy orders_select_parties_or_admin on public.orders
  for select to authenticated
  using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or (select public.admin_can('entregas', 'ver'))
    or exists (select 1 from public.stores st
                where st.id = orders.store_id and st.owner_id = auth.uid())
  );
drop policy if exists rides_select_parties_or_admin on public.rides;
create policy rides_select_parties_or_admin on public.rides
  for select to authenticated
  using (
    customer_id = auth.uid()
    or driver_id = auth.uid()
    or (select public.admin_can('entregas', 'ver'))
  );
drop policy if exists deliveries_select_parties_or_admin on public.deliveries;
create policy deliveries_select_parties_or_admin on public.deliveries
  for select to authenticated
  using (
    driver_id = auth.uid()
    or (select public.admin_can('entregas', 'ver'))
    or exists (select 1 from public.orders o
                where o.id = deliveries.order_id and o.customer_id = auth.uid())
  );
drop policy if exists dispatch_offers_select_own_or_admin on public.dispatch_offers;
create policy dispatch_offers_select_own_or_admin on public.dispatch_offers
  for select to authenticated
  using (driver_id = auth.uid()
         or (select public.admin_can('entregas', 'ver')));

-- payments: pagador/motorista ou financeiro/ver. Escrita continua
-- só do servidor (service_role/webhook): nenhuma policy de escrita.
drop policy if exists payments_select_parties_or_admin on public.payments;
create policy payments_select_parties_or_admin on public.payments
  for select to authenticated
  using (
    payer_id = auth.uid()
    or driver_id = auth.uid()
    or (select public.admin_can('financeiro', 'ver'))
  );
drop policy if exists payments_update_admin on public.payments;
revoke insert, update, delete on public.payments from authenticated;

-- pricing_config: ativa é preço público para logado; inativa só
-- precos/ver (total ou financeiro); mexer só total.
drop policy if exists pricing_select_active_or_admin on public.pricing_config;
create policy pricing_select_active_or_admin on public.pricing_config
  for select to authenticated
  using (is_active = true or (select public.admin_can('precos', 'ver')));
drop policy if exists pricing_admin_all on public.pricing_config;
drop policy if exists pricing_insert_total on public.pricing_config;
create policy pricing_insert_total on public.pricing_config
  for insert to authenticated
  with check ((select public.admin_can('precos', 'mexer')));
drop policy if exists pricing_update_total on public.pricing_config;
create policy pricing_update_total on public.pricing_config
  for update to authenticated
  using ((select public.admin_can('precos', 'mexer')))
  with check ((select public.admin_can('precos', 'mexer')));
drop policy if exists pricing_delete_total on public.pricing_config;
create policy pricing_delete_total on public.pricing_config
  for delete to authenticated
  using ((select public.admin_can('precos', 'mexer')));

-- support_tickets: dono ou área suporte (cargo suporte mexe;
-- demais cargos seguem entregas). Admin pode abrir em nome de
-- alguém só com suporte/mexer.
drop policy if exists support_select_owner_or_admin on public.support_tickets;
create policy support_select_owner_or_admin on public.support_tickets
  for select to authenticated
  using (user_id = auth.uid() or (select public.admin_can('suporte', 'ver')));
drop policy if exists support_insert_owner on public.support_tickets;
create policy support_insert_owner on public.support_tickets
  for insert to authenticated
  with check (user_id = auth.uid()
              or (select public.admin_can('suporte', 'mexer')));
drop policy if exists support_update_owner_or_admin on public.support_tickets;
create policy support_update_owner_or_admin on public.support_tickets
  for update to authenticated
  using (user_id = auth.uid() or (select public.admin_can('suporte', 'mexer')))
  with check (user_id = auth.uid() or (select public.admin_can('suporte', 'mexer')));

-- audit_log: só admin total lê; escrita só servidor (como já era).
drop policy if exists audit_select_admin on public.audit_log;
create policy audit_select_admin on public.audit_log
  for select to authenticated
  using ((select public.admin_can('auditoria', 'ver')));
revoke insert, update, delete on public.audit_log from authenticated;

-- home_banners: ativo é público; inativo banners/ver; mexer
-- banners/mexer (total ou assistente com a permissão no JSON).
drop policy if exists home_banners_select_active_or_admin on public.home_banners;
create policy home_banners_select_active_or_admin on public.home_banners
  for select to anon, authenticated
  using (active = true or (select public.admin_can('banners', 'ver')));
drop policy if exists home_banners_insert_admin on public.home_banners;
create policy home_banners_insert_admin on public.home_banners
  for insert to authenticated
  with check ((select public.admin_can('banners', 'mexer')));
drop policy if exists home_banners_update_admin on public.home_banners;
create policy home_banners_update_admin on public.home_banners
  for update to authenticated
  using ((select public.admin_can('banners', 'mexer')))
  with check ((select public.admin_can('banners', 'mexer')));
drop policy if exists home_banners_delete_admin on public.home_banners;
create policy home_banners_delete_admin on public.home_banners
  for delete to authenticated
  using ((select public.admin_can('banners', 'mexer')));

-- admin_user_notes: nota interna continua só do admin total.
drop policy if exists admin_user_notes_total_select on public.admin_user_notes;
create policy admin_user_notes_total_select on public.admin_user_notes
  for select to authenticated using ((select public.is_admin_total()));
drop policy if exists admin_user_notes_total_insert on public.admin_user_notes;
create policy admin_user_notes_total_insert on public.admin_user_notes
  for insert to authenticated
  with check ((select public.is_admin_total()) and author_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 8) Funções admin existentes: troca is_admin() por admin_can(...)
--    sem reescrever o corpo (lê a definição atual do banco, troca
--    só a chamada e recria). Assim a versão que estiver no painel
--    — P0, gestão de motoristas etc. — não regride. Rodar de novo
--    não acha mais is_admin() e não muda nada.
--    admin_set_user_blocked/admin_force_logout/admin_add_user_note
--    já chamam is_admin_total(): ganham o padrão seguro + MFA pela
--    nova definição; aqui só sai o coalesce(...,'total') antigo.
-- ----------------------------------------------------------------------------
do $$
declare
  r record;
  v_oid oid;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      -- função, trecho antigo, trecho novo
      ('public.dispatch_next(uuid,uuid)',
       'public.is_admin()', 'public.admin_can(''entregas'', ''mexer'')'),
      ('public.cancel_order(uuid)',
       'public.is_admin()', 'public.admin_can(''entregas'', ''mexer'')'),
      ('public.cancel_ride(uuid)',
       'public.is_admin()', 'public.admin_can(''entregas'', ''mexer'')'),
      ('public.admin_release_counter_offer(text,uuid)',
       'public.is_admin()', 'public.admin_can(''entregas'', ''mexer'')'),
      ('public.admin_review_driver_document(uuid,text,text)',
       'public.is_admin()', 'public.admin_can(''documentos'', ''mexer'')'),
      ('public.admin_set_driver_status(uuid,text)',
       'public.is_admin()', 'public.admin_can(''documentos'', ''mexer'')'),
      ('public.admin_review_driver_registration(uuid,text,text)',
       'public.is_admin()', 'public.admin_can(''documentos'', ''mexer'')'),
      ('public.guard_driver_update()',
       'public.is_admin()', 'public.admin_can(''motoristas'', ''mexer'')'),
      -- guard antigo de pedido/corrida: a P0 o removeu; se ainda
      -- existir no painel, ele também passa a exigir entregas/mexer.
      ('public.guard_order_ride_update()',
       'public.is_admin()', 'public.admin_can(''entregas'', ''mexer'')'),
      ('public.admin_set_user_blocked(uuid,boolean,text)',
       'coalesce(v_old.admin_level, ''total'') = ''total''',
       'v_old.admin_level = ''total'''),
      ('public.admin_set_user_blocked(uuid,boolean,text)',
       'coalesce(admin_level, ''total'') = ''total''',
       'admin_level = ''total''')
    ) as t(sig, old_txt, new_txt)
  loop
    v_oid := to_regprocedure(r.sig);
    if v_oid is null then
      raise notice 'função ausente, pulando: % (se ela for criada depois por migration antiga, rode esta migration de novo por último)', r.sig;
      continue;
    end if;
    v_def := pg_get_functiondef(v_oid);
    v_new := replace(v_def, r.old_txt, r.new_txt);
    -- chamada sem schema, se houver, depois da qualificada
    if r.old_txt = 'public.is_admin()' then
      v_new := replace(v_new, ' is_admin()',
                       ' ' || r.new_txt);
    end if;
    if v_new = v_def then
      raise notice 'nada para trocar em % (já migrada ou padrão diferente: confira manualmente)', r.sig;
    else
      execute v_new;
      raise notice 'permissão trocada em %: % -> %', r.sig, r.old_txt, r.new_txt;
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 9) Estado final esperado (aviso no log do SQL Editor)
-- ----------------------------------------------------------------------------
do $$
declare v_required boolean;
begin
  select admin_mfa_required into v_required
    from public.admin_security_config where id = 1;
  raise notice 'admin_mfa_required = % (false = MFA ainda NÃO exigido; ligar só depois do TOTP testado — docs/admin-permissoes-mfa.md)', v_required;
end $$;

commit;

-- ============================================================================
-- VERIFICAÇÃO (rode depois, se quiser; nada aqui altera dado):
--
-- 1) Quem é total/limitado de verdade:
--   select email, role, admin_level, admin_role, admin_permissions, is_active
--     from public.profiles where role = 'admin' order by email;
--   -- Esperado: Tiago (e só quem for total de propósito) com
--   -- admin_level='total'; ninguém com NULL.
--
-- 2) Flag do MFA (esperado false até o passo manual do doc):
--   select * from public.admin_security_config;
--
-- 3) Resíduo de is_admin() autorizando dado (esperado: nenhuma
--    policy; nas funções, só a própria definição de is_admin):
--   select schemaname, tablename, policyname, qual, with_check
--     from pg_policies
--    where coalesce(qual, '') like '%is_admin()%'
--       or coalesce(with_check, '') like '%is_admin()%';
--   select p.proname
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.prosrc like '%is_admin()%'
--      and p.proname <> 'is_admin';
--
-- 4) Como cada cargo, LOGADO NO APP/API como esse usuário (no SQL
--    Editor auth.uid() é NULL e tudo volta false):
--   select public.is_admin_total(),
--          public.admin_can('motoristas', 'ver'),
--          public.admin_can('documentos', 'ver'),
--          public.admin_can('entregas', 'mexer'),
--          public.admin_can('financeiro', 'ver'),
--          public.admin_can('banners', 'mexer'),
--          public.admin_can('usuarios', 'ver'),
--          public.admin_can('precos', 'mexer'),
--          public.mfa_ok(), public.admin_mfa_required();
--   -- Suporte/assistente: financeiro/documentos/precos/usuarios
--   -- sempre false. Total: tudo true (com MFA ligado, só em aal2).
-- ============================================================================
