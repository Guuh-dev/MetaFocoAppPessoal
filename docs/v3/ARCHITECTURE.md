# META 3.0 — System Architecture, Sources of Truth & Disaster Recovery

**Versão de referência:** `develop/v3` (Rodada 3 — P4 Deep Research + P5 Backups Criptografados + Revisão P0–P3)  
**Objetivo:** Sistema operacional pessoal local-first de proprietário único, seguro por padrão, com persistência durável sem conflito de fontes de verdade, backups criptografados verificáveis e Orion auditável.

---

## 1. Mapa de Fontes de Verdade (Sources of Truth)

Cada domínio tem **uma única fonte de verdade primária**, evitando sobrescritas silenciosas ou bancos concorrentes:

| Domínio | Fonte de Verdade Primária | Réplica / Cache | Consistência & Recuperação |
| :--- | :--- | :--- | :--- |
| **Estado Local do App (Perfil, Temas, Missões, Hábitos, Calendário interno, RPG, Objetivos, Projetos, Configs)** | **IndexedDB Transacional (`metaLocalDb.ts`)** isolado por `accountId` | Estado React em memória + espelho best-effort `localStorage` | Commit atômico `(snapshot + outboxOp)`, gate `durableHydrated` no boot frio, quarentena de corrupção e `BroadcastChannel` entre abas |
| **Conversas & Memórias Orion** | **Firebase Firestore** (`/users/{uid}/chats`, `/messages`, `/memories`) | Outbox durável em IndexedDB + `chatThreadSyncQueue.ts` | Mensagens imutáveis, `firestore.rules` default-deny + `email_verified`, isolamento estrito por `accountId`, retry com backoff |
| **Plano de Controle Operacional (Sessões, MCP, Dedup, Orçamento Orion, Automações, Metadados de Backup)** | **Neon Serverless Postgres** (`v3_schema_migrations` versionado + `withNeonRetry`) | Snapshot em memória para leitura rápida | Migrações versionadas (`v1`, `v2`), revisão otimista MCP, leases SQL atômicos, Kill Switch rechecado antes de toda ação |
| **Backups Criptografados & Disaster Recovery (P5)** | **Cofre Local IndexedDB (`meta_backup_vault_v1`) + Arquivo Portátil `.metabackup` (AES-256-GCM)** | Metadados/auditoria em Neon `backup_snapshots_meta` + réplica fria opcional futura em **Cloudflare R2** | Envelope v2 autenticado (**AES-256-GCM + PBKDF2-SHA-256 250k** + **Recovery Key 256-bit**), sanitização de segredos, backup preventivo automático antes de qualquer restauração e rollback transacional em falha |
| **Memória Semântica & Módulos Futuros (P6, P12–P17)** | **Neon Postgres (`pgvector` + tabelas por módulo)** + cache local IndexedDB | Índices de sessão em memória | Sem introdução de novos bancos (evita Redis/Pinecone/Supabase desnecessários) |

---

## 2. Arquitetura de Segurança & Autenticação (Endurecida na Rodada 3)

1. **Zero segredos no cliente:** `GEMINI_API_KEY`, `DATABASE_URL`, `GOOGLE_OAUTH_CLIENT_SECRET`, `META_API_KEY`, `META_CRON_SECRET` e credenciais R2 vivem exclusivamente em `process.env` no backend.
2. **Sessão do Proprietário (`META_AUTH_MODE=owner_session`):**
   - Frontend utiliza o botão oficial **Google Identity Services (GIS)** descoberto via `GET /api/auth/session/config` (`Cache-Control: no-store`, zero segredos).
   - Diagnóstico manual OIDC restrito estritamente a ambientes `localhost` / `staging` / `preview` (`isStagingManualOidcAllowed`), oculto em produção.
   - `verifyGoogleOwnerIdentity` valida assinatura criptográfica + explicitamente `iss`, `aud`, `exp`, `iat`, `email_verified` e `sub === META_OWNER_GOOGLE_SUB`.
   - Cookie `__Host-meta_session` emitido com `HttpOnly; Secure; SameSite=Strict` (ou `SameSite=None; Partitioned` via `META_OWNER_COOKIE_SAMESITE=none` para frontend/backend em origens distintas), somado a proteção CSRF via `Origin` estrito + `Sec-Fetch-Site`.
3. **Autenticação dedicada do Cloudflare Cron Worker:**
   - `META_CRON_SECRET` (mín. 16 caracteres, `crypto.timingSafeEqual`) é aceito **exclusivamente em `POST /api/automations/tick`** (tanto em `owner_session` quanto em `api_key`), nunca concedendo acesso a nenhuma outra rota.
4. **Proatividade com Kill Switch pré-ação e recuperação de crash:**
   - `DurableAutomationExecutor` grava checkpoint `running` antes de executar, re-verifica o Kill Switch imediatamente antes do handler e novamente antes do envio de notificação (`halted_kill_switch`), e recupera execuções `running` interrompidas cujo lease expirou (`interrupted` → retry limitado).

---

## 3. Arquitetura de Backups Criptografados & Disaster Recovery (P5)

### 3.1 Estratégia de Criptografia e Recuperação de Chaves (Sem Perda ao Perder o Dispositivo)
Um erro comum em backups criptografados no cliente é prender a chave ao dispositivo (Keychain/IndexedDB) e tornar o backup irrecuperável se o celular quebrar ou for roubado. O META 3.0 resolve isso com **dupla via de desbloqueio por Data Encryption Key (DEK)**:

1. **DEK aleatória de 256 bits por backup:** O snapshot sanitizado (mais checksum SHA-256 canônico) é criptografado com uma **DEK AES-256-GCM** efêmera (IV aleatório de 96 bits + AAD vinculando `schemaVersion`, `backupId` e `accountId`).
2. **Key Slot 1 — Senha do Proprietário (Passphrase):** Envolve (wraps) a DEK usando chave derivada por **PBKDF2-SHA-256 (250.000 iterações + salt 128 bits)** via AES-256-GCM.
3. **Key Slot 2 — Recovery Key Portátil de 256 bits (formato legível `META-XXXX-XXXX-...`):** Opcionalmente (e fortemente recomendada na UI), envolve a **mesma DEK** em um segundo slot criptográfico independente.
   - O proprietário guarda a Recovery Key em um cofre de senhas externo (Bitwarden/1Password/papel seguro).
   - **Se perder o dispositivo E esquecer a senha**, a Recovery Key continua capaz de descriptografar qualquer backup exportado localmente ou armazenado no R2.
   - A senha e a Recovery Key **nunca são enviadas ao servidor** nem gravadas em texto claro no backup.

### 3.2 Sanitização Estrita (O Que Entra e O Que NUNCA Entra no Backup)
- **Incluído por domínio selecionável:** `profile`, `settings_themes`, `habits`, `missions`, `internal_calendar`, `projects`, `conversations`, `orion_memories`, `rpg`, `objectives`, `automations`, `operational_history`, `future_modules` (extensível para Finance/Study/Dev/Business/Health).
- **Explicitamente excluído (`sanitizeBackupPayload`):** tokens OAuth Google (`accessToken`, `refreshToken`, `idToken`), cookies de sessão, `META_API_KEY`, `GEMINI_API_KEY`, `META_CRON_SECRET`, credenciais WhatsApp/Baileys, chaves privadas ou qualquer campo casando padrões de segredo.

### 3.3 Restauração Segura com Backup Preventivo e Rollback
1. **Descriptografia + verificação integral:** Valida formato, versão (migra v1 legado automaticamente), autenticação AES-GCM (detecta senha errada ou adulteração de 1 bit) e SHA-256 interno.
2. **Pré-visualização obrigatória:** Exibe metadados reais (data, versão, conta de origem, contagem por domínio) antes de aplicar.
3. **Backup preventivo automático:** Antes de qualquer restauração completa ou seletiva, o motor grava um **snapshot preventivo de rollback** no cofre local.
4. **Journal de restauração + recuperação pós-interrupção:** Marca uma transação de restauração `in_progress` antes da escrita; se o processo/aba cair no meio, o próximo boot detecta a interrupção e permite **reverter automaticamente** para o backup preventivo sem perda de dados.
