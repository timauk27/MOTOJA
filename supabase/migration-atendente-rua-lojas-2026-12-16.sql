-- MotoJá — Atendente de rua (2026-12-16)
-- Clicar num pré-cadastro da Receita abre ficha editável no admin:
-- dados conferidos na rua ficam em colunas field_* (a reimportação da
-- base pública não apaga a conferência), salvar NÃO ativa nada e
-- reivindicar cria loja pending/inativa aguardando aprovação.
-- Permissão: admin_can('motoristas','mexer') — operador/atendente
-- limitado com lojas/mexer trabalha; financeiro, preço e usuários
-- continuam fora do teto dele (admin_can). Ninguém é contatado.
begin;

do $$ begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'falta admin_can: rode migration-admin-permissoes-mfa antes';
  end if;
  if to_regclass('public.store_pre_registrations') is null then
    raise exception 'falta store_pre_registrations: rode migration-pre-cadastro-lojas-receita antes';
  end if;
end $$;

alter table public.store_pre_registrations
  add column if not exists field_trade_name text,
  add column if not exists field_legal_name text,
  add column if not exists field_address text,
  add column if not exists field_district text,
  add column if not exists field_cep text,
  add column if not exists field_city text,
  add column if not exists field_state text,
  add column if not exists reference_point text,
  add column if not exists responsible_name text,
  add column if not exists responsible_phone text,
  add column if not exists agreed_payment_method text,
  add column if not exists field_notes text,
  add column if not exists google_business_url text,
  add column if not exists google_business_id text,
  add column if not exists google_business_status text not null default 'pendente',
  add column if not exists google_business_consent boolean not null default false,
  add column if not exists google_business_consent_at timestamptz,
  add column if not exists field_updated_by uuid references public.profiles (id) on delete set null,
  add column if not exists field_updated_at timestamptz;

alter table public.stores
  add column if not exists agreed_payment_method text,
  add column if not exists google_business_url text,
  add column if not exists google_business_id text,
  add column if not exists google_business_status text not null default 'pendente',
  add column if not exists google_business_consent boolean not null default false,
  add column if not exists google_business_consent_at timestamptz;

do $$ begin
  alter table public.store_pre_registrations
    add constraint store_pre_reg_payment_check
    check (agreed_payment_method is null
      or agreed_payment_method in ('pix', 'card', 'combinado'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.stores
    add constraint stores_payment_check
    check (agreed_payment_method is null
      or agreed_payment_method in ('pix', 'card', 'combinado'));
exception when duplicate_object then null; end $$;

comment on column public.store_pre_registrations.agreed_payment_method is
  'Forma de pagamento combinada na rua (pix/card/combinado). Registro operacional; cobrança real depende do gateway.';
do $$ begin
  alter table public.store_pre_registrations add constraint store_pre_reg_google_status_check
    check (google_business_status in ('pendente','conectado','sem_perfil','recusou'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.stores add constraint stores_google_status_check
    check (google_business_status in ('pendente','conectado','sem_perfil','recusou'));
exception when duplicate_object then null; end $$;
comment on column public.store_pre_registrations.google_business_status is
  'Google opt-in: pergunta sim/nao, nao obrigatorio. pendente=sem resposta/aguardando, conectado=sim+link+consentimento, sem_perfil, recusou=nao. Nunca pedir senha Google.';
comment on column public.store_pre_registrations.responsible_phone is
  'Telefone do responsável informado presencialmente pelo lojista ao atendente. Não vem da base da Receita.';

-- Salvar conferência de rua: não ativa, não reivindica, não contata.
create or replace function public.admin_update_store_pre_registration_field(
  p_id uuid, p_trade_name text default null, p_legal_name text default null,
  p_address text default null, p_district text default null,
  p_cep text default null, p_city text default null, p_state text default null,
  p_reference_point text default null, p_responsible_name text default null,
  p_responsible_phone text default null, p_payment_method text default null,
  p_notes text default null,
  p_google_url text default null, p_google_id text default null,
  p_google_status text default 'pendente', p_google_consent boolean default false
) returns table (pre_registration_id uuid, claim_status text)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_old public.store_pre_registrations%rowtype; v_phone text;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para editar pré-cadastro (motoristas/mexer)';
  end if;
  select * into v_old from public.store_pre_registrations where id = p_id for update;
  if not found then raise exception 'pré-cadastro não encontrado'; end if;
  if v_old.claim_status = 'claimed' then
    raise exception 'pré-cadastro já reivindicado: edite pela loja';
  end if;
  if coalesce(p_payment_method, 'combinado') not in ('pix', 'card', 'combinado') then
    raise exception 'forma de pagamento inválida';
  end if;
  if coalesce(p_google_status, 'pendente') not in ('pendente','conectado','sem_perfil','recusou') then
    raise exception 'status do Google Empresa inválido';
  end if;
  if coalesce(p_google_status,'pendente') = 'conectado'
     and (not coalesce(p_google_consent,false)
          or nullif(btrim(coalesce(p_google_url,'')),'') is null) then
    raise exception 'Google só ativa com sim + link + consentimento do dono';
  end if;
  if nullif(btrim(coalesce(p_google_url,'')),'') is not null
     and btrim(p_google_url) !~* '^https://(www\.)?(google\.[a-z.]+|maps\.app\.goo\.gl|g\.page|business\.google\.com)/' then
    raise exception 'link do Google Empresa inválido (use o link do perfil/maps)';
  end if;
  v_phone := nullif(regexp_replace(coalesce(p_responsible_phone, ''), '\D', '', 'g'), '');
  if v_phone is not null and length(v_phone) not in (10, 11) then
    raise exception 'telefone do responsável inválido (DDD + número)';
  end if;
  if char_length(coalesce(p_trade_name,'')) > 120
     or char_length(coalesce(p_legal_name,'')) > 160
     or char_length(coalesce(p_address,'')) > 200
     or char_length(coalesce(p_reference_point,'')) > 160
     or char_length(coalesce(p_responsible_name,'')) > 120
     or char_length(coalesce(p_notes,'')) > 500 then
    raise exception 'campo longo demais';
  end if;
  update public.store_pre_registrations set
    field_trade_name = nullif(btrim(coalesce(p_trade_name,'')), ''),
    field_legal_name = nullif(btrim(coalesce(p_legal_name,'')), ''),
    field_address = nullif(btrim(coalesce(p_address,'')), ''),
    field_district = nullif(btrim(coalesce(p_district,'')), ''),
    field_cep = nullif(regexp_replace(coalesce(p_cep,''), '\D', '', 'g'), ''),
    field_city = nullif(btrim(coalesce(p_city,'')), ''),
    field_state = nullif(upper(btrim(coalesce(p_state,''))), ''),
    reference_point = nullif(btrim(coalesce(p_reference_point,'')), ''),
    responsible_name = nullif(btrim(coalesce(p_responsible_name,'')), ''),
    responsible_phone = v_phone,
    agreed_payment_method = coalesce(nullif(btrim(coalesce(p_payment_method,'')), ''), 'combinado'),
    field_notes = nullif(btrim(coalesce(p_notes,'')), ''),
    google_business_url = case
      when coalesce(p_google_status,'pendente') in ('recusou','sem_perfil') then null
      when coalesce(p_google_status,'pendente') = 'pendente'
           and not coalesce(p_google_consent,false) then null
      else nullif(btrim(coalesce(p_google_url,'')), '') end,
    google_business_id = case
      when coalesce(p_google_status,'pendente') in ('recusou','sem_perfil') then null
      when coalesce(p_google_status,'pendente') = 'pendente'
           and not coalesce(p_google_consent,false) then null
      else nullif(btrim(coalesce(p_google_id,'')), '') end,
    google_business_status = coalesce(nullif(btrim(coalesce(p_google_status,'')), ''), 'pendente'),
    google_business_consent = case
      when coalesce(p_google_status,'pendente') in ('recusou','sem_perfil') then false
      else coalesce(p_google_consent, false) end,
    google_business_consent_at = case
      when coalesce(p_google_status,'pendente') in ('recusou','sem_perfil') then null
      when coalesce(p_google_consent,false)
      then coalesce(google_business_consent_at, now()) else null end,
    field_updated_by = auth.uid(), field_updated_at = now(), updated_at = now()
  where id = p_id;
  perform public.audit_write(auth.uid(), 'store_pre_registration_field_updated',
    'store_pre_registrations', p_id,
    jsonb_build_object('cnpj', v_old.cnpj,
      'reference_point', v_old.reference_point,
      'responsible_name', v_old.responsible_name,
      'agreed_payment_method', v_old.agreed_payment_method),
    jsonb_build_object('cnpj', v_old.cnpj,
      'reference_point', nullif(btrim(coalesce(p_reference_point,'')), ''),
      'responsible_name', nullif(btrim(coalesce(p_responsible_name,'')), ''),
      'responsible_phone_last4', right(coalesce(v_phone,''), 4),
      'agreed_payment_method', coalesce(nullif(btrim(coalesce(p_payment_method,'')), ''), 'combinado'),
      'google_business_status', coalesce(p_google_status,'pendente'),
      'google_business_consent', coalesce(p_google_consent,false),
      'ativou', false));
  return query select p_id, v_old.claim_status;
end;
$$;
revoke all on function public.admin_update_store_pre_registration_field(
  uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,boolean)
  from public, anon;
grant execute on function public.admin_update_store_pre_registration_field(
  uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,boolean)
  to authenticated;

-- Reivindicar na rua: cria loja PENDING e INATIVA (nunca aprovada),
-- ligada ao pré-cadastro, com referência/responsável/pagamento.
-- Dono provisório é o atendente até o lojista ter conta própria.
create or replace function public.admin_claim_store_pre_registration_field(
  p_id uuid
) returns table (store_id uuid, approval_status text)
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_pre public.store_pre_registrations%rowtype; v_store uuid;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para reivindicar pré-cadastro (motoristas/mexer)';
  end if;
  select * into v_pre from public.store_pre_registrations where id = p_id for update;
  if not found then raise exception 'pré-cadastro não encontrado'; end if;
  if v_pre.claim_status = 'claimed' or v_pre.claimed_store_id is not null then
    raise exception 'pré-cadastro já reivindicado';
  end if;
  if coalesce(v_pre.reference_point,'') = ''
     or coalesce(v_pre.responsible_name,'') = ''
     or coalesce(v_pre.responsible_phone,'') = '' then
    raise exception 'complete referência, responsável e telefone antes de reivindicar';
  end if;
  insert into public.stores
    (owner_id, name, segment, address, phone, cnpj, is_open, is_active,
     approval_status, reference_point, responsible_name, responsible_phone,
     agreed_payment_method, google_business_url, google_business_id,
     google_business_status, google_business_consent, google_business_consent_at,
     pre_registration_id, receita_checked_at)
  values
    (auth.uid(),
     coalesce(v_pre.field_trade_name, v_pre.trade_name, v_pre.field_legal_name, v_pre.legal_name, v_pre.cnpj),
     coalesce(v_pre.segment, 'other')::store_segment,
     coalesce(v_pre.field_address, v_pre.address),
     v_pre.responsible_phone, v_pre.cnpj, false, false,
     'pending', v_pre.reference_point, v_pre.responsible_name,
     v_pre.responsible_phone,
     coalesce(v_pre.agreed_payment_method, 'combinado'),
     case when v_pre.google_business_status = 'conectado'
               and coalesce(v_pre.google_business_consent,false)
          then v_pre.google_business_url else null end,
     case when v_pre.google_business_status = 'conectado'
               and coalesce(v_pre.google_business_consent,false)
          then v_pre.google_business_id else null end,
     coalesce(v_pre.google_business_status,'pendente'),
     case when v_pre.google_business_status in ('recusou','sem_perfil') then false
          else coalesce(v_pre.google_business_consent,false) end,
     case when v_pre.google_business_status in ('recusou','sem_perfil') then null
          else v_pre.google_business_consent_at end,
     v_pre.id, now())
  returning id into v_store;
  update public.store_pre_registrations set
    claim_status = 'claimed', claimed_store_id = v_store,
    claimed_by = auth.uid(), claimed_at = now(), updated_at = now()
  where id = p_id;
  perform public.audit_write(auth.uid(), 'store_pre_registration_claimed_field',
    'store_pre_registrations', p_id, null,
    jsonb_build_object('cnpj', v_pre.cnpj, 'store_id', v_store,
      'approval_status', 'pending', 'is_active', false));
  return query select v_store, 'pending'::text;
end;
$$;
revoke all on function public.admin_claim_store_pre_registration_field(uuid)
  from public, anon;
grant execute on function public.admin_claim_store_pre_registration_field(uuid)
  to authenticated;

-- Histórico da ficha (auditoria), só quem pode ver cadastro.
create or replace function public.admin_store_pre_registration_history(p_id uuid)
returns table (action text, actor_name text, created_at timestamptz, details jsonb)
language sql security definer
set search_path = public, extensions, pg_temp stable
as $$
  select a.action, p.full_name, a.created_at, a.new_data
    from public.audit_log a
    left join public.profiles p on p.id = a.actor_id
   where a.table_name = 'store_pre_registrations' and a.record_id = p_id
     and public.admin_can('motoristas', 'ver')
   order by a.created_at desc limit 50;
$$;
revoke all on function public.admin_store_pre_registration_history(uuid)
  from public, anon;
grant execute on function public.admin_store_pre_registration_history(uuid)
  to authenticated;

commit;
-- Verificação: select claim_status, count(*) from public.store_pre_registrations group by 1;
