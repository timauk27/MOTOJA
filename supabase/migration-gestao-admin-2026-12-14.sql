-- MotoJá — Admin como ferramenta de gestão (itens 1 a 8; relatórios
-- são leitura + CSV na tela, sem tabela nova)
-- Data: 2026-12-14
-- RODAR MANUALMENTE no Supabase (SQL Editor), arquivo inteiro de uma
-- vez, com o Tiago presente. NÃO foi executada automaticamente.
-- Roteiro: docs/gestao-admin.md
--
-- PRÉ-REQUISITO: migration-admin-permissoes-mfa-2026-12-14.sql já
-- rodada (é ela que cria public.admin_can). Se faltar, o pré-voo
-- abaixo ABORTA sem aplicar nada. Tudo aqui nasce com
-- admin_can('área','ver'/'mexer'): entregas (Agora, detalhe,
-- reatribuir, cancelar com motivo, pausar pedidos), financeiro
-- (confirmar Pix, acerto semanal), precos (editor de preços —
-- mexer só admin total, como definido na migration de permissões),
-- suporte (ocorrências).
--
-- O QUE MUDA
-- 1) operation_settings: pausar pedidos com mensagem ao cliente.
--    Trigger barra INSERT novo em orders/rides enquanto pausado,
--    com a mensagem configurada. Leitura pública só do estado da
--    pausa (a tela do cliente mostra o aviso); escrita só por RPC.
-- 2) orders/rides: cancel_reason + cancelled_by.
-- 3) payments: confirmação manual de Pix (confirmed_by/at,
--    proof_note = referência do comprovante) e acerto semanal
--    (payout_status pending|paid, payout_paid_at/by).
-- 4) support_tickets: category + resolution_note (ocorrências).
-- 5) RPCs de gestão, todas security definer + admin_can + auditoria.
-- Idempotente onde dá: rodar de novo não apaga dado nem despausa.

begin;
set local lock_timeout = '5s';

-- ----------------------------------------------------------------------------
-- 0) Pré-voo: sem admin_can não há trava fina — aborta tudo.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql (admin_can não existe)';
  end if;
  if to_regclass('public.dispatch_offers') is null then
    raise exception 'rode antes migration-dispatch.sql (dispatch_offers não existe)';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Pausa de pedidos (chuva, sem motorista, feriado...)
-- ----------------------------------------------------------------------------
create table if not exists public.operation_settings (
  id integer primary key check (id = 1),
  orders_paused boolean not null default false,
  pause_message text not null default
    'Estamos pausados por alguns minutos. Volte já já!',
  paused_by uuid references public.profiles (id) on delete set null,
  paused_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.operation_settings is
  'Estado da operação: pausar pedidos com mensagem ao cliente. Linha única (id=1). Escrita só pela RPC admin_set_orders_paused.';
insert into public.operation_settings (id) values (1)
on conflict (id) do nothing;

alter table public.operation_settings enable row level security;
drop policy if exists operation_settings_select_public on public.operation_settings;
create policy operation_settings_select_public on public.operation_settings
  for select to anon, authenticated using (true);
-- Sem policy de escrita: só a RPC abaixo (security definer) escreve.
revoke all on public.operation_settings from public, anon, authenticated;
grant select on public.operation_settings to anon, authenticated;

create or replace function public.admin_set_orders_paused(
  p_paused boolean, p_message text default null
) returns table (orders_paused boolean, pause_message text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_msg text := nullif(btrim(coalesce(p_message, '')), '');
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para pausar/retomar pedidos (entregas/mexer)';
  end if;
  if v_msg is not null and char_length(v_msg) > 240 then
    raise exception 'mensagem de pausa muito longa (máx. 240 caracteres)';
  end if;
  update public.operation_settings s
     set orders_paused = coalesce(p_paused, false),
         pause_message = coalesce(v_msg, s.pause_message),
         paused_by = case when p_paused then auth.uid() else null end,
         paused_at = case when p_paused then now() else null end,
         updated_at = now()
   where s.id = 1;
  perform public.audit_write(auth.uid(),
    case when p_paused then 'orders_paused' else 'orders_resumed' end,
    'operation_settings', null, null,
    jsonb_build_object('paused', coalesce(p_paused, false), 'message', v_msg));
  return query select s.orders_paused, s.pause_message
                 from public.operation_settings s where s.id = 1;
end;
$$;
revoke all on function public.admin_set_orders_paused(boolean, text) from public, anon;
grant execute on function public.admin_set_orders_paused(boolean, text) to authenticated;

-- Pausa vale de verdade: nenhum pedido/corrida novo nasce pausado,
-- venha de guest, loja ou painel. Pedido já aberto segue normal.
create or replace function public.guard_orders_paused()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_msg text;
begin
  select s.pause_message into v_msg
    from public.operation_settings s
   where s.id = 1 and s.orders_paused = true;
  if found then
    raise exception '%', coalesce(nullif(btrim(v_msg), ''),
      'Estamos pausados por alguns minutos. Volte já já!');
  end if;
  return new;
end;
$$;
revoke all on function public.guard_orders_paused() from public, anon, authenticated;
drop trigger if exists trg_orders_paused on public.orders;
create trigger trg_orders_paused
  before insert on public.orders
  for each row execute function public.guard_orders_paused();
drop trigger if exists trg_rides_paused on public.rides;
create trigger trg_rides_paused
  before insert on public.rides
  for each row execute function public.guard_orders_paused();

-- ----------------------------------------------------------------------------
-- 2) Cancelamento com motivo + reatribuir motorista
-- ----------------------------------------------------------------------------
alter table public.orders
  add column if not exists cancel_reason text,
  add column if not exists cancelled_by uuid references public.profiles (id) on delete set null;
alter table public.rides
  add column if not exists cancel_reason text,
  add column if not exists cancelled_by uuid references public.profiles (id) on delete set null;

create or replace function public.admin_cancel_job(
  p_kind text, p_id uuid, p_reason text
) returns table (kind text, record_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para cancelar (entregas/mexer)';
  end if;
  if v_reason is null then raise exception 'informe o motivo do cancelamento'; end if;
  if char_length(v_reason) > 300 then raise exception 'motivo muito longo (máx. 300)'; end if;
  if p_kind = 'order' then
    update public.orders
       set status = 'cancelled', cancelled_at = now(),
           cancel_reason = v_reason, cancelled_by = auth.uid()
     where id = p_id and status not in ('delivered', 'cancelled');
    if not found then raise exception 'entrega não encontrada ou já encerrada'; end if;
    update public.deliveries set status = 'cancelled'
     where order_id = p_id and status not in ('delivered', 'cancelled');
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where order_id = p_id and status = 'offered';
  elsif p_kind = 'ride' then
    update public.rides
       set status = 'cancelled', cancelled_at = now(),
           cancel_reason = v_reason, cancelled_by = auth.uid()
     where id = p_id and status not in ('completed', 'cancelled');
    if not found then raise exception 'corrida não encontrada ou já encerrada'; end if;
    update public.dispatch_offers set status = 'expired', responded_at = now()
     where ride_id = p_id and status = 'offered';
  else
    raise exception 'tipo inválido';
  end if;
  perform public.audit_write(auth.uid(), 'admin_cancelled_with_reason',
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    null, jsonb_build_object('reason', v_reason));
  return query select p_kind, p_id, 'cancelled'::text;
end;
$$;
revoke all on function public.admin_cancel_job(text, uuid, text) from public, anon;
grant execute on function public.admin_cancel_job(text, uuid, text) to authenticated;

-- Reatribuir: gestor escolhe o motorista (aprovado, modalidade
-- compatível, livre). Mototáxi continua barrado sem autorização da
-- Prefeitura (mototaxi_authorized), mesmo reatribuindo na mão.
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
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para reatribuir (entregas/mexer)';
  end if;
  select * into v_driver from public.drivers d where d.id = p_driver_id;
  if not found or v_driver.status <> 'approved' then
    raise exception 'motorista não encontrado ou não aprovado';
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
                and o.status in ('accepted','preparing','picked_up','on_way')
                and o.id <> p_id)
     or exists (select 1 from public.rides r
                 where r.driver_id = p_driver_id
                   and r.status in ('accepted','on_way','in_progress')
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
-- 3) Pix confirmado na mão + acerto semanal por motorista
-- ----------------------------------------------------------------------------
alter table public.payments
  add column if not exists confirmed_by uuid references public.profiles (id) on delete set null,
  add column if not exists confirmed_at timestamptz,
  add column if not exists proof_note text,
  add column if not exists payout_status text not null default 'pending',
  add column if not exists payout_paid_at timestamptz,
  add column if not exists payout_paid_by uuid references public.profiles (id) on delete set null;
do $$ begin
  alter table public.payments add constraint payments_payout_status_check
    check (payout_status in ('pending', 'paid'));
exception when duplicate_object then null; end $$;
create index if not exists idx_payments_payout
  on public.payments (driver_id, payout_status, paid_at desc);

-- Confirma Pix de um pedido/corrida: cria o pagamento se ainda não
-- existe (valores nascem do pedido, nunca da tela) ou marca o
-- pendente como pago. Comprovante = referência anotada (proof_note).
create or replace function public.admin_confirm_pix(
  p_kind text, p_id uuid, p_proof_note text default null
) returns table (payment_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_pay public.payments%rowtype;
  v_total numeric; v_driver_amt numeric; v_company_amt numeric;
  v_driver uuid; v_payer uuid;
  v_proof text := nullif(btrim(coalesce(p_proof_note, '')), '');
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para confirmar Pix (financeiro/mexer)';
  end if;
  if v_proof is not null and char_length(v_proof) > 300 then
    raise exception 'referência do comprovante muito longa (máx. 300)';
  end if;
  if p_kind = 'order' then
    select o.price_total, o.driver_amount, o.company_amount, o.driver_id, o.customer_id
      into v_total, v_driver_amt, v_company_amt, v_driver, v_payer
      from public.orders o where o.id = p_id;
  elsif p_kind = 'ride' then
    select r.price_total, r.driver_amount, r.company_amount, r.driver_id, r.customer_id
      into v_total, v_driver_amt, v_company_amt, v_driver, v_payer
      from public.rides r where r.id = p_id;
  else
    raise exception 'tipo inválido';
  end if;
  if v_total is null then raise exception 'pedido/corrida não encontrado'; end if;

  select * into v_pay from public.payments p
   where (p_kind = 'order' and p.order_id = p_id)
      or (p_kind = 'ride' and p.ride_id = p_id)
   order by p.created_at desc limit 1 for update;
  if found and v_pay.status = 'paid' then
    raise exception 'Pix já confirmado para este pedido';
  end if;
  if found then
    update public.payments
       set status = 'paid', method = 'pix', paid_at = now(),
           provider = coalesce(provider, 'pix_manual'),
           driver_id = coalesce(driver_id, v_driver),
           confirmed_by = auth.uid(), confirmed_at = now(),
           proof_note = coalesce(v_proof, proof_note)
     where id = v_pay.id
     returning * into v_pay;
  else
    insert into public.payments
      (order_id, ride_id, payer_id, driver_id, amount, driver_amount,
       company_amount, method, status, provider, paid_at,
       confirmed_by, confirmed_at, proof_note)
    values
      (case when p_kind = 'order' then p_id end,
       case when p_kind = 'ride' then p_id end,
       v_payer, v_driver, v_total, v_driver_amt, v_company_amt,
       'pix', 'paid', 'pix_manual', now(), auth.uid(), now(), v_proof)
    returning * into v_pay;
  end if;
  perform public.audit_write(auth.uid(), 'pix_confirmed_manual', 'payments',
    v_pay.id, null,
    jsonb_build_object('kind', p_kind, 'record_id', p_id,
                       'amount', v_pay.amount, 'proof_note', v_proof));
  return query select v_pay.id, v_pay.amount;
end;
$$;
revoke all on function public.admin_confirm_pix(text, uuid, text) from public, anon;
grant execute on function public.admin_confirm_pix(text, uuid, text) to authenticated;

-- Acerto semanal: marca repasse pago/não pago de um motorista num
-- período (ou de um pagamento só, com p_payment_id).
create or replace function public.admin_set_payout_paid(
  p_driver_id uuid, p_paid boolean,
  p_from timestamptz default null, p_to timestamptz default null,
  p_payment_id uuid default null
) returns table (updated_count integer, total_driver_amount numeric)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_n integer; v_total numeric;
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para acerto (financeiro/mexer)';
  end if;
  with upd as (
    update public.payments p
       set payout_status = case when p_paid then 'paid' else 'pending' end,
           payout_paid_at = case when p_paid then now() else null end,
           payout_paid_by = case when p_paid then auth.uid() else null end
     where p.status = 'paid'
       and (p_payment_id is not null and p.id = p_payment_id
            or p_payment_id is null and p.driver_id = p_driver_id
               and (p_from is null or p.paid_at >= p_from)
               and (p_to is null or p.paid_at < p_to))
    returning p.driver_amount
  )
  select count(*)::integer, coalesce(sum(driver_amount), 0)
    into v_n, v_total from upd;
  perform public.audit_write(auth.uid(),
    case when p_paid then 'payout_marked_paid' else 'payout_marked_pending' end,
    'payments', p_payment_id, null,
    jsonb_build_object('driver_id', p_driver_id, 'count', v_n,
                       'total_driver_amount', v_total,
                       'from', p_from, 'to', p_to));
  return query select v_n, v_total;
end;
$$;
revoke all on function public.admin_set_payout_paid(uuid, boolean, timestamptz, timestamptz, uuid)
  from public, anon;
grant execute on function public.admin_set_payout_paid(uuid, boolean, timestamptz, timestamptz, uuid)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 4) Editor de preços (pricing_config) — mexer só admin total
--    (admin_can('precos','mexer') já é só total na migration de
--    permissões; financeiro vê, não altera.)
-- ----------------------------------------------------------------------------
create or replace function public.admin_update_pricing(
  p_base_price numeric, p_base_km numeric,
  p_driver_share numeric, p_per_km_extra numeric,
  p_counter_offer_above_km numeric
) returns table (pricing_id uuid)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid; v_old public.pricing_config%rowtype;
begin
  if not public.admin_can('precos', 'mexer') then
    raise exception 'sem permissão para alterar preço (só admin total)';
  end if;
  if p_base_price is null or p_base_price <= 0 or p_base_price > 1000 then
    raise exception 'preço base inválido';
  end if;
  if p_base_km is null or p_base_km <= 0 or p_base_km > 50 then
    raise exception 'km da base inválido';
  end if;
  if p_driver_share is null or p_driver_share < 0
     or p_driver_share > p_base_price then
    raise exception 'parte do motorista inválida (0 até o preço base)';
  end if;
  if p_per_km_extra is null or p_per_km_extra < 0 or p_per_km_extra > 100 then
    raise exception 'valor do km extra inválido';
  end if;
  if p_counter_offer_above_km is null
     or p_counter_offer_above_km <= p_base_km
     or p_counter_offer_above_km > 200 then
    raise exception 'limite de contraproposta tem que ser maior que o km da base';
  end if;
  select * into v_old from public.pricing_config
   where scope = 'both' and is_active for update;
  -- Nova linha ativa, antiga desativada: histórico de preço fica.
  update public.pricing_config set is_active = false
   where scope = 'both' and is_active;
  insert into public.pricing_config
    (scope, base_price, base_km, driver_share, company_share,
     per_km_extra, counter_offer_above_km, is_active, created_by)
  values
    ('both', round(p_base_price, 2), p_base_km, round(p_driver_share, 2),
     round(p_base_price - p_driver_share, 2), round(p_per_km_extra, 2),
     p_counter_offer_above_km, true, auth.uid())
  returning id into v_id;
  perform public.audit_write(auth.uid(), 'pricing_updated', 'pricing_config', v_id,
    case when v_old.id is null then null else jsonb_build_object(
      'base_price', v_old.base_price, 'base_km', v_old.base_km,
      'driver_share', v_old.driver_share,
      'per_km_extra', v_old.per_km_extra,
      'counter_offer_above_km', v_old.counter_offer_above_km) end,
    jsonb_build_object(
      'base_price', p_base_price, 'base_km', p_base_km,
      'driver_share', p_driver_share, 'per_km_extra', p_per_km_extra,
      'counter_offer_above_km', p_counter_offer_above_km));
  return query select v_id;
end;
$$;
revoke all on function public.admin_update_pricing(numeric, numeric, numeric, numeric, numeric)
  from public, anon;
grant execute on function public.admin_update_pricing(numeric, numeric, numeric, numeric, numeric)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 5) Ocorrências (support_tickets ligadas ao pedido)
-- ----------------------------------------------------------------------------
alter table public.support_tickets
  add column if not exists category text not null default 'outro',
  add column if not exists resolution_note text;
do $$ begin
  alter table public.support_tickets add constraint support_category_check
    check (category in ('reclamacao', 'atraso', 'acidente', 'pagamento', 'outro'));
exception when duplicate_object then null; end $$;
-- user_id era obrigatório; ocorrência registrada pelo gestor pode
-- ser de cliente guest (sem conta): passa a aceitar NULL.
alter table public.support_tickets alter column user_id drop not null;

create or replace function public.admin_create_ticket(
  p_category text, p_subject text, p_message text,
  p_order_id uuid default null, p_ride_id uuid default null,
  p_priority integer default 3
) returns table (ticket_id uuid)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid; v_user uuid;
begin
  if not public.admin_can('suporte', 'mexer') then
    raise exception 'sem permissão para registrar ocorrência (suporte/mexer)';
  end if;
  if coalesce(p_category, 'outro')
       not in ('reclamacao', 'atraso', 'acidente', 'pagamento', 'outro') then
    raise exception 'categoria inválida';
  end if;
  if nullif(btrim(coalesce(p_subject, '')), '') is null
     or char_length(p_subject) > 160 then
    raise exception 'assunto obrigatório (máx. 160 caracteres)';
  end if;
  if nullif(btrim(coalesce(p_message, '')), '') is null
     or char_length(p_message) > 2000 then
    raise exception 'descrição obrigatória (máx. 2000 caracteres)';
  end if;
  if p_order_id is not null then
    select o.customer_id into v_user from public.orders o where o.id = p_order_id;
    if not found then raise exception 'pedido não encontrado'; end if;
  end if;
  if p_ride_id is not null then
    select r.customer_id into v_user from public.rides r where r.id = p_ride_id;
    if not found then raise exception 'corrida não encontrada'; end if;
  end if;
  insert into public.support_tickets
    (user_id, order_id, ride_id, subject, message, status, priority,
     channel, category)
  values
    (v_user, p_order_id, p_ride_id, btrim(p_subject), btrim(p_message),
     'open', least(5, greatest(1, coalesce(p_priority, 3))),
     'admin', coalesce(p_category, 'outro'))
  returning id into v_id;
  perform public.audit_write(auth.uid(), 'ticket_created_admin',
    'support_tickets', v_id, null,
    jsonb_build_object('category', p_category, 'order_id', p_order_id,
                       'ride_id', p_ride_id));
  return query select v_id;
end;
$$;
revoke all on function public.admin_create_ticket(text, text, text, uuid, uuid, integer)
  from public, anon;
grant execute on function public.admin_create_ticket(text, text, text, uuid, uuid, integer)
  to authenticated;

create or replace function public.admin_update_ticket(
  p_ticket_id uuid, p_status text, p_resolution_note text default null
) returns table (ticket_id uuid, new_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.admin_can('suporte', 'mexer') then
    raise exception 'sem permissão para atualizar ocorrência (suporte/mexer)';
  end if;
  if p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    raise exception 'status inválido';
  end if;
  update public.support_tickets
     set status = p_status::ticket_status,
         resolution_note = coalesce(
           nullif(btrim(coalesce(p_resolution_note, '')), ''), resolution_note),
         resolved_by = case when p_status in ('resolved', 'closed')
                            then auth.uid() else resolved_by end,
         resolved_at = case when p_status in ('resolved', 'closed')
                            then now() else resolved_at end
   where id = p_ticket_id;
  if not found then raise exception 'ocorrência não encontrada'; end if;
  perform public.audit_write(auth.uid(), 'ticket_updated_admin',
    'support_tickets', p_ticket_id, null,
    jsonb_build_object('status', p_status));
  return query select p_ticket_id, p_status;
end;
$$;
revoke all on function public.admin_update_ticket(uuid, text, text) from public, anon;
grant execute on function public.admin_update_ticket(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Lojas no admin (aprovar, ativar/desativar, cadastrar assistido)
--    Área no servidor: admin_can('motoristas', ...) — cadastro, igual
--    ao teto da tela (lojas deriva de motoristas). Operador mexe,
--    suporte vê, financeiro não entra.
-- ----------------------------------------------------------------------------
alter table public.stores
  add column if not exists approval_status text not null default 'pending',
  add column if not exists cnpj text,
  add column if not exists approved_by uuid references public.profiles (id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists review_reason text;
do $$ begin
  alter table public.stores add constraint stores_approval_status_check
    check (approval_status in ('pending', 'approved', 'rejected'));
exception when duplicate_object then null; end $$;
-- Loja que já existia ativa não volta pra fila: nasce aprovada.
update public.stores set approval_status = 'approved'
 where approval_status = 'pending' and is_active = true
   and created_at < now() - interval '1 minute';

create or replace function public.admin_create_store(
  p_name text, p_segment text default 'other', p_address text default null,
  p_phone text default null, p_cnpj text default null,
  p_owner_id uuid default null, p_description text default null
) returns table (store_id uuid)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid; v_owner uuid := coalesce(p_owner_id, auth.uid());
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para cadastrar loja (motoristas/mexer)';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null or char_length(p_name) > 120 then
    raise exception 'nome da loja obrigatório (máx. 120)';
  end if;
  if coalesce(p_segment, 'other') not in ('food', 'market', 'pharmacy', 'other') then
    raise exception 'segmento inválido';
  end if;
  if p_cnpj is not null and nullif(btrim(p_cnpj), '') is not null
     and length(regexp_replace(p_cnpj, '\\D', '', 'g')) <> 14 then
    raise exception 'CNPJ inválido (14 dígitos)';
  end if;
  if not exists (select 1 from public.profiles where id = v_owner) then
    raise exception 'dono da loja não encontrado';
  end if;
  insert into public.stores
    (owner_id, name, segment, description, address, phone, cnpj,
     is_open, is_active, approval_status, approved_by, approved_at)
  values
    (v_owner, btrim(p_name), coalesce(p_segment, 'other')::store_segment,
     nullif(btrim(coalesce(p_description, '')), ''),
     nullif(btrim(coalesce(p_address, '')), ''),
     nullif(btrim(coalesce(p_phone, '')), ''),
     nullif(btrim(coalesce(p_cnpj, '')), ''),
     true, true, 'approved', auth.uid(), now())
  returning id into v_id;
  perform public.audit_write(auth.uid(), 'store_created_admin', 'stores', v_id,
    null, jsonb_build_object('name', p_name, 'owner_id', v_owner,
                             'assisted', p_owner_id is null));
  return query select v_id;
end;
$$;
revoke all on function public.admin_create_store(text, text, text, text, text, uuid, text)
  from public, anon;
grant execute on function public.admin_create_store(text, text, text, text, text, uuid, text)
  to authenticated;

create or replace function public.admin_review_store(
  p_store_id uuid, p_action text, p_reason text default null
) returns table (store_id uuid, approval_status text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_status text;
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para aprovar loja (motoristas/mexer)';
  end if;
  if p_action not in ('approve', 'reject') then raise exception 'ação inválida'; end if;
  if p_action = 'reject'
     and nullif(btrim(coalesce(p_reason, '')), '') is null then
    raise exception 'informe o motivo da recusa';
  end if;
  v_status := case when p_action = 'approve' then 'approved' else 'rejected' end;
  update public.stores
     set approval_status = v_status,
         is_active = case when p_action = 'approve' then true else false end,
         approved_by = case when p_action = 'approve' then auth.uid() else approved_by end,
         approved_at = case when p_action = 'approve' then now() else approved_at end,
         review_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = p_store_id;
  if not found then raise exception 'loja não encontrada'; end if;
  perform public.audit_write(auth.uid(), 'store_' || v_status, 'stores',
    p_store_id, null, jsonb_build_object('reason', p_reason));
  return query select p_store_id, v_status;
end;
$$;
revoke all on function public.admin_review_store(uuid, text, text) from public, anon;
grant execute on function public.admin_review_store(uuid, text, text) to authenticated;

create or replace function public.admin_set_store_active(
  p_store_id uuid, p_active boolean
) returns table (store_id uuid, is_active boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if not public.admin_can('motoristas', 'mexer') then
    raise exception 'sem permissão para ativar/desativar loja (motoristas/mexer)';
  end if;
  update public.stores s
     set is_active = coalesce(p_active, false),
         is_open = case when p_active then s.is_open else false end
   where s.id = p_store_id and s.approval_status = 'approved';
  if not found then
    raise exception 'loja não encontrada ou não aprovada';
  end if;
  perform public.audit_write(auth.uid(),
    case when p_active then 'store_activated' else 'store_deactivated' end,
    'stores', p_store_id);
  return query select p_store_id, coalesce(p_active, false);
end;
$$;
revoke all on function public.admin_set_store_active(uuid, boolean) from public, anon;
grant execute on function public.admin_set_store_active(uuid, boolean) to authenticated;


commit;

-- ============================================================================
-- VERIFICAÇÃO (rode depois, se quiser; nada aqui altera dado):
--   select * from public.operation_settings;
--   select base_price, base_km, driver_share, company_share,
--          per_km_extra, counter_offer_above_km
--     from public.pricing_config where scope = 'both' and is_active;
-- Como admin LOGADO NO APP (no SQL Editor auth.uid() é NULL):
--   select public.admin_can('entregas','mexer'),
--          public.admin_can('financeiro','mexer'),
--          public.admin_can('precos','mexer'),
--          public.admin_can('suporte','mexer');
-- ============================================================================
