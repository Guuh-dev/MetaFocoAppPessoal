# Modo legado `api_key`: limites e validação

`META_AUTH_MODE=api_key` é um modo de compatibilidade para um único operador (servidor para servidor e clientes legados). Ele **não** é autenticação multiusuário e **não** substitui `owner_session`.

## Comportamento atual

- `META_API_KEY` (ou `Authorization: Bearer`, `x-meta-api-key`, `x-api-key`) é um segredo estático compartilhado. Quem possui a chave recebe acesso de operador às rotas protegidas.
- Sem uma sessão de proprietário, `resolveAuthenticatedAccountId` aceita o `accountId` informado em query/body e usa `owner` como padrão. Isso significa que **qualquer portador da chave pode escolher o identificador de conta**.
- Com `owner_session` válida, o `accountId` vem do `sub` do proprietário; tentativa de sobrescrever por query/body é rejeitada com `403`.
- Em produção/staging, `META_AUTH_MODE=owner_session` mal configurado falha fechado e nunca cai para `api_key`. Em produção sem `META_API_KEY` e sem `owner_session`, as rotas privadas falham fechado.
- `META_CRON_SECRET` é uma credencial separada de menor privilégio, aceita apenas em `POST /api/automations/tick`.

## Limitações explícitas

1. **Isolamento por conta não existe no modo `api_key`.** A chave é única para o operador; `accountId` é uma seleção declarada pelo cliente, não uma identidade autenticada.
2. **Não usar em cenário multiusuário, multi-inquilino ou com usuários não confiáveis.** O modo aprovado para staging é `owner_session`.
3. **Revogação é por rotação da chave.** Não há sessão por dispositivo nem expiração individual; a rotação precisa ser coordenada com os clientes.
4. **A chave não deve ir para o navegador em novos fluxos.** O Frontend deve usar `owner_session` com cookie `HttpOnly`; a chave estática permanece para clientes legados e integrações server-to-server.
5. **Rate limit de login é local por processo.** O limite de `owner_session` é proteção local, não distribuída; staging com múltiplas instâncias exige limite no edge.

## Evidências e testes

- `tests/security/p0p3Hardening.test.ts`: `META_CRON_SECRET` não autoriza rotas administrativas e o modo `api_key` só aceita a chave configurada.
- `tests/security/ownerSessionHttp.test.ts`: `owner_session` rejeita override de conta e configuração incompleta não cai para `api_key`.
- `tests/security/apiAuthFailClosed.test.ts`: produção sem chave bloqueia rotas privadas; desenvolvimento local mantém o modo aberto explicitamente.
- `tests/security/legacyApiKeyMode.test.ts`: documenta o comportamento do resolvedor de conta sem sessão e o rejeita quando há sessão de proprietário.

Nenhuma dessas limitações é considerada resolvida no modo legado; a decisão é manter `owner_session` como padrão de staging/produção e usar `api_key` apenas como compatibilidade controlada.
