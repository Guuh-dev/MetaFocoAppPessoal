# ADR 0001 — Preservar fontes existentes durante discovery

**Estado:** proposta, 20/12/2026. Não autoriza migração ou custo.

O app já usa localStorage, Firebase e persistência MCP em arquivo ou PostgreSQL. A configuração de produção e a recuperabilidade integral não estão comprovadas. Manter tecnologias atuais enquanto se mapeiam fontes de verdade por domínio; não usar arquivo efêmero como única cópia durável. Comparar IndexedDB e Postgres candidatos com testes de corrupção, concorrência, offline e restauração. Antes de migrar: inventário, backup verificável, dry-run, migração versionada e rollback. Fontes e limites em [pesquisa](../TECH_RESEARCH.md). Decisão final depende de medições e do plano de custos.
