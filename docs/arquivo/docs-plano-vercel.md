# Plano Vercel do MotoJá — tirar o protótipo, o mais urgente primeiro

Pedido do Tiago em 2026-12-11: aproveitar a Vercel como ferramenta dinâmica
e organizada, remover o que é protótipo, conectar o site ao banco e colocar
segurança forte.

Estado de partida: site HTML estático publicado pela Vercel (projeto
`motoja`, GitHub `timauk27/MotoJa`, branch `main`), Supabase
`projeto_motoja` ligado no banco: schema endurecido rodou com sucesso em
2026-12-11 (14 tabelas, todas com RLS, bucket privado de documentos e view
de motorista sem CPF/CNH). Falta conectar o site a esse banco.
Preço fechado: R$10 até 2,5 km (R$7,80 motorista / R$2,20 empresa) +
R$2,00/km extra, contraproposta só acima de 10 km. Pagamento Pix/cartão,
sem dinheiro. Mototáxi ativo no piloto por decisão do Tiago.

Como ler: cada item tem **benefício**, **o que fazer**, **depende do
Tiago** e **critério de pronto**. Ordem = urgência, não facilidade.

---

## A. Já agora, sem custo — feito nesta entrega ou só configurar no painel

### A1. Headers de segurança no site inteiro ✅ implementado
- **Benefício:** navegador passa a bloquear clique embutido (clickjacking),
  farejamento de tipo de arquivo, vazamento de endereço para terceiros e
  carregamento de script de origem não prevista. É a camada de segurança
  que a Vercel entrega sem custo e sem servidor.
- **O que fazer:** `vercel.json` na raiz com CSP compatível com o site
  atual — Leaflet/OpenStreetMap (`unpkg.com`, `tile.openstreetmap.org`),
  fontes do Google e Supabase (`*.supabase.co` + `wss://` para realtime).
  Como as páginas ainda têm script inline, a CSP mantém
  `'unsafe-inline'` em `script-src`/`style-src` por enquanto; tirar isso é
  o item D2. `frame-ancestors 'none'` + `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy`, `Permissions-Policy` (geolocalização e
  câmera só para o próprio site; microfone e USB desligados),
  `Cross-Origin-Opener-Policy: same-origin-allow-popups` (não quebra popup
  de login Google/Facebook) e HSTS de 1 ano.
- **Depende do Tiago:** nada.
- **Critério de pronto:** após o deploy, abrir home, dashboard (mapa),
  login e pedir no celular sem erro de CSP no console; mapa e fontes
  carregando.

### A2. Cache certo para cada tipo de arquivo ✅ implementado
- **Benefício:** cliente abre rápido (CDN da Vercel guarda cópia perto
  dele) sem ficar preso numa versão velha do site.
- **O que fazer:** no `vercel.json` — HTML sempre revalidado
  (`max-age=0, must-revalidate`, mudança aparece na hora), CSS/JS 1 hora
  com revalidação em segundo plano, imagens/logos em `/assets/` 1 dia.
  Nada de cache "para sempre" porque os arquivos ainda não têm nome com
  versão/hash.
- **Depende do Tiago:** nada.
- **Critério de pronto:** publicar uma mudança visível e ela aparecer no
  celular sem limpar cache; segunda visita carregando mais rápido.

### A3. Admin e API fora de busca e sem cache ✅ implementado
- **Benefício:** `/admin/*` e `/api/*` não são indexados por buscador e
  nunca ficam guardados em cache compartilhado.
- **O que fazer:** `X-Robots-Tag: noindex` + `Cache-Control: no-store`
  nessas rotas, no `vercel.json`. Atenção: isso é higiene, **não** é
  proteção — proteção de verdade é login + RLS no Supabase (item B2).
  Esconder link nunca protegeu nada.
- **Depende do Tiago:** nada.
- **Critério de pronto:** headers presentes nas respostas de `/admin/` e
  `/api/health` após o deploy.

### A4. Primeira função dinâmica: `/api/health` ✅ implementado
- **Benefício:** prova que a Vercel não é só hospedagem — é onde vai rodar
  a parte séria que não pode ficar no navegador. Também serve de termômetro
  para monitoramento externo gratuito.
- **O que fazer:** `api/health.js` serverless simples, só `GET`/`HEAD`,
  responde `{ ok: true, service: "motoja", environment, region, timestamp }`,
  sem segredo, sem ler banco, `no-store`, duração máxima de 5s no
  `vercel.json`.
- **Depende do Tiago:** nada.
- **Critério de pronto:** `GET /api/health` no domínio publicado retorna
  200 com `ok: true`.

### A5. Deploy automático, preview e rollback — organizar o uso
- **Benefício:** push na `main` publica; mudança arriscada ganha link de
  preview próprio para o Tiago abrir no celular antes de valer para todos;
  se quebrar, volta para a versão anterior em um clique, sem apagar código.
- **O que fazer:** manter `main` = produção. Mudança grande ou que mexe em
  login/pagamento vai primeiro numa branch → preview → Tiago aprova no
  celular → merge na `main`. Anotar no commit o que mudou. Rollback pelo
  painel da Vercel (Deployments → versão anterior → Promote/Rollback) é o
  plano de emergência, não o fluxo normal.
- **Depende do Tiago:** abrir o link de preview e aprovar/reprovar quando
  for mudança grande. Mudança pequena segue a regra vigente: sobe direto.
- **Critério de pronto:** um preview testado no celular antes de uma
  mudança grande; Tiago sabe que existe rollback.

### A6. Variáveis de ambiente separadas por ambiente ✅ documentado
- **Benefício:** segredo fora do código e fora do GitHub; teste não encosta
  em dado de produção.
- **O que fazer:** seguir `README-ambientes.md` no site: nomes previstos,
  o que é público (URL + anon key do Supabase) e o que é só servidor
  (service_role, gateway Pix, webhook). As `POSTGRES_*` da integração
  Supabase↔Vercel ficam só no servidor. Variável nova entra em Preview,
  testa, depois Production; mudou variável, redeploy.
- **Depende do Tiago:** colar segredo no painel quando for a hora (nunca no
  chat, nunca no código).
- **Critério de pronto:** nenhum segredo no repositório; painel com
  Production e Preview separados.

### A7. Logs — olhar antes de adivinhar
- **Benefício:** quando pedido/login/pagamento falhar, o erro fica
  registrado com horário, em vez de depender de relato.
- **O que fazer:** usar os logs de função e de deploy do painel da Vercel
  como primeira parada de diagnóstico. Não logar CPF, CNH, telefone completo
  nem token em função nenhuma (LGPD + segurança).
- **Depende do Tiago:** nada.
- **Critério de pronto:** primeiro erro real diagnosticado pelo log, sem
  dado pessoal no registro.

### A8. URL limpa — adiado de propósito
- **Benefício:** `/pedir` em vez de `/pedir.html` é mais bonito de divulgar.
- **O que fazer:** **não** ligar `cleanUrls` agora. Todos os links internos
  usam `.html`, e login social vai depender de URL de retorno exata no
  Supabase/Google/Meta. Trocar no meio da ligação do Auth é pedir erro.
  Ficam só dois redirects inofensivos (`/home` e `/inicio` → `/`).
  Revisitar depois do Auth estável, trocando links internos junto.
- **Depende do Tiago:** nada agora.
- **Critério de pronto:** decisão registrada; nenhuma URL quebrada.

---

## B. Ao ligar banco e Auth — o coração de sair do protótipo

### B1. Domínio `motoja.eaclique.com.br` + SSL
- **Benefício:** endereço próprio e confiável para divulgar, com HTTPS
  automático da Vercel; login social e Pix funcionam melhor com domínio
  estável do que com endereço `*.vercel.app`.
- **O que fazer:** o subdomínio já foi adicionado ao projeto `motoja` na
  Vercel e verificado lá, mas o DNS ainda não resolve: falta o registro
  CNAME no Cloudflare (nome `motoja` → `cname.vercel-dns.com`, proxy
  desligado / "DNS only"). Depois, conferir propagação, certificado SSL
  emitido e o site abrindo no subdomínio sem tocar em `eaclique.com.br`.
- **Depende do Tiago:** criar o CNAME no Cloudflare (ou liberar acesso).
- **Critério de pronto:** `https://motoja.eaclique.com.br/` abre a home
  atual com cadeado válido.

### B2. Site ligado no Supabase, admin protegido de verdade
- **Benefício:** pedido, loja, motorista e banner deixam de viver só no
  navegador de quem abriu; admin só entra logado e só vê o que o RLS deixa.
- **O que fazer:** preencher `SUPABASE_URL` + anon key em `config.js`
  (públicas; segurança é o RLS), carregar o supabase-js, trocar
  `localStorage`/seed de demonstração por leitura/escrita no banco tela a
  tela, guard de rota por papel (cliente/empresa/motorista/admin) e
  banners lidos de `home_banners`. Remover conta demo e dado fictício do
  caminho de produção.
- **Depende do Tiago:** ser promovido a admin no banco (schema já rodado).
- **Critério de pronto:** pedido criado num celular aparece no dashboard de
  outro; abrir `/admin/` deslogado não mostra dado nenhum; banner editado
  no admin aparece para outro visitante.

### B3. Login rápido com retorno certo (Google, Facebook, telefone)
- **Benefício:** cliente com pressa entra em um toque; lojista e motorista
  completam só o que é deles depois.
- **O que fazer:** configurar provedores no Supabase Auth, cadastrar as
  URLs de retorno exatas (produção no subdomínio + preview se for testar
  login nele), manter guest sem conta para mototáxi/entrega. Popup de login
  já é compatível com o header `COOP` do item A1.
- **Depende do Tiago:** criar OAuth no Google Cloud e app na Meta e colar
  os segredos **no Supabase**; provedor de SMS/OTP tem custo, decidir.
- **Critério de pronto:** login Google e Facebook funcionando no celular,
  caindo no painel certo por papel; guest continua pedindo sem conta.

### B4. Proteção de preview
- **Benefício:** link de preview não vira porta aberta para curioso ver
  tela de admin ou dado de teste.
- **O que fazer:** avaliar proteção de deployment da Vercel para previews
  (o projeto já teve SSO ligado e foi desligado para o teste público da
  produção — não religar na produção sem pensar, senão cliente não abre o
  site). Se o plano atual não permitir separar preview de produção,
  registrar e compensar com Auth + RLS, que são a proteção real.
- **Depende do Tiago:** decidir se preview fechado vale eventual custo.
- **Critério de pronto:** decisão registrada e testada; produção pública
  continua abrindo sem login da Vercel.

---

## C. Ao ligar Pix e WhatsApp — dinheiro e atendimento no servidor

### C1. `/api` de pedido guest e de pagamento
- **Benefício:** preço calculado e conferido no servidor, cliente não
  inventa valor, chave secreta nunca aparece no navegador.
- **O que fazer:** funções serverless para criar pedido/corrida guest
  (validando nome, telefone, endereços e distância, chamando o cálculo do
  banco), criar cobrança Pix/cartão no gateway com split
  motorista/empresa e registrar em `payments` via servidor. Entrada sempre
  validada; resposta sem dado pessoal desnecessário.
- **Depende do Tiago:** gateway escolhido com taxa confirmada em contrato
  (comparar percentual, não nome), CNPJ/conta do gateway.
- **Critério de pronto:** pedido guest real com preço do servidor; tentar
  adulterar valor pelo navegador não muda a cobrança.

### C2. Webhook Pix em `/api`
- **Benefício:** pagamento confirmado pelo gateway libera a corrida sozinho,
  sem conferir print de comprovante.
- **O que fazer:** endpoint de webhook conferindo assinatura com
  `PIX_WEBHOOK_SECRET`, idempotente (mesmo aviso duas vezes não paga duas
  vezes), atualizando `payments` e o status do pedido, com log sem dado
  pessoal.
- **Depende do Tiago:** conta no gateway e URL do webhook cadastrada lá
  (domínio do item B1 ajuda).
- **Critério de pronto:** Pix de teste pago → pedido muda para pago sozinho;
  webhook repetido não duplica efeito.

### C3. WhatsApp oficial sem robô em massa
- **Benefício:** cliente pede pelo canal que já usa, sem risco de bloqueio
  por disparo em massa.
- **O que fazer:** trocar o número placeholder pelo oficial nos links
  `wa.me`, atendimento manual no começo com mensagem pronta, pedido lançado
  no dashboard. API oficial e automação só depois, com token em variável de
  servidor (`WHATSAPP_API_TOKEN`) e webhook próprio se fizer sentido.
- **Depende do Tiago:** número oficial, quem atende nos primeiros dias e a
  ideia detalhada do Zap que ele ainda vai explicar.
- **Critério de pronto:** botão do Zap abre conversa no número certo;
  nenhum disparo em massa.

### C4. Tarefas agendadas (cron) — só se precisar
- **Benefício:** limpeza de pedido abandonado, lembrete, relatório diário
  sem alguém lembrar de rodar.
- **O que fazer:** cron da Vercel chamando função protegida por
  `CRON_SECRET`. No plano gratuito a frequência é limitada; desenhar para
  poucas execuções por dia ou deixar para depois do piloto.
- **Depende do Tiago:** nada, além de aprovar o que a tarefa faz.
- **Critério de pronto:** tarefa rodando no horário, log limpo, sem dado
  pessoal.

---

## D. Depois do piloto — melhorar sem travar o lançamento

### D1. Analytics e velocidade percebida
- **Benefício:** saber de onde o cliente vem, onde abandona o pedido e se
  a home está lenta no celular dele.
- **O que fazer:** avaliar analytics da Vercel (pode ter custo/limite) ou
  alternativa leve e respeitando LGPD; medir home e `pedir.html` primeiro.
  Otimização de imagem da Vercel só entra se houver foto de loja/produto —
  lembrar que o limite gratuito de transformações já estourou uma vez na
  conta por outro projeto; MotoJá em HTML puro não depende disso.
- **Depende do Tiago:** aprovar ferramenta e eventual custo; texto de
  privacidade coerente.
- **Critério de pronto:** relatório simples semanal: visitas, pedidos
  iniciados/concluídos, tempo da home.

### D2. CSP sem `'unsafe-inline'`
- **Benefício:** fecha a brecha mais comum de script injetado.
- **O que fazer:** mover script/style inline das páginas para arquivos
  `.js`/`.css` (ou nonce/hash por página) e só então apertar a CSP.
  Fazer junto de uma revisão das páginas, não no meio da ligação do banco.
- **Depende do Tiago:** nada.
- **Critério de pronto:** CSP sem `'unsafe-inline'` e todas as páginas
  funcionando, mapa e login inclusos.

### D3. Limites do plano gratuito e quando pagar
- **Benefício:** não ser pego de surpresa por limite nem pagar antes da hora.
- **O que fazer:** acompanhar no painel uso de banda, execuções de função,
  builds/deploys e transformações de imagem. Plano gratuito é para uso
  pessoal/não comercial nos termos da Vercel — com o MotoJá cobrando de
  verdade, planejar a migração para plano pago como custo do negócio, não
  como emergência. Sinais para pagar: uso perto do limite, necessidade de
  proteção de preview/equipe, cron frequente, suporte e uso comercial
  regular.
- **Depende do Tiago:** aprovar custo mensal quando o piloto virar operação.
- **Critério de pronto:** revisão mensal de uso registrada; decisão de
  plano tomada antes de bater no teto.

### D4. App, push e expansão
- **Benefício:** motorista recebe pedido com tela apagada; cliente acompanha
  sem abrir link.
- **O que fazer:** só depois do piloto provar pedidos reais: avaliar PWA
  instalável a partir do mesmo site na Vercel antes de app nativo, push com
  consentimento, e repetir a estrutura (domínio, variáveis, banco) por
  cidade sem misturar dado.
- **Depende do Tiago:** prioridade e orçamento da fase.
- **Critério de pronto:** piloto com pedidos reais sustentado; decisão de
  PWA/app registrada.

---

## Ordem de ataque resumida

1. **Agora:** headers/cache/admin-noindex/`/api/health` (feito, aguardando
   deploy) + uso organizado de preview/rollback/logs.
2. **Banco/Auth:** CNAME do subdomínio → site ligado no Supabase sem demo →
   login Google/Facebook/telefone → decisão de proteção de preview.
3. **Dinheiro/Zap:** `/api` de pedido e Pix com split → webhook assinado e
   idempotente → número oficial do WhatsApp, atendimento manual.
4. **Depois do piloto:** analytics, CSP apertada, plano pago quando o uso
   comercial pedir, PWA/push e expansão.

Nada aqui inventa que algo está ligado: banco, Auth, Pix e Zap oficial
continuam dependendo das etapas acima e das decisões do Tiago.
