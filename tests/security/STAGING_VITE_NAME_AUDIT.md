# Auditoria estática de nomes `VITE_*` — staging `meta-v3-staging`

- **Data:** 2026-01-02
- **Fonte:** `/var/lib/openbot/.meta-vault/.env.master` (diretório `700`, arquivo `600`, proprietário `openbot`)
- **Método:** extração exclusiva da chave antes de `=` (`sed`), sem leitura, cópia ou exibição de valores; contagem de chaves por nome.
- **Escopo:** nomes de variáveis `VITE_*` e comparação com a lista de segredos de backend conhecida (apenas nomes).

## Resultado

| Métrica | Valor |
| --- | --- |
| Total de chaves no cofre | 42 |
| Chaves `VITE_*` | 9 |
| Nomes `VITE_*` que coincidem com segredos de backend | 0 |
| Nomes `VITE_*` com padrão de segredo (`SECRET`, `PASSWORD`, `PRIVATE`, `CRON`, `DATABASE`, `TOKEN`, `GEMINI`) | 0 |
| Veredito | **APROVADO** — nenhum segredo de backend em `VITE_*` |

## Nomes `VITE_*` encontrados (sem valores)

| Nome | Classificação | Observação |
| --- | --- | --- |
| `VITE_API_BASE_URL` | Público de configuração | URL base do backend, embutida no bundle; não é segredo. |
| `VITE_FIREBASE_API_KEY` | Público (Firebase Web) | Chave de API Web do Firebase é identificador público por design; a proteção depende de Security Rules e restrições da chave. |
| `VITE_FIREBASE_APP_ID` | Público (Firebase Web) | Identificador público do app. |
| `VITE_FIREBASE_AUTH_DOMAIN` | Público (Firebase Web) | Domínio público de autenticação. |
| `VITE_FIREBASE_ENV` | Público de configuração | Rótulo de ambiente. |
| `VITE_FIREBASE_FIRESTORE_DATABASE_ID` | Público (Firebase Web) | Identificador do banco Firestore. |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Público (Firebase Web) | Identificador público do remetente. |
| `VITE_FIREBASE_PROJECT_ID` | Público (Firebase Web) | Identificador do projeto. |
| `VITE_FIREBASE_STORAGE_BUCKET` | Público (Firebase Web) | Nome do bucket. |

## Segredos de backend confirmados ausentes de `VITE_*` (apenas nomes)

`DATABASE_URL`, `META_OWNER_DATABASE_URL`, `META_API_KEY`, `META_CRON_SECRET`, `INTEGRATION_TOKEN_KEY`, `GITHUB_INTEGRATION_TOKEN`, `TAVILY_INTEGRATION_API_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_SESSION_SECRET`, `META_OWNER_GOOGLE_SUB`.

## Observações adicionais (nomes apenas)

- `src/` referencia `VITE_GOOGLE_CLIENT_ID` e `VITE_ENABLE_STAGING_DIAGNOSTICS`, mas nenhum dos dois existe no cofre de staging — não há exposição.
- `VITE_GEMINI_API_KEY` não existe no cofre e é proibido pelo `scripts/scan-secrets.mjs`.
- `GITHUB_TOKEN` está no Vault do OpenBot, não no cofre de staging nem em `VITE_*`.

## Riscos residuais e recomendações

1. Qualquer variável prefixada com `VITE_` é embutida no bundle do cliente; nunca usar esse prefixo para segredos de servidor. Manter a regra no CI: `scan-secrets.mjs` já bloqueia `VITE_GEMINI_API_KEY`.
2. Alterações no cofre não reciclam o bundle: mudar um `VITE_*` exige novo build/deploy autorizado do staging.
3. `VITE_FIREBASE_API_KEY` é pública, mas deve continuar restrita por Security Rules (já presentes em `firestore.rules`) e, quando disponível, App Check.
4. Ao adicionar variáveis P6/P7, manter segredos (`GEMINI_API_KEY`, strings de conexão, tokens) sem prefixo `VITE_`; apenas configuração pública pode ir para o cliente.
