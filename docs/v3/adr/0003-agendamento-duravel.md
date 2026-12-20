# ADR 0003 — Agendamento com estado durável

**Estado:** proposta, 20/12/2026. Nenhum serviço contratado ou implantado.

Disparadores gratuitos podem atrasar, suspender ou falhar. Para automações que precisem sobreviver a reinício, guardar intenções, estado e histórico em armazenamento durável, reconciliar tarefas vencidas e usar idempotência, limites de retry e autorização externa. Cron é despertador, não prova de execução. Avaliar Workers, QStash e notificações/WorkManager Android em testes de falha e custos antes de selecionar. Preservar notificações existentes. Fontes e limites em [pesquisa](../TECH_RESEARCH.md).
