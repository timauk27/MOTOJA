-- MotoJá — Pacote 3: poderes manuais do admin sobre FINANCEIRO
-- (lançamento manual bônus/multa/ajuste, liquidar ajuste, confirmar
-- Pix com referência + motivo, acerto semanal com ajustes) e sobre
-- CLIENTES (editar nome/telefone, arquivar, anonimizar LGPD)
-- Data: 2026-12-15
-- RODAR MANUALMENTE no Supabase (SQL Editor), arquivo inteiro de uma
-- vez, com o Tiago presente. NÃO foi executada automaticamente.
-- Roteiro, limites e ordem completa: docs/poderes-manuais-admin.md
--
-- PRÉ-REQUISITOS (nesta ordem, se ainda não rodaram):
--   base P0 (audit_write/audit_log) + dispatch + seguranca
--   1) migration-subdominios-publico.sql
--   2) migration-gestao-motoristas-2026-12-14.sql
--      (telefone_valido e validações do cadastro)
--   3) migration-usuarios-niveis-2026-12-14.sql
--      (admin_level/cargo, blocked_*, admin_user_notes)
--   4) migration-admin-permissoes-mfa-2026-12-14.sql (admin_can)
--   5) migration-gestao-admin-2026-12-14.sql
--      (payments confirmed_*/proof_note/payout_*, admin_confirm_pix,
--       admin_set_payout_paid, support_tickets category/resolution)
--   6) migration-bastidores-2026-12-14.sql
--   7) migration-poderes-motoristas-2026-12-15.sql      (Pacote 1)
--   8) migration-poderes-pedido-manual-2026-12-15.sql   (Pacote 2:
--      financial_adjustments + admin_manual_reason)
--   9) ESTA migration (Pacote 3)
-- Se faltar admin_can, audit_write, financial_adjustments (Pacote 2),
-- as colunas de gestão de payments ou o Pacote 1, o pré-voo ABORTA
-- sem aplicar nada, nomeando o que falta. Em especial: sem
-- financial_adjustments ela NÃO cria a tabela por conta própria —
-- rode o Pacote 2 antes, para manter a ordem e o desenho único.
-- Rodar de novo uma migration antiga depois desta pode desfazer
-- partes dela (ex.: gestao-admin recria admin_confirm_pix): nesse
-- caso rode esta de novo por último.
--
-- REGRAS DESTE PACOTE
-- - Toda escrita é por RPC security definer com admin_can da área
--   (financeiro/mexer ou usuarios/mexer), motivo obrigatório
--   (admin_manual_reason: 3 a 500 caracteres) e audit_write.
--   Quem só vê não mexe; o servidor repete a trava.
-- - usuarios/mexer é, no admin_can, SÓ do admin total (limitado
--   nunca gerencia usuários): editar/arquivar/anonimizar cliente é
--   poder do total, de propósito. Não é entregas/mexer.
-- - financial_adjustments.amount tem SINAL pelo kind (desenho do
--   Pacote 2): bonus > 0, penalty < 0, adjustment com o sinal
--   informado. Desconto/reembolso de pedido continuam nascendo no
--   Pacote 2 (entregas); aqui só bônus/multa/ajuste do motorista.
-- - Acerto semanal soma repasse das corridas pagas no período +
--   bônus/multas/ajustes com competence_date no período, numa
--   transação só. Desconto/reembolso NÃO entram no repasse
--   (custo da empresa / devolução ao cliente).
-- - Líquido negativo NÃO é fingido como pago: nada é marcado
--   pago/liquidado, o audit registra a tentativa com os totais e
--   a RPC devolve negative=true + warning para a tela avisar.
--   O saldo devedor continua pendente na semana dele (sem
--   transporte automático para a semana seguinte — ver doc).
-- - admin_confirm_pix e admin_set_payout_paid antigas continuam
--   existindo para compatibilidade; a tela usa as novas com motivo.
-- - Cliente com cadastro de motorista NÃO é mexido por aqui:
--   arquivar/anonimizar/editar motorista é o fluxo do Pacote 1
--   (tela Motoristas). Conta de admin e a própria conta também não.
-- - Anonimizar cliente não apaga o login no Supabase Auth (SQL não
--   faz isso com segurança): perfil desativado e sem dado
--   identificável; remover no painel Auth é passo manual.
-- Idempotente onde dá: rodar de novo não apaga lançamento, não
-- desliquida ajuste, não desarquiva nem desanonimiza ninguém.

begin;
set local lock_timeout = '5s';

-- ----------------------------------------------------------------------------
-- 0) Pré-voo: sem trava fina, auditoria, Pacote 2 ou gestão, aborta tudo.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql (admin_can não existe)';
  end if;
  if to_regprocedure('public.audit_write(uuid,text,text,uuid,jsonb,jsonb)') is null then
    raise exception 'rode antes a migration P0 (audit_write não existe)';
  end if;
  if to_regclass('public.financial_adjustments') is null then
    raise exception 'rode antes migration-poderes-pedido-manual-2026-12-15.sql (Pacote 2: financial_adjustments não existe; o Pacote 3 não cria a tabela fora de ordem)';
  end if;
  if to_regprocedure('public.admin_manual_reason(text)') is null then
    raise exception 'rode antes migration-poderes-pedido-manual-2026-12-15.sql (Pacote 2: admin_manual_reason não existe)';
  end if;
  if to_regprocedure('public.admin_confirm_pix(text,uuid,text)') is null
     or to_regprocedure('public.admin_set_payout_paid(uuid,boolean,timestamptz,timestamptz,uuid)') is null then
    raise exception 'rode antes migration-gestao-admin-2026-12-14.sql (admin_confirm_pix/admin_set_payout_paid não existem)';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'payments'
         and column_name in ('confirmed_by', 'confirmed_at', 'proof_note',
                             'payout_status', 'payout_paid_at',
                             'payout_paid_by', 'driver_id', 'driver_amount',
                             'paid_at', 'status')) < 10 then
    raise exception 'rode antes migration-gestao-admin-2026-12-14.sql (colunas de gestão de payments incompletas)';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'financial_adjustments'
         and column_name in ('driver_id', 'order_id', 'ride_id', 'kind',
                             'amount', 'reason', 'created_by',
                             'payout_status', 'settled_at', 'settled_by',
                             'created_at')) < 11 then
    raise exception 'financial_adjustments incompleta: confira migration-poderes-pedido-manual-2026-12-15.sql (Pacote 2)';
  end if;
  if to_regprocedure('public.telefone_valido(text)') is null then
    raise exception 'rode antes migration-gestao-motoristas-2026-12-14.sql (telefone_valido não existe)';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'profiles'
         and column_name in ('anonymized_at', 'anonymized_by',
                             'blocked_reason', 'blocked_at',
                             'admin_level')) < 5
     or (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'drivers'
            and column_name in ('archived_at', 'anonymized_at')) < 2 then
    raise exception 'rode antes migration-usuarios-niveis-2026-12-14.sql e migration-poderes-motoristas-2026-12-15.sql (Pacote 1: anonymized_*/blocked_*/archived_* incompletos)';
  end if;
  if to_regclass('public.support_tickets') is null
     or to_regclass('public.admin_user_notes') is null
     or to_regclass('public.orders') is null
     or to_regclass('public.rides') is null
     or to_regclass('public.drivers') is null
     or to_regclass('public.profiles') is null then
    raise exception 'tabelas base não existem: confira as migrations anteriores (support_tickets/admin_user_notes/orders/rides/drivers/profiles)';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1) Colunas novas
--    financial_adjustments.competence_date: a que semana/período o
--    lançamento pertence (pode ser lançado hoje valendo para a
--    semana passada). Linhas antigas do Pacote 2 ganham a data de
--    criação (fuso America/Sao_Paulo).
--    profiles.archived_*: arquivar CLIENTE (conta) — diferente de
--    arquivar motorista (drivers.archived_*, Pacote 1, que não mexe
--    na conta). anonymized_* já vem do Pacote 1; repetido aqui com
--    "if not exists" só por segurança do desenho.
-- ----------------------------------------------------------------------------
alter table public.financial_adjustments
  add column if not exists competence_date date;
update public.financial_adjustments
   set competence_date = (created_at at time zone 'America/Sao_Paulo')::date
 where competence_date is null;
comment on column public.financial_adjustments.competence_date is
  'Data de competência do lançamento (a que período/semana ele pertence no acerto). NULL só em linha antiga não migrada; RPCs novas sempre gravam. Desconto/reembolso do Pacote 2 ganham a data de criação no backfill do Pacote 3.';
create index if not exists idx_financial_adjustments_driver_competence
  on public.financial_adjustments (driver_id, competence_date, payout_status);

alter table public.profiles
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references public.profiles (id) on delete set null,
  add column if not exists archive_reason text,
  add column if not exists anonymized_at timestamptz,
  add column if not exists anonymized_by uuid references public.profiles (id) on delete set null;
comment on column public.profiles.archived_at is
  'Cliente arquivado pelo admin total (Pacote 3): conta inativa, fora de operação, histórico preservado. Desarquivar reativa, salvo bloqueio separado (blocked_at). Arquivar MOTORISTA é drivers.archived_at (Pacote 1) e não arquiva a conta.';
create index if not exists idx_profiles_archived
  on public.profiles (archived_at) where archived_at is not null;

-- ----------------------------------------------------------------------------
-- 2) Lançamento manual: bônus / multa / ajuste do motorista
--    Valor COM SINAL validado pelo kind. Nasce pending (aguardando
--    acerto/liquidação). Desconto/reembolso não nascem aqui.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_add_financial_adjustment(uuid, text, numeric, text, date);
create or replace function public.admin_add_financial_adjustment(
  p_driver_id uuid,
  p_kind text,                 -- bonus | penalty | adjustment
  p_amount numeric,            -- com sinal: bonus +, penalty -, adjustment ±
  p_reason text,
  p_competence_date date default null
) returns table (
  adjustment_id uuid, driver_id uuid, kind text, amount numeric,
  competence_date date, payout_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_competence date := coalesce(p_competence_date,
    (now() at time zone 'America/Sao_Paulo')::date);
  v_driver public.drivers%rowtype;
  v_id uuid;
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para lançamento manual (financeiro/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_kind not in ('bonus', 'penalty', 'adjustment') then
    raise exception 'lançamento manual é bônus, multa ou ajuste do motorista; desconto/reembolso de pedido nasce na tela de Entregas (Pacote 2)';
  end if;
  if v_amount = 0 then
    raise exception 'valor do lançamento não pode ser zero';
  end if;
  if abs(v_amount) > 50000 then
    raise exception 'valor do lançamento acima do teto de segurança (R$ 50.000): confira se não digitou zero a mais';
  end if;
  if p_kind = 'bonus' and v_amount < 0 then
    raise exception 'bônus é valor positivo (a mais para o motorista); para descontar, use multa ou ajuste negativo';
  end if;
  if p_kind = 'penalty' and v_amount > 0 then
    raise exception 'multa é valor negativo (desconta do repasse); confira o sinal';
  end if;
  if v_competence < date '2020-01-01'
     or v_competence > (now() at time zone 'America/Sao_Paulo')::date + 366 then
    raise exception 'data de competência fora do intervalo aceito';
  end if;
  select * into v_driver from public.drivers d where d.id = p_driver_id;
  if not found then
    raise exception 'motorista não encontrado: lançamento manual é para motorista cadastrado';
  end if;
  if v_driver.anonymized_at is not null then
    raise exception 'motorista anonimizado não recebe lançamento novo';
  end if;

  insert into public.financial_adjustments (
    driver_id, kind, amount, reason, created_by,
    payout_status, competence_date
  ) values (
    p_driver_id, p_kind, v_amount, v_reason, auth.uid(),
    'pending', v_competence
  ) returning id into v_id;

  perform public.audit_write(auth.uid(), 'financial_adjustment_added',
    'financial_adjustments', v_id, null,
    jsonb_build_object('driver_id', p_driver_id, 'kind', p_kind,
                       'amount', v_amount,
                       'competence_date', v_competence,
                       'reason', v_reason));
  return query select v_id, p_driver_id, p_kind, v_amount,
    v_competence, 'pending'::text;
end;
$$;
revoke all on function public.admin_add_financial_adjustment(uuid, text, numeric, text, date)
  from public, anon;
grant execute on function public.admin_add_financial_adjustment(uuid, text, numeric, text, date)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 3) Marcar ajuste liquidado / voltar para pendente (um por vez)
--    Vale para bônus/multa/ajuste (acertado com o motorista) e
--    reembolso (devolução ao cliente feita na mão). Desconto é
--    custo da empresa e já nasce liquidado: não mexe aqui.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_set_adjustment_settled(uuid, boolean, text);
create or replace function public.admin_set_adjustment_settled(
  p_adjustment_id uuid, p_settled boolean, p_reason text
) returns table (
  adjustment_id uuid, driver_id uuid, kind text, amount numeric,
  payout_status text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old public.financial_adjustments%rowtype;
  v_new_status text := case when coalesce(p_settled, false)
                            then 'settled' else 'pending' end;
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para liquidar ajuste (financeiro/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  select * into v_old from public.financial_adjustments a
   where a.id = p_adjustment_id for update;
  if not found then raise exception 'lançamento não encontrado'; end if;
  if v_old.kind = 'discount' then
    raise exception 'desconto é custo da empresa e já nasce liquidado: não entra nem sai do repasse por aqui';
  end if;
  if v_old.payout_status = 'cancelled' then
    raise exception 'lançamento cancelado não liquida nem reabre por aqui';
  end if;
  if v_old.payout_status = v_new_status then
    raise exception 'lançamento já está %', case when v_new_status = 'settled'
      then 'liquidado' else 'pendente' end;
  end if;

  update public.financial_adjustments
     set payout_status = v_new_status,
         settled_at = case when v_new_status = 'settled' then now() end,
         settled_by = case when v_new_status = 'settled' then auth.uid() end
   where id = p_adjustment_id;

  perform public.audit_write(auth.uid(),
    case when v_new_status = 'settled'
         then 'financial_adjustment_settled'
         else 'financial_adjustment_reopened' end,
    'financial_adjustments', p_adjustment_id,
    jsonb_build_object('payout_status', v_old.payout_status),
    jsonb_build_object('payout_status', v_new_status,
                       'driver_id', v_old.driver_id,
                       'kind', v_old.kind, 'amount', v_old.amount,
                       'reason', v_reason));
  return query select p_adjustment_id, v_old.driver_id, v_old.kind,
    v_old.amount, v_new_status;
end;
$$;
revoke all on function public.admin_set_adjustment_settled(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_set_adjustment_settled(uuid, boolean, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 4) Confirmar Pix com referência + motivo (a tela usa esta)
--    Wrapper compatível: chama a admin_confirm_pix existente (que
--    continua valendo para quem já usa) e grava um segundo audit
--    com o motivo. Referência do comprovante passa a ser
--    obrigatória nesta versão.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_confirm_pix_with_reason(text, uuid, text, text);
create or replace function public.admin_confirm_pix_with_reason(
  p_kind text, p_id uuid, p_proof_note text, p_reason text
) returns table (payment_id uuid, amount numeric)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_proof text := nullif(btrim(coalesce(p_proof_note, '')), '');
  v_payment uuid;
  v_amount numeric;
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para confirmar Pix (financeiro/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if v_proof is null or char_length(v_proof) < 3 then
    raise exception 'referência do comprovante obrigatória para confirmar Pix (ex.: Pix 15/12 21:03, nome de quem pagou)';
  end if;
  if char_length(v_proof) > 300 then
    raise exception 'referência do comprovante muito longa (máx. 300)';
  end if;

  select c.payment_id, c.amount into v_payment, v_amount
    from public.admin_confirm_pix(p_kind, p_id, v_proof) c;

  perform public.audit_write(auth.uid(), 'pix_confirmed_manual_with_reason',
    'payments', v_payment, null,
    jsonb_build_object('kind', p_kind, 'record_id', p_id,
                       'amount', v_amount, 'proof_note', v_proof,
                       'reason', v_reason));
  return query select v_payment, v_amount;
end;
$$;
revoke all on function public.admin_confirm_pix_with_reason(text, uuid, text, text)
  from public, anon;
grant execute on function public.admin_confirm_pix_with_reason(text, uuid, text, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 5) Acerto semanal: corridas + bônus/multas/ajustes, numa transação
--    p_paid=true marca payments pendentes do período como pagos e
--    ajustes pendentes do período como liquidados. p_paid=false
--    desfaz (volta os dois para pendente). Totais devolvidos são
--    do período inteiro (não só do que mudou nesta chamada).
--    Líquido negativo com p_paid=true: NÃO marca nada como pago,
--    registra no audit e devolve negative/warning.
-- ----------------------------------------------------------------------------
drop function if exists public.admin_weekly_settlement(uuid, timestamptz, timestamptz, boolean, text);
create or replace function public.admin_weekly_settlement(
  p_driver_id uuid,
  p_from timestamptz, p_to timestamptz,
  p_paid boolean, p_reason text
) returns table (
  driver_id uuid, period_from timestamptz, period_to timestamptz,
  paid boolean, rides_count integer, rides_total numeric,
  bonus_total numeric, penalty_total numeric, adjustments_total numeric,
  net_total numeric, payments_updated integer,
  adjustments_updated integer, negative boolean, warning text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_from_date date;
  v_to_date date;
  v_rides_count integer := 0;
  v_rides_total numeric := 0;
  v_bonus numeric := 0;
  v_penalty numeric := 0;
  v_adjustments numeric := 0;
  v_net numeric := 0;
  v_payments_updated integer := 0;
  v_adjustments_updated integer := 0;
  v_negative boolean := false;
  v_warning text := null;
begin
  if not public.admin_can('financeiro', 'mexer') then
    raise exception 'sem permissão para acerto semanal (financeiro/mexer)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'período do acerto inválido: informe início e fim, com fim depois do início';
  end if;
  if p_to - p_from > interval '92 days' then
    raise exception 'período do acerto longo demais (máx. 92 dias): acerte semana a semana';
  end if;
  if not exists (select 1 from public.drivers d where d.id = p_driver_id) then
    raise exception 'motorista não encontrado para o acerto';
  end if;
  v_from_date := (p_from at time zone 'America/Sao_Paulo')::date;
  v_to_date := (p_to at time zone 'America/Sao_Paulo')::date;

  -- Trava as linhas do período antes de somar/marcar (sem corrida
  -- com outro acerto ou liquidação individual ao mesmo tempo).
  perform 1 from public.payments p
   where p.driver_id = p_driver_id and p.status = 'paid'
     and p.paid_at >= p_from and p.paid_at < p_to
   for update;
  perform 1 from public.financial_adjustments a
   where a.driver_id = p_driver_id
     and a.kind in ('bonus', 'penalty', 'adjustment')
     and coalesce(a.competence_date,
           (a.created_at at time zone 'America/Sao_Paulo')::date)
         >= v_from_date
     and coalesce(a.competence_date,
           (a.created_at at time zone 'America/Sao_Paulo')::date)
         < v_to_date
   for update;

  select count(*)::integer, coalesce(sum(p.driver_amount), 0)
    into v_rides_count, v_rides_total
    from public.payments p
   where p.driver_id = p_driver_id and p.status = 'paid'
     and p.paid_at >= p_from and p.paid_at < p_to;

  select coalesce(sum(a.amount) filter (where a.kind = 'bonus'), 0),
         coalesce(sum(a.amount) filter (where a.kind = 'penalty'), 0),
         coalesce(sum(a.amount) filter (where a.kind = 'adjustment'), 0)
    into v_bonus, v_penalty, v_adjustments
    from public.financial_adjustments a
   where a.driver_id = p_driver_id
     and a.kind in ('bonus', 'penalty', 'adjustment')
     and a.payout_status <> 'cancelled'
     and coalesce(a.competence_date,
           (a.created_at at time zone 'America/Sao_Paulo')::date)
         >= v_from_date
     and coalesce(a.competence_date,
           (a.created_at at time zone 'America/Sao_Paulo')::date)
         < v_to_date;

  v_net := round(v_rides_total + v_bonus + v_penalty + v_adjustments, 2);
  v_negative := v_net < 0;

  if coalesce(p_paid, false) and v_negative then
    -- Não finge pagamento: registra e avisa. Tudo continua pendente.
    v_warning := 'Líquido negativo no período: nada foi marcado como pago. '
      || 'O saldo devedor continua pendente nesta semana; compense com '
      || 'lançamento/acerto combinado com o motorista antes de marcar pago.';
    perform public.audit_write(auth.uid(), 'weekly_settlement_negative',
      'drivers', p_driver_id, null,
      jsonb_build_object('from', p_from, 'to', p_to,
                         'rides_count', v_rides_count,
                         'rides_total', v_rides_total,
                         'bonus_total', v_bonus,
                         'penalty_total', v_penalty,
                         'adjustments_total', v_adjustments,
                         'net_total', v_net,
                         'reason', v_reason));
    return query select p_driver_id, p_from, p_to, false,
      v_rides_count, round(v_rides_total, 2), round(v_bonus, 2),
      round(v_penalty, 2), round(v_adjustments, 2), v_net,
      0, 0, true, v_warning;
    return;
  end if;

  with upd as (
    update public.payments p
       set payout_status = case when p_paid then 'paid' else 'pending' end,
           payout_paid_at = case when p_paid then now() end,
           payout_paid_by = case when p_paid then auth.uid() end
     where p.driver_id = p_driver_id and p.status = 'paid'
       and p.paid_at >= p_from and p.paid_at < p_to
       and p.payout_status is distinct from
           case when p_paid then 'paid' else 'pending' end
    returning p.id
  )
  select count(*)::integer into v_payments_updated from upd;

  with upd as (
    update public.financial_adjustments a
       set payout_status = case when p_paid then 'settled' else 'pending' end,
           settled_at = case when p_paid then now() end,
           settled_by = case when p_paid then auth.uid() end
     where a.driver_id = p_driver_id
       and a.kind in ('bonus', 'penalty', 'adjustment')
       and a.payout_status <> 'cancelled'
       and coalesce(a.competence_date,
             (a.created_at at time zone 'America/Sao_Paulo')::date)
           >= v_from_date
       and coalesce(a.competence_date,
             (a.created_at at time zone 'America/Sao_Paulo')::date)
           < v_to_date
       and a.payout_status is distinct from
           case when p_paid then 'settled' else 'pending' end
    returning a.id
  )
  select count(*)::integer into v_adjustments_updated from upd;

  if coalesce(p_paid, false)
     and v_payments_updated = 0 and v_adjustments_updated = 0 then
    v_warning := 'Nada pendente neste período: corridas e lançamentos já estavam pagos/liquidados.';
  end if;

  perform public.audit_write(auth.uid(),
    case when p_paid then 'weekly_settlement_paid'
         else 'weekly_settlement_reopened' end,
    'drivers', p_driver_id, null,
    jsonb_build_object('from', p_from, 'to', p_to,
                       'rides_count', v_rides_count,
                       'rides_total', v_rides_total,
                       'bonus_total', v_bonus,
                       'penalty_total', v_penalty,
                       'adjustments_total', v_adjustments,
                       'net_total', v_net,
                       'payments_updated', v_payments_updated,
                       'adjustments_updated', v_adjustments_updated,
                       'reason', v_reason));
  return query select p_driver_id, p_from, p_to, coalesce(p_paid, false),
    v_rides_count, round(v_rides_total, 2), round(v_bonus, 2),
    round(v_penalty, 2), round(v_adjustments, 2), v_net,
    v_payments_updated, v_adjustments_updated, v_negative, v_warning;
end;
$$;
revoke all on function public.admin_weekly_settlement(uuid, timestamptz, timestamptz, boolean, text)
  from public, anon;
grant execute on function public.admin_weekly_settlement(uuid, timestamptz, timestamptz, boolean, text)
  to authenticated;

-- ----------------------------------------------------------------------------
-- 6) Clientes: guarda comum (repetida em cada RPC, sem helper exposto)
--    usuarios/mexer = só admin total no admin_can. Motorista (linha
--    em drivers ou role driver) usa o Pacote 1; admin/loja não são
--    cliente aqui; a própria conta não é arquivada/anonimizada.
-- ----------------------------------------------------------------------------

-- 6a) Editar nome/telefone do cliente (nunca e-mail nem nível)
drop function if exists public.admin_update_customer(uuid, text, text, text);
create or replace function public.admin_update_customer(
  p_customer_id uuid, p_full_name text, p_phone text, p_reason text
) returns table (customer_id uuid, full_name text, phone text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old public.profiles%rowtype;
  v_name text := nullif(btrim(coalesce(p_full_name, '')), '');
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '');
begin
  if not public.admin_can('usuarios', 'mexer') then
    raise exception 'sem permissão para editar cliente (usuarios/mexer: só admin total)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'nome do cliente obrigatório (2 a 120 caracteres)';
  end if;
  if v_phone is not null then
    if not public.telefone_valido(v_phone) then
      raise exception 'telefone inválido: informe DDD + número';
    end if;
    if char_length(v_phone) in (12, 13) and left(v_phone, 2) = '55' then
      v_phone := substr(v_phone, 3);
    end if;
  end if;
  select * into v_old from public.profiles p
   where p.id = p_customer_id for update;
  if not found then raise exception 'cliente não encontrado'; end if;
  if v_old.role = 'admin' then
    raise exception 'conta de admin não é editada como cliente';
  end if;
  if v_old.role = 'driver'
     or exists (select 1 from public.drivers d where d.id = p_customer_id) then
    raise exception 'esta conta tem cadastro de motorista: edite pela tela Motoristas (Pacote 1)';
  end if;
  if v_old.role <> 'customer' then
    raise exception 'só cliente é editado por aqui (nível atual: %); loja/empresa e nível se mexem nas telas próprias', v_old.role;
  end if;
  if v_old.anonymized_at is not null then
    raise exception 'cliente anonimizado não é editado: o dado identificável foi apagado (LGPD)';
  end if;

  update public.profiles
     set full_name = v_name, phone = v_phone
   where id = p_customer_id;

  perform public.audit_write(auth.uid(), 'customer_updated_manual',
    'profiles', p_customer_id,
    jsonb_build_object('full_name', v_old.full_name, 'phone', v_old.phone),
    jsonb_build_object('full_name', v_name, 'phone', v_phone,
                       'reason', v_reason));
  return query select p_customer_id, v_name, v_phone;
end;
$$;
revoke all on function public.admin_update_customer(uuid, text, text, text)
  from public, anon;
grant execute on function public.admin_update_customer(uuid, text, text, text)
  to authenticated;

-- 6b) Arquivar / desarquivar cliente (sem apagar histórico)
drop function if exists public.admin_archive_customer(uuid, boolean, text);
create or replace function public.admin_archive_customer(
  p_customer_id uuid, p_archive boolean, p_reason text
) returns table (customer_id uuid, archived boolean, is_active boolean)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old public.profiles%rowtype;
  v_active boolean;
begin
  if not public.admin_can('usuarios', 'mexer') then
    raise exception 'sem permissão para arquivar cliente (usuarios/mexer: só admin total)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if p_customer_id = auth.uid() then
    raise exception 'você não pode arquivar a própria conta';
  end if;
  select * into v_old from public.profiles p
   where p.id = p_customer_id for update;
  if not found then raise exception 'cliente não encontrado'; end if;
  if v_old.role = 'admin' then
    raise exception 'conta de admin não é arquivada como cliente: tire o poder de admin antes, se for o caso';
  end if;
  if v_old.role = 'driver'
     or exists (select 1 from public.drivers d where d.id = p_customer_id) then
    raise exception 'esta conta tem cadastro de motorista: arquive pela tela Motoristas (Pacote 1)';
  end if;
  if v_old.role <> 'customer' then
    raise exception 'só cliente é arquivado por aqui (nível atual: %)', v_old.role;
  end if;
  if v_old.anonymized_at is not null then
    raise exception 'cliente já anonimizado: não há o que arquivar/desarquivar';
  end if;

  if coalesce(p_archive, false) then
    if v_old.archived_at is not null then
      raise exception 'cliente já está arquivado';
    end if;
    update public.profiles
       set archived_at = now(), archived_by = auth.uid(),
           archive_reason = v_reason, is_active = false
     where id = p_customer_id
     returning is_active into v_active;
  else
    if v_old.archived_at is null then
      raise exception 'cliente não está arquivado';
    end if;
    -- Desarquivar NÃO desfaz bloqueio separado: se blocked_at
    -- existe, a conta continua inativa até desbloquear na ficha.
    update public.profiles
       set archived_at = null, archived_by = null, archive_reason = null,
           is_active = (blocked_at is null)
     where id = p_customer_id
     returning is_active into v_active;
  end if;

  perform public.audit_write(auth.uid(),
    case when coalesce(p_archive, false)
         then 'customer_archived' else 'customer_unarchived' end,
    'profiles', p_customer_id,
    jsonb_build_object('archived_at', v_old.archived_at,
                       'is_active', v_old.is_active),
    jsonb_build_object('archived', coalesce(p_archive, false),
                       'is_active', v_active, 'reason', v_reason));
  return query select p_customer_id, coalesce(p_archive, false), v_active;
end;
$$;
revoke all on function public.admin_archive_customer(uuid, boolean, text)
  from public, anon;
grant execute on function public.admin_archive_customer(uuid, boolean, text)
  to authenticated;

-- 6c) Anonimizar cliente (LGPD) — confirmação digitada no servidor
--     Apaga o que identifica (perfil, guest_name/guest_phone e
--     observações dos pedidos/corridas dele, notas internas e
--     chamados) e preserva valores/histórico financeiro agregado
--     (orders/rides/payments/financial_adjustments e totais).
--     Endereços de origem/destino ficam como registro do serviço
--     (mesmo limite do Pacote 1). Pedido guest sem customer_id não
--     é ligado por telefone: não dá para afirmar que é a mesma
--     pessoa. Não há tabela customers separada neste schema (o
--     cliente é o profiles); se um dia existir, o bloco dinâmico
--     abaixo limpa as colunas identificáveis conhecidas dela.
drop function if exists public.admin_anonymize_customer(uuid, text, text);
create or replace function public.admin_anonymize_customer(
  p_customer_id uuid, p_reason text, p_confirmation text
) returns table (
  customer_id uuid, anonymized boolean,
  orders_scrubbed integer, rides_scrubbed integer,
  tickets_scrubbed integer
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_reason text;
  v_old public.profiles%rowtype;
  v_orders integer := 0;
  v_rides integer := 0;
  v_tickets integer := 0;
  v_sets text;
  v_col record;
  v_key text;
begin
  if not public.admin_can('usuarios', 'mexer') then
    raise exception 'sem permissão para anonimizar cliente (usuarios/mexer: só admin total)';
  end if;
  v_reason := public.admin_manual_reason(p_reason);
  if coalesce(p_confirmation, '') <> 'ANONIMIZAR' then
    raise exception 'confirmação forte ausente: digite ANONIMIZAR';
  end if;
  if p_customer_id = auth.uid() then
    raise exception 'você não pode anonimizar a própria conta';
  end if;
  select * into v_old from public.profiles p
   where p.id = p_customer_id for update;
  if not found then raise exception 'cliente não encontrado'; end if;
  if v_old.role = 'admin' then
    raise exception 'conta de admin não é anonimizada por aqui: tire o poder de admin antes';
  end if;
  if v_old.role = 'driver'
     or exists (select 1 from public.drivers d where d.id = p_customer_id) then
    raise exception 'esta conta tem cadastro de motorista: anonimize pela tela Motoristas (Pacote 1)';
  end if;
  if v_old.role <> 'customer' then
    raise exception 'só cliente é anonimizado por aqui (nível atual: %)', v_old.role;
  end if;
  if v_old.anonymized_at is not null then
    raise exception 'cliente já está anonimizado';
  end if;
  if exists (select 1 from public.orders o
              where o.customer_id = p_customer_id
                and o.status::text not in ('delivered', 'cancelled'))
     or exists (select 1 from public.rides r
                 where r.customer_id = p_customer_id
                   and r.status::text not in ('completed', 'cancelled')) then
    raise exception 'cliente com entrega/corrida ativa: encerre a operação antes de anonimizar (o motorista precisa do contato)';
  end if;

  update public.profiles
     set full_name = 'Cliente anonimizado',
         phone = null,
         email = 'anonimizado+' || p_customer_id::text || '@invalid.local',
         is_active = false,
         blocked_reason = 'Anonimizado (LGPD)',
         blocked_at = now(),
         archived_at = coalesce(archived_at, now()),
         archived_by = coalesce(archived_by, auth.uid()),
         archive_reason = coalesce(archive_reason, 'Anonimizado (LGPD)'),
         anonymized_at = now(),
         anonymized_by = auth.uid()
   where id = p_customer_id;

  with upd as (
    update public.orders
       set guest_name = null, guest_phone = null, notes = null
     where customer_id = p_customer_id
    returning id
  ) select count(*)::integer into v_orders from upd;

  with upd as (
    update public.rides
       set guest_name = null, guest_phone = null, notes = null
     where customer_id = p_customer_id
    returning id
  ) select count(*)::integer into v_rides from upd;

  -- Tabela customers separada não existe hoje; se existir um dia,
  -- limpa nome/telefone/e-mail conhecidos sem quebrar esta RPC.
  if to_regclass('public.customers') is not null then
    select case
             when exists (select 1 from information_schema.columns
                           where table_schema = 'public'
                             and table_name = 'customers'
                             and column_name = 'profile_id')
               then 'profile_id'
             when exists (select 1 from information_schema.columns
                           where table_schema = 'public'
                             and table_name = 'customers'
                             and column_name = 'user_id')
               then 'user_id'
             else 'id' end
      into v_key;
    v_sets := '';
    for v_col in
      select c.column_name, c.is_nullable
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'customers'
         and c.column_name in ('full_name', 'name', 'phone', 'email')
    loop
      v_sets := v_sets
        || case when v_sets = '' then '' else ', ' end
        || quote_ident(v_col.column_name) || ' = '
        || case
             when v_col.is_nullable = 'YES' then 'NULL'
             when v_col.column_name = 'email'
               then quote_literal('anonimizado+' || p_customer_id::text
                                  || '@invalid.local')
             when v_col.column_name in ('full_name', 'name')
               then quote_literal('Cliente anonimizado')
             else quote_literal('')
           end;
    end loop;
    if v_sets <> '' then
      execute 'update public.customers set ' || v_sets
        || ' where ' || quote_ident(v_key) || ' = $1'
        using p_customer_id;
    end if;
  end if;

  update public.admin_user_notes
     set note = '[anonimizado — LGPD]'
   where user_id = p_customer_id;

  with upd as (
    update public.support_tickets
       set subject = '[anonimizado — LGPD]',
           message = '[anonimizado — LGPD]',
           resolution_note = null
     where user_id = p_customer_id
    returning id
  ) select count(*)::integer into v_tickets from upd;

  -- Audit antigo da ficha pode guardar nome/telefone/e-mail (ex.:
  -- edição manual): tira as chaves identificáveis, mantém a ação,
  -- o autor, a data e o motivo registrados.
  update public.audit_log
     set old_data = case when old_data is null then null
                         else old_data - 'full_name' - 'phone' - 'email' end,
         new_data = case when new_data is null then null
                         else new_data - 'full_name' - 'phone' - 'email' end
   where table_name = 'profiles' and record_id = p_customer_id;

  perform public.audit_write(auth.uid(), 'customer_anonymized',
    'profiles', p_customer_id, null,
    jsonb_build_object('anonymized', true, 'reason', v_reason,
                       'orders_scrubbed', v_orders,
                       'rides_scrubbed', v_rides,
                       'tickets_scrubbed', v_tickets));
  return query select p_customer_id, true, v_orders, v_rides, v_tickets;
end;
$$;
revoke all on function public.admin_anonymize_customer(uuid, text, text)
  from public, anon;
grant execute on function public.admin_anonymize_customer(uuid, text, text)
  to authenticated;

commit;

-- ============================================================================
-- VERIFICAÇÃO (rode depois, se quiser; nada aqui altera dado):
--
-- 1) Funções novas existem:
--   select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and proname in ('admin_add_financial_adjustment',
--        'admin_set_adjustment_settled', 'admin_confirm_pix_with_reason',
--        'admin_weekly_settlement', 'admin_update_customer',
--        'admin_archive_customer', 'admin_anonymize_customer')
--    order by 1;
--   -- Esperado: as 7 funções acima.
--
-- 2) Colunas novas e backfill de competência:
--   select column_name from information_schema.columns
--    where table_schema = 'public'
--      and ((table_name = 'financial_adjustments'
--            and column_name = 'competence_date')
--        or (table_name = 'profiles' and column_name like 'archiv%'));
--   select count(*) from public.financial_adjustments
--    where competence_date is null;
--   -- Esperado: competence_date + archived_at/by/reason; contagem 0.
--
-- 3) Como cada cargo, LOGADO NO APP/API como esse usuário (no SQL
--    Editor auth.uid() é NULL e admin_can volta false):
--   select public.admin_can('financeiro', 'mexer'),
--          public.admin_can('usuarios', 'mexer');
--   -- usuarios/mexer só true para admin total.
--
-- 4) Teste manual com dado de teste: lançar bônus e multa com
--    competência na semana, confirmar Pix com referência + motivo,
--    acerto semanal (conferir líquido), desfazer acerto, liquidar
--    um ajuste sozinho, multa maior que o repasse (líquido
--    negativo: nada marca pago e a tela avisa), editar cliente,
--    arquivar/desarquivar, anonimizar cliente de teste digitando
--    ANONIMIZAR e conferir o audit_log de cada passo.
-- ============================================================================
