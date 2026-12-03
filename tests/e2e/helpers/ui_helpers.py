import re
from typing import Optional
from playwright.sync_api import Locator, Page, expect

EXPECTED_21_PROFESSIONS = [
    "Gestão de produtos",
    "Engenheiro(a) de software",
    "Engenharia",
    "Recursos humanos",
    "Finanças",
    "Marketing",
    "Vendas",
    "Operações",
    "Ciência de dados",
    "Design",
    "Cientista",
    "Jurídico",
    "Estudante",
    "Fundador",
    "Escritor",
    "Criação de conteúdo",
    "Docente",
    "Consultor",
    "Pesquisador",
    "Saúde",
    "Outro",
]


def open_app(page: Page, base_url: str, wait_selector: str = "#root") -> None:
    page.set_default_timeout(3500)
    page.goto(base_url, wait_until="domcontentloaded", timeout=10000)
    page.wait_for_selector(wait_selector, state="attached", timeout=10000)
    page.wait_for_timeout(150)


def goto_onboarding_step2_name(page: Page) -> Locator:
    start_btn = page.get_by_role("button", name="Começar agora")
    expect(start_btn).to_be_visible(timeout=2500)
    start_btn.click()
    name_input = page.get_by_placeholder("Digite seu nome")
    expect(name_input).to_be_visible(timeout=2500)
    return name_input


def complete_step2_name(page: Page, name: str) -> None:
    name_input = page.get_by_placeholder("Digite seu nome")
    expect(name_input).to_be_visible(timeout=2500)
    name_input.fill(name)
    cont_btn = page.get_by_role("button", name="Continuar")
    expect(cont_btn).to_be_enabled(timeout=2500)
    cont_btn.click()


def get_profession_trigger(page: Page) -> Locator:
    return page.locator('[aria-haspopup="listbox"]').first


def select_profession_in_selector(page: Page, profession_label: str) -> None:
    trigger = get_profession_trigger(page)
    expect(trigger).to_be_visible(timeout=2500)
    trigger.click()
    listbox = page.get_by_role("listbox")
    expect(listbox).to_be_visible(timeout=2500)
    opt = listbox.get_by_role("option", name=profession_label, exact=True)
    opt.scroll_into_view_if_needed()
    opt.click()
    expect(listbox).to_be_hidden(timeout=2500)


def advance_from_step3_professions(page: Page) -> None:
    if page.get_by_role("heading", name="O que você quer evoluir?").is_visible():
        return
    cont = page.get_by_role("button", name="Continuar")
    if cont.is_visible():
        cont.click()


def complete_step3_profession(
    page: Page,
    profession_label: Optional[str] = "Engenheiro(a) de software",
    suggestion_label: Optional[str] = None,
    custom_topic: Optional[str] = None,
) -> None:
    expect(page.get_by_role("heading", name="Que tipo de trabalho você faz?")).to_be_visible(
        timeout=2500
    )
    if profession_label is None:
        page.get_by_role("button", name="Configurar depois").click()
        return

    select_profession_in_selector(page, profession_label)
    if suggestion_label:
        card = page.get_by_role("button", name=re.compile(re.escape(suggestion_label)))
        expect(card).to_be_visible(timeout=2500)
        card.click()
    if custom_topic is not None:
        page.get_by_role("button", name="Tenho meu próprio assunto").click()
        custom_input = page.locator(
            'input[placeholder*="assunto" i], input[placeholder*="foco" i], input[placeholder*="tema" i], input[aria-label*="assunto" i]'
        ).first
        if custom_input.is_visible():
            custom_input.fill(custom_topic)
    advance_from_step3_professions(page)


def complete_step4_attributes(page: Page, names: Optional[list[str]] = None) -> None:
    expect(page.get_by_role("heading", name="O que você quer evoluir?")).to_be_visible(
        timeout=2500
    )
    if names is not None:
        all_labels = ["Negócio / Carreira", "Estudo", "Saúde", "Projetos Pessoais"]
        for lbl in all_labels:
            item = page.locator(
                f'[role="checkbox"]:has-text("{lbl}"), button:has-text("{lbl}"), label:has-text("{lbl}")'
            ).first
            is_checked = False
            aria_checked = item.get_attribute("aria-checked")
            if aria_checked is not None:
                is_checked = aria_checked == "true"
            else:
                cb = item.locator('input[type="checkbox"]')
                if cb.count() > 0:
                    is_checked = cb.first.is_checked()
            should_be_checked = lbl in names
            if is_checked != should_be_checked:
                # Only toggle if it won't leave 0 selected prematurely; select desired ones first
                if should_be_checked:
                    item.click()
        for lbl in all_labels:
            if lbl not in names:
                item = page.locator(
                    f'[role="checkbox"]:has-text("{lbl}"), button:has-text("{lbl}"), label:has-text("{lbl}")'
                ).first
                aria_checked = item.get_attribute("aria-checked")
                is_checked = (
                    aria_checked == "true"
                    if aria_checked is not None
                    else (
                        item.locator('input[type="checkbox"]').first.is_checked()
                        if item.locator('input[type="checkbox"]').count() > 0
                        else False
                    )
                )
                if is_checked:
                    item.click()

    cont = page.get_by_role("button", name="Continuar")
    expect(cont).to_be_enabled(timeout=2500)
    cont.click()


def complete_step5_windows(
    page: Page,
    days: Optional[list[str]] = None,
    duration: Optional[str] = None,
    period: Optional[str] = None,
) -> None:
    expect(page.get_by_role("heading", name="Qual é a sua janela real?")).to_be_visible(
        timeout=2500
    )
    if days is not None:
        all_days = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"]
        # Enable requested days first so >=1 day invariant is always satisfied
        for d in all_days:
            if d in days:
                btn = page.get_by_role("button", name=d, exact=True)
                if btn.get_attribute("aria-pressed") != "true":
                    btn.click()
        for d in all_days:
            if d not in days:
                btn = page.get_by_role("button", name=d, exact=True)
                if btn.get_attribute("aria-pressed") == "true":
                    btn.click()

    if duration:
        page.get_by_role("button", name=duration, exact=True).click()
    if period:
        page.get_by_role("button", name=period, exact=True).click()

    cont = page.get_by_role("button", name="Continuar")
    expect(cont).to_be_enabled(timeout=2500)
    cont.click()


def complete_step6_customize(
    page: Page,
    goal: Optional[str] = None,
    theme_button_regex: Optional[str] = None,
    sunday_reminder: Optional[bool] = None,
) -> None:
    expect(page.get_by_role("heading", name="Deixe o META com a sua cara")).to_be_visible(
        timeout=2500
    )
    if goal is not None:
        goal_input = page.locator(
            'input[placeholder*="meta" i], input[aria-label*="meta" i], textarea[placeholder*="meta" i], input[type="text"]'
        ).first
        goal_input.fill(goal)
    if theme_button_regex:
        page.get_by_role("button", name=re.compile(theme_button_regex, re.I)).first.click()
    if sunday_reminder is not None:
        sw = page.get_by_role("switch").first
        current = sw.get_attribute("aria-checked") == "true"
        if current != sunday_reminder:
            sw.click()
    page.get_by_role("button", name=re.compile(r"^(Entrar no META|Salvar ajustes)$")).click()
    expect(page.get_by_role("navigation", name="Navegação principal")).to_be_visible(timeout=3500)


def complete_full_onboarding(
    page: Page,
    name: str = "Lucas",
    profession_label: Optional[str] = "Engenheiro(a) de software",
    suggestion_label: Optional[str] = None,
    goal: Optional[str] = "Lançar MVP",
) -> None:
    goto_onboarding_step2_name(page)
    complete_step2_name(page, name)
    complete_step3_profession(page, profession_label=profession_label, suggestion_label=suggestion_label)
    complete_step4_attributes(page)
    complete_step5_windows(page)
    complete_step6_customize(page, goal=goal)
