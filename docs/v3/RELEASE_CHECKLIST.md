# META 3.0 — Checklist de Release Candidate

**Estado: não pronto para produção (P28 local concluído; P29 externo/físico pendente).** Os resultados históricos de PRs não certificam o código consolidado. Roteiro executável: [`P29_OPERATIONAL_CHECKLIST.md`](./P29_OPERATIONAL_CHECKLIST.md).

- [ ] Integrar a história cumulativa com revisão de divergências, sem mesclar PRs cumulativos indiscriminadamente; validar o commit final de `develop/v3`.
- [x] Resolver riscos críticos de autenticação, persistência e recuperação; testar backups e restauração com dados sintéticos. — PG16 real consolidado: `test:v3` **167/167**, `test:mcp` **35/35**, `v3_pg16_full_integration` **2/2**, Firestore Emulator **4/4**, zero skips.
- [x] Executar lint, regras Firestore, unitários, MCP, segurança, contratos, E2E, build, scanner de segredos e release-check no código consolidado. — `lint`, `lint:rules`, `build:prod`, `test:unit`, `test:security` (**32/32**), `test:contracts` (**81/81**), `test:e2e:v1` (**113/113**), `security:secrets` (**0 vazamentos**), `release:check` (`app v2.0.0`, `web v2.6.10`), `git diff --check`: **PASS**.
- [x] Executar Playwright, acessibilidade e regressão visual dos cinco temas e viewports relevantes; registrar limitações. — **100 capturas**, **35 checks Axe WCAG 2.1 AA (0 violações)**, 0 overflow/erros (`artifacts/qa/p28-final/visual-matrix/index.html`).
- [ ] Comprovar automações duráveis, recuperação e entrega; validar integrações autorizadas em ambiente isolado.
- [ ] Medir performance equivalente em dispositivo real e registrar FPS/bateria ainda não medidos.
- [ ] Executar QA físico no Galaxy A16 5G (Biometria/Keystore, Health Connect, notificações, OTA local assinada em preview); release Android requer aprovação separada.
- [ ] Preparar staging isolado (Neon `meta-v3-staging`, Render `meta-v3-staging`, Cloudflare Cron/R2, Firebase staging), migrações, backup/restore remoto e rollback.
- [ ] Concluir checklist de rotação/revogação de credenciais expostas anteriormente e iniciar **14 dias reais de estabilidade** (status atual: **0/14, não iniciado**).
- [ ] Somente com autorização explícita: rotação de credenciais, mudanças em contas externas, release Android ou implantação de produção.

Não combinar os PRs #140, #142 e #144 sequencialmente sem considerar que suas histórias são cumulativas. Nenhum template de cron comprova execução autônoma.
