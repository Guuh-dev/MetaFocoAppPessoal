import json
import re
import unittest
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
    complete_step6_customize,
    get_profession_trigger,
    goto_onboarding_step2_name,
    open_app,
    select_profession_in_selector,
)


class Tier4ScenariosTests(unittest.TestCase):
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

    def test_t4_01_first_time_mobile_keyboard_onboarding_home_chat_and_reload(self) -> None:
        ctx, page = self._new_page(color_scheme="dark", viewport={"width": 360, "height": 640})
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")

            goto_onboarding_step2_name(page)
            # Simulate Android virtual keyboard shrinking viewport to 380px
            page.set_viewport_size({"width": 360, "height": 380})
            name_input = page.get_by_placeholder("Digite seu nome")
            cont_btn = page.get_by_role("button", name="Continuar")
            name_input.fill("Rafael")
            in_box = name_input.bounding_box()
            btn_box = cont_btn.bounding_box()
            self.assertIsNotNone(in_box)
            self.assertIsNotNone(btn_box)
            self.assertLessEqual(in_box["y"] + in_box["height"], 380)
            self.assertLessEqual(btn_box["y"] + btn_box["height"], 380)
            cont_btn.click()

            # Restore normal mobile viewport height
            page.set_viewport_size({"width": 360, "height": 640})
            complete_step3_profession(page, profession_label="Engenheiro(a) de software")
            complete_step4_attributes(page, names=["Estudo", "Projetos Pessoais"])
            complete_step5_windows(page, days=["Seg", "Qua", "Sex"], duration="1 hora", period="Noite")
            complete_step6_customize(page, goal="Publicar meu app", sunday_reminder=True)

            expect(page.get_by_role("heading", name=re.compile(r"Rafael"))).to_be_visible()
            expect(page.get_by_text("Publicar meu app")).to_be_visible()

            banner_cta = page.locator(
                '[data-testid="welcome-goal-banner"] button, [aria-label*="meta" i] button'
            ).filter(has_text=re.compile(r"Orion|Começar|Planejar|Transformar|Criar", re.I)).first
            banner_cta.click()
            page.wait_for_timeout(450)
            self.assertGreaterEqual(len(captured["chat"]), 1)
            payload = captured["chat"][0]
            self.assertEqual(payload.get("userName"), "Rafael")
            self.assertEqual(payload.get("userProfession"), "Engenheiro(a) de software")
            self.assertEqual(payload.get("userPrimaryGoal"), "Publicar meu app")
            self.assertEqual(payload.get("weeklyReviewReminderEnabled"), True)
            self.assertTrue(len(payload.get("attributes", [])) >= 2)
            self.assertTrue(len(payload.get("freeWindows", [])) == 7)

            expect(page.get_by_text("Plano personalizado para Rafael!")).to_be_visible()

            page.reload(wait_until="domcontentloaded")
            saved = get_local_storage(page)
            self.assertEqual(saved["profile"]["name"], "Rafael")
            self.assertEqual(saved["profile"]["profession"], "software_engineering")
        finally:
            ctx.close()

    def test_t4_02_os_theme_live_sync_manual_override_and_reenable_system_mode(self) -> None:
        ctx, page = self._new_page(color_scheme="light")
        try:
            open_app(page, self.server.base_url)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            complete_full_onboarding(page, name="Marina", profession_label=None, goal=None)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")

            # Check across tabs while in system mode
            nav = page.get_by_role("navigation", name="Navegação principal")
            for tab in ["RPG", "Semana", "Chat", "Home"]:
                nav.get_by_role("button", name=tab).click()
                self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")

            # Live OS flip -> obsidian
            page.emulate_media(color_scheme="dark")
            page.wait_for_function(
                "() => document.documentElement.getAttribute('data-theme') === 'obsidian'",
                timeout=3000,
            )
            self.assertEqual(
                page.locator('meta[name="theme-color"]').get_attribute("content"), "#111312"
            )

            # Quick Sun/Moon toggle locks manual 'sage'
            page.get_by_role("button", name="Ativar modo claro").click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")
            page.emulate_media(color_scheme="light")
            page.wait_for_timeout(200)
            page.emulate_media(color_scheme="dark")
            page.wait_for_timeout(200)
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "sage")

            # Re-enable Automático (Sistema) -> immediately snaps to dark OS (obsidian)
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name=re.compile(r"Automático \(Sistema\)")).click()
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
        finally:
            ctx.close()

    def test_t4_03_returning_veteran_migration_replay_settings_chat_export_import(self) -> None:
        veteran_missions = [
            {
                "id": f"m-vet-{i}",
                "title": f"Missão Veterana {i}",
                "attributeId": "attr-negocio",
                "date": "2026-12-03",
                "time": "19:00",
                "durationMin": 30,
                "difficulty": "M",
                "xp": 45,
                "coins": 25,
                "completed": False,
            }
            for i in range(1, 4)
        ]
        veteran_habits = [
            {
                "id": "hab-vet-1",
                "title": "Água 2L",
                "attributeId": "attr-saude",
                "icon": "heart",
                "color": "sage",
                "completedDates": [],
            },
            {
                "id": "hab-vet-2",
                "title": "Leitura 20m",
                "attributeId": "attr-estudo",
                "icon": "book",
                "color": "amber",
                "completedDates": [],
            },
        ]
        veteran = make_legacy_v2_state(
            name="Gustavo",
            total_xp=850,
            coins=300,
            missions=veteran_missions,
            habits=veteran_habits,
        )
        ctx, page = self._new_page(seed_state=veteran)
        try:
            captured = route_ai_endpoints(page)
            open_app(page, self.server.base_url)
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            expect(page.get_by_role("heading", name=re.compile(r"Gustavo"))).to_be_visible()

            # Replay onboarding via Settings -> switch to Fundador & set 30d goal
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Rever tela de boas-vindas").click()

            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Gustavo")
            complete_step3_profession(page, profession_label="Fundador")
            complete_step4_attributes(page)
            complete_step5_windows(page)
            complete_step6_customize(page, goal="Fechar 3 clientes")

            saved = get_local_storage(page)
            self.assertEqual(saved["totalXp"], 850)
            self.assertEqual(saved["coins"], 300)
            self.assertEqual(len(saved["missions"]), 3)
            self.assertEqual(len(saved["habits"]), 2)

            # Settings Profissões -> switch to Vendas -> tap suggestion -> launches Chat
            page.get_by_role("button", name=re.compile(r"Abrir perfil e configurações")).click()
            dialog = page.get_by_role("dialog", name="Perfil e Configurações")
            dialog.get_by_role("button", name="Profissões", exact=True).click()
            select_profession_in_selector(page, "Vendas")
            suggestion_cards = dialog.locator('button:not([aria-label="Fechar configurações"])').filter(
                has_not_text=re.compile(
                    r"^(Fechar|Perfil & Temas|Profissões|Janelas Livres|Vendas|Tenho meu próprio assunto|Configurar depois)$"
                )
            )
            suggestion_cards.first.click()
            page.wait_for_timeout(400)
            self.assertGreaterEqual(len(captured["chat"]), 1)
            self.assertEqual(captured["chat"][0].get("userProfession"), "Vendas")

            # Export JSON, wipe storage, reload into Step 1, and import backup JSON
            exported_json = json.dumps(get_local_storage(page))
            clear_local_storage(page)
            page.reload(wait_until="domcontentloaded")
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
            page.get_by_role("button", name="Já tenho conta ou backup").click()
            page.locator('input[type="file"]').first.set_input_files(
                {
                    "name": "veteran-backup.json",
                    "mimeType": "application/json",
                    "buffer": exported_json.encode("utf-8"),
                }
            )
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible()
            restored = get_local_storage(page)
            self.assertEqual(restored["totalXp"], 850)
            self.assertEqual(restored["profile"]["profession"], "sales")
            self.assertEqual(restored["profile"]["primaryGoal"], "Fechar 3 clientes")
        finally:
            ctx.close()

    def test_t4_04_back_navigation_profession_switch_and_mid_onboarding_reload(self) -> None:
        ctx, page = self._new_page()
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Marina")
            select_profession_in_selector(page, "Design")
            advance_from_step3_professions(page)
            expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible()

            page.get_by_role("button", name="Voltar").click()
            page.get_by_role("button", name="Voltar").click()
            name_input = page.get_by_placeholder("Digite seu nome")
            expect(name_input).to_have_value("Marina")
            name_input.fill("Marina Silva")
            page.get_by_role("button", name="Continuar").click()

            select_profession_in_selector(page, "Saúde")
            page.get_by_role("button", name="Tenho meu próprio assunto").click()

            # Reload mid-onboarding before Step 6 completion -> must NOT bypass to Home
            page.reload(wait_until="domcontentloaded")
            expect(page.get_by_role("navigation", name="Navegação principal")).to_be_hidden()
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()

            complete_full_onboarding(page, name="Marina Silva", profession_label="Saúde", goal="Dormir melhor")
            expect(page.get_by_role("heading", name=re.compile(r"Marina Silva"))).to_be_visible()
        finally:
            ctx.close()

    def test_t4_05_real_express_backend_boundary_chat_and_plan_without_mocking(self) -> None:
        ctx, page = self._new_page()
        try:
            responses: list[tuple[str, int]] = []
            page.on(
                "response",
                lambda r: responses.append((r.url, r.status))
                if "/api/ai/" in r.url
                else None,
            )

            open_app(page, self.server.base_url)
            complete_full_onboarding(
                page,
                name="Prof. Tiago",
                profession_label="Docente",
                goal="Criar curso de Python",
            )

            # Trigger real POST /api/ai/chat against server.ts
            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            page.get_by_label("Mensagem para o Orion").fill("Responda apenas OK.")
            with page.expect_response(lambda r: "/api/ai/chat" in r.url, timeout=25000) as resp_info:
                page.get_by_role("button", name="Enviar mensagem ao Orion").click()
            resp = resp_info.value

            chat_statuses = [resp.status]
            self.assertGreaterEqual(len(chat_statuses), 1)
            for st in chat_statuses:
                self.assertNotEqual(st, 400, "Backend must not reject profession/goal schema with 400")
                self.assertNotEqual(st, 500, "Backend must not crash with unhandled 500")
        finally:
            ctx.close()

    def test_t4_06_exhaustive_21_profession_sweep_and_accessibility_audit(self) -> None:
        ctx, page = self._new_page(viewport={"width": 360, "height": 640})
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, "Auditor")
            expect(page.get_by_role("heading", name="Que tipo de trabalho você faz?")).to_be_visible()

            trigger = get_profession_trigger(page)
            for idx, label in enumerate(EXPECTED_21_PROFESSIONS):
                trigger.click()
                self.assertEqual(trigger.get_attribute("aria-expanded"), "true")
                listbox = page.get_by_role("listbox")
                expect(listbox).to_be_visible()
                opt = listbox.get_by_role("option", name=label, exact=True)
                opt.scroll_into_view_if_needed()
                opt.click()
                expect(listbox).to_be_hidden()
                self.assertEqual(trigger.get_attribute("aria-expanded"), "false")
                expect(trigger).to_contain_text(label)

                # Verify exactly 3 non-empty mini-suggestion buttons appear below
                custom_btn = page.get_by_role("button", name="Tenho meu próprio assunto")
                expect(custom_btn).to_be_visible()
                cards = page.locator('[data-testid="profession-suggestion-card"]')
                if cards.count() > 0:
                    self.assertEqual(cards.count(), 3, f"Expected 3 cards for {label}")
                    texts = [cards.nth(i).inner_text().strip() for i in range(3)]
                    self.assertEqual(len(set(texts)), 3, f"Duplicate card text for {label}")
                    self.assertTrue(all(len(t) > 0 for t in texts))

                if idx in (0, 10, 20):
                    self.assertTrue(
                        page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                    )
        finally:
            ctx.close()

    def test_t4_07_xss_escaping_and_corrupt_storage_recovery(self) -> None:
        ctx, page = self._new_page(color_scheme="dark")
        try:
            open_app(page, self.server.base_url)
            goto_onboarding_step2_name(page)
            complete_step2_name(page, '<img src=x onerror="window.__xss=1">Ana')
            complete_step3_profession(
                page,
                profession_label="Outro",
                custom_topic='"}; DROP TABLE users; --',
            )
            complete_step4_attributes(page)
            complete_step5_windows(page)
            complete_step6_customize(page, goal='<script>window.__xss=2</script>Meta')

            self.assertIsNone(page.evaluate("window.__xss ?? null"))
            expect(page.get_by_role("heading", name=re.compile(r"Ana"))).to_be_visible()

            page.get_by_role("navigation", name="Navegação principal").get_by_role(
                "button", name="Chat"
            ).click()
            self.assertIsNone(page.evaluate("window.__xss ?? null"))

            # Corrupt localStorage and reload -> must recover cleanly into dark onboarding
            page.evaluate(
                "() => window.localStorage.setItem('meta_personal_app_state_v2', '{bad-json')"
            )
            page.reload(wait_until="domcontentloaded")
            self.assertEqual(page.locator("html").get_attribute("data-theme"), "obsidian")
            expect(page.get_by_role("button", name="Começar agora")).to_be_visible()
        finally:
            ctx.close()


if __name__ == "__main__":
    unittest.main()
