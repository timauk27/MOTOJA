# Atendente de mototáxi no Instagram (@motojaapp)

Criado em 2026-12-15, refinado no mesmo dia com o desenho do Tiago.
Cliente chama no direct, sem cadastro, identificado pelo canal. O robô
pergunta destino, referência, nome e telefone e manda um **link de uso
único** (30 min, só o hash no banco) pra capturar o GPS dela — mais
prático que digitar a origem. Na janela do link
(`confirmar-corrida.html`, azul marinho/amarelo, mobile-first) ela vê o
endereço de saída detectado, o destino e o **preço aproximado** da
tabela, confirma e pode fechar a janela: o servidor cria a corrida
guest, o dispatch aciona o motorista e o status (procurando, aceitou
com nome/placa) volta pelo direct. Sem GPS, a página aceita digitar o
endereço de saída. Escrever "link" no direct gera outro link (invalida
o anterior). "atendente"/"humano" transfere pra pessoa e pausa a
automação (painel admin → Instagram → Retomar automação).

## Trava legal (não remover)

Enquanto `public.mototaxi_authorized()` for `false` (sem autorização da
Prefeitura), o robô **não cria corrida, não chama motorista e não promete
corrida paga**: coleta o trajeto, registra o interesse como
`aguardando_autorizacao`, avisa com honestidade e oferece atendente.
Com a autorização em mãos e a função virando `true`, o mesmo fluxo passa a
criar a corrida guest (`create_guest_ride_internal`) e o dispatch existente
aciona os motoristas de mototáxi/ambos. Status (procurando, aceitou com
nome/placa, a caminho, concluída, cancelada) volta pelo direct via
`/api/instagram-status`.

## Peças

- `api/_instagram.js` — máquina de estados da conversa.
- `api/_instagram-server.js` — banco, envio oficial, assinatura, status.
- `api/instagram-webhook.js` — webhook da Meta (verificação + HMAC +
  idempotência pelo `mid`).
- `api/instagram-status.js` — cron de status (CRON_SECRET).
- `api/instagram-localizacao.js` — API da janela do link: valida token
  (hash, expiração, uso único atômico), coordenadas no raio da cidade,
  cotação com preço do servidor e confirmação que cria a corrida só
  com a trava liberada.
- `confirmar-corrida.html` + `js/confirmar-corrida.js` — página bonita
  de captura de GPS (consentimento, fallback digitado, tela "pode
  fechar"). Token sai da barra de endereço e nunca é guardado no
  aparelho.
- `supabase/migration-instagram-gps-2026-12-15.sql` — colunas do token
  + estado `aguardando_gps` (idempotente; a migration principal já
  inclui). **Precisa rodar no SQL Editor junto da principal.**
- `supabase/migration-instagram-mototaxi-2026-12-15.sql` — tabelas
  `instagram_conversations`/`instagram_messages` com RLS
  `admin_can('suporte')`. **Precisa rodar no SQL Editor.**
- `admin/instagram.html` — fila de conversas/humano no painel.

## Ativação (pendências, nesta ordem)

1. Rodar as migrations no Supabase (principal + GPS, nesta ordem).
2. Recuperar o acesso ao @motojaapp (senha ainda não funcionava em
   2026-12-14) e ligar a conta ao app Meta novo **MotoJá Direct Teste** `1201723012256761` (config `1860609915262318`); o app antigo `2229540071323502` é só Login do Facebook
   (Instagram Messaging). A conta precisa ser profissional e estar ligada
   a uma Página do Facebook (fluxo Facebook Login) ou usar Instagram Login.
3. Permissão `instagram_manage_messages` (+ `pages_manage_metadata`/
   `pages_messaging` no fluxo com Página) e **App Review** da Meta pra
   atender o público; antes da aprovação, só contas com papel no app
   (admin/desenvolvedor/testador) conseguem conversar com o robô.
4. Envs na Vercel (Production), nunca no repo:
   - `META_APP_SECRET` — segredo do app (assinatura do webhook)
   - `INSTAGRAM_VERIFY_TOKEN` — gerado e gravado sensitive na Vercel Production em 2026-12-15 (valor fora do repo/chat; usar o mesmo na Meta)
   - `INSTAGRAM_APP_ID` — opcional, padrão `1201723012256761` no código
   - `INSTAGRAM_ACCESS_TOKEN` — token da conta/Página
   - `INSTAGRAM_GRAPH_BASE` — só se usar Instagram Login:
     `https://graph.instagram.com/v21.0` (padrão é graph.facebook.com)
5. Redirect URI OAuth: `https://motoja.eaclique.com.br/api/instagram-callback` (dobrado na função do webhook pelo limite do Hobby; code nunca ecoado/logado, sem `META_APP_SECRET` responde 503 fail-closed).
   Cadastrar o webhook no app Meta:
   `https://motoja.eaclique.com.br/api/instagram-webhook`,
   campo `messages` assinado.
6. Agendar no pg_cron (1 min) a chamada a
   `POST https://motoja.eaclique.com.br/api/instagram-status`
   com `Authorization: Bearer <CRON_SECRET>` (mesmo segredo do push).
7. Testar com uma conta testadora do app: "oi" no direct e percorrer a
   conversa; conferir a fila em admin → Instagram.

Sem token/env, nada é enviado e o webhook recusa assinatura (fail closed):
nenhuma DM real sai daqui sem a ativação completa. Só respondemos quem
chamou — sem DM em massa, sem automação não oficial.
