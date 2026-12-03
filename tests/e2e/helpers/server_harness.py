import atexit
import json
import os
import random
import signal
import socket
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Optional

REPO_ROOT = Path(__file__).resolve().parents[3]
STORAGE_KEY = "meta_personal_app_state_v2"


def allocate_free_port(min_port: int = 4173) -> int:
    """Allocate a free TCP port >= min_port (never port 3000)."""
    for _ in range(30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        if port >= min_port and port != 3000:
            return port

    candidates = list(range(min_port, min_port + 500))
    random.shuffle(candidates)
    for port in candidates:
        if port == 3000:
            continue
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(("127.0.0.1", port))
                return port
        except OSError:
            continue

    raise RuntimeError(f"Unable to allocate free TCP port >= {min_port}")


class EphemeralServer:
    """Manages an isolated server.ts instance on a free ephemeral port >= 4173."""

    def __init__(self, mode: Optional[str] = None, timeout_s: float = 25.0) -> None:
        dist_index = REPO_ROOT / "dist" / "index.html"
        if mode is None:
            env_mode = os.environ.get("E2E_SERVER_MODE", "").strip().lower()
            if env_mode == "dev":
                mode = "dev"
            elif env_mode == "production":
                mode = "production"
            else:
                mode = "production" if dist_index.exists() else "dev"

        self.mode = mode
        self.timeout_s = timeout_s
        self.port = allocate_free_port(4173)
        if self.port == 3000:
            raise RuntimeError("Safety violation: test server attempted to bind port 3000")
        self.base_url = f"http://127.0.0.1:{self.port}"
        self._proc: Optional[subprocess.Popen[str]] = None
        self._stopped = False

    def start(self) -> "EphemeralServer":
        env = os.environ.copy()
        env["PORT"] = str(self.port)
        env["DISABLE_HMR"] = "true"
        env["NODE_ENV"] = "production" if self.mode == "production" else "development"

        self._proc = subprocess.Popen(
            ["npx", "tsx", "server.ts"],
            cwd=str(REPO_ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            start_new_session=True,
        )
        atexit.register(self.stop)

        deadline = time.monotonic() + self.timeout_s
        health_url = f"{self.base_url}/api/health"
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                output = self._proc.stdout.read() if self._proc.stdout else ""
                raise RuntimeError(
                    f"server.ts exited early (code={self._proc.returncode}):\n{output}"
                )
            try:
                with urllib.request.urlopen(health_url, timeout=1.0) as resp:
                    if resp.status == 200:
                        return self
            except (urllib.error.URLError, TimeoutError, OSError):
                time.sleep(0.15)

        self.stop()
        raise TimeoutError(f"Timed out waiting for {health_url}")

    def stop(self) -> None:
        if self._stopped:
            return
        self._stopped = True
        proc = self._proc
        if proc is None:
            return

        if proc.poll() is None:
            try:
                pgid = os.getpgid(proc.pid)
                os.killpg(pgid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            except Exception:
                proc.terminate()

            deadline = time.monotonic() + 3.0
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    break
                time.sleep(0.05)

            if proc.poll() is None:
                try:
                    pgid = os.getpgid(proc.pid)
                    os.killpg(pgid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                except Exception:
                    proc.kill()
                try:
                    proc.wait(timeout=2.0)
                except Exception:
                    pass

        if proc.stdout:
            try:
                proc.stdout.close()
            except Exception:
                pass


def new_isolated_context(
    browser: Any,
    color_scheme: str = "dark",
    viewport: Optional[dict[str, int]] = None,
) -> Any:
    """Create a fresh isolated Playwright browser context (mobile-first default 390x844)."""
    vp = viewport or {"width": 390, "height": 844}
    kwargs: dict[str, Any] = {
        "viewport": vp,
        "locale": "pt-BR",
        "accept_downloads": True,
    }
    if color_scheme in ("dark", "light", "no-preference"):
        kwargs["color_scheme"] = color_scheme
    return browser.new_context(**kwargs)


def seed_local_storage(page: Any, state_dict: Any, key: str = STORAGE_KEY) -> None:
    """Seed localStorage before or during navigation via add_init_script or evaluate."""
    serialized = state_dict if isinstance(state_dict, str) else json.dumps(state_dict)
    page.evaluate(
        "([k, v]) => { window.localStorage.setItem(k, v); }",
        [key, serialized],
    )


def seed_local_storage_before_load(context: Any, state_dict: Any, key: str = STORAGE_KEY) -> None:
    """Inject localStorage seed script once per browser session so page.reload() preserves test mutations."""
    serialized = state_dict if isinstance(state_dict, str) else json.dumps(state_dict)
    context.add_init_script(
        f"""(() => {{
          if (!window.sessionStorage.getItem('__e2e_seeded__')) {{
            window.localStorage.setItem({json.dumps(key)}, {json.dumps(serialized)});
            window.sessionStorage.setItem('__e2e_seeded__', '1');
          }}
        }})();"""
    )


def get_local_storage(page: Any, key: str = STORAGE_KEY) -> Optional[dict[str, Any]]:
    raw = page.evaluate("(k) => window.localStorage.getItem(k)", key)
    if not raw:
        return None
    return json.loads(raw)


def clear_local_storage(page: Any) -> None:
    page.evaluate("() => window.localStorage.clear()")


def route_ai_endpoints(
    page: Any,
    chat_handler: Optional[Callable[[dict[str, Any]], tuple[int, dict[str, Any]]]] = None,
    plan_handler: Optional[Callable[[dict[str, Any]], tuple[int, dict[str, Any]]]] = None,
) -> dict[str, list[dict[str, Any]]]:
    """Intercept /api/ai/chat and /api/ai/plan at the HTTP boundary and capture payloads."""
    captured: dict[str, list[dict[str, Any]]] = {"chat": [], "plan": []}

    def handle_chat(route: Any) -> None:
        raw_body = route.request.post_data or "{}"
        try:
            body = json.loads(raw_body)
        except Exception:
            body = {"_raw": raw_body}
        captured["chat"].append(body)

        if chat_handler is not None:
            status, payload = chat_handler(body)
        else:
            status = 200
            payload = {
                "resposta": f"Plano personalizado para {body.get('userName', 'você')}!",
                "modoAtual": body.get("preferredMode", "geral"),
                "pensamentoCurto": "Analisando perfil e janela livre.",
                "sugestoesRapidas": ["Gerar missões da semana"],
            }
        route.fulfill(
            status=status,
            content_type="application/json",
            body=json.dumps(payload),
        )

    def handle_plan(route: Any) -> None:
        raw_body = route.request.post_data or "{}"
        try:
            body = json.loads(raw_body)
        except Exception:
            body = {"_raw": raw_body}
        captured["plan"].append(body)

        if plan_handler is not None:
            status, payload = plan_handler(body)
        else:
            status = 200
            today = body.get("todayDate", "2026-12-03")
            payload = {
                "resumo": "Plano focado nas suas janelas livres.",
                "missoes": [
                    {
                        "titulo": "Executar bloco principal da meta",
                        "atributo": "Projetos",
                        "data": today,
                        "horario": "19:00",
                        "duracaoMin": 45,
                        "xp": 50,
                        "moedas": 25,
                        "prioridade": True,
                    }
                ],
            }
        route.fulfill(
            status=status,
            content_type="application/json",
            body=json.dumps(payload),
        )

    page.route("**/api/ai/chat", handle_chat)
    page.route("**/api/ai/plan", handle_plan)
    return captured


def make_legacy_v2_state(
    name: str = "Gustavo",
    total_xp: int = 0,
    coins: int = 0,
    theme: str = "sage",
    missions: Optional[list[dict[str, Any]]] = None,
    habits: Optional[list[dict[str, Any]]] = None,
    attributes: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Create a pre-onboarding legacy v2 backup object (intentionally omits onboardingCompleted)."""
    today = "2026-12-03"
    default_attrs = attributes or [
        {"id": "attr-negocio", "name": "Negócio", "color": "lavender", "icon": "briefcase", "xp": total_xp},
        {"id": "attr-estudo", "name": "Estudo", "color": "amber", "icon": "book", "xp": 0},
        {"id": "attr-saude", "name": "Saúde", "color": "sage", "icon": "heart", "xp": 0},
        {"id": "attr-projetos", "name": "Projetos", "color": "rose", "icon": "rocket", "xp": 0},
    ]
    default_missions = missions if missions is not None else [
        {
            "id": "m-legacy-1",
            "title": "Revisar metas da semana",
            "attributeId": default_attrs[0]["id"],
            "date": today,
            "time": "19:00",
            "durationMin": 45,
            "difficulty": "M",
            "xp": 45,
            "coins": 25,
            "completed": False,
            "priority": True,
            "reminder": True,
        }
    ]
    default_habits = habits if habits is not None else [
        {
            "id": "hab-legacy-1",
            "title": "Beber 2,5L de água",
            "attributeId": default_attrs[2]["id"] if len(default_attrs) > 2 else default_attrs[0]["id"],
            "icon": "heart",
            "color": "sage",
            "completedDates": [],
        }
    ]
    return {
        "profile": {
            "name": name,
            "theme": theme,
            "notificationsEnabled": False,
            "dailyReminderTime": "08:30",
        },
        "totalXp": total_xp,
        "coins": coins,
        "lifetimeCompleted": 2 if total_xp > 0 else 0,
        "attributes": default_attrs,
        "missions": default_missions,
        "habits": default_habits,
        "rewards": [
            {
                "id": "rew-1",
                "title": "Episódio de série",
                "subtitle": "Descanso merecido",
                "cost": 90,
                "icon": "music",
            }
        ],
        "redemptions": [],
        "freeWindows": [
            {"dayOfWeek": 1, "enabled": True, "start": "19:00", "end": "21:00"},
            {"dayOfWeek": 2, "enabled": True, "start": "19:00", "end": "21:00"},
            {"dayOfWeek": 3, "enabled": True, "start": "19:00", "end": "21:00"},
            {"dayOfWeek": 4, "enabled": True, "start": "19:00", "end": "21:00"},
            {"dayOfWeek": 5, "enabled": False, "start": "19:00", "end": "20:30"},
            {"dayOfWeek": 6, "enabled": True, "start": "09:00", "end": "12:00"},
            {"dayOfWeek": 0, "enabled": True, "start": "17:00", "end": "18:30"},
        ],
        "sundayReviews": [],
        "focusSessions": [],
        "blockedDistractions": ["Instagram", "TikTok"],
        "weeklyHistory": [],
        "chatMessages": [],
        "chatThreads": [],
        "orionMemories": [],
    }
