# 10 — Contratos de API (Edge Functions & RPCs) e Especificação de Telas (v3)

Este documento define os contratos entre `apps/mobile`, `packages/shared/src/contracts/` e `backend/supabase/`, além do mapa de navegação e telas da evolução **NotaCerta v3** sobre as 5 abas atuais (`apps/mobile/src/app/(tabs)/_layout.tsx`) e o Design System existente (`apps/mobile/src/presentation/theme/tokens.ts`).

---

## 1. Contratos de Edge Functions (`backend/supabase/functions/`)

Todas as Edge Functions autenticadas exigem `verify_jwt: true` (`Authorization: Bearer <jwt>`).

### 1.1 `POST /functions/v1/extract-nfce` (extensão retrocompatível)
Mantém o contrato de [`packages/shared/src/contracts/nfceExtraction.ts`](../packages/shared/src/contracts/nfceExtraction.ts), adicionando campos opcionais para o modelo de 2 níveis, GTIN e endereço da loja:

```ts
export interface StoreAddressDTO {
  raw: string;
  street?: string | null;
  neighborhood?: string | null;
  city?: string | null;
  uf?: string | null;
  postalCode?: string | null;
}

export interface DraftItemDTOv3 {
  rawName: string;
  cleanName: string;
  normalizedName: string;
  canonicalKey: string;
  canonicalDisplayName: string;
  // Campos novos (opcionais para retrocompatibilidade com cache antigo)
  variantKey?: string | null;
  variantDisplayName?: string | null;
  brand?: string | null;
  packSize?: number | null;
  packUnit?: UnitType | null;
  gtinEan?: string | null;
  lineDiscount?: number;
  category: CategoryName;
  quantity: number;
  unit: UnitType;
  unitPrice: number;
  totalPrice: number;
  lineIndex: number;
}

export interface ReceiptDraftDTOv3 extends Omit<ReceiptDraftDTO, "items"> {
  storeAddress?: StoreAddressDTO | null;
  items: DraftItemDTOv3[];
}
```

### 1.2 `POST /functions/v1/ingest-community-prices` (nova)
Acionada em segundo plano **somente após o usuário confirmar e salvar a nota** em `/receipt/draft`.

```ts
export interface IngestCommunityPricesRequest {
  accessKey: string;
  cnpj: string;
  storeName: string;
  storeAddress?: StoreAddressDTO | null;
  purchasedAt: string; // ISO-8601
  items: Array<{
    canonicalKey: string;
    canonicalDisplayName: string;
    variantKey?: string | null;
    variantDisplayName?: string | null;
    brand?: string | null;
    packSize?: number | null;
    packUnit?: UnitType | null;
    gtinEan?: string | null;
    category: CategoryName;
    quantity: number;
    unit: UnitType;
    unitPrice: number;
    totalPrice: number;
    lineDiscount?: number;
  }>;
}

export interface IngestCommunityPricesResponse {
  status: "ingested" | "opted_out" | "duplicate_receipt";
  observationsCreated: number;
  promosDetected: number;
  storeGeocodeStatus?: "pending" | "ok" | "failed";
}
```

**Regras de servidor executadas na função:**
1. Lê `public.profiles.share_prices_anonymously` para o `auth.uid()`. Se `false`, retorna `{ status: "opted_out", observationsCreated: 0, promosDetected: 0 }`.
2. Calcula `receipt_hash = HMAC-SHA256(SERVER_PEPPER, accessKey)` e consulta `private.ingested_receipt_hashes`. Se já existir, retorna `{ status: "duplicate_receipt", ... }`.
3. Executa upsert em `public.community_stores` por `cnpj`; se `geocode_status = 'pending'`, dispara geocodificação única.
4. Consolida itens repetidos usando `consolidateItemsForCommunity()` de `@notacerta/shared` (1 observação por `(nota, produto/variante, unidade)` com preço unitário ponderado).
5. Resolve/cria `canonical_products` e `product_variants` (idempotente).
6. Para cada item consolidado, calcula a mediana dos últimos 30 dias (do mercado ou região); se `effectiveUnitPrice <= median30d * 0.85`, marca `is_promo = true` e preenche `promo_discount_pct`.
7. Grava em `public.price_observations` com **`observed_at = date_trunc('hour', purchasedAt)`** e `expires_at = observed_at + interval '14 days'`.
8. Grava o hash em `private.ingested_receipt_hashes` e os IDs em `private.price_observation_audit` (apenas para rate-limit e contador de impacto pessoal).

### 1.3 `POST /functions/v1/report-community-price` (nova)
Suporta criação de reporte manual na gôndola e, opcionalmente, pré-preenchimento via OCR/IA de foto da etiqueta.

```ts
export interface OcrLabelRequest {
  mode: "ocr_label";
  imageBase64: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
}

export interface OcrLabelResponse {
  detectedProductName: string | null;
  detectedUnitPrice: number | null;
  detectedUnit: UnitType | null;
  isPromoLabel: boolean;
  matchedCandidates: Array<{
    canonicalKey: string;
    canonicalDisplayName: string;
    variantKey: string | null;
    variantDisplayName: string | null;
  }>;
}

export interface SubmitCommunityReportRequest {
  mode: "submit";
  communityStoreId: number;
  canonicalKey: string;
  variantKey?: string | null;
  unit: UnitType;
  unitPrice: number;
  isPromo: boolean;
  hasLabelPhoto?: boolean;
  confirmOutlier?: boolean;
}

export interface SubmitCommunityReportResponse {
  observationId: number;
  status: "active";
  expiresAt: string;
}

export type ReportCommunityPriceErrorCode =
  | "OUTLIER_CONFIRMATION_REQUIRED"
  | "RATE_LIMIT_EXCEEDED"
  | "INVALID_STORE"
  | "INVALID_PRODUCT"
  | "UNAUTHORIZED";
```

**Regras de servidor:**
- Se `unitPrice > median30d * 3` ou `unitPrice < median30d * 0.25` e `!confirmOutlier` e `!hasLabelPhoto`, responde `422` com `OUTLIER_CONFIRMATION_REQUIRED` + `medianPrice` de referência.
- Rate-limit verificado via `private.price_observation_audit` (ex.: máximo 15 reportes/hora e 40 reportes/dia por usuário).
- TTL inicial: **`48h`** (sem foto) ou **`72h`** (com `hasLabelPhoto = true`).

---

## 2. Contratos de RPCs PostgreSQL (`public.*`)

| RPC | Segurança | Finalidade |
|---|---|---|
| `get_nearby_promotions` | `SECURITY INVOKER` | Radar de promoções ativas com expansão progressiva de cold-start |
| `compare_community_prices` | `SECURITY INVOKER` | Comparador comunitário em 2 níveis (`canonical` ou `variant`) |
| `get_receipt_xray` | `SECURITY INVOKER` | Raio-X da compra comparando itens de uma nota do usuário com a região |
| `vote_price_observation` | `SECURITY DEFINER` (`set search_path = ''`) | Voto estilo Waze com bloqueio de auto-voto e atualização de TTL/status |
| `suggest_catalog_merge` | `SECURITY DEFINER` (`set search_path = ''`) | Abre sugestão em `public.catalog_merge_suggestions` |
| `get_my_contribution_impact` | `SECURITY DEFINER` (`set search_path = ''`) | Contador discreto pessoal lendo `private.price_observation_audit` somente para `auth.uid()` |
| `delete_user_receipt` | `SECURITY INVOKER` | Soft-delete (`deleted_at = now()`) da nota pessoal do usuário e atualização de `user_receipt_periods` |
| `pull_user_receipts_since` | `SECURITY INVOKER` | Pull-sync incremental de notas, lojas, itens e tombstones para restaurar em outro dispositivo |

### Assinaturas SQL e Retornos

#### `get_nearby_promotions(p_lat, p_lng, p_radius_km, p_city, p_uf, p_category, p_limit, p_offset)`
```ts
export type GeoScope = "radius" | "city" | "state";

export interface NearbyPromotionDTO {
  observationId: number;
  communityStoreId: number;
  storeName: string;
  neighborhood: string | null;
  city: string | null;
  distanceKm: number | null;
  isFavoriteStore: boolean;
  canonicalKey: string;
  canonicalDisplayName: string;
  variantKey: string | null;
  variantDisplayName: string | null;
  category: CategoryName;
  unitPrice: number;
  unit: UnitType;
  promoDiscountPct: number | null;
  source: "verified_nfce" | "community_report";
  observedAt: string;
  expiresAt: string;
  confirmCount: number;
  rejectCount: number;
  scopeApplied: GeoScope;
}
```
- Se `p_lat`/`p_lng` resultarem em `< 2` mercados ou `< 5` promoções ativas no raio, a RPC faz fallback automático para `city` e depois `state`, preenchendo `scopeApplied`.

#### `compare_community_prices(p_canonical_key, p_variant_key, p_level, p_lat, p_lng, p_radius_km, p_city, p_uf)`
```ts
export interface CommunityPriceComparisonDTO {
  level: "canonical" | "variant";
  scopeApplied: GeoScope;
  canonicalKey: string;
  variantKey: string | null;
  displayName: string;
  unit: UnitType;
  minPrice: number;
  medianPrice: number;
  maxPrice: number;
  savingPercent: number;
  offers: Array<{
    observationId: number;
    communityStoreId: number;
    storeName: string;
    distanceKm: number | null;
    isFavoriteStore: boolean;
    variantDisplayName: string | null;
    unitPrice: number;
    unit: UnitType;
    source: "verified_nfce" | "community_report";
    isPromo: boolean;
    observedAt: string;
    expiresAt: string;
    confirmCount: number;
    rejectCount: number;
    diffFromBest: number;
  }>;
}
```

#### `get_receipt_xray(p_receipt_id, p_lat, p_lng, p_radius_km)`
```ts
export type XrayStatus = "good_deal" | "average" | "expensive" | "no_data";

export interface ReceiptXrayDTO {
  receiptId: number;
  scopeApplied: GeoScope | "none";
  potentialSavingsTotal: number;
  items: Array<{
    canonicalKey: string;
    variantKey: string | null;
    displayName: string;
    paidUnitPrice: number;
    quantity: number;
    unit: UnitType;
    regionMinPrice: number | null;
    regionMedianPrice: number | null;
    bestStoreName: string | null;
    potentialSaving: number;
    status: XrayStatus;
  }>;
}
```
- Janela de comparação: `±7 dias` em torno de `receipt.purchased_at` na região ativa.
- Semáforo:
  - `good_deal`: `paidUnitPrice <= regionMedianPrice * 0.95`
  - `average`: entre `0.95×` e `1.08×` da mediana
  - `expensive`: `paidUnitPrice > regionMedianPrice * 1.08`
  - `no_data`: sem observações equivalentes na janela

#### `vote_price_observation(p_observation_id, p_vote_type)`
- Entrada: `p_vote_type in ('still_valid', 'ended', 'wrong_price')`.
- Recusa auto-voto consultando `private.price_observation_audit` (retorna erro `SELF_VOTE_NOT_ALLOWED`).
- Atualiza `confirm_count` / `reject_count`:
  - `still_valid`: estende `expires_at = least(created_at + interval '7 days', greatest(expires_at, now()) + interval '48 hours')`.
  - `ended` com `reject_count >= 2` e `reject_count > confirm_count`: marca `status = 'expired'`.
  - `wrong_price` com `reject_count >= 2` e `reject_count > confirm_count`: marca `status = 'rejected'`.

#### `get_my_contribution_impact()`
```ts
export interface ContributionImpactDTO {
  nfceObservationsCount: number;
  manualReportsCount: number;
  totalConfirmationsReceived: number;
}
```

#### `delete_user_receipt(p_receipt_id)` e `pull_user_receipts_since(p_since)`
- `delete_user_receipt`: marca `deleted_at = now()`, `updated_at = now()` na nota do usuário e garante decremento correto em `public.user_receipt_periods`.
- `pull_user_receipts_since(p_since timestamptz)`: retorna lojas, notas (incluindo tombstones `deleted_at is not null`) e itens alterados após `p_since`, permitindo sincronizar um novo aparelho rapidamente.

---

## 3. Mapa de Navegação e Especificação de Telas v3

Evolui as **5 abas** de `apps/mobile/src/app/(tabs)/_layout.tsx` mantendo a identidade visual de `apps/mobile/src/presentation/theme/tokens.ts` (`brand.primary: #1F6E50`, `brand.dark: #144D38`, `bg.canvas: #F6F8F7`):

```mermaid
flowchart LR
    T1["Aba 1: Inicio (/(tabs)/index)"]
    T2["Aba 2: Notas (/(tabs)/receipts)"]
    T3["Aba 3: Botao central (+)"]
    T4["Aba 4: Explorar/Comparar (/(tabs)/compare)"]
    T5["Aba 5: Lista (/(tabs)/shopping-list)"]

    T1 --> S["Perfil & Configuracoes (/settings)"]
    T2 --> RD["Detalhe + Raio-X (/receipt/[id])"]
    T3 --> SCAN["Ler QR Code NFC-e (/(tabs)/scan)"]
    T3 --> REP["Reportar Preco/Promocao (/report-price)"]
    SCAN --> DRAFT["Revisar Rascunho (/receipt/draft)"]
    DRAFT --> RD
```

### Detalhamento por Tela

| Rota | Papel na v3 | Principais Elementos de UI |
|---|---|---|
| `/(tabs)/index` (**Início**) | Visão combinada pessoal + comunidade | Hero card mensal atual + atalho no topo para `/settings` + bloco **"Radar de Promoções Perto de Você"** (com badge de escopo quando houver expansão de cold-start) + top economia + gastos por categoria + últimas notas |
| `/(tabs)/receipts` (**Notas**) | Controle pessoal completo | Busca, filtros por período/categoria, exportação CSV 10 colunas, ação de **excluir nota** (swipe ou menu com confirmação) sincronizada com nuvem |
| `/receipt/[id]` (**Detalhe + Raio-X**) | Auditoria + inteligência comparativa | Itens originais + reclassificação de categoria + exclusão de nota + novo card **"Raio-X da Compra"** com economia potencial total e semáforo por item (`Bom negócio` / `Na média` / `Acima da região`) |
| Botão central **`+`** | Ação rápida de contribuição | Bottom sheet com 2 opções grandes: **"Ler QR Code NFC-e"** (`/(tabs)/scan`) e **"Reportar Preço / Promoção"** (`/report-price`) |
| `/report-price` (**Reporte Rápido**) | Contribuição na gôndola em 3 toques | Passo 1: mercado sugerido por GPS ou busca · Passo 2: busca no catálogo (2 níveis) ou foto da etiqueta com OCR opcional · Passo 3: preço unitário, unidade e switch **"É promoção?"** (+ diálogo de confirmação se disparar guardrail de outlier) |
| `/(tabs)/compare` (**Explorar & Comparar**) | Radar e comparador | Abas internas **Radar de Promoções** e **Comparar Produto** · Toggles **Comunidade vs Meus Preços** e **Produto Base vs Marca Exata** · Cards com selos `NFC-e verificada` (`semantic.successSoft`) vs `Comunidade` (`semantic.warningSoft`), distância, idade relativa ("há 4h"), botões **`Ainda vale` / `Acabou` / `Preço errado`** e link **"Reportar erro de produto"** (`suggest_catalog_merge`) |
| `/(tabs)/shopping-list` (**Lista Inteligente**) | Planejamento otimizado | Seletor de referência (**Preços da comunidade na região** vs **Meu histórico**) agrupando itens pelo mercado mais barato, priorizando mercados favoritos e exibindo distância |
| `/settings` (**Perfil & Configurações**) | Privacidade, região e sync | Toggle LGPD **"Compartilhar preços anonimamente"** · Seletor de raio (`3 km` / `5 km` / `10 km`) + cidade/bairro manual · Lista de **Meus Mercados Favoritos** · Contador discreto de impacto comunitário · Botão **"Restaurar / Sincronizar notas"** (`pull_user_receipts_since`) |
