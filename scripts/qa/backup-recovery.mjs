#!/usr/bin/env node
/**
 * META 3.0 end-to-end encrypted backup/recovery regression (local synthetic QA only).
 *
 * Covers: synthetic records -> encrypted backup -> export -> checksum verification ->
 * state mutation -> wrong passphrase rejection -> tampered file rejection ->
 * decrypt/preview -> restore -> canonical snapshot comparison -> reload persistence.
 *
 * Prerequisites: loopback QA backend (scripts/qa/run-qa-backend.mjs or the local QA stack)
 * and QA_API_KEY or QA_ENV_FILE. See local-web-harness.mjs for environment variables.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  artifactDir,
  completeOnboarding,
  launchBrowser,
  monitorPage,
  newQaContext,
  overflowReport,
  readQaConfig,
  shot,
} from './local-web-harness.mjs';

const config = readQaConfig();
const dir = artifactDir('backup-recovery', config.artifactRoot);
const report = { startedAt: new Date().toISOString(), results: [], screenshots: [], technical: {} };
const results = report.results;
const check = (name, status, detail = '') => {
  results.push({ name, status, detail });
  console.log(`[${status}] ${name}${detail ? ` — ${String(detail).slice(0, 240)}` : ''}`);
};
const settle = (page, ms = 600) => page.waitForTimeout(ms);
const PASS = 'Sup3r-Secreta-Backup-QA-2026!';
const STATE_KEY = 'meta_personal_app_state_v2';
const SNAPSHOT_KEYS = [
  'profile', 'totalXp', 'coins', 'lifetimeCompleted', 'attributes', 'missions', 'habits',
  'rewards', 'redemptions', 'freeWindows', 'sundayReviews', 'focusSessions', 'weeklyHistory', 'orionMemories',
];
const pickState = (state) => Object.fromEntries(SNAPSHOT_KEYS.map((key) => [key, state?.[key]]));
const canonical = (value) => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
};
const sameSnapshot = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const logShot = (page, name) => shot(page, dir, name).then((file) => report.screenshots.push(file));

const browser = await launchBrowser();
try {
  const context = await newQaContext(browser, config, { viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const mon = monitorPage(page, config.baseUrl);
  await page.goto(config.baseUrl, { waitUntil: 'networkidle' });
  await completeOnboarding(page, { goal: 'Validar backup criptografado completo' });
  await settle(page, 800);

  const state = async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), STATE_KEY);
  const settings = () => page.locator('[role="dialog"][aria-label^="Perfil e Configura"]');
  const openSettings = async () => {
    await page.locator('button[aria-label*="Abrir perfil"]').first().click();
    await settings().waitFor({ timeout: 8000 });
    await settle(page, 400);
  };
  const closeSettings = async () => {
    await page.locator('button[aria-label*="Fechar configura"]').first().click();
    await settings().waitFor({ state: 'detached', timeout: 6000 });
    await settle(page, 400);
  };
  const feedback = () => page.locator('[data-testid="backup-feedback-message"]');
  const cardFor = (label) => page.getByText(label, { exact: true }).locator('xpath=ancestor::div[.//button[normalize-space()="Exportar"]][1]');

  // ---- Synthetic records in multiple modules ----
  try {
    await page.getByRole('button', { name: 'Missão', exact: true }).first().click();
    const mission = page.getByRole('dialog', { name: 'Nova missão' });
    await mission.getByPlaceholder(/30 min de inglês/).fill('Missão Backup QA');
    await mission.getByRole('button', { name: 'Criar missão' }).click();
    await mission.waitFor({ state: 'detached', timeout: 6000 });
    await settle(page, 500);
    await page.getByRole('button', { name: 'Criar hábito' }).click();
    const habit = page.getByRole('dialog', { name: 'Gerenciar hábitos diários' });
    await habit.getByPlaceholder(/Dormir antes das 23h/).fill('Hábito Backup QA');
    await habit.getByRole('button', { name: 'Adicionar hábito' }).click();
    await settle(page, 400);
    await habit.getByRole('button', { name: 'Fechar', exact: true }).click();
    await habit.waitFor({ state: 'detached', timeout: 5000 });
    await settle(page, 500);
    const snapshot = await state();
    if (!snapshot.missions.some((x) => x.title === 'Missão Backup QA') || !snapshot.habits.some((x) => x.title === 'Hábito Backup QA')) {
      throw new Error('registros sintéticos não foram criados');
    }
    check('Criar registros sintéticos em módulos diferentes (perfil, missão, hábito)', 'PASS', `perfil="${snapshot.profile.name}", meta="${snapshot.profile.primaryGoal}", missões=${snapshot.missions.length}, hábitos=${snapshot.habits.length}`);
  } catch (error) {
    check('Criar registros sintéticos em módulos diferentes', 'FAIL', error.message.split('\n')[0]);
  }

  const backupLabel = `QA Backup ${Date.now().toString(36).slice(-4)}`;
  const originalFile = path.join(dir, 'backup-original.metabackup.json');
  let originalSnapshot = null;

  // ---- Create encrypted backup ----
  try {
    await openSettings();
    await page.getByPlaceholder(/Rótulo opcional/).scrollIntoViewIfNeeded();
    await page.getByPlaceholder(/Rótulo opcional/).fill(backupLabel);
    await page.locator('[data-testid="backup-passphrase-input"]').fill(PASS);
    await page.locator('[data-testid="backup-create-button"]').click();
    await feedback().waitFor({ timeout: 20000 });
    await settle(page, 800);
    const message = (await feedback().innerText()).replace(/\s+/g, ' ');
    if (!/Backup criptografado \(AES-256-GCM\)/i.test(message)) throw new Error(`feedback inesperado: ${message}`);
    await cardFor(backupLabel).waitFor({ timeout: 6000 });
    originalSnapshot = pickState(await state());
    report.technical.backupLabel = backupLabel;
    await logShot(page, '01-backup-created');
    check('Criar backup criptografado (AES-256-GCM) com dados sintéticos', 'PASS', message);
  } catch (error) {
    check('Criar backup criptografado (AES-256-GCM)', 'FAIL', error.message.split('\n')[0]);
  }

  // ---- Export + inspect envelope ----
  let envelope = null;
  try {
    const card = cardFor(backupLabel);
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }),
      card.getByRole('button', { name: 'Exportar' }).click(),
    ]);
    await download.saveAs(originalFile);
    const raw = fs.readFileSync(originalFile, 'utf8');
    envelope = JSON.parse(raw);
    // The user-chosen label is intentionally plaintext metadata; payload fields must be encrypted.
    const plaintextLeak = raw.includes('Missão Backup QA') || raw.includes('Hábito Backup QA') || raw.includes('QA Sintético')
      || raw.includes('Validar backup criptografado') || raw.includes('Missão Pós-Backup QA');
    report.technical.envelope = {
      bytes: fs.statSync(originalFile).size,
      keys: Object.keys(envelope).slice(0, 16),
      format: envelope.format || envelope.schema || envelope.version || null,
      plaintextLeak,
    };
    if (plaintextLeak) throw new Error('dados sintéticos aparecem em texto claro no backup exportado');
    if (!raw.includes('META_ENCRYPTED_BACKUP_V2')) throw new Error('formato META_ENCRYPTED_BACKUP_V2 ausente');
    check('Exportar backup criptografado sem plaintext', 'PASS', `${report.technical.envelope.bytes} bytes; formato META_ENCRYPTED_BACKUP_V2; sem títulos/segredos em claro`);
  } catch (error) {
    check('Exportar backup criptografado sem plaintext', 'FAIL', error.message.split('\n')[0]);
  }

  // ---- Outer integrity verification ----
  try {
    await cardFor(backupLabel).getByRole('button', { name: 'Verificar' }).click();
    await settle(page, 900);
    const message = (await feedback().innerText()).replace(/\s+/g, ' ');
    if (!/íntegro|integridade|válido|verificad/i.test(message)) throw new Error(`feedback de integridade inesperado: ${message}`);
    check('Validar integridade do backup (checksum externo)', 'PASS', message);
  } catch (error) {
    check('Validar integridade do backup (checksum externo)', 'FAIL', error.message.split('\n')[0]);
  }

  // ---- Mutate state after backup ----
  let mutatedSnapshot = null;
  try {
    await closeSettings();
    await page.getByRole('button', { name: 'Missão', exact: true }).first().click();
    const mission = page.getByRole('dialog', { name: 'Nova missão' });
    await mission.getByPlaceholder(/30 min de inglês/).fill('Missão Pós-Backup QA');
    await mission.getByRole('button', { name: 'Criar missão' }).click();
    await mission.waitFor({ state: 'detached', timeout: 6000 });
    await settle(page, 500);
    await page.getByText('Missão Backup QA').first().click();
    const edit = page.getByRole('dialog', { name: 'Editar missão' });
    await edit.waitFor({ timeout: 6000 });
    await edit.getByRole('button', { name: 'Excluir missão' }).click();
    await edit.waitFor({ state: 'detached', timeout: 6000 });
    await settle(page, 500);
    await page.getByRole('button', { name: 'Concluir hábito "Hábito Backup QA"' }).click();
    await settle(page, 600);
    mutatedSnapshot = pickState(await state());
    if (mutatedSnapshot.missions.some((x) => x.title === 'Missão Backup QA')) throw new Error('missão original não foi removida');
    if (!mutatedSnapshot.missions.some((x) => x.title === 'Missão Pós-Backup QA')) throw new Error('missão pós-backup não foi criada');
    if (!mutatedSnapshot.habits.find((x) => x.title === 'Hábito Backup QA')?.completedDates?.length) throw new Error('hábito não foi concluído');
    check('Alterar estado após o backup (adicionar, excluir e concluir registros)', 'PASS', 'Missão original excluída, missão pós-backup criada, hábito concluído');
  } catch (error) {
    check('Alterar estado após o backup', 'FAIL', error.message.split('\n')[0]);
  }

  await openSettings();
  await page.locator('[data-testid="backup-recovery-center"]').scrollIntoViewIfNeeded().catch(() => {});

  // ---- Wrong passphrase must be rejected and preserve data ----
  try {
    await cardFor(backupLabel).getByRole('button', { name: 'Restaurar' }).click();
    const unlock = page.locator('[data-testid="backup-unlock-secret-input"]');
    await unlock.waitFor({ timeout: 6000 });
    await unlock.fill('Senha-Errada-QA-2026!');
    await page.locator('[data-testid="backup-preview-button"]').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="backup-feedback-message"]');
      return el && /senha|incorret|inválid|falha|não foi possível/i.test(el.textContent || '');
    }, { timeout: 20000 });
    const message = (await feedback().innerText()).replace(/\s+/g, ' ');
    if (await page.locator('[data-testid="backup-confirm-restore-button"]').count()) throw new Error('pré-visualização foi aberta com senha errada');
    if (!sameSnapshot(pickState(await state()), mutatedSnapshot)) throw new Error('estado foi alterado após senha errada');
    await logShot(page, '02-wrong-passphrase-rejected');
    check('Rejeitar senha incorreta e preservar dados', 'PASS', message);
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await settle(page, 400);
  } catch (error) {
    check('Rejeitar senha incorreta e preservar dados', 'FAIL', error.message.split('\n')[0]);
  }

  // ---- Tampered file must be rejected and preserve data ----
  try {
    if (!envelope) throw new Error('envelope original indisponível');
    const tampered = JSON.parse(JSON.stringify(envelope));
    let flipped = false;
    const mutate = (obj) => {
      if (!obj || typeof obj !== 'object' || flipped) return;
      for (const [key, value] of Object.entries(obj)) {
        if (flipped) return;
        if (typeof value === 'string' && value.length > 24 && /cipher|data|tag|iv|salt|hash|digest|integrity|hmac/i.test(key)) {
          const idx = Math.floor(value.length / 2);
          obj[key] = value.slice(0, idx) + (value[idx] === 'A' ? 'B' : 'A') + value.slice(idx + 1);
          flipped = true;
          report.technical.tamperedField = key;
          return;
        }
        if (typeof value === 'object') mutate(value);
      }
    };
    mutate(tampered);
    if (!flipped) throw new Error('nenhum campo criptográfico encontrado para adulterar');
    const tamperedFile = path.join(dir, 'backup-tampered.metabackup.json');
    fs.writeFileSync(tamperedFile, JSON.stringify(tampered, null, 2));
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 8000 }),
      page.getByRole('button', { name: 'Abrir arquivo' }).click(),
    ]);
    await chooser.setFiles(tamperedFile);
    await page.locator('[data-testid="backup-unlock-secret-input"]').waitFor({ timeout: 6000 });
    await page.locator('[data-testid="backup-unlock-secret-input"]').fill(PASS);
    await page.locator('[data-testid="backup-preview-button"]').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="backup-feedback-message"]');
      return el && /adulterad|integridade|checksum|corromp|inválid|falha|não foi possível|autentica/i.test(el.textContent || '');
    }, { timeout: 20000 });
    const message = (await feedback().innerText()).replace(/\s+/g, ' ');
    if (await page.locator('[data-testid="backup-confirm-restore-button"]').count()) throw new Error('pré-visualização foi aberta com arquivo adulterado');
    if (!sameSnapshot(pickState(await state()), mutatedSnapshot)) throw new Error('estado foi alterado após arquivo adulterado');
    await logShot(page, '03-tampered-file-rejected');
    check('Rejeitar arquivo adulterado e preservar dados', 'PASS', `campo="${report.technical.tamperedField}"; ${message}`);
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await settle(page, 400);
  } catch (error) {
    check('Rejeitar arquivo adulterado e preservar dados', 'FAIL', error.message.split('\n')[0]);
  }

  // ---- Correct passphrase: decrypt -> preview -> restore -> compare ----
  try {
    await cardFor(backupLabel).getByRole('button', { name: 'Restaurar' }).click();
    const unlock = page.locator('[data-testid="backup-unlock-secret-input"]');
    await unlock.waitFor({ timeout: 6000 });
    await unlock.fill(PASS);
    await page.locator('[data-testid="backup-preview-button"]').click();
    const confirm = page.locator('[data-testid="backup-confirm-restore-button"]');
    await confirm.waitFor({ timeout: 20000 });
    const centerText = (await page.locator('[data-testid="backup-recovery-center"]').innerText()).replace(/\s+/g, ' ');
    if (!/Schema v2/.test(centerText) || !/AES-256-GCM/.test(centerText)) throw new Error('pré-visualização não indicou Schema v2/AES-256-GCM');
    const previewInfo = centerText.match(/Schema v2.{0,80}/)?.[0] || 'Schema v2';
    await logShot(page, '04-restore-preview');
    check('Descriptografar e pré-visualizar backup (senha correta)', 'PASS', previewInfo.slice(0, 140));

    await confirm.click();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="backup-feedback-message"]');
      return el && /Restauração concluída/i.test(el.textContent || '');
    }, { timeout: 30000 });
    const message = (await feedback().innerText()).replace(/\s+/g, ' ');
    await settle(page, 900);
    await closeSettings();
    await settle(page, 900);

    const restored = await state();
    const restoredSnapshot = pickState(restored);
    if (!restored.missions.some((x) => x.title === 'Missão Backup QA')) throw new Error('missão original não voltou após restauração');
    if (restored.missions.some((x) => x.title === 'Missão Pós-Backup QA')) throw new Error('missão pós-backup permaneceu após restauração');
    const habit = restored.habits.find((x) => x.title === 'Hábito Backup QA');
    if (!habit || habit.completedDates?.length) throw new Error('hábito não voltou ao estado anterior ao backup');
    if (!sameSnapshot(restoredSnapshot, originalSnapshot)) {
      const diff = SNAPSHOT_KEYS.filter((k) => JSON.stringify(canonical(restoredSnapshot[k])) !== JSON.stringify(canonical(originalSnapshot[k])));
      throw new Error(`estado restaurado difere do original nos domínios: ${diff.join(', ')}`);
    }
    await logShot(page, '05-after-restore');

    await page.reload({ waitUntil: 'networkidle' });
    await settle(page, 1000);
    if (!(await page.getByText('Missão Backup QA').count()) || (await page.getByText('Missão Pós-Backup QA').count())) throw new Error('restauração não persistiu após reload');
    if (!(await page.getByRole('button', { name: 'Concluir hábito "Hábito Backup QA"' }).count())) throw new Error('hábito restaurado não persistiu após reload');
    const persisted = pickState(await state());
    if (!sameSnapshot(persisted, originalSnapshot)) {
      const diff = SNAPSHOT_KEYS.filter((k) => JSON.stringify(canonical(persisted[k])) !== JSON.stringify(canonical(originalSnapshot[k])));
      throw new Error(`estado restaurado após reload difere do original nos domínios: ${diff.join(', ')}`);
    }
    check('Restaurar backup completo e comparar antes/depois (inclusive após reload)', 'PASS', `snapshot idêntico em ${SNAPSHOT_KEYS.length} domínios; ${message.slice(0, 120)}`);
  } catch (error) {
    check('Restaurar backup completo e comparar antes/depois', 'FAIL', error.message.split('\n')[0]);
    await logShot(page, '99-restore-failure').catch(() => {});
  }

  const errors = mon.snapshot();
  report.runtimeErrors = errors;
  const runtimeTotal = errors.consoleErrors.length + errors.pageErrors.length + errors.failedRequests.length + errors.badResponses.length;
  check('Sem erros de runtime/console/API durante o ciclo de backup', runtimeTotal === 0 ? 'PASS' : 'FAIL', runtimeTotal ? JSON.stringify(errors).slice(0, 240) : '0 erros');
  report.overflow = await overflowReport(page);
} catch (error) {
  report.fatal = error.message;
  check('Auditoria de backup', 'FAIL', error.message.split('\n')[0]);
} finally {
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  const failed = results.filter((result) => result.status !== 'PASS');
  console.log(`Backup/recovery: ${results.length - failed.length}/${results.length} passed`);
  console.log(`Evidence: ${dir}`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
}
