# 06 — Roadmap de Implementação e Critérios de Aceite

## Sprint 1 — Fundação, Banco SQLite e Seed Real (Concluída no Scaffold)
- **Entregáveis**: projeto Expo SDK 58 + Expo Router + TypeScript estrito, `src/theme/tokens.ts`, `src/db/schema.ts`, `src/db/repository.ts`, `src/data/seedData.ts` (42 itens reais de `Compras-Mercado`).
- **Aceite**: app inicializa offline com os mesmos números da planilha (`R$ 304,80`, 2 notas, 42 itens, 7 categorias).

## Sprint 2 — Scanner QR Code e Parser NFC-e
- **Entregáveis**: `src/services/nfceParser.ts` (extração de URL QR Code + validação da chave de 44 dígitos), tela `/(tabs)/scan` com `CameraView` e fallback manual.
- **Próximo passo de produção**: implementar Edge Function `/api/nfce/parse` para consultar HTML real das SEFAZ estaduais (começando por SP `cUF=35`).
- **Aceite**: ler um QR Code válido ou digitar 44 dígitos extrai UF, CNPJ, data, modelo `65` e bloqueia notas duplicadas.

## Sprint 3 — Revisão de Nota e Categorização Automática
- **Entregáveis**: `src/services/categorizer.ts`, tela `/receipt/[id]` com troca rápida de categoria por item e agrupamento visual de linhas repetidas.
- **Aceite**: usuário consegue corrigir a categoria de qualquer item e persistir no SQLite imediatamente.

## Sprint 4 — Histórico, Analytics e Comparador de Preços
- **Entregáveis**: `src/services/analytics.ts`, telas `/(tabs)/index`, `/(tabs)/receipts` e `/(tabs)/compare`.
- **Aceite**: dashboard reflete totais em tempo real; comparador exibe `Cebola` com Vichesse (`R$ 9,00`) vs Cavicchiolli (`R$ 9,90`) e `-9,1%` de economia.

## Sprint 5 — Lista Inteligente, Exportação Sheets e Sync Cloud (v1 → v2)
- **Entregáveis**: `src/services/sheetsExporter.ts` (CSV 10 colunas), tela `/(tabs)/shopping-list`.
- **Evolução v2**: conectar `sync_queue` ao Supabase/Firebase para backup multi-dispositivo e sincronização direta com a planilha `Compras-Mercado`.
- **Aceite**: exportação CSV gera cabeçalho e linhas 100% compatíveis com a aba `Itens` do Google Sheets.

---

## Plano de Testes

### Testes Unitários Automatizados (`npm test`)
1. **Parser NFC-e**: extrair UF `35` (`SP`), modelo `65` e CNPJs `01.707.818/0006-16` e `43.259.548/0004-06` das duas chaves reais da planilha; extrair chave de URL SEFAZ `?p=...`.
2. **Consistência com a Planilha**: somatório dos 42 itens do seed deve fechar em `R$ 304,80` (`R$ 107,98` Vichesse + `R$ 196,82` Cavicchiolli) e bater os 7 subtotais por categoria.
3. **Comparador de Preços**: para `cebola`, retornar Vichesse (`R$ 9,00`) como `#1` e Cavicchiolli (`R$ 9,90`) como `#2`, economia aproximada de `9,1%`.
4. **Categorização & Exportação**: classificar corretamente amostras das 7 categorias e gerar matriz de 10 colunas exatas para a aba `Itens`.
