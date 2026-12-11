# Plano de Negócio — MotoJá

**Mototáxi e entregas em Entre Rios de Minas - MG**
**Versão:** 1.0 — 10 de dezembro de 2026
**Status:** Piloto / pré-lançamento — documento de trabalho, não é uma promessa de resultado
**Responsável:** Tiago VArgas

> **Como ler este documento:** tudo o que está marcado como **ESTIMATIVA** é uma hipótese de trabalho para ser validada no piloto, não um dado de mercado. Não foram usados dados de mercado sem fonte neste plano — onde não há dado público confiável para Entre Rios de Minas, o plano diz isso e trabalha com cenários conservadores. Os únicos números confirmados são os do próprio MotoJá, listados na seção 1.

---

## 1. Resumo executivo

O MotoJá é um aplicativo de mototáxi e entregas para Entre Rios de Minas - MG (cerca de 15.000 habitantes), com lançamento no dia 1 com os dois serviços juntos — corrida de passageiro e entrega de comida, mercado, farmácia e outros produtos — com foco inicial em entrega.

**O modelo, em uma frase:** o cliente pede pelo app, um motorista parceiro busca e entrega, e o MotoJá fica com uma taxa fixa por pedido/corrida.

**Números confirmados do modelo (dia 1):**

| Item | Valor |
|---|---|
| Preço até 2,5 km | R$ 10,00 por pedido/corrida |
| Repasse ao motorista (até 2,5 km) | R$ 7,80 (78%) |
| Receita da empresa (até 2,5 km) | R$ 2,20 (22%) |
| Preço acima de 2,5 km | Em aberto — valor por km configurável no admin (ver seção 5) |
| Pagamento | Somente Pix ou cartão — **sem dinheiro** |
| Documentos do motorista | CNH, CPF, placa e foto |
| Operação | 24h, conforme a disponibilidade de motoristas |
| Motoristas confirmados | **0 no momento** — captação é o gargalo nº 1 |
| CNPJ | Em andamento, **ainda não saiu** |
| Tecnologia | HTML primeiro, Android primeiro; hospedagem Vercel, banco de dados Supabase |
| Orçamento | Mínimo por enquanto — sem teto formal definido |

**Conclusão do plano:** o modelo é viável no piloto porque os custos fixos de partida são próximos de zero (Vercel e Supabase em plano gratuito, domínio eaclique.com.br já existente) e cada pedido já nasce com margem positiva para a empresa. O risco não é o custo — é a **demanda e a oferta se encontrarem**: sem motoristas suficientes, não há entrega; sem pedidos frequentes, o motorista não fica online. Por isso o plano é conservador: a meta do piloto não é lucrar, é provar que 5 a 10 motoristas conseguem atender pedidos todos os dias, com pagamento por Pix funcionando, antes de gastar com expansão, lojas ou automação em escala.

---

## 2. Problema

Em cidades pequenas como Entre Rios de Minas, o problema não é a falta de aplicativo — é a falta de um serviço organizado e confiável no dia a dia:

1. **Quem precisa enviar algo** (uma marmita, um remédio da farmácia, uma compra do mercado) depende de ligar para alguém conhecido, de mototaxista avulso ou de ir pessoalmente. Não há preço certo, prazo certo nem registro do pedido.
2. **Quem precisa de uma corrida** enfrenta o mesmo: sem padrão de preço, sem saber se há moto disponível e sem pagamento digital garantido.
3. **Lojistas** (lanchonetes, mercados, farmácias) não têm entrega própria organizada e perdem vendas para quem não pode buscar.
4. **Motociclistas** que poderiam trabalhar não têm uma vitrine: dependem de boca a boca e ficam ociosos entre uma corrida e outra.

O MotoJá não inventa a demanda — ela já existe, informal. O trabalho é organizá-la: preço fixo e visível, pedido registrado, pagamento digital e motorista identificado.

---

## 3. Solução

Um aplicativo simples, em HTML, que vira app Android, com três painéis:

- **Cliente:** pede corrida ou entrega, vê o preço antes de confirmar (R$ 10,00 até 2,5 km) e paga por Pix ou cartão.
- **Motorista:** vê pedidos abertos, aceita, entrega e recebe R$ 7,80 por pedido até 2,5 km.
- **Admin (Tiago):** acompanha pedidos, cadastra motoristas, ajusta preços — inclusive o valor por km acima de 2,5 km — e depois habilita cardápio/lojas.

**O que o MotoJá NÃO é no dia 1 (para não prometer o que não existe):**

- Não é um cardápio completo tipo iFood no lançamento. O menu de lojas fica pronto para habilitar depois.
- Não é pagamento com divisão automática (split) no dia 1. O split via Asaas ou similar só entra depois do CNPJ.
- Não é entrega garantida 24h em qualquer bairro. É 24h **conforme houver motorista online**.

**Diferencial realista:** preço fixo, pagamento digital, operação local (o dono está na cidade) e foco em entrega — onde o lojista sente o problema todo dia — e não só em corrida de passageiro.

---

## 4. Mercado local

**Cidade inicial:** Entre Rios de Minas - MG, cerca de 15.000 habitantes.

**O que se pode afirmar sem inventar dados:** não há, neste plano, nenhuma estatística de mercado, de volume de entregas ou de concorrência específica para Entre Rios de Minas com fonte verificada. Qualquer número de "mercado total" seria chute. Por isso o plano trabalha com **cenários de pedidos por dia** (seção 7), e o piloto existe justamente para medir a demanda real.

**O que se pode afirmar com segurança:**

- É uma cidade pequena: a maior parte dos deslocamentos urbanos cabe no raio de até 2,5 km — por isso o preço-base de R$ 10,00 cobre a maioria dos pedidos, e o valor por km extra precisa existir, mas não é o caso principal.
- O público-alvo é local e concentrado: moradores, comércios do centro e bairros próximos, farmácias e lanchonetes.
- A concorrência direta é informal (mototaxistas avulsos, entregadores de cada loja) e, em aplicativos grandes, a cobertura em cidade de 15 mil habitantes tende a ser fraca ou inexistente — isso é uma oportunidade, mas **não** uma garantia de demanda. Precisa ser testado.

**Segmentos (dia 1, por ordem de foco):**

1. Entrega de comida (lanchonetes e restaurantes).
2. Entrega de farmácia.
3. Entrega de mercado e produtos em geral.
4. Mototáxi (passageiro).

---

## 5. Modelo de receita e economia por pedido

### 5.1. Economia por pedido até 2,5 km (confirmada)

| | Valor | % do total |
|---|---|---|
| Preço pago pelo cliente | R$ 10,00 | 100% |
| Repasse ao motorista | R$ 7,80 | 78% |
| Receita bruta da empresa | R$ 2,20 | 22% |

**Leitura:** a cada 10 pedidos, a empresa fatura R$ 22,00 brutos e os motoristas recebem R$ 78,00. O motorista precisa fazer volume para o dia valer a pena — e isso depende de haver pedido constante, não de um preço alto por pedido.

### 5.2. Acima de 2,5 km — proposta para validar (NÃO é decisão fechada)

O valor por km extra está **em aberto, por decisão do Tiago**. A proposta deste plano, a ser testada no piloto e alterada no admin, é:

- **R$ 2,00 por km adicional** (ou fração), mantendo a mesma proporção 78% / 22%.
- Exemplo: corrida de 4 km = R$ 10,00 + 1,5 km × R$ 2,00 = **R$ 13,00** (R$ 10,14 motorista / R$ 2,86 empresa).
- Exemplo: corrida de 5 km = R$ 10,00 + 2,5 km × R$ 2,00 = **R$ 15,00** (R$ 11,70 motorista / R$ 3,30 empresa).

> Se esse valor se mostrar alto ou baixo demais no piloto, ele muda no admin. Não trave o preço extra em material impresso antes do piloto.

### 5.3. Outras receitas — só depois do piloto

- Taxa de lojas / cardápio (quando o menu for habilitado): a definir, **não** contar no ano 1 como receita garantida.
- Taxa de entrega para lojistas parceiros: a definir por contrato.
- Publicidade no app: não prevista.

**Regra do plano:** no ano 1, a única receita considerada é a taxa de R$ 2,20 por pedido até 2,5 km (mais o extra por km, quando houver). Todo o resto é upside.

### 5.4. Pagamento — como funciona enquanto não há CNPJ

- **Piloto: Pix primeiro.** O cliente paga por Pix (ou cartão, quando o meio estiver ativo). Sem dinheiro em espécie, por decisão.
- **Split automático: só depois do CNPJ.** A divisão instantânea via Asaas ou similar exige empresa formalizada e conta aprovada. Não prometer "cai na hora para os dois lados" antes disso.
- **Operação transitória (a confirmar com contador):** enquanto o CNPJ não sai, o recebimento precisa ser feito de forma que o repasse ao motorista seja registrado (comprovante, planilha, extrato). Não improvisar repasse em conta pessoal sem registro — isso vira problema fiscal e de confiança depois.
- **Taxas de Pix/cartão:** não há valor confirmado neste plano. Antes do lançamento, confirmar a taxa do meio de pagamento usado e descontá-la da receita da empresa. **Simulação (ESTIMATIVA, não é fato):** se a taxa for 1,5% sobre R$ 10,00 (R$ 0,15 por pedido), a receita líquida da empresa por pedido cai de R$ 2,20 para cerca de R$ 2,05. Usar esse tipo de simulação no controle financeiro, não como número oficial.

---

## 6. Custos

Orçamento declarado: **mínimo por enquanto**. O plano respeita isso: nada aqui exige gasto alto no piloto.

### 6.1. Custos fixos mensais (estimativa inicial)

| Item | Estimativa mensal | Observação |
|---|---|---|
| Hospedagem Vercel | R$ 0 | Plano gratuito no piloto; revisar quando o tráfego crescer |
| Banco de dados Supabase | R$ 0 | Plano gratuito no piloto; revisar por uso |
| Domínio eaclique.com.br | R$ 0 | Já existente; renovação anual a confirmar |
| Ferramentas de automação / Instagram | R$ 0 no piloto | Só gastar depois que o serviço estiver pronto (ver seção 9) |
| Contador / formalização do CNPJ | A confirmar | Custo único / mensal do contador — confirmar antes do lançamento |
| **Total fixo estimado no piloto** | **R$ 0 a baixo valor** | O custo real é tempo do Tiago + contador |

### 6.2. Custos variáveis por pedido

- Taxa do meio de pagamento (Pix/cartão): a confirmar (ver 5.4).
- Combustível e manutenção: **do motorista**, não da empresa — mas afeta a retenção do motorista (ver riscos).
- Suporte: automático no app no dia 1; atendimento humano do Tiago no piloto.

### 6.3. Ponto de equilíbrio

Com custo fixo próximo de zero no piloto, o ponto de equilíbrio financeiro é baixo: poucos pedidos por dia já cobrem as taxas de pagamento. **O ponto de equilíbrio real é operacional:** é preciso pedido suficiente por dia para o motorista valer a pena ficar online. Se um motorista faz 1 pedido por dia, ele desiste — mesmo que a empresa não tenha prejuízo. Por isso as metas são em pedidos por dia e motoristas ativos, não só em reais (ver seção 10).

---

## 7. Projeções — 3, 6 e 12 meses (ESTIMATIVAS conservadoras)

**Aviso metodológico:** estas projeções são cenários, não previsões. Não há base de demanda medida para Entre Rios de Minas, então os números partem de um crescimento gradual e modesto, assumindo que **todos** os pedidos são de até 2,5 km (o pior caso para a receita por pedido — qualquer pedido mais longo aumenta a receita). Se o piloto mostrar números diferentes, as projeções devem ser refeitas com os números reais.

**Premissas (ESTIMATIVAS):**

- Mês 1: captação e teste; poucos pedidos por dia.
- O crescimento depende de motoristas ativos, não de propaganda.
- 30 dias por mês para o cálculo; R$ 2,20 de receita da empresa por pedido.

| Cenário (run-rate no mês) | Pedidos/dia | Pedidos/mês | Total pago pelos clientes/mês | Repasse a motoristas/mês | Receita bruta da empresa/mês |
|---|---|---|---|---|---|
| **Mês 3** | 10 | 300 | R$ 3.000 | R$ 2.340 | **R$ 660** |
| **Mês 6** | 25 | 750 | R$ 7.500 | R$ 5.850 | **R$ 1.650** |
| **Mês 12** | 50 | 1.500 | R$ 15.000 | R$ 11.700 | **R$ 3.300** |

**Como ler:**

- **Mês 3 (R$ 660/mês):** é o marco de "existe demanda". Não é lucro para viver disso — é a prova de que o serviço funciona todos os dias. Se em 3 meses não houver 10 pedidos/dia, o problema é captação de demanda ou de motoristas, e o plano precisa mudar antes de gastar mais.
- **Mês 6 (R$ 1.650/mês):** com 25 pedidos/dia, já dá para pagar as taxas, um pequeno custo de operação e começar a investir em lojistas.
- **Mês 12 (R$ 3.300/mês):** com 50 pedidos/dia, o MotoJá passa a ser uma receita relevante para uma cidade de 15 mil habitantes — ainda pequena, mas com base para expandir para a próxima cidade. Esse é o cenário-base, não o teto: lojas e cardápio, quando habilitados, podem aumentar o volume.

**O que o motorista ganha (ESTIMATIVA, antes de combustível):**

- A 10 pedidos/dia divididos por 5 motoristas ativos: 2 pedidos por motorista/dia = R$ 15,60/dia. **Pouco.** Isso mostra por que o piloto precisa de poucos motoristas no início — com motorista demais e pedido de menos, ninguém ganha.
- A 25 pedidos/dia com 10 motoristas: 2,5 pedidos por motorista/dia = R$ 19,50/dia. Ainda é renda complementar, não salário.
- A 50 pedidos/dia com 15 motoristas: ~3,3 pedidos por motorista/dia = ~R$ 26,00/dia.

**Conclusão honesta:** no ano 1, para o motorista, o MotoJá é renda extra; para a empresa, é validação e construção de base. Quem prometer salário integral com esses números está mentindo. O plano de retenção precisa ser honesto sobre isso — e o crescimento de pedidos por motorista é a métrica que mais importa.

---

## 8. Plano de lançamento em fases

### Fase 0 — Teste (semanas 1–2) — JÁ EM ANDAMENTO

- [x] Protótipo HTML no ar (MotoJa.html)
- [x] Repositório GitHub timauk27/MotoJa (privado)
- [x] Projeto Vercel `motoja` criado e deploy READY
- [x] Proteção da Vercel desligada para teste público
- [ ] Testar no celular: pedir corrida e entrega, trocar de perfil cliente/motorista
- [ ] Corrigir o que quebrar no teste (link, preço, texto)

**Teste público:** https://motoja-tiagos-projects-3fd8ca63.vercel.app/MotoJa.html

### Fase 1 — Piloto em Entre Rios de Minas (semanas 3–6)

- Cadastrar os **primeiros 5 motoristas** (CNH, CPF, placa, foto — nada além disso no piloto).
- Criar bancos de dados estruturados no Supabase (Tiago já tem conta): clientes, motoristas, pedidos/corridas, pagamentos e lojistas — com regras de acesso fechadas antes de ter usuário real.
- Ativar Pix como pagamento principal; cartão quando estiver pronto.
- Definir e publicar o valor por km acima de 2,5 km (proposta na seção 5.2) e registrar a decisão.
- Operar em horário de maior movimento primeiro (almoço, jantar, fim de semana) e ampliar para 24h conforme houver motorista online — não prometer 24h com 2 motoristas.
- Meta de saída da fase: **pelo menos 5 pedidos por dia, em pelo menos 5 dias da semana, por 2 semanas seguidas.**

### Fase 2 — Lojas e cardápio (semanas 5–8, em paralelo ao piloto)

- Habilitar cadastro de lojas e menu no app, para os lojistas que quiserem vender por ali.
- Começar com 3 a 5 lojistas parceiros (lanchonete, farmácia, mercado) — poucos e bem atendidos, não dezenas mal atendidas.
- Treinar o lojista: como recebe o pedido, como embala, como chama o motorista.

### Fase 3 — Consolidação e expansão (meses 4–12)

- Formalizar o CNPJ e ativar o split via Asaas ou similar.
- Ativar o automator de Instagram para prospectar lojistas na região (só depois que o serviço estiver pronto — ver seção 9).
- Medir: pedidos/dia, tempo médio de entrega, motoristas ativos, cancelamentos, reclamações.
- Só então atacar a próxima cidade, com o playbook de Entre Rios (o que funcionou, o que não funcionou, quantos motoristas e lojistas foram necessários).

---

## 9. Captação de motoristas e lojistas

### 9.1. Motoristas — o gargalo nº 1

**Situação:** 0 confirmados. Sem motorista, não há serviço — propaganda para cliente antes de ter motorista é dinheiro jogado fora.

**Meta (ESTIMATIVA):** 5 motoristas no piloto, 10 no mês 3, 20 no mês 6, 40 no mês 12 — sempre com pedido suficiente para cada um (ver seção 7).

**Como captar (ordem de prioridade):**

1. Indicação e contato direto na cidade: mototaxistas, entregadores e motociclistas conhecidos.
2. Grupos e contatos locais (WhatsApp, Instagram) — convite pessoal, não anúncio genérico.
3. Cadastro simples: CNH, CPF, placa e foto. Qualquer burocracia além disso no piloto afasta quem poderia testar.
4. Proposta honesta: R$ 7,80 por pedido até 2,5 km, pagamento por Pix, sem taxa de cadastro, flexibilidade de horário. Não prometer renda fixa.

**Retenção:** o motorista fica se houver pedido. Acompanhar semanalmente quantos motoristas fizeram pelo menos 1 entrega na semana — quem não fez nada em 2 semanas, ligar e entender o motivo.

### 9.2. Lojistas — só depois que o serviço estiver pronto

**Regra deste plano:** não vender para lojista antes de o piloto funcionar. Vender e não entregar queima o nome na cidade — que é pequena.

**Automator de Instagram (após o serviço pronto):**

- **Objetivo:** prospectar lojistas da região pelo Instagram para vender o serviço de entrega.
- **Como (a ser detalhado na implementação):** listar perfis de lanchonetes, mercados e farmácias da região, entrar em contato de forma pessoal e com proposta clara, e acompanhar respostas — com registro de quem foi contatado, quem respondeu e quem virou parceiro.
- **Limite importante:** automação precisa respeitar as regras do Instagram e não virar spam. Contato em massa sem personalização derruba a conta e queima a marca. O automator apoia a prospecção; a venda é humana.
- **Meta (ESTIMATIVA):** 3 a 5 lojistas parceiros na Fase 2, 10 a 15 até o mês 6.

---

## 10. Metas e indicadores (KPIs)

Acompanhar semanalmente no piloto; mensalmente depois.

| Indicador | Meta mês 3 | Meta mês 6 | Meta mês 12 |
|---|---|---|---|
| Pedidos/dia (média) | 10 | 25 | 50 |
| Motoristas ativos na semana | 5–10 | 10–20 | 15–40 |
| Pedidos por motorista ativo/dia | ≥ 2 | ≥ 2,5 | ≥ 3 |
| Lojistas parceiros ativos | 3–5 | 10–15 | 20+ |
| Receita bruta da empresa/mês | R$ 660 | R$ 1.650 | R$ 3.300 |
| Cancelamentos | < 10% | < 8% | < 5% |
| Tempo médio de entrega (até 2,5 km) | Medir no piloto | Meta a definir | Meta a definir |

**Regra de decisão:** se em 3 meses o MotoJá não chegar a 10 pedidos/dia com pelo menos 5 motoristas ativos, parar e revisar preço, captação ou área de atuação — não insistir no mesmo plano nem gastar com expansão.

---

## 11. Riscos e mitigação

| Risco | Impacto | Mitigação |
|---|---|---|
| **CNPJ ainda não saiu** | Não dá para ativar split automático nem formalizar contratos com lojistas | Piloto com Pix primeiro; não prometer split com data; resolver com contador em paralelo; formalizar antes da Fase 3 |
| **Pagamento / repasse** | Erro no repasse quebra a confiança do motorista | Registro de cada pedido e pagamento; comprovante por Pix; planilha/extrato conferido semanalmente; split automático só após CNPJ |
| **Sem motoristas** | Serviço não funciona; cliente pede e não há quem atenda | Captar motoristas antes de divulgar para clientes; começar com poucos e bem atendidos; não divulgar 24h sem escala |
| **Demanda fraca** | Motorista fica ocioso e desiste | Foco em entrega (lojistas geram demanda repetida); medir pedidos/dia; ajustar preço por km e área antes de gastar com anúncio |
| **Concorrência informal / apps grandes** | Guerra de preço, perda de motorista e cliente | Preço fixo e transparente, pagamento digital, atendimento local; não entrar em guerra de preço — o diferencial é confiança e entrega de loja |
| **Segurança (passageiro, motorista, entrega)** | Acidente, roubo, extravio | Documentos do motorista arquivados; registro de cada corrida/entrega; suporte no app; orientação de segurança no cadastro; avaliar seguro quando o volume justificar |
| **Regulação municipal** | Exigência local para mototáxi / transporte | Verificar na prefeitura as regras locais antes de escalar; manter documentos e cadastro em dia |
| **Tecnologia (Supabase aberto, falha no app)** | Vazamento de dados, pedido perdido | Regras de acesso do Supabase fechadas antes de usuário real; backup dos dados; teste no celular antes de cada versão |
| **Automação do Instagram** | Conta bloqueada, imagem de spam | Respeitar limites do Instagram; contato personalizado; não comprar seguidor nem disparar em massa sem controle |
| **Orçamento mínimo** | Não dá para pagar anúncio, equipe ou suporte 24h | Operar enxuto no piloto; gastar só depois de provar demanda; não contratar antes do mês 6 |

---

## 12. Próximos passos — checklist

**Imediato (esta semana):**

- [ ] Testar o link público no celular e anotar o que precisa corrigir.
- [ ] Confirmar com o contador o prazo do CNPJ e o que pode ser feito enquanto ele não sai.
- [ ] Confirmar a taxa do Pix/cartão que será usada no piloto.
- [ ] Definir o valor por km acima de 2,5 km (proposta: R$ 2,00/km) e registrar.
- [ ] Listar 10 motociclistas da cidade para convidar como primeiros motoristas.

**Curto prazo (semanas 3–6):**

- [ ] Criar os bancos de dados estruturados no Supabase, com acesso fechado.
- [ ] Cadastrar 5 motoristas e fazer os primeiros pedidos reais.
- [ ] Criar a nova identidade visual (logo e cores) — o protótipo atual usa azul e dourado, e foi decidido criar uma identidade nova.
- [ ] Medir pedidos/dia e tempo de entrega por 2 semanas.

**Médio prazo (meses 2–6):**

- [ ] Habilitar lojas e cardápio com 3 a 5 lojistas.
- [ ] Formalizar o CNPJ e ativar o split via Asaas ou similar.
- [ ] Ativar o automator de Instagram para lojistas, com controle de contato e resposta.
- [ ] Revisar este plano com os números reais do piloto e reescrever as projeções.

---

## 13. Fontes e limites deste plano

- **Números confirmados:** preço, repasse, pagamento, documentos, cidade, tecnologia, CNPJ em andamento e motoristas (0 confirmados) — todos informados pelo Tiago em 10 de dezembro de 2026.
- **Estimativas:** projeções de pedidos/dia, receita, motoristas e lojistas — marcadas como ESTIMATIVA ao longo do documento. São cenários de trabalho, não previsões.
- **Sem dados de mercado sem fonte:** não foram usados dados de mercado, concorrência ou demanda de Entre Rios de Minas, porque não havia fonte verificada neste plano. Antes de apresentar este plano a um parceiro ou investidor, validar a demanda com os números do piloto.
- **Este plano não substitui orientação contábil ou jurídica.** CNPJ, tributos, repasse e regras de mototáxi precisam ser confirmados com contador e, se necessário, com a prefeitura.

---

*Documento preparado para Tiago VArgas — MotoJá, Entre Rios de Minas - MG, 10 de dezembro de 2026.*
*Próxima revisão: após 2 semanas de piloto, com os números reais de pedidos e motoristas.*
