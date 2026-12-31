# Galaxy A16 — Homologação física (somente o que o emulador não comprova)

Use dados sintéticos e o APK QA `app.metafoco.android.v3debug`. Não publicar OTA/Release e não tocar em `app.metafoco.android`.

- [ ] **Biometria + Android Keystore reais:** ativar bloqueio biométrico, matar o app, reabrir e confirmar exigência de biometria; validar chave no Keystore e recuperação/desativação.
- [ ] **Notificações reais:** conceder `POST_NOTIFICATIONS`, minimizar o app, receber notificação local/FCM e abrir pelo toque; validar canal e deep link.
- [ ] **Haptics:** confirmar vibração/feedback tátil em ações e conclusão de missão/hábito (não verificável no emulador).
- [ ] **Deep links:** abrir `metafoco://` e `app.metafoco.android://auth/callback` a partir de estado fechado/background e confirmar roteamento.
- [ ] **Health Connect:** conceder permissões granulares, importar 7 dias sintéticos, repetir e confirmar idempotência (sem duplicar), excluir e revogar consentimento.
- [ ] **Performance real:** cold start, uso de memória, FPS em rolagem/animações, consumo de bateria e comportamento em rede fraca/offline→online.
- [ ] **OAuth/WebView reais:** login Google no dispositivo e retorno ao app, cookie/Keystore e logout sem vazamento de token.
- [ ] **OTA local assinada (canal preview):** gerar bundle preview, testar upgrade, adulterar 1 byte e confirmar rejeição, testar rollback assinado; **não publicar**.
- [ ] **Status bar Android 16:** confirmar ausência da faixa clara nos 5 temas (o bug foi observado apenas no emulador API 34).

Registrar data, aparelho, build/commit QA e evidências sanitizadas (sem credenciais ou dados pessoais). Concluir todos os itens antes de considerar o critério físico atendido no rastreador de 14 dias.
