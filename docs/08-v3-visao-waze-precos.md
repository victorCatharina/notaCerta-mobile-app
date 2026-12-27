# 08 — Visão NotaCerta v3 ("Waze de Preços de Mercado"), Regras de Negócio e Privacidade (LGPD)

Este documento consolida as decisões de produto e arquitetura para evoluir o **NotaCerta v2** (gestor pessoal offline-first de NFC-e) em uma plataforma colaborativa de comparação de preços e promoções de supermercado — preservando **100% do controle pessoal** do usuário sobre suas próprias compras.

> **Documentos relacionados:**
> - [`09-v3-modelo-de-dados-e-normalizacao.md`](./09-v3-modelo-de-dados-e-normalizacao.md) — esquema relacional, geolocalização, normalização em 2 níveis e algoritmo de preço unitário.
> - [`10-v3-contratos-api-e-telas.md`](./10-v3-contratos-api-e-telas.md) — contratos de Edge Functions, RPCs PostgreSQL e especificação de telas.
> - [`11-v3-roadmap-implementacao.md`](./11-v3-roadmap-implementacao.md) — roadmap faseado (MVP v3.0 e Pós-MVP v3.1) com critérios de aceite.

---

## 1. Objetivo e Escopo

O NotaCerta v3 transforma cada compra confirmada pelos usuários (e reportes rápidos feitos diretamente na gôndola) em inteligência coletiva de preços por região, respondendo a três perguntas práticas:

1. **Onde está mais barato agora** um produto (ou uma marca específica) perto de mim?
2. **Qual estabelecimento próximo está com promoção real** neste momento?
3. **Eu paguei bem ou caro** na compra que acabei de fazer?

### O que permanece intacto no controle pessoal
- Captura offline-first de NFC-e via QR Code / chave de 44 dígitos, com fila `pending_extractions`.
- Revisão em rascunho (`/receipt/draft`) antes de persistir no banco local (`expo-sqlite`).
- Histórico pesquisável por nota ou item, filtros por período e pelas 12 categorias de `@notacerta/shared`.
- Exportação CSV compatível 1:1 com as 10 colunas da aba `Itens` da planilha `Compras-Mercado`.
- **Novos controles pessoais na v3**: exclusão de nota sincronizada com a nuvem, **Raio-X da Compra** no detalhe da nota e **pull-sync** para restaurar notas ao logar em outro dispositivo.
- *Fora de escopo na Fase 1*: lançamento manual de compras sem NFC-e (feiras/açougues sem cupom) e orçamento mensal por categoria.

---

## 2. Fontes de Dados e Camadas de Confiança

A base comunitária aceita duas fontes distintas, sempre identificadas com selo visual claro na interface:

| Fonte (`source`) | Origem | Grau de Confiança | Janela de Frescor (TTL) | Custo / Atrito |
|---|---|---|---|---|
| `verified_nfce` | Extraído de NFC-e confirmada pelo usuário (parser determinístico SP/SVRS em `sefazSpHtmlParser.ts` + fallback IA para outras UFs) | **Alto** (comprovado por cupom fiscal) | **14 dias** (com selo "há X horas/dias") | Zero atrito adicional — reaproveita o fluxo de revisão já existente |
| `community_report` | Reporte manual rápido na gôndola em **3 toques**: (1) mercado sugerido por GPS/busca → (2) produto via catálogo ou foto da etiqueta (OCR/IA opcional) → (3) preço unitário + flag "Promoção" | **Comunitário** (sujeito a validação coletiva) | **48–72 horas**, prorrogável por votos "Ainda vale" | Baixo atrito — ideal para promoções relâmpago vistas sem comprar |

### Foco Regional de Extração
- **Parser determinístico prioritário**: São Paulo (`cUF=35`) e layout SVRS (`SefazSpHtmlParser`).
- **Outras UFs**: continuam atendidas pelo fallback estruturado de IA (`GeminiEnricher.extractFromCleanTextFallback`), sem bloquear a expansão nacional.

---

## 3. Regra de Preço Unitário para Itens Repetidos na Nota

Um ponto crítico de integridade em cupons fiscais reais (como observado nos dados reais de `Compras-Mercado` em `packages/shared/src/services/seedData.ts`, onde *Ovos Bregantin*, *Peito de Frango Fatiado KG*, *Creme de Leite Italac* e *Iogurte Natural Nestlé* aparecem em múltiplas linhas) é evitar distorção de volume e de preço:

1. **Na nota pessoal (`public.receipt_items` e SQLite local)**:
   - Todas as linhas originais do cupom fiscal são preservadas integralmente (`line_index`), garantindo fechamento financeiro exato e exportação CSV fiel.
2. **Na base comunitária (`public.price_observations`)**:
   - Cada combinação **`(nota, produto/variante, unidade)`** gera **exatamente 1 observação**.
   - Quando o mesmo produto se repete em múltiplas linhas na nota, calcula-se o **preço unitário efetivo pela média ponderada pela quantidade**:
     - `effectiveLineTotal = max(0, totalPrice - lineDiscount)`
     - `effectiveUnitPrice = round2(sum(effectiveLineTotal) / sum(quantity))`
   - **Descontos globais** no rodapé da nota (`receipts.discount_amount`) **não** são rateados sobre os itens para não distorcer preços unitários (apenas descontos explícitos na linha, quando informados pela NFC-e, entram no cálculo).

O pseudocódigo completo e exemplos numéricos reais estão em [`09-v3-modelo-de-dados-e-normalizacao.md`](./09-v3-modelo-de-dados-e-normalizacao.md#5-algoritmo-de-consolidação-de-preço-unitário-itens-repetidos).

---

## 4. Definição de Promoção, Frescor (TTL) e Guardrails Anti-Abuso

### O que caracteriza uma Promoção (`is_promo = true`)
Uma observação é classificada como promoção quando atender a **pelo menos um** dos critérios abaixo:

1. **Detecção automática em `verified_nfce`**: o `unit_price` está **≥ 15% abaixo da mediana dos últimos 30 dias** para aquele produto/variante no mesmo estabelecimento (se houver histórico suficiente) ou na região ativa.
2. **Marcação explícita em `community_report`**: o usuário na gôndola sinalizou o preço como promoção (com etiqueta opcional).

### Ciclo de Vida e Expiração (TTL)
- **`verified_nfce`**: permanece `status = 'active'` por **14 dias** (`expires_at = observed_at + interval '14 days'`). Na UI, exibe sempre a idade relativa ("há 3 horas", "há 5 dias").
- **`community_report`**: nasce com `expires_at = observed_at + interval '48 hours'` (ou `72 horas` quando acompanhado de foto de etiqueta validada por OCR).
  - Voto **`still_valid` ("Ainda vale")**: renova a confiança e estende `expires_at` em **+48h** (limitado a um teto de 7 dias a partir da criação original para evitar ofertas zumbis).
  - Votos **`ended` ("Acabou")** ou **`wrong_price` ("Preço errado")**: quando a rejeição líquida atinge o limiar operacional (ex.: `reject_count >= 2` com `reject_count > confirm_count`), a observação muda para `status = 'expired'` (no caso de "Acabou") ou `status = 'rejected'` (no caso de "Preço errado") e sai imediatamente do radar.

### Guardrails Contra Preços Errados e Spam
- **Detecção de outliers**: antes de publicar um `community_report`, o backend compara o valor com a mediana ativa (30 dias). Valores **`> 3×`** ou **`< 0,25×`** da mediana retornam `OUTLIER_CONFIRMATION_REQUIRED`, exigindo confirmação explícita ou foto da etiqueta.
- **Rate-limit por usuário**: limite diário/horário de reportes manuais e votos por conta autenticada (rastreado apenas no schema `private`).
- **Prevenção de auto-voto**: o autor de um reporte manual não pode votar na própria observação (verificado via `private.price_observation_audit`).
- **Sinalização de erro de catálogo**: qualquer usuário pode sugerir fusão ou correção de normalização em `public.catalog_merge_suggestions`.

---

## 5. Privacidade by Design (LGPD)

O compartilhamento comunitário segue três princípios invioláveis:

1. **Ingestão somente após confirmação do usuário**: os preços de uma NFC-e alimentam a comunidade apenas quando o usuário toca em **"Confirmar e Salvar Nota"** em `/receipt/draft` (usando os nomes/categorias já revisados). Notas descartadas no rascunho não entram na base comunitária.
2. **Opt-out simples e permanente**: `public.profiles.share_prices_anonymously` vem habilitado por padrão (`true`) com explicação transparente no onboarding e toggle de desligamento imediato em **Perfil / Configurações (`/settings`)**.
3. **Exposição zero da nota e do comprador**:
   - `public.price_observations` **não possui** `user_id`, `receipt_id`, `access_key` nem identificador de cesta de compras.
   - Para observações `verified_nfce`, `observed_at` é **truncado para a hora cheia** (`date_trunc('hour', purchased_at)`), dificultando correlação por timestamp entre itens da mesma compra.
   - A deduplicação de notas já ingeridas ocorre exclusivamente em `private.ingested_receipt_hashes`, armazenando apenas o **HMAC-SHA256 com pepper de servidor** da `access_key` — sem texto claro e sem vínculo com `user_id`.
   - O vínculo mínimo de autoria (`private.price_observation_audit`), necessário apenas para rate-limit, bloqueio de auto-voto e contador pessoal de impacto, reside em schema `private` inacessível pela Data API.

---

## 6. Estratégia Geográfica e Cold-Start Progressivo

Para evitar telas vazias em regiões com poucos usuários ativos:

1. **Filtro primário**: raio configurável via GPS (`3 km`, **`5 km` padrão**, `10 km`) sobre `public.community_stores`.
2. **Alternativas sem GPS**: fallback manual por **Cidade / Bairro** e lista fixa de **"Meus Mercados Favoritos"**.
3. **Expansão automática de cold-start**:
   - Se o raio escolhido retornar densidade insuficiente (ex.: `< 2` estabelecimentos ativos ou `< 5` promoções), o backend expande automaticamente o escopo nesta ordem: **`radius` → `city` → `state`**.
   - A resposta inclui `scopeApplied` para a UI exibir aviso transparente (ex.: *"Poucos registros perto de você — exibindo preços da cidade"*).
   - Caso ainda não haja massa crítica na região, o usuário sempre enxerga seus próprios preços históricos como base mínima, acompanhados de CTA para escanear sua próxima NFC-e ou reportar uma promoção.

---

## 7. Escopo da Fase 1 (MVP v3.0) vs Fase 2 Pós-MVP (v3.1)

| Recurso | MVP v3.0 (Fase 1) | Pós-MVP v3.1 (Fase 2) |
|---|---|---|
| Base comunitária (`verified_nfce` + `community_report`) | Incluído | Evolução contínua |
| Normalização em 2 níveis (Base + Variante/Marca) | Incluído | Refinamento com revisão comunitária |
| Consolidação ponderada de preço unitário | Incluído | Incluído |
| Radar de promoções (≥ 15% abaixo da mediana 30d) + GPS/cold-start | Incluído | Filtros avançados e mapa interativo |
| Raio-X da Compra + exclusão + pull-sync | Incluído | Comparativo mensal entre usuários da região |
| Guardrails de outlier, rate-limit e votos "Ainda vale / Acabou" | Incluído | Reputação ponderada por precisão histórica |
| Impacto comunitário | Contador discreto no Perfil ("Você já contribuiu com X preços que ajudaram a comunidade") e alertas in-app | Sistema completo de **gamificação** (pontos, níveis, badges, ranking) |
| Alertas de preço | Apenas in-app (Home / Comparar / Lista) | **Push notifications** em tempo real para itens da Lista Inteligente |
