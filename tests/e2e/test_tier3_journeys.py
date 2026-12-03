import json
import re
import unittest
from playwright.sync_api import sync_playwright, expect

from tests.e2e.helpers.server_harness import (
    EphemeralServer,
    get_local_storage,
    make_legacy_v2_state,
    new_isolated_context,
    route_ai_endpoints,
    seed_local_storage_before_load,
)
from tests.e2e.helpers.ui_helpers import (
    advance_from_step3_professions,
    complete_full_onboarding,
    complete_step2_name,
    complete_step3_profession,
    complete_step4_attributes,
    complete_step5_windows,
    complete_step6_customize,
    goto_onboarding_step2_name,
    open_app,
    select_profession_in_selector,
)


class Tier3JourneysTests(unittest.TestCase):
    server: EphemeralServer
    playwright: object
    browser: object

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = EphemeralServer().start()
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(headless=True)

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            if getattr(cls, "browser", None) is not None:
                cls.browser.close()
        finally:
            try:
                if getattr(cls, "playwright", None) is not None:
                    cls.playwright.stop()
            finally:
                if getattr(cls, "server", None) is not None:
                    cls.server.stop()

    def _new_page(self, color_scheme: str = "dark", viewport=None, seed_state=None):
        ctx = new_isolated_context(self.browser, color_scheme=color_scheme, viewport=viewport)
        if seed_state is not None:
            seed_local_storage_before_load(ctx, seed_state)
        page = ctx.new_page()
        page.set_default_timeout(3500)
        return ctx, page

    def test_t3_01_fresh_visitor_dark_os_full_onboarding_to_home_and_reload(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")

            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Lucas")
            complete_step3_profession(
                page,
                profession_label="Engenheiro(a) de software",
                suggestion_label="Revisar meu PR diff",
            )
            complete_step4_attributes(page, names=["Estudo", "Projetos Pessoais"])
            complete_step5_windows(page, days=["Seg", "Qua", "Sex"], duration="1 hora", period="Noite")
            complete_step6_customize(page, goal="Lançar MVP", sunday_reminder=True)

            expect(page.get_by_role("heading", name=re.compile(r"Lucas"))).to_be_visible()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
            expect(page.get_by_text("Lançar MVP")).to_be_visible()

            page.reload(wait_until="domcontentloaded")
            expect(page.get_by_role("heading", name=re.compile(r"Lucas"))).to_be_visible()
            expect(page.get_by_text("Lançar MVP")).to_be_visible()
            saved = get_local_storage(page)
            self.assertTrue(saved["onboardingCompleted"])
            self.assertEqual(saved["profile"]["name"], "Lucas")
            self.assertEqual(saved["profile"]["profession"], "software_engineering")
        finally:
            ctx.close()

    def test_t3_02_fresh_visitor_light_os_boot_and_live_system_theme_switch(self) -> None:
        ctx, page = self._new_page(color_scheme="light")
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")

            complete_full_onboarding(page, name="Clara", profession_label=None, goal=None)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")

            page.emulate_media(color_scheme="dark")
            page.wait_for_function(
                "() => document.documentElement.getAttribute('data-theme') === 'obsidian'",
                timeout=3000,
            )
            page.emulate_media(color_scheme="light")
            page.wait_for_function(
                "() => document.documentElement.getAttribute('data-theme') === 'sage'",
                timeout=3000,
            )
        finally:
            ctx.close()

    def test_t3_03_professions_dropdown_exploration_switching_and_custom_topic(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Pedro")

            # Scroll through 21 items down to Outro
            trigger = page.locator('[aria-haspopup="listbox"]').first
            trigger.click()
            outro = page.get_by_role("listbox").get_by_role("option", name="Outro", exact=True)
            outro.scroll_into_view_if_needed()
            expect(outro).to_be_visible()
            page.keyboard.press("Escape")

            select_profession_in_selector(page, "Engenharia")
            expect(page.get_by_text("Avaliar trade-offs de arquitetura")).to_be_visible()

            select_profession_in_selector(page, "Gestão de produtos")
            expect(page.get_by_text("Avaliar trade-offs de arquitetura")).to_be_hidden()

            page.get_by_role("button", name="Tenho meu próprio assunto").click()
            custom_input = page.locator(
                'input[placeholder*="assunto" i], input[placeholder*="foco" i], input[placeholder*="tema" i]'
            )
            if custom_input.count() > 0 and custom_input.first.is_visible():
                custom_input.first.fill("SaaS B2B")
            advance_from_step3_professions(page)
            complete_step4_attributes(page)
            complete_step5_windows(page)
            complete_step6_customize(page)

            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["profession"], "product_management")
        finally:
            ctx.close()

    def test_t3_04_onboarding_minimal_skip_path(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Bia")
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page, names=["Saúde"])
            complete_step5_windows(page, days=["Dom"], duration="30 min", period="Manhã")
            complete_step6_customize(page, goal="", sunday_reminder=False)

            expect(page.get_by_role("heading", name=re.compile(r"Bia"))).to_be_visible()
            expect(page.get_by_text('""')).to_be_hidden()

            nav = page.get_by_role("navigation", name="Navegação principal")
            nav.get_by_role("button", name="RPG").click()
            expect(page.get_by_role("heading", name="RPG & Loja")).to_be_visible()
            expect(page.get_by_text("Saúde")).to_be_visible()

            nav.get_by_role("button", name="Semana").click()
            expect(page.get_by_role("heading", name="Semana")).to_be_visible()

            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["weeklyReviewReminderEnabled"], False)
            enabled_days = [w["dayOfWeek"] for w in saved["freeWindows"] if w["enabled"]]
            self.assertEqual(enabled_days, [0])
        finally:
            ctx.close()

    def test_t3_05_step1_backup_json_restore_imports_legacy_user(self) -> None:
        legacy_backup = make_legacy_v2_state(name="Carlos", total_xp=320, coins=95)
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name="Já tenho conta ou backup").click()
            page.locator('input[type="file"]').first.set_input_files(
                {
                    "name": "carlos-backup.json",
                    "mimeType": "application/json",
                    "buffer": json.dumps(legacy_backup).encode("utf-8"),
                }
            )
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            expect(page.get_by_role("heading", name=re.compile(r"Carlos"))).to_be_visible()
            saved = get_local_storage(page)
            self.assertEqual(saved["totalXp"], 320)
            self.assertEqual(saved["profile"]["name"], "Carlos")
        finally:
            ctx.close()

    def test_t3_06_legacy_user_migration_enters_home_directly(self) -> None:
        legacy = make_legacy_v2_state(name="Gustavo", total_xp=210, coins=60)
        ctx, page = self._new_page(seed_state=legacy)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            expect(page.get_by_role("heading", name=re.compile(r"Gustavo"))).to_be_visible()
            expect(page.get_by_text("Revisar metas da semana")).to_be_visible()
        finally:
            ctx.close()

    def test_t3_07_rpg_and_week_reflect_onboarding_selections(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Diego")
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page, names=["Saúde", "Estudo"])
            complete_step5_windows(page, days=["Ter", "Qui"], duration="2 horas+", period="Tarde")
            complete_step6_customize(page)

            nav = page.get_by_role("navigation", name="Navegação principal")
            nav.get_by_role("button", name="RPG").click()
            expect(page.get_by_text("Saúde")).to_be_visible()
            expect(page.get_by_text("Estudo")).to_be_visible()

            nav.get_by_role("button", name="Semana").click()
            page.get_by_role("button", name="Configurar janelas livres da semana").click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            expect(dialog).to_be_visible()

            saved = get_local_storage(page)
            enabled_days = sorted([w["dayOfWeek"] for w in saved["freeWindows"] if w["enabled"]])
            self.assertEqual(enabled_days, [2, 4])
        finally:
            ctx.close()

    def test_t3_08_replay_onboarding_from_settings_preserves_progress(self) -> None:
        seed = make_legacy_v2_state(name="Ana", total_xp=450, coins=120, theme="obsidian")
        seed["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=seed)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Rever tela de boas-vindas").click()

            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Ana")
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page)
            complete_step5_windows(page)
            complete_step6_customize(
                page, goal="Correr 5km", theme_button_regex=r"Terracota"
            )

            self.assertEqual(page.locator("html").get_attribute("data-theme"), "terracotta")
            saved = get_local_storage(page)
            self.assertEqual(saved["totalXp"], 450)
            self.assertEqual(saved["coins"], 120)
            self.assertEqual(len(saved["missions"]), 1)
            self.assertEqual(len(saved["habits"]), 1)
            self.assertEqual(saved["profile"]["primaryGoal"], "Correr 5km")
        finally:
            ctx.close()

    def test_t3_09_settings_profissoes_subtab_to_orion_chat_and_reload(self) -> None:
        seed = make_legacy_v2_state(name="Ana", theme="obsidian")
        seed["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=seed)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Profissões", exact=True).click()
            select_profession_in_selector(page, "Ciência de dados")

            # Click the first mini-suggestion card rendered inside Profissões tab
            suggestion_cards = dialog.locator('button:not([aria-label="Fechar configurações"])').filter(
                has_not_text=re.compile(
                    r"^(Fechar|Perfil & Temas|Profissões|Janelas Livres|Ciência de dados|Tenho meu próprio assunto|Configurar depois)$"
                )
            )
            expect(suggestion_cards.first).to_be_visible()
            suggestion_cards.first.click()

            expect(dialog).to_be_hidden(timeout=3000)
            page.wait_for_timeout(400)
            self.assertGreaterEqual(len(captured["chat"]), 1)
            self.assertEqual(captured["chat"][0].get("userProfession"), "Ciência de dados")

            page.reload(wait_until="domcontentloaded")
            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["profession"], "data_science")
        finally:
            ctx.close()

    def test_t3_10_home_welcome_banner_launch_and_dismiss_persistence(self) -> None:
        seed = make_legacy_v2_state(name="Lucas", theme="obsidian")
        seed["onboardingCompleted"] = True
        seed["profile"]["primaryGoal"] = "Estudar TypeScript"
        seed["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=seed)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            expect(page.get_by_text("Estudar TypeScript")).to_be_visible()

            banner_cta = page.locator(
                '[data-testid="welcome-goal-banner"] button, [aria-label*="meta" i] button'
            ).filter(has_text=re.compile(r"Orion|Começar|Planejar|Transformar|Criar", re.I)).first
            banner_cta.click()
            page.wait_for_timeout(400)
            self.assertTrue(len(captured["chat"]) >= 1 or len(captured["plan"]) >= 1)
            if captured["chat"]:
                self.assertEqual(captured["chat"][0].get("userPrimaryGoal"), "Estudar TypeScript")

            nav = page.get_by_role("navigation", name="Navegação principal")
            nav.get_by_role("button", name="Home").click()
            dismiss_btn = page.get_by_role(
                "button", name=re.compile(r"Dispensar|Fechar meta|Ocultar meta", re.I)
            ).first
            if dismiss_btn.is_visible():
                dismiss_btn.click()
            page.reload(wait_until="domcontentloaded")
            expect(page.get_by_text("Estudar TypeScript")).to_be_hidden()
        finally:
            ctx.close()

    def test_t3_11_chat_empty_state_marketing_grill_me_suggestion(self) -> None:
        seed = make_legacy_v2_state(name="Lucas", theme="obsidian")
        seed["onboardingCompleted"] = True
        seed["profile"]["profession"] = "marketing"
        ctx, page = self._new_page(seed_state=seed)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            expect(page.get_by_text("Montar minha rotina perfeita (Grill-Me)")).to_be_visible()

            # Click the Grill-Me marketing suggestion if present, or any marketing suggestion
            grill_marketing = page.get_by_role(
                "button", name=re.compile(r"funil|campanha|posicionamento", re.I)
            ).first
            expect(grill_marketing).to_be_visible()
            grill_marketing.click()
            page.wait_for_timeout(400)
            self.assertEqual(len(captured["chat"]), 1)
            self.assertEqual(captured["chat"][0].get("userProfession"), "Marketing")
        finally:
            ctx.close()

    def test_t3_12_reset_app_limpar_exemplos_vs_zerar_tudo(self) -> None:
        seed = make_legacy_v2_state(name="Lucas", total_xp=150, coins=50, theme="obsidian")
        seed["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=seed)
        try:
            open_app(page, self.server.base_url)
            # 1) Limpar exemplos keeps user in app without onboarding trap
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Começar do zero").click()
            dialog.get_by_role("button", name=re.compile(r"Limpar exemplos")).click()
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            expect(page.get_by_role("button", name="Começar agora")).to_be_hidden()

            # 2) Zerar absolutamente tudo resets back to onboarding
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Começar do zero").click()
            dialog.get_by_role("button", name="Zerar absolutamente tudo").click()
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
