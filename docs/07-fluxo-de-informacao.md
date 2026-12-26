# 07 — Fluxo de Informação do Aplicativo (NotaCerta v2)

Este documento descreve o fluxo completo de informação do **NotaCerta v2**, desde a autenticação do usuário até a captura de cupons fiscais (NFC-e), processamento híbrido (WebView + Edge Function 4-Camadas + Gemini), revisão em rascunho, persistência **offline-first** em SQLite, sincronização com Supabase PostgreSQL (RLS) e consumo analítico nas telas e exportação CSV.

![Fluxo de Informação — NotaCerta v2](./07-fluxo-de-informacao.png)

> **Arquivo editável:** [`07-fluxo-de-informacao.excalidraw`](./07-fluxo-de-informacao.excalidraw) (o arquivo [`07-fluxo-de-informacao.png`](./07-fluxo-de-informacao.png) também contém a cena Excalidraw embutida nos metadados e pode ser reaberto diretamente no Excalidraw).

---

## Visão Geral das 6 Etapas do Fluxo

### 1. Autenticação & Acesso
- **Telas de Autenticação (`apps/mobile/src/app/(auth)/`)**: `login.tsx`, `register.tsx` e `verify-otp.tsx` (código de 8 dígitos) comunicam-se com o **Supabase Auth** por meio do `SupabaseAuthService`.
- **Perfil automático**: ao criar um usuário em `auth.users`, a trigger `on_auth_user_created` (`private.handle_new_user()`) cria o registro correspondente em `public.profiles`.
- **Modo Demo Local**: caso o usuário escolha explorar sem login, `AuthContext` ativa `isDemoMode` e o `DataContext` passa a utilizar `DemoOfflineNfceGateway` em vez do gateway remoto.
- **Roteamento (`RootNavigator`)**: observa `identity`, `isDemoMode` e `isAuthReady` em `apps/mobile/src/app/_layout.tsx` para direcionar entre `(auth)` e `(tabs)`.

### 2. Captura NFC-e, Validação & Fila Offline
- **Entrada (`/(tabs)/scan`)**: o usuário lê o QR Code via câmera (`expo-camera`) ou informa manualmente a URL da SEFAZ / chave de 44 dígitos.
- **Validação pura (`@notacerta/shared`)**: `extractNfceFromQr` e `parseAccessKey` validam a estrutura de 44 dígitos (UF, AAMM, CNPJ, modelo `65`, série, número e dígito verificador Módulo 11).
- **Deduplicação local**: `DataContext.extractToDraft` consulta `receipts.access_key` no SQLite local; se a nota já existir, abre diretamente `/receipt/[id]` sem duplicar.
- **Consulta prévia de cache**: para usuários autenticados (quando `!forceRefresh`), `SupabaseNfceGateway.checkCache` chama `extract-nfce` com `cacheOnly: true` para verificar se a nota já está em cache global.
- **Captura client-side (`SefazWebViewModal`)**: em iOS e Android, se não houver cache hit, o `SefazWebViewContext` abre uma `WebView` inicialmente oculta carregando a URL da SEFAZ. O script injetado (`DOM_WATCHER_SCRIPT`) monitora o DOM em busca do cupom pronto (`RECEIPT_READY`), erro de nota não encontrada (`NOT_FOUND`), bloqueio (`BLOCKED`) ou CAPTCHA (`NEEDS_INTERACTION`). Caso ocorra CAPTCHA ou lentidão acima de `8s` (`HIDDEN_PROMOTE_TIMEOUT_MS`), o modal se torna visível para o usuário concluir a verificação e enviar o `clientHtml`.
- **Fila Offline (`pending_extractions`)**: se houver erro de rede ou indisponibilidade da SEFAZ (`NETWORK_ERROR` / `SEFAZ_UNAVAILABLE`), o QR payload é enfileirado em `pending_extractions` no SQLite, exibido no `OfflineQueueBanner` da Home e reprocessável com um toque via `retryPendingItem`.

### 3. Backend Supabase — Edge Function `extract-nfce` (Pipeline 4-Camadas)
Executado em `backend/supabase/functions/extract-nfce/` (`ExtractNfceUseCase`), utilizando o schema `private` (inacessível à Data API pública e acessado apenas via `service_role`):

1. **Tier 0 — Cache Global (`private.nfce_extraction_cache`)**: busca por `access_key`. Em caso de *cache hit*, retorna o `ReceiptDraftDTO` imediatamente (0 tokens de IA e 0 requisições à SEFAZ).
2. **HTML Guard & Fetcher**: valida `clientHtml` autenticado por JWT (tamanho máximo e assinatura de documento SEFAZ via `validateSefazHtml`) ou realiza busca server-side via `SefazHttpFetcher`.
3. **Tier 1 — Parser HTML Determinístico (`SefazSpHtmlParser`)**: extrai estabelecimento, CNPJ, data/hora, descontos, totais e itens com quantidades e preços exatos usando Cheerio.
4. **Tier 2 — Catálogo Semântico (`private.product_catalog_cache`)**: consulta nomes normalizados já conhecidos para obter `cleanName`, `canonicalKey`, `canonicalDisplayName` e uma das 12 categorias padrão (`CATEGORIES`).
5. **Tier 3 — Enriquecimento em Lote (`GeminiEnricher`)**: envia à **Google Gemini API** (`gemini-3.5-flash-lite`) com JSON Schema estruturado **apenas** os itens inéditos no catálogo, salvando os novos mapeamentos em `product_catalog_cache`.
6. **Tier 4 — Fallback IA (`cleanHtmlForAi`)**: acionado somente se o parser HTML determinístico falhar (ex.: mudança de layout da SEFAZ), estruturando o cupom completo a partir do texto limpo.
7. **Persistência de Cache & Telemetria**: grava o rascunho em `private.nfce_extraction_cache` (respeitando validações de integridade para `clientHtml`) e registra métricas de tokens e latência em `private.ai_usage_logs`.

### 4. Revisão em Rascunho em Memória
- **Estado temporário (`DraftReceiptContext` + `/receipt/draft`)**: `setDraft(draft, meta)` mantém o `ReceiptDraftDTO` e os metadados (`cacheHit`, `extractionMode`, `catalogCacheHits`, `aiItemsEnriched`, `hasTotalMismatch`) apenas em memória — **nada é gravado no banco antes da confirmação**.
- **Conferência e edição**: o usuário visualiza o resumo de economia de IA, alertas de divergência de total (`hasTotalMismatch`), indicação de itens repetidos na mesma nota e pode editar `cleanName` ou escolher qualquer uma das **12 categorias** antes de salvar ou descartar.

### 5. Persistência Offline-First & Cloud Sync
- **Fonte primária local (`expo-sqlite`)**: ao tocar em confirmar, `DataContext.confirmAndSaveDraft` persiste atomicamente em `stores`, `receipts`, `receipt_items`, `canonical_products` e `product_aliases` (além de gerenciar `shopping_list_items` e `pending_extractions`).
- **Sincronização em segundo plano (`SupabaseSyncAdapter`)**: se houver sessão autenticada (`identity`), envia estabelecimentos, notas, itens e itens da lista de compras para o **Supabase Postgres (`schema public`)**, isolado por usuário via **RLS** (`(select auth.uid()) = user_id`).

### 6. Consumo Analítico (`@notacerta/shared`), Telas & Saídas
O `DataContext` atualiza o snapshot em memória e alimenta funções puras de `@notacerta/shared` sem acoplamento com React Native ou SQLite:
- **Home / Dashboard (`/(tabs)/index`)**: usa `calculateMonthlySummary`, `calculateCategoryBreakdown` e `findTopSavingOpportunity` para exibir total acumulado, ticket médio, barras das 12 categorias, alerta de maior economia e `OfflineQueueBanner`.
- **Comparador (`/(tabs)/compare`)**: usa `compareProductPrices` agrupado por `canonicalKey` para comparar menor, médio e maior preço e rankear supermercados.
- **Lista Inteligente (`/(tabs)/shopping-list`)**: usa `optimizeShoppingList` para dividir a lista pelo menor preço histórico por mercado, gravando marcações e novos itens no SQLite + sync na nuvem.
- **Histórico & Detalhe (`/(tabs)/receipts` e `/receipt/[id]`)**: permite busca por item/mercado/CNPJ, filtro pelas 12 categorias e reclassificação de categoria.
- **Exportação CSV (`toComprasMercadoCsv`)**: gera CSV com as **10 colunas exatas** da aba `Itens` da planilha `Compras-Mercado` (`1:1`).

---

## Resumo de Contratos e Armazenamento

| Etapa | Origem | Canal / Contrato | Destino | Persistência / Segurança |
|---|---|---|---|---|
| Autenticação | `(auth)/*` | `SupabaseAuthService` | Supabase Auth / `AuthContext` | JWT + trigger em `public.profiles` |
| Captura | `/(tabs)/scan` | `extractNfceFromQr` / `SefazWebViewModal` | `DataContext.extractToDraft` | Deduplicação local (`receipts.access_key`) |
| Offline | Erro rede/SEFAZ | `IOfflineQueueRepository` | `OfflineQueueBanner` (Home) | SQLite `pending_extractions` |
| Extração | `SupabaseNfceGateway` | `POST /functions/v1/extract-nfce` | `ExtractNfceUseCase` + Gemini | `private.*` (`service_role` apenas) |
| Revisão | `/receipt/draft` | `DraftReceiptContext` (`ReceiptDraftDTO`) | Usuário (confirmar ou descartar) | Apenas memória |
| Persistência | `DataContext` | `sqliteRepositories` + `SupabaseSyncAdapter` | SQLite local + Postgres `public.*` | Offline-first + RLS `(select auth.uid()) = user_id` |
| Consumo | Snapshot reativo | `@notacerta/shared` (`analytics`, `sheetsExporter`) | Telas `(tabs)/*` e CSV | 100% offline-ready |
