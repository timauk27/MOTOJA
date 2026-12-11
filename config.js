/* ==========================================================================
   MotoJá — config.js
   --------------------------------------------------------------------------
   SUPABASE — preencher depois, no painel do Supabase do Tiago:
     1. Rode ~/workspace/motoja/supabase/schema.sql no SQL Editor do Supabase.
     2. Copie a URL do projeto e a chave ANON em Settings > API.
     3. Cole aqui (ou, em produção na Vercel, use variáveis de ambiente e
        injete esses valores no build — NUNCA cole a chave service_role
        aqui, e nunca suba chaves reais para um repositório público).
   Enquanto SUPABASE_URL / SUPABASE_ANON_KEY estiverem vazias, o site roda
   em MODO DE TESTE, salvando pedidos, motoristas e tickets no
   localStorage do navegador e avisando isso na tela. Nada é inventado
   como "conectado ao Supabase" quando não está.
   ========================================================================== */
window.MOTOJA_CONFIG = {
  SUPABASE_URL: "",       // ex.: "https://xxxx.supabase.co"
  SUPABASE_ANON_KEY: "",  // chave ANON (publishable) — nunca a service_role
  CITY: "Entre Rios de Minas",
  STATE: "MG",
  // Preço decidido pelo Tiago (2026-12-10). Deve ser igual à linha ativa
  // de public.pricing_config no Supabase (scope 'both').
  PRICING: {
    basePrice: 10.00,     // R$ 10,00 até baseKm
    baseKm: 2.5,
    driverShare: 7.80,    // R$ 7,80 para o motorista
    companyShare: 2.20,   // R$ 2,20 para a empresa
    // Valor por km ACIMA de baseKm — EM ABERTO (null).
    // NÃO inventar um valor aqui. Quando for null, o site mostra
    // "a confirmar" e o pedido fica como valor a confirmar pelo admin.
    perKmExtra: null
  },
  PAYMENT_METHODS: ["pix", "card"], // só Pix ou cartão — sem dinheiro
  DRIVER_DOCUMENTS: ["cnh", "cpf", "plate", "photo"] // só esses quatro
};
