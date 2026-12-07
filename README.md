# META — Rotina, Disciplina & RPG Pessoal

> **Transforme objetivos reais em semanas executáveis — sem recomeçar do zero e com apoio do assistente Orion.**

[![React](https://img.shields.io/badge/React-19-1B6B52?style=flat-square&logo=react&logoColor=5EEAD4)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-111312?style=flat-square&logo=typescript&logoColor=5EEAD4)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.3-111312?style=flat-square&logo=vite&logoColor=5EEAD4)](https://vite.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4-111312?style=flat-square&logo=tailwindcss&logoColor=5EEAD4)](https://tailwindcss.com/)
[![Motion](https://img.shields.io/badge/Motion-12-111312?style=flat-square&logo=framer&logoColor=5EEAD4)](https://motion.dev/)
[![Gemini API](https://img.shields.io/badge/Gemini%203.6-Orion%20IA-1B6B52?style=flat-square&logo=google-gemini&logoColor=white)](https://ai.google.dev/)
[![Firebase](https://img.shields.io/badge/Firebase-Auth%20%26%20Firestore-111312?style=flat-square&logo=firebase&logoColor=F5C065)](https://firebase.google.com/)
[![WhatsApp](https://img.shields.io/badge/WhatsApp-Baileys%20QR%20%2F%20C%C3%B3digo-111312?style=flat-square&logo=whatsapp&logoColor=5EEAD4)](https://github.com/WhiskeySockets/Baileys)
[![PWA](https://img.shields.io/badge/PWA-Offline--First-1B6B52?style=flat-square&logo=pwa&logoColor=white)](https://web.dev/progressive-web-apps/)
[![Android APK](https://img.shields.io/badge/Android-v2.0.0-1B6B52?style=flat-square&logo=android&logoColor=white)](https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/tag/v2.0.0)

O **META** é um Progressive Web App (*mobile-first*) de produtividade e RPG pessoal criado para resolver o maior gargalo da rotina moderna: planos irreais que quebram no primeiro imprevisto e fazem você abandonar tudo na quarta-feira. Aqui, suas missões só entram nas suas **janelas livres reais**, cada execução gera **XP, moedas e evolução de Rank**, e a IA **Orion** ajusta sua agenda sem culpa quando o dia muda.

---

## Preview Visual

<div align="center">
  <img src="docs/screenshots/meta-profissoes-loop.gif" alt="Animação metamórfica contínua de boas-vindas do META" width="248" />
  <br />
  <sub><em>Transição contínua entre áreas profissionais no Menu de Início do META (60 FPS no app)</em></sub>
</div>

| Boas-vindas Metamórfico | Profissões & Sugestões | Home · Modo Obsidiana |
| :---: | :---: | :---: |
| <img src="docs/screenshots/onboarding-welcome.png" alt="Boas-vindas do META com ilustração animada" width="240" /> | <img src="docs/screenshots/onboarding-professions.png" alt="Etapa de Profissões com 21 áreas e mini-sugestões" width="240" /> | <img src="docs/screenshots/home-dark.png" alt="Painel Home no tema escuro Obsidiana" width="240" /> |

| Home · Modo Sálvia & Creme | Orion IA · Grill-Me & Ferramentas | RPG & Loja de Recompensas |
| :---: | :---: | :---: |
| <img src="docs/screenshots/home-light.png" alt="Painel Home no tema claro Sálvia e Creme" width="240" /> | <img src="docs/screenshots/orion-chat.png" alt="Chat com o Orion e sugestões da profissão" width="240" /> | <img src="docs/screenshots/rpg-shop.png" alt="Sistema de Ranks, Atributos e Loja" width="240" /> |

---

## Versão Android & Download

A versão nativa **META Android v2.0.0** reúne o Orion Core v3, pesquisa técnica mais rápida, ações compostas sincronizadas com Google Calendar, rolagem confiável no mobile e atualizações OTA identificadas por `bundleId`.

- **APK oficial:** [Baixar META-v2.0.0.apk no GitHub Releases](https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/tag/v2.0.0)
- **Versão web/OTA:** `2.0.0` (atualizações nativas e web são versionadas separadamente).
- **Instalação:** baixe o APK em um aparelho Android e permita a instalação para este aplicativo de origem quando solicitado.

Guia de build, assinatura, publicação e OTA: [`docs/ANDROID_2.0.0.md`](docs/ANDROID_2.0.0.md).

---

## A Filosofia Anti-Recomeço do Zero

1. **Planejamento dentro da sua janela real:** Você define exatamente quais dias e horários estão livres (`Janelas Livres`). O app nunca lota sua agenda além do que cabe na sua vida.
2. **Desvios não apagam seu progresso:** Se uma missão atrasou ou o dia fugiu do controle, o alerta em tempo real oferece um ajuste automático via IA em vez de punir sua ofensiva do zero.
3. **Dopamina ligada à execução real:** Cada bloco concluído e hábito marcado evolui seus atributos (`Negócio`, `Estudo`, `Saúde`, `Projetos`) e rende moedas para trocar por **lazer sem culpa** na Loja.

---

## Funcionalidades Principais

### Menu de Início Editorial (6 Etapas) & 21 Profissões
- **Ilustrações vetoriais metamórficas (`WelcomeMorphIllustration`):** Traços orgânicos desenhados ao vivo + constelações em verde-esmeralda que alternam entre mundos profissionais (*Negócios, Software/Código, Produto & Design, Dados & Finanças, Estudo & Pesquisa, Saúde & Operações*) na tela inicial e se adaptam à área escolhida.
- **Seletor com 21 Profissões e 63 Mini-Sugestões:** Copiado e adaptado para o ecossistema META com prompts acionáveis (`Grill-Me`, `Mini Professor`, `Geral`) ou opção de assunto próprio.
- **Recuperação imediata:** Restauração por backup JSON local ou conexão com conta Google antes mesmo de iniciar um novo perfil.

### As 5 Abas do App
| Aba | O que faz |
| :--- | :--- |
| **Home** | Anel semanal animado em SVG, missões do dia e atrasadas, banner discreto da meta de 30 dias, hábitos com *streak*, pílulas rápidas (`+ Missão`, `IA Planejar`, `Foco`, `Loja`) e feedback visual flutuante (`+XP · +moedas`). |
| **Chat (Orion IA)** | Mentor pessoal com 4 modos (**Mentor Geral**, **Grill-Me de Rotina**, **Mini Professor**, **Gestor de Agenda**), memória permanente sincronizada no Firestore, histórico de conversas, barras de pensamento clicáveis e *bottom-sheet* de permissões estilo Claude. |
| **RPG & Loja** | Evolução em **6 Ranks heráldicos** (*Bronze → Prata → Ouro → Platina → Diamante → Mestre*), barras de XP fluidas por atributo, banner de Level-Up/Rank-Up e Loja para resgatar recompensas reais com moedas. |
| **Semana** | Calendário semanal com comparação entre blocos do META, eventos importados do Google Calendar, janelas livres e exportação `.ics` offline para qualquer aplicativo de agenda. |
| **Insights & Domingo** | Painel analítico com constância, distribuição por atributo e fluxo guiado de **Revisão de Domingo** (com lembrete semanal configurável). |

### Ecossistema de Integrações Gratuitas (Zero Custo Inicial)
Todas as integrações rodam em infraestrutura própria sem assinaturas pagas extras:
- **Google Calendar:** Leitura, criação, edição e exclusão com confirmação explícita e suporte às **11 cores oficiais** (`colorId`), além de fallback direto via Google Identity Services (`GIS`).
- **Gmail (`gmail.modify` + `gmail.send`):** Leitura resumida da caixa de entrada e rascunho/envio com autorização em *bottom-sheet*.
- **WhatsApp (`@whiskeysockets/baileys`):** Conexão dupla adaptada para desktop e celular — **Código de pareamento de 8 dígitos** (ideal para conectar usando o próprio celular) ou **QR Code**.
- **Pesquisa Web Estendida:** Busca em tempo real via backend + *drill-down* clicável no modal **Resumo** exibindo os sites e favicons consultados pelo Orion.

### Temas & Motion Design a 60fps
- **Sistema de Temas Dinâmico:** `Automático (Sistema)` (sincroniza em tempo real com `prefers-color-scheme`, adotando o escuro **Obsidiana** `#111312` + `#5EEAD4` como padrão), **Obsidiana**, **Sálvia & Creme** (`#FAF8F5` + `#1B6B52`) e **Terracota** (`#FAF4EC` + `#B84A2C`), com boot *anti-FOUC* antes da montagem do React.
- **Animações leves (`motion/react` v12):** Indicador deslizante na navegação inferior (`layoutId`), traços SVG com `pathLength`, molas táteis em modais e suporte integral a `prefers-reduced-motion`.

---

## Stack Tecnológica & Estrutura de Pastas

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, `motion/react` v12, `lucide-react`
- **Backend / BFF:** Node.js 22, Express 4 (`tsx`), `@google/genai` (Gemini `gemini-3.6-flash` + fallback `gemini-3.5-flash-lite` com cooldown inteligente de `503`), `@whiskeysockets/baileys` + `qrcode`
- **Dados & Cloud:** `localStorage` offline-first + Service Worker (`vite-plugin-pwa`), Firebase Auth & Cloud Firestore
- **Qualidade:** Node test runner (`src/utils/*.test.ts` + `tests/e2e/tier1_contracts.test.ts`) e Playwright Chromium (`tests/e2e/test_tier2_dom.py`)

```text
MetaFocoAppPessoal/
├── docs/screenshots/              # Capturas reais do app (dark, light, onboarding, chat, RPG)
├── public/                        # Ícones SVG/PNG e assets do PWA
├── skills/                        # Documentação operacional para ações do Orion (Calendar & Integrations)
├── src/
│   ├── components/
│   │   ├── WelcomeMorphIllustration.tsx  # Ilustrações vetoriais metamórficas por profissão
│   │   ├── OnboardingFlow.tsx            # Menu de Início em 6 etapas
│   │   ├── ProfessionSelector.tsx        # Dropdown das 21 profissões + 63 mini-sugestões
│   │   ├── HomeView.tsx                  # Dashboard, anel semanal e bursts de XP/moedas
│   │   ├── ChatView.tsx                  # Orion IA, Grill-Me, memória e integrações
│   │   ├── RpgShopView.tsx               # 6 Ranks, atributos e Loja de Recompensas
│   │   ├── WeekView.tsx & InsightsView.tsx
│   │   ├── BottomNav.tsx & MotionPrimitives.tsx
│   │   └── ...modais (Permission, Calendar, WhatsApp, Profile, Focus, AIPlanner)
│   ├── services/                  # Clientes Gemini, Firebase, Google Calendar, Gmail e WhatsApp
│   ├── utils/                     # Motor RPG, catálogo de profissões, temas, ações do Orion e testes
│   ├── types/meta.ts              # Contratos de tipos TypeScript
│   ├── App.tsx & index.css
├── tests/e2e/                     # Suítes E2E Tier 1 (Node) e Tier 2 (Playwright)
├── server.ts                      # Servidor Express + orquestração Gemini & ferramentas do Orion
├── serverIntegrations.ts          # Endpoints gratuitos de Web Search, Gmail e WhatsApp (Baileys)
├── index.html                     # Script síncrono anti-FOUC e fontes editoriais (Fraunces + Plus Jakarta Sans)
└── vite.config.ts                 # Configuração Vite + Workbox PWA
```

---

## Como Rodar Localmente e Publicar

### 1. Pré-requisitos e Instalação
```bash
git clone https://github.com/Guuh-dev/MetaFocoAppPessoal.git
cd MetaFocoAppPessoal

# Recomendado (ou npm install --legacy-peer-deps)
bun install
```

### 2. Configuração do `.env`
Crie um arquivo `.env` a partir do `.env.example`:
```env
GEMINI_API_KEY="sua_chave_do_google_ai_studio"
APP_URL="http://localhost:3000"
```

### 3. Executar em Desenvolvimento ou Produção
```bash
# Modo desenvolvimento (Express + Vite HMR na porta 3000)
npm run dev

# Build de produção + servidor Express estático + PWA
npm run build
NODE_ENV=production npx tsx server.ts
```

### 4. Validação & Testes
```bash
npm run lint                                    # Verificação estrita TypeScript
npx tsx --test src/utils/*.test.ts              # Testes unitários do motor RPG & helpers
npx tsx --test tests/e2e/tier1_contracts.test.ts # 54 contratos de tema, onboarding e IA
PYTHONPATH=. python3 -m unittest tests/e2e/test_tier2_dom.py # 50 testes DOM reais em mobile
```

### 5. Instalação no Celular (PWA) e Deploy
- **PWA no Android / iOS:** Acesse a URL em produção pelo Chrome (Android) ou Safari (iOS) e toque em **"Instalar aplicativo"** / **"Adicionar à Tela de Início"**. O manifest já está configurado com `display: standalone`, fundo escuro `#111312` e cache offline Workbox.
- **Deploy:** Compatível com qualquer runtime Node.js 22 (Cloud Run, Railway, Render) executando `npm run build` seguido de `NODE_ENV=production npx tsx server.ts`, além de suporte a deploy estático + serverless. *(Obs.: a sessão persistente do WhatsApp via Baileys requer disco persistente caso rode fora de servidor local/VM).*

---

## Histórico de Versões (Changelog)

### `v2.0.0` — APK Android nativo e Orion Core v3 (`2026-12-07`)
- **APK nativo para download:** publicação automatizada em GitHub Releases com bundle web de produção sincronizado ao Android, artefato `META-v2.0.0.apk` e release notes consolidadas.
- **Orion Core v3:** decomposição de múltiplas intenções, execução composta com resumo real e proteção contra alegações de ações não aplicadas.
- **Pesquisa técnica mais rápida:** query limpa compartilhada entre busca e trace, curadoria imediata de documentação oficial, limite externo de 1,5 s e cache de 15 minutos.
- **Google Calendar composto:** limpeza diária remove os eventos editáveis anteriores antes de criar a nova agenda; etapas de permissão preservam os controles sem sobreposição de toast.
- **UX mobile e OTA:** rolagem ao fundo em um toque; atualização OTA da mesma versão web via `bundleId`.
- Guia de build e publicação Android: [`docs/ANDROID_2.0.0.md`](docs/ANDROID_2.0.0.md).
- Versões sincronizadas para o APK: `META_APP_VERSION = 2.0.0`, `META_WEB_VERSION = 2.0.0`; [download oficial](https://github.com/Guuh-dev/MetaFocoAppPessoal/releases/tag/v2.0.0).

### `v1.0.0` — Fundação do app Android nativo (`2026-12-04`)
- **App Android Nativo (`app.metafoco.android` · Capacitor 8):** Empacotamento nativo Android (`compileSdk 35`, `targetSdk 35`, `minSdk 24`) com splash escuro `#111312`, `StatusBar` sincronizada aos 4 temas, botão Voltar nativo e deep links `metafoco://home`, `metafoco://focus`, `metafoco://insights` e `app.metafoco.android://auth/callback`.
- **Widget Nativo Android em Kotlin (`MetaWidgetProvider` + `MetaNativePlugin`):** Widget 4x2 redimensionável para a tela inicial do Android exibindo progresso semanal, nível/rank, ofensiva, top 3 missões priorizadas (atrasadas primeiro), indicador de Modo Foco ativo e botão rápido **Iniciar Foco**.
- **Notificações Nativas & Timer de Foco Wall-Clock:** Canais nativos `meta_missions_channel`, `meta_focus_channel` e `meta_weekly_channel` via `@capacitor/local-notifications`, lembrete de **Revisão de Domingo às 18:00**, e timer do Modo Foco baseado em `endAtMs` real imune à suspensão do WebView.
- **Atualizações OTA Self-Hosted (`MetaOtaPlugin` + `otaService.ts`):** Sistema de atualização Over-The-Air gratuito via GitHub Releases (`ota-preview` e `ota-production`) com verificação `SHA-256`, trava anti-path-traversal (`ZipSlip`), validação de `minNativeVersion` e rollback automático anti-crash em loop.
- **Backend Standalone, OAuth Nativo PKCE & Segurança Hardened:** Autenticação opcional por `META_API_KEY` (`X-Meta-Api-Key`), CORS dinâmico para origens Capacitor (`capacitor://localhost`, `https://localhost`), fluxo OAuth Google nativo com PKCE S256 + handoff single-use de 120s, exportação nativa `.ics`/`.json` via `FileProvider` e CI/CD completo com 9 workflows no GitHub Actions.
### `v0.7.0` — Animações 60fps, Ilustrações Metamórficas & README Pro (`2026-12-03`)
- Adicionado componente `WelcomeMorphIllustration` com **6 cenas vetoriais desenhadas ao vivo** representando as áreas de atuação (*Negócios, Código/Engenharia, Produto & Design, Dados & Finanças, Estudo & Pesquisa, Saúde & Operações*), tanto no Boas-Vindas quanto sincronizado em tempo real na etapa de Profissões.
- Aprimoradas as transições entre etapas do onboarding, molas táteis dos modais (`stiffness: 320, damping: 30`), troca de abas a 60fps e respeito integral a `prefers-reduced-motion`.
- Implementadas **micro-animações de dopamina**: anel semanal SVG fluido na `Home`, check com bounce tátil + pílula flutuante (`+XP · +moedas`), barras de XP animadas no RPG, confirmação animada de resgate na Loja, estrela viva do Orion no Chat e banner discreto de **Nível / Rank alcançado**.
- Criada galeria de capturas reais em `docs/screenshots/` e documentação completa em pt-BR.

### `v0.6.0` — Menu de Início em 6 Etapas, Tema do Sistema & 21 Profissões (`2026-12-03` · `1589472`)
- Criado o fluxo editorial **Menu de Início** em 6 etapas (*Boas-vindas, Nome, Profissões, Atributos RPG, Janela Real e Aparência + Meta de 30 dias*).
- Catálogo completo com **21 áreas profissionais** e **63 mini-sugestões acionáveis** integradas ao Orion, plus recuperação por conta Google / JSON.
- Motor de tema `system` sincronizado ao sistema operacional em tempo real, mantendo o tema escuro **Obsidiana** como padrão e script anti-FOUC no `index.html`.
- Card de boas-vindas na `Home` para transformar a meta de 30 dias nas missões da semana em 1 toque.

### `v0.5.0` — Web Search com Fontes, WhatsApp Mobile (Código 8 Dígitos) & Gemini 3.6 (`2026-12-03` · `72f687c`, `e18771b`)
- Pesquisa web estendida no painel **Resumo** do Orion com lista clicável de sites consultados e favicons.
- Login duplo no WhatsApp (`WhatsAppConnectModal`): escolha entre **Código de pareamento de 8 dígitos** (prático para usuários no próprio celular) ou **QR Code**.
- Atualização dos modelos de IA em `server.ts` para `gemini-3.6-flash` (primário) e `gemini-3.5-flash-lite` (fallback) com cooldown automático em erros `503`.

### `v0.4.0` — Integrações Gratuitas: Web Search, Gmail & WhatsApp (`2026-12-03` · `2f6433a`)
- Adicionado `serverIntegrations.ts` com endpoints gratuitos para busca DuckDuckGo, leitura/modificação/envio no Gmail e ponte WhatsApp via Baileys, além de documentação em `skills/integrations/skill.md`.

### `v0.3.0` — Google Calendar CRUD Completo, 11 Cores & GIS OAuth (`2026-12-03` · `8214b3b`, `d503553`)
- Suporte completo do Orion para criar, editar, colorir (`colorId` de 1 a 11) e excluir eventos no Google Calendar mediante permissão explícita.
- Adicionado fallback automático com Google Identity Services (`GIS`) para resolver erros de login em iframe (`auth/internal-error`).

### `v0.2.0` — UX Estilo Claude para Ferramentas & Permissões do Orion (`2026-12-03` · `88d11d6`, `b02c83d`, `4e1ae02`)
- Barra de atividade viva (`OrionTraceBar`), mini-cards inline de ação abaixo do trace e modal de permissões redesenhado como *bottom-sheet* rolável (`max-h-[75dvh]`).
- Remoção de desfoque (`backdrop-blur`) em overlays para visual limpo e padronização dos rótulos de tema escuro.

### `v0.1.0` — Fundação META (`2026-12-02` · `5781f4f`, `9480795`)
- Estrutura base das 5 abas (`Home`, `Chat`, `RPG`, `Semana`, `Insights`), motor de XP/moedas e 6 Ranks, Modo Foco com registro de distrações, Revisão de Domingo, exportação `.ics`, backup JSON e suporte offline-first via PWA.
