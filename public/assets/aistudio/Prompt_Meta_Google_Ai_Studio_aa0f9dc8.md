# Prompt Mestre — App Pessoal META (Google AI Studio · Build Mode)

> **Como usar:** No **Google AI Studio**, abra a aba **Build**, anexe as **2 imagens de referência** do visual (LifeDesk) no campo de prompt e cole todo o texto abaixo a partir da linha `=== INÍCIO DO PROMPT ===`.

---

=== INÍCIO DO PROMPT ===

Crie um aplicativo web mobile-first completo (PWA instalável no celular), 100% em **Português do Brasil (pt-BR)**, chamado **META** — um sistema pessoal de execução semanal gamificada com IA integrada via Gemini API.

## 1. REGRA VISUAL MÁXIMA (FIDELIDADE ÀS IMAGENS DE REFERÊNCIA)

As imagens anexadas são a **referência visual obrigatória** deste app. Reproduza com máxima fidelidade a estética editorial calma, limpa, espaçada e nível Play Store dessas fotos:

- **Proporção e layout mobile-first:** Container centralizado com `max-width: 430px` (ocupa 100% da largura no celular e aparece como app mobile elegante no desktop), com `padding` generoso (`20px` horizontal), muito respiro entre seções e zero poluição visual.
- **Tipografia editorial (Google Fonts):**
  - **Títulos principais e saudações** (`Bom dia.`, `RPG & Loja`, `Semana`, `Insights`): fonte serifada elegante **`Fraunces`** (ou `Newsreader`), peso `600`/`700`, `letter-spacing: -0.02em`.
  - **Interface, textos, números, pílulas e menus:** fonte sans-serif geométrica limpa **`Plus Jakarta Sans`** (pesos `400`, `500`, `600`, `700`) com `font-variant-numeric: tabular-nums` em todos os números.
- **Paleta padrão obrigatória (Tema 1: Sálvia & Creme — idêntico às fotos):**
  - Fundo geral da tela: `#FAF8F5` (off-white quente / creme)
  - Superfície dos cards de lista e gráficos: `#F4F1EB` ou `#FFFFFF` com borda quase invisível `1px solid rgba(28, 25, 23, 0.05)` e sombra ultrassuave
  - Card Hero principal (Home e Insights): `#D5EFE4` (verde-menta pastel)
  - Cor de acento principal (anel de progresso, dia selecionado no calendário, links e botões ativos): `#1B6B52` (verde-esmeralda profundo)
  - Texto principal: `#1C1917` | Texto secundário: `#6B655E` | Texto apagado: `#9B948B`
  - Pastéis suaves para badges de ícones, pílulas e status:
    - Lavanda (Negócio / `+ Missão`): fundo `#E6E2FA`, ícone `#5B4FCF`
    - Âmbar (Estudo / Moedas / Loja): fundo `#FBE8C8`, ícone `#B87314`
    - Sálvia (Saúde / IA Planejar): fundo `#DCEEE3`, ícone `#1B6B52`
    - Rosa suave (Projetos / Tag de atraso): fundo `#F9D8DC`, texto/ícone `#A83242`
    - Azul-ardósia (neutro/extra): fundo `#DDEAF4`, ícone `#2B648A`
- **Geometria e componentes:**
  - `border-radius: 24px` no card Hero; `20px` nos cards de missões, atributos e gráficos; `14px` nos quadrados de ícone; `9999px` em todas as pílulas, chips e toggles.
  - Ícones minimalistas de traço fino (`lucide-react`, `strokeWidth={1.8}`).
  - **Barra de navegação inferior fixa (`Bottom Nav`)** idêntica à foto: fundo combinando com a tela, 4 abas (`Home`, `RPG & Loja`, `Semana`, `Insights`), aba ativa destacada com pílula verde-menta suave atrás do ícone e label em esmeralda escuro, respeitando `env(safe-area-inset-bottom)`.
- **Seletor de Temas (dentro do Perfil/Configurações, mantendo Sálvia & Creme como padrão):**
  - **Sálvia & Creme** (padrão, idêntico às imagens de referência).
  - **Obsidiana & Esmeralda (Dark Mode):** fundo `#111312`, cards `#1B1F1D` com borda `#282E2B`, card Hero `#162E25`, acento luminoso `#5EEAD4`, texto `#F5F3EE`.
  - **Terracota & Areia (Editorial Quente):** fundo `#FAF4EC`, cards `#FFFDF9`, card Hero `#F5DDD0`, acento `#B84A2C`, texto `#2A1E1A`.

---

## 2. FILOSOFIA E REGRAS DO SISTEMA META

O app deve implementar fielmente a mecânica do sistema META:

1. **Missões do tamanho do seu dia:** Objetivos grandes são quebrados em tarefas concretas de **15 a 60 minutos**, encaixadas apenas nas **janelas livres reais** que o usuário definiu para a semana (ex.: Terça 19h–21h, Quinta 19h–21h, Sábado 09h–12h).
2. **Gamificação RPG que cria constância:**
   - Cada missão concluída concede **XP** (somado ao XP global e ao XP do atributo daquela missão) e **Moedas**.
   - **Fórmula de nível:** `XP necessário para próximo nível = nívelAtual * 150` (tanto para nível global quanto para cada atributo).
   - **Sistema de Ranks** baseado no nível global: Bronze (Nv. 1–4), Prata (Nv. 5–9), Ouro (Nv. 10–14), Platina (Nv. 15–19), Diamante (Nv. 20–29), Mestre (Nv. 30+).
   - **Loja de Recompensas:** As moedas servem para o usuário "comprar" seus lazeres sem culpa (ex.: partidas rankeadas, episódio de série, pedir um lanche). Ao resgatar, desconta moedas e registra no histórico de resgates.
3. **Progresso salvo (anti-recomeço do zero):**
   - Se o usuário sumir ou falhar em um dia, **NUNCA zere XP, nível ou atributos**.
   - Missões não feitas de dias anteriores ficam marcadas com a tag rosa pastel `"1d atrasada"`, `"3d atrasada"`, etc., e aparecem no topo para serem concluídas agora, movidas para outra janela livre ou replanejadas pela IA.

---

## 3. ESTRUTURA DAS 4 ABAS (TELA POR TELA)

### Aba 1: Home (idêntica à tela Home da referência)
- **Topo:**
  - Eyebrow em caixa alta pequena com a data real atual (ex.: `QUARTA, 2 DEZEMBRO`).
  - Saudação grande em fonte serifada dinâmica conforme o horário (`Bom dia, [Nome].` / `Boa tarde.` / `Boa noite.`).
  - No canto superior direito, botão circular verde-menta com o nível (`Nv. 7`) que abre o modal de **Perfil, Janelas Livres, Temas e Backup**.
- **Card Hero verde-menta (`#D5EFE4`):**
  - À esquerda: **anel de progresso circular SVG animado** com porcentagem de missões concluídas na semana atual (ex.: `72%` grande + `na semana` abaixo).
  - À direita: 3 linhas limpas com barrinha vertical colorida à esquerda de cada uma:
    1. `[X] atrasadas` (barra rosa/vermelho)
    2. `[X] restantes` (barra verde)
    3. `[X] moedas` (barra âmbar)
- **Linha de pílulas de ação rápida (horizontal):**
  - `+ Missão` (lavanda) → abre modal limpo para criar nova missão (título, atributo, dia, horário opcional, duração, dificuldade P/M/G que define XP e moedas automaticamente).
  - `IA Planejar` (menta) → abre o Planejador com IA (Gemini).
  - `Loja` (âmbar) → navega direto para a seção Loja na aba RPG & Loja.
- **Seção "Hoje & Atrasadas":**
  - Cabeçalho `Hoje` à esquerda e link `Semana >` em verde-esmeralda à direita.
  - Cards empilhados e arredondados com: ícone quadrado arredondado pastel do atributo à esquerda, título em negrito, subtítulo `+40 XP · +25 moedas · 30 min`, pílula rosa `"Xd atrasada"` (quando aplicável) e botão circular de **check** à direita.
  - Ao tocar no check: animação sutil de confirmação, toast discreto `"+40 XP · +25 moedas"`, atualização imediata do anel de progresso e movimentação da missão para a seção colapsável **"Concluídas hoje"** abaixo.
  - Ao tocar no card da missão: abre bottom-sheet para editar, reagendar para amanhã/outro dia ou excluir.

### Aba 2: RPG & Loja (idêntica à tela Library da referência)
- **Topo:** Título serifado `RPG & Loja` à esquerda + pílula âmbar com saldo atual (`340 moedas`) à direita.
- **Subcard compacto de Status Geral:** Nível global, Rank atual (ex.: `Rank Prata`), barra de XP para o próximo nível e total de missões concluídas na vida.
- **Seção "Seus Atributos"** (com botão `+ Atributo` discreto):
  - Cards limpos exatamente no estilo da lista *Library* da foto: ícone pastel arredondado à esquerda, nome do atributo, texto `Nv. 6 · 420/500 XP`, barra de progresso fina colorida e `Nv. 6 >` à direita.
  - Atributos iniciais editáveis: **Negócio** (lavanda), **Estudo** (âmbar), **Saúde** (sálvia), **Projetos** (rosa).
- **Seção "Loja de Recompensas"** (com botão `+ Recompensa` discreto):
  - Cards limpos com título da recompensa, subtítulo curto (ex.: `Lazer liberado`), e botão pílula esmeralda à direita com o preço (`120 moedas`).
  - Se não houver moedas suficientes, o botão fica suavemente desabilitado mostrando quanto falta.
  - Seção expansível discreta abaixo com **"Últimos resgates"** (data e recompensa resgatada).

### Aba 3: Semana (idêntica à tela Calendar da referência)
- **Topo:** Título serifado `Semana` à esquerda + botão de ícone de relógio/configuração à direita para editar as **Janelas Livres da Semana** (ex.: marcar dias e horários disponíveis).
- **Controles:**
  - Segmented control arredondado: `Semana` | `Mês`.
  - Chips horizontais de filtro: `Só atrasadas`, `Todos` + chips de cada atributo.
- **Calendário Minimalista:**
  - Na visão **Mês**: grade mensal limpa (Seg a Dom) com pontinhos coloridos abaixo dos dias que têm missões e o dia selecionado destacado em círculo preenchido verde-esmeralda (`#1B6B52`).
  - Na visão **Semana**: faixa de 7 dias da semana com indicador de carga/progresso por dia.
- **Lista do Dia Selecionado:**
  - Cabeçalho mostrando o dia e a janela livre configurada (ex.: `Hoje · Janela 19h–21h`).
  - Cards compactos das missões daquele dia com horário, título, badge `+50 XP`, check rápido e opção de mover para outro dia.
  - Se houver missões atrasadas de dias anteriores, mostrar bloco discreto `Atrasadas (X)` abaixo com botão rápido `Mover para hoje`.
- **Botão destaque acima da barra inferior:**
  - Banner/botão largo arredondado em verde-menta suave com ícone de brilho: **`Replanejar semana com IA`**.

### Aba 4: Insights (idêntica à tela Insights da referência)
- **Topo:** Título serifado `Insights`.
- **Card Resumo verde-menta (`#D5EFE4`):**
  - Label `XP no mês`, número grande em destaque (ex.: `1.840 XP`) e subtítulo com total de missões concluídas e taxa de constância.
- **Card "Constância semanal":**
  - Subtítulo com a média semanal (`Média 460 XP / semana`).
  - Gráfico de barras verticais arredondadas minimalista (últimas 8 semanas `S1` a `S8`), barras passadas em verde-sálvia acinzentado suave e semanas de destaque/atual em verde-esmeralda.
- **Card "XP por atributo":**
  - Gráfico de rosca (donut chart) limpo à esquerda com total no centro (`1.8k total`) e legenda alinhada à direita com pontinho colorido, nome do atributo e XP acumulado.
- **Card "Revisão de Domingo" (do método do vídeo):**
  - Pequeno diário semanal de números e notas rápidas (ex.: conversas feitas, entregas/vendas, o que funcionou e o que atrapalhou), lembrando que **"zero anotado ainda é dado"**. Salva no histórico semanal.

---

## 4. INTEGRAÇÃO COM IA (GEMINI API — GOOGLE AI STUDIO)

Implemente a integração real usando o SDK `@google/genai` (usando a chave de API do ambiente do AI Studio) em um modal limpo (**Planejador IA**) com **3 modos rápidos**:

1. **Montar semana a partir de um objetivo:**
   - O usuário digita o objetivo (ex.: *"Quero criar um serviço paralelo sem largar meu emprego"* ou *"Estudar inglês e programação"*) e o app envia automaticamente as **janelas livres configuradas** e os **atributos existentes** no contexto.
   - A IA gera missões pequenas (15–60 min), concretas e acionáveis (nunca genéricas como "estudar inglês", e sim "Fazer 30 min de listening + anotar 10 frases"), já distribuídas nos dias das janelas livres.
2. **A semana desandou (Replanejar atrasadas):**
   - O app envia automaticamente todas as missões atrasadas + janelas livres restantes da semana.
   - A IA redistribui sem culpa, remove excessos e sugere uma **"versão mínima útil"** para hoje caso o usuário marque que está cansado ou com pouco tempo.
3. **Semana Mínima de Negócio (método do vídeo):**
   - Gera o tripé semanal prático: (a) 1 conversa real com potencial cliente estilo *The Mom Test* (perguntas sobre o passado, não elogios), (b) 1 ação colocando o produto/serviço no mundo, (c) 1 revisão de números no domingo (incluindo conta simples dos **2 Baldes**: custo fixo de existir vs. margem por venda).

**Regra técnica obrigatória da IA:**
- Use **Structured Outputs (`responseSchema` em JSON)** para retornar sempre uma lista estruturada:
  ```json
  {
    "resumo": "Explicação curta e direta do plano sugerido em 1-2 frases.",
    "missoes": [
      {
        "titulo": "Ação concreta de 30 min",
        "atributo": "Negócio",
        "data": "YYYY-MM-DD",
        "horario": "19:30",
        "duracaoMin": 30,
        "xp": 40,
        "moedas": 25
      }
    ]
  }
  ```
- **Revisão antes de aplicar:** Nunca sobrescreva a agenda automaticamente. Exiba as missões geradas em cards limpos com checkboxes marcados por padrão para o usuário revisar, desmarcar o que não quiser e clicar em **"Aplicar na semana"**.
- Se a API estiver temporariamente indisponível ou sem chave configurada, exiba um aviso amigável em português explicando como ativar sem quebrar nenhuma tela do app.

---

## 5. PERSISTÊNCIA, DADOS INICIAIS E PWA

- **Persistência:** Salve todo o estado do app no `localStorage` (perfil, tema ativo, atributos, missões, loja, histórico de resgates, janelas livres e revisões de domingo).
- **Dados iniciais realistas:** Carregue um conjunto inicial leve e realista em português (ex.: 4 atributos, 3 recompensas na loja, 5 missões na semana atual incluindo 1 atrasada e 2 concluídas, mais histórico das últimas semanas para os gráficos de Insights já nascerem bonitos).
- **Configurações no modal de Perfil (`Nv. X`):**
  - Editar nome do usuário.
  - Trocar tema visual (`Sálvia & Creme`, `Obsidiana & Esmeralda`, `Terracota & Areia`).
  - Configurar janelas livres da semana (dia + horário início/fim).
  - **Exportar Backup (JSON)** e **Importar Backup (JSON)** para segurança no celular.
  - Botão **"Começar do zero"** (limpa os dados de exemplo mantendo atributos/janelas ou zerando tudo com confirmação).
- **PWA pronto para celular:** Configure `manifest.json` (nome `META`, `display: "standalone"`, `theme_color` acompanhando o tema, ícone SVG minimalista em esmeralda/creme) e meta tags mobile para rodar em tela cheia ao adicionar na tela inicial do Android/iOS.

## 6. CHECKLIST FINAL DE QUALIDADE

- Zero textos em inglês na interface (100% pt-BR).
- Zero botões sem função — todo card, filtro, toggle, check, resgate e modal deve funcionar de verdade.
- Contraste legível em todos os 3 temas e fidelidade visual rigorosa às fotos de referência no tema padrão Sálvia & Creme.
- Layout responsivo e suave no toque (alvos clicáveis confortáveis de pelo menos 44px no celular).

=== FIM DO PROMPT ===
