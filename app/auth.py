"""Local API credentials: the session cookie and the LAN access gate.

The local API is reachable from the browser SPA and from scripts, and two
independent credentials guard it:

* the **session** credential (``tela_session`` cookie / ``X-Tela-Token`` header)
  says "this request comes from a client that was let in";
* the **access gate** (``TELA_SHARED_SECRET``) is the extra layer a LAN bind
  requires: without it every device on the network could walk in and take a
  session cookie.

Both used to live inside the single middleware in ``app/server.py``, which made
them impossible to unit test. They live here now; the middleware only turns
their verdicts into responses.

Two rules shaped the current shape of this module:

* a cookie never carries the credential it stands for. The session cookie
  carries ``HMAC(token, b"tela-session")`` and the access cookie carries
  ``HMAC(process key, b"tela-access")`` - both are derivations, so a stolen
  cookie is not the token, not a password hash and not reusable after a
  restart;
* every comparison goes through ``hmac.compare_digest``, and a wrong
  credential of any kind produces the same error, so the response cannot be
  used to tell which part was wrong.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import os
import re
import secrets as _secrets
import time
from typing import Any

from .netutil import LOOPBACK_HOSTS, is_loopback, is_wildcard, lan_addresses
from .secrets import ENV_ACCESS_SECRET, SecretStore

SESSION_COOKIE = "tela_session"
ACCESS_COOKIE = "tela_access"

# The two "info" strings below are the HMAC domain separators: they keep the
# session derivation and the access derivation from ever colliding.
SESSION_COOKIE_INFO = b"tela-session"
ACCESS_COOKIE_INFO = b"tela-access"

# 局域网口令是那个模式下唯一的缓解手段（端口无 TLS，能连上即等于完整控制权），
# 所以猜错必须有代价：连续失败到阈值后短暂锁定，每次失败再加固定延迟。
ACCESS_MAX_FAILURES = 5
ACCESS_LOCKOUT_SECONDS = 60.0
ACCESS_FAILURE_DELAY = 0.35


def is_loopback_host(host: str) -> bool:
    """True when ``host`` is this machine's loopback interface."""
    raw = (host or "").strip().lower()
    return raw in LOOPBACK_HOSTS or raw.startswith("127.")


# 反向代理会改写 ``request.client``（uvicorn 只为回环对端信任 X-Forwarded-*）。
# 只要请求带着转发头，就一律不认「本机来源」：否则同机反代、或把
# FORWARDED_ALLOW_IPS 放宽之后伪造 ``X-Forwarded-For: 127.0.0.1``，都能重新拿回
# 本机豁免，把口令门整个绕过去。失败关闭。
FORWARDED_HEADERS = ("x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "forwarded")


def is_loopback_request(request: Any) -> bool:
    """True when the peer of ``request`` is on the loopback interface.

    This is the trust anchor for handing out a session cookie: a request that
    arrives over loopback was made by somebody sitting at this machine.

    Requests carrying forwarding headers are never trusted, even from a
    loopback peer: a same-host reverse proxy (or a widened
    ``FORWARDED_ALLOW_IPS``) would otherwise turn every remote client into a
    loopback client and silently disable the LAN access gate.
    """
    client = getattr(request, "client", None)
    host = getattr(client, "host", "") if client is not None else ""
    if not is_loopback_host(str(host or "")):
        return False
    headers = getattr(request, "headers", None)
    if headers is not None:
        for name in FORWARDED_HEADERS:
            if headers.get(name):
                return False
    return True


def secret_fingerprint(secret: str) -> str:
    """A short, non-reversible label for a secret, safe to write to a log.

    The full LAN password goes to the console, ``config/secrets.json``, the
    single-instance file and ``GET /api/system/access``; logs end up in
    diagnostics bundles that users hand to other people, so they only get
    this fingerprint.
    """
    value = (secret or "").strip()
    if not value:
        return ""
    digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:8]
    return f"{value[:4]}…{digest}"


class SessionAuth:
    """The session credential.

    The raw token is the credential for ``/api/window/focus`` and is written
    to the single-instance file, so putting it into a cookie would turn any
    cookie leak into a full takeover. The cookie therefore carries
    ``HMAC(token, b"tela-session")``: stable for the lifetime of the process,
    useless without the token.
    """

    def __init__(self, token: str) -> None:
        self._token = token or ""

    @property
    def token(self) -> str:
        return self._token

    def cookie_value(self) -> str:
        return hmac.new(self._token.encode("utf-8"), SESSION_COOKIE_INFO, hashlib.sha256).hexdigest()

    def accepts(self, cookie: str = "", header: str = "") -> bool:
        """True when the request carries a valid session credential.

        The cookie holds the derivation; the header holds the raw token (that
        is what scripts and curl use).
        """
        if cookie and hmac.compare_digest(
            cookie.encode("utf-8"), self.cookie_value().encode("utf-8")
        ):
            return True
        if header and hmac.compare_digest(
            header.encode("utf-8"), self._token.encode("utf-8")
        ):
            return True
        return False


class AccessThrottle:
    """按来源记录口令失败次数：超限短暂锁定，每次失败再加固定延迟。

    状态只放进程内：重启等于清空，锁定的目的也只是把在线爆破从「线路速度」
    压到「每分钟几次」，不替代防火墙、TLS 或反向代理。
    """

    def __init__(
        self,
        max_failures: float = ACCESS_MAX_FAILURES,
        lockout: float = ACCESS_LOCKOUT_SECONDS,
        delay: float = ACCESS_FAILURE_DELAY,
    ) -> None:
        self.max_failures = max(1, int(max_failures))
        self.lockout = max(0.0, lockout)
        self.delay = max(0.0, delay)
        # 来源 -> [连续失败次数, 锁定截止时间, 最后一次失败时间]
        self._state: dict[str, list[float]] = {}

    def locked_for(self, key: str) -> float:
        """剩余锁定秒数；0 表示未锁定。"""
        _failures, locked_until, _seen = self._state.get(key, [0.0, 0.0, 0.0])
        remaining = locked_until - time.monotonic()
        if remaining > 0:
            return remaining
        if locked_until:
            self._state.pop(key, None)  # 锁已过期，计数归零
        return 0.0

    def record_failure(self, key: str) -> None:
        failures, _locked_until, _seen = self._state.get(key, [0.0, 0.0, 0.0])
        failures += 1
        now = time.monotonic()
        locked_until = 0.0
        if failures >= self.max_failures:
            locked_until = now + self.lockout
            failures = 0.0  # 解锁后重新计数，避免一次手滑被永久惩罚
        self._state[key] = [failures, locked_until, now]
        self._prune()

    def reset(self, key: str) -> None:
        self._state.pop(key, None)

    def _prune(self) -> None:
        """回收过期与长期闲置的来源，避免按 IP 无限增长。

        只清「锁定已过期」的条目是不够的：失败次数没到阈值、``locked_until``
        一直是 0 的条目永远不会被回收，扫一遍 IP 段就能把字典撑大。
        """
        if len(self._state) <= 512:
            return
        now = time.monotonic()
        idle_cutoff = now - max(self.lockout, 300.0)
        for key, (_failures, until, seen) in list(self._state.items()):
            if (until and until < now) or seen < idle_cutoff:
                self._state.pop(key, None)


class AccessGate:
    """The LAN access gate: one shared secret plus an opaque cookie.

    The cookie used to be ``sha256(secret)``: a stolen cookie was a hash of the
    password (brute-forceable offline) and it stayed valid across restarts. It
    is now ``HMAC(process key, b"tela-access")`` - opaque, useless without the
    process key, and invalid after a restart.
    """

    def __init__(
        self,
        secret: str = "",
        *,
        throttle: AccessThrottle | None = None,
        cookie_key: bytes | None = None,
    ) -> None:
        self.secret = (secret or "").strip()
        self.enabled = bool(self.secret)
        self.throttle = throttle or AccessThrottle()
        # 进程内随机：cookie 因此与口令无关，重启即失效。
        self._cookie_key = cookie_key or _secrets.token_bytes(32)

    @property
    def cookie_value(self) -> str:
        return hmac.new(self._cookie_key, ACCESS_COOKIE_INFO, hashlib.sha256).hexdigest()

    def secret_matches(self, given: str) -> bool:
        if not self.enabled or not given:
            return False
        return hmac.compare_digest(given.encode("utf-8"), self.secret.encode("utf-8"))

    def cookie_matches(self, value: str) -> bool:
        if not self.enabled or not value:
            return False
        return hmac.compare_digest(value.encode("utf-8"), self.cookie_value.encode("utf-8"))


def resolve_access_secret(*, bind_host: str, store: SecretStore) -> str:
    """The access secret this instance should use.

    Priority: ``TELA_SHARED_SECRET`` > the persisted ``lanAccessSecret`` > a
    freshly generated one (which is persisted for the next start).

    A non-loopback bind *requires* a secret: without one every device on the
    network could take a session cookie and drive the whole API. A loopback
    bind keeps the gate off unless a secret was configured explicitly.
    """
    env_secret = (os.environ.get(ENV_ACCESS_SECRET, "") or "").strip()
    if env_secret:
        return env_secret
    if is_loopback(bind_host):
        return ""
    stored = store.lan_access_secret()
    if stored:
        return stored
    generated = _secrets.token_urlsafe(24)
    store.set_lan_access_secret(generated)
    return generated


def lan_urls(bind_host: str, port: int) -> list[str]:
    """Addresses other devices can open, with a trailing slash."""
    host = (bind_host or "").strip()
    if not host or not port or is_loopback(host):
        return []
    if is_wildcard(host):
        return [f"http://{ip}:{port}/" for ip in lan_addresses()]
    return [f"http://{host}:{port}/"]


# 口令页是操作者被锁在门外时唯一能看到的页面，所以它自带样式：既不能依赖
# web/dist 构建过，也不能依赖静态资源通过口令门（/assets/* 同样要过 guard）。
# 但配色/圆角/字体沿用 web/src/styles.css 的设计令牌，布局里只引用同名变量，
# 不写死颜色；tests/test_access_page.py 会比对这里的取值与 styles.css，
# 两份调色板不可能悄悄漂移。
ACCESS_PAGE_TOKENS = {
    "bg": "#0b0e14",
    "surface-1": "#11151d",
    "surface-2": "#161b24",
    "border": "#2e3746",
    "border-soft": "#232b37",
    "text": "#e8edf5",
    "text-soft": "#c3ccda",
    "muted": "#9aa6b8",
    "text-faint": "#6f7c90",
    "accent": "#f0b45e",
    "accent-dim": "rgba(240, 180, 94, 0.14)",
    "accent-border": "rgba(240, 180, 94, 0.38)",
    "radius-sm": "6px",
    "radius": "9px",
    "radius-lg": "12px",
    "shadow-3": "0 18px 48px rgba(0, 0, 0, 0.5)",
    "font-ui": (
        '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif'
    ),
    "font-display": (
        '"Segoe UI Variable Display", "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif'
    ),
    "font-mono": (
        '"Cascadia Code", "Cascadia Mono", "JetBrains Mono", Consolas, "Courier New", monospace'
    ),
}

# {{TOKENS}} / {{URL}} 由 access_page_html() 填充，避免与 CSS 的大括号打架。
ACCESS_PAGE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Tela Desktop · 需要访问口令</title>
<style>
:root {
  color-scheme: dark;
{{TOKENS}}
}
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0; min-height: 100vh; padding: 32px;
  display: flex; align-items: center; justify-content: center;
  background: var(--bg); color: var(--text);
  font-family: var(--font-ui); font-size: 13px; line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
main {
  width: 100%; max-width: 560px; padding: 32px;
  border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--surface-1); box-shadow: var(--shadow-3);
}
.eyebrow {
  display: inline-block; margin: 0 0 14px; padding: 3px 9px;
  border: 1px solid var(--accent-border); border-radius: 999px;
  background: var(--accent-dim); color: var(--accent);
  font-size: 11px; letter-spacing: 0.06em;
}
h1 {
  margin: 0 0 10px; font-family: var(--font-display);
  font-size: 19px; font-weight: 600; letter-spacing: -0.01em;
}
p { margin: 0 0 16px; color: var(--muted); }
p.lead { color: var(--text-soft); }
ol { margin: 0; padding-left: 20px; color: var(--muted); }
li { margin: 0 0 14px; }
li:last-child { margin-bottom: 0; }
li > span { display: block; margin-bottom: 8px; }
code { font-family: var(--font-mono); font-size: 12px; }
p code {
  padding: 2px 6px; border: 1px solid var(--border-soft);
  border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text);
}
pre {
  margin: 0; padding: 12px 14px; overflow-x: auto;
  border: 1px solid var(--border-soft); border-radius: var(--radius);
  background: var(--surface-2);
}
pre code { color: var(--accent); }
footer {
  margin-top: 20px; padding-top: 14px;
  border-top: 1px solid var(--border-soft);
  color: var(--text-faint); font-size: 12px;
}
</style></head><body><main>
<p class="eyebrow">局域网访问</p>
<h1>需要访问口令</h1>
<p class="lead">这个实例开启了访问口令（<code>TELA_SHARED_SECRET</code>），直接打开地址不会授权。</p>
<ol>
<li><span>用带口令的完整链接访问一次：</span><pre><code>{{URL}}</code></pre></li>
<li>验证通过后会写入 <code>tela_access</code> cookie 并跳回干净地址，之后直接打开首页即可。</li>
<li>口令不会留在地址栏历史里；换了浏览器或清了 cookie，需要重新走一次。</li>
</ol>
<footer>口令由部署者设置。忘记口令时，需重启实例并修改 <code>TELA_SHARED_SECRET</code>。</footer>
</main></body></html>"""


def access_page_html(host_hint: str = "", scheme: str = "http") -> str:
    """口令页；``host_hint`` / ``scheme`` 来自请求，只用来把示例地址写准。"""
    host = (host_hint or "").strip()
    # Host 头是请求方给的，写回页面前必须确认它长得像个地址：只允许字母、
    # 数字、点、横线、方括号和冒号（IPv6 与 :port 都要过），并且转义。
    if not host or len(host) > 80 or not re.fullmatch(r"[A-Za-z0-9.\-\[\]:]+", host):
        host = "<主机>:<端口>"
    # 挂在 HTTPS 反向代理后面时，示例写 http:// 会把人引到一个连不上的地址。
    proto = (scheme or "").strip().lower()
    if proto not in {"http", "https"}:
        proto = "http"
    url = html.escape(f"{proto}://{host}/?k=<口令>")
    tokens = "\n".join(f"  --{name}: {value};" for name, value in ACCESS_PAGE_TOKENS.items())
    return ACCESS_PAGE_HTML.replace("{{TOKENS}}", tokens).replace("{{URL}}", url)
