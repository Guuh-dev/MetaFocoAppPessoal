# META 3.0 — Checklist de Release Candidate

**Estado: não pronto.** Os resultados históricos de PRs não certificam o código consolidado.

- [ ] Integrar a história cumulativa com revisão de divergências, sem mesclar PRs cumulativos indiscriminadamente; validar o commit final de `develop/v3`.
- [ ] Resolver riscos críticos de autenticação, persistência e recuperação; testar backups e restauração com dados sintéticos.
- [ ] Executar lint, regras Firestore, unitários, MCP, segurança, contratos, build, scanner de segredos e `verify` no código consolidado.
- [ ] Executar Playwright, acessibilidade e regressão visual dos cinco temas e viewports relevantes; registrar limitações.
- [ ] Comprovar automações duráveis, recuperação e entrega; validar integrações autorizadas em ambiente isolado.
- [ ] Medir performance equivalente e registrar métricas ainda não medidas.
- [ ] Executar Maestro em emulador ou dispositivo disponível; trabalho nativo e release Android requerem aprovação separada.
- [ ] Preparar staging isolado, migrações, recuperação e rollback; obter autorização para infraestrutura externa e custos.
- [ ] Preparar `release/v3-rc` e checklist de 14 dias após aprovação dos gates anteriores.
- [ ] Somente com autorização explícita: rotação de credenciais, mudanças em contas externas, release Android ou implantação de produção.

Não combinar os PRs #140, #142 e #144 sequencialmente sem considerar que suas histórias são cumulativas. Nenhum template de cron comprova execução autônoma.
