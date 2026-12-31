# META 3.0 — Orion Local-First (provider-agnostic adapter)

## Status

- **Staging:** `ORION_ENABLED=false`; Orion continua desligado. Nenhum modelo foi baixado/instalado e nenhum serviço externo foi ativado.
- **Adapter preparado:** `server/orion/localProvider.ts` implementa `LocalOpenAICompatibleLLMDriver` sobre `/v1/chat/completions` (OpenAI-compatible), compatível com Ollama, llama.cpp server, LM Studio ou servidor privado equivalente.
- **Segurança:** o driver só aceita endpoint loopback ou rede privada (`127.0.0.0/8`, `localhost`, `::1`, `10/8`, `172.16/12`, `192.168/16`, IPv6 ULA); rejeita URLs públicas e URLs com credenciais embutidas. A chave local é opcional e nunca aparece em logs. Prompts/respostas não são persistidos pelo driver.
- **Testes:** `tests/security/orionLocalProvider.test.ts` (3/3) cobre validação de endpoint, conversão de ferramentas Gemini → JSON Schema OpenAI, chamadas de ferramenta, síntese sem ferramentas, bloqueio de ferramenta desconhecida e `ORION_ENABLED=false` prevalecendo mesmo com `ORION_PROVIDER=local`.

## Avaliação para GTX 1650 (4 GB VRAM) + Ryzen 5 3600 + 8 GB RAM

Capacidade prática: apenas modelos pequenos quantizados (3B–4B, `Q4_K_M`) com contexto curto (~4k tokens) e offload parcial se necessário. Modelos 7B–8B em Q4 têm ~4,5–5 GB só de pesos, não cabem nos 4 GB de VRAM e tendem a transbordar para a RAM de 8 GB, ficando lentos ou falhando por memória.

| Modelo candidato | Pegada aproximada (Q4) | Compatibilidade estimada | Observação |
|---|---|---|---|
| **Llama 3.2 3B Instruct** | ~2,0 GB pesos | **Boa** — cabe com folga relativa em 4 GB VRAM; RAM 8 GB suficiente | Primeiro candidato para teste de ferramentas em contexto curto |
| **Qwen3 4B** | ~2,5–3,0 GB | **Limite** — cabe com contexto curto; pouca margem para KV cache | Bom multilíngue; validar aderência a JSON/tool calling |
| **Gemma 3 4B** | ~2,5–3,3 GB | **Limite** — pode encostar no limite de VRAM | Testar com contexto ≤4k; confirmar suporte a tools no runtime escolhido |
| **Llama 3.2 1B / Qwen3 1.7B / Gemma 3 1B** | ~0,8–1,3 GB | **Confortável** | Raciocínio/tool calling mais fracos; usar só como classificador/resumo/fallback |
| **Llama 3.1 8B / Qwen3 8B / Mistral 7B** | ~4,5–5,5 GB | **Não recomendado** | Excede VRAM; transborda para RAM de 8 GB, lento/instável |

**Conclusão:** há capacidade para **testes pequenos**, não para um modelo 7B–8B confortável. Como não há modelo instalado nem avaliação real de qualidade/latência/tool calling neste host, **Orion permanece desligado**.

## Configuração preparada (não ativar agora)

```
ORION_PROVIDER=local
ORION_LOCAL_BASE_URL=http://127.0.0.1:11434/v1
ORION_LOCAL_MODEL=llama3.2:3b
ORION_LOCAL_MAX_TOKENS=1024
ORION_LOCAL_TIMEOUT_MS=60000
# ORION_ENABLED=true somente depois de instalar/avaliar o modelo e autorizar a ativação
```

O runtime atual ainda precisa concluir o wiring das rotas `/api/ai/plan`, `/api/ai/chat` e `/api/ai/weekly-diagnostic` para usar o driver local (hoje o gate legado é `GEMINI_API_KEY`). O adapter já pode ser injetado em `runOrionAgentLoop({ driver })`; a ativação em staging exige essa integração, atualização do health/preflight e evidência de avaliação local.

## Procedimento futuro de avaliação (não executado)

1. Em máquina com GTX 1650, instalar runtime local gratuito (ex.: Ollama) e baixar **um** modelo 3B–4B quantizado (`llama3.2:3b` é o mais seguro para 4 GB VRAM).
2. Fixar contexto curto (4k) e confirmar que o servidor escuta apenas em `127.0.0.1`.
3. Medir: latência de primeira resposta, tokens/s, RAM/VRAM, taxa de JSON válido e acerto de tool calling em prompts sintéticos do META.
4. Só com resultado aprovado, conectar o driver nas rotas, atualizar preflight e ativar Orion em staging; qualquer falha mantém `ORION_ENABLED=false`.
