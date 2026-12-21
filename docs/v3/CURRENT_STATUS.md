# META 3.0 — Estado atual

O PR #145 consolidou o histórico cumulativo e as correções revisadas em `develop/v3` no commit `9e12682`. Os workflows de CI e segurança passaram no PR e em `develop/v3` após a integração. O ciclo seguinte ocorre em `fix/v3-durable-foundation`.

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

## Persistência MCP e CI PostgreSQL

O teste com PostgreSQL 16 isolado confirmou que uma revisão só pode ser gravada por um dos dois escritores concorrentes. Uma nova instância do MCP recarregou o estado persistido. A suíte de backend executou 45 testes sem falhas ou skips com a URL de teste configurada. O CI desta branch inclui serviço PostgreSQL efêmero e a suíte completa em `tests/unit`. Operações sem ACK deixam de ser descartadas ao ultrapassar 120 itens, com regressão que reabre o armazenamento em arquivo e verifica o ACK de uma única operação.

Ainda falta verificar perda de conexão durante o COMMIT, reinício do servidor completo e recuperação de ações externas cujo resultado é incerto. A próxima tarefa MCP é persistir a intenção antes de cada efeito externo e reconciliar o resultado antes de autorizar repetição. Definir retenção de aprovações e logs separadamente das operações pendentes.

## Sessões do proprietário

O backend oferece modo experimental opt-in com validação de credencial Google, comparação do identificador do proprietário, HTTPS, cookie HttpOnly e revogação persistida. O repositório passou em PostgreSQL 16 sintético, inclusive após recriação do repositório. A configuração e os limites estão em `OWNER_SESSIONS_STAGING.md`. A próxima tarefa executável é integrar login e logout na interface web e verificar fluxo Google e proxy em staging isolado. A migração recuperável das credenciais, recuperação de acesso, MFA, dispositivos e Android seguem pendentes.

## Checkpoint de integração

O PR #146 foi integrado em `develop/v3` como `4359110` após CI verde. A revisão seguinte corrigiu a retenção de aprovações MCP pendentes, aprovadas e incertas. O teste PostgreSQL preserva uma aprovação incerta antiga mesmo quando há mais de 100 resultados recentes resolvidos. A suíte de backend passou com 46 casos e zero skips no container local.

O protótipo da fila de chat está preservado na branch local `feat/v3-chat-outbox-draft`, commit `e1aec99`. Ele usa locks distintos para armazenamento e envio e passou em nove testes direcionados. Continua com lacunas de atomicidade entre a atualização local e a gravação da fila, compatibilidade com WebViews sem Web Locks e idempotência de timestamps no Firestore. A próxima tarefa de sincronização é persistir estado e operação na mesma transação IndexedDB, validar a migração com fixtures e fazer o replay preservar timestamps. A próxima tarefa de autenticação é ligar a interface web ao login e logout opt-in e validar o fluxo HTTPS.

## Preservação de históricos locais

O PR #147 foi integrado a `develop/v3` em `7a7c6dc`, incluindo retenção de aprovações MCP não resolvidas e verificação de mensagens repetidas no Firestore. A branch `fix/v3-preserve-conversation-history` remove os cortes automáticos de conversas e memórias durante abertura, edição e sincronização local, com regressão acima dos limites antigos. Os gates locais passaram. A remoção dos limites pode aumentar uso de memória e armazenamento; medir cenários reais com históricos grandes. O CI do PR #148 ainda deve ser conferido no commit final.

Próxima tarefa executável: integrar armazenamento transacional e fila persistente com testes de reinício e migração de dados sintéticos. Para oferecer backend a outros usuários é necessário definir isolamento e autorização por usuário em cada domínio antes de liberar acesso; o modo de sessão atual autoriza apenas o proprietário. A matriz permanece a referência para as demais pendências.

## Checkpoint P0/P1 — estado da sessão

A branch `feat/v3-session-status` adiciona consulta autenticada `GET /api/auth/session` no modo opt-in do proprietário, retornando somente expiração e desativando cache inclusive em falhas. O teste HTTP sintético cobre sessão válida e revogada. A interface de login, fila transacional, migração e recuperação continuam pendentes. Próxima tarefa executável: integrar login web ao fluxo Google e comprovar sessão em HTTPS isolado, preservando o acesso legado até migração recuperável.

## Checkpoint — fila de chat

`feat/v3-session-client` preserva em memória operações de chat que falham e processa novamente em ordem quando `drain` for chamado, com regressão sintética. A fila ainda não sobrevive ao reinício, não aciona retry automático e pode ficar bloqueada se a conversa for removida. Próxima tarefa executável: transacionar estado e outbox em IndexedDB, com isolamento por conta e testes de interrupção, quota e migração. A sessão de proprietário continua sem login de frontend e não está pronta para implantação.

## Checkpoint — recuperação de conexão

A branch `fix/v3-chat-retry` retoma a fila em memória ao receber o evento `online` e verifica o identificador da conta ativa antes de enviar operações. Testes sintéticos cobrem falha seguida de retry e troca de conta. As operações permanecem sujeitas a perda no fechamento do aplicativo; ainda não há armazenamento transacional nem resolução do bloqueio quando uma conversa pendente é removida. Próxima tarefa executável: integrar outbox IndexedDB transacional com testes de migração, concorrência entre abas e interrupção.

## Checkpoint — IndexedDB transacional em desenvolvimento

A branch `feat/v3-indexeddb-outbox` contém uma camada IndexedDB que grava snapshot e operação em uma transação, rejeita versões antigas e IDs duplicados, e vincula o snapshot à conta. Testes com `fake-indexeddb` cobrem reabertura, conflito entre conexões e rollback por ID duplicado. **Ainda não está conectada ao runtime**, não possui migração nem processamento/retry ou ACK, e não foi validada em navegador real. Não declarar offline-first concluído. Próxima tarefa executável: adicionar migração preservando `localStorage`, ACK seguro e testes de falhas/quota e navegador antes de integrar ao ciclo React.

A continuação do PR #152 acrescentou importação de snapshot legado somente quando o banco está vazio e confirmação de operações restrita à conta. O teste simulado verifica recusa de sobrescrita, ACK de outra conta e ACK repetido. Ainda faltam validação do snapshot pelo chamador, integração com o runtime, retry/ordenação durável, teste real em navegador, quota e migração completa. Próxima tarefa executável: criar testes em navegador real para transação, interrupção e falha de quota antes de integrar a inicialização React.

## Checkpoint — teste IndexedDB em navegador

No commit base `6196535` do PR #152, o teste sintético manual em
`tests/browser/chatOutbox.browser.ts` passou no Chrome do ambiente Cloud: duas
conexões competiram pela mesma revisão, ID duplicado causou rollback, dados foram
reabertos, importação protegida e ACK entre contas foram verificados. O teste
foi servido em loopback com `node tests/browser/run-chat-outbox.mjs`. A tentativa
de executar Chromium headless com `--dump-dom` não terminou neste ambiente.
O teste não prova reinício do processo, quota, migração real ou integração React;
esses itens continuam P0. Próxima ação: automatizar a suíte num navegador de CI,
incluir interrupção e quota e integrar a gravação transacional antes do envio.
