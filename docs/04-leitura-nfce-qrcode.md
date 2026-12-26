# 04 — Leitura de NFC-e (QR Code, Chave de 44 Dígitos e Parser)

## 1. Anatomia da Chave de Acesso (44 Dígitos)

As duas chaves reais presentes na planilha `Compras-Mercado` seguem o padrão oficial brasileiro da NFC-e:

- `35261101707818000616656020000377201602079847` (Vichesse Sgariboldi)
- `35261143259548000406652240000273471840314731` (Supermercados Cavicchiolli)

| Posições (0-based) | Tamanho | Campo | Exemplo (Vichesse) | Significado |
|--------------------|---------|-------|--------------------|-------------|
| `0..2` | 2 | `cUF` | `35` | São Paulo (SP) |
| `2..6` | 4 | `AAMM` | `2611` | Novembro de 2026 |
| `6..20` | 14 | `CNPJ` | `01707818000616` | `01.707.818/0006-16` |
| `20..22` | 2 | `mod` | `65` | Modelo `65` = NFC-e (`55` = NF-e) |
| `22..25` | 3 | `serie` | `602` | Série do PDV |
| `25..34` | 9 | `nNF` | `000037720` | Número do cupom (`37720`) |
| `34..35` | 1 | `tpEmis` | `1` | Emissão normal |
| `35..43` | 8 | `cNF` | `60207984` | Código numérico aleatório |
| `43..44` | 1 | `cDV` | `7` | Dígito verificador Módulo 11 (pesos `2..9`) |

---

## 2. Formatos de QR Code Encontrados nos Cupons

O leitor (`src/services/nfceParser.ts`) aceita três entradas:
1. **URL QR Code NFC-e v2/v3 (padrão mais comum)**:
   - Ex.: `https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=35261101707818000616656020000377201602079847|2|1|1|HASH`
   - O parâmetro `p` contém `chave44|versao|tpAmb|...` separado por `|`.
2. **URL com parâmetro `chNFe`**:
   - Ex.: `https://...ConsultaPublica...?chNFe=352611...`
3. **Chave digitada manualmente** (com ou sem espaços/pontos).

---

## 3. Estratégia de Consulta à SEFAZ (v1 → v2)

### Por que usar um Backend Leve para Scraping SEFAZ?
- Cada UF possui HTML e URLs próprias (SP, MG, RJ, PR, RS, etc.).
- Chamadas diretas do React Native / Web podem esbarrar em certificados TLS governamentais, mudanças de layout HTML da SEFAZ ou proteção anti-bot.
- Na **v1**, o app define a interface `NfceFetcher` (`src/services/nfceParser.ts`):
  - Em desenvolvimento e offline, usa `MockSefazClient` para simular notas reais baseadas na chave lida ou gerar uma nota de demonstração imediata.
  - Em produção, basta apontar `RemoteSefazClient` para uma Edge Function (`POST /api/nfce/parse`) que recebe `{ qrUrl, accessKey }`, baixa o HTML oficial da SEFAZ da UF correspondente (identificada pelos 2 primeiros dígitos da chave), extrai estabelecimento, CNPJ, data/hora e tabela de itens, e retorna JSON padronizado para o app.

---

## 4. Pipeline Pós-Extração no App

1. **Deduplicação**: verifica se `accessKey` já existe em `receipts`. Se existir, abre a nota existente em vez de duplicar.
2. **Categorização automática (`categorizer.ts`)**: aplica dicionário de palavras-chave em português para classificar cada item em uma das **7 categorias exatas**.
3. **Vinculação canônica**: tenta casar `normalized_name` na tabela `product_aliases` (ex.: `"Cebola Nacional KG"` → `"cebola"`).
4. **Agrupamento na UI de revisão**: itens idênticos na mesma nota (como 2 linhas de `Ovos` ou 2 pesagens de `Peito de Frango`) recebem badge `"Agrupado"` na tela `Revisar Nota` para facilitar a conferência sem perder as linhas originais no SQLite.
