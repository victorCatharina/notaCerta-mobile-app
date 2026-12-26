# 02 — Arquitetura Técnica v2 (Monorepo SOLID + Supabase + Pipeline 4-Camadas)

## 1. Separação Estrita de Responsabilidades

- **`packages/shared` (`@notacerta/shared`)**: núcleo puro de domínio e contratos HTTP (`CATEGORIES` com 12 categorias, `normalizeUnit`, `parseAccessKey`, `parsePtBrDateTimeToIso`, `analytics`, `sheetsExporter`). Zero acoplamento com React Native, SQLite ou Deno.
- **`backend/supabase`**: infraestrutura de servidor:
  - `migrations/20261205000001_initial_schema.sql`: tabelas multi-usuário em `public` com RLS `(select auth.uid()) = user_id` e tabelas em schema `private` (invisíveis na Data API) para cache de notas, cache semântico de produtos e telemetria de tokens.
  - `functions/extract-nfce`: Edge Function Deno seguindo SOLID (`ISefazFetcher`, `IHtmlParserRegistry`, `IAiEnricher`, `ICacheRepository` injetados em `ExtractNfceUseCase`).
- **`apps/mobile` (`@notacerta/mobile`)**: aplicativo Expo Router offline-first organizado em `domain/ports`, `infrastructure` (Supabase Auth, Gateway, Sync, SQLite + fila offline `pending_extractions`), `application` (`AuthContext`, `DraftReceiptContext`, `DataContext`) e `presentation` (Design System alinhado ao Penpot).

---

## 2. Fluxo Completo de Captura e Revisão em Rascunho

1. Usuário escaneia o QR Code (ou cola URL/chave) em `/(tabs)/scan`.
2. Se houver internet e sessão Supabase, o gateway chama `extract-nfce` (`verify_jwt: true`).
3. O backend executa o pipeline de 4 camadas e devolve `ReceiptDraftDTO` + metadados de economia (`cacheHit`, `catalogCacheHits`, `aiItemsEnriched`, `hasTotalMismatch`).
4. O app abre `/receipt/draft` **sem gravar no banco ainda**. O usuário revisa/ajusta nomes ou categorias e toca em **"Confirmar e Salvar Nota"**, persistindo atomicamente no SQLite local e sincronizando com o PostgreSQL.
5. Caso o usuário esteja sem sinal no supermercado, o QR Code entra automaticamente em `pending_extractions` para extração posterior com um toque.
