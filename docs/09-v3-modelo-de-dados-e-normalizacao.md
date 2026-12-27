# 09 — Modelo de Dados Comunitário, Geolocalização e Normalização em 2 Níveis (v3)

Este documento detalha a evolução do banco de dados **PostgreSQL (Supabase)** a partir das migrações atuais (`20261205000001_initial_schema.sql`, `20261226000001_telemetry_and_monitoring.sql` e `20261227000001_receipt_periods_scalability.sql`), o pipeline híbrido de normalização de produtos, o algoritmo de consolidação de preço unitário e a evolução correspondente do SQLite local.

---

## 1. Os 3 Domínios de Persistência

A arquitetura separa estritamente:

1. **Domínio Pessoal (`public.*`, RLS estrito `(select auth.uid()) = user_id`)**: notas, itens originais, lojas pessoais, aliases, lista de compras e preferências de privacidade/localização.
2. **Domínio Comunitário (`public.*`, leitura para `authenticated`, escrita controlada via Edge Function / RPC `SECURITY DEFINER` com `set search_path = ''`)**: estabelecimentos globais geocodificados, catálogo em 2 níveis, observações de preço anônimas, votos e sugestões de fusão.
3. **Domínio Privado (`private.*`, `revoke all from public, anon, authenticated`, acesso exclusivo `service_role` / `SECURITY DEFINER`)**: caches de extração, catálogo semântico expandido, hashes de deduplicação de notas, auditoria interna de contribuição e telemetria.

> **Requisito de extensão:** além de `pg_trgm` e `unaccent` (já habilitadas em `20261205000001_initial_schema.sql`), a v3 habilita `postgis` no schema `extensions` para consultas espaciais por raio com índice GiST (`extensions.geography(Point, 4326)`).

---

## 2. Diagrama Entidade-Relacionamento (v3)

```mermaid
erDiagram
    profiles ||--o{ user_favorite_stores : "favorita"
    community_stores ||--o{ user_favorite_stores : "favoritada por"
    stores ||--o{ receipts : "emite"
    receipts ||--o{ receipt_items : "contem linhas originais"
    canonical_products ||--o{ product_variants : "possui variantes"
    community_stores ||--o{ price_observations : "pratica"
    canonical_products ||--o{ price_observations : "agrupa (nivel 1)"
    product_variants ||--o{ price_observations : "especifica (nivel 2)"
    price_observations ||--o{ price_observation_votes : "recebe"
    price_observations ||--o| price_observation_audit : "audita (private)"

    profiles {
        uuid id PK
        text full_name
        boolean share_prices_anonymously
        smallint preferred_radius_km
        text preferred_city
        text preferred_uf
        text preferred_neighborhood
    }

    community_stores {
        bigint id PK
        text cnpj UK
        text legal_name
        text display_name
        text address_raw
        text street
        text neighborhood
        text city
        text uf
        text postal_code
        double lat
        double lng
        geography location
        text geocode_status
        timestamptz geocoded_at
    }

    user_favorite_stores {
        uuid user_id PK
        bigint community_store_id PK
        timestamptz created_at
    }

    canonical_products {
        bigint id PK
        text canonical_key UK
        text display_name
        text category
        text default_unit
        text normalized_search
    }

    product_variants {
        bigint id PK
        bigint canonical_product_id FK
        text variant_key UK
        text display_name
        text brand
        text flavor_or_type
        numeric pack_size
        text pack_unit
        text gtin_ean UK
        text normalized_search
    }

    price_observations {
        bigint id PK
        bigint community_store_id FK
        bigint canonical_product_id FK
        bigint product_variant_id FK
        numeric unit_price
        text unit
        text source
        boolean is_promo
        numeric promo_discount_pct
        boolean has_label_photo
        timestamptz observed_at
        timestamptz expires_at
        integer confirm_count
        integer reject_count
        text status
    }

    price_observation_votes {
        bigint observation_id PK
        uuid user_id PK
        text vote_type
        timestamptz created_at
    }

    catalog_merge_suggestions {
        bigint id PK
        uuid reported_by_user_id FK
        text entity_type
        bigint source_id
        bigint target_id
        text reason
        text status
    }

    ingested_receipt_hashes {
        text receipt_hash PK
        bigint community_store_id
        timestamptz ingested_at
    }

    price_observation_audit {
        bigint observation_id PK
        uuid contributor_user_id
        text source
        timestamptz created_at
    }

    receipts {
        bigint id PK
        uuid user_id FK
        bigint store_id FK
        text access_key
        timestamptz purchased_at
        text purchased_year_month
        numeric total_amount
        timestamptz updated_at
        timestamptz deleted_at
    }

    receipt_items {
        bigint id PK
        bigint receipt_id FK
        text canonical_key
        text variant_key
        text variant_display_name
        text brand
        numeric pack_size
        text pack_unit
        text gtin_ean
        numeric line_discount
        numeric quantity
        text unit
        numeric unit_price
        numeric total_price
        integer line_index
    }
```

---

## 3. Especificação das Tabelas Novas e Alteradas

### 3.1 Domínio Pessoal (`public.*`)

#### `public.profiles` (alteração aditiva)
| Coluna | Tipo | Default | Finalidade |
|---|---|---|---|
| `share_prices_anonymously` | `boolean not null` | `true` | Opt-out LGPD da contribuição comunitária automática |
| `preferred_radius_km` | `smallint not null` | `5` | Raio padrão de busca (`3`, `5` ou `10`) |
| `preferred_city` | `text` | `null` | Fallback manual sem GPS |
| `preferred_uf` | `text` | `null` | UF para expansão de cold-start |
| `preferred_neighborhood` | `text` | `null` | Bairro preferencial do usuário |

#### `public.receipts` (alteração aditiva para pull-sync e exclusão)
| Coluna | Tipo | Default | Finalidade |
|---|---|---|---|
| `updated_at` | `timestamptz not null` | `now()` | Cursor de pull-sync incremental (`pull_user_receipts_since`) |
| `deleted_at` | `timestamptz` | `null` | Tombstone para exclusão sincronizada entre múltiplos dispositivos |

#### `public.receipt_items` (alteração aditiva para 2 níveis e desconto de linha)
| Coluna | Tipo | Default | Finalidade |
|---|---|---|---|
| `variant_key` | `text` | `null` | Slug da variante/marca (nível 2) |
| `variant_display_name` | `text` | `null` | Nome legível da variante (ex.: `"Leite Integral Piracanjuba 1L"`) |
| `brand` | `text` | `null` | Marca identificada (ex.: `"Piracanjuba"`) |
| `pack_size` | `numeric(12, 3)` | `null` | Tamanho da embalagem (ex.: `1`, `500`, `200`) |
| `pack_unit` | `text` | `null` | Unidade da embalagem (mesmas 8 unidades de `packages/shared/src/domain/units.ts`) |
| `gtin_ean` | `text` | `null` | Código GTIN-8/13/14 validado (quando presente na NFC-e) |
| `line_discount` | `numeric(12, 2) not null` | `0` | Desconto explícito aplicado diretamente nesta linha |

#### `public.user_favorite_stores` (nova)
- Chave primária composta `(user_id, community_store_id)`.
- RLS: `authenticated` gerencia apenas as próprias linhas (`(select auth.uid()) = user_id`).

### 3.2 Domínio Comunitário (`public.*`)

#### `public.community_stores`
- Armazena **1 registro global por `cnpj` (`unique`)**.
- Endereço estruturado (`address_raw`, `street`, `neighborhood`, `city`, `uf`, `postal_code`) extraído da NFC-e.
- Coordenadas (`lat`, `lng`, `location extensions.geography(Point, 4326)`) preenchidas uma única vez via geocoding no backend.
- Controle de estado: `geocode_status text check (geocode_status in ('pending', 'ok', 'failed'))`, `geocoded_at timestamptz`.
- **Índices**:
  - GiST em `location` (`using gist (location)`) para busca eficiente via `ST_DWithin`.
  - B-tree em `(uf, city)` para fallback manual e cold-start progressivo.

#### `public.canonical_products` (Nível 1 — Produto Base)
- Representa o produto genérico comparável entre marcas (ex.: `"Leite Integral 1L"`, `"Cebola"`, `"Detergente 500ml"`).
- `category` restrita exatamente às **12 categorias** de `packages/shared/src/domain/categories.ts`.
- `default_unit` restrita exatamente às **8 unidades** de `packages/shared/src/domain/units.ts`.
- `normalized_search` sem acentos e em minúsculas (`unaccent`), indexado via **`gin (normalized_search gin_trgm_ops)`**.

#### `public.product_variants` (Nível 2 — Marca / Embalagem)
- Vinculado a `canonical_product_id` (`FK -> public.canonical_products`).
- `variant_key` (`unique`), `display_name`, `brand`, `flavor_or_type`, `pack_size`, `pack_unit`.
- `gtin_ean` (`unique`, nullable): aceita somente códigos **GTIN-8/13/14** cujo dígito verificador seja válido (descartando códigos/SKUs internos de supermercado).
- **Índices**: `gin (normalized_search gin_trgm_ops)` e B-tree em `(canonical_product_id)`.

#### `public.price_observations` (100% Anônima)
- **Zero colunas identificadoras de nota ou autor**: sem `user_id`, sem `receipt_id` e sem `access_key`.
- `source` (`'verified_nfce' | 'community_report'`).
- `observed_at`: para `verified_nfce`, truncado para a hora cheia (`date_trunc('hour', purchased_at)`).
- `expires_at`: `observed_at + 14 days` (`verified_nfce`) ou `observed_at + 48–72 hours` (`community_report`).
- `is_promo`, `promo_discount_pct numeric(5, 2)`, `has_label_photo boolean default false`.
- `confirm_count`, `reject_count`, `status check (status in ('active', 'expired', 'rejected'))`.
- **Índices de leitura quente**:
  - `(canonical_product_id, status, expires_at desc)`
  - `(product_variant_id, status, expires_at desc)`
  - `(community_store_id, status, expires_at desc)`
  - Índice parcial: `(community_store_id, observed_at desc) where status = 'active' and is_promo = true`

#### `public.price_observation_votes`
- PK composta `(observation_id, user_id)` — impede votos duplicados do mesmo usuário na mesma observação.
- `vote_type` (`'still_valid' | 'ended' | 'wrong_price'`).
- Escrita recomendada exclusivamente via RPC `vote_price_observation` (que verifica `private.price_observation_audit` para impedir auto-voto e recalcula `expires_at` / `status`).

#### `public.catalog_merge_suggestions`
- Fila aberta para usuários sinalizarem produtos duplicados ou agrupamentos incorretos (`entity_type in ('canonical', 'variant')`, `source_id`, `target_id nullable`, `reason`, `status in ('open', 'approved', 'rejected')`).
- RLS: usuário pode inserir e consultar apenas as próprias sugestões; aprovação/fusão executada apenas por operação administrativa (`service_role`).

### 3.3 Domínio Privado (`private.*`)

| Tabela | Chave / Colunas principais | Finalidade |
|---|---|---|
| `private.product_catalog_cache` (evoluída) | Adiciona `canonical_product_id`, `product_variant_id`, `variant_key`, `brand`, `pack_size`, `pack_unit`, `gtin_ean` | Cache semântico de 0 tokens agora em 2 níveis |
| `private.ingested_receipt_hashes` (nova) | `receipt_hash text PK`, `community_store_id bigint`, `ingested_at timestamptz` | Deduplicação da ingestão comunitária usando HMAC-SHA256 com pepper de servidor sobre `access_key` (nunca armazena chave em claro nem `user_id`) |
| `private.price_observation_audit` (nova) | `observation_id bigint PK`, `contributor_user_id uuid`, `source text`, `created_at timestamptz` | Rate-limit, bloqueio de auto-voto e contador discreto de impacto no Perfil sem expor autoria |
| `private.nfce_extraction_cache` (mantida) | Existente | Tier 0 da extração NFC-e |
| `private.ai_usage_logs` (mantida) | Existente + métricas de hit GTIN / candidatos `pg_trgm` | Observabilidade de custo e qualidade de normalização |

---

## 4. Pipeline Híbrido de Normalização em 2 Níveis

Evolui o fluxo atual de `backend/supabase/functions/extract-nfce/` (`ExtractNfceUseCase` + `SefazSpHtmlParser` + `GeminiEnricher`) para evitar fragmentação de `canonical_key` entre mercados diferentes:

```mermaid
flowchart TD
    A["Item bruto da NFC-e (SefazSpHtmlParser)"] --> B["Passo 0: extrair rawName, .RCod (validar GTIN 8/13/14), endereco e desconto de linha"]
    B --> C{"Passo 1: GTIN valido existe em public.product_variants?"}
    C -- "Sim (0 tokens)" --> Z["Retorna canonical_product + product_variant exatos"]
    C -- "Nao" --> D{"Passo 2: normalized_raw_name existe em private.product_catalog_cache?"}
    D -- "Sim (0 tokens)" --> Z
    D -- "Nao" --> E["Passo 3: Busca candidatos via pg_trgm (top-8 Base + top-8 Variante)"]
    E --> F["Envia lote de ineditos + candidatos ao Gemini 3.5 Flash-Lite (JSON Schema 2 niveis)"]
    F --> G["Instrucao estrita: reutilizar canonicalKey / variantKey existentes antes de criar novos"]
    G --> H["Passo 4: Upsert idempotente em canonical_products, product_variants e product_catalog_cache"]
    H --> Z
```

### Detalhes do Passo 0 (`SefazSpHtmlParser`)
- **GTIN/EAN**: ler o código exibido em `.RCod` no HTML da SEFAZ, limpar não-dígitos e validar comprimento (`8`, `13` ou `14`) e **dígito verificador GS1**. SKUs internos da loja (ex.: `00412`, balança `20...`) são descartados para não gerar falsos matches.
- **Endereço da loja**: extrair o bloco textual logo abaixo do CNPJ no cabeçalho da NFC-e (`address_raw`), separando `street`, `neighborhood`, `city`, `uf` e `postal_code` quando possível.
- **Desconto de linha**: capturar desconto explícito vinculado ao item (quando renderizado pela SEFAZ), mantendo `line_discount = 0` por padrão quando ausente.

### Schema Estrito do Gemini (`enrichItemNamesBatch` v3)
Para cada item inédito, além de `cleanName` e `category`, o modelo recebe `candidates[]` (vindos do `pg_trgm`) e retorna:
- `canonicalKey` (kebab-case genérico, reutilizando candidato sempre que equivalente)
- `canonicalDisplayName` (ex.: `"Leite Longa Vida Integral 1L"`)
- `variantKey` (kebab-case com marca/embalagem, ou `null` para itens a granel/sem marca)
- `variantDisplayName` (ex.: `"Leite Longa Vida Piracanjuba Integral 1L"`)
- `brand`, `packSize`, `packUnit`

---

## 5. Algoritmo de Consolidação de Preço Unitário (Itens Repetidos)

A função pura deve viver em **`packages/shared`** (para uso compartilhado em testes, app e Edge Function `ingest-community-prices`):

```ts
export interface ConsolidatableItemInput {
  canonicalKey: string;
  variantKey?: string | null;
  unit: UnitType;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  lineDiscount?: number;
}

export interface ConsolidatedObservation {
  canonicalKey: string;
  variantKey: string | null;
  unit: UnitType;
  totalQuantity: number;
  effectiveTotal: number;
  effectiveUnitPrice: number;
  sourceLinesCount: number;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function consolidateItemsForCommunity(
  items: ConsolidatableItemInput[]
): ConsolidatedObservation[] {
  const buckets = new Map<string, {
    canonicalKey: string;
    variantKey: string | null;
    unit: UnitType;
    totalQuantity: number;
    effectiveTotal: number;
    sourceLinesCount: number;
  }>();

  for (const item of items) {
    if (item.quantity <= 0 || item.totalPrice <= 0) continue;
    const variantKey = item.variantKey?.trim() || null;
    const bucketKey = `${item.canonicalKey}::${variantKey ?? ""}::${item.unit}`;

    const lineDiscount = Math.max(0, item.lineDiscount ?? 0);
    const effectiveLineTotal = Math.max(0, item.totalPrice - lineDiscount);

    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.totalQuantity += item.quantity;
      existing.effectiveTotal += effectiveLineTotal;
      existing.sourceLinesCount += 1;
    } else {
      buckets.set(bucketKey, {
        canonicalKey: item.canonicalKey,
        variantKey,
        unit: item.unit,
        totalQuantity: item.quantity,
        effectiveTotal: effectiveLineTotal,
        sourceLinesCount: 1,
      });
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      ...b,
      effectiveTotal: round2(b.effectiveTotal),
      effectiveUnitPrice: round2(b.effectiveTotal / b.totalQuantity),
    }))
    .filter((o) => o.effectiveUnitPrice > 0);
}
```

### Exemplos Reais (Baseados em `Compras-Mercado`)

| Caso | Linhas na nota pessoal (`receipt_items`) | Desconto global no rodapé | Observação gerada (`price_observations`) |
|---|---|---|---|
| **1. Passado 2× com mesmo preço** (`Ovos Bregantin 12 UN`) | Linha 4: `1 UN` × `R$ 6,48` = `R$ 6,48`<br>Linha 5: `1 UN` × `R$ 6,48` = `R$ 6,48` | `R$ 0,00` | `totalQuantity = 2`, `effectiveTotal = R$ 12,96` → **`R$ 6,48 / UN`** (`sourceLinesCount = 2`) |
| **2. Pesagem fracionada em KG** (`Peito de Frango Fatiado KG`) | Linha 8: `0,300 KG` × `R$ 29,90` = `R$ 8,97`<br>Linha 9: `0,298 KG` × `R$ 29,90` = `R$ 8,91` | `R$ 0,00` | `totalQuantity = 0,598`, `effectiveTotal = R$ 17,88` → **`R$ 29,90 / KG`** (`sourceLinesCount = 2`) |
| **3. Preços diferentes + desconto na linha + desconto global** (`Creme de Leite Italac 200g`) | Linha A: `2 UN` × `R$ 3,59` = `R$ 7,18` (`lineDiscount = R$ 0,00`)<br>Linha B: `1 UN` × `R$ 3,59` = `R$ 3,59` (`lineDiscount = R$ 0,60`) | `R$ 10,00` (**ignorado** no preço unitário) | `totalQuantity = 3`, `effectiveTotal = R$ 7,18 + R$ 2,99 = R$ 10,17` → **`R$ 3,39 / UN`** (`sourceLinesCount = 2`) |

> **Nota de nível duplo:** uma observação de `variant_key = 'creme-de-leite-italac-200g'` pertence ao `canonical_product_id` correspondente a `'creme-de-leite-200g'`, permitindo ao comparador responder tanto pelo **preço da marca Italac** quanto pelo **menor creme de leite 200g** sem duplicar linhas na tabela `price_observations`.

---

## 6. Geocodificação Única por CNPJ

1. Quando uma NFC-e ou reporte introduz um CNPJ ainda não existente em `public.community_stores` (ou com `geocode_status = 'pending'`), o backend realiza **uma única chamada** ao provedor de geocoding usando `address_raw` (ou `street + neighborhood + city + uf + postal_code`).
2. Se resolvido, grava `lat`, `lng`, `location = extensions.ST_SetSRID(extensions.ST_MakePoint(lng, lat), 4326)::extensions.geography`, `geocode_status = 'ok'` e `geocoded_at = now()`.
3. Se falhar, marca `geocode_status = 'failed'` (permitindo re-tentativa em background sem bloquear a gravação de preços, e garantindo que o mercado ainda seja encontrado pelo filtro manual de `city`/`uf`).
4. **CNPJs já geocodificados nunca disparam novas chamadas de geocoding.**

---

## 7. Evolução do SQLite Local (`apps/mobile/src/infrastructure/sqlite/schema.ts`)

Para manter o app 100% offline-first e adicionar suporte a variantes, exclusão sincronizada e pull-sync multi-dispositivo:

- **`receipts`**: adicionar colunas `updated_at TEXT NOT NULL DEFAULT ''` e `deleted_at TEXT` (com migração `ALTER TABLE` idempotente na inicialização do app).
- **`receipt_items`**: adicionar colunas `variant_key TEXT`, `variant_display_name TEXT`, `brand TEXT`, `pack_size REAL`, `pack_unit TEXT`, `gtin_ean TEXT`, `line_discount REAL NOT NULL DEFAULT 0`.
- **`pending_cloud_sync`**: já existente; passa a suportar novos `entity_type` como `'DELETE_RECEIPT'`, `'COMMUNITY_INGEST'` e `'PREFERENCES_UPDATE'`.
- **Cache leve local (opcional em leitura)**: tabela `community_preferences` / `sync_metadata` para guardar `last_pulled_at` do pull-sync incremental e preferências offline de raio/região/LGPD.
