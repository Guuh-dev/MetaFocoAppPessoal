import type { ChatMode, ProfessionId } from '../types/meta';

export interface ProfessionSuggestion {
  id: string;
  label: string;
  iconKey: string;
  prompt: string;
  suggestedGoal: string;
  mode: ChatMode;
}

export interface ProfessionEntry {
  id: ProfessionId;
  label: string;
  iconKey: string;
  defaultAttributeNames: string[];
  suggestions: [ProfessionSuggestion, ProfessionSuggestion, ProfessionSuggestion];
}

export const PROFESSIONS_CATALOG: readonly ProfessionEntry[] = [
  {
    id: 'product_management',
    label: 'Gestão de produtos',
    iconKey: 'Layers',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'pm-prd',
        label: 'Estruturar um PRD enxuto',
        iconKey: 'FileText',
        prompt:
          'Me ajude a estruturar um PRD claro para uma nova funcionalidade, com problema, métricas de sucesso, escopo e próximos passos no meu plano da semana.',
        suggestedGoal: 'Lançar uma nova funcionalidade com PRD validado e métricas acompanhadas em 30 dias',
        mode: 'geral',
      },
      {
        id: 'pm-backlog',
        label: 'Priorizar backlog da semana',
        iconKey: 'Target',
        prompt:
          'Me ajude a priorizar meu backlog de produto usando impacto vs. esforço e transforme as 3 prioridades em missões reais nas minhas janelas livres.',
        suggestedGoal: 'Executar as 3 entregas de maior impacto do backlog ao longo das próximas 4 semanas',
        mode: 'grill_me',
      },
      {
        id: 'pm-stakeholders',
        label: 'Preparar alinhamento com stakeholders',
        iconKey: 'MessageSquare',
        prompt:
          'Crie um roteiro objetivo para minha próxima reunião com stakeholders, incluindo riscos, trade-offs e decisões necessárias.',
        suggestedGoal: 'Consolidar cadência semanal de alinhamento e decisões com stakeholders sem atrasos',
        mode: 'geral',
      },
    ],
  },
  {
    id: 'software_engineering',
    label: 'Engenheiro(a) de software',
    iconKey: 'Code2',
    defaultAttributeNames: ['Estudo', 'Projetos'],
    suggestions: [
      {
        id: 'swe-pr-diff',
        label: 'Revisar meu PR diff',
        iconKey: 'Code2',
        prompt:
          'Quero revisar um Pull Request ou trecho de código com foco em bugs, edge cases, performance e legibilidade. Me peça o diff para analisarmos juntos.',
        suggestedGoal: 'Elevar a qualidade das entregas e fechar 1 projeto ou módulo crítico com zero regressões',
        mode: 'geral',
      },
      {
        id: 'swe-code-pattern',
        label: 'Explicar um padrão de código',
        iconKey: 'Lightbulb',
        prompt:
          'Atue como mini professor e me explique um padrão de arquitetura ou código com exemplos práticos e um exercício rápido de 20 min.',
        suggestedGoal: 'Dominar um novo padrão de arquitetura ou stack estudando 30 min nas janelas livres',
        mode: 'professor',
      },
      {
        id: 'swe-stack-trace',
        label: 'Depurar um stack trace',
        iconKey: 'Code2',
        prompt:
          'Tenho um erro ou stack trace para investigar. Me guie passo a passo para encontrar a causa raiz e corrigir sem quebrar nada.',
        suggestedGoal: 'Resolver gargalos técnicos e estabilizar o fluxo de deploy e testes em 30 dias',
        mode: 'geral',
      },
    ],
  },
  {
    id: 'engineering',
    label: 'Engenharia',
    iconKey: 'Wrench',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'eng-unexpected-behavior',
        label: 'Depurar comportamento inesperado',
        iconKey: 'Lightbulb',
        prompt:
          'Estou lidando com um comportamento inesperado em um sistema/projeto técnico. Me ajude a levantar hipóteses e montar um checklist de diagnóstico.',
        suggestedGoal: 'Eliminar falhas recorrentes e padronizar diagnósticos técnicos nos próximos 30 dias',
        mode: 'geral',
      },
      {
        id: 'eng-tech-doc',
        label: 'Redigir um documento técnico',
        iconKey: 'Pencil',
        prompt:
          'Me ajude a redigir uma especificação ou documento técnico bem estruturado com contexto, requisitos, restrições e plano de execução.',
        suggestedGoal: 'Finalizar e aprovar a documentação técnica principal do projeto em 30 dias',
        mode: 'geral',
      },
      {
        id: 'eng-arch-tradeoffs',
        label: 'Avaliar trade-offs de arquitetura',
        iconKey: 'LayoutGrid',
        prompt:
          'Compare opções técnicas comigo avaliando custo, complexidade, manutenção e riscos antes de eu decidir o caminho.',
        suggestedGoal: 'Tomar decisões de arquitetura documentadas e concluir a entrega da fase atual',
        mode: 'grill_me',
      },
    ],
  },
  {
    id: 'human_resources',
    label: 'Recursos humanos',
    iconKey: 'Users',
    defaultAttributeNames: ['Negócio', 'Estudo'],
    suggestions: [
      {
        id: 'hr-interview-script',
        label: 'Criar roteiro de entrevista',
        iconKey: 'FileText',
        prompt:
          'Monte um roteiro estruturado de entrevista por competências com perguntas práticas e critérios claros de avaliação.',
        suggestedGoal: 'Padronizar roteiros de entrevista e acelerar contratações com qualidade em 30 dias',
        mode: 'geral',
      },
      {
        id: 'hr-feedback',
        label: 'Estruturar feedback difícil',
        iconKey: 'MessageSquare',
        prompt:
          'Me ajude a preparar uma conversa de feedback construtivo usando comunicação clara, empática e plano de ação.',
        suggestedGoal: 'Realizar ciclos de feedback 1:1 consistentes com planos de ação claros este mês',
        mode: 'geral',
      },
      {
        id: 'hr-onboarding',
        label: 'Organizar onboarding de equipe',
        iconKey: 'CheckSquare',
        prompt:
          'Crie um checklist de onboarding de 30 dias para novos colaboradores e sugira blocos de acompanhamento na minha semana.',
        suggestedGoal: 'Implantar um fluxo estruturado de onboarding de 30 dias para novos membros',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finanças',
    iconKey: 'Wallet',
    defaultAttributeNames: ['Negócio', 'Estudo'],
    suggestions: [
      {
        id: 'fin-cashflow',
        label: 'Analisar fluxo de caixa e margem',
        iconKey: 'BarChart3',
        prompt:
          'Me ajude a revisar custos fixos, margem e fluxo de caixa para identificar gargalos e criar uma meta financeira semanal.',
        suggestedGoal: 'Mapear 100% dos custos, proteger a margem e fechar o mês no azul',
        mode: 'geral',
      },
      {
        id: 'fin-reserve',
        label: 'Montar plano de reserva e metas',
        iconKey: 'TrendingUp',
        prompt:
          'Faça perguntas rápidas sobre minha renda e metas financeiras para organizar um plano prático de curto e médio prazo.',
        suggestedGoal: 'Aportar com constância na reserva e cumprir o orçamento definido em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'fin-summary',
        label: 'Resumir relatório financeiro',
        iconKey: 'FileText',
        prompt:
          'Quero colar números ou um resumo financeiro para você transformar em insights claros e ações prioritárias.',
        suggestedGoal: 'Manter revisão financeira semanal ativa sem deixar pendências acumularem',
        mode: 'geral',
      },
    ],
  },
  {
    id: 'marketing',
    label: 'Marketing',
    iconKey: 'Megaphone',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'mkt-calendar',
        label: 'Criar calendário de conteúdo',
        iconKey: 'Sparkles',
        prompt:
          'Planeje um calendário semanal de conteúdo focado no meu público e encaixe os blocos de produção nas minhas janelas livres.',
        suggestedGoal: 'Manter publicação consistente por 4 semanas seguidas com calendário planejado',
        mode: 'agenda',
      },
      {
        id: 'mkt-copy',
        label: 'Escrever copy de alta conversão',
        iconKey: 'PenTool',
        prompt:
          'Me ajude a escrever e refinar textos persuasivos para landing page, anúncio ou e-mail com gancho forte e CTA claro.',
        suggestedGoal: 'Publicar nova página ou campanha otimizada e testar variação de conversão em 30 dias',
        mode: 'geral',
      },
      {
        id: 'mkt-funnel',
        label: 'Diagnosticar funil de aquisição',
        iconKey: 'BarChart3',
        prompt:
          'Analise meu funil atual de marketing e me ajude a encontrar onde estou perdendo conversão e qual experimento testar primeiro.',
        suggestedGoal: 'Executar 3 experimentos práticos de funil para aumentar leads qualificados este mês',
        mode: 'grill_me',
      },
    ],
  },
  {
    id: 'sales',
    label: 'Vendas',
    iconKey: 'Handshake',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'sales-prospecting',
        label: 'Montar script de prospecção',
        iconKey: 'MessageSquare',
        prompt:
          'Crie mensagens curtas e personalizadas de abordagem e follow-up comercial sem parecer robótico.',
        suggestedGoal: 'Atingir ritmo diário de prospecção e follow-up para bater a meta comercial do mês',
        mode: 'geral',
      },
      {
        id: 'sales-objections',
        label: 'Contornar objeções de clientes',
        iconKey: 'Target',
        prompt:
          'Treine comigo respostas práticas para as principais objeções de preço, prazo e confiança dos meus clientes.',
        suggestedGoal: 'Aumentar a taxa de conversão dominando respostas para as 5 principais objeções',
        mode: 'professor',
      },
      {
        id: 'sales-followup',
        label: 'Organizar meta diária de follow-up',
        iconKey: 'CalendarPlus',
        prompt:
          'Transforme minha meta comercial da semana em blocos curtos diários de prospecção e follow-up no meu META.',
        suggestedGoal: 'Não perder nenhum follow-up ativo mantendo blocos comerciais diários por 30 dias',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operações',
    iconKey: 'Settings',
    defaultAttributeNames: ['Negócio', 'Saúde'],
    suggestions: [
      {
        id: 'ops-lean-process',
        label: 'Mapear e enxugar processos',
        iconKey: 'CheckSquare',
        prompt:
          'Mapeie comigo um processo repetitivo da minha rotina ou empresa para eliminar gargalos e automatizar etapas.',
        suggestedGoal: 'Mapear e simplificar 2 gargalos operacionais críticos nos próximos 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'ops-sop',
        label: 'Redigir um POP (procedimento padrão)',
        iconKey: 'FileText',
        prompt:
          'Crie um Procedimento Operacional Padrão claro e passo a passo para qualquer pessoa executar sem dúvidas.',
        suggestedGoal: 'Documentar os principais POPs da operação para reduzir retrabalho este mês',
        mode: 'geral',
      },
      {
        id: 'ops-workload',
        label: 'Equilibrar carga semanal de entregas',
        iconKey: 'Calendar',
        prompt:
          'Distribua minhas demandas operacionais nas minhas janelas livres evitando sobrecarga em um único dia.',
        suggestedGoal: 'Cumprir 100% dos SLAs semanais com carga equilibrada e zero incêndios',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'data_science',
    label: 'Ciência de dados',
    iconKey: 'Database',
    defaultAttributeNames: ['Estudo', 'Projetos'],
    suggestions: [
      {
        id: 'ds-sql-python',
        label: 'Escrever e otimizar consulta SQL/Python',
        iconKey: 'Code2',
        prompt:
          'Me ajude a estruturar ou otimizar uma consulta SQL ou script em Python/Pandas para analisar meus dados com precisão.',
        suggestedGoal: 'Entregar pipeline de análise limpo e documentado nas próximas 4 semanas',
        mode: 'geral',
      },
      {
        id: 'ds-ab-metrics',
        label: 'Definir métricas e experimentos A/B',
        iconKey: 'BarChart3',
        prompt:
          'Me ajude a formular hipóteses, calcular tamanho de amostra e interpretar resultados de um teste ou modelo.',
        suggestedGoal: 'Estruturar e avaliar 1 experimento ou modelo com métricas confiáveis em 30 dias',
        mode: 'professor',
      },
      {
        id: 'ds-business-story',
        label: 'Explicar resultados para o negócio',
        iconKey: 'Lightbulb',
        prompt:
          'Traduza uma análise técnica ou métrica estatística em uma recomendação executiva clara e visual.',
        suggestedGoal: 'Transformar análises técnicas em decisões de negócio claras toda semana',
        mode: 'geral',
      },
    ],
  },
  {
    id: 'design',
    label: 'Design',
    iconKey: 'Palette',
    defaultAttributeNames: ['Projetos', 'Estudo'],
    suggestions: [
      {
        id: 'design-ux-critique',
        label: 'Criticar fluxo e usabilidade de UI',
        iconKey: 'LayoutGrid',
        prompt:
          'Revise comigo um fluxo de interface ou tela apontando atritos de UX, hierarquia visual e acessibilidade.',
        suggestedGoal: 'Refinar e validar o fluxo principal de interface sem travar em detalhes menores',
        mode: 'geral',
      },
      {
        id: 'design-briefing',
        label: 'Estruturar briefing e direção visual',
        iconKey: 'Sparkles',
        prompt:
          'Faça perguntas estratégicas para consolidar um briefing criativo sólido antes de eu abrir o Figma.',
        suggestedGoal: 'Fechar direção visual e entregar peças principais do projeto em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'design-sprints',
        label: 'Organizar sprints de portfólio/projeto',
        iconKey: 'CheckSquare',
        prompt:
          'Quebre meu projeto de design em pequenas missões práticas para eu concluir sem travar no perfeccionismo.',
        suggestedGoal: 'Publicar 1 case de portfólio ou entrega completa de design este mês',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'scientist',
    label: 'Cientista',
    iconKey: 'FlaskConical',
    defaultAttributeNames: ['Estudo', 'Projetos'],
    suggestions: [
      {
        id: 'sci-hypothesis',
        label: 'Estruturar hipótese e desenho experimental',
        iconKey: 'Search',
        prompt:
          'Me ajude a refinar uma hipótese científica, variáveis de controle e possíveis vieses no meu experimento.',
        suggestedGoal: 'Validar protocolo experimental e concluir rodada de coleta em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'sci-paper',
        label: 'Revisar seção de artigo ou resumo',
        iconKey: 'FileText',
        prompt:
          'Melhore a clareza, coesão e rigor científico de um abstract, metodologia ou discussão de artigo.',
        suggestedGoal: 'Concluir a redação e revisão de uma seção chave do artigo neste mês',
        mode: 'geral',
      },
      {
        id: 'sci-blocks',
        label: 'Planejar blocos profundos de pesquisa',
        iconKey: 'Calendar',
        prompt:
          'Organize minha semana separando blocos de leitura de papers, análise de dados e escrita.',
        suggestedGoal: 'Manter blocos semanais fixos de leitura, análise e escrita científica',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'legal',
    label: 'Jurídico',
    iconKey: 'Scale',
    defaultAttributeNames: ['Negócio', 'Estudo'],
    suggestions: [
      {
        id: 'legal-contract',
        label: 'Resumir pontos críticos de contrato',
        iconKey: 'FileText',
        prompt:
          'Analise cláusulas que eu colar aqui, destacando obrigações, riscos, prazos e pontos para negociar (caráter informativo).',
        suggestedGoal: 'Revisar contratos e minutas pendentes com checklist de riscos em 30 dias',
        mode: 'geral',
      },
      {
        id: 'legal-brief',
        label: 'Estruturar parecer ou notificação',
        iconKey: 'Pencil',
        prompt:
          'Me ajude a organizar os argumentos, fatos e pedidos de uma minuta com linguagem técnica clara e objetiva.',
        suggestedGoal: 'Padronizar modelos de peças e reduzir tempo de redação jurídica este mês',
        mode: 'geral',
      },
      {
        id: 'legal-deadlines',
        label: 'Controlar prazos e audiências na semana',
        iconKey: 'CalendarPlus',
        prompt:
          'Organize meus prazos processuais e blocos de redação jurídica em missões prioritárias no META.',
        suggestedGoal: 'Cumprir todos os prazos com folga usando blocos semanais antecipados',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'student',
    label: 'Estudante',
    iconKey: 'GraduationCap',
    defaultAttributeNames: ['Estudo', 'Saúde'],
    suggestions: [
      {
        id: 'student-active-recall',
        label: 'Aprender um tema com revisão ativa',
        iconKey: 'BookOpen',
        prompt:
          'Seja meu mini professor: me ensine um tópico difícil em blocos simples e faça perguntas para testar se eu entendi.',
        suggestedGoal: 'Dominar os tópicos mais difíceis do semestre estudando com revisão ativa',
        mode: 'professor',
      },
      {
        id: 'student-schedule',
        label: 'Montar cronograma de estudos realista',
        iconKey: 'Calendar',
        prompt:
          'Monte um plano semanal de estudos respeitando meus horários livres, com pausas e revisão espaçada.',
        suggestedGoal: 'Manter constância de estudos nas janelas livres durante os próximos 30 dias',
        mode: 'agenda',
      },
      {
        id: 'student-flashcards',
        label: 'Preparar simulado e flashcards',
        iconKey: 'CheckSquare',
        prompt:
          'Crie um quiz rápido com questões comentadas sobre a matéria que estou estudando agora.',
        suggestedGoal: 'Completar simulados semanais e aumentar meu domínio nos temas de prova',
        mode: 'professor',
      },
    ],
  },
  {
    id: 'founder',
    label: 'Fundador',
    iconKey: 'Rocket',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'founder-offer',
        label: 'Validar oferta e próximos passos',
        iconKey: 'Target',
        prompt:
          'Me entreviste no modo Grill-Me para destravar gargalos do meu negócio e definir as 3 missões que mais geram resultado esta semana.',
        suggestedGoal: 'Validar oferta com clientes reais e destravar o principal gargalo em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'founder-pitch',
        label: 'Estruturar pitch ou página de vendas',
        iconKey: 'TrendingUp',
        prompt:
          'Me ajude a lapidar proposta de valor, diferenciais e chamada principal do meu produto ou serviço.',
        suggestedGoal: 'Publicar nova proposta de valor e colocar a oferta no ar nas próximas 4 semanas',
        mode: 'geral',
      },
      {
        id: 'founder-strategy',
        label: 'Separar tempo estratégico vs. operacional',
        iconKey: 'CalendarPlus',
        prompt:
          'Reorganize minha semana para blindar blocos de execução estratégica sem perder a rotina pessoal.',
        suggestedGoal: 'Proteger 3 blocos semanais de foco estratégico sem sacrificar saúde e rotina',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'writer',
    label: 'Escritor',
    iconKey: 'BookOpen',
    defaultAttributeNames: ['Projetos', 'Estudo'],
    suggestions: [
      {
        id: 'writer-outline',
        label: 'Destravar esboço de capítulo ou texto',
        iconKey: 'PenTool',
        prompt:
          'Me ajude a estruturar o arco narrativo, tópicos ou ideia central de um texto antes de começar a escrever.',
        suggestedGoal: 'Fechar o esboço e rascunhar os primeiros capítulos ou textos em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'writer-style',
        label: 'Revisar estilo, ritmo e clareza',
        iconKey: 'Pencil',
        prompt:
          'Revise um trecho que eu enviar sugerindo cortes, ritmo melhor e vocabulário mais preciso sem perder minha voz.',
        suggestedGoal: 'Revisar e lapidar meu material autoral com consistência semanal',
        mode: 'geral',
      },
      {
        id: 'writer-habit',
        label: 'Criar hábito diário de escrita',
        iconKey: 'Flame',
        prompt:
          'Defina comigo uma meta diária sustentável de palavras ou minutos de escrita e adicione ao meu META.',
        suggestedGoal: 'Manter hábito consistente de escrita nas janelas livres por 30 dias',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'content_creation',
    label: 'Criação de conteúdo',
    iconKey: 'Video',
    defaultAttributeNames: ['Projetos', 'Negócio'],
    suggestions: [
      {
        id: 'content-hooks',
        label: 'Gerar 10 ideias com ganchos fortes',
        iconKey: 'Sparkles',
        prompt:
          'Crie 10 ideias de vídeos ou posts para o meu nicho com ganchos de abertura que prendem atenção nos primeiros 3 segundos.',
        suggestedGoal: 'Publicar 12 conteúdos de alto gancho ao longo das próximas 4 semanas',
        mode: 'geral',
      },
      {
        id: 'content-script',
        label: 'Roteirizar vídeo curto ou carrossel',
        iconKey: 'FileText',
        prompt:
          'Transforme uma ideia minha em roteiro completo com gancho, desenvolvimento direto e CTA.',
        suggestedGoal: 'Ter roteiros prontos toda semana para publicar sem improviso',
        mode: 'geral',
      },
      {
        id: 'content-batch',
        label: 'Planejar lote de gravação e edição',
        iconKey: 'Calendar',
        prompt:
          'Organize meus blocos de roteiro, gravação e publicação nas minhas janelas livres da semana.',
        suggestedGoal: 'Produzir conteúdo em lote semanal mantendo consistência por 30 dias',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'educator',
    label: 'Docente',
    iconKey: 'Presentation',
    defaultAttributeNames: ['Estudo', 'Projetos'],
    suggestions: [
      {
        id: 'edu-lesson-plan',
        label: 'Montar plano de aula envolvente',
        iconKey: 'BookOpen',
        prompt:
          'Crie um plano de aula com objetivo, explicação prática, dinâmica de participação e atividade de fixação.',
        suggestedGoal: 'Preparar e aplicar planos de aula claros e engajadores durante todo o mês',
        mode: 'geral',
      },
      {
        id: 'edu-exercises',
        label: 'Gerar lista de exercícios e rubrica',
        iconKey: 'CheckSquare',
        prompt:
          'Elabore questões com níveis graduais de dificuldade e um gabarito comentado para meus alunos.',
        suggestedGoal: 'Montar banco estruturado de exercícios e rubricas para as próximas turmas',
        mode: 'professor',
      },
      {
        id: 'edu-prep-blocks',
        label: 'Organizar preparo de aulas sem atrasos',
        iconKey: 'Clock',
        prompt:
          'Crie blocos semanais fixos no META para preparar aulas e corrigir atividades dentro do meu tempo livre.',
        suggestedGoal: 'Zerar atrasos em correções e preparo de aulas com blocos semanais definidos',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'consultant',
    label: 'Consultor',
    iconKey: 'Compass',
    defaultAttributeNames: ['Negócio', 'Projetos'],
    suggestions: [
      {
        id: 'cons-diagnostic',
        label: 'Estruturar diagnóstico de cliente',
        iconKey: 'Search',
        prompt:
          'Me ajude a montar um roteiro de diagnóstico rápido para identificar problemas e oportunidades na primeira reunião com cliente.',
        suggestedGoal: 'Aplicar diagnóstico estruturado e fechar novos projetos com clareza em 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'cons-proposal',
        label: 'Redigir proposta ou plano de ação',
        iconKey: 'FileText',
        prompt:
          'Transforme minhas anotações em uma proposta comercial ou plano de entregas claro, profissional e fácil de aprovar.',
        suggestedGoal: 'Enviar propostas mais objetivas e elevar a taxa de aprovação este mês',
        mode: 'geral',
      },
      {
        id: 'cons-clients',
        label: 'Gerenciar entregas de múltiplos clientes',
        iconKey: 'Calendar',
        prompt:
          'Organize minhas entregas da semana em blocos priorizados para nunca perder prazos nem misturar contextos.',
        suggestedGoal: 'Entregar todos os marcos dos clientes no prazo sem sobrecarga semanal',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'researcher',
    label: 'Pesquisador',
    iconKey: 'Search',
    defaultAttributeNames: ['Estudo', 'Projetos'],
    suggestions: [
      {
        id: 'res-state-of-art',
        label: 'Mapear estado da arte e fontes',
        iconKey: 'Search',
        prompt:
          'Pesquise e organize os principais conceitos, perguntas em aberto e caminhos de investigação sobre o meu tema.',
        suggestedGoal: 'Consolidar revisão bibliográfica e fichamentos principais em 30 dias',
        mode: 'geral',
      },
      {
        id: 'res-synthesis',
        label: 'Sintetizar notas e artigos longos',
        iconKey: 'FileText',
        prompt:
          'Resuma textos ou anotações de pesquisa destacando tese central, evidências, limitações e citações úteis.',
        suggestedGoal: 'Transformar leituras acumuladas em sínteses estruturadas toda semana',
        mode: 'geral',
      },
      {
        id: 'res-milestones',
        label: 'Quebrar tese/projeto em metas semanais',
        iconKey: 'Target',
        prompt:
          'Divida meu grande projeto de pesquisa em entregas semanais mensuráveis dentro da minha agenda.',
        suggestedGoal: 'Avançar 4 entregas semanais concretas da pesquisa sem procrastinação',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'healthcare',
    label: 'Saúde',
    iconKey: 'HeartPulse',
    defaultAttributeNames: ['Saúde', 'Estudo'],
    suggestions: [
      {
        id: 'health-case-summary',
        label: 'Organizar resumo clínico ou estudo de caso',
        iconKey: 'FileText',
        prompt:
          'Me ajude a estruturar anotações de estudo de caso, protocolos ou materiais educativos para pacientes com clareza.',
        suggestedGoal: 'Organizar protocolos, estudos de caso e materiais de apoio clínico em 30 dias',
        mode: 'geral',
      },
      {
        id: 'health-guidelines',
        label: 'Revisar diretrizes e conceitos-chave',
        iconKey: 'BookOpen',
        prompt:
          'Atue como tutor de estudos para revisar fisiologia, protocolos ou artigos da área de saúde com perguntas rápidas.',
        suggestedGoal: 'Revisar semanalmente diretrizes clínicas e temas de atualização em saúde',
        mode: 'professor',
      },
      {
        id: 'health-routine',
        label: 'Proteger minha própria rotina e descanso',
        iconKey: 'HeartPulse',
        prompt:
          'Monte uma rotina equilibrada de plantões/atendimentos, estudo, treino e recuperação dentro das minhas janelas reais.',
        suggestedGoal: 'Manter equilíbrio entre atendimentos, treino, sono e estudo por 30 dias',
        mode: 'agenda',
      },
    ],
  },
  {
    id: 'other',
    label: 'Outro',
    iconKey: 'Sparkles',
    defaultAttributeNames: ['Negócio', 'Estudo', 'Saúde', 'Projetos'],
    suggestions: [
      {
        id: 'other-perfect-routine',
        label: 'Montar minha rotina perfeita (Grill-Me)',
        iconKey: 'Compass',
        prompt:
          'Quero fazer uma entrevista rápida Grill-Me para você entender meu trabalho, horários e objetivos e montar minha semana ideal.',
        suggestedGoal: 'Estruturar uma rotina semanal realista que eu consiga sustentar por 30 dias',
        mode: 'grill_me',
      },
      {
        id: 'other-goal-missions',
        label: 'Transformar uma meta em missões',
        iconKey: 'Target',
        prompt:
          'Tenho um objetivo principal para os próximos 30 dias e quero que você divida em pequenas missões práticas na semana.',
        suggestedGoal: 'Tirar meu objetivo principal do papel com missões semanais claras em 30 dias',
        mode: 'agenda',
      },
      {
        id: 'other-brain-dump',
        label: 'Organizar ideias e prioridades de hoje',
        iconKey: 'Brain',
        prompt:
          'Vou despejar tudo que está na minha cabeça agora e quero que você organize por urgência, tempo e próximo passo.',
        suggestedGoal: 'Ganhar clareza diária e concluir as prioridades essenciais toda semana',
        mode: 'geral',
      },
    ],
  },
] as const;

export function getProfessionById(id?: string): ProfessionEntry | undefined {
  if (!id) return undefined;
  return PROFESSIONS_CATALOG.find((entry) => entry.id === id);
}
