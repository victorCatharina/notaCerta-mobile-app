# 05 — Design System e Especificação das Telas (Alinhado ao Penpot)

Todos os tokens abaixo estão sincronizados 1:1 entre o arquivo do **Penpot** (`NotaCerta v1 — Telas & Tokens`) e `src/theme/tokens.ts`.

---

## 1. Tokens Visuais

### Cores da Marca e Superfícies
- `brand.primary`: `#1F6E50` (botões primários, aba ativa, FAB QR, valores destacados)
- `brand.dark`: `#144D38` (card hero do dashboard, barra de resumo da lista)
- `brand.soft`: `#E7F4EE` (banners de insight e otimização)
- `brand.border`: `#B7DFC9`
- `bg.canvas`: `#F6F8F7`
- `bg.surface`: `#FFFFFF`
- `bg.darkCamera`: `#0B1410` (fundo do leitor QR Code)
- `border.subtle`: `#E3EAE6`
- `text.primary`: `#111C17`
- `text.secondary`: `#52645C`
- `text.muted`: `#7D8F87`

### Cores Semânticas
- `success`: `#15803D` / `successSoft`: `#DCFCE7`
- `warning`: `#D97706` / `warningSoft`: `#FEF3C7`
- `danger`: `#DC2626` / `dangerSoft`: `#FEE2E2`

### Cores das 7 Categorias
| Categoria | Cor Principal | Fundo Suave |
|-----------|---------------|-------------|
| `Mercado (Mercearia)` | `#1F6E50` | `#E7F4EE` |
| `Açougue & Frios` | `#DC2626` | `#FEE2E2` |
| `Hortifruti` | `#16A34A` | `#DCFCE7` |
| `Higiene Pessoal` | `#7C3AED` | `#F3E8FF` |
| `Padaria & Lanches` | `#D97706` | `#FEF3C7` |
| `Bebidas` | `#0284C7` | `#E0F2FE` |
| `Limpeza & Casa` | `#0D9488` | `#CCFBF1` |

---

## 2. Mapa das 6 Telas da Versão 1

| # | Tela no Penpot | Rota Expo Router | Objetivo Principal |
|---|----------------|------------------|--------------------|
| 01 | `01 — Início (Dashboard)` | `/(tabs)/index` | Visão consolidada do mês (`R$ 304,80`), barras por categoria, oportunidade de economia (`Cebola -9,1%`) e últimas notas |
| 02 | `02 — Escanear NFC-e` | `/(tabs)/scan` | Leitura de QR Code com lanterna + entrada manual da chave de 44 dígitos + simulação offline |
| 03 | `03 — Revisar Nota Importada` | `/receipt/[id]` | Conferência de estabelecimento/CNPJ/itens, indicação de itens agrupados e troca de categoria em 1 toque |
| 04 | `04 — Histórico de Notas` | `/(tabs)/receipts` | Busca por item/mercado/CNPJ, alternância `Por Nota` / `Por Item`, filtro por categoria e exportação CSV padrão `Compras-Mercado` |
| 05 | `05 — Comparador de Preços` | `/(tabs)/compare` | Busca de produto canônico, preço mínimo/médio/máximo e ranking de onde comprar mais barato |
| 06 | `06 — Lista Inteligente` | `/(tabs)/shopping-list` | Lista de compras agrupada pelo menor preço histórico por supermercado, com progresso de carrinho |
