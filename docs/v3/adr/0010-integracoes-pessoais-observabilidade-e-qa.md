# ADR 0010 — Integrações Pessoais (Google Personal Mode, Push, Health Connect), Observabilidade e QA

- **Status:** Aceito (orienta Rodadas 6, 9, 12–15: P11, P16, P22–P28)
- **Data:** 2026-12-21
- **Contexto:** Como sistema operacional pessoal de proprietário único, o META precisa integrar serviços Google Workspace, mensageria, saúde e monitoramento sem cair em bloqueios de auditoria empresarial (CASA), custos surpresa ou riscos de banimento de conta.

## Decisão
1. **Google Workspace (P11):** Configurar o projeto OAuth do proprietário em **Google Auth Platform Personal Mode** (ou Internal caso use Google Workspace próprio), eliminando o limite cumulativo de 100 usuários de teste, a expiração de 7 dias dos refresh tokens e a obrigatoriedade de auditoria CASA paga para escopos restritos (Gmail/Drive), mantendo sempre **escopos incrementais mínimos** (ex.: `drive.file` antes de `drive` completo).
2. **Notificações & Mensageria (P11/P24/P26):**
   - **Canais primários oficiais ($0):** **FCM HTTP v1** (mobile/Android/web, ilimitado grátis), **Web Push API (VAPID)** (desktop/PWA sem vendor lock-in) e **Telegram Bot API** (opt-in para briefings e aprovações remotas).
   - **WhatsApp:** Manter Baileys **estritamente opt-in manual** com `whatsappSafety.ts`, **proibido para automações proativas** devido ao risco real de banimento. WhatsApp Business Cloud API permanece opcional caso haja caso de uso comercial.
3. **Saúde (P16 + P26):** Adotar **Android Health Connect** (`androidx.health.connect`), descartando Google Fit (descontinuado no fim de 2026). Implementação nativa condicionada à aprovação explícita de `android/` em P26.
4. **Observabilidade & QA ($0/mês — P20–P28):**
   - Integrar `structuredLogger.ts` com redação obrigatória no backend.
   - Adotar **Playwright + `@axe-core/playwright`** (E2E, acessibilidade e regressão visual nos 5 temas), **Lighthouse CI** (performance/bundles), **GitHub CodeQL + OWASP ZAP Baseline** (segurança CI/staging) e **Maestro** (Android nativo em P26).
   - Adotar **Sentry Developer Free** (5k erros/mês, hard stop) e opcionalmente **OpenTelemetry → Grafana Cloud Free** (10k métricas, 50 GB logs/traces, hard stop) em P25 com scrubbing total de PII/tokens.

## Plano de Rollback
- Cada integração opera atrás de feature-flag e permissão revogável na Central de Privacidade; telemetria externa pode ser desligada por variável de ambiente sem impactar o funcionamento local-first do META.
