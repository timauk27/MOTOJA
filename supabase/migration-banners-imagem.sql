-- MotoJá v15 — imagem de impacto nos banners rotativos da home.
-- Idempotente: pode rodar mais de uma vez no SQL Editor do Supabase
-- (projeto projeto_motoja). O site funciona antes dela com as imagens
-- padrão locais; depois dela, o admin salva a imagem de cada banner.

alter table public.home_banners
  add column if not exists image_url text;

comment on column public.home_banners.image_url is
  'Imagem de fundo do banner (caminho no site, URL https ou data URL enviada pelo admin).';

update public.home_banners set image_url = 'assets/banners/banner-1-empresa-v15.svg'
  where slug = 'empresa' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');
update public.home_banners set image_url = 'assets/banners/banner-2-motorista-v15.svg'
  where slug = 'motorista' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');
update public.home_banners set image_url = 'assets/banners/banner-3-cliente-v15.svg'
  where slug = 'cliente' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');
update public.home_banners set image_url = 'assets/banners/banner-4-como-funciona-1-v15.svg'
  where slug = 'cliente-como-funciona-1' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');
update public.home_banners set image_url = 'assets/banners/banner-5-como-funciona-2-v15.svg'
  where slug = 'cliente-como-funciona-2' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');
update public.home_banners set image_url = 'assets/banners/banner-6-como-funciona-3-v15.svg'
  where slug = 'cliente-como-funciona-3' and (image_url is null or image_url = '' or image_url like 'assets/banners/banner-%.svg' or image_url like 'assets/banners/banner-%.jpg');

-- Conferência:
-- select slug, sort_order, active, image_url from public.home_banners order by sort_order;
