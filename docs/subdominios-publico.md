# Subdomínios por público (2026-12-14)

- Cliente: https://motoja.eaclique.com.br/ (pedir sem conta, endereço primeiro)
- Empresas: https://empresas.motoja.eaclique.com.br/ abre o painel da
  empresa (dashboard.html; sem sessão cai no login). Cadastro em
  /cadastro.html, entrega em /entrega.html, histórico em /historico.html.
- Motorista: https://motorista.motoja.eaclique.com.br/ abre o painel do
  motorista (motorista.html; sem sessão cai no login). Cadastro em
  /cadastro-motorista.html, com escolha explícita entregador /
  mototaxista / os dois, também trocável no painel.
- Admin: https://admin.motoja.eaclique.com.br/ (já existia).

Host público redireciona (307) cadastro.html, dashboard.html e
entrega.html para empresas, e cadastro-motorista.html e motorista.html
para motorista. historico.html e perfil.html são compartilhados e
continuam acessíveis nos hosts onde fazem sentido.

DNS: CNAMEs empresas.motoja e motorista.motoja -> cname.vercel-dns.com,
DNS-only na Cloudflare; domínios adicionados ao projeto Vercel motoja.

Login: sessão do Supabase é por origem, cada subdomínio loga de novo.
OAuth (Google/Facebook) exige adicionar às Redirect URLs do Supabase
Auth: https://empresas.motoja.eaclique.com.br/login.html e
https://motorista.motoja.eaclique.com.br/login.html (e a do admin, se
ainda não entrou). E-mail/senha e código funcionam sem isso.

Escolha do motorista: coluna drivers.service_mode via
supabase/migration-subdominios-publico.sql (rodar no painel com o Tiago
presente). Até rodar, o cadastro segue normal e salvar a escolha no
painel avisa que não foi possível. Mototáxi depende de autorização
municipal — a escolha não aprova nem libera passageiro.
