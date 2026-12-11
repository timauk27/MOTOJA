# MotoJá — site completo (versão profissional)

Mototáxi + entregas em **Entre Rios de Minas - MG**.
Dia 1: mototáxi e entrega juntos, todos os setores, foco em entrega.
Pagamento: só **Pix ou cartão, sem dinheiro**. CNPJ em andamento — piloto com Pix primeiro, split depois.

## O que tem neste site

`index.html` é a página principal — **a raiz `/` abre o site** (o protótipo antigo era só `MotoJa.html` e a raiz dava 404). Um único arquivo HTML, com `styles.css`, `app.js` e `config.js` separados.

| Seção | O que faz |
|---|---|
| Início / Hero | “Chega já.”, CTAs, preço de destaque R$ 10,00 até 2,5 km, aviso de modo de teste |
| Como funciona | Passos do cliente e do motorista |
| Preços | R$ 10,00 até 2,5 km (R$ 7,80 motorista / R$ 2,20 empresa); acima de 2,5 km **a confirmar**; Pix ou cartão |
| Pedir agora (`#pedir`) | Formulários de entrega e corrida, cálculo de preço, link para o Google Maps, lista “Seus pedidos” |
| Motorista (`#motorista`) | Cadastro com **só CNH, CPF, placa e foto**, botão online/offline, pedidos abertos, aceitar / coletar / finalizar |
| Admin (`#admin`) | Configurar preços (incluindo por km extra), aprovar motoristas, ver pedidos, habilitar cardápio de lojas |
| Lojas (`#lojas`) | Segmentos (comida, mercado, farmácia, outros) e formulário de interesse — cardápio só aparece quando o admin habilita |
| Suporte (`#suporte`) | Abrir chamado + FAQ |
| Rodapé | Cidade, navegação, CNPJ em andamento, modo de teste |

## Identidade visual

Nova identidade em `../brand/brand-guide.md` — aplicada aqui, sem o azul/dourado do protótipo:

- Laranja `#FF4F0A` (ação, preço), Verde Estrada `#0F3D33` / `#1A5C4D` (cabeçalho, confirmação), Creme `#FFF6EB` (fundo), Branco, Grafite `#1A1D21`
- Fontes: **Sora** (títulos) e **Inter** (texto)
- Logos copiados para `assets/` (`motoja-logo-principal.svg/png`, `motoja-logo-escuro.svg/png`, `motoja-app-icon.png` como favicon)

## Preço acima de 2,5 km — em aberto, de propósito

O valor por km extra está **em aberto** (`perKmExtra: null` em `config.js` e na tabela `pricing_config` do Supabase). O site **não inventa** um valor:

- Até 2,5 km: R$ 10,00 (R$ 7,80 / R$ 2,20)
- Acima de 2,5 km: mostra **“A confirmar”** e o pedido fica com `valorConfirmado: false`, aguardando definição do admin
- Para ativar o cálculo acima da base, o admin preenche “Por km extra (R$)” no painel admin (ou a linha ativa de `pricing_config`)

## Modo de teste vs. Supabase

**Hoje o site roda em modo de teste**: pedidos, motoristas, lojas e chamados ficam salvos no `localStorage` do navegador (chaves `mj2_*`) e um aviso na tela diz isso. Nada aqui finge estar conectado ao Supabase.

Para conectar de verdade:

1. No Supabase do Tiago, rode `../supabase/schema.sql` no SQL Editor (uma vez).
2. Copie a URL do projeto e a chave **ANON** em Settings > API.
3. Preencha `SUPABASE_URL` e `SUPABASE_ANON_KEY` em `config.js` — **nunca** a chave `service_role`, nunca cole chaves no chat.
4. A integração usa as tabelas do `schema.sql`: `orders`, `rides`, `drivers`, `driver_documents`, `stores`, `products`, `payments`, `pricing_config`, `support_tickets`. O ponto de troca é o `store` local em `app.js` (ver comentário no topo do arquivo).

## Testar localmente

```bash
cd ~/workspace/motoja/site
python3 -m http.server 8000
# abrir http://localhost:8000/ no navegador
```

Ou abra `index.html` direto no navegador (o aviso de modo de teste aparece do mesmo jeito; o servidor local é o recomendado).

Fluxo de teste rápido:
1. Em **Pedir agora**, publique uma entrega de 2 km — deve mostrar R$ 10,00.
2. Publique outra de 5 km — deve mostrar **“A confirmar”** (per km extra em aberto).
3. Em **Motorista**, cadastre um motorista — ele fica “aguardando aprovação”.
4. Em **Admin**, aprove o motorista e, se quiser, preencha o valor por km extra e salve — o cálculo acima de 2,5 km passa a funcionar.
5. Volte a **Motorista**, fique online e aceite o pedido; acompanhe o status em **Seus pedidos**.

## Subir na Vercel via GitHub

Os arquivos desta pasta (`index.html`, `styles.css`, `app.js`, `config.js`, `assets/`) são o conteúdo do projeto `motoja` na Vercel (repo `timauk27/MotoJa`, branch `main`). Basta subir esta pasta para o repo — a raiz passa a abrir o site, sem precisar de `/MotoJa.html`.

> Atenção: o domínio `eaclique.com.br` hoje aponta para o projeto `eaclique`. Mover esse domínio para o projeto `motoja` substituiria o site atual do eaclique — só faça isso com confirmação explícita do Tiago. O endereço de teste atual do MotoJá é `motoja-tiagos-projects-3fd8ca63.vercel.app` (com `/MotoJa.html` no arquivo antigo; com este site, a raiz já abre).

## Estrutura

```
site/
├── index.html      # página principal (raiz)
├── styles.css      # nova identidade visual
├── app.js          # fluxos cliente / motorista / admin / lojas / suporte (modo de teste)
├── config.js       # Supabase (placeholders) + preço + cidade
├── assets/         # logos e ícone do app
└── README.md       # este arquivo
```
