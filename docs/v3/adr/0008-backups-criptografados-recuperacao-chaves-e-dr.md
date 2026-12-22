# ADR 0008 — Backups Criptografados AES-256-GCM, Recovery Key e Disaster Recovery

- **Status:** Aceito e implementado (P5 — Rodada 3)
- **Data:** 2026-12-21
- **Contexto:** O META 3.0 guarda dados pessoais de longo prazo distribuídos entre IndexedDB local, Firestore (conversas/memórias) e Neon Postgres (regras/histórico operacional). Backups JSON em texto claro expõem dados sensíveis; por outro lado, criptografia presa exclusivamente ao hardware do aparelho torna backups inúteis em caso de perda ou roubo do dispositivo.

## Decisão
1. Adotar envelope criptográfico **v2** (`META_ENCRYPTED_BACKUP_V2`) baseado em **Web Crypto API padrão (zero dependência externa)**:
   - **Criptografia de conteúdo:** **AES-256-GCM** com DEK aleatória de 256 bits por snapshot, IV aleatório de 96 bits e **AAD (Additional Authenticated Data)** contendo `schemaVersion`, `backupId` e `accountId` (impedindo adulteração ou transplante silencioso entre contas).
   - **Derivação de chave:** **PBKDF2-SHA-256 com 250.000 iterações** e salt aleatório de 128 bits.
   - **Recuperação resiliente à perda do dispositivo:** Suporte nativo a **duplo key-slot** sobre a mesma DEK — (a) **Senha do proprietário** e (b) **Recovery Key portátil de 256 bits (`META-XXXX-...`)** guardada fora do dispositivo.
2. **Sanitização obrigatória pré-criptografia:** Remover recursivamente qualquer token OAuth, cookie, API key, segredo MCP ou credencial externa antes de gerar o snapshot.
3. **Cofre local + Metadados no servidor + Destino remoto opcional:**
   - Backups locais ficam isolados por `accountId` em `meta_backup_vault_v1` (IndexedDB com fallback em memória para testes), com política de retenção configurável e exportação `.metabackup`.
   - Metadados de integridade (apenas `id`, `sha256`, `byteSize`, `domains`, `integrityStatus`, sem chaves e sem conteúdo) podem ser registrados em `backup_snapshots_meta` no Neon Postgres (`/api/backups/metadata`).
   - **Cloudflare R2** (10 GB grátis, $0 egress) é aprovado como destino remoto frio opcional, ativado somente quando credenciais forem configuradas explicitamente em P24.
4. **Restauração segura:** Sempre oferecer pré-visualização por domínio, exigir seleção completa ou seletiva, gravar **backup preventivo automático** antes de aplicar, registrar journal de restauração para detectar interrupções e permitir rollback imediato.

## Consequências
- **Positivas:** Proteção real de confidencialidade e integridade (qualquer 1 bit adulterado falha a tag GCM + SHA-256); recuperação garantida mesmo sem o dispositivo original; restauração seletiva sem destruir outros domínios; zero custo adicional.
- **Trade-offs:** 250k iterações PBKDF2 consomem ~80–250ms por criptografia/descriptografia em dispositivos móveis (aceitável para operação de backup/restore e essencial contra força bruta).

## Plano de Rollback
- Compatibilidade retroativa garantida com backups legados v1 (`BackupEnvelope` e JSON v2 sem criptografia) via migração transparente na leitura.
