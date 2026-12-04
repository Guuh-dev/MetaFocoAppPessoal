# META — Android 1.0.0

## Estrutura

- Capacitor 8
- Android/Kotlin mínimo
- Deep links `metafoco://` e `app.metafoco.android://`
- Status bar, splash screen e lifecycle nativo
- Build de debug via Gradle

## Desenvolvimento

```bash
npm install
npm run verify:baseline
npm run android:sync
npm run android:open
```

## Build

```bash
npm run android:build:debug
```

Este documento cobre apenas a etapa inicial 0-3. Widgets, notificações locais, OTA e publicação serão implementados nas próximas etapas.
