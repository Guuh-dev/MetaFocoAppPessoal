import json
import re
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

from tests.e2e.helpers.server_harness import (
    EphemeralServer,
    clear_local_storage,
    get_local_storage,
    make_legacy_v2_state,
    new_isolated_context,
    route_ai_endpoints,
    seed_local_storage_before_load,
)
from tests.e2e.helpers.ui_helpers import (
    EXPECTED_21_PROFESSIONS,
    advance_from_step3_professions,
    complete_full_onboarding,
    complete_step2_name,
    complete_step3_profession,
    complete_step4_attributes,
    complete_step5_windows,
    get_profession_trigger,
    goto_onboarding_step2_name,
    open_app,
    select_profession_in_selector,
)


class Tier2DomIntegrationTests(unittest.TestCase):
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

    def _reach_step3_professions(self, page, name: str = "Lucas") -> None:
        open_app(page, self.server.base_url)
        goto_onboarding_step2_name(page)
        complete_step2_name(page, name)
        expect(page.get_by_role("heading", name="Que tipo de trabalho você faz?")).to_be_visible(
            timeout=2500
        )

    # -----------------------------------------------------------------------
    # Feature 1: Theme Resolution, Anti-FOUC & Computed Tokens (T2-01 .. T2-05)
    # -----------------------------------------------------------------------

    def test_t2_01_fresh_dark_os_boots_obsidian(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
            self.assertEqual(
                page.locator('meta[name="theme-color"]').get_attribute("content"), "#111312"
            )
            bg_app = page.evaluate(
                "getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim()"
            )
            self.assertEqual(bg_app.upper(), "#111312")
        finally:
            ctx.close()

    def test_t2_02_fresh_light_os_boots_sage(self) -> None:
        ctx, page = self._new_page(color_scheme="light")
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            self.assertEqual(
                page.locator('meta[name="theme-color"]').get_attribute("content"), "#FAF8F5"
            )
            bg_app = page.evaluate(
                "getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim()"
            )
            self.assertEqual(bg_app.upper(), "#FAF8F5")
        finally:
            ctx.close()

    def test_t2_03_fresh_no_preference_defaults_obsidian(self) -> None:
        ctx, page = self._new_page(color_scheme="no-preference")
        try:
            page.add_init_script(
                "const orig = window.matchMedia;"
                "window.matchMedia = (q) => q.includes('prefers-color-scheme: light') "
                "? { matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false } "
                ": orig(q);"
            )
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
        finally:
            ctx.close()

    def test_t2_04_anti_fouc_sets_data_theme_before_react_mount(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            # Capture data-theme on <html> at DOMContentLoaded synchronously
            page.add_init_script(
                "window.__earlyTheme = null;"
                "document.addEventListener('DOMContentLoaded', () => {"
                "  window.__earlyTheme = document.documentElement.getAttribute('data-theme');"
                "});"
            )
            open_app(page, self.server.base_url)
            early = page.evaluate("window.__earlyTheme")
            self.assertEqual(early, "obsidian")
        finally:
            ctx.close()

    def test_t2_05_onboarding_and_terracotta_css_tokens(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            open_app(page, self.server.base_url)
            accent = page.evaluate(
                "getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()"
            )
            self.assertEqual(accent.upper(), "#5EEAD4")
            self.assertNotEqual(accent.upper(), "#D97757")

            # Verify terracotta forces color-scheme: light even under dark OS
            page.evaluate("document.documentElement.setAttribute('data-theme', 'terracotta')")
            cs = page.evaluate("getComputedStyle(document.documentElement).colorScheme")
            self.assertEqual(cs, "light")
        finally:
            ctx.close()

    # -----------------------------------------------------------------------
    # Feature 4: ProfessionSelector UI (T2-06 .. T2-14)
    # -----------------------------------------------------------------------

    def test_t2_06_professions_initial_unselected_copy(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            expect(page.get_by_role("heading", name="Que tipo de trabalho você faz?")).to_be_visible()
            trigger = get_profession_trigger(page)
            expect(trigger).to_contain_text("Selecione sua área de atuação")
            expect(page.get_by_role("button", name="Configurar depois")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_07_professions_dropdown_renders_21_options_in_exact_order(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            get_profession_trigger(page).click()
            listbox = page.get_by_role("listbox")
            expect(listbox).to_be_visible()
            options = listbox.get_by_role("option")
            self.assertEqual(options.count(), 21)
            actual_labels = [options.nth(i).inner_text().strip() for i in range(21)]
            self.assertEqual(actual_labels, EXPECTED_21_PROFESSIONS)
        finally:
            ctx.close()

    def test_t2_08_professions_dropdown_is_vertically_scrollable(self) -> None:
        ctx, page = self._new_page(viewport={"width": 360, "height": 640})
        try:
            self._reach_step3_professions(page)
            get_profession_trigger(page).click()
            listbox = page.get_by_role("listbox")
            expect(listbox).to_be_visible()
            metrics = listbox.evaluate(
                "el => ({ scrollH: el.scrollHeight, clientH: el.clientHeight })"
            )
            self.assertGreater(metrics["scrollH"], metrics["clientH"])
            overflow = page.evaluate(
                "document.documentElement.scrollWidth <= window.innerWidth"
            )
            self.assertTrue(overflow)
        finally:
            ctx.close()

    def test_t2_09_swe_selection_renders_exact_3_cards_and_footer(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            select_profession_in_selector(page, "Engenheiro(a) de software")
            for label in [
                "Revisar meu PR diff",
                "Explicar um padrão de código",
                "Depurar um stack trace",
            ]:
                expect(page.get_by_role("button", name=re.compile(re.escape(label)))).to_be_visible()
            expect(page.get_by_role("button", name="Tenho meu próprio assunto")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_10_engineering_selection_renders_exact_3_cards_and_footer(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            select_profession_in_selector(page, "Engenharia")
            for label in [
                "Depurar comportamento inesperado",
                "Redigir um documento técnico",
                "Avaliar trade-offs de arquitetura",
            ]:
                expect(page.get_by_role("button", name=re.compile(re.escape(label)))).to_be_visible()
            expect(page.get_by_role("button", name="Tenho meu próprio assunto")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_11_switching_profession_swaps_cards_cleanly(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            select_profession_in_selector(page, "Engenharia")
            expect(page.get_by_text("Avaliar trade-offs de arquitetura")).to_be_visible()
            select_profession_in_selector(page, "Design")
            expect(page.get_by_text("Avaliar trade-offs de arquitetura")).to_be_hidden()
            # Design renders 3 distinct suggestion buttons (none from Engenharia)
            expect(page.get_by_role("button", name="Tenho meu próprio assunto")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_12_configurar_depois_skips_profession_to_step4(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            page.get_by_role("button", name="Configurar depois").click()
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_13_tenho_meu_proprio_assunto_allows_custom_topic(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            select_profession_in_selector(page, "Marketing")
            page.get_by_role("button", name="Tenho meu próprio assunto").click()
            # Either reveals a custom topic input or advances cleanly to Step 4
            custom_input = page.locator(
                'input[placeholder*="assunto" i], input[placeholder*="foco" i], input[placeholder*="tema" i]'
            )
            if custom_input.count() > 0 and custom_input.first.is_visible():
                custom_input.first.fill("Growth para SaaS B2B")
                advance_from_step3_professions(page)
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_14_escape_and_outside_click_close_profession_listbox(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            trigger = get_profession_trigger(page)
            trigger.click()
            listbox = page.get_by_role("listbox")
            expect(listbox).to_be_visible()
            page.keyboard.press("Escape")
            expect(listbox).to_be_hidden()
            self.assertEqual(trigger.get_attribute("aria-expanded"), "false")

            trigger.click()
            expect(listbox).to_be_visible()
            page.get_by_role("heading", name="Que tipo de trabalho você faz?").click()
            expect(listbox).to_be_hidden()
        finally:
            ctx.close()

    # -----------------------------------------------------------------------
    # Feature 5: 6-Step Onboarding Flow (T2-15 .. T2-27)
    # -----------------------------------------------------------------------

    def test_t2_15_step1_welcome_copy_and_cta_elements(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_text("O sistema para quem executa de verdade")).to_be_visible()
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
            expect(page.get_by_text("OU", exact=True)).to_be_visible()
            expect(page.get_by_role("button", name="Já tenho conta ou backup")).to_be_visible()
            expect(
                page.get_by_text("Seus dados ficam salvos e seu progresso nunca zera.")
            ).to_be_visible()
        finally:
            ctx.close()

    def test_t2_16_step1_backup_button_opens_recovery_panel(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name="Já tenho conta ou backup").click()
            expect(page.locator('input[type="file"]')).to_be_attached()
        finally:
            ctx.close()

    def test_t2_17_step1_invalid_json_import_shows_error_and_stays_on_step1(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name="Já tenho conta ou backup").click()
            file_input = page.locator('input[type="file"]').first
            file_input.set_input_files(
                {
                    "name": "broken.json",
                    "mimeType": "application/json",
                    "buffer": b'{"broken": true}',
                }
            )
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
            expect(page.locator('[role="status"], [role="alert"], .toast').first).to_be_visible()
        finally:
            ctx.close()

    def test_t2_18_step2_name_validation_blocks_short_input(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            name_input = goto_onboarding_step2_name(page)
            expect(page.get_by_role("heading", name="Qual é o seu nome?")).to_be_visible()
            expect(page.get_by_text("O Orion vai chamar você por este nome")).to_be_visible()
            cont = page.get_by_role("button", name="Continuar")
            expect(cont).to_be_disabled()
            name_input.fill("A")
            expect(cont).to_be_disabled()
            name_input.press("Enter")
            # Must still be on Step 2
            expect(page.get_by_role("heading", name="Qual é o seu nome?")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_19_step2_name_valid_enables_cta_and_enter_advances(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            name_input = goto_onboarding_step2_name(page)
            name_input.fill("Ana")
            cont = page.get_by_role("button", name="Continuar")
            expect(cont).to_be_enabled()
            name_input.press("Enter")
            expect(page.get_by_role("heading", name="Que tipo de trabalho você faz?")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_20_step2_keyboard_safe_short_viewport_360x420(self) -> None:
        ctx, page = self._new_page(viewport={"width": 360, "height": 420})
        try:
            open_app(page, self.server.base_url)
            name_input = goto_onboarding_step2_name(page)
            name_input.click()
            name_input.fill("Rafael")
            cont = page.get_by_role("button", name="Continuar")
            input_box = name_input.bounding_box()
            cont_box = cont.bounding_box()
            self.assertIsNotNone(input_box)
            self.assertIsNotNone(cont_box)
            self.assertLessEqual(input_box["y"] + input_box["height"], 420)
            self.assertLessEqual(cont_box["y"] + cont_box["height"], 420)
        finally:
            ctx.close()

    def test_t2_21_step4_rpg_attributes_copy_and_4_options(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()
            for opt in ["Negócio / Carreira", "Estudo", "Saúde", "Projetos Pessoais"]:
                expect(page.get_by_text(opt)).to_be_visible()
        finally:
            ctx.close()

    def test_t2_22_step4_enforces_minimum_one_attribute(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()
            # Try unchecking all 4 options
            for opt in ["Negócio / Carreira", "Estudo", "Saúde", "Projetos Pessoais"]:
                row = page.locator(
                    f'[role="checkbox"]:has-text("{opt}"), button:has-text("{opt}")'
                ).first
                if row.get_attribute("aria-checked") == "true":
                    row.click()
            checked_count = page.locator('[role="checkbox"][aria-checked="true"]').count()
            cont_disabled = page.get_by_role("button", name="Continuar").is_disabled()
            self.assertTrue(checked_count >= 1 or cont_disabled)
        finally:
            ctx.close()

    def test_t2_23_step5_free_windows_copy_and_controls(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page)
            expect(page.get_by_role("heading", name="Qual é a sua janela real?")).to_be_visible()
            for day in ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]:
                expect(page.get_by_role("button", name=day, exact=True)).to_be_visible()
            for dur in ["30 min", "1 hora", "2 horas+"]:
                expect(page.get_by_role("button", name=dur, exact=True)).to_be_visible()
            for period in ["Manhã", "Tarde", "Noite"]:
                expect(page.get_by_role("button", name=period, exact=True)).to_be_visible()
        finally:
            ctx.close()

    def test_t2_24_step5_enforces_minimum_one_day(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page)
            for day in ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]:
                btn = page.get_by_role("button", name=day, exact=True)
                if btn.get_attribute("aria-pressed") == "true":
                    btn.click()
            active_days = page.locator('button[aria-pressed="true"]').filter(
                has_text=re.compile(r"^(Seg|Ter|Qua|Qui|Sex|Sáb|Dom)$")
            ).count()
            cont_disabled = page.get_by_role("button", name="Continuar").is_disabled()
            self.assertTrue(active_days >= 1 or cont_disabled)
        finally:
            ctx.close()

    def test_t2_25_step6_customize_copy_sunday_switch_on_and_empty_goal_allowed(self) -> None:
        ctx, page = self._new_page()
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page)
            complete_step5_windows(page)
            expect(page.get_by_role("heading", name="Deixe o META com a sua cara")).to_be_visible()
            sw = page.get_by_role("switch").first
            expect(sw).to_be_visible()
            self.assertEqual(sw.get_attribute("aria-checked"), "true")
            expect(page.get_by_role("button", name="Entrar no META")).to_be_enabled()
        finally:
            ctx.close()

    def test_t2_26_step6_theme_pills_preview_live_on_document(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            self._reach_step3_professions(page)
            complete_step3_profession(page, profession_label=None)
            complete_step4_attributes(page)
            complete_step5_windows(page)
            page.get_by_role("button", name=re.compile(r"Sálvia", re.I)).first.click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            page.get_by_role("button", name=re.compile(r"Obsidiana", re.I)).first.click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
        finally:
            ctx.close()

    def test_t2_27_back_navigation_preserves_entered_state(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Maria")
            select_profession_in_selector(page, "Design")
            advance_from_step3_professions(page)
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()
            page.get_by_role("button", name="Voltar").click()
            expect(get_profession_trigger(page)).to_contain_text("Design")
            page.get_by_role("button", name="Voltar").click()
            expect(page.get_by_placeholder("Digite seu nome")).to_have_value("Maria")
        finally:
            ctx.close()

    # -----------------------------------------------------------------------
    # Feature 6: App Boot, Live OS Sync & ProfileSettings (T2-28 .. T2-37)
    # -----------------------------------------------------------------------

    def test_t2_28_fresh_visitor_auto_shows_onboarding_without_bottom_nav(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_hidden()
        finally:
            ctx.close()

    def test_t2_29_legacy_user_skips_onboarding_directly_to_home(self) -> None:
        legacy = make_legacy_v2_state(name="Gustavo", total_xp=100, coins=40)
        ctx, page = self._new_page(seed_state=legacy)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            expect(page.get_by_role("heading", name=re.compile(r"Gustavo"))).to_be_visible()
            expect(page.get_by_role("button", name="Começar agora")).to_be_hidden()
        finally:
            ctx.close()

    def test_bottom_nav_touch_cancel_and_keyboard_activation(self) -> None:
        for reduced_motion in ("no-preference", "reduce"):
            with self.subTest(reduced_motion=reduced_motion):
                ctx = self.browser.new_context(
                    viewport={"width": 390, "height": 844},
                    is_mobile=True,
                    has_touch=True,
                    reduced_motion=reduced_motion,
                )
                seed_local_storage_before_load(ctx, make_legacy_v2_state(name="Gustavo"))
                page = ctx.new_page()
                try:
                    open_app(page, self.server.base_url)
                    nav = page.get_by_role("navigation", name="Navegação principal")
                    home = nav.get_by_role("button", name="Home", exact=True)
                    week = nav.get_by_role("button", name="Semana", exact=True)
                    expect(home).to_have_attribute("aria-current", "page")
                    bounds = week.bounding_box()
                    assert bounds is not None
                    cdp = ctx.new_cdp_session(page)
                    cdp.send("Input.dispatchTouchEvent", {
                        "type": "touchStart",
                        "touchPoints": [{"x": bounds["x"] + bounds["width"] / 2, "y": bounds["y"] + bounds["height"] / 2}],
                    })
                    expect(week).to_have_attribute("data-pressed", "true")
                    self.assertLessEqual(
                        week.evaluate("el => parseFloat(getComputedStyle(el).transitionDuration)"), 0.00001
                    )
                    expect(home).to_have_attribute("aria-current", "page")
                    cdp.send("Input.dispatchTouchEvent", {
                        "type": "touchMove", "touchPoints": [{"x": 20, "y": 300}],
                    })
                    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
                    expect(home).to_have_attribute("aria-current", "page")
                    expect(week).not_to_have_attribute("data-pressed", "true")
                    week.focus()
                    page.keyboard.press("Enter")
                    expect(week).to_have_attribute("aria-current", "page")
                finally:
                    ctx.close()

    def test_t2_30_live_os_media_change_updates_theme_when_system(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="system")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(color_scheme="dark", seed_state=state)
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
            page.emulate_media(color_scheme="light")
            page.wait_for_function(
                "() => document.documentElement.getAttribute('data-theme') === 'sage'",
                timeout=3000,
            )
            self.assertEqual(
                page.locator('meta[name="theme-color"]').get_attribute("content"), "#FAF8F5"
            )
        finally:
            ctx.close()

    def test_t2_31_manual_theme_override_ignores_os_flip(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(color_scheme="dark", seed_state=state)
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
            page.emulate_media(color_scheme="light")
            page.wait_for_timeout(300)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
        finally:
            ctx.close()

    def test_t2_32_quick_moon_sun_toggle_switches_obsidian_and_sage(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(color_scheme="dark", seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name="Ativar modo claro").click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            page.get_by_role("button", name="Ativar modo escuro").click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
        finally:
            ctx.close()

    def test_t2_33_profile_settings_has_automatico_sistema_option(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(color_scheme="light", seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            expect(dialog).to_be_visible()
            auto_btn = dialog.get_by_role("button", name=re.compile(r"Automático \(Sistema\)"))
            expect(auto_btn).to_be_visible()
            auto_btn.click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["theme"], "system")
        finally:
            ctx.close()

    def test_t2_34_profile_settings_has_profissoes_subtab(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            prof_tab = dialog.get_by_role("button", name="Profissões", exact=True)
            expect(prof_tab).to_be_visible()
            prof_tab.click()
            expect(dialog.get_by_text("Que tipo de trabalho você faz?")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_35_updating_profession_in_settings_persists_across_reload(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Profissões", exact=True).click()
            select_profession_in_selector(page, "Ciência de dados")
            page.reload(wait_until="domcontentloaded")
            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["profession"], "data_science")
        finally:
            ctx.close()

    def test_t2_36_settings_profissoes_suggestion_launches_orion_chat(self) -> None:
        state = make_legacy_v2_state(name="Ana", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["profession"] = "software_engineering"
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Profissões", exact=True).click()
            dialog.get_by_role("button", name=re.compile(r"Revisar meu PR diff")).click()
            expect(dialog).to_be_hidden(timeout=3000)
            expect(
                page.get_by_role("navigation", name="Navegação principal").get_by_role(
                    "button", name="Chat"
                )
            ).to_have_attribute("aria-current", "page")
            page.wait_for_timeout(400)
            self.assertGreaterEqual(len(captured["chat"]), 1)
        finally:
            ctx.close()

    def test_t2_37_settings_rever_boas_vindas_preserves_xp_and_missions(self) -> None:
        state = make_legacy_v2_state(name="Ana", total_xp=450, coins=120, theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            replay_btn = dialog.get_by_role("button", name="Rever tela de boas-vindas")
            expect(replay_btn).to_be_visible()
            replay_btn.click()
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
            saved = get_local_storage(page)
            self.assertEqual(saved["totalXp"], 450)
            self.assertEqual(saved["coins"], 120)
            self.assertEqual(len(saved["missions"]), 1)
        finally:
            ctx.close()

    # -----------------------------------------------------------------------
    # Feature 7: Home Welcome Goal Banner (T2-38 .. T2-42)
    # -----------------------------------------------------------------------

    def test_t2_38_home_renders_30d_goal_welcome_banner(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["primaryGoal"] = "Lançar meu MVP SaaS"
        state["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_text("Lançar meu MVP SaaS")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_39_home_hides_goal_banner_when_empty_and_no_profession(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["primaryGoal"] = ""
        state["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_text('""')).to_be_hidden()
            expect(page.locator('[aria-label*="meta de boas-vindas" i], [data-testid="welcome-goal-banner"]')).to_be_hidden()
        finally:
            ctx.close()

    def test_t2_40_dismissing_home_goal_banner_persists_across_reload(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["primaryGoal"] = "Estudar TypeScript"
        state["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_text("Estudar TypeScript")).to_be_visible()
            dismiss_btn = page.get_by_role(
                "button", name=re.compile(r"Dispensar|Fechar meta|Ocultar meta", re.I)
            ).first
            dismiss_btn.click()
            expect(page.get_by_text("Estudar TypeScript")).to_be_hidden()
            page.reload(wait_until="domcontentloaded")
            expect(page.get_by_text("Estudar TypeScript")).to_be_hidden()
            saved = get_local_storage(page)
            self.assertTrue(saved["welcomeGoalDismissed"])
        finally:
            ctx.close()

    def test_t2_41_home_goal_banner_cta_launches_chat_with_goal(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["primaryGoal"] = "Publicar app v1"
        state["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            banner_cta = page.locator(
                '[data-testid="welcome-goal-banner"] button, [aria-label*="meta" i] button'
            ).filter(has_text=re.compile(r"Orion|Começar|Planejar|Transformar|Criar", re.I)).first
            expect(banner_cta).to_be_visible()
            banner_cta.click()
            page.wait_for_timeout(400)
            self.assertTrue(
                len(captured["chat"]) >= 1
                or len(captured["plan"]) >= 1
                or page.get_by_label("Mensagem para o Orion").is_visible()
            )
        finally:
            ctx.close()

    def test_t2_42_home_goal_banner_escapes_html_xss_safely(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["primaryGoal"] = '<img src=x onerror="window.__xssGoal=1">Meta Segura'
        state["welcomeGoalDismissed"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            expect(page.get_by_text(re.compile(r"Meta Segura"))).to_be_visible()
            self.assertIsNone(page.evaluate("window.__xssGoal ?? null"))
        finally:
            ctx.close()

    # -----------------------------------------------------------------------
    # Feature 8 & 9: Chat Empty State, pendingOrionPrompt & Client API Payloads
    # -----------------------------------------------------------------------

    def test_t2_43_chat_empty_state_shows_profession_suggestions_and_starter_prompts(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["profession"] = "software_engineering"
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            expect(page.get_by_text("Montar minha rotina perfeita")).to_be_visible()
            expect(page.get_by_text("Revisar meu PR diff")).to_be_visible()
            expect(page.get_by_text("Explicar um padrão de código")).to_be_visible()
            expect(page.get_by_text("Depurar um stack trace")).to_be_visible()
        finally:
            ctx.close()

    def test_t2_44_chat_empty_state_without_profession_shows_only_starter_prompts(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        ctx, page = self._new_page(seed_state=state)
        try:
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            expect(page.get_by_text("Montar minha rotina perfeita")).to_be_visible()
            expect(page.get_by_text("Revisar meu PR diff")).to_be_hidden()
        finally:
            ctx.close()

    def test_t2_45_clicking_profession_suggestion_in_chat_sends_prompt_in_target_mode(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["profession"] = "software_engineering"
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            page.get_by_role("button", name=re.compile(r"Explicar um padrão de código")).click()
            page.wait_for_timeout(400)
            self.assertEqual(len(captured["chat"]), 1)
            self.assertEqual(captured["chat"][0]["preferredMode"], "geral")
            self.assertEqual(captured["chat"][0]["userProfession"], "Engenheiro(a) de software")
        finally:
            ctx.close()

    def test_t2_46_pending_orion_prompt_consumed_once_and_cleared(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["pendingOrionPrompt"] = {
            "text": "Planejar minha semana de estudos",
            "mode": "geral",
            "autoSend": True,
        }
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            page.wait_for_timeout(400)
            self.assertEqual(len(captured["chat"]), 1)
            saved = get_local_storage(page)
            self.assertIsNone(saved.get("pendingOrionPrompt"))

            # Switching away and back must NOT resend
            nav = page.get_by_role("navigation", name="Navegação principal")
            nav.get_by_role("button", name="Home").click()
            nav.get_by_role("button", name="Chat").click()
            page.wait_for_timeout(300)
            self.assertEqual(len(captured["chat"]), 1)
        finally:
            ctx.close()

    def test_t2_47_pending_orion_prompt_handles_api_500_without_infinite_loop(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["pendingOrionPrompt"] = {
            "text": "Teste de falha",
            "mode": "geral",
            "autoSend": True,
        }
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(
                page, chat_handler=lambda _body: (500, {"error": "Erro simulado"})
            )
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            expect(page.get_by_role("alert").first).to_be_visible()
            self.assertEqual(len(captured["chat"]), 1)
            saved = get_local_storage(page)
            self.assertIsNone(saved.get("pendingOrionPrompt"))
        finally:
            ctx.close()

    def test_t2_48_client_ai_chat_payload_includes_profession_goal_and_weekly_reminder(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["profession"] = "finance"
        state["profile"]["primaryGoal"] = "Quitar dívidas em 30 dias"
        state["profile"]["weeklyReviewReminderEnabled"] = False
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            composer = page.get_by_label("Mensagem para o Orion")
            composer.fill("Me ajude hoje")
            page.get_by_role("button", name="Enviar mensagem ao Orion").click()
            page.wait_for_timeout(400)
            self.assertEqual(len(captured["chat"]), 1)
            body = captured["chat"][0]
            self.assertEqual(body.get("userProfession"), "Finanças")
            self.assertEqual(body.get("userPrimaryGoal"), "Quitar dívidas em 30 dias")
            self.assertEqual(body.get("weeklyReviewReminderEnabled"), False)
        finally:
            ctx.close()

    def test_t2_49_client_ai_plan_payload_includes_profession_goal_and_weekly_reminder(self) -> None:
        state = make_legacy_v2_state(name="Lucas", theme="obsidian")
        state["onboardingCompleted"] = True
        state["profile"]["profession"] = "product_management"
        state["profile"]["primaryGoal"] = "Lançar roadmap Q1"
        state["profile"]["weeklyReviewReminderEnabled"] = True
        ctx, page = self._new_page(seed_state=state)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            page.get_by_role("button", name=re.compile(r"IA Planejar")).click()
            modal = page.get_by_role("dialog")
            expect(modal).to_be_visible()
            modal.locator("textarea").fill("Lançar roadmap Q1")
            modal.get_by_role(
                "button", name=re.compile(r"Gerar sugestões com IA|Gerar plano|Criar plano", re.I)
            ).click()
            page.wait_for_timeout(400)
            self.assertEqual(len(captured["plan"]), 1)
            body = captured["plan"][0]
            self.assertEqual(body.get("userProfession"), "Gestão de produtos")
            self.assertEqual(body.get("userPrimaryGoal"), "Lançar roadmap Q1")
            self.assertEqual(body.get("weeklyReviewReminderEnabled"), True)
        finally:
            ctx.close()

    def test_t2_52_zero_horizontal_overflow_across_all_6_onboarding_steps_on_mobile(self) -> None:
        ctx, page = self._new_page(viewport={"width": 360, "height": 640})
        try:
            open_app(page, self.server.base_url)
            # Step 1
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
            goto_onboarding_step2_name(page)
            # Step 2
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
            complete_step2_name(page, "Lucas")
            # Step 3
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
            complete_step3_profession(page, profession_label="Engenheiro(a) de software")
            # Step 4
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
            complete_step4_attributes(page)
            # Step 5
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
            complete_step5_windows(page)
            # Step 6
            self.assertTrue(
                page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
            )
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
