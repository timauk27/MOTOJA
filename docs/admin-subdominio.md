# Admin em subdomínio (2026-12-14)

- Admin: https://admin.motoja.eaclique.com.br/ (abre em Motoristas;
  páginas em /motoristas.html, /entregas.html, /financeiro.html,
  /banners.html, /usuarios.html via rewrite por host no vercel.json).
- Host público: /admin/* redireciona (307) para o subdomínio, sem o
  prefixo /admin. No subdomínio, /admin/* também canonicaliza para a
  URL limpa.
- DNS: CNAME admin.motoja -> cname.vercel-dns.com, DNS-only na
  Cloudflare; domínio adicionado ao projeto Vercel motoja.
- Login: mesma tela /login.html servida no subdomínio; sessão do
  Supabase é por origem, então o admin loga de novo no subdomínio.
  OAuth (Google/Facebook) exige adicionar
  https://admin.motoja.eaclique.com.br/login.html às Redirect URLs do
  Supabase Auth; e-mail/senha funciona sem isso.
- Service worker/PWA não registra no host admin; páginas admin com
  noindex/no-store também na URL limpa.
