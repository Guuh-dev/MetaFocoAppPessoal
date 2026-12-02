# Prompt de Auditoria Geral + PWA Instalável no Celular (Google AI Studio)

> **Como usar:** No mesmo projeto do **META** no **Google AI Studio (Build)**, cole todo o texto abaixo a partir de `=== INÍCIO DO PROMPT ===`. Depois que ele terminar e corrigir tudo, clique em **Publish / Update** e abra o link no **Chrome do celular** para instalar como app.

---

=== INÍCIO DO PROMPT ===

Faça agora uma **auditoria técnica completa de ponta a ponta (QA + correção de bugs + acabamento mobile PWA)** em todo o código deste aplicativo **META**. Não apenas liste problemas: **inspecione todos os arquivos, corrija tudo o que encontrar e, ao final, me entregue um relatório objetivo do que foi testado e corrigido.**

## 1. AUDITORIA FUNCIONAL COMPLETA (TESTE TUDO)

Revise cada tela, estado, botão, formulário e regra de negócio:

- **Aba Home:**
  - Verifique se a saudação muda conforme o horário local (`America/Sao_Paulo`) e se a data exibida é sempre a data real atual em português.
  - Verifique o cálculo do anel de progresso semanal (`% na semana`), contagem de `atrasadas`, `restantes` e saldo de `moedas`.
  - Teste criar missão (`+ Missão`), concluir missão (check), desfazer conclusão (descontando XP/moedas corretamente sem bugar nível negativo), editar, reagendar para outro dia e excluir.
  - Confirme que **atrasos nunca zeram XP, nível ou histórico** e que missões de dias anteriores ganham automaticamente a tag `"Xd atrasada"`.
- **Aba RPG & Loja:**
  - Valide a matemática de **XP global**, **XP por atributo**, subida de **Nível** (inclusive quando um ganho de XP ultrapassa mais de um nível de uma vez) e atualização de **Rank**.
  - Teste criar, editar e excluir atributos e recompensas da loja.
  - Teste resgatar recompensas: desconta moedas corretamente, bloqueia resgate sem saldo suficiente e grava no histórico de resgates.
- **Aba Semana / Calendário:**
  - Teste a alternância `Semana` / `Mês`, todos os chips de filtro (`Só atrasadas`, `Todos` e filtros por atributo), seleção de dias, exibição das janelas livres do dia e ação rápida `Mover para hoje`.
  - Garanta que não haja bugs de fuso horário (off-by-one day ao converter `YYYY-MM-DD` com `new Date()` em UTC vs. horário local do Brasil).
- **Aba Insights:**
  - Confirme que os gráficos (card de XP do mês, barras de constância semanal e rosca de XP por atributo) refletem **dados reais dinâmicos** do estado do app (atualizam ao concluir uma missão) e não números estáticos congelados.
  - Teste salvar, visualizar e editar entradas da **Revisão de Domingo**.
- **Perfil, Configurações e Persistência:**
  - Teste trocar nome, editar janelas livres da semana, alternar entre os 3 temas (**Sálvia & Creme**, **Obsidiana & Esmeralda**, **Terracota & Areia**) e recarregar a página para confirmar persistência total no `localStorage`.
  - Teste **Exportar Backup JSON**, **Importar Backup JSON** (com validação para não corromper o estado se o arquivo for inválido) e **Começar do zero**.
  - Confirme que **zero botões estão mortos**, **zero textos ficaram em inglês** e **zero erros ou warnings críticos** aparecem no console.

## 2. AUDITORIA DA INTEGRAÇÃO COM GOOGLE CALENDAR

Revise a integração do Google Calendar para garantir que ela funcione de verdade no celular sem quebrar nem travar o app:

- **Fluxo principal (OAuth / Google Calendar API, se implementado):**
  - Verifique o tratamento completo de autenticação, expiração de token, escopo mínimo necessário (`calendar.events`), fuso horário `America/Sao_Paulo`, prevenção de eventos duplicados ao sincronizar novamente (salvando `googleEventId` em cada missão) e mensagens claras em português caso o `Client ID` não esteja configurado no ambiente.
- **Modo garantido sem fricção (fallback sempre funcional no celular):**
  - Além da sincronização via API (se configurada), garanta que **toda missão e a semana inteira** tenham opções 100% funcionais sem precisar de servidor ou credenciais extras:
    1. Botão **"Abrir no Google Agenda"** em cada missão (usando deep link oficial `https://calendar.google.com/calendar/render?action=TEMPLATE...` com título, data, horário e descrição preenchidos — abre direto no app Google Agenda no Android).
    2. Botão **"Exportar semana (.ics)"** na aba Semana (gera arquivo `.ics` válido com todas as missões da semana para importar em 1 toque no Google Agenda ou calendário do celular).
- Confirme que falhas de rede ou falta de login no Google Calendar **nunca quebram a aba Semana** nem impedem o uso offline do app.

## 3. AUDITORIA DA INTEGRAÇÃO COM A GEMINI API (PLANEJADOR IA)

- Teste todos os modos do Planejador IA (*Montar semana*, *Replanejar atrasadas* e *Semana Mínima*).
- Valide que o retorno usa **JSON estruturado**, que datas geradas correspondem aos próximos dias reais da semana atual no fuso local, que os atributos retornados batem com os atributos cadastrados no app e que o usuário sempre vê a **tela de revisão com checkboxes** antes de aplicar.
- Garanta tratamento de loading, timeout e erro amigável em português caso a API falhe ou atinja limite de cota.

## 4. TRANSFORMAR EM PWA REAL PARA INSTALAR NO CELULAR

Prepare o app para funcionar com sensação de **aplicativo nativo em tela cheia** no Android e iOS:

- **`manifest.json` completo e linkado no `index.html`:**
  - `name: "META — Sistema Pessoal"`, `short_name: "META"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `orientation: "portrait"`.
  - `background_color` e `theme_color` alinhados ao tema padrão (`#FAF8F5` / `#1B6B52`), atualizando a meta tag `<meta name="theme-color">` dinamicamente ao trocar de tema.
  - Ícones reais válidos (`192x192` e `512x512`, `purpose: "any maskable"`) com visual minimalista da marca META (esmeralda + creme) para aparecer bonito na tela inicial do celular.
- **Service Worker (`sw.js`) registrado corretamente:**
  - Cache básico do shell estático para habilitar o prompt nativo de instalação (**"Instalar app"**) no Chrome do Android e abertura rápida no celular.
  - **Regra crítica:** nunca cachear requisições externas de API (Gemini API, Google Calendar API, OAuth) — usar estratégia *network-only* para APIs e *network-first* para navegação.
- **Acabamento Mobile-First real (360px a 430px):**
  - Meta tags mobile: `viewport-fit=cover`, `apple-mobile-web-app-capable="yes"`, `apple-mobile-web-app-status-bar-style="default"`.
  - Respeitar `env(safe-area-inset-top)` e `env(safe-area-inset-bottom)` na barra inferior fixa e nos modais.
  - Eliminar qualquer rolagem horizontal indesejada (`overflow-x: hidden`), garantir toque confortável (mínimo `44px` em botões/checks) e evitar que o teclado virtual do celular esconda os campos de input nos modais.
- **Botão "Instalar no celular" nas Configurações:**
  - Capture o evento `beforeinstallprompt` no Chrome Android para exibir um botão discreto **"Instalar como app no celular"** dentro do modal de Perfil/Configurações (quando ainda não estiver instalado em modo `standalone`).
  - Caso o navegador não dispare o evento automaticamente (ex.: Safari no iOS ou já suportado via menu), mostre uma dica limpa de 2 passos ensinando a tocar em *"Adicionar à tela inicial"*.

## 5. RELATÓRIO FINAL DA AUDITORIA

Ao concluir todas as correções, me responda com um resumo curto e organizado contendo:
1. O que foi testado e corrigido em cada aba.
2. Status da integração com Google Calendar e Gemini API (e qualquer passo manual opcional, se existir).
3. Confirmação dos arquivos PWA (`manifest.json`, ícones, `sw.js`) e o passo a passo de 3 linhas para eu publicar e instalar no meu celular agora.

=== FIM DO PROMPT ===
