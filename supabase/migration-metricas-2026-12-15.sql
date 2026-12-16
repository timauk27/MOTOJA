-- MotoJá — Métricas: leitura de analytics_events só para quem pode.
-- Antes: policy is_admin() liberava QUALQUER admin limitado.
-- Agora: admin_can('metricas','ver') = admin total, cargo suporte
-- ou cargo financeiro. Operador/assistente não leem métricas.
-- Pré-requisito: migration-admin-permissoes-mfa-2026-12-14.sql
-- (admin_can) e migration-bastidores-2026-12-14.sql (tabela).
-- Rodar no SQL Editor do Supabase com Tiago presente. Idempotente.
begin;
do $$
begin
  if to_regprocedure('public.admin_can(text,text)') is null then
    raise exception 'rode antes migration-admin-permissoes-mfa-2026-12-14.sql';
  end if;
  if to_regclass('public.analytics_events') is null then
    raise exception 'rode antes migration-bastidores-2026-12-14.sql';
  end if;
end $$;

-- admin_can ganha a área 'metricas' (só ver; mexer não existe).
-- Recria a função a partir da definição vigente, trocando só a
-- lista de áreas e o teto da área nova. Se a definição mudar no
-- futuro, revisar este arquivo antes de rodar de novo.
do $$
declare
  v_def text;
begin
  select pg_get_functiondef('public.admin_can(text,text)'::regprocedure)
    into v_def;
  if position('''metricas''' in v_def) = 0 then
    v_def := replace(v_def,
      '''precos'', ''auditoria'', ''suporte'')',
      '''precos'', ''auditoria'', ''suporte'', ''metricas'')');
    v_def := replace(v_def,
      '  -- Teto por cargo',
      '  if v_area = ''metricas'' then' || chr(10) ||
      '    return v_req = 1 and v_profile.admin_role in (''suporte'', ''financeiro'');' || chr(10) ||
      '  end if;' || chr(10) || chr(10) ||
      '  -- Teto por cargo');
    execute v_def;
  end if;
end $$;

drop policy if exists analytics_events_select_admin on public.analytics_events;
create policy analytics_events_select_admin
  on public.analytics_events for select
  using ((select public.admin_can('metricas', 'ver')));
revoke all on public.analytics_events from public, anon, authenticated;
grant select on public.analytics_events to authenticated;
commit;
-- Conferência (logado como admin total no painel, não aqui):
-- abrir admin.motoja.eaclique.com.br/metricas.html
