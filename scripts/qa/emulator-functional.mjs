/**
 * Android emulator functional journeys (raw CDP, no Playwright dependency).
 *
 * The API 34 system image ships an older WebView that does not expose input
 * placeholders to Maestro/UIAutomator, so form-heavy journeys run through
 * Runtime.evaluate against the real app DOM. Everything here uses synthetic
 * data and the isolated QA backend. Maestro still owns onboarding, navigation,
 * Orion and keyboard flows.
 */
import fs from 'node:fs';
import { openCdp, adb, artifactPath, screenshot, sleep, DOCK } from './emulator-cdp.mjs';

const results = [];
const record = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ` — ${String(detail).slice(0, 260)}` : ''}`);
};

let cdp = null;

const VISIBLE_HELPER = `const isVisible = (el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 1 && r.height > 1 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity || 1) > 0;
};`;

const clickButton = (pattern, scopeSelector = null) => cdp.evaluate(`(() => {
  ${VISIBLE_HELPER}
  const re = new RegExp(${JSON.stringify(pattern)});
  const scope = ${scopeSelector ? `document.querySelector(${JSON.stringify(scopeSelector)})` : 'document'};
  if (!scope) return false;
  const button = [...scope.querySelectorAll('button')].find((candidate) =>
    isVisible(candidate) &&
    (re.test((candidate.getAttribute('aria-label') || '').trim()) || re.test((candidate.innerText || '').replace(/\\s+/g, ' ').trim())),
  );
  if (!button) return false;
  button.click();
  return true;
})()`);

const clickTestId = (testId) => cdp.evaluate(`(() => {
  ${VISIBLE_HELPER}
  const el = [...document.querySelectorAll('[data-testid="${testId}"]')].find(isVisible);
  if (!el) return false;
  el.click();
  return true;
})()`);

const fillPlaceholder = (pattern, value) => cdp.evaluate(`(() => {
  ${VISIBLE_HELPER}
  const re = new RegExp(${JSON.stringify(pattern)});
  const el = [...document.querySelectorAll('input, textarea')].find((candidate) => isVisible(candidate) && re.test(candidate.getAttribute('placeholder') || ''));
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);

const fillAria = (pattern, value) => cdp.evaluate(`(() => {
  ${VISIBLE_HELPER}
  const re = new RegExp(${JSON.stringify(pattern)});
  const el = [...document.querySelectorAll('input, textarea')].find((candidate) => isVisible(candidate) && re.test(candidate.getAttribute('aria-label') || ''));
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);

const waitText = (pattern, timeout = 9000) => cdp.waitFor(`new RegExp(${JSON.stringify(pattern)}).test(document.body.innerText || '')`, timeout, `text /${pattern}/`);
const waitNoText = (pattern, timeout = 9000) => cdp.waitFor(`!new RegExp(${JSON.stringify(pattern)}).test(document.body.innerText || '')`, timeout, `text /${pattern}/ to disappear`);
const dialogSel = (label) => `[role="dialog"][aria-label="${label}"]`;
const waitDialog = (label, timeout = 9000) => cdp.waitFor(`!!document.querySelector(${JSON.stringify(dialogSel(label))})`, timeout, `dialog ${label}`);
const waitDialogGone = (label, timeout = 9000) => cdp.waitFor(`!document.querySelector(${JSON.stringify(dialogSel(label))})`, timeout, `dialog ${label} closed`);

const reload = async (waitMs = 2600) => {
  await cdp.evaluate('location.reload(); true').catch(() => {});
  await sleep(waitMs);
};

const backToLauncher = async () => {
  await sleep(400);
  const launcher = await clickTestId('spaces-launcher');
  if (!launcher) {
    await cdp.evaluate(`(() => {
      const launcherEl = document.querySelector('[data-testid="spaces-launcher"]');
      if (launcherEl) return true;
      const button = [...document.querySelectorAll(${JSON.stringify(DOCK)} + ' button')].find((b) => b.getAttribute('aria-label') === 'Espaços');
      if (button) button.click();
      return Boolean(button);
    })()`);
  }
  await cdp.waitFor(`!!document.querySelector('[data-testid="spaces-launcher"]')`, 8000, 'spaces launcher');
};

const recoverToHome = async () => {
  await cdp.evaluate("location.href = 'http://localhost/'; true").catch(() => {});
  await sleep(2800);
  await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'global dock after recovery');
  await sleep(500);
};

async function openWorkspace(id) {
  await backToLauncher();
  const opened = await cdp.evaluate(`(() => {
    const row = document.querySelector('[data-testid="space-row-${id}"]');
    if (!row) return false;
    row.click();
    return true;
  })()`);
  if (!opened) throw new Error(`space row ${id} not found`);
  await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-${id}"]')`, 10000, `workspace ${id}`);
  await sleep(700);
}

async function step(name, fn) {
  try {
    await fn();
    record(name, 'PASS');
  } catch (error) {
    record(name, 'FAIL', error.message.split('\n')[0]);
    await recoverToHome().catch(() => {});
  }
}

try {
  cdp = await openCdp();
  await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 15000, 'global dock');

  // ---- Spaces launcher + favorites ----
  await step('Espaços: launcher, favoritos e 7 workspaces visíveis', async () => {
    await backToLauncher();
    const info = await cdp.evaluate(`(() => {
      const rows = [...document.querySelectorAll('[data-testid^="space-row-"]')].length;
      const utils = [...document.querySelectorAll('[data-testid^="space-utility-"]')].length;
      const star = document.querySelector('[data-testid="space-star-study"]');
      const before = star ? star.getAttribute('aria-pressed') : null;
      if (star) star.click();
      return { rows, utils, before };
    })()`);
    await sleep(500);
    const after = await cdp.evaluate(`(() => {
      const star = document.querySelector('[data-testid="space-star-study"]');
      const value = star ? star.getAttribute('aria-pressed') : null;
      if (star) star.click();
      return value;
    })()`);
    await sleep(400);
    if (info.rows !== 7 || info.utils !== 3) throw new Error(`launcher incompleto: rows=${info.rows} utils=${info.utils}`);
    if (info.before === after) throw new Error('favorito não alternou');
  });

  // ---- Finance: full transaction CRUD + account/budget/goal ----
  await step('Finanças: criar receita e persistir após reload', async () => {
    await openWorkspace('finance');
    if (!(await clickTestId('finance-primary-cta'))) throw new Error('CTA de Finanças não clicável');
    await waitDialog('Novo lançamento');
    if (!(await clickButton('^Receita$', dialogSel('Novo lançamento')))) throw new Error('tipo Receita não encontrado');
    await fillPlaceholder('Supermercado ou consultoria', 'Receita QA emulador');
    await fillPlaceholder('^0,00$', '2500,00');
    await fillPlaceholder('Alimentação, Projetos', 'Projetos QA');
    await clickButton('^Confirmar$', dialogSel('Novo lançamento'));
    await waitDialogGone('Novo lançamento');
    await waitText('Receita QA emulador');
    await waitText('2\\.500,00');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-finance"]')`, 12000, 'finance after reload');
    await waitText('Receita QA emulador');
    await waitText('2\\.500,00');
  });

  await step('Finanças: editar transação e persistir após reload', async () => {
    if (!(await clickTestId('finance-tab-transactions'))) throw new Error('aba Transações não encontrada');
    await sleep(600);
    if (!(await clickButton('^Editar Receita QA emulador$'))) throw new Error('botão editar não encontrado');
    await waitDialog('Editar lançamento');
    await fillPlaceholder('^0,00$', '3000,00');
    await clickButton('^Salvar alterações$', dialogSel('Editar lançamento'));
    await waitDialogGone('Editar lançamento');
    await waitText('3\\.000,00');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-finance"]')`, 12000, 'finance after reload');
    await waitText('3\\.000,00');
  });

  await step('Finanças: excluir transação e persistir após reload', async () => {
    await clickTestId('finance-tab-transactions');
    await sleep(600);
    if (!(await clickButton('^Excluir Receita QA emulador$'))) throw new Error('botão excluir não encontrado');
    await waitNoText('Receita QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-finance"]')`, 12000, 'finance after reload');
    await waitNoText('Receita QA emulador');
  });

  await step('Finanças: criar conta, orçamento e meta', async () => {
    if (!(await clickButton('Nova conta'))) throw new Error('botão Nova conta não encontrado');
    await waitDialog('Nova conta ou carteira');
    await fillPlaceholder('Conta principal, Reserva CDB', 'Conta QA emulador');
    await clickButton('^Confirmar$', dialogSel('Nova conta ou carteira'));
    await waitDialogGone('Nova conta ou carteira');
    await waitText('Conta QA emulador');

    await clickTestId('finance-tab-budgets');
    await sleep(600);
    await clickTestId('finance-primary-cta');
    await waitDialog('Novo orçamento mensal');
    await fillPlaceholder('Alimentação, Moradia, Ferramentas', 'Orçamento QA emulador');
    await fillPlaceholder('^1200,00$', '1200,00');
    await clickButton('^Confirmar$', dialogSel('Novo orçamento mensal'));
    await waitDialogGone('Novo orçamento mensal');
    await waitText('Orçamento QA emulador');

    await clickTestId('finance-tab-goals');
    await sleep(600);
    await clickTestId('finance-primary-cta');
    await waitDialog('Nova meta financeira');
    await fillPlaceholder('Reserva de 6 meses, Notebook novo', 'Meta QA emulador');
    await fillPlaceholder('^10000,00$', '10000,00');
    await clickButton('^Confirmar$', dialogSel('Nova meta financeira'));
    await waitDialogGone('Nova meta financeira');
    await waitText('Meta QA emulador');
  });

  // ---- Study ----
  await step('Estudos: disciplina e cartão com flip, persistindo após reload', async () => {
    await openWorkspace('study');
    await clickTestId('study-tab-subjects');
    await sleep(600);
    await clickTestId('study-primary-cta');
    await waitDialog('Nova disciplina');
    await fillPlaceholder('Estruturas de Dados', 'Disciplina QA emulador');
    await clickButton('^Salvar$', dialogSel('Nova disciplina'));
    await waitDialogGone('Nova disciplina');
    await waitText('Disciplina QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-study"]')`, 12000, 'study after reload');
    await clickTestId('study-tab-subjects');
    await sleep(600);
    await waitText('Disciplina QA emulador');

    await clickTestId('study-tab-reviews');
    await sleep(650);
    await clickTestId('study-primary-cta');
    await waitDialog('Novo cartão de revisão');
    await fillPlaceholder('Qual conceito', 'Pergunta QA emulador?');
    await fillPlaceholder('Escreva a resposta', 'Resposta QA emulador.');
    await clickButton('^Salvar$', dialogSel('Novo cartão de revisão'));
    await waitDialogGone('Novo cartão de revisão');
    await waitText('Pergunta QA emulador\\?');
    await clickTestId('study-flip-card');
    await sleep(700);
    await waitText('Resposta QA emulador\\.');
  });

  // ---- Dev ----
  await step('Dev: criar projeto e persistir após reload', async () => {
    await openWorkspace('dev');
    await clickTestId('dev-primary-cta');
    await waitDialog('Novo projeto');
    await fillPlaceholder('API de Pagamentos, META App', 'Projeto QA emulador');
    await fillPlaceholder('Objetivo principal do projeto', 'Validar o fluxo real de projetos no emulador.');
    await clickButton('^Salvar$', dialogSel('Novo projeto'));
    await waitDialogGone('Novo projeto');
    await clickTestId('dev-tab-projects');
    await sleep(600);
    await waitText('Projeto QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-dev"]')`, 12000, 'dev after reload');
    await clickTestId('dev-tab-projects');
    await sleep(600);
    await waitText('Projeto QA emulador');
  });

  // ---- Business ----
  await step('Negócios: assinatura recorrente atualiza MRR e persiste', async () => {
    await openWorkspace('business');
    const beforeMrr = await cdp.evaluate(`(() => { const el = [...document.querySelectorAll('[data-testid="business-mrr-value"]')].find((e) => e.getBoundingClientRect().width > 0); return el ? el.innerText : ''; })()`);
    await clickTestId('business-primary-cta');
    await waitDialog('Nova assinatura recorrente');
    await fillPlaceholder('Estúdio Horizonte', 'Cliente QA emulador');
    await fillPlaceholder('^1500,00$', '1200,00');
    await fillPlaceholder('^0,00$', '500,00');
    await clickButton('^Salvar$', dialogSel('Nova assinatura recorrente'));
    await waitDialogGone('Nova assinatura recorrente');
    await sleep(600);
    await waitText('1\\.200,00');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-business"]')`, 12000, 'business after reload');
    await waitText('1\\.200,00');
    if (beforeMrr.includes('1.200,00')) throw new Error('MRR já estava em 1.200,00 antes do teste');
  });

  // ---- Health ----
  await step('Saúde: hidratação, treino e sono persistem', async () => {
    await openWorkspace('health');
    await clickTestId('health-add-250ml');
    await sleep(500);
    await clickTestId('health-add-500ml');
    await sleep(700);
    await waitText('750');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-health"]')`, 12000, 'health after reload');
    await waitText('750');

    await clickTestId('health-primary-cta');
    await waitDialog('Registrar treino');
    await fillPlaceholder('Treino A', 'Treino QA emulador');
    await fillPlaceholder('^Ex: 50$', '45');
    await fillAria('^Exercício 1$', 'Agachamento QA');
    await clickButton('^Salvar$', dialogSel('Registrar treino'));
    await waitDialogGone('Registrar treino');
    await clickTestId('health-tab-workouts');
    await sleep(600);
    await waitText('Treino QA emulador');

    await clickTestId('health-tab-sleep');
    await sleep(600);
    await clickTestId('health-primary-cta');
    await waitDialog('Registrar sono');
    await fillPlaceholder('^7\\.5$', '7.5');
    await clickButton('^Salvar$', dialogSel('Registrar sono'));
    await waitDialogGone('Registrar sono');
    await waitText('7[.,]5|7h 30|450');
  });

  // ---- Objectives ----
  await step('Objetivos: criar objetivo e persistir após reload', async () => {
    await openWorkspace('objectives');
    await clickTestId('objectives-primary-cta');
    await waitDialog('Novo objetivo');
    await fillPlaceholder('Consolidar reserva financeira', 'Objetivo QA emulador');
    await fillPlaceholder('Definir escopo', 'Planejar escopo\nExecutar entrega');
    await clickButton('^Criar objetivo$', dialogSel('Novo objetivo'));
    await waitDialogGone('Novo objetivo');
    await waitText('Objetivo QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-objectives"]')`, 12000, 'objectives after reload');
    await waitText('Objetivo QA emulador');
  });

  // ---- Orion Discovery ----
  await step('Orion Discovery: memória na Biblioteca persiste', async () => {
    await openWorkspace('discovery');
    await clickTestId('discovery-add-entry');
    await waitDialog('Adicionar à Biblioteca');
    await fillPlaceholder('TypeScript, Prefiro respostas diretas', 'Memória QA emulador');
    await fillPlaceholder('Como o Orion deve considerar', 'Preferência sintética criada no emulador.');
    await clickButton('^Confirmar e salvar$', dialogSel('Adicionar à Biblioteca'));
    await waitDialogGone('Adicionar à Biblioteca');
    await clickTestId('discovery-tab-library');
    await sleep(650);
    await waitText('Memória QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-discovery"]')`, 12000, 'discovery after reload');
    await clickTestId('discovery-tab-library');
    await sleep(650);
    await waitText('Memória QA emulador');
  });

  // ---- Utilities ----
  await step('Integrações: conectores autenticados e sincronizados', async () => {
    await backToLauncher();
    await clickTestId('space-utility-integrations');
    await cdp.waitFor(`!!document.querySelector('[data-testid="v3-modules-hub"]')`, 10000, 'integrations hub');
    await waitText('Google Calendar', 12000);
    await waitText('SINCRONIZADO|Sincronizado', 8000);
    await clickButton('^Fechar$', '[data-testid="v3-modules-hub"]');
    await sleep(500);
  });

  await step('Command Center: briefing e KPIs reais', async () => {
    await backToLauncher();
    await clickTestId('space-utility-command');
    await cdp.waitFor(`!!document.querySelector('[data-testid="command-center-view"]')`, 10000, 'command center');
    await waitText('Briefing Orion', 10000);
    // KPIs hydrate asynchronously from the synthetic backend; wait for real data.
    await cdp.waitFor(`(() => {
      const text = (id) => { const el = document.querySelector('[data-testid="' + id + '"]'); return el ? el.innerText : ''; };
      return /[1-9]/.test(text('kpi_obj')) && /[1-9]/.test(text('kpi_proj'));
    })()`, 12000, 'Command Center KPIs');
    const kpis = await cdp.evaluate(`(() => {
      const pick = (id) => { const el = document.querySelector('[data-testid="' + id + '"]'); return el ? el.innerText.replace(/\\s+/g, ' ').trim() : ''; };
      return { obj: pick('kpi_obj'), proj: pick('kpi_proj'), rev: pick('kpi_rev') };
    })()`);
    if (!/\b[1-9]/.test(kpis.obj) || !/\b[1-9]/.test(kpis.proj)) throw new Error(`KPIs sem dados reais: ${JSON.stringify(kpis)}`);
    await clickTestId('open-command-palette-btn');
    await sleep(600);
    const paletteOpen = await cdp.evaluate(`Boolean([...document.querySelectorAll('[role="dialog"]')].find((el) => /Command Palette|Ações rápidas|Ações r.pidas|Buscar/i.test(el.innerText || '')))`);
    if (paletteOpen) {
      adb('shell', 'input', 'keyevent', '4');
      await sleep(600);
    }
    await clickButton('^Fechar Command Center$');
    await sleep(500);
  });

  await step('Biblioteca: atalho abre a Biblioteca com memória persistida', async () => {
    await backToLauncher();
    await clickTestId('space-utility-library');
    await cdp.waitFor(`!!document.querySelector('[data-testid="workspace-discovery"]')`, 10000, 'library workspace');
    await sleep(700);
    await waitText('Biblioteca');
    await waitText('Memória QA emulador');
  });

  // ---- Home productivity CRUD + persistence ----
  await step('Home: missão criar, editar, concluir, excluir e persistir', async () => {
    await recoverToHome();
    if (!(await clickButton('^Missão$'))) throw new Error('ação rápida Missão não encontrada');
    await waitDialog('Nova missão');
    await fillPlaceholder('30 min de inglês', 'Missão QA emulador');
    await clickButton('^Criar missão$', dialogSel('Nova missão'));
    await waitDialogGone('Nova missão');
    await waitText('Missão QA emulador');
    await reload();
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'home after reload');
    await waitText('Missão QA emulador');

    // edit
    await cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').includes('Missão QA emulador'));
      if (el) el.click();
      return Boolean(el);
    })()`);
    await waitDialog('Editar missão');
    await fillPlaceholder('30 min de inglês', 'Missão QA emulador editada');
    await clickButton('^Salvar$', dialogSel('Editar missão'));
    await waitDialogGone('Editar missão');
    await waitText('Missão QA emulador editada');
    await reload();
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'home after edit reload');
    await waitText('Missão QA emulador editada');

    // complete
    if (!(await clickButton('^Concluir missão "Missão QA emulador editada"$'))) throw new Error('botão concluir missão não encontrado');
    await waitText('Concluídas hoje \\(1\\)');
    await clickButton('Concluídas hoje');
    await sleep(500);
    await cdp.waitFor(`!!document.querySelector('button[aria-label="Desmarcar missão \\\\"Missão QA emulador editada\\\\""]')`, 6000, 'completed mission toggle');

    // uncomplete, edit, delete
    await clickButton('^Desmarcar missão "Missão QA emulador editada"$');
    await sleep(700);
    await cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').includes('Missão QA emulador editada'));
      if (el) el.click();
      return Boolean(el);
    })()`);
    await waitDialog('Editar missão');
    await clickButton('^Excluir missão$', dialogSel('Editar missão'));
    await waitDialogGone('Editar missão');
    await waitNoText('Missão QA emulador editada');
    await reload();
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'home after delete reload');
    await waitNoText('Missão QA emulador editada');
  });

  await step('Home: hábito criar, concluir, excluir e persistir', async () => {
    if (!(await clickButton('^Criar hábito$'))) throw new Error('botão Criar hábito não encontrado');
    await waitDialog('Gerenciar hábitos diários');
    await fillPlaceholder('Dormir antes das 23h', 'Hábito QA emulador');
    await clickButton('^Adicionar hábito$', dialogSel('Gerenciar hábitos diários'));
    await sleep(500);
    await clickButton('^Fechar$', dialogSel('Gerenciar hábitos diários'));
    await waitDialogGone('Gerenciar hábitos diários');
    await waitText('Hábito QA emulador');
    await clickButton('^Concluir hábito "Hábito QA emulador"$');
    await sleep(500);
    await reload();
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'home after habit reload');
    await cdp.waitFor(`!!document.querySelector('button[aria-label="Desmarcar hábito \\\\"Hábito QA emulador\\\\""]')`, 6000, 'completed habit toggle');
    await clickButton('^Hábito$');
    await waitDialog('Gerenciar hábitos diários');
    await clickButton('^Remover hábito Hábito QA emulador$', dialogSel('Gerenciar hábitos diários'));
    await sleep(500);
    await clickButton('^Fechar$', dialogSel('Gerenciar hábitos diários'));
    await waitDialogGone('Gerenciar hábitos diários');
    await waitNoText('Hábito QA emulador');
  });

  await step('Configurações: fonte Serif + reload não entra em recuperação', async () => {
    await clickButton('^Abrir perfil e configurações, Nv\\. 1$');
    await waitDialog('Perfil e Configurações');
    if (!(await clickButton('Serif Newsreader'))) throw new Error('botão Serif Newsreader não encontrado');
    await sleep(400);
    await clickButton('^Fechar configurações$');
    await waitDialogGone('Perfil e Configurações');
    await reload();
    await cdp.waitFor(`!!document.querySelector(${JSON.stringify(DOCK)})`, 12000, 'home after serif reload');
    const body = await cdp.evaluate('document.body.innerText');
    if (body.includes('Não foi possível abrir seus dados')) throw new Error('app entrou em recuperação após preferência Serif');
    await clickButton('^Abrir perfil e configurações, Nv\\. 1$');
    await waitDialog('Perfil e Configurações');
    await cdp.waitFor(`[...document.querySelectorAll('button')].some((b) => /Serif Newsreader/.test((b.innerText || '').replace(/\\s+/g, ' ')))`, 10000, 'Serif button in Settings');
    await sleep(300);
    const pressed = await cdp.evaluate(`(() => {
      const button = [...document.querySelectorAll('button[aria-pressed]')]
        .find((b) => /Serif Newsreader/.test((b.innerText || '').replace(/\\s+/g, ' ')));
      return button ? button.getAttribute('aria-pressed') : null;
    })()`);
    const storedFont = await cdp.evaluate(`(() => {
      try {
        const state = JSON.parse(localStorage.getItem('meta_personal_app_state_v2') || '{}');
        return state.profile ? state.profile.chatResponseFont || null : null;
      } catch { return null; }
    })()`);
    if (pressed !== 'true' || storedFont !== 'serif') throw new Error(`Serif não persistiu (aria-pressed=${pressed}, estado=${storedFont})`);
    await clickButton('^Fechar configurações$');
    await waitDialogGone('Perfil e Configurações');
  });
} catch (error) {
  record('Functional journeys', 'FAIL', error.message.split('\n')[0]);
  try { screenshot('functional-FAIL'); } catch { /* ignore */ }
} finally {
  fs.writeFileSync(artifactPath('functional-results.json'), JSON.stringify({ results, finishedAt: new Date().toISOString() }, null, 2));
  const failed = results.filter((entry) => entry.status !== 'PASS');
  console.log(`Functional journeys: ${results.length - failed.length}/${results.length} passed`);
  cdp?.close();
  process.exit(failed.length ? 1 : 0);
}
