# 11 — Roadmap Faseado de Implementação (v3) e Critérios de Aceite

Este roadmap organiza a evolução do **NotaCerta v2 → v3 ("Waze de Preços de Mercado")** em **5 fases incrementais de MVP (v3.0)** e uma **fase Pós-MVP (v3.1)**, mantendo o app utilizável e com build verde ao final de cada entrega.

---

## Visão Geral das Fases

```mermaid
flowchart LR
    F1["Fase 1: Schema, Normalizacao 2 Niveis e Preco Unitario"]
    F2["Fase 2: Ingestao Anonima LGPD, Geocoding e Pull-Sync"]
    F3["Fase 3: Radar, Comparador, Lista e Raio-X"]
    F4["Fase 4: Reporte na Gondola, OCR, Votos e Guardrails"]
    F5["Fase 5: Hardening, Testes RLS/LGPD e Polimento"]
    F6["Pos-MVP v3.1: Gamificacao e Push Notifications"]

    F1 --> F2 --> F3 --> F4 --> F5 --> F6
```

---

## Fase 1 — Fundação Comunitária, Normalização 2 Níveis e Consolidação Unitária

- **Objetivo**: preparar o banco de dados, o domínio compartilhado e o parser NFC-e para o modelo de 2 níveis e consolidação de preço unitário sem quebrar o fluxo atual.
- **Módulos / arquivos impactados**:
  - `packages/shared/`: função pura `consolidateItemsForCommunity()`, validador GS1 de dígito verificador GTIN-8/13/14, extensão de tipos em `src/domain/entities.ts` e `src/contracts/nfceExtraction.ts`.
  - `backend/supabase/migrations/`: nova migration criando `community_stores`, `canonical_products`, `product_variants`, `price_observations`, `price_observation_votes`, `catalog_merge_suggestions`, `user_favorite_stores`, além das tabelas `private.ingested_receipt_hashes` e `private.price_observation_audit`, índices `pg_trgm` e `postgis`, e colunas aditivas em `profiles`, `receipts`, `receipt_items` e `private.product_catalog_cache`.
  - `backend/supabase/functions/extract-nfce/`: evoluir `SefazSpHtmlParser` (extrair `.RCod`/GTIN válido, endereço da loja e `line_discount`), `SupabaseCacheRepository` (busca de candidatos `pg_trgm`) e `GeminiEnricher` (schema de 2 níveis reutilizando candidatos).
  - `apps/mobile/src/infrastructure/sqlite/schema.ts`: colunas aditivas idempotentes em `receipts` e `receipt_items`.
- **Critérios de aceite**:
  - Testes unitários de `consolidateItemsForCommunity()` validam itens repetidos com mesmo preço, pesagem fracionada em KG, preços unitários diferentes com desconto na linha e ignorância de desconto global no rodapé.
  - Validador GTIN aceita EAN-13/EAN-8 válidos e rejeita SKUs internos/códigos de balança.
  - Extração de uma NFC-e SP retorna endereço da loja e preenche `canonicalKey` + `variantKey` reaproveitando produtos existentes no catálogo via `pg_trgm`.
  - `npm run typecheck` e `npm test` passam sem regressões.

---

## Fase 2 — Ingestão Anônima (LGPD), Geocodificação Única, Exclusão e Pull-Sync

- **Objetivo**: ativar a alimentação segura e anônima da base comunitária ao confirmar notas e completar o ciclo de vida pessoal de notas (exclusão sincronizada e restauração multi-dispositivo).
- **Módulos / arquivos impactados**:
  - `backend/supabase/functions/ingest-community-prices/`: nova Edge Function (opt-out check, deduplicação por HMAC-SHA256, consolidação server-side, cálculo de mediana 30d, `is_promo >= 15%`, `observed_at` truncado à hora, upsert em `community_stores` e geocodificação única por CNPJ).
  - `backend/supabase/migrations/`: RPCs `delete_user_receipt`, `pull_user_receipts_since` e `get_my_contribution_impact`, além de atualização incremental correta em `public.user_receipt_periods`.
  - `apps/mobile/`: integração em `DataContext.tsx` e `supabaseSyncAdapter.ts` (fila offline para ingestão/exclusão, pull-sync incremental), nova tela `/settings` (toggle LGPD, raio padrão, cidade/bairro manual, mercados favoritos, contador de impacto e botão de sincronização).
- **Critérios de aceite**:
  - Ao confirmar uma nota com `share_prices_anonymously = true`, gera exatamente 1 observação por `(nota, produto/variante, unidade)` com `observed_at` truncado à hora cheia.
  - Re-confirmar ou reenviar a mesma chave NFC-e retorna `duplicate_receipt` sem duplicar preços.
  - Com `share_prices_anonymously = false`, nenhuma observação comunitária é criada.
  - Excluir uma nota remove-a do SQLite local, marca `deleted_at` na nuvem, atualiza o resumo mensal e propaga corretamente no pull-sync de um segundo dispositivo.
  - Segundo cupom do mesmo CNPJ reutiliza `lat`/`lng` sem chamar novamente o provedor de geocoding.

---

## Fase 3 — RPCs Geográficas, Cold-Start Progressivo e Evolução das Telas Principais

- **Objetivo**: entregar valor visível ao usuário comparando preços e promoções reais da região no Início, Comparar, Lista Inteligente e Raio-X da Compra.
- **Módulos / arquivos impactados**:
  - `backend/supabase/migrations/`: RPCs `get_nearby_promotions`, `compare_community_prices` e `get_receipt_xray` com expansão automática `radius -> city -> state`.
  - `apps/mobile/src/app/(tabs)/index.tsx`: bloco "Radar de Promoções Perto de Você" com badge de escopo/cold-start e atalho para `/settings`.
  - `apps/mobile/src/app/(tabs)/compare.tsx`: abas *Radar de Promoções* / *Comparar Produto* e toggles *Comunidade vs Meus Preços* e *Produto Base vs Marca Exata*.
  - `apps/mobile/src/app/(tabs)/shopping-list.tsx`: alternância entre preços comunitários da região e histórico pessoal.
  - `apps/mobile/src/app/receipt/[id].tsx`: card **"Raio-X da Compra"** com semáforo por item e economia potencial da nota + botão de excluir nota.
- **Critérios de aceite**:
  - Quando o raio de `5 km` tiver `< 2` mercados ativos, a RPC expande automaticamente para `city` (ou `state`) retornando `scopeApplied` e a UI exibe o aviso de cold-start correspondente.
  - Alternar entre *Produto Base* e *Marca Exata* agrupa/separa variantes corretamente (ex.: *Leite Integral 1L* vs *Piracanjuba Integral 1L* / *Italac Desnatado 1L*).
  - Tela `/receipt/[id]` destaca corretamente itens `good_deal`, `average`, `expensive` e `no_data` com base na janela de `±7 dias`.
  - Sem internet, todas as telas continuam operando sobre o histórico pessoal no SQLite local com fallback claro.

---

## Fase 4 — Reporte Manual na Gôndola, OCR de Etiqueta, Votos e Guardrails

- **Objetivo**: habilitar a experiência interativa estilo Waze com reporte rápido, validação comunitária de frescor e fila de correção de catálogo.
- **Módulos / arquivos impactados**:
  - `backend/supabase/functions/report-community-price/`: modos `ocr_label` (Gemini multimodal para pré-preencher nome, preço e flag de promoção) e `submit` (outlier check `>3×` / `<0,25×`, rate-limit, TTL `48–72h`).
  - `backend/supabase/migrations/`: RPCs `vote_price_observation` e `suggest_catalog_merge`.
  - `apps/mobile/src/app/(tabs)/_layout.tsx`: botão central `+` abrindo bottom sheet (*Ler QR Code NFC-e* / *Reportar Preço ou Promoção*).
  - `apps/mobile/src/app/report-price.tsx`: fluxo em 3 passos com sugestão de mercado por GPS, câmera/foto opcional da etiqueta e modal de confirmação de outlier.
  - `apps/mobile/src/app/(tabs)/compare.tsx`: selo `NFC-e verificada` vs `Comunidade`, botões **Ainda vale / Acabou / Preço errado** e ação **Reportar erro de produto**.
- **Critérios de aceite**:
  - Reporte manual completo é concluído em 3 passos sem exigir foto obrigatória.
  - Preço fora de `[0,25×, 3×]` da mediana dispara `OUTLIER_CONFIRMATION_REQUIRED` antes de gravar.
  - Autor de um reporte não consegue votar na própria observação (`SELF_VOTE_NOT_ALLOWED`).
  - Voto `still_valid` estende `expires_at` em `+48h` (até o teto de 7 dias); `reject_count >= 2` com maioria negativa expira/rejeita a observação e a remove do radar.
  - Sugestão de fusão persiste em `public.catalog_merge_suggestions`.

---

## Fase 5 — Hardening, Testes de Privacidade/RLS e Polimento

- **Objetivo**: garantir conformidade LGPD, segurança das políticas RLS, observabilidade e qualidade de UX/acessibilidade antes da liberação ampla.
- **Módulos / arquivos impactados**:
  - Suíte de testes de integração SQL/RLS e privacidade no Supabase.
  - Telemetria em `private.ai_usage_logs` e `public.client_telemetry_events` (taxa de hit GTIN, taxa de reuso `pg_trgm`, rejeição de reportes, latência das RPCs espaciais).
  - Revisão de contraste, alvos de toque, acessibilidade WCAG mobile e estados de carregamento/erro/offline em todas as telas novas.
- **Critérios de aceite**:
  - **Auditoria LGPD/RLS aprovada**: nenhuma query acessível por `authenticated` ou `anon` expõe `user_id`, `receipt_id`, `access_key` ou schema `private.*`.
  - Nenhum teste ou build falha em `npm run typecheck`, `npm test` e `npx expo lint`.

---

## Pós-MVP — Fase 2 de Produto (v3.1)

Fora do escopo do MVP v3.0, planejado para após validação da massa crítica regional:
- **Gamificação completa**: pontos por nota verificada, reporte útil e validação precisa; níveis, badges e ranking regional estilo Waze.
- **Push notifications em tempo real**: alerta quando um item da Lista Inteligente entrar em promoção em um mercado favorito ou dentro do raio configurado.
- **Mapa interativo**: visualização geográfica dos mercados próximos com pins de quantidade de promoções ativas.
- **Moderação assistida de `catalog_merge_suggestions`**: painel/ferramenta interna para mesclar variantes e canonicals duplicados preservando o histórico de observações.

---

## Matriz de Verificação e Testes

| Tipo de Teste | Comando / Escopo | O que valida |
|---|---|---|
| Typecheck do monorepo | `npm run typecheck` | Contratos `@notacerta/shared` e `@notacerta/mobile` sincronizados |
| Testes unitários (`shared` + `backend`) | `npm test` | Consolidação ponderada de preço unitário, validador GTIN, parser SP/SVRS (endereço/GTIN/desconto), pipeline de normalização em 2 níveis |
| Lint Expo | `npx expo lint` (em `apps/mobile`) | Boas práticas React Native / Expo Router |
| Testes RLS & Privacidade (Supabase) | Script SQL/pgTAP ou integração | Bloqueio de acesso a `private.*`; ausência de `user_id`/`access_key`/`receipt_id` em `price_observations`; opt-out respeitado; auto-voto bloqueado |
| Validação de Cold-Start | Cenários com `0`, `1` e `≥ 2` mercados no raio | Transição correta `radius -> city -> state` e exibição de `scopeApplied` na UI |
