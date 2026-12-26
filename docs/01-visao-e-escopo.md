# 01 — Visão do Produto e Escopo (Planilha `Compras-Mercado` → App Mobile)

## 1. Diagnóstico da Planilha `Compras-Mercado`

A análise da planilha original no Google Sheets (`1mcWwHy8CezlA8YLDCLDGIcmcIPreqQC7_bTrFSfNIJw`, locale `pt_BR`, fuso `America/Sao_Paulo`) revelou:

- **Aba `Entrada`**: atualmente vazia; concebida como área de entrada/staging para processar novas notas fiscais.
- **Aba `Itens` (`Tabela_1`)**: armazena o histórico linha a linha de cada item comprado com cabeçalho fixo e validação por dropdown em `CNPJ`, `Categoria` e `Unidade`.

### Estrutura das 10 Colunas Originais

| # | Coluna | Tipo | Observação |
|---|--------|------|------------|
| 1 | `Data da compra` | `DATE_TIME` | Data e hora da emissão do cupom |
| 2 | `Estabelecimento` | Texto | Razão social do supermercado |
| 3 | `CNPJ` | `DROPDOWN` | Ex.: `01.707.818/0006-16`, `43.259.548/0004-06` |
| 4 | `Item` | Texto | Descrição bruta vinda do cupom fiscal |
| 5 | `Categoria` | `DROPDOWN` | Lista fechada com 7 categorias |
| 6 | `Quantidade` | `DOUBLE` | Inteiro para `UN`, decimal (ex. `0,388`) para `KG` |
| 7 | `Unidade` | `DROPDOWN` | `UN` ou `KG` |
| 8 | `Valor Unitário` | `CURRENCY` | Preço unitário ou por kg em `R$` |
| 9 | `Valor Total` | `CURRENCY` | `Quantidade × Valor Unitário` |
| 10 | `Chave de Acesso` | Texto | 44 dígitos da NFC-e (SP modelo `65`) |

### Limitações da Planilha que o App Resolve

1. **Itens repetidos na mesma nota**: na nota do Vichesse (`14/11/2026`), `Ovos Bregantin` e `Peito de Frango Fatiado KG` aparecem em linhas duplicadas/fracionadas; na do Cavicchiolli (`15/11/2026`), `Creme de Leite Italac`, `Iogurte Natural Nestlé` e `Polpa de Maracujá/Morango` também aparecem em múltiplas linhas. O app mantém o registro fiel por linha para auditoria e oferece **agrupamento visual** na tela de revisão.
2. **Nomes divergentes entre mercados**: o mesmo produto aparece como `"Cebola Nacional KG"` no Vichesse (`R$ 9,00/kg`) e `"Cebola Granel"` no Cavicchiolli (`R$ 9,90/kg`). Sem normalização por **produto canônico**, a planilha não compara preços automaticamente.
3. **Entrada manual trabalhosa**: no celular, abrir o QR Code e copiar item a item para a planilha gera atrito. O app lê o QR Code na hora, categoriza e salva offline.
4. **Decisão de compra na hora da ida ao mercado**: o app transforma os dados em um **Comparador de Preços** e uma **Lista Inteligente** que sugere em qual supermercado comprar cada item.

---

## 2. Escopo da Versão 1 (v1)

### Incluído na v1
- Leitura de QR Code NFC-e via câmera (`expo-camera`) + digitação/colagem manual da chave de 44 dígitos ou URL da SEFAZ.
- Parser e validador local da chave de 44 dígitos (UF, AAMM, CNPJ, modelo, série, número, DV módulo 11).
- Fluxo de revisão antes de salvar, com agrupamento de itens repetidos e ajuste rápido de categoria.
- Classificação automática nas 7 categorias exatas da planilha.
- Persistência offline-first em SQLite (`expo-sqlite`), pré-populada com os 42 itens reais de `Compras-Mercado` para uso imediato.
- Dashboard mensal (total gasto, notas, itens, ticket médio, barras por categoria e alerta de economia).
- Histórico pesquisável por nota ou por item, com filtro por categoria.
- Comparador de preços por produto canônico (menor preço, média, maior preço e ranking de mercados).
- Lista inteligente de compras dividida pelo mercado mais barato no histórico.
- Exportação CSV compatível 1:1 com as 10 colunas da aba `Itens` do Google Sheets.

### Planejado para v2
- Backend leve (Edge Function / Supabase / Firebase) para scraping automatizado das SEFAZ estaduais com cache por chave de acesso.
- Sincronização bidirecional automática com a planilha Google Sheets via API oficial / OAuth.
- Alertas de variação de preço e orçamento mensal por categoria.
- Leitura de código de barras EAN na gôndola para comparação instantânea no mercado.
