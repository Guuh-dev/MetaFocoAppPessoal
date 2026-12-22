# ADR 0006 — Cloudflare Cron Triggers, Executor Durável e Backups R2 Criptografados

- **Status:** Aceita (Executor durável implementado no backend; provisionamento Cloudflare aguarda autorização)
- **Data:** 2026-12-21
- **Complementa:** ADR 0003

## Contexto
Timers em memória no Render morrem após 15 minutos de inatividade, e apenas calcular candidatos vencidos em `/api/automations/tick` não garante execução idempotente, controle de concorrência, backoff de falhas nem kill switch. Além disso, backups portáveis precisam de destino frio de custo zero sem egress.

## Decisão
1. **Despertador Externo:** Utilizar **Cloudflare Workers Cron Triggers** (3 crons/worker grátis, 100k req/dia, `infra/cloudflare-cron/worker.ts`) como gatilho periódico autenticado para `POST /api/automations/tick`.
2. **Executor Durável no Backend:** Implementar `server/proactivity/executor.ts` com:
   - Aquisição de **lease/lock exclusivo** por `idempotencyKey` (evita corrida entre disparos simultâneos);
   - Registro de execução (`running` → `succeeded` | `failed` | `skipped` | `cancelled`);
   - **Retry com backoff exponencial** limitado (`maxAttempts`) e timeout por tarefa;
   - **Kill switch global** que suspende execuções externas/proativas sem apagar regras ou histórico;
   - Respeito estrito a `quietHours`, `timezone`, `paused` e aprovação HITL para efeitos externos sensíveis.
3. **Backup Remoto Frio (Futuro Provisionamento):** Utilizar **Cloudflare R2** (10 GB grátis, **$0.00 egress**) armazenando exclusivamente envelopes já criptografados no cliente com AES-256-GCM + PBKDF2-SHA256 (`src/utils/backupIntegrity.ts`) — zero conhecimento do conteúdo pelo provedor.
4. **Notificações:** Combinar **FCM** (100% gratuito), **Web Push VAPID** e **Telegram Bot API** (opt-in) com redação de dados sensíveis na tela bloqueada.

## Riscos e Rollback
- **Risco:** Cold start de 30–60s do Render Free pode estourar timeout curto no Worker. Mitigação: timeout de 25s + catch-up window configurável (`catchUpMinutes`, padrão 120 min) garante que o próximo tick recupere execuções atrasadas sem duplicação.
- **Rollback:** Desativar Cron Trigger no dashboard Cloudflare ou acionar o kill switch em runtime interrompe 100% das execuções proativas imediatamente.
