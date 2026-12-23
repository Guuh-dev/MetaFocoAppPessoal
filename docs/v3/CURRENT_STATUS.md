# META 3.0 — Estado atual

## Em andamento — metadados de chat no Firestore

Base: `develop/v3` no commit `916acdde5363aba349c8d342edd560233739c2db`; branch `fix/v3-chat-metadata-race`, issue #158. A implementação experimental substitui o fallback que recriava um chat após qualquer erro por uma transação que lê e cria apenas se ausente ou atualiza se presente. A regra de leitura foi ajustada para permitir que o proprietário verificado consulte a ausência do próprio documento. Isso exige implantação coordenada: validar em staging, aplicar primeiro as regras e somente depois o cliente; para rollback, reverter o cliente antes das regras. Nenhuma regra ou cliente foi implantado.

Um emulador local com projeto `demo-meta-test` confirmou rejeição para contas não autorizadas, preservação de `createdAt`, operações concorrentes e rejeição sem confirmação quando o transporte foi interrompido antes da gravação. `Promise.all` não força conflito determinístico, e a instância de teste usa a interface compat do SDK; isso não comprova o fluxo do aplicativo em navegador/Android nem confirma comportamento após perda do ACK de um commit já realizado. A suíte está em `tests/firestore/chatThreadMetadata.emulator.test.ts` e é executada por `npm run test:firestore:emulator`, após `bun install --frozen-lockfile` na raiz e `bun install --frozen-lockfile --ignore-scripts --cwd tools/firestore-emulator`; requer Node 24, Java 21 e rede para obter o emulador na primeira execução. O CLI e suas dependências estão isolados e travados no próprio diretório.

**Não integrar como solução completa:** uma exclusão concorrente ainda pode ser seguida de recriação e uma atualização antiga pode vencer a mais recente. A fila é volátil e uma gravação em voo sem término pode bloquear a cadeia. Próxima ação: definir e testar coordenação persistente de exclusões e revisão de metadados, incluindo dois clientes, restauração após reinício e resultado incerto; depois validar regras e cliente em staging isolado. Não alterar dados pessoais, produção ou configurações externas durante esses testes.

As duas falhas foram reproduzidas com dados sintéticos no emulador: uma escrita antiga recriou um chat apagado e metadados antigos substituíram o título novo. As regressões estão em `tests/firestore/chatMetadataKnownRaces.emulator.test.ts`, explicitamente ignoradas por padrão enquanto o PR estiver em rascunho; `META_TEST_KNOWN_RACES=1 npm run test:firestore:emulator` as executa e deve falhar até a correção. Não interpretar esses testes ignorados como aprovados. A investigação sugere marcador de exclusão persistente por conta e chat, lido na própria transação de escrita, além de revisão esperada e recibos duráveis; regras e migração precisam impedir clientes antigos de contornar o protocolo. Preservação local, limpeza das mensagens e rollout exigem testes próprios antes de qualquer implantação.

Outro risco a tratar antes desse protocolo: `sanitizeFirestoreId` substitui caracteres e trunca IDs, podendo mapear identificadores distintos ao mesmo caminho remoto. IDs legados inválidos ou colidentes precisam ser bloqueados com recuperação explícita, sem alterar a cópia local nem adivinhar o destino. A sincronização de ausências na nuvem também mantém threads locais e pode ressuscitar uma exclusão em outro dispositivo; o listener, as regras e a fila devem ser avaliados juntos.

## Checkpoint — fila de chat e troca de conta

Base: `develop/v3` em `391df9e09fd0ac9cb8fd721e968b4a0daa44a350`; branch `fix/v3-chat-account-queue`, issue #156. A fila em memória processa a primeira operação pertencente à conta ativa sem descartar operações de outras contas, preservando a ordem por proprietário. Uma geração invalida drains agendados antes de uma troca de conta, inclusive quando a conta anterior volta; o efeito React de identidade foi separado do processamento para que streaming não invalide a geração. Testes sintéticos cobrem conta pendente, retorno à conta, estado obsoleto e troca durante append. Uma chamada de rede em voo que não termina ainda bloqueia a cadeia global. O retry de mensagens usa o mecanismo existente de reconciliação de IDs; não foi comprovada idempotência geral. Ainda não há teste integrado React/Firestore nem durabilidade após reinício.

O PR #152 permanece em draft; a fundação IndexedDB e o teste manual de navegador incluído pelo PR #155 ainda não estão integrados ao runtime. O snapshot legado v2 não identifica seu proprietário: não associá-lo silenciosamente à conta Google ativa. Próxima ação P0: desenhar e testar vínculo explícito ou verificável, migração validada sem alterar a cópia original, transação antes do envio e recuperação após reinício/quota. O legado v1 permanece em recuperação até existir migração comprovada.

## Checkpoint — escopos do token MCP estático

Base verificada: `develop/v3` em `2f4373fcc6249fa21d65fb36e248f461c4357043`; trabalho em `fix/v3-data-reliability`. O fallback estático MCP agora rejeita autenticação quando `MCP_STATIC_TOKEN_SCOPES` está ausente, vazio ou contém qualquer escopo inválido, inclusive na verificação inicial sem escopo solicitado. Os quatro testes de `tests/security/mcpSecurity.test.ts` passaram localmente com servidor HTTP sintético. A configuração de produção não foi inspecionada: antes de implantar, verificar e configurar explicitamente os escopos mínimos necessários, pois instalações que dependiam do acesso amplo implícito deixarão de autenticar. Nenhum deploy ou alteração de conta foi realizado.

Após revisão independente, o endpoint administrativo só informa o token estático como configurado quando o hash e os escopos são válidos; há teste HTTP sintético de autenticação e diagnóstico. A issue #153 e o PR #154 foram criados. O primeiro commit do PR passou no CI e no workflow de segurança; verificar novamente os checks do commit final antes de integrar.

Os gates locais `lint`, `lint:rules`, `test:unit` (259), `test:security` (19), `test:contracts` (81), `build:prod` e `verify` passaram. O `verify` inclui 27 testes MCP aprovados e dois ignorados por ausência de PostgreSQL real configurado; os testes não demonstram configuração de produção. Foram usadas dependências já instaladas no checkout anterior, sem reinstalação limpa. O build alertou para chunks acima de 500 kB.

O PR #152 (`6196535`) permanece em draft e é descendente da base acima. Sua fundação IndexedDB não está integrada ao React. Próxima ação P0: validar transações, interrupção e quota em navegador real e integrar snapshot e operação atomicamente antes do envio; preservar cópias legadas, isolar contas e comprovar recuperação após reinício. A fila atual é volátil e uma conversa removida pode bloquear operações posteriores. Critérios de aceitação: nenhuma operação enviada antes da persistência local confirmada; falhas visíveis sem perda; replay seguro após reinício e troca de conta; testes reais com dados sintéticos. O trabalho cumulativo dos PRs #140, #142 e #144 divergiu de `develop/v3` e requer comparação antes de qualquer consolidação.

Foi preparada uma tentativa de teste sintético em `/workspace/meta-v3-outbox/tests/browser/`, ainda não versionada. O Chromium instalado não concluiu nem `--dump-dom` em página simples neste ambiente; portanto nenhum teste de navegador, interrupção real ou quota foi considerado aprovado. Próxima tentativa: diagnosticar a inicialização do navegador isolado, executar `node tests/browser/run-chat-outbox.mjs` a partir desse worktree e corrigir o runner antes de versioná-lo. O runner atual usa `--no-sandbox` e perfil temporário isolado; revisar seu uso para CI antes de promovê-lo.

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
