# NotaCerta v2

Aplicativo mobile offline-first em **React Native + Expo (TypeScript)** com backend **Supabase** (PostgreSQL + RLS + Edge Functions Deno + Gemini 3.5 Flash-Lite), evoluído a partir da planilha **`Compras-Mercado`** e do seu Apps Script original.

---

## Arquitetura Monorepo (SOLID & Separação Backend/Frontend)

```text
D:\development\github\notaCerta-mobile-app
├── packages/shared/                     # @notacerta/shared — domínio puro, 12 categorias, unidades, contratos HTTP, analytics & CSV
├── backend/supabase/
│   ├── migrations/                      # Schema public (RLS) + private (caches globais anônimos)
│   └── functions/extract-nfce/          # Edge Function Deno (Pipeline 4-Camadas SOLID + testes)
├── apps/mobile/                         # @notacerta/mobile — Expo Router + SQLite + Supabase Auth & Sync
└── docs/                                # Documentação técnica v2
```

---

## Pipeline de Extração NFC-e em 4 Camadas (Redução Máxima de Custo de IA)

1. **Tier 0 — Cache Global de Notas (`private.nfce_extraction_cache`)**: consulta por `access_key` (44 dígitos) responde em `< 50 ms` com **0 tokens** e **0 chamadas à SEFAZ**.
2. **Tier 1 — Parser HTML Determinístico (`cheerio`)**: extrai números 100% exatos (quantidade, unidade, valor unitário, total, desconto, valor pago, CNPJ, data ISO-8601) sem enviar HTML bruto para a IA. Short-circuit imediato com `SEFAZ_CAPTCHA_REQUIRED` se houver CAPTCHA.
3. **Tier 2 — Cache Semântico de Catálogo (`private.product_catalog_cache`)**: produtos já vistos (como `Cebola Nacional KG`, `Leite Longa Vida...`) são enriquecidos e categorizados localmente com **0 tokens**.
4. **Tier 3 — Gemini 3.5 Flash-Lite Batch (`@google/genai`, `store: false`, JSON Schema estrito)**: apenas os nomes inéditos seguem em lote enxuto (sem HTML nem valores) para expandir abreviações, gerar `canonicalKey` e classificar nas **12 categorias exatas** (`Mercado (Mercearia)`, `Açougue & Frios`, `Hortifruti`, `Padaria & Lanches`, `Bebidas`, `Limpeza & Casa`, `Higiene Pessoal`, `Farmácia`, `Combustível`, `Pet`, `Alimentação Fora`, `Outros`).

---

## Configuração Rápida

1. Configure o secret da IA no Supabase Dashboard (`Edge Functions > Secrets`):
   - `GEMINI_API_KEY`
2. Copie `apps/mobile/.env.example` para `apps/mobile/.env`.
3. Instale dependências e rode os checks na raiz:

```powershell
npm install
npm run typecheck
npm test
npm run mobile:start
```
