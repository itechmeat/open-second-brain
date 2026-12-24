"""The memory provider with ``OPEN_SECOND_BRAIN_MCP_URL``: one shared server.

Pins what the setting changes (no local child, no local vault needed), whose
name and credential each profile uses, what a server that is away costs, and
that nothing changes without the setting.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
for entry in (str(ROOT), str(Path(__file__).resolve().parent)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from http_standin import StandIn, http, send_json, send_raw  # noqa: E402
from test_profile_scope import make_fake_scope  # noqa: E402

from plugins.hermes import cli  # noqa: E402
from plugins.hermes import config as cfg  # noqa: E402
from plugins.hermes import provider as provider_module  # noqa: E402
from plugins.hermes.bridge import BridgeError, McpBrainBridge  # noqa: E402
from plugins.hermes.http_bridge import DRAIN_MARKER, HttpBrainBridge  # noqa: E402
from plugins.hermes.provider import MEMORY_TOOLS, OpenSecondBrainMemoryProvider  # noqa: E402

URL = "OPEN_SECOND_BRAIN_MCP_URL"
KEY = "OPEN_SECOND_BRAIN_MCP_API_KEY"
CONSENT = "OPEN_SECOND_BRAIN_MCP_ALLOW_INSECURE_HTTP"
LOGGER = "plugins.hermes.provider"


class _SharedServerTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.server = StandIn()
        self.addCleanup(self.server.close)
        self.server.on("tools/list", send_json({"tools": [{"name": n} for n in MEMORY_TOOLS]}))
        environment = patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        for name in (*cfg.PROFILE_SCOPED_ENV, *cfg.SCOPE_FIRST_ENV, URL, KEY, CONSENT):
            os.environ.pop(name, None)
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.config = Path(work.name) / "config.yaml"
        os.environ["OPEN_SECOND_BRAIN_CONFIG"] = str(self.config)
        provider_module._reset_shared_bridges_for_tests()
        self.addCleanup(provider_module._reset_shared_bridges_for_tests)
        cfg._reset_scope_warnings_for_tests()
        self.addCleanup(cfg._reset_scope_warnings_for_tests)
        # Whatever is installed on the machine that runs the suite.
        self.hermes = patch.dict(sys.modules, {"agent": None, "agent.secret_scope": None})
        self.hermes.start()
        self.addCleanup(self.hermes.stop)

    @contextlib.contextmanager
    def profile(self, **values: str):
        """A multiplexed gateway with this profile's scope bound."""
        package, scope = make_fake_scope(multiplexed=True, values=values)
        with patch.dict(sys.modules, {"agent": package, "agent.secret_scope": scope}):
            yield

    def session(self) -> OpenSecondBrainMemoryProvider:
        provider = OpenSecondBrainMemoryProvider()
        provider.initialize("s")
        return provider

    def sent(self) -> dict:
        return self.server.calls("tools/call")[-1].body["params"]["arguments"]


class WithoutTheSettingTests(_SharedServerTestCase):
    def test_a_local_child_is_used_and_the_key_alone_changes_nothing(self):
        os.environ["VAULT_DIR"] = "some-vault"
        for url in (None, "", "  "):
            with self.subTest(url=url), patch.dict(os.environ, {KEY: "k", **({URL: url} if url else {})}):
                provider_module._reset_shared_bridges_for_tests()
                with patch.object(McpBrainBridge, "start"):
                    provider = self.session()
                self.assertIsInstance(provider._bridge, McpBrainBridge)
                self.assertEqual(provider._bridge._vault, "some-vault")
                self.assertIsNone(provider._remote_agent)

    def test_a_local_child_gets_every_turn_in_one_capture(self):
        os.environ["VAULT_DIR"] = "v"
        with (
            patch.object(McpBrainBridge, "start"),
            patch.object(McpBrainBridge, "call_tool", return_value={}) as call,
        ):
            provider = self.session()
            for number in range(3):
                provider.sync_turn(f"{number}" + "x" * 30_000, "answer")
                provider._drain_captures()
            provider.initialize("t")
            provider.shutdown()
        text = "\n\n".join(f"User: {n}{'x' * 30_000}\nAssistant: answer" for n in range(3))
        expected = {"session_id": "s", "turn_start": "0", "turn_end": "3", "text": text}
        call.assert_called_once_with("brain_pre_compact_extract", expected)

    def test_a_multiplexed_child_still_inherits_the_key_of_the_gateway(self):
        os.environ[KEY] = "gateway-key"
        with self.profile(VAULT_DIR="v"), patch.object(McpBrainBridge, "start"):
            provider = self.session()
        self.assertEqual(provider._bridge._env[KEY], "gateway-key")

    def test_nothing_of_the_http_transport_is_loaded(self):
        script = """
import os, sys
sys.modules["agent"] = None
from types import SimpleNamespace
import plugins.hermes
from plugins.hermes import cli, provider
# Not by unittest.mock, which loads ssl itself.
provider.McpBrainBridge.start = lambda self: None
memory = provider.OpenSecondBrainMemoryProvider()
memory.is_available()
memory.get_config_schema()
memory.get_status_config({})
memory.initialize("s")
cli.run(SimpleNamespace(o2b_command="status"))
cli.run(SimpleNamespace(o2b_command="config"))
unwanted = ("ssl", "http.client", "email.parser", "plugins.hermes.http_bridge")
print("loaded:", [name for name in unwanted if name in sys.modules])
"""
        for url, loaded in ((None, []), (self.server.url, ["plugins.hermes.http_bridge"])):
            environment = {**os.environ, "VAULT_DIR": "v", "PYTHONPATH": str(ROOT)}
            if url:
                environment[URL] = url
            with self.subTest(url=url):
                ran = subprocess.run(  # noqa: S603 - fixed argv, test-only
                    [sys.executable, "-c", script],
                    env=environment,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=60,
                )
                self.assertEqual(ran.returncode, 0, ran.stderr)
                said = ran.stdout.splitlines()[-1]
                if loaded:
                    self.assertIn(loaded[0], said)
                else:
                    self.assertEqual(said, "loaded: []")

    def test_the_name_of_a_shared_server_session_does_not_follow_to_a_local_child(self):
        os.environ["VAULT_AGENT_NAME"] = "alpha"
        os.environ["VAULT_DIR"] = "v"
        os.environ[URL] = self.server.url
        provider = self.session()
        self.assertEqual(provider._remote_agent, "alpha")
        del os.environ[URL]
        with (
            patch.object(McpBrainBridge, "start"),
            patch.object(McpBrainBridge, "call_tool", return_value={}) as call,
        ):
            provider.initialize("t")
            provider.handle_tool_call("brain_note", {"text": "x"})
        call.assert_called_once_with("brain_note", {"text": "x"})

    def test_no_vault_and_no_server_is_not_available(self):
        self.assertFalse(OpenSecondBrainMemoryProvider().is_available())


class WithTheSettingTests(_SharedServerTestCase):
    def setUp(self) -> None:
        super().setUp()
        os.environ[URL] = self.server.url
        os.environ[KEY] = "key-one"

    def test_no_vault_is_needed_and_no_child_is_started(self):
        with patch.object(McpBrainBridge, "start", side_effect=AssertionError("a child")):
            provider = OpenSecondBrainMemoryProvider()
            self.assertTrue(provider.is_available())
            provider.initialize("s")
        self.assertIsInstance(provider._bridge, HttpBrainBridge)
        self.assertEqual({t["name"] for t in provider.get_tool_schemas()}, set(MEMORY_TOOLS))
        self.assertEqual(self.server.requests[0].headers["authorization"], "Bearer key-one")

    def test_an_unusable_address_is_reported_and_never_replaced_by_a_child(self):
        os.environ[URL] = "http://user:secret-part@host/mcp"
        os.environ["VAULT_DIR"] = "some-vault"
        with (
            patch.object(McpBrainBridge, "start", side_effect=AssertionError("a child")),
            self.assertLogs(LOGGER, "ERROR") as logs,
        ):
            provider = self.session()
        with self.assertRaisesRegex(BridgeError, URL):
            provider.handle_tool_call("brain_note", {"text": "x"})
        self.assertNotIn("secret-part", "".join(logs.output))

    def test_plain_http_to_another_machine_needs_the_consent_of_the_operator(self):
        os.environ[URL] = "http://192.0.2.1:8765/mcp"
        for value, consent in (("", False), ("false", False), ("nonsense", False), ("true", True)):
            with self.subTest(value=value):
                os.environ[CONSENT] = value
                self.assertIs(cfg.remote_server().allow_insecure_http, consent)
        with patch.object(HttpBrainBridge, "start"):
            self.assertIsNone(self.session()._bridge._problem)
            os.environ[CONSENT] = "false"
            self.assertIn(CONSENT, self.session()._bridge._problem)

    def test_the_settings_do_not_show_the_key(self):
        os.environ[URL] = "http://user:hidden-part@127.0.0.1:1/mcp"
        os.environ[KEY] = "hidden-key"
        shown = repr(cfg.remote_server())
        self.assertNotIn("hidden", shown)
        self.assertIn("RemoteServer", shown)

    def test_writes_carry_the_name_of_the_profile(self):
        os.environ["VAULT_AGENT_NAME"] = "alpha"
        provider = self.session()
        for name in ("brain_feedback", "brain_apply_evidence", "brain_note", "brain_board"):
            with self.subTest(tool=name):
                provider.handle_tool_call(name, {"text": "x"})
                self.assertEqual(self.sent()["agent"], "alpha")
        provider.handle_tool_call("brain_note", {"text": "x", "agent": "named"})
        self.assertEqual(self.sent()["agent"], "named")
        provider.handle_tool_call("brain_search", {"query": "x"})
        self.assertNotIn("agent", self.sent())

    def test_a_profile_without_a_name_claims_none(self):
        self.session().handle_tool_call("brain_note", {"text": "x"})
        self.assertNotIn("agent", self.sent())

    def test_a_server_that_was_away_at_the_start_serves_the_session_once_it_is_back(self):
        away = send_raw(http("503 Service Unavailable", DRAIN_MARKER.encode()))
        self.server.on("initialize", away)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider = self.session()
        self.assertIn("tries it again", logs.output[0])
        with self.assertRaisesRegex(BridgeError, "shutting down"):
            provider.handle_tool_call("brain_note", {"text": "x"})
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        self.assertIn("ok", provider.handle_tool_call("brain_note", {"text": "x"}))

    def test_captured_turns_wait_for_a_server_that_is_away(self):
        provider = self.session()
        self.server.on("tools/call", send_raw(http("503 Service Unavailable", DRAIN_MARKER.encode())))
        provider.sync_turn("question", "answer")
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_pre_compress([])
        self.assertEqual(provider._buffer, [("question", "answer", "s")])
        self.server.on("tools/call", send_json({}))
        provider.on_session_end([])
        self.assertEqual(provider._buffer, [])
        self.assertIn("question", self.sent()["text"])

    def test_captured_turns_that_may_have_arrived_are_not_sent_twice(self):
        provider = self.session()
        self.server.on("tools/call", lambda _conn, _request: None)
        provider.sync_turn("question", "answer")
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
        self.assertEqual(provider._buffer, [])
        self.assertEqual(len(self.server.calls("tools/call")), 1)

    def test_an_error_at_the_start_or_an_odd_tool_does_not_cost_the_session(self):
        def refuse(conn, request):
            body = {"id": request.body["id"], "error": {"message": "store is busy"}}
            conn.sendall(http("200 OK", json.dumps(body).encode()))

        self.server.on("initialize", refuse)
        with self.assertLogs(LOGGER, "WARNING"):
            provider = self.session()
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        self.server.on("tools/list", send_json({"tools": [{"name": ["x"]}, {"name": "brain_note"}]}))
        self.assertIn("ok", provider.handle_tool_call("brain_note", {"text": "x"}))
        self.assertIn("ok", self.session().handle_tool_call("brain_note", {"text": "x"}))

    def test_a_server_with_a_narrowed_tool_set_is_named(self):
        self.server.on("tools/list", send_json({"tools": [{"name": "brain_note"}]}))
        with self.assertLogs(LOGGER, "WARNING") as logs:
            self.session()
        self.assertIn("brain_context_pack", logs.output[0])
        self.assertNotIn("brain_note,", logs.output[0])

    def test_status_names_the_server_and_not_a_vault_that_is_not_used(self):
        os.environ["VAULT_DIR"] = "local-vault"
        os.environ[URL] = self.server.url + "?private=1"
        label = f"http://127.0.0.1:{self.server.port}"
        provider = OpenSecondBrainMemoryProvider()
        status = provider.get_status_config({})
        self.assertEqual(status["server"], label)
        self.assertNotIn("vault", status)
        fields = {f["key"]: f["required"] for f in provider.get_config_schema()}
        self.assertFalse(fields["vault"])
        for command in ("status", "config"):
            with self.subTest(command=command), contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(cli.run(SimpleNamespace(o2b_command=command)), 0)
                self.assertIn(label, out.getvalue())
                self.assertNotIn("local-vault", out.getvalue())
                self.assertNotIn("private", out.getvalue())
                self.assertNotIn("key-one", out.getvalue())


class MultiplexedTests(_SharedServerTestCase):
    def test_each_profile_presents_its_own_credential_and_name(self):
        def profile(agent: str, key: str):
            return self.profile(
                OPEN_SECOND_BRAIN_MCP_URL=self.server.url,
                OPEN_SECOND_BRAIN_MCP_API_KEY=key,
                VAULT_AGENT_NAME=agent,
            )

        with profile("alpha", "token-a"):
            alpha = self.session()
        with profile("beta", "token-b"):
            beta = self.session()
        self.assertIsNot(alpha._bridge, beta._bridge)
        for provider, agent, key in ((alpha, "alpha", "token-a"), (beta, "beta", "token-b")):
            with profile(agent, key):
                provider.handle_tool_call("brain_note", {"text": "x"})
            call = self.server.calls("tools/call")[-1]
            self.assertEqual(call.headers["authorization"], f"Bearer {key}")
            self.assertEqual(self.sent()["agent"], agent)

    def test_the_environment_of_the_gateway_points_no_profile_at_a_server(self):
        os.environ[URL] = self.server.url
        os.environ[KEY] = "launch-key"
        with (
            self.profile(VAULT_DIR="v"),
            patch.object(McpBrainBridge, "start"),
            self.assertLogs("plugins.hermes.config", "WARNING") as logs,
        ):
            provider = self.session()
        self.assertIsInstance(provider._bridge, McpBrainBridge)
        self.assertEqual(self.server.connections, 0)
        self.assertIn(URL, "".join(logs.output))
        self.assertNotIn("launch-key", "".join(logs.output))

    def test_a_key_of_the_gateway_is_not_presented_for_a_profile(self):
        os.environ[KEY] = "launch-key"
        with (
            self.profile(OPEN_SECOND_BRAIN_MCP_URL=self.server.url),
            self.assertLogs("plugins.hermes.config", "WARNING"),
        ):
            self.session()
        self.assertNotIn("authorization", self.server.requests[0].headers)

    def test_profiles_with_different_timeouts_keep_their_own(self):
        seconds = []
        for value in ("5", "7", "0"):
            with self.profile(
                OPEN_SECOND_BRAIN_MCP_URL=self.server.url, OPEN_SECOND_BRAIN_MCP_TIMEOUT=value
            ):
                seconds.append(self.session()._bridge._timeout)
        self.assertEqual(seconds, [5.0, 7.0, 0.0])

    def test_a_disabled_timeout_of_a_profile_reaches_the_server(self):
        with self.profile(
            OPEN_SECOND_BRAIN_MCP_URL=self.server.url, OPEN_SECOND_BRAIN_MCP_TIMEOUT="0"
        ):
            provider = self.session()
            self.assertIn("ok", provider.handle_tool_call("brain_note", {"text": "x"}))


if __name__ == "__main__":
    unittest.main()
