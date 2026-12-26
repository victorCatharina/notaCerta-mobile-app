# 03 — Modelo de Dados (SQLite Local & Sync Futuro)

O esquema relacional foi projetado para preservar **100% de fidelidade** com as 10 colunas da planilha `Compras-Mercado` e, ao mesmo tempo, resolver as limitações de comparação de preços entre estabelecimentos.

---

## 1. Diagrama Entidade-Relacionamento

```mermaid
erDiagram
    stores ||--o{ receipts : emite
    receipts ||--o{ receipt_items : contem
    canonical_products ||--o{ product_aliases : agrupa
    canonical_products ||--o{ shopping_list_items : referencia
    stores ||--o{ product_aliases : opcional

    stores {
        text id PK
        text cnpj UK
        text name
        text short_name
        text created_at
    }

    receipts {
        text id PK
        text access_key UK
        text store_id FK
        text purchased_at
        real total_amount
        integer item_count
        text source
        text created_at
    }

    receipt_items {
        text id PK
        text receipt_id FK
        text raw_name
        text normalized_name
        text canonical_key
        text category
        real quantity
        text unit
        real unit_price
        real total_price
        integer line_index
    }

    canonical_products {
        text canonical_key PK
        text display_name
        text default_category
        text default_unit
    }

    product_aliases {
        text id PK
        text normalized_raw_name
        text canonical_key FK
        text store_cnpj
    }

    shopping_list_items {
        text id PK
        text canonical_key
        text label
        real quantity
        text unit
        integer checked
        text created_at
    }
```

---

## 2. Tabelas e Regras de Integridade

### `stores`
- Armazena supermercados identificados unicamente por `cnpj` (`01.707.818/0006-16`, `43.259.548/0004-06`, etc.).
- `short_name`: nome curto exibido em cards e chips (`Vichesse Sgariboldi`, `Cavicchiolli`).

### `receipts`
- `access_key` (`UNIQUE`): chave de 44 dígitos da NFC-e impede importação duplicada do mesmo cupom fiscal.
- `purchased_at`: ISO-8601 (`2026-11-14T21:34:00-03:00`) para ordenação precisa e agrupamento mensal.
- `source`: `'seed' | 'qrcode' | 'manual'`.

### `receipt_items`
- Mantém cada linha original do cupom (`line_index`), permitindo somatórios exatos e exportação fiel à aba `Itens`.
- `category`: restrita às 7 categorias da planilha (`Bebidas`, `Limpeza & Casa`, `Mercado (Mercearia)`, `Hortifruti`, `Açougue & Frios`, `Higiene Pessoal`, `Padaria & Lanches`).
- `unit`: `'UN' | 'KG'`.
- `canonical_key`: chave de agrupamento (ex.: `'cebola'`, `'leite-longa-vida-1l'`, `'peito-frango-fatiado'`) usada pelo Comparador e pela Lista Inteligente.

### `canonical_products` e `product_aliases`
- Resolve o problema real observado na planilha:
  - `"Cebola Nacional KG"` + `"Cebola Granel"` → `canonical_key = 'cebola'` (`Cebola`)
  - `"Leite Longa Vida Piracanjuba Integral 1L"` + `"Leite Longa Vida Italac Desnatado 1L"` → `canonical_key = 'leite-longa-vida-1l'` (`Leite Longa Vida 1L`)
  - `"Detergente Líquido Ypê Neutro 500 ml"` + `"Detergente Líquido Ypê Coco 500 ml"` → `canonical_key = 'detergente-ype-500ml'` (`Detergente Ypê 500ml`)
- Quando o usuário edita o vínculo de um item no futuro, o alias é persistido e passa a agrupar novas notas automaticamente.

### `shopping_list_items`
- Lista de compras ativa no dispositivo. Quando `canonical_key` está preenchido, o otimizador busca automaticamente o menor `unit_price` histórico por estabelecimento.

### `sync_queue` (preparada para v2)
- Fila local de operações pendentes (`INSERT_RECEIPT`, `UPDATE_ITEM_CATEGORY`) para sincronização eventual com Supabase/Firebase ou Google Sheets API quando houver conectividade.
