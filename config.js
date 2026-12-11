/* MotoJá v3 — config.js (modo de teste)
   Supabase: URL e ANON key VAZIAS por enquanto. Nada aqui é uma chave real.
   Quando o schema.sql for rodado no Supabase, preencha aqui (ou por variável
   de ambiente na Vercel). Nunca coloque a chave service_role neste arquivo. */
window.MOTOJA_CONFIG = {
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  CITY: "Entre Rios de Minas",
  STATE: "MG",
  PRICING: {
    basePrice: 10.00,   // R$ 10,00 até baseKm
    baseKm: 2.5,
    driverShare: 7.80,  // só aparece no admin/financeiro
    companyShare: 2.20,
    perKmExtra: null    // EM ABERTO — nunca inventar; acima de 2,5 km = a confirmar
  },
  PAYMENT_METHODS: ["pix", "card"] // só Pix ou cartão — sem dinheiro
};
