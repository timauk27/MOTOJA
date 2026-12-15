-- MotoJá — Pacote 2: poderes manuais do admin sobre PEDIDOS
-- (pedido manual por ligação/Zap/presencial, forçar status, corrigir
-- endereço/valor, desconto/reembolso registrado, reatribuir com motivo)
-- Data: 2026-12-15
-- RODAR MANUALMENTE no Supabase (SQL Editor), arquivo inteiro de uma
-- vez, com o Tiago presente. NÃO foi executada automaticamente.
-- Roteiro e limites: docs/poderes-manuais-admin.md
--
-- PRÉ-REQUISITOS (nesta ordem, se ainda não rodaram):
--   base P0 (audit_write/audit_log, valid_br_phone, valid_job_coords,
--     calculate_price, guest token com hash)
--   1) migration-subdominios-publico.sql        (drivers.service_mode)
--   2) migration-gestao-motoristas-2026-12-14.sql
--      (mototaxi_authorized, dispatch por modalidade)
--   3) migration-admin-permissoes-mfa-2026-12-14.sql (admin_can)
--   4) migration-gestao-admin-2026-12-14.sql
--      (operation_settings/pausa, cancel_reason, admin_cancel_job)
--   5) migration-bastidores-2026-12-14.sql
--   6) migration-poderes-motoristas-2026-12-15.sql
--      (driver_block_reason: suspenso/arquivado/anonimizado/CNH vencida)
--   7) ESTA migration (pedido manual)
--   8) financeiro (Pacote 3, ainda não existe)
-- Se faltar admin_can, audit_write ou driver_block_reason, o pré-voo
-- ABORTA sem aplicar nada. Rodar de novo uma migration antiga depois
-- desta pode desfazer partes dela (ex.: gestao-admin recria
-- guard_orders_paused sem o furo manual): nesse caso rode esta de novo.
--
-- REGRAS DESTE PACOTE
-- - Toda escrita é por RPC security definer com
--   admin_can('entregas','mexer'), motivo obrigatório e audit_write.
--   Quem só vê (entregas/ver) não mexe; o servidor repete a trava.
-- - Pagamento só Pix ou cartão. Nunca dinheiro vivo.
-- - Mototáxi manual continua BARRADO sem mototaxi_authorized()
--   (autorização da Prefeitura), igual ao fluxo do cliente.
-- - Pausa de pedidos: o pedido manual do gestor FURA a pausa, porque
--   o motivo é obrigatório e fica registrado (audit marca
--   orders_paused_bypassed). Quem não quer furar a pausa não cria
--   manual enquanto pausado. Cliente/loja continuam barrados.
-- - Preço: com distância informada, quem calcula é o servidor
--   (calculate_price/pricing_config). Sem distância, exige valor
--   total manual justificado pelo motivo, com split proporcional
--   motorista/empresa da tabela ativa (hoje 7,80/2,20 = 78/22).
--   Se os dois vierem, o valor manual manda e a distância fica só
--   como registro. Manual nasce sem contraproposta
--   (counter_offer_required = false): o gestor já negociou no
--   telefone/Zap; o dispatch chama motorista normalmente.
-- - Desconto NÃO muda o split: price_total/driver_amount/
--   company_amount continuam os da tabela/manual; discount_amount
--   reduz o que o cliente deve (amount_due) e quem absorve é a
--   empresa. Reembolso é devolução registrada, sem gateway: nasce
--   pendente de devolução manual no financeiro (Pacote 3 acerta).
-- - Token de acompanhamento guest: gerado igual ao fluxo guest
--   (32 bytes, só o hash SHA-256 grava, expira em 24h). O token
--   bruto volta UMA vez na resposta da RPC para a tela mostrar o
--   link ao gestor; não vai para o audit nem fica salvo. Quem tem
--   o link acompanha o pedido: tratar como senha do cliente.
-- Idempotente onde dá: rodar de novo não apaga dado, não desfaz
-- desconto/reembolso nem reabre pedido encerrado.

begin;
set local lock_timeout = '5s';

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0) Pré-voo: sem trava fina, sem auditoria ou sem as travas do
--    Pacote 1, aborta tudo sem aplicar nada.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql (admin_can não existe)';
  end if;
  if to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)') is null then
    raise exception 'rode antes a migration P0 (audit_write não existe)';
  end if;
  if to_regprocedure('public.driver_block_reason(uuid)') is null then
    raise exception 'rode antes migration-poderes-motoristas-2026-12-15.sql (driver_block_reason não existe)';
  end if;
  if to_regprocedure('public.calculate_price(numeric)') is null then
    raise exception 'calculate_price não existe: confira a base de preços (pricing_config) antes do pedido manual';
  end if;
  if to_regprocedure('public.valid_br_phone(text)') is null
     or to_regprocedure('public.valid_job_coords(numeric,numeric)') is null then
    raise exception 'rode antes a migration P0 (valid_br_phone/valid_job_coords não existem)';
  end if;
  if to_regclass('public.orders') is null
     or to_regclass('public.rides') is null
     or to_regclass('public.payments') is null
     or to_regclass('public.drivers') is null
     or to_regclass('public.deliveries') is null
     or to_regclass('public.dispatch_offers') is null
     or to_regclass('public.pricing_config') is null then
    raise exception 'tabelas base de pedido não existem: confira as migrations anteriores';
  end if;
  if to_regclass('public.operation_settings') is null then
    raise exception 'rode antes migration-gestao-admin-2026-12-14.sql (operation_settings/pausa não existe)';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'orders'
         and column_name in ('guest_name', 'guest_phone',
           'guest_tracking_token_hash', 'guest_token_expires_at',
           'distance_source', 'counter_offer_required',
           'payment_method', 'price_total', 'driver_amount',
           'company_amount', 'cancel_reason', 'cancelled_by')) < 12 then
    raise exception 'orders sem colunas guest/preço/cancelamento: rode P0 + gestao-admin antes';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'rides'
         and column_name in ('guest_name', 'guest_phone',
           'guest_tracking_token_hash', 'guest_token_expires_at',
           'distance_source', 'counter_offer_required',
           'payment_method', 'price_total', 'driver_amount',
           'company_amount', 'cancel_reason', 'cancelled_by')) < 12 then
    raise exception 'rides sem colunas guest/preço/cancelamento: rode P0 + gestao-admin antes';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Colunas do pedido manual em orders/rides
-- ----------------------------------------------------------------------------
alter table public.orders
  add column if not exists manual_source text,
  add column if not exists manual_created_by uuid references public.profiles (id) on delete set null,
  add column if not exists manual_reason text,
  add column if not exists discount_amount numeric not null default 0,
  add column if not exists refund_amount numeric not null default 0;
alter table public.rides
  add column if not exists manual_source text,
  add column if not exists manual_created_by uuid references public.profiles (id) on delete set null,
  add column if not exists manual_reason text,
  add column if not exists discount_amount numeric not null default 0,
  add column if not exists refund_amount numeric not null default 0;

-- Valor manual sem distância precisa de distance_km nulo.
alter table public.orders alter column distance_km drop not null;
alter table public.rides alter column distance_km drop not null;

do $$ begin
  alter table public.orders add constraint orders_manual_source_check
    check (manual_source is null
           or manual_source in ('ligacao', 'whatsapp', 'presencial', 'outro'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.rides add constraint rides_manual_source_check
    check (manual_source is null
           or manual_source in ('ligacao', 'whatsapp', 'presencial', 'outro'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_discount_refund_check
    check (discount_amount >= 0 and refund_amount >= 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.rides add constraint rides_discount_refund_check
    check (discount_amount >= 0 and refund_amount >= 0);
exception when duplicate_object then null; end $$;

comment on column public.orders.manual_source is
  'Pedido criado na mão pelo gestor: ligacao, whatsapp, presencial ou outro. NULL = pedido do fluxo normal (cliente/loja).';
comment on column public.orders.manual_reason is
  'Motivo obrigatório da criação manual (também vai para o audit_log).';
comment on column public.orders.discount_amount is
  'Desconto acumulado registrado pelo admin. Não muda price_total nem o split: reduz o que o cliente deve; quem absorve é a empresa.';
comment on column public.orders.refund_amount is
  'Reembolso acumulado registrado pelo admin. Devolução é manual (sem gateway) e fica pendente no financeiro até o acerto.';
comment on column public.rides.manual_source is
  'Corrida criada na mão pelo gestor: ligacao, whatsapp, presencial ou outro. NULL = fluxo normal.';
comment on column public.rides.discount_amount is
  'Desconto acumulado registrado pelo admin. Não muda price_total nem o split.';
comment on column public.rides.refund_amount is
  'Reembolso acumulado registrado pelo admin, pendente de devolução manual.';

create index if not exists idx_orders_manual
  on public.orders (created_at desc) where manual_source is not null;
create index if not exists idx_rides_manual
  on public.rides (created_at desc) where manual_source is not null;

-- ----------------------------------------------------------------------------
-- 2) financial_adjustments: nasce aqui (desconto/reembolso do pedido)
--    já desenhada para o Pacote 3 (bônus/multa/ajuste do motorista).
--    Convenção de sinal: amount NUNCA é zero e o kind diz a direção
--    em relação ao motorista/empresa:
--      bonus    > 0  (a mais para o motorista)
--      penalty  < 0  (multa/desconto do repasse do motorista)
--      discount < 0  (desconto ao cliente, custo da empresa;
--                     nasce settled: não entra no repasse)
--      refund   < 0  (devolução ao cliente; nasce pending até a
--                     devolução manual ser feita e acertada)
--      adjustment <> 0 (ajuste manual com sinal: + favorece o
--                     motorista, - desconta dele)
--    payout_status: pending (aguardando acerto/devolução),
--    settled (acertado, com settled_at/settled_by), cancelled
--    (cancelado pelo financeiro no Pacote 3, sem apagar a linha).
--    Leitura só financeiro/ver; escrita só por RPC.
-- ----------------------------------------------------------------------------
create table if not exists public.financial_adjustments (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid references public.drivers (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  ride_id uuid references public.rides (id) on delete set null,
  kind text not null
    check (kind in ('bonus', 'penalty', 'adjustment', 'discount', 'refund')),
  amount numeric not null check (amount <> 0),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  created_by uuid references public.profiles (id) on delete set null,
  payout_status text not null default 'pending'
    check (payout_status in ('pending', 'settled', 'cancelled')),
  settled_at timestamptz,
  settled_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (order_id is null or ride_id is null),
  check (kind not in ('bonus', 'penalty') or driver_id is not null),
  check (kind not in ('discount', 'refund')
         or order_id is not null or ride_id is not null),
  check ((kind = 'bonus' and amount > 0)
         or (kind in ('penalty', 'discount', 'refund') and amount < 0)
         or kind = 'adjustment'),
  check (payout_status <> 'settled' or settled_at is not null)
);
comment on table public.financial_adjustments is
  'Ajustes financeiros registrados pelo admin: bonus/penalty/adjustment (motorista, Pacote 3), discount/refund (cliente, Pacote 2). Amount com sinal pelo kind; desconto nasce settled (custo da empresa, fora do repasse), reembolso nasce pending (devolução manual). Leitura só financeiro/ver; escrita só por RPC.';

create index if not exists idx_financial_adjustments_driver
  on public.financial_adjustments (driver_id, payout_status, created_at desc);
create index if not exists idx_financial_adjustments_order
  on public.financial_adjustments (order_id) where order_id is not null;
create index if not exists idx_financial_adjustments_ride
  on public.financial_adjustments (ride_id) where ride_id is not null;

alter table public.financial_adjustments enable row level security;
drop policy if exists financial_adjustments_select_financeiro
  on public.financial_adjustments;
create policy financial_adjustments_select_financeiro
  on public.financial_adjustments
  for select to authenticated
  using ((select public.admin_can('financeiro', 'ver')));
-- Sem policy de escrita: só as RPCs (security definer) escrevem.
revoke all on public.financial_adjustments from public, anon, authenticated;
grant select on public.financial_adjustments to authenticated;

-- ----------------------------------------------------------------------------
-- 3) Pausa de pedidos com furo manual registrado
--    Mesma trava da gestao-admin, mais a exceção estreita: a RPC de
--    pedido manual liga a flag local da transação
--    motoja.manual_job_bypass_pause depois de exigir motivo.
--    Cliente via PostgREST não consegue ligar essa flag (set_config
--    não é exposto); INSERT direto continua bloqueado pelo P0.
-- ----------------------------------------------------------------------------
create or replace function public.guard_orders_paused()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_msg text;
begin
  if current_setting('motoja.manual_job_bypass_pause', true) = '1' then
    return new; -- pedido manual do gestor, com motivo no audit
  end if;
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
-- 4) Helpers internos (sem grant para cliente)
-- ----------------------------------------------------------------------------
-- Motivo obrigatório de toda ação manual: 3 a 500 caracteres.
create or replace function public.admin_manual_reason(p_reason text)
returns text
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'motivo obrigatório: explique em poucas palavras por que está fazendo isso na mão';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'motivo muito longo (máx. 500 caracteres)';
  end if;
  return v_reason;
end;
$$;
revoke all on function public.admin_manual_reason(text)
  from public, anon, authenticated;

-- Split proporcional da tabela ativa (driver_share/base_price).
-- Sem tabela ativa legível, cai na decisão conhecida 78/22.
create or replace function public.admin_manual_split(p_total numeric)
returns table (driver_amount numeric, company_amount numeric)
language plpgsql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
declare v_share numeric;
begin
  select pc.driver_share / nullif(pc.base_price, 0) into v_share
    from public.pricing_config pc
   where pc.scope = 'both' and pc.is_active
   order by pc.created_at desc
   limit 1;
  if v_share is null or v_share < 0 or v_share > 1 then
    v_share := 0.78;
  end if;
  return query select round(p_total * v_share, 2),
                      round(p_total - round(p_total * v_share, 2), 2);
end;
$$;
revoke all on function public.admin_manual_split(numeric)
  from public, anon, authenticated;

-- Motorista pode receber este trabalho na mão? Aprovado, conta ativa,
-- modalidade compatível, livre e sem trava do Pacote 1
-- (suspenso por prazo/arquivado/anonimizado/CNH vencida).
create or replace function public.admin_manual_driver_check(
  p_kind text, p_driver_id uuid, p_exclude_job_id uuid default null
) returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_driver public.drivers%rowtype;
  v_block text;
begin
  select * into v_driver from public.drivers d where d.id = p_driver_id;
  if not found or v_driver.status <> 'approved' then
    raise exception 'motorista não encontrado ou não aprovado';
  end if;
  if not exists (select 1 from public.profiles p
                  where p.id = p_driver_id and p.is_active = true) then
    raise exception 'conta do motorista inativa ou bloqueada';
  end if;
  v_block := public.driver_block_reason(p_driver_id);
  if v_block is not null then
    raise exception 'não dá para atribuir na mão: %', v_block;
  end if;
  if p_kind = 'order' and coalesce(v_driver.service_mode, 'entregador')
       not in ('entregador', 'ambos') then
    raise exception 'motorista não faz entrega (modalidade)';
  end if;
  if p_kind = 'ride' and coalesce(v_driver.service_mode, 'entregador')
       not in ('mototaxi', 'ambos') then
    raise exception 'motorista não faz mototáxi (modalidade)';
  end if;
  if exists (select 1 from public.orders o
              where o.driver_id = p_driver_id
                and o.status in ('accepted', 'preparing', 'picked_up', 'on_way')
                and (p_exclude_job_id is null or o.id <> p_exclude_job_id))
     or exists (select 1 from public.rides r
                 where r.driver_id = p_driver_id
                   and r.status in ('accepted', 'on_way', 'in_progress')
                   and (p_exclude_job_id is null or r.id <> p_exclude_job_id)) then
    raise exception 'motorista já está em outra entrega/corrida';
  end if;
end;
$$;
revoke all on function public.admin_manual_driver_check(text, uuid, uuid)
  from public, anon, authenticated;

-- Total do motorista recalculado por contagem (não soma +1/-1):
-- forçar entregue/reabrir nunca duplica a contagem, mesmo se um
-- trigger antigo também mexer no total.
create or replace function public.admin_manual_recount_driver(
  p_driver_id uuid, p_kind text
) returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if p_driver_id is null then return; end if;
  if p_kind = 'order' then
    update public.drivers d
       set total_deliveries = (select count(*) from public.orders o
                                where o.driver_id = p_driver_id
                                  and o.status = 'delivered')
     where d.id = p_driver_id;
  else
    update public.drivers d
       set total_rides = (select count(*) from public.rides r
                           where r.driver_id = p_driver_id
                             and r.status = 'completed')
     where d.id = p_driver_id;
  end if;
end;
$$;
revoke all on function public.admin_manual_recount_driver(uuid, text)
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5) Criar pedido/corrida manual (ligação, Zap, presencial, outro)
-- ----------------------------------------------------------------------------
create or replace function public.admin_create_manual_job(
  p_kind text,
  p_customer_name text,
  p_customer_phone text,
  p_origin_address text,
  p_destination_address text,
  p_origin_lat numeric default null,
  p_origin_lng numeric default null,
  p_destination_lat numeric default null,
  p_destination_lng numeric default null,
  p_distance_km numeric default null,
  p_manual_total numeric default null,
  p_payment_method text default 'pix',
  p_notes text default null,
  p_manual_source text default 'outro',
  p_reason text default null,
  p_driver_id uuid default null,
  p_discount_amount numeric default 0
) returns table (
  kind text, record_id uuid, job_status text,
  price_total numeric, driver_amount numeric, company_amount numeric,
  discount_amount numeric, amount_due numeric,
  tracking_token text, dispatch_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_phone text := regexp_replace(coalesce(p_customer_phone, ''), '\D', '', 'g');
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_price record;
  v_split record;
  v_total numeric;
  v_driver_amt numeric;
  v_company_amt numeric;
  v_discount numeric := round(coalesce(p_discount_amount, 0), 2);
  v_price_source text;
  v_id uuid;
  v_status text;
  v_paused boolean := false;
  v_dispatch text := null;
  v_coords int;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para criar pedido manual (entregas/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_kind not in ('order', 'ride') then
    raise exception 'tipo inválido: escolha entrega ou mototáxi';
  end if;
  if p_kind = 'ride' then
    -- Mototáxi sem autorização da Prefeitura não nasce nem na mão.
    if to_regprocedure('public.mototaxi_authorized()') is null then
      raise exception 'mototáxi aguarda autorização da Prefeitura';
    end if;
    if not public.mototaxi_authorized() then
      raise exception 'mototáxi aguarda autorização da Prefeitura';
    end if;
  end if;
  if char_length(btrim(coalesce(p_customer_name, ''))) not between 2 and 120 then
    raise exception 'nome do cliente inválido';
  end if;
  if char_length(v_phone) in (12, 13) and left(v_phone, 2) = '55' then
    v_phone := substr(v_phone, 3);
  end if;
  if not public.valid_br_phone(v_phone) then
    raise exception 'telefone do cliente inválido: informe DDD + número';
  end if;
  if char_length(btrim(coalesce(p_origin_address, ''))) not between 5 and 500
     or char_length(btrim(coalesce(p_destination_address, ''))) not between 5 and 500 then
    raise exception 'endereço de origem/destino inválido (5 a 500 caracteres)';
  end if;
  if lower(btrim(p_origin_address)) = lower(btrim(p_destination_address)) then
    raise exception 'origem e destino são o mesmo endereço';
  end if;
  if char_length(coalesce(p_notes, '')) > 1000 then
    raise exception 'observação longa demais (máx. 1000 caracteres)';
  end if;
  if coalesce(p_manual_source, 'outro')
       not in ('ligacao', 'whatsapp', 'presencial', 'outro') then
    raise exception 'fonte inválida: ligação, WhatsApp, presencial ou outro';
  end if;
  if coalesce(p_payment_method, 'pix') not in ('pix', 'card') then
    raise exception 'pagamento só Pix ou cartão: nunca dinheiro vivo';
  end if;
  v_coords := (p_origin_lat is not null)::int
            + (p_origin_lng is not null)::int
            + (p_destination_lat is not null)::int
            + (p_destination_lng is not null)::int;
  if v_coords not in (0, 4) then
    raise exception 'coordenadas incompletas: informe origem e destino ou nenhuma';
  end if;
  if v_coords = 4
     and (not public.valid_job_coords(p_origin_lat, p_origin_lng)
          or not public.valid_job_coords(p_destination_lat, p_destination_lng)) then
    raise exception 'coordenadas fora da região de atendimento';
  end if;
  if p_distance_km is not null
     and (p_distance_km <= 0 or p_distance_km > 50) then
    raise exception 'distância fora da área de atendimento do piloto (até 50 km)';
  end if;
  if p_manual_total is not null
     and (p_manual_total <= 0 or p_manual_total > 1000) then
    raise exception 'valor total manual inválido (maior que zero, até R$ 1.000)';
  end if;
  if p_distance_km is null and p_manual_total is null then
    raise exception 'informe a distância em km (preço pela tabela) ou o valor total manual justificado no motivo';
  end if;
  if v_discount < 0 then
    raise exception 'desconto não pode ser negativo';
  end if;

  -- Preço: valor manual manda; senão tabela do servidor pela distância.
  if p_manual_total is not null then
    v_total := round(p_manual_total, 2);
    select * into v_split from public.admin_manual_split(v_total);
    v_driver_amt := v_split.driver_amount;
    v_company_amt := v_split.company_amount;
    v_price_source := 'manual_total';
  else
    select * into v_price from public.calculate_price(round(p_distance_km, 2));
    v_total := v_price.price_total;
    v_driver_amt := v_price.driver_amount;
    v_company_amt := v_price.company_amount;
    v_price_source := 'distance_table';
  end if;
  if v_discount > v_total then
    raise exception 'desconto maior que o total do pedido';
  end if;

  if p_driver_id is not null then
    perform public.admin_manual_driver_check(p_kind, p_driver_id, null);
  end if;

  select coalesce(s.orders_paused, false) into v_paused
    from public.operation_settings s where s.id = 1;
  -- Furo da pausa só nesta transação e só depois do motivo acima.
  perform set_config('motoja.manual_job_bypass_pause', '1', true);

  if p_kind = 'order' then
    insert into public.orders (
      customer_id, guest_name, guest_phone, guest_tracking_token_hash,
      guest_token_expires_at, counter_offer_required, driver_id, status,
      pickup_address, pickup_lat, pickup_lng,
      dropoff_address, dropoff_lat, dropoff_lng,
      distance_km, distance_source,
      price_total, driver_amount, company_amount, payment_method, notes,
      manual_source, manual_created_by, manual_reason,
      discount_amount, refund_amount, accepted_at
    ) values (
      null, btrim(p_customer_name), v_phone,
      encode(digest(v_token, 'sha256'), 'hex'),
      now() + interval '24 hours', false, p_driver_id,
      (case when p_driver_id is not null then 'accepted' else 'created' end)::public.order_status,
      btrim(p_origin_address), p_origin_lat, p_origin_lng,
      btrim(p_destination_address), p_destination_lat, p_destination_lng,
      case when p_distance_km is null then null
           else round(p_distance_km, 2) end,
      'manual_admin',
      v_total, v_driver_amt, v_company_amt,
      coalesce(p_payment_method, 'pix')::public.payment_method,
      nullif(btrim(coalesce(p_notes, '')), ''),
      coalesce(p_manual_source, 'outro'), auth.uid(), v_reason,
      v_discount, 0,
      case when p_driver_id is not null then now() end
    ) returning id into v_id;
    if p_driver_id is not null then
      insert into public.deliveries (order_id, driver_id, status)
      values (v_id, p_driver_id, 'accepted')
      on conflict (order_id) do update
        set driver_id = excluded.driver_id, status = 'accepted';
    end if;
  else
    insert into public.rides (
      customer_id, guest_name, guest_phone, guest_tracking_token_hash,
      guest_token_expires_at, counter_offer_required, driver_id, status,
      origin_address, origin_lat, origin_lng,
      destination_address, destination_lat, destination_lng,
      distance_km, distance_source,
      price_total, driver_amount, company_amount, payment_method, notes,
      manual_source, manual_created_by, manual_reason,
      discount_amount, refund_amount, accepted_at
    ) values (
      null, btrim(p_customer_name), v_phone,
      encode(digest(v_token, 'sha256'), 'hex'),
      now() + interval '24 hours', false, p_driver_id,
      (case when p_driver_id is not null then 'accepted' else 'requested' end)::public.ride_status,
      btrim(p_origin_address), p_origin_lat, p_origin_lng,
      btrim(p_destination_address), p_destination_lat, p_destination_lng,
      case when p_distance_km is null then null
           else round(p_distance_km, 2) end,
      'manual_admin',
      v_total, v_driver_amt, v_company_amt,
      coalesce(p_payment_method, 'pix')::public.payment_method,
      nullif(btrim(coalesce(p_notes, '')), ''),
      coalesce(p_manual_source, 'outro'), auth.uid(), v_reason,
      v_discount, 0,
      case when p_driver_id is not null then now() end
    ) returning id into v_id;
  end if;

  if v_discount > 0 then
    insert into public.financial_adjustments (
      driver_id, order_id, ride_id, kind, amount, reason,
      created_by, payout_status, settled_at, settled_by
    ) values (
      p_driver_id,
      case when p_kind = 'order' then v_id end,
      case when p_kind = 'ride' then v_id end,
      'discount', -v_discount, v_reason,
      auth.uid(), 'settled', now(), auth.uid()
    );
  end if;

  perform public.audit_write(auth.uid(), 'manual_job_created',
    case when p_kind = 'order' then 'orders' else 'rides' end, v_id,
    null,
    jsonb_build_object(
      'reason', v_reason,
      'manual_source', coalesce(p_manual_source, 'outro'),
      'price_source', v_price_source,
      'distance_km', p_distance_km,
      'price_total', v_total,
      'driver_amount', v_driver_amt,
      'company_amount', v_company_amt,
      'discount_amount', v_discount,
      'payment_method', coalesce(p_payment_method, 'pix'),
      'driver_id', p_driver_id,
      'orders_paused_bypassed', coalesce(v_paused, false)));
  -- Token bruto NÃO vai para o audit: volta uma vez para a tela.

  if p_driver_id is null
     and to_regprocedure('public.dispatch_next_internal(uuid,uuid)') is not null then
    -- O trigger de insert já pode ter chamado; chamar de novo é
    -- idempotente (already_offered/no_driver) e cobre banco sem trigger.
    execute 'select dispatch_status from public.dispatch_next_internal($1, $2)'
      into v_dispatch
      using case when p_kind = 'order' then v_id end,
            case when p_kind = 'ride' then v_id end;
  end if;

  if p_kind = 'order' then
    select o.status::text into v_status from public.orders o where o.id = v_id;
  else
    select r.status::text into v_status from public.rides r where r.id = v_id;
  end if;

  return query select p_kind, v_id, v_status, v_total, v_driver_amt,
    v_company_amt, v_discount, round(v_total - v_discount, 2),
    v_token, v_dispatch;
end;
$$;
revoke all on function public.admin_create_manual_job(
  text, text, text, text, text, numeric, numeric, numeric, numeric,
  numeric, numeric, text, text, text, text, uuid, numeric)
  from public, anon;
grant execute on function public.admin_create_manual_job(
  text, text, text, text, text, numeric, numeric, numeric, numeric,
  numeric, numeric, text, text, text, text, uuid, numeric)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Forçar status: entregue/concluído, cancelado ou reabrir
--    (waiting_driver). Cancelar aqui exige o mesmo motivo do
--    admin_cancel_job e grava cancel_reason/cancelled_by; o botão
--    antigo de cancelar continua funcionando igual.
--    Reabrir: só de entregue/concluído/cancelado, sem reembolso
--    registrado; limpa motorista e datas de encerramento, apaga a
--    linha de deliveries (o histórico fica no audit) para o próximo
--    aceite nascer limpo, renova o token guest por 24h e chama o
--    dispatch de novo.
-- ----------------------------------------------------------------------------
create or replace function public.admin_force_job_status(
  p_kind text, p_id uuid, p_target_status text, p_reason text
) returns table (
  kind text, record_id uuid, old_status text, new_status text,
  dispatch_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old_status text;
  v_driver uuid;
  v_refund numeric := 0;
  v_dispatch text := null;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para forçar status (entregas/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_kind = 'order' then
    if p_target_status not in ('delivered', 'cancelled', 'waiting_driver') then
      raise exception 'para entrega, force entregue, cancelado ou reabrir (aguardando motorista)';
    end if;
    select o.status::text, o.driver_id, o.refund_amount
      into v_old_status, v_driver, v_refund
      from public.orders o where o.id = p_id for update;
  elsif p_kind = 'ride' then
    if p_target_status not in ('completed', 'cancelled', 'waiting_driver') then
      raise exception 'para mototáxi, force concluído, cancelado ou reabrir (aguardando motorista)';
    end if;
    select r.status::text, r.driver_id, r.refund_amount
      into v_old_status, v_driver, v_refund
      from public.rides r where r.id = p_id for update;
  else
    raise exception 'tipo inválido';
  end if;
  if v_old_status is null then
    raise exception 'pedido/corrida não encontrado';
  end if;
  if v_old_status = p_target_status
     or (p_target_status = 'waiting_driver'
         and v_old_status in ('created', 'requested', 'waiting_driver')) then
    raise exception 'já está neste estado (%): nada a forçar', v_old_status;
  end if;

  if p_target_status in ('delivered', 'completed') then
    if v_old_status = 'cancelled' then
      raise exception 'está cancelado: reabra antes de forçar entregue/concluído';
    end if;
    if p_kind = 'order' then
      update public.orders o
         set status = 'delivered', delivered_at = now(),
             counter_offer_required = false,
             accepted_at = coalesce(o.accepted_at,
               case when v_driver is not null then now() end),
             guest_token_expires_at = case
               when o.guest_tracking_token_hash is not null
               then least(coalesce(o.guest_token_expires_at,
                                   now() + interval '2 hours'),
                          now() + interval '2 hours')
               else o.guest_token_expires_at end
       where o.id = p_id;
      if v_driver is not null then
        insert into public.deliveries (order_id, driver_id, status, delivered_at)
        values (p_id, v_driver, 'delivered', now())
        on conflict (order_id) do update
          set driver_id = excluded.driver_id, status = 'delivered',
              delivered_at = now();
      end if;
    else
      update public.rides r
         set status = 'completed', completed_at = now(),
             counter_offer_required = false,
             accepted_at = coalesce(r.accepted_at,
               case when v_driver is not null then now() end),
             started_at = coalesce(r.started_at, now()),
             guest_token_expires_at = case
               when r.guest_tracking_token_hash is not null
               then least(coalesce(r.guest_token_expires_at,
                                   now() + interval '2 hours'),
                          now() + interval '2 hours')
               else r.guest_token_expires_at end
       where r.id = p_id;
    end if;
    update public.dispatch_offers f
       set status = 'expired', responded_at = now()
     where f.status = 'offered'
       and ((p_kind = 'order' and f.order_id = p_id)
         or (p_kind = 'ride' and f.ride_id = p_id));
    perform public.admin_manual_recount_driver(v_driver, p_kind);

  elsif p_target_status = 'cancelled' then
    if v_old_status in ('delivered', 'completed') then
      raise exception 'já entregue/concluído: reabra antes de cancelar';
    end if;
    if p_kind = 'order' then
      update public.orders o
         set status = 'cancelled', cancelled_at = now(),
             counter_offer_required = false,
             cancel_reason = v_reason, cancelled_by = auth.uid(),
             guest_token_expires_at = case
               when o.guest_tracking_token_hash is not null
               then least(coalesce(o.guest_token_expires_at,
                                   now() + interval '2 hours'),
                          now() + interval '2 hours')
               else o.guest_token_expires_at end
       where o.id = p_id;
      update public.deliveries d set status = 'cancelled'
       where d.order_id = p_id and d.status not in ('delivered', 'cancelled');
    else
      update public.rides r
         set status = 'cancelled', cancelled_at = now(),
             counter_offer_required = false,
             cancel_reason = v_reason, cancelled_by = auth.uid(),
             guest_token_expires_at = case
               when r.guest_tracking_token_hash is not null
               then least(coalesce(r.guest_token_expires_at,
                                   now() + interval '2 hours'),
                          now() + interval '2 hours')
               else r.guest_token_expires_at end
       where r.id = p_id;
    end if;
    update public.dispatch_offers f
       set status = 'expired', responded_at = now()
     where f.status = 'offered'
       and ((p_kind = 'order' and f.order_id = p_id)
         or (p_kind = 'ride' and f.ride_id = p_id));

  else -- waiting_driver: reabrir
    if v_old_status not in ('delivered', 'completed', 'cancelled') then
      raise exception 'só reabre pedido entregue/concluído ou cancelado (atual: %)',
        v_old_status;
    end if;
    if coalesce(v_refund, 0) > 0 then
      raise exception 'há reembolso registrado: não reabre, crie um pedido manual novo';
    end if;
    if p_kind = 'order' then
      update public.orders o
         set status = 'waiting_driver', driver_id = null,
             accepted_at = null, delivered_at = null,
             cancelled_at = null, cancel_reason = null,
             cancelled_by = null, counter_offer_required = false,
             guest_token_expires_at = case
               when o.guest_tracking_token_hash is not null
               then greatest(coalesce(o.guest_token_expires_at, now()),
                             now() + interval '24 hours')
               else o.guest_token_expires_at end
       where o.id = p_id;
      delete from public.deliveries d where d.order_id = p_id;
    else
      update public.rides r
         set status = 'waiting_driver', driver_id = null,
             accepted_at = null, completed_at = null,
             cancelled_at = null, cancel_reason = null,
             cancelled_by = null, counter_offer_required = false,
             guest_token_expires_at = case
               when r.guest_tracking_token_hash is not null
               then greatest(coalesce(r.guest_token_expires_at, now()),
                             now() + interval '24 hours')
               else r.guest_token_expires_at end
       where r.id = p_id;
    end if;
    perform public.admin_manual_recount_driver(v_driver, p_kind);
    if to_regprocedure('public.dispatch_next_internal(uuid,uuid)') is not null then
      execute 'select dispatch_status from public.dispatch_next_internal($1, $2)'
        into v_dispatch
        using case when p_kind = 'order' then p_id end,
              case when p_kind = 'ride' then p_id end;
    end if;
  end if;

  perform public.audit_write(auth.uid(), 'admin_forced_job_status',
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    jsonb_build_object('status', v_old_status, 'driver_id', v_driver),
    jsonb_build_object('status', p_target_status, 'reason', v_reason,
                       'dispatch_status', v_dispatch));
  return query select p_kind, p_id, v_old_status, p_target_status, v_dispatch;
end;
$$;
revoke all on function public.admin_force_job_status(text, uuid, text, text)
  from public, anon;
grant execute on function public.admin_force_job_status(text, uuid, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 7) Corrigir endereço e/ou valor, com antes/depois no audit.
--    Regras:
--    - cancelado não corrige (reabra ou crie manual novo);
--    - entregue/concluído: endereço não muda (histórico); valor só
--      se o pagamento ainda não foi confirmado;
--    - pagamento confirmado (paid) barra mudar valor: a diferença
--      vira desconto/reembolso registrado, não reescrita do total;
--    - split explícito só os dois juntos somando o total; sem ele,
--      split proporcional da tabela ativa;
--    - pagamento pendente acompanha o valor corrigido.
-- ----------------------------------------------------------------------------
create or replace function public.admin_correct_job(
  p_kind text, p_id uuid,
  p_origin_address text default null,
  p_destination_address text default null,
  p_new_total numeric default null,
  p_driver_amount numeric default null,
  p_company_amount numeric default null,
  p_reason text default null
) returns table (
  kind text, record_id uuid,
  price_total numeric, driver_amount numeric, company_amount numeric
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_status text;
  v_old_origin text;
  v_old_dest text;
  v_old_total numeric;
  v_old_driver_amt numeric;
  v_old_company_amt numeric;
  v_discount numeric := 0;
  v_new_origin text := nullif(btrim(coalesce(p_origin_address, '')), '');
  v_new_dest text := nullif(btrim(coalesce(p_destination_address, '')), '');
  v_total numeric;
  v_driver_amt numeric;
  v_company_amt numeric;
  v_split record;
  v_paid boolean := false;
  v_payments_updated int := 0;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para corrigir pedido (entregas/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if v_new_origin is null and v_new_dest is null
     and p_new_total is null and p_driver_amount is null
     and p_company_amount is null then
    raise exception 'nada para corrigir: informe endereço novo e/ou valor novo';
  end if;
  if (v_new_origin is not null
      and char_length(v_new_origin) not between 5 and 500)
     or (v_new_dest is not null
         and char_length(v_new_dest) not between 5 and 500) then
    raise exception 'endereço corrigido inválido (5 a 500 caracteres)';
  end if;
  if (p_driver_amount is null) <> (p_company_amount is null) then
    raise exception 'split explícito exige parte do motorista E da empresa';
  end if;

  if p_kind = 'order' then
    select o.status::text, o.pickup_address, o.dropoff_address,
           o.price_total, o.driver_amount, o.company_amount,
           o.discount_amount
      into v_status, v_old_origin, v_old_dest,
           v_old_total, v_old_driver_amt, v_old_company_amt, v_discount
      from public.orders o where o.id = p_id for update;
  elsif p_kind = 'ride' then
    select r.status::text, r.origin_address, r.destination_address,
           r.price_total, r.driver_amount, r.company_amount,
           r.discount_amount
      into v_status, v_old_origin, v_old_dest,
           v_old_total, v_old_driver_amt, v_old_company_amt, v_discount
      from public.rides r where r.id = p_id for update;
  else
    raise exception 'tipo inválido';
  end if;
  if v_status is null then
    raise exception 'pedido/corrida não encontrado';
  end if;
  if v_status = 'cancelled' then
    raise exception 'pedido cancelado não se corrige: reabra ou crie um manual novo';
  end if;
  if v_status in ('delivered', 'completed')
     and (v_new_origin is not null or v_new_dest is not null) then
    raise exception 'já entregue/concluído: endereço é histórico e não muda; valor só sem pagamento confirmado';
  end if;

  v_new_origin := coalesce(v_new_origin, v_old_origin);
  v_new_dest := coalesce(v_new_dest, v_old_dest);
  if lower(btrim(v_new_origin)) = lower(btrim(v_new_dest)) then
    raise exception 'origem e destino são o mesmo endereço';
  end if;

  v_total := coalesce(round(p_new_total, 2), v_old_total);
  if p_new_total is null and p_driver_amount is not null then
    v_total := round(p_driver_amount + p_company_amount, 2);
  end if;
  if v_total <= 0 or v_total > 1000 then
    raise exception 'valor total corrigido inválido (maior que zero, até R$ 1.000)';
  end if;
  if coalesce(v_discount, 0) > v_total then
    raise exception 'desconto já registrado é maior que o novo total: confira o desconto antes';
  end if;

  if p_driver_amount is not null then
    v_driver_amt := round(p_driver_amount, 2);
    v_company_amt := round(p_company_amount, 2);
    if v_driver_amt < 0 or v_company_amt < 0 then
      raise exception 'parte do motorista/empresa não pode ser negativa';
    end if;
    if abs(v_driver_amt + v_company_amt - v_total) > 0.005 then
      raise exception 'motorista + empresa tem que somar o total (%)', v_total;
    end if;
  elsif p_new_total is not null then
    select * into v_split from public.admin_manual_split(v_total);
    v_driver_amt := v_split.driver_amount;
    v_company_amt := v_split.company_amount;
  else
    v_driver_amt := v_old_driver_amt;
    v_company_amt := v_old_company_amt;
  end if;

  select exists (select 1 from public.payments pay
                  where pay.status = 'paid'
                    and ((p_kind = 'order' and pay.order_id = p_id)
                      or (p_kind = 'ride' and pay.ride_id = p_id)))
    into v_paid;
  if v_paid and (v_total is distinct from v_old_total
                 or v_driver_amt is distinct from v_old_driver_amt
                 or v_company_amt is distinct from v_old_company_amt) then
    raise exception 'pagamento já confirmado: não reescreve o valor; registre desconto ou reembolso da diferença';
  end if;

  if p_kind = 'order' then
    update public.orders o
       set pickup_address = v_new_origin,
           pickup_lat = case when v_new_origin is distinct from v_old_origin
                             then null else o.pickup_lat end,
           pickup_lng = case when v_new_origin is distinct from v_old_origin
                             then null else o.pickup_lng end,
           dropoff_address = v_new_dest,
           dropoff_lat = case when v_new_dest is distinct from v_old_dest
                              then null else o.dropoff_lat end,
           dropoff_lng = case when v_new_dest is distinct from v_old_dest
                              then null else o.dropoff_lng end,
           price_total = v_total,
           driver_amount = v_driver_amt,
           company_amount = v_company_amt
     where o.id = p_id;
  else
    update public.rides r
       set origin_address = v_new_origin,
           origin_lat = case when v_new_origin is distinct from v_old_origin
                             then null else r.origin_lat end,
           origin_lng = case when v_new_origin is distinct from v_old_origin
                             then null else r.origin_lng end,
           destination_address = v_new_dest,
           destination_lat = case when v_new_dest is distinct from v_old_dest
                                  then null else r.destination_lat end,
           destination_lng = case when v_new_dest is distinct from v_old_dest
                                  then null else r.destination_lng end,
           price_total = v_total,
           driver_amount = v_driver_amt,
           company_amount = v_company_amt
     where r.id = p_id;
  end if;

  update public.payments pay
     set amount = v_total,
         driver_amount = v_driver_amt,
         company_amount = v_company_amt
   where pay.status <> 'paid'
     and ((p_kind = 'order' and pay.order_id = p_id)
       or (p_kind = 'ride' and pay.ride_id = p_id));
  get diagnostics v_payments_updated = row_count;

  perform public.audit_write(auth.uid(), 'admin_corrected_job',
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    jsonb_build_object(
      'status', v_status,
      'origin_address', v_old_origin,
      'destination_address', v_old_dest,
      'price_total', v_old_total,
      'driver_amount', v_old_driver_amt,
      'company_amount', v_old_company_amt),
    jsonb_build_object(
      'origin_address', v_new_origin,
      'destination_address', v_new_dest,
      'price_total', v_total,
      'driver_amount', v_driver_amt,
      'company_amount', v_company_amt,
      'payments_pending_updated', v_payments_updated,
      'reason', v_reason));
  return query select p_kind, p_id, v_total, v_driver_amt, v_company_amt;
end;
$$;
revoke all on function public.admin_correct_job(
  text, uuid, text, text, numeric, numeric, numeric, text)
  from public, anon;
grant execute on function public.admin_correct_job(
  text, uuid, text, text, numeric, numeric, numeric, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 8) Registrar desconto ou reembolso ligado ao pedido/corrida.
--    Desconto acumulado nunca passa do total. Reembolso: com
--    pagamento confirmado, nunca passa do pago menos o já
--    reembolsado; sem pagamento confirmado, registra como devolução
--    pendente para o financeiro conferir (não sai dinheiro daqui:
--    sem gateway, a devolução é manual e o Pacote 3 acerta).
-- ----------------------------------------------------------------------------
create or replace function public.admin_register_job_adjustment(
  p_kind text, p_id uuid,
  p_adjustment_kind text, p_amount numeric, p_reason text
) returns table (
  adjustment_id uuid, kind text, record_id uuid,
  adjustment_kind text, amount numeric,
  discount_amount numeric, refund_amount numeric,
  payout_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_total numeric;
  v_driver uuid;
  v_status text;
  v_discount numeric := 0;
  v_refund numeric := 0;
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_paid_amount numeric := 0;
  v_adjustment_id uuid;
  v_payout text;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para registrar desconto/reembolso (entregas/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_adjustment_kind not in ('discount', 'refund') then
    raise exception 'ajuste inválido: desconto ou reembolso';
  end if;
  if v_amount <= 0 then
    raise exception 'valor do desconto/reembolso tem que ser maior que zero';
  end if;

  if p_kind = 'order' then
    select o.price_total, o.driver_id, o.discount_amount, o.refund_amount,
           o.status::text
      into v_total, v_driver, v_discount, v_refund, v_status
      from public.orders o where o.id = p_id for update;
  elsif p_kind = 'ride' then
    select r.price_total, r.driver_id, r.discount_amount, r.refund_amount,
           r.status::text
      into v_total, v_driver, v_discount, v_refund, v_status
      from public.rides r where r.id = p_id for update;
  else
    raise exception 'tipo inválido';
  end if;
  if v_total is null then
    raise exception 'pedido/corrida não encontrado';
  end if;

  if p_adjustment_kind = 'discount' then
    if v_status = 'cancelled' then
      raise exception 'pedido cancelado não ganha desconto: registre reembolso se houve pagamento';
    end if;
    if coalesce(v_discount, 0) + v_amount > v_total then
      raise exception 'desconto acumulado passaria do total (%)', v_total;
    end if;
    v_discount := coalesce(v_discount, 0) + v_amount;
    v_payout := 'settled'; -- custo da empresa, fora do repasse
  else
    select coalesce(sum(pay.amount), 0) into v_paid_amount
      from public.payments pay
     where pay.status = 'paid'
       and ((p_kind = 'order' and pay.order_id = p_id)
         or (p_kind = 'ride' and pay.ride_id = p_id));
    if v_paid_amount > 0
       and coalesce(v_refund, 0) + v_amount > v_paid_amount then
      raise exception 'reembolso acumulado passaria do valor pago (%)',
        v_paid_amount;
    end if;
    if v_paid_amount = 0
       and coalesce(v_refund, 0) + v_amount > v_total then
      raise exception 'reembolso acumulado passaria do total (%)', v_total;
    end if;
    v_refund := coalesce(v_refund, 0) + v_amount;
    v_payout := 'pending'; -- devolução manual pendente
  end if;

  if p_kind = 'order' then
    update public.orders o
       set discount_amount = v_discount, refund_amount = v_refund
     where o.id = p_id;
  else
    update public.rides r
       set discount_amount = v_discount, refund_amount = v_refund
     where r.id = p_id;
  end if;

  insert into public.financial_adjustments (
    driver_id, order_id, ride_id, kind, amount, reason,
    created_by, payout_status, settled_at, settled_by
  ) values (
    v_driver,
    case when p_kind = 'order' then p_id end,
    case when p_kind = 'ride' then p_id end,
    p_adjustment_kind, -v_amount, v_reason,
    auth.uid(), v_payout,
    case when v_payout = 'settled' then now() end,
    case when v_payout = 'settled' then auth.uid() end
  ) returning id into v_adjustment_id;

  perform public.audit_write(auth.uid(),
    case when p_adjustment_kind = 'discount'
         then 'admin_job_discount_registered'
         else 'admin_job_refund_registered' end,
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    jsonb_build_object('discount_amount',
                         case when p_adjustment_kind = 'discount'
                              then v_discount - v_amount end,
                       'refund_amount',
                         case when p_adjustment_kind = 'refund'
                              then v_refund - v_amount end),
    jsonb_build_object('adjustment_id', v_adjustment_id,
                       'amount', v_amount,
                       'discount_amount', v_discount,
                       'refund_amount', v_refund,
                       'paid_amount', v_paid_amount,
                       'payment_confirmed', v_paid_amount > 0,
                       'payout_status', v_payout,
                       'reason', v_reason));
  return query select v_adjustment_id, p_kind, p_id,
    p_adjustment_kind, v_amount, v_discount, v_refund, v_payout;
end;
$$;
revoke all on function public.admin_register_job_adjustment(
  text, uuid, text, numeric, text) from public, anon;
grant execute on function public.admin_register_job_adjustment(
  text, uuid, text, numeric, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 9) Reatribuir com motivo (a tela usa esta; a antiga
--    admin_reassign_driver continua existindo para compatibilidade).
--    Mesmas validações do Pacote 1 + motivo no audit + deliveries
--    acompanhando o motorista novo.
-- ----------------------------------------------------------------------------
create or replace function public.admin_reassign_driver_manual(
  p_kind text, p_id uuid, p_driver_id uuid, p_reason text
) returns table (
  kind text, record_id uuid, driver_id uuid, previous_driver_id uuid
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old_driver uuid;
  v_status text;
begin
  if not public.admin_can('entregas', 'mexer') then
    raise exception 'sem permissão para reatribuir (entregas/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_kind = 'ride' then
    if to_regprocedure('public.mototaxi_authorized()') is null then
      raise exception 'mototáxi aguarda autorização da Prefeitura';
    end if;
    if not public.mototaxi_authorized() then
      raise exception 'mototáxi aguarda autorização da Prefeitura';
    end if;
  elsif p_kind <> 'order' then
    raise exception 'tipo inválido';
  end if;
  perform public.admin_manual_driver_check(p_kind, p_driver_id, p_id);

  if p_kind = 'order' then
    select o.driver_id, o.status::text into v_old_driver, v_status
      from public.orders o where o.id = p_id for update;
    if v_status is null then raise exception 'entrega não encontrada'; end if;
    if v_old_driver = p_driver_id then
      raise exception 'este já é o motorista da entrega';
    end if;
    update public.orders o
       set driver_id = p_driver_id, status = 'accepted',
           counter_offer_required = false, accepted_at = now()
     where o.id = p_id
       and o.status not in ('delivered', 'cancelled', 'picked_up', 'on_way');
    if not found then
      raise exception 'entrega já coletada ou encerrada: não reatribui';
    end if;
    insert into public.deliveries (order_id, driver_id, status)
    values (p_id, p_driver_id, 'accepted')
    on conflict (order_id) do update
      set driver_id = excluded.driver_id, status = 'accepted',
          picked_up_at = null, delivered_at = null;
  else
    select r.driver_id, r.status::text into v_old_driver, v_status
      from public.rides r where r.id = p_id for update;
    if v_status is null then raise exception 'corrida não encontrada'; end if;
    if v_old_driver = p_driver_id then
      raise exception 'este já é o motorista da corrida';
    end if;
    update public.rides r
       set driver_id = p_driver_id, status = 'accepted',
           counter_offer_required = false, accepted_at = now()
     where r.id = p_id
       and r.status not in ('completed', 'cancelled', 'in_progress');
    if not found then
      raise exception 'corrida já em andamento ou encerrada: não reatribui';
    end if;
  end if;
  update public.dispatch_offers f
     set status = 'expired', responded_at = now()
   where f.status = 'offered'
     and ((p_kind = 'order' and f.order_id = p_id)
       or (p_kind = 'ride' and f.ride_id = p_id));

  perform public.audit_write(auth.uid(), 'admin_reassigned_driver_manual',
    case when p_kind = 'order' then 'orders' else 'rides' end, p_id,
    jsonb_build_object('driver_id', v_old_driver, 'status', v_status),
    jsonb_build_object('driver_id', p_driver_id, 'reason', v_reason));
  return query select p_kind, p_id, p_driver_id, v_old_driver;
end;
$$;
revoke all on function public.admin_reassign_driver_manual(
  text, uuid, uuid, text) from public, anon;
grant execute on function public.admin_reassign_driver_manual(
  text, uuid, uuid, text) to authenticated;

commit;

-- ============================================================================
-- VERIFICAÇÃO (rode depois, se quiser; nada aqui altera dado):
--
-- 1) Funções novas existem:
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and proname in ('admin_create_manual_job', 'admin_force_job_status',
--        'admin_correct_job', 'admin_register_job_adjustment',
--        'admin_reassign_driver_manual')
--    order by 1;
--   -- Esperado: as 5 funções acima.
--
-- 2) Colunas e tabela novas:
--   select column_name from information_schema.columns
--    where table_schema = 'public' and table_name = 'orders'
--      and (column_name like 'manual%'
--           or column_name in ('discount_amount', 'refund_amount'));
--   select count(*) from public.financial_adjustments;
--
-- 3) Como cada cargo, LOGADO NO APP/API como esse usuário (no SQL
--    Editor auth.uid() é NULL e admin_can volta false):
--   select public.admin_can('entregas', 'mexer'),
--          public.admin_can('financeiro', 'ver');
--
-- 4) Teste manual com dado de teste: criar pedido manual por
--    WhatsApp com distância (preço da tabela), outro com valor
--    manual sem distância, atribuir motorista, forçar entregue,
--    registrar desconto e reembolso, corrigir endereço/valor sem
--    pagamento confirmado e conferir o audit_log de cada passo.
-- ============================================================================
