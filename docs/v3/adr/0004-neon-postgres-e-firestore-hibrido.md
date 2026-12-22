# ADR 0004 — Neon Serverless Postgres + Firestore Híbrido + IndexedDB Transacional

- **Status:** Aceita para implementação técnica (provisionamento externo aguarda autorização explícita de conta/env)
- **Data:** 2026-12-21
- **Substitui / Complementa:** ADR 0001

## Contexto
O META 3.0 requer armazenamento durável sem custo mensal para dados estruturados do backend (MCP, Owner Sessions, Automation Ledger, Budget History, futuros módulos Finance/Study/Dev/Business), sincronização em tempo real para conversas/memórias Orion e funcionamento 100% offline-first no navegador/Android WebView.

## Alternativas Investigadas (Fontes 2026-12-21)
1. **Render Postgres Free:** 1 GB, porém **expira e é deletado após 30 dias**. Descartado imediatamente.
2. **Supabase Free:** 500 MB DB, porém **pausa automaticamente após 7 dias de inatividade** (exigindo restauração manual no painel) e não possui backups automáticos no free tier. Descartado para um sistema operacional pessoal autônomo.
3. **Neon Serverless Postgres Free:** $0/mês sem cartão, 100 CU-h/mês, 1 GB/projeto, 10 branches, auto-suspend após 5 min com **auto-wake em milissegundos**, `pgvector` incluso grátis, nunca apaga dados por inatividade.
4. **Firebase Firestore (Atual):** Spark free tier (50k read units/dia, 40k write units/dia Enterprise), excelente para real-time sync de chats/memórias com `firestore.rules`.
5. **IndexedDB Nativo vs Capacitor SQLite:** IndexedDB funciona identicamente em Web, PWA e Android WebView com zero alterações nativas em `android/`.

## Decisão
Adotar arquitetura híbrida de 3 camadas com fronteiras claras:
- **Local-First:** IndexedDB transacional (`src/services/persistence/metaLocalDb.ts`) como fonte de verdade local imediata com outbox atômico e quarentena de corrupção.
- **Cloud Real-Time:** Manter **Firebase Firestore** exclusivamente para threads de chat e memórias Orion com `firestore.rules` default-deny.
- **Backend Relacional Durável:** Adotar **Neon Serverless Postgres** (`DATABASE_URL`) para MCP, Owner Sessions, Automation Ledger e futuros módulos relacionais + busca semântica futura via `pgvector`.

## Riscos e Rollback
- **Risco:** Cold wake de algumas centenas de ms no Neon após 5 min ocioso e limite de 100 CU-h/mês. Mitigação: pool enxuto (`max: 5`), `idleTimeoutMillis: 30_000`, sem polling artificial.
- **Rollback:** Todas as tabelas utilizam PostgreSQL padrão ANSI (`pg` + SQL parametrizado em `pgBackend.ts`, `v3Schema.ts` e `ownerSessionRepository.ts`). Migração para qualquer outro Postgres (Cloud SQL, RDS, self-hosted) requer apenas troca de `DATABASE_URL` + `pg_dump`/`pg_restore`.
