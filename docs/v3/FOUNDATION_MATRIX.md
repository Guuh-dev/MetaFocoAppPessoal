# META 3.0 — Matriz de rastreabilidade da fundação

Esta matriz cobre os requisitos do pedido Foundation Completion por grupos funcionais. O estado reflete a inspeção local da branch de trabalho baseada em `feat/v3-qa-and-rc`, com alterações ainda em andamento. Resultados históricos de PR não comprovam o código consolidado; a ausência de teste indicado significa que a validação correspondente ainda não foi demonstrada. Nenhum dado pessoal ou serviço de produção foi usado. Os estados são exclusivamente os sete definidos no pedido.

## 1. Contexto e consolidação

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Ler regras, plano, status, auditorias, pesquisa, design, custos e ADRs | Implementado parcialmente | `AGENTS.md`, `docs/AGENT_RULES.md`, `docs/v3/` | Leitura e conferência de arquivos, sem teste de runtime | Existem ADRs 0001–0003; outros documentos os descrevem de forma divergente | Reconciliar documentos e registrar revisões futuras |
| Verificar branches e PRs #138, #140, #142, #144 | Implementado parcialmente | Histórico Git e GitHub; sem runtime | Inspeção de ancestralidade e estados remotos | PRs abertos; #144 contém históricos de #140 e #142; #138 tem commit visual próprio | Revisar mudança visual e checks do commit final antes de integrar |
| Verificar issues #129, #135, #137 | Implementado parcialmente | GitHub | Consulta de estado; issues abertas | Critérios abrangem discovery, seleção Calendar e persistência MCP | Confirmar critérios e atualizar rastreabilidade ao concluir correções |
| Consolidar `develop/v3`, preservar `main` e produção | Implementado parcialmente | Branch local `fix/v3-foundation-completion` baseada em QA | Histórico inspecionado; integração final não executada | `develop/v3` ainda não representa os testes de um commit consolidado | Revisar diffs e gates; integrar com segurança sem tocar produção |
| Corrigir documentação e atualizar status com evidências | Implementado parcialmente | `docs/v3/CURRENT_STATUS.md`, demais documentos e esta matriz | Inspeção cruzada inicial | Relatórios anteriores citam arquivos inexistentes e capacidades não integradas | Atualizar após resultados finais e manter pendências explícitas |

## 2. Segurança e privacidade

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| OAuth Google oficial, verificar identidade e restringir ao proprietário | Implementado parcialmente | `server.ts`, serviços Google | Cobertura integral de identidade e vínculo da conta não demonstrada | OAuth existe, mas identidade autorizada e sessão backend precisam de revisão | Definir validação de assinatura, audiência e `sub`, com testes isolados |
| Sessões seguras, expiração, revogação e dispositivos | Implementado parcialmente | `server/auth/` integrado ao modo opt-in de `server.ts` | Testes HTTP sintéticos e PostgreSQL 16 real para persistência, expiração e revogação | Cookie seguro e validação do subject Google; a interface ainda usa o fluxo legado | Integrar login web, validar Google real em staging, preparar recuperação, gestão de dispositivos e migração |
| Cookies HttpOnly/Secure/SameSite e proteção Android pelo SO | Pendente | `src/services/apiClient.ts`, camada nativa | Sem teste demonstrado | Modelo atual não comprova sessão HttpOnly nem Keystore | Definir protocolo web e proposta nativa aprovada; preservar acesso |
| Passkeys, MFA, biometria, Keystore e reautenticação | Bloqueado | Autenticação e `android/` | Sem teste em dispositivo | Mudança nativa requer etapa separada aprovada | Projetar recuperação, compatibilidade e pedir aprovação para release nativa |
| Privadas fail-closed sem `META_API_KEY` em produção | Implementado parcialmente | `server.ts`, middleware de autenticação | `tests/security/apiAuthFailClosed.test.ts`; resultado final depende de execução no estado consolidado | Correção local em andamento; health e callback têm contratos próprios | Executar regressões e contratos; sessão por chave ainda insuficiente |
| Brute force, rate limit, CSRF, XSS, SSRF, CSP, CORS e HTTPS | Implementado parcialmente | `server/middleware/security.ts`, `server.ts`, frontend | Cobertura abrangente não demonstrada | Existem controles e testes de segurança, não auditoria integral dos limites | Avaliar cada fronteira, regressões e configurações reais de produção |
| Proteger credenciais contra destinos não autorizados | Implementado parcialmente | `src/services/apiClient.ts`, configurações de origem | Teste integral de redirecionamentos não demonstrado | Chave estática em armazenamento acessível a JavaScript | Restringir origens e redirecionamentos; substituir modelo de credencial |
| Central de privacidade, permissões e kill switch | Pendente | UI e políticas de execução | Sem teste demonstrado | Logger ou documento não constituem central operacional | Implementar controles efetivos e testes de revogação |
| Rotação de `META_API_KEY`, PAT e outras credenciais | Bloqueado | Operação e documentação de segredos | Sem rotação executada | Histórico indica armazenamento inseguro; não inspecionar nem imprimir valores | Preparar inventário e procedimento de recuperação; autorização explícita antes da rotação |
| Logger redigido integrado a pontos relevantes | Implementado, mas não integrado | `server/observability/structuredLogger.ts` | `tests/unit/structuredLogger.test.ts`; integração não demonstrada | Busca encontrou definições e testes, não consumidores runtime | Integrar nos limites de erro/auditoria e testar vazamentos |

## 3. Persistência MCP

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Propagar falha de PostgreSQL e não afirmar gravação não confirmada | Implementado parcialmente | `server/mcp/store.ts`, `server/mcp/pgBackend.ts` | `tests/unit/mcpPersistence.test.ts`; ver resultado do estado final | Falha original de snapshot podia ser absorvida por `flush()`; correção local em andamento | Verificar erro até todos os consumidores e regressões |
| Preservar pendências e recuperar sem perder histórico | Implementado parcialmente | `server/mcp/store.ts`, `server/mcp/pgBackend.ts` | 121 operações sobreviveram à reabertura do arquivo; ACK remove apenas a operação indicada | O limite de 120 descartava operações ainda pendentes | Validar perda de conexão, reconciliar resultados incertos e preservar histórico sujeito a limites |
| Registrar resultado externo incerto e impedir repetição indiscriminada | Implementado parcialmente | `server/mcp/adminRouter.ts`, `server/mcp/httpHandler.ts`, aprovações | Cenários de efeito externo com persistência falha requerem validação final | Alterações locais em andamento para distinguir incerteza | Testar que não haja replay automático e que operadores possam reconciliar |
| Escritas concorrentes não sobrescrevem estado recente | Implementado e verificado | `server/mcp/pgBackend.ts` | `tests/unit/mcpPostgresReal.test.ts` passou em PostgreSQL 16; dois escritores disputam a revisão e uma nova instância lê o vencedor | Controle transacional aplicado aos snapshots | Validar perda do ACK de COMMIT e definir implantação compatível entre versões |
| Auditar memória, arquivo temporário e PostgreSQL | Implementado parcialmente | `server/mcp/store.ts`, `render.yaml` | Inspeção estática; configuração real desconhecida | Memória e diretório temporário não são garantia de durabilidade | Exigir backend durável para dados importantes e testar restauração |

## 4. Dados, offline e backup

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Migrações e `V3PostgresRepository` conectados ao runtime | Implementado, mas não integrado | `server/persistence/v3Schema.ts` | `tests/unit/v3Persistence.test.ts`; inicialização real não demonstrada | Referências encontradas no módulo e teste, não no ciclo de inicialização | Integrar apenas com migração versionada e recuperação comprovadas |
| Avaliar Neon, Firestore, IndexedDB, Dexie, SQLite e sync | Implementado parcialmente | `docs/v3/TECH_RESEARCH.md`, `TECH_RESEARCH_DEEP.md` | Pesquisa existente; limites e termos por conta não verificados | Alternativas documentadas não provam decisão implantada ou custo | Confirmar documentação oficial atual e testar com dados sintéticos |
| Fonte de verdade por domínio | Pendente | Frontend, Firebase e backend | Sem matriz validada por domínio | Múltiplas tecnologias coexistem | Mapear proprietário, ciclo de vida e recuperação de cada domínio |
| Fila durável, idempotência e sync incremental | Pendente | Camada de sincronização cliente/backend | Sem testes de reinício/offline demonstrados | Scheduler e helpers isolados não constituem fila offline persistente | Projetar fila versionada e testar reconexão e duplicações |
| Versionamento, conflitos e recuperação de corrupção | Implementado parcialmente | `src/App.tsx`, `src/utils/localStateRecovery.ts` | `src/utils/localStateRecovery.test.ts`; resultado final depende de execução | Correção local de recuperação em andamento | Testar estados inválidos, migrações e conflitos sem substituir original |
| Quota e migração de dados locais | Implementado parcialmente | `src/App.tsx`, armazenamento local | Cobertura de quota e migração integral não demonstrada | `localStorage` mantém dados locais; quota é limitada | Garantir preservação, sinalização e exportação antes de migrar |
| Backups automáticos e criptografados | Implementado parcialmente | Helpers de backup, `src/App.tsx`, `server/persistence/` | Teste ponta a ponta com dados sintéticos não demonstrado | Há exportação local e utilitários; isso não demonstra automação nem restauração completa | Demonstrar execução, gestão de chave e recuperação de arquivos |
| Restauração seletiva, completa e verificação periódica | Pendente | Fluxos de restauração | Nenhum exercício integral comprovado | Metadados ou helpers não provam restauração operacional | Exercitar fixtures sintéticas e verificar integridade, compatibilidade e rollback |
| Impedir truncamento silencioso em Firestore | Implementado parcialmente | `src/services/orionCloudService.ts` | Teste de fidelidade integral não demonstrado | Conteúdo de memória e mensagens usa limites `slice` | Definir política de dados e testar round trip de conteúdo longo |

## 5. Orion Proactivity

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Regras persistidas e carregadas pelo backend | Pendente | `server.ts`, `server/proactivity/scheduler.ts` | `tests/unit/proactivityScheduler.test.ts` cobre cálculo, não persistência | `/api/automations/tick` recebe regras do corpo | Persistir regras e carregar do servidor com autorização |
| Executor, histórico e estados pending/running/completed/failed/skipped/uncertain | Pendente | Backend de automações | Sem teste ponta a ponta demonstrado | Endpoint retorna candidatos, não executa tarefas | Criar modelo de execução e histórico duráveis |
| Idempotência, locks/leases, retry, timeout e recuperação | Pendente | Backend de automações | Sem testes de falha/reinício/concorrência demonstrados | Algoritmo determinístico isolado não garante execução única | Implementar reconciliação segura e testes de múltiplos executores |
| Catch-up, quiet hours, pausa, cancelamento e reexecução autorizada | Implementado parcialmente | `server/proactivity/scheduler.ts` | Testes unitários existentes não comprovam operação durável | Cálculo prevê horários silenciosos e catch-up | Ligar controles ao executor e testar política de autorização |
| Briefings, alertas, reorganização e rotinas recorrentes | Pendente | Serviços de automação e entrega | Sem execução nem entrega verificadas | Apenas candidatos são calculados | Implementar ações autorizadas, notificações e confirmação de entrega |
| Interface nativa para gerenciar automações | Pendente | UI META | Sem teste demonstrado | Nenhum gerenciador completo comprovado | Implementar gestão, histórico, pausa e estados de erro |
| Avaliar e integrar cron real sem contornar suspensão | Implementado parcialmente | `infra/cloudflare-cron/worker.ts`, pesquisa técnica | Template inspecionado; não implantado nem testado ponta a ponta | Worker envia `rules: []` e `existingRuns: []` | Selecionar disparador com estado durável; implantação externa requer autorização |
| Aprovações para ações externas sensíveis | Implementado parcialmente | MCP, Orion e UI de aprovação | Cobertura ponta a ponta das automações não demonstrada | Fluxos de aprovação existentes não comprovam cobertura do executor futuro | Preservar aprovação explícita e verificar efeitos reais |

## 6. Engenharia e Orion

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Refatorar gradualmente `server.ts`, `App.tsx`, ChatView e helpers/settings/Calendar | Implementado parcialmente | Arquivos legados e módulos especializados | Testes de caracterização incompletos | Extrações já existem, arquivos centrais ainda concentram responsabilidades | Caracterizar contratos críticos e separar responsabilidades em mudanças reversíveis |
| Preservar ExecutionLedger, receipts, Undo, timeEngine, linter e circuit breakers | Implementado parcialmente | `server/orion/`, fluxo de ações e UI | Regressão integral após consolidação pendente | Componentes existem e são usados; preservação ponta a ponta não foi demonstrada aqui | Executar contratos e testes de ações confirmadas/Undo |
| Roteamento Fast/Balanced/Deep e fallback | Implementado parcialmente | `server/orion/router.ts`, `modelClient.ts`, `budgetTracker.ts` | Testes de modelos simulados disponíveis; avaliação real não demonstrada | Roteamento e seleção de tier existem | Medir qualidade, fallback, latência e custo com corpus sintético |
| Orçamento persistente, custo, concorrência e tokens | Implementado parcialmente | `server/orion/budgetTracker.ts`, `server.ts` | `tests/unit/orionBudgetTracker.test.ts`; reinício durável não demonstrado | Contadores em campos e `Map` de instância são perdidos no reinício | Persistir uso e aplicar limites confiáveis e transacionais |
| Memória semântica/temporal e contradições | Implementado parcialmente | `server/orion/contextBuilder.ts`, `conflictDetector.ts`, serviços de memória | Avaliação integral de recuperação e contradições não demonstrada | Existem componentes, integração e qualidade por cenário exigem evidência | Criar avaliações de memória, privacidade e isolamento |
| Context engineering e isolamento de projetos | Implementado parcialmente | `server/orion/contextBuilder.ts`, dados de projeto | Teste de vazamento entre projetos não demonstrado | Montagem de contexto presente, fronteiras precisam auditoria | Testar isolamento de dados e injeção entre projetos |
| Streaming, cancelamento e recuperação de tarefas | Implementado parcialmente | `server/orion/`, UI de chat | Não foi comprovada recuperação segura após interrupção | Componentes existentes não demonstram ciclo completo | Testar interrupção, retomada e estados incertos |
| Confirmar execução real e controlar dados enviados a provedores | Implementado parcialmente | `server/orion/receipts.ts`, clientes de modelos | Suíte integral de falsas confirmações e privacidade pendente | Receipts existentes preservam fonte factual, cobertura integral não estabelecida | Verificar cada efeito externo e minimizar dados enviados |
| Avaliar modelos e provedores antes de adicionar | Implementado parcialmente | `docs/v3/TECH_RESEARCH*.md`, `server/orion/modelClient.ts` | Sem comparação real mensurada dos candidatos | Pesquisa é preliminar e não autoriza custos ou envio de dados pessoais | Comparar com dados sintéticos, termos atuais, qualidade e custos |
| Avaliações de contexto, planejamento, ferramentas, erros, memória, injeção e ações não autorizadas | Implementado parcialmente | `tests/security/orionPromptInjection.test.ts`, testes Orion | Existem testes simulados; avaliação com modelos reais não demonstrada | Cobertura de injeção isolada não satisfaz matriz completa | Criar suíte reproduzível, distinguir simulação de modelo real e medir latência/custo |

## 7. MCP, Calendar e integrações

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Deduplicação durável entre Orion, Muse e outros clientes | Implementado, mas não integrado | `server/mcp/dedup.ts` | `tests/unit/integrationHub.test.ts` exercita helper | Busca de referências encontrou helper e testes, não fluxo MCP | Integrar com identidade/origem e armazenamento transacional; testar reinício |
| Autenticação, tokens estáticos, escopos, expiração e revogação MCP | Implementado parcialmente | `server/mcp/tokenService.ts`, `adminRouter.ts`, `policyEngine.ts` | `tests/security/mcpSecurity.test.ts`; auditoria de tokens já emitidos pendente | Correção de escopos incorporada na história de develop, sem prova sobre produção | Auditar tokens existentes e política de fallback; não revogar sem autorização |
| Aprovações, rate limiting, auditoria, dry-run, Undo e origem | Implementado parcialmente | `server/mcp/` | Testes MCP existentes; cobertura transversal incompleta | Políticas e histórico existem; durabilidade e autorização por ação precisam prova | Testar fronteiras, registro e falhas após efeitos externos |
| Seleção correta da conta Calendar em criação/edição/exclusão/refresh | Implementado parcialmente | `src/services/googleCalendarService.ts`, `src/App.tsx` | `src/utils/googleAccountSelection.test.ts` e testes relacionados; validar estado final | Issue #135 aberta; correção local em andamento | Verificar contas simuladas, ausência de fallback e manutenção do modal HITL |
| Validar Gmail, Calendar, WhatsApp, GitHub e Muse | Implementado parcialmente | Serviços e MCP | Testes isolados não comprovam integrações autenticadas | Nenhuma conta pessoal ou serviço real utilizado nesta auditoria | Criar contratos simulados e testes autorizados isolados |
| Compatibilidade MCP externa, inclusive ChatGPT quando suportado | Pendente | `server/mcp/httpHandler.ts` | Interoperabilidade real não demonstrada | Existência de endpoint não prova suporte a qualquer cliente | Testar negociação e contratos com clientes autorizados |
| Respeitar termos e limitações WhatsApp | Implementado parcialmente | Integração WhatsApp, `docs/v3/TECH_RESEARCH*.md` | Conformidade para caso específico não verificada | Integração usa biblioteca não oficial; políticas e preços podem mudar | Verificar termos atuais, consentimento e limites antes de uso externo |

## 8. Interface, acessibilidade e performance

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Preservar cinco temas e identidade visual | Implementado parcialmente | `src/index.css`, `docs/v3/DESIGN_SYSTEM.md` | Auditoria parcial histórica; estado atual ainda não verificado em todas as telas | Cinco temas documentados; medições anteriores abrangem pares selecionados | Verificar todos os temas, inclusive transparências Liquid Glass |
| Auditoria de todas as telas e viewports, antes/depois | Implementado parcialmente | UI META, screenshots de #138 | Baseline anterior de telas selecionadas; comparação integral não executada aqui | #138 tem capturas separadas não ancestrais da branch QA | Incorporar evidências úteis e repetir em desktop/mobile com dados sintéticos |
| Axe, contraste, teclado, focus trap e leitores de tela | Pendente | Componentes e testes visuais | Nenhuma suíte abrangente demonstrada | Medição matemática de alguns tokens não demonstra acessibilidade da aplicação | Automatizar axe e testar teclado/foco e leitores de tela |
| Toque, reduced motion, safe areas e teclado Android | Implementado parcialmente | Estilos e componentes; app Android | Testes de dispositivo não demonstrados | Algumas regras de design existem, aplicação geral não comprovada | Testar em emulador/dispositivo e viewports variados |
| Estados vazio/offline/erro/carregamento e desktop | Implementado parcialmente | Componentes de produto | Cobertura transversal não demonstrada | Estados variam por tela | Revisar fluxos reais e registrar capturas/erros |
| Reproduzir números de bundle e validar assets removidos | Pendente | `docs/v3/PERFORMANCE_BASELINE.md`, build Vite | Valores históricos 12,80→1,87 MB e 1.792,2→584,9 KB não reproduzidos aqui | Escopo e equivalência da comparação precisam verificação | Medir mesmos artefatos e validar assets/funcionalidade |
| Medir inicialização, interação, CPU, memória, FPS, bateria e latências | Pendente | Navegador, backend e Android | Profiling representativo não executado | Redução de bundle não prova FPS ou consumo de bateria | Perfilar cenários longos, troca de abas e grandes volumes; Android real quando disponível |

## 9. Android, RPG e backlog

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Proposta nativa Keystore, biometria, passkeys e bloqueio | Bloqueado | `android/`, documentação de proposta | Não executado em dispositivo | Alteração e release nativa dependem de aprovação específica | Preparar escopo, migração reversível e validação antes de pedir aprovação |
| Assinatura OTA, raiz de confiança, anti-downgrade e rollback | Bloqueado | Android OTA e ferramentas de bundle | Assinatura e recuperação de boot não comprovadas | Verificação de hash não estabelece autenticidade da origem | Projetar assinatura com chave protegida, rotação e testes em etapa nativa aprovada |
| Fluxo Maestro e testes Android ampliados | Bloqueado | `maestro/smoke_flow.yaml` | Execução em dispositivo/emulador não comprovada | Arquivo de fluxo presente não é aprovação de teste | Disponibilizar emulador compatível e executar sem dados pessoais |
| Campanhas, bosses, histórico, recompensas e evolução | Implementado parcialmente | Motor RPG e componentes correspondentes | Integração ponta a ponta não demonstrada | Motor e interface existentes não provam persistência e consistência | Testar campanhas e ciclos de progresso completos |
| Evitar XP duplicado e apoiar descanso sustentável | Implementado parcialmente | Motor de campanha RPG | Testes unitários não demonstram todos os caminhos de integração | Regras de descanso/progressão existem na branch cumulativa | Testar idempotência, persistência e recompensas após reinício |
| Backlog Finance, Study, Dev, Business e Health | Pendente | Backlog de upgrades | Inventário funcional pendente | Novos módulos extensos fora do escopo de estabilização | Registrar o que já existe e lacunas por módulo, sem implementar upgrades |

## 10. Infraestrutura, observabilidade e CI

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Confirmar limites e termos atuais de serviços | Implementado parcialmente | `docs/v3/TECH_RESEARCH*.md`, `COST_REPORT.md` | Pesquisa anterior não comprova configuração ou cotas da conta | Alguns dados são estimativas e exigem conferência oficial atual | Atualizar por fonte/data e verificar condições da conta quando autorizado |
| Separar custos estimados, observados, créditos e cobranças | Implementado parcialmente | `docs/v3/COST_REPORT.md` | Faturamento monetário real desconhecido | Pesquisa anterior registra créditos Firecrawl; não inferir US$ 0 observado | Consultar faturas e uso apenas com autorização apropriada |
| Logs, métricas, health, disponibilidade, erros e alertas | Implementado parcialmente | `server.ts`, `server/observability/` | Testes de logger isolados; monitoramento integral não comprovado | Health existe; logger estruturado não integrado aos pontos relevantes | Integrar dados mínimos, alertas e histórico sem expor segredos/PII |
| Diagnóstico de sincronização e histórico de automações | Pendente | Runtime e UI de diagnóstico | Sem teste ponta a ponta demonstrado | Não há executor durável demonstrado | Instrumentar sync e automações com retenção e redação apropriadas |
| Provisionar/configurar serviços autorizados | Bloqueado | Infraestrutura externa | Não provisionado nesta auditoria | Alterações externas, custos e credenciais dependem de autorização | Preparar instruções e verificar pré-requisitos sem modificar contas |
| Typecheck, lint de regras, unitários, MCP, segurança, contratos e build | Implementado parcialmente | `package.json`, `.github/workflows/` | PR #144 reporta sucesso no head histórico; estado consolidado deve ser executado | `verify` agrega parte, mas não substitui todos os comandos requeridos | Executar gates completos no commit final e registrar saídas |
| Scanner de segredos e dependências | Implementado parcialmente | `scripts/scan-secrets.mjs`, `.github/workflows/security.yml` | Checks históricos de #144 verdes; resultado atual pendente | Workflow e scripts existem | Executar no código final e investigar alertas sem expor valores |
| Playwright, acessibilidade e regressão visual no CI | Pendente | `.github/workflows/`, `tests/` | Gate completo não demonstrado | Screenshots manuais não são regressão visual contínua | Configurar suites efetivas e dados sintéticos estáveis |
| Android no CI quando disponível | Implementado parcialmente | `.github/workflows/android-build.yml`, `maestro/` | Testes funcionais de Android não comprovados nesta execução | Workflow de build e arquivo Maestro não garantem execução de fluxos | Verificar disponibilidade do runner/emulador e publicar resultados verificáveis |
| Nunca mascarar falhas ou alterar contratos só para CI verde | Implementado parcialmente | Todos os gates e revisões | Revisão final pendente | Checks históricos não provam ausência de regressões no diff atual | Investigar cada falha, preservar evidência e revisar mudanças antes de integrar |

## 11. Release Candidate e entrega

| Requisito | Estado | Responsável e integração no runtime | Teste / resultado | Evidência | Bloqueio / próxima ação |
| --- | --- | --- | --- | --- | --- |
| Consolidar develop e auditar segurança, performance e todos os gates | Pendente | Git, CI e documentos v3 | Ainda não há resultado para commit consolidado | A branch de trabalho e alterações atuais não constituem release | Encerrar correções, revisão e execução integral dos gates |
| Validar backup/restauração, automações e integrações autorizadas | Pendente | Runtime e ambiente isolado | Testes ponta a ponta não demonstrados | Componentes e templates isolados são insuficientes | Executar testes sintéticos e integrações somente mediante autorização adequada |
| Revisão visual e acessibilidade completas | Pendente | UI, testes e screenshots | Auditoria histórica é parcial | Nem todos os temas, telas e viewports foram avaliados | Repetir matriz visual com evidências e registrar falhas |
| Preparar `release/v3-rc` e staging isolado | Bloqueado | Branch de release e infraestrutura de staging | Não preparado | Dependências críticas e autorização de infraestrutura permanecem pendentes | Concluir gates e preparar staging sem acessar produção |
| Documentar migrações, rollback e validação pessoal de 14 dias | Pendente | `docs/v3/RELEASE_CHECKLIST.md` | Exercícios e 14 dias não realizados | Checklist histórico não é evidência de restauração ou estabilidade | Criar procedimentos testados e registrar cada dia de validação |
| Proteger main, OTA, APK e contas externas | Implementado parcialmente | Fluxo de trabalho e regras do repositório | Não houve publicação de produção nesta auditoria | Instrução exige aprovação explícita para ações externas sensíveis | Manter proteção e obter autorização específica quando aplicável |
| Entrega: alterações, testes, benchmarks, PRs, custos, riscos e checklist | Pendente | Relato final e documentos de release | Depende dos resultados finais | Testes parciais e branches históricas não são conclusão | Consolidar evidências reais, bloqueios e riscos sem notas arbitrárias |

## Backlog separado — upgrades futuros

Referências abaixo são sinais encontrados por inspeção, não declarações de que os módulos estejam completos. O inventário de cada domínio ainda precisa de análise funcional e de dados.

| Upgrade | Estado | Existente observado | Falta / próxima ação |
| --- | --- | --- | --- |
| META Finance | Pendente | Opção profissional `finance` em `src/types/meta.ts` e apresentação no onboarding | Inventariar qualquer funcionalidade financeira real, definir domínio e requisitos de privacidade antes de priorizar |
| META Study | Pendente | Categoria de memória `estudo` e atributo de onboarding em `src/types/meta.ts` e `src/components/OnboardingFlow.tsx` | Inventariar fluxos de estudo existentes e definir gestão de materiais, progresso e persistência se necessário |
| META Dev | Implementado parcialmente | Área Code em `src/components/claude/ClaudeCodeView.tsx` e integração GitHub existente | Avaliar capacidades reais, limites de permissão e lacunas antes de ampliar |
| META Business | Pendente | Contextos e profissões gerais no onboarding | Não há módulo de negócios completo comprovado; inventariar fluxos e regras antes de planejar |
| META Health | Pendente | Categoria profissional `healthcare` e referências de onboarding | Não há módulo de saúde completo comprovado; definir escopo, consentimento e sensibilidade de dados antes de planejar |

## Recovery note - 2026-12-21

See HANDOFF.md for the recovery merge, local verification counts and the explicit list of Google AI Studio Round 4 files that were not found on disk (encryptedBackupCrypto.ts, backupCenterService.ts, BackupRecoverySection.tsx and standalone Memory Center / Model Router UI). Those capabilities remain not proven until the AI Studio export is recovered.
