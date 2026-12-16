-- MotoJá — Google Empresa/Maps opt-in (2026-12-16)
-- Pergunta sim/não no cadastro com CNPJ e na ficha do atendente.
-- Não é obrigatório: sem resposta = pendente, não = recusou, e
-- nenhum link ativa. Só ativa (conectado) com sim + link válido +
-- consentimento. Rodar DEPOIS de
-- migration-atendente-rua-lojas-2026-12-16.sql (cria as colunas).
begin;

do $$ begin
  if to_regclass('public.stores') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'stores'
                       and column_name = 'google_business_status') then
    raise exception 'rode migration-atendente-rua-lojas-2026-12-16 antes';
  end if;
end $$;

-- Normaliza qualquer escrita direta (cadastro da empresa, claim,
-- ficha): link sem opt-in completo nunca fica ativo nem guardado.
create or replace function public.google_opt_in_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.google_business_status :=
    coalesce(nullif(btrim(coalesce(new.google_business_status,'')), ''), 'pendente');
  if new.google_business_status not in ('pendente','conectado','sem_perfil','recusou') then
    new.google_business_status := 'pendente';
  end if;
  if new.google_business_status in ('recusou','sem_perfil') then
    new.google_business_url := null;
    new.google_business_id := null;
    new.google_business_consent := false;
    new.google_business_consent_at := null;
  elsif new.google_business_status = 'conectado' then
    if not coalesce(new.google_business_consent, false)
       or nullif(btrim(coalesce(new.google_business_url,'')),'') is null
       or btrim(new.google_business_url) !~*
          '^https://(www\.)?(google\.[a-z.]+|maps\.app\.goo\.gl|g\.page|business\.google\.com)/' then
      -- Sem sim+link válido+consentimento: não ativa, não guarda link.
      new.google_business_status := 'pendente';
      new.google_business_url := null;
      new.google_business_id := null;
      new.google_business_consent := false;
      new.google_business_consent_at := null;
    end if;
  elsif not coalesce(new.google_business_consent, false) then
    -- Pendente sem consentimento: link proposto não fica guardado.
    new.google_business_url := null;
    new.google_business_id := null;
    new.google_business_consent_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stores_google_opt_in on public.stores;
create trigger trg_stores_google_opt_in
  before insert or update of google_business_url, google_business_id,
    google_business_status, google_business_consent
  on public.stores
  for each row execute function public.google_opt_in_guard();

drop trigger if exists trg_store_pre_reg_google_opt_in
  on public.store_pre_registrations;
create trigger trg_store_pre_reg_google_opt_in
  before insert or update of google_business_url, google_business_id,
    google_business_status, google_business_consent
  on public.store_pre_registrations
  for each row execute function public.google_opt_in_guard();

comment on function public.google_opt_in_guard() is
  'Google opt-in sim/nao: nao obrigatorio; link so ativa com sim+link valido+consentimento.';

commit;
