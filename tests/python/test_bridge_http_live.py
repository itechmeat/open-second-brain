"""The shared-server bridge against the real ``o2b mcp --transport http``.

The stand-ins of the other files say what the bridge does with an answer; only
this file says that the server gives those answers. It skips with a visible
reason when the CLI is not on ``PATH``, like the anti-drift test.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
for entry in (str(ROOT), str(Path(__file__).resolve().parent)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from test_static_schemas import _kill_tree  # noqa: E402

from plugins.hermes import provider as provider_module  # noqa: E402
from plugins.hermes._schemas import STATIC_TOOL_SCHEMAS  # noqa: E402
from plugins.hermes.bridge import BridgeError, BridgeTransportError  # noqa: E402
from plugins.hermes.http_bridge import (  # noqa: E402
    MAX_REQUEST_BYTES,
    BridgeUnavailableError,
    HttpBrainBridge,
)
from plugins.hermes.provider import MEMORY_TOOLS, OpenSecondBrainMemoryProvider  # noqa: E402

SHARED_KEY = "shared-key-of-this-test"
START_SECONDS = 60.0


class LiveServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        o2b = shutil.which("o2b")
        if o2b is None:
            raise unittest.SkipTest("o2b CLI not on PATH; this file needs the live server")
        work = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        cls.addClassCleanup(work.cleanup)
        root = Path(work.name)
        vault = root / "vault"
        vault.mkdir()
        # Nothing of the machine that runs the suite: not its home, not its
        # brain, and no shared process a launcher could forward to.
        home = root / "home"
        home.mkdir()
        cls.env = {
            name: value
            for name, value in os.environ.items()
            if not name.startswith(("OPEN_SECOND_BRAIN_", "O2B_", "VAULT_", "XDG_"))
        }
        cls.env.update(
            HOME=str(home),
            USERPROFILE=str(home),
            LOCALAPPDATA=str(home / "local"),
            APPDATA=str(home / "roaming"),
            OPEN_SECOND_BRAIN_CONFIG=str(home / "config.yaml"),
        )
        setup = subprocess.run(  # noqa: S603 - fixed argv, test-only
            [o2b, "init", "--vault", str(vault), "--agent-name", "server-agent"],
            env=cls.env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=START_SECONDS,
        )
        if setup.returncode != 0:
            raise AssertionError(f"o2b init failed: {setup.stderr}")
        minted = subprocess.run(  # noqa: S603
            [o2b, "mcp", "token", "mint", "--agent", "alpha", "--vault", str(vault)],
            env=cls.env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=START_SECONDS,
        )
        token = re.search(r"o2bt_[\w-]+", minted.stdout)
        if token is None:
            raise AssertionError(f"no token was minted: {minted.stderr}")
        cls.token = token.group()
        log = root / "server.log"
        with log.open("w", encoding="utf-8") as stderr:
            cls.process = subprocess.Popen(  # noqa: S603
                [o2b, "mcp", "--transport", "http", "--port", "0"]
                + ["--vault", str(vault), "--harness", "hermes"],
                env={**cls.env, "OPEN_SECOND_BRAIN_MCP_API_KEY": SHARED_KEY},
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=stderr,
            )
        cls.addClassCleanup(cls._stop)
        until = time.monotonic() + START_SECONDS
        while time.monotonic() < until:
            said = re.search(r"listening on (http://\S+)", log.read_text(encoding="utf-8"))
            if said:
                cls.url = said.group(1) + "/mcp"
                return
            if cls.process.poll() is not None:
                break
            time.sleep(0.1)
        raise AssertionError(f"the server did not start: {log.read_text(encoding='utf-8')}")

    @classmethod
    def _stop(cls) -> None:
        _kill_tree(cls.process)
        cls.process.wait(timeout=START_SECONDS)

    def bridge(self, key: str | None) -> HttpBrainBridge:
        return HttpBrainBridge(url=self.url, api_key=key, timeout=60)

    def test_the_server_offers_what_the_provider_uses(self):
        tools = {tool["name"]: tool for tool in self.bridge(SHARED_KEY).list_tools()}
        self.assertLessEqual({*MEMORY_TOOLS, "brain_memory_bridge", "skills_attach"}, set(tools))
        for schema in STATIC_TOOL_SCHEMAS:
            with self.subTest(tool=schema["name"]):
                live = tools[schema["name"]]
                self.assertEqual({field: live.get(field) for field in schema}, schema)

    def test_a_session_of_the_provider_runs_against_it(self):
        with patch.dict(
            os.environ,
            {
                "OPEN_SECOND_BRAIN_MCP_URL": self.url,
                "OPEN_SECOND_BRAIN_MCP_API_KEY": SHARED_KEY,
                "OPEN_SECOND_BRAIN_CONFIG": self.env["OPEN_SECOND_BRAIN_CONFIG"],
                "VAULT_AGENT_NAME": "profile-agent",
            },
        ), patch.dict(sys.modules, {"agent": None, "agent.secret_scope": None}):
            self.addCleanup(provider_module._reset_shared_bridges_for_tests)
            provider = OpenSecondBrainMemoryProvider()
            provider.initialize("live")
            with self.assertNoLogs("plugins.hermes.provider", "WARNING"):
                self.assertIn("Active Brain Preferences", provider.system_prompt_block())
                self.assertIn("profile-agent", provider.prefetch("What did we decide about it?"))
                note = provider.handle_tool_call("brain_note", {"text": "a milestone"})
                self.assertIn('"agent": "profile-agent"', note)
                provider.on_memory_write("add", "memory", "the owner likes tea")
                provider.sync_turn("We decided to use tea.", "Noted.")
                provider.on_session_end([])
                provider.shutdown()

    def test_the_core_records_every_decision_of_a_long_session(self):
        settings = {
            "OPEN_SECOND_BRAIN_MCP_URL": self.url,
            "OPEN_SECOND_BRAIN_MCP_API_KEY": SHARED_KEY,
            "OPEN_SECOND_BRAIN_CONFIG": self.env["OPEN_SECOND_BRAIN_CONFIG"],
        }
        recorded: list[str] = []
        call_tool = HttpBrainBridge.call_tool

        def spy(*args, **kwargs):
            answer = call_tool(*args, **kwargs)
            for record in answer["structuredContent"]["records"]:
                if record["payload"]["extract_type"] == "decision":
                    recorded.append(record["payload"]["text"])
            return answer

        with (
            patch.dict(os.environ, settings),
            patch.dict(sys.modules, {"agent": None, "agent.secret_scope": None}),
            patch.object(HttpBrainBridge, "call_tool", spy),
            self.assertLogs("plugins.hermes.provider", "WARNING") as logs,
        ):
            self.addCleanup(provider_module._reset_shared_bridges_for_tests)
            provider = OpenSecondBrainMemoryProvider()
            provider.initialize("long")
            for name, length in (("one", 30_000), ("two", 30_000), ("three", 100_000)):
                provider.sync_turn(f"go\nDecision: {name}\n" + "a " * (length // 2), "yes")
                provider._drain_captures()
            provider.on_session_end([])
        self.assertEqual(recorded, ["one", "two", "three"])
        self.assertEqual(len(logs.output), 1)
        self.assertIn("first 40000 characters were sent", logs.output[0])

    def test_the_credential_decides_the_name_of_a_write(self):
        def agent(key: str, **args: str) -> str:
            answer = self.bridge(key).call_tool("brain_note", {"text": "x", **args})
            return answer["structuredContent"]["agent"]

        self.assertEqual(agent(SHARED_KEY), "server-agent")
        self.assertEqual(agent(SHARED_KEY, agent="beta"), "beta")
        self.assertEqual(agent(self.token), "alpha")
        self.assertEqual(agent(self.token, agent="alpha"), "alpha")
        with self.assertRaisesRegex(BridgeError, "agent-claim-refused"):
            agent(self.token, agent="beta")

    def test_text_with_unicode_line_ends_is_answered(self):
        bridge = self.bridge(SHARED_KEY)
        note = {"path": "Notes/line-ends.md", "content": "a\u0085b"}
        bridge.call_tool("brain_create_note", note)
        read = bridge.call_tool("brain_read_note", {"path": note["path"]})
        self.assertIn("a\u0085b", read["structuredContent"]["content"])

    def test_a_wrong_or_missing_key_is_refused(self):
        for key in ("wrong", None):
            with self.subTest(key=key):
                with self.assertRaisesRegex(BridgeUnavailableError, "HTTP 401 Unauthorized"):
                    self.bridge(key).start()

    def test_the_largest_request_is_read(self):
        bridge = self.bridge(SHARED_KEY)
        bridge.start()
        # A refusal by the tool, not by the transport: the body was read.
        with self.assertRaises(BridgeError) as caught:
            bridge.call_tool("no_such_tool", {"text": "x" * (MAX_REQUEST_BYTES - 300)})
        self.assertNotIsInstance(caught.exception, BridgeTransportError)
        self.assertNotIn("too large", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
