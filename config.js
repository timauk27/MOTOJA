/* MotoJá v9 — config.js (banco real ligado)
   A chave abaixo é a publishable/anon do Supabase: ela pode ficar no
   navegador porque quem protege os dados é o RLS do banco.
   NUNCA coloque service_role, client secret ou app secret neste arquivo.
   Google/Facebook/telefone dependem de configuração no painel do
   Supabase Auth; os botões chamam o Supabase de verdade e mostram o
   erro real se o provedor ainda não estiver configurado. */
window.MOTOJA_CONFIG = {
  SUPABASE_URL: "https://mfcnovmcabrxnfkclmeg.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_IjRgU67XjupS0essS5suqA_4NHj_HFg",
  CITY: "Entre Rios de Minas",
  STATE: "MG",
  MAP_CENTER: [-20.6700, -44.0600], // centro aproximado de Entre Rios de Minas - MG
  AUTH: {
    google: { provider: "google" },
    facebook: { provider: "facebook" },
    phone: { channel: "whatsapp" }
  },
  /* Só para estimativa na tela; o valor que vale é calculado no servidor
     a partir de pricing_config. */
  PRICING: {
    basePrice: 10.00, baseKm: 2.5, driverShare: 7.80, companyShare: 2.20,
    perKmExtra: 2.00, counterOfferAboveKm: 10
  },
  PAYMENT_METHODS: ["pix", "card"],
  /* Número oficial ainda não informado pelo Tiago: trocar antes de divulgar. */
  WHATSAPP_NUMBER: "5500000000000"
};
