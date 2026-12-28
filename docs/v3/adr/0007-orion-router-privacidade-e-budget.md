# ADR 0007 — Orion Model Router 3-Tier, Budget Gate & Fronteira de Privacidade

- **Status:** Aceita e integrada ao runtime
- **Data:** 2026-12-21
- **Complementa:** ADR 0002

## Contexto
O Orion precisa balancear velocidade (CRUD imediato), inteligência de planejamento (rotina e pesquisa), raciocínio profundo (estratégia/semana inteira), controle estrito de consumo e conformidade com os termos de privacidade da Gemini API (onde o tier gratuito fora do EEE permite uso de dados para melhoria de produto).

## Decisão
1. **Roteamento 3-Tier + Fallback (`server/orion/router.ts`):**
   - `fast`: operações diretas CRUD e Q&A rápido (`ORION_FAST_MODEL`, padrão `gemini-3.6-flash` / `gemini-3.5-flash-lite`);
   - `balanced`: planejamento diário, pesquisa e tool calling composto (`ORION_THINKING_MODEL`, padrão `gemini-4-hydrogen` / `gemini-3.8-flash`);
   - `deep`: planejamento semanal complexo, arquitetura e trade-offs (`thinkingLevel: HIGH`);
   - `fallback`: ativado automaticamente por circuit breaker ou quando o orçamento diário atinge 100%.
2. **Budget Gate Ativo:** Integrar `OrionBudgetTracker` diretamente em `routeOrionRequest`:
   - `>= 65%` de utilização: rebaixa `deep` → `balanced`;
   - `>= 85%` de utilização: rebaixa `deep`/`balanced` → `fast`;
   - `>= 100%` de utilização: força `fallback` com `thinkingLevel: LOW` e sinaliza `budgetDowngraded: true`.
3. **Fronteira de Privacidade:** Expor `privacyTier` (`unpaid_minimize` vs `paid_no_training`, configurável via `GEMINI_BILLING_TIER`) em `/api/orion/budget`, reforçar `store: false` em chamadas stateless da Interactions API e nunca ampliar permissões por conteúdo externo (proteção contra prompt injection).

## Riscos e Rollback
- **Risco:** Degradação agressiva em orçamento muito baixo pode reduzir qualidade de planejamento semanal. Mitigação: `ORION_DAILY_TOKEN_BUDGET` é opcional e configurável; quando ausente, apenas observa e reporta consumo sem rebaixar.
- **Rollback:** Remover `ORION_DAILY_TOKEN_BUDGET` restaura comportamento nominal preservando todos os contratos v2 (`ExecutionLedger`, `ExecutionReceipts`, `Undo`, `planLinter`).
