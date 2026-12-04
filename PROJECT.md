# META — Baseline e execução da versão 1.0.0

## Estado recuperado

Esta versão restaura o ponto de partida do projeto META a partir do branch `feat/native-android-v1` e preserva integralmente o trabalho anterior.

- Branch principal: `main`
- Commit do baseline: `52623ee2d8247b57e28d58cd1f2eaf7a` (referência de planejamento registrada no repositório)
- Branch de implementação: `feat/native-android-v1`
- Versão declarada: `1.0.0`
- Stack principal: React 19, TypeScript, Vite, Express, Firebase, Gemini e PWA
- Plataforma de destino desta sequência: Android com Capacitor 8 e Kotlin

## Funcionalidades já existentes

- Aplicação mobile-first com cinco áreas principais: Home, Orion, RPG/Loja, Semana e Insights.
- Persistência local, backup, temas, motor RPG, misses, hábitos e revisões.
- Integração web com Firebase Auth, Firestore, Google Calendar, Gmail e WhatsApp.
- Backend Express com Gemini estruturado, busca web e autenticação opcional da API.
- PWA com manifest, service worker e suporte offline-first.
- Regras Firestore para memórias e conversas privadas do Orion.

## Evidências desta etapa

A etapa inicial consolida o esqueleto necessário para reproduzir o aplicativo Android sem remover ou sobrescrever o PWA existente:

1. Configuração do Capacitor 8 para Android.
2. Projeto Gradle/Android mínimo em Kotlin.
3. Integração inicial de lifecycle, status bar, splash, botão voltar e deep links.
4. Script de verificação do baseline.

## Limites desta entrega

Esta entrega não afirma que widgets, notificações locais, OTA, assinatura de APK ou workflows de release estão concluídos. Esses itens começam nas etapas seguintes.

## Próximo passo aprovado

Depois da aprovação desta etapa, continuar com widgets nativos, notificações locais e OTA; depois finalizar CI/CD e lançamento.
