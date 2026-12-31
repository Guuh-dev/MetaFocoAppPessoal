# META 3.0 — Acompanhamento automático dos 14 dias de estabilidade

**Status atual:** `NOT_STARTED` — **0/14**. O relógio não foi iniciado.

## Mecanismo

- Estado versionado: `docs/v3/stability-state.json` (`META_STABILITY_TRACKER_V1`).
- Script: `scripts/ops/stability-tracker.mjs` (`npm run staging:stability -- ...`).
- O comando `start` é **fail-closed**: só inicia se **todos** os critérios de entrada estiverem `proven: true` com evidência. Hoje permanecem pendentes:
  - `credentialsRotated` — rotação das credenciais antigas de produção (depende de autorização específica do proprietário);
  - `integrationsDecided` — decisão final sobre integrações opcionais;
  - `physicalA16` — homologação física no Galaxy A16 (`PHYSICAL_HOMOLOGATION_A16.md`).
- O comando `evaluate --day YYYY-MM-DD --evidence <json>` só registra dias **consecutivos** em UTC; qualquer falha em um dos checks diários ou lacuna de data zera a sequência. Ao atingir 14 dias consecutivos, marca `completed=true`.
- Checks diários obrigatórios: `smokeOk`, `healthOk`, `backupVerified`, `fiveXxRateOk`, `securityOk`, `dataLossFree`, `outageOk`, `killSwitchOk`.
- Datas futuras e dias duplicados são recusados; avaliação antes de `start` é recusada.

## Comandos

```bash
# estado atual (seguro; não altera nada)
npm run staging:stability -- status

# exemplo de início (falha enquanto houver critério pendente)
node scripts/ops/stability-tracker.mjs start --evidence /caminho/start-evidence.json

# avaliação diária (somente após o início real)
node scripts/ops/stability-tracker.mjs evaluate --day 2026-12-31 --evidence /caminho/daily-evidence.json
```

Formato do `start-evidence.json`:

```json
{
  "startDate": "YYYY-MM-DD",
  "entryCriteria": {
    "credentialsRotated": { "proven": true, "evidence": "referência sanitizada" },
    "integrationsDecided": { "proven": true, "evidence": "referência sanitizada" },
    "physicalA16": { "proven": true, "evidence": "referência sanitizada" }
  }
}
```

Formato do `daily-evidence.json`:

```json
{
  "smokeOk": true,
  "healthOk": true,
  "backupVerified": true,
  "fiveXxRateOk": true,
  "securityOk": true,
  "dataLossFree": true,
  "outageOk": true,
  "killSwitchOk": true
}
```

## Evidências e limites

- O script foi testado com estado temporário: recusa iniciar com critérios pendentes (`exit 1`) e completa 14/14 somente com 14 dias consecutivos válidos.
- O estado real permanece com `started=false`, `currentStreak=0`; não iniciar artificialmente.
- O workflow diário de staging (`staging-ops.yml`) automatiza smoke e backup; a avaliação dos 14 dias deve usar as evidências reais desses runs/probes e ser registrada pelo proprietário (ou futura automação que leia o estado).
