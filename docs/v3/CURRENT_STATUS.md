# META 3.0 — Estado atual

Auditoria de continuidade sobre `origin/feat/v3-qa-and-rc` (`06d1ca7`), em branch local `fix/v3-foundation-completion`. `origin/develop/v3` aponta para `86d39f4`; a integração remota não foi realizada. As alterações locais ainda requerem revisão e validação do conjunto final. Não houve deploy nem alteração de produção.

## História e revisão

A branch QA contém os commits das branches de fundação, proatividade, persistência, runtime, design e performance. PRs #140, #142 e #144 continuam abertos e são cumulativos; não devem ser mesclados sequencialmente sem verificar ancestralidade. PR #138 permanece aberto e tem trabalho visual separado. Issues #129, #135 e #137 continuam abertas. As correções de escopo MCP e privacidade Firestore já constam da história de `develop/v3`.

## Trabalho local em andamento

- Proteção fail-closed das rotas privadas quando não há chave configurada em produção, mantendo health e callback OAuth públicos. A solução ainda usa chave estática e não implementa sessões seguras; o health expõe indicadores de configuração.
- Tratamento de persistência MCP não confirmada e bloqueio de novas mutações após erro. Ainda faltam durabilidade da fila após reinício, reconciliação e controle de concorrência entre instâncias; #137 permanece aberta.
- Correções de seleção explícita de conta Calendar e preservação de estado local inválido, com testes sintéticos direcionados. Ambas exigem revisão de fluxo completo e verificação final; não marcar #135 como concluída antecipadamente.
- A avaliação, o checklist e o relatório de custos foram corrigidos para não apresentar módulos isolados como recursos integrados ou estimativas como custos observados. Ver `FOUNDATION_MATRIX.md` para evidências e próximos passos.

## Lacunas que bloqueiam release

`V3PostgresRepository`, deduplicador MCP e logger estruturado não têm integração de runtime demonstrada. `/api/automations/tick` calcula candidatos e o template de cron envia regras vazias. O orçamento Orion é em memória. Faltam sessões seguras, migração de credenciais, persistência offline e recuperação completas, automações duráveis, testes visuais/acessibilidade abrangentes, Android/Maestro e staging. Não existe comprovação de custo real zero. Consultar `FINAL_EVALUATION.md` e `RELEASE_CHECKLIST.md`.

## Verificações e limites

Com dados sintéticos, passaram unitários (241/241), MCP (21/21), segurança (13/13), contratos (81/81), lint, regras Firestore, build de produção e `verify`. As fixtures de produção foram ajustadas para usar chave sintética após a proteção fail-closed. Essas verificações são locais e não substituem CI sobre o commit consolidado. O comparativo local do build foi aproximadamente 12,80 MiB para 1,89 MiB de diretório, principalmente pela remoção de imagens; a soma de JS gerado aumentou de 1.855.916 para 1.865.263 bytes e não há medição de FPS, CPU, bateria ou rede real. Nenhum dispositivo Android, serviço autenticado de teste, configuração ou cobrança de produção foi verificado.

Nenhuma credencial foi rotacionada. A pesquisa anterior registrou agregado de 16 créditos scrape e 32 search Firecrawl, sem custo monetário apurado; esta auditoria não contratou serviços externos. Ações que envolvam credenciais pessoais, dados pessoais, custos, infraestrutura externa, release nativa ou produção exigem autorização apropriada.

## Continuação da fundação — novo ciclo P0

- `apiClient` recusa destinos não autorizados, HTTP remoto com credenciais e redirecionamentos; a URL final do backend precisa ser configurada. A chave ainda usa armazenamento local e exige migração para sessões.
- MCP PostgreSQL usa controle otimista de revisão para rejeitar snapshots antigos. Testes de concorrência usam banco simulado; PostgreSQL real e rollout com múltiplas versões continuam pendentes. Operações incertas não sobrevivem necessariamente à reinicialização.
- Escritas Firestore de mensagens e memórias não truncam silenciosamente; conteúdo acima do limite é rejeitado e falhas de sincronização geram alerta persistente. Fila durável e retry ainda não existem. A análise identificou limites locais de conversas/memórias e um caminho de `setState` que pode deixar de sincronizar mensagens sem emitir erro; requer correção e testes.
- Calendar recebeu testes sintéticos com duas contas para criação, edição e exclusão; refresh nativo e HITL integrado permanecem pendentes.
- Logger estruturado foi integrado a falhas de OAuth e chat sem registrar texto bruto. A observabilidade do restante do runtime ainda não foi auditada integralmente.
- CI passou a incluir os contratos tier 1 e tier 2; execução remota não verificada. Localmente passaram `verify`, regras Firestore, 13 testes de segurança, 81 contratos e build de produção. A validação PostgreSQL real, visual, Android e serviços autenticados permanece pendente.

## Checkpoint de revisão e sincronização

A revisão independente encontrou e tratou: sincronização de mensagens antes do commit React, leitura tardia que podia substituir mensagens locais, reexecução de lote Calendar após execução parcial, erros assíncronos em handlers MCP, substituição de arquivo MCP com JSON inválido e normalização destrutiva na abertura de estado local. Há testes sintéticos de regressão; a fila de mensagens permanece em memória e um item cujo chat desapareça antes do commit pode ficar pendente. A verificação conservadora de estado pode bloquear snapshots antigos que precisam de migração.

Próxima tarefa executável: implementar preservação e reconciliação dos registros e operações MCP que excedem os limites atuais e provar a persistência transacional em PostgreSQL real isolado; em paralelo, implementar fila durável de sincronização com recuperação após reinício. Persistem ausência de intenção/idempotência durável para efeitos externos e risco de normalização estrutural de snapshots MCP legados. As sessões seguras, recuperação completa e todas as demais fases seguem pendentes. Não houve deploy ou alteração de credenciais.
