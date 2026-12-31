# META 3.0 — Final Reliability Gate (local)

Data: 2026-12-31. Branch: `recovery/v3-termux-qa`.
Este gate **não** substitui homologação física nem aprova produção.

## 1. Baseline Git

- Commit de código aprovado no Android remoto: `6227105` (run `53029635932`, success).
- HEAD no início deste gate: `d5e198d`.
- Diferença `6227105..d5e198d`: apenas `docs/v3/ANDROID_EMULATOR_QA.md`; nenhum reteste Android necessário.

## 2. Backup & Recovery criptografado

Executado em Chromium real contra o backend local isolado, com dados sintéticos
(perfil, missão, hábito). Evidência local: `C:\Users\Gusta\meta-qa-web\artifacts\backup-recovery\`.

| Validação | Status |
|---|---|
| Criar backup AES-256-GCM (envelope `META_ENCRYPTED_BACKUP_V2`, schema 2) | PASS |
| Exportar sem payload em texto claro (apenas rótulo/domínios/metadados) | PASS |
| Integridade externa SHA-256 (“Envelope íntegro”) | PASS |
| Senha incorreta rejeitada, sem preview e sem alterar estado | PASS |
| Arquivo adulterado (`ciphertextBase64`) rejeitado, sem alterar estado | PASS |
| Descriptografar + pré-visualizar com senha correta | PASS |
| Restauração completa com backup preventivo + rollback disponível | PASS |
| Comparação antes/depois: snapshot idêntico em 14 domínios (ordem canônica) | PASS |
| Persistência da restauração após reload | PASS |
| Erros de runtime/console/API durante o ciclo | 0 |

O backup criptografado cobre o estado local do META (perfil, missões, hábitos, RPG,
memórias, histórico etc.). Os workspaces V3 em PostgreSQL são persistidos fora do
envelope e não são restaurados por ele.

## 3. PWA & Service Worker

Executado em Chromium real com perfil persistente, duas versões de build (hashes de SW
distintos) e servidor local isolado em `127.0.0.1:4438`.
Evidência local: `C:\Users\Gusta\meta-qa-web\artifacts\pwa-sw\`.

| Validação | Status |
|---|---|
| Critérios de instalabilidade (manifest 200, standalone, 3 ícones, SW, secure context) | PASS |
| Prompt nativo de instalação | NOT APPLICABLE (headless) |
| Cache v1 não contém marcador v2; precache de 49 entradas | PASS |
| Inicialização offline a partir do cache do SW | PASS |
| `/api` não é servida offline e não existe entrada `/api` em CacheStorage (NetworkOnly) | PASS |
| Atualização v1→v2 detectada e mantida em espera com duas abas abertas | PASS |
| Aviso de atualização visível nas duas abas | PASS |
| Nova versão só ativa após fechar todas as abas; nova aba recebe v2 | PASS |
| IndexedDB (snapshots/outbox) e localStorage preservados após update | PASS |
| Offline novamente na v2 e reconexão restauram rede | PASS |
| Erros inesperados de página/console | 0 |

## 4. Revisão direcionada de segurança e confiabilidade

- **CORS/auth:** `Access-Control-Allow-Credentials` agora é emitido apenas para origens
  da allowlist em qualquer modo de auth; origens não permitidas não recebem cabeçalhos.
  Teste de regressão cobre `api_key` e `owner_session`.
- **Credenciais:** chave QA é efêmera no CI, mascarada e gravada no Keystore nativo; nunca
  foi impressa em logs/artefatos; `localStorage` não persiste a chave em plataforma nativa.
- **Isolamento/persistência:** `test:v3` 193/193 e `test:mcp` 35/35 com PostgreSQL 16 local;
  nenhuma migração nova neste gate.
- **Android QA:** workflow constrói APK isolado (`v3debug`), valida assinatura persistente
  e conteúdo; testes Maestro/CDP falham com exit code não-zero em qualquer etapa; Logcat
  é sanitizado antes do upload.
- **PWA:** respostas `/api` são NetworkOnly e não entram no CacheStorage.

## 5. Infraestrutura permanente

- Web local: `npm run test:web:regression` (Playwright-core + Axe; script versionado).
- Android remoto: `.github/workflows/android-emulator-qa.yml` (execução controlada por
  caminhos de infraestrutura/tema/`maestro/qa` ou dispatch manual quando disponível).
- Evidências e scripts operacionais: `C:\Users\Gusta\meta-qa-web\` (fora do Git).
- Documentação: `docs/v3/ANDROID_EMULATOR_QA.md`.

## 6. Pendências para release oficial

Ver checklist operacional no relatório de entrega: staging (Neon/Render/Firebase/OAuth),
provedor de IA e integrações externas, backup remoto, cron/R2, observabilidade, rotação de
credenciais antigas, homologação física no Galaxy A16 (biometria, notificações, haptics,
deep links, Health Connect, performance, OTA local assinada), status bar Android 14 e
14 dias reais de estabilidade. Nada disso foi configurado ou aprovado neste gate.
