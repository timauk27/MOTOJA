-- MotoJá v10 — imagem de impacto nos banners rotativos da home.
-- Idempotente: pode rodar mais de uma vez no SQL Editor do Supabase
-- (projeto projeto_motoja). O site funciona antes dela com as imagens
-- padrão locais; depois dela, o admin salva a imagem de cada banner.

alter table public.home_banners
  add column if not exists image_url text;

comment on column public.home_banners.image_url is
  'Imagem de fundo do banner (caminho no site, URL https ou data URL enviada pelo admin).';

update public.home_banners set image_url = 'assets/banners/banner-1-empresa.svg'
  where slug = 'empresa' and (image_url is null or image_url = '');
update public.home_banners set image_url = 'assets/banners/banner-2-motorista.svg'
  where slug = 'motorista' and (image_url is null or image_url = '');
update public.home_banners set image_url = 'assets/banners/banner-3-cliente.svg'
  where slug = 'cliente' and (image_url is null or image_url = '');
update public.home_banners set image_url = 'assets/banners/banner-4-como-funciona-1.svg'
  where slug = 'cliente-como-funciona-1' and (image_url is null or image_url = '');
update public.home_banners set image_url = 'assets/banners/banner-5-como-funciona-2.svg'
  where slug = 'cliente-como-funciona-2' and (image_url is null or image_url = '');
update public.home_banners set image_url = 'assets/banners/banner-6-como-funciona-3.svg'
  where slug = 'cliente-como-funciona-3' and (image_url is null or image_url = '');

-- Conferência:
-- select slug, sort_order, active, image_url from public.home_banners order by sort_order;
