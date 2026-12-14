-- MotoJá — Gestão de Motoristas: barreira do cadastro (2026-12-14)
-- RODAR MANUALMENTE no Supabase (SQL Editor) com o Tiago presente.
-- NÃO foi executada automaticamente. Pré-requisito: rodar antes
-- migration-subdominios-publico.sql (coluna service_mode).
--
-- O que muda no servidor:
-- 1) Cadastro nasce 'incomplete'; só vira 'ready' (pronto pra conferir,
--    acende o alerta do admin) com telefone confirmado por código SMS,
--    requisitos declarados e os 4 documentos obrigatórios enviados
--    (foto, CNH, certificado do curso, documento da moto/CRLV).
-- 2) register_driver exige EAR, colete e moto aluguel (antes era só
--    caixinha na tela), CPF com dígito verificador, placa em formato
--    válido, telefone válido E confirmado por SMS na conta.
-- 3) Aprovação exige cadastro 'ready', EAR, telefone confirmado e os
--    4 documentos aprovados um a um.
-- 4) Recusar / pedir correção com motivo (admin_review_driver_registration);
--    o motorista lê o motivo no painel dele.
-- 5) Incompleto parado há mais de 15 dias expira das filas
--    (expire_incomplete_drivers; agendar no pg_cron junto do
--    expire_offers, ou chamar manualmente). Nada é apagado.
-- 6) Dispatch filtra modalidade: entregador não recebe passageiro;
--    mototaxista/os dois só recebe corrida quando
--    public.mototaxi_authorized() virar true (autorização da
--    Prefeitura de Entre Rios de Minas). Hoje retorna false.
--
-- Código SMS e boas-vindas: hoje código via Supabase Auth + Twilio;
-- quando o número oficial existir, ambos migram para o WhatsApp
-- oficial da Meta (ver docs/boas-vindas-zap-motorista.md).

alter table public.drivers
  add column if not exists registration_state text not null default 'incomplete'
    check (registration_state in ('incomplete', 'ready', 'expired')),
  add column if not exists registration_completed_at timestamptz,
  add column if not exists phone_verified_at timestamptz,
  add column if not exists review_reason text,
  add column if not exists reviewed_at timestamptz;
comment on column public.drivers.registration_state is
  'incomplete = fora da fila de aprovação; ready = completo, aguardando conferência; expired = incompleto parado há 15+ dias.';

-- Cadastro antigo pendente sem documento já nasce fora da fila.
update public.drivers set registration_state = 'incomplete'
 where status = 'pending';

create or replace function public.cpf_valido(p_cpf text)
returns boolean language plpgsql immutable as $$
declare v text := regexp_replace(coalesce(p_cpf,''), '\D', '', 'g');
  soma int; dig int; t int; i int;
begin
  if char_length(v) <> 11 or v ~ '^(\d)\1{10}$' then return false; end if;
  for t in 9..10 loop
    soma := 0;
    for i in 1..t loop soma := soma + substr(v, i, 1)::int * (t + 2 - i); end loop;
    dig := (soma * 10) % 11; if dig = 10 then dig := 0; end if;
    if dig <> substr(v, t + 1, 1)::int then return false; end if;
  end loop;
  return true;
end; $$;

create or replace function public.telefone_valido(p_tel text)
returns boolean language sql immutable as $$
  select case
    when d ~ '^55\d{10,11}$' then substring(d from 3) ~ '^[1-9][0-9](9\d{8}|\d{8})$'
    else d ~ '^[1-9][0-9](9\d{8}|\d{8})$' end
  from (select regexp_replace(coalesce(p_tel,''), '\D', '', 'g') as d) x;
$$;

create or replace function public.placa_valida(p_placa text)
returns boolean language sql immutable as $$
  select upper(regexp_replace(coalesce(p_placa,''), '[^A-Za-z0-9]', '', 'g'))
         ~ '^[A-Z]{3}([0-9]{4}|[0-9][A-Z][0-9]{2})$';
$$;

-- Mototáxi só com autorização municipal: trocar para true somente
-- com a autorização da Prefeitura em mãos (e registrar a decisão).
create or replace function public.mototaxi_authorized()
returns boolean language sql immutable as $$ select false; $$;

-- Recalcula incomplete/ready a partir de requisitos + documentos.
create or replace function public.refresh_driver_registration_state(p_driver uuid)
returns text language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare v public.drivers%rowtype; v_docs int; v_state text;
begin
  select * into v from public.drivers where id = p_driver for update;
  if not found then return null; end if;
  if v.status = 'approved' then
    update public.drivers set registration_state = 'ready' where id = p_driver;
    return 'ready';
  end if;
  select count(distinct doc_type) into v_docs
    from public.driver_documents
   where driver_id = p_driver and status <> 'rejected'
     and doc_type in ('photo','cnh','course_certificate','vehicle_document');
  if v.phone_verified_at is not null and v.cnh_ear
     and v.specialized_course_completed and v.reflective_vest
     and v.vehicle_rental_category and v_docs = 4 then
    v_state := 'ready';
  else
    v_state := 'incomplete';
  end if;
  update public.drivers
     set registration_state = v_state,
         registration_completed_at = case when v_state = 'ready'
           then coalesce(registration_completed_at, now()) else null end
   where id = p_driver;
  return v_state;
end; $$;
revoke all on function public.refresh_driver_registration_state(uuid)
  from public, anon, authenticated;

-- Incompleto parado há mais de 15 dias sai das filas (sem apagar nada).
create or replace function public.expire_incomplete_drivers()
returns integer language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
declare n int;
begin
  update public.drivers set registration_state = 'expired'
   where status = 'pending' and registration_state = 'incomplete'
     and updated_at < now() - interval '15 days';
  get diagnostics n = row_count;
  return n;
end; $$;
revoke all on function public.expire_incomplete_drivers()
  from public, anon, authenticated;
-- Agendar junto do expire_offers (pg_cron), ex. a cada hora:
-- select cron.schedule('expire-incomplete-drivers', '17 * * * *',
--   $$select public.expire_incomplete_drivers()$$);

-- Recusar / pedir correção com motivo (motorista vê no painel dele).
create or replace function public.admin_review_driver_registration(
  p_driver_id uuid, p_action text, p_reason text
) returns table (driver_id uuid, new_status text)
language plpgsql security definer
set search_path = public, extensions, pg_temp as $$
begin
  if not public.is_admin() then raise exception 'só admin revisa cadastro de motorista'; end if;
  if p_action not in ('reject', 'correction') then raise exception 'ação inválida'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'escreva o motivo: o motorista precisa saber o que corrigir';
  end if;
  if p_action = 'reject' then
    update public.drivers
       set status = 'rejected', is_online = false,
           current_lat = null, current_lng = null,
           review_reason = btrim(p_reason), reviewed_at = now()
     where id = p_driver_id;
  else
    update public.drivers
       set status = 'pending', registration_state = 'incomplete',
           registration_completed_at = null, is_online = false,
           review_reason = btrim(p_reason), reviewed_at = now()
     where id = p_driver_id;
  end if;
  if not found then raise exception 'motorista não encontrado'; end if;
  update public.dispatch_offers set status = 'expired', responded_at = now()
   where driver_id = p_driver_id and status = 'offered';
  perform public.audit_write(auth.uid(), 'driver_' || p_action, 'drivers',
    p_driver_id, null, jsonb_build_object('reason', btrim(p_reason)));
  return query select p_driver_id,
    case when p_action = 'reject' then 'rejected' else 'incomplete' end;
end; $$;
revoke all on function public.admin_review_driver_registration(uuid, text, text)
  from public, anon;
grant execute on function public.admin_review_driver_registration(uuid, text, text)
  to authenticated;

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
  if not public.cpf_valido(v_cpf) then raise exception 'CPF inválido: confira os dígitos'; end if;
  if not public.telefone_valido(p_phone) then
    raise exception 'telefone inválido: informe DDD + número';
  end if;
  if not exists (select 1 from auth.users u where u.id = auth.uid()
                  and u.phone_confirmed_at is not null
                  and regexp_replace(coalesce(u.phone,''), '\D', '', 'g')
                      = '55' || regexp_replace(coalesce(p_phone,''), '\D', '', 'g')) then
    raise exception 'confirme o telefone com o código SMS antes de enviar o cadastro';
  end if;
  if char_length(regexp_replace(coalesce(p_cnh_number,''), '\D', '', 'g')) not between 9 and 11 then
    raise exception 'número da CNH inválido';
  end if;
  if not public.placa_valida(v_plate) then raise exception 'placa inválida'; end if;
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
  if coalesce(p_cnh_ear, false) is not true then
    raise exception 'a CNH precisa ter a observação EAR';
  end if;
  if coalesce(p_reflective_vest, false) is not true then
    raise exception 'o colete refletivo é obrigatório';
  end if;
  if coalesce(p_vehicle_rental_category, false) is not true then
    raise exception 'a moto precisa estar na categoria aluguel com inspeção em dia';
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
    legal_requirements_checked_at, legal_requirements_checked_by,
    registration_state, phone_verified_at
  ) values (
    auth.uid(), v_cpf, btrim(p_cnh_number), v_plate,
    nullif(btrim(coalesce(p_vehicle_model, '')), ''),
    nullif(btrim(coalesce(p_vehicle_color, '')), ''),
    p_vehicle_year, v_status, false, p_birth_date,
    upper(p_cnh_category), p_cnh_category_a_since,
    coalesce(p_cnh_ear, false), true,
    coalesce(p_reflective_vest, false), coalesce(p_vehicle_rental_category, false),
    case when v_status = 'approved' then v_old.legal_requirements_checked_at end,
    case when v_status = 'approved' then v_old.legal_requirements_checked_by end,
    case when v_status = 'approved' then 'ready' else 'incomplete' end,
    now()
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
    legal_requirements_checked_by = excluded.legal_requirements_checked_by,
    registration_state = excluded.registration_state,
    phone_verified_at = excluded.phone_verified_at,
    review_reason = case when excluded.status = 'approved'
                         then public.drivers.review_reason else null end;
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
  perform public.refresh_driver_registration_state(auth.uid());
  perform public.audit_write(auth.uid(), 'driver_document_sent', 'driver_documents', v_id,
    null, jsonb_build_object('doc_type', p_doc_type::text));
  return query select v_id, 'pending'::text;
end;
$$;
revoke all on function public.register_driver_document(public.document_type, text)
  from public, anon;
grant execute on function public.register_driver_document(public.document_type, text)
  to authenticated;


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
     and case when v_kind = 'order'
              then coalesce(d.service_mode, 'entregador') in ('entregador', 'ambos')
              else coalesce(d.service_mode, 'entregador') in ('mototaxi', 'ambos')
                   and public.mototaxi_authorized()
         end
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

