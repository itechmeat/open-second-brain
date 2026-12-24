"""Captured turns on a shared server: what is sent, kept and given up.

A turn the server confirmed is never sent again, one that certainly did not
arrive stays in order, and one whose fate is unknown is not repeated. Closing a
session has one limit for all its calls.
"""

from __future__ import annotations

import os
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
for entry in (str(ROOT), str(Path(__file__).resolve().parent)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from http_standin import StandIn, http, send_json, send_raw  # noqa: E402
from test_provider_shared_server import KEY, LOGGER, URL, _SharedServerTestCase  # noqa: E402

from plugins.hermes import http_bridge  # noqa: E402
from plugins.hermes import provider as provider_module  # noqa: E402
from plugins.hermes.bridge import McpBrainBridge  # noqa: E402
from plugins.hermes.http_bridge import DRAIN_MARKER  # noqa: E402

AWAY = send_raw(http("503 Service Unavailable", DRAIN_MARKER.encode()))
#: How long a test may take on a loaded runner where a wait would take longer.
PROMPT = 8.0


class _TurnsTestCase(_SharedServerTestCase):
    def setUp(self) -> None:
        super().setUp()
        os.environ[URL] = self.server.url
        os.environ[KEY] = "key-one"

    def capture(self, provider, *questions: str) -> None:
        for question in questions:
            provider.sync_turn(question, "answer")
            provider._drain_captures()

    def segments(self, server: StandIn | None = None) -> list[dict]:
        calls = (server or self.server).calls("tools/call")
        return [call.body["params"]["arguments"] for call in calls]

    def questions(self, server: StandIn | None = None) -> list[list[str]]:
        """The questions of every segment that arrived, by their first 3 characters."""
        return [
            [line[6:9] for line in segment["text"].split("\n") if line.startswith("User: ")]
            for segment in self.segments(server)
        ]

    def kept(self, provider) -> list[str]:
        return [question[:3] for question, _answer in provider._buffer]


class BatchTests(_TurnsTestCase):
    def test_turns_piled_up_in_an_outage_arrive_once_and_in_order(self):
        provider = self.session()
        self.server.on("tools/call", AWAY)
        names = [f"q{n:02}" for n in range(12)]
        with self.assertLogs(LOGGER, "WARNING"):
            for name in names:
                self.capture(provider, name + "x" * 200_000)
                provider.on_pre_compress([])
        self.assertEqual(self.kept(provider), names)
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        with self.assertNoLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
        self.assertEqual(self.kept(provider), [])
        self.assertEqual(sum(self.questions(), []), names)
        self.assertGreater(len(self.segments()), 1)
        bounds = [(int(s["turn_start"]), int(s["turn_end"])) for s in self.segments()]
        self.assertEqual(bounds[0][0], 0)
        self.assertEqual(bounds[-1][1], 12)
        for before, after in zip(bounds, bounds[1:]):
            self.assertEqual(before[1], after[0])
        for call in self.server.calls("tools/call"):
            self.assertLessEqual(len(call.raw), http_bridge.MAX_REQUEST_BYTES)
        provider.on_session_end([])
        self.assertEqual(sum(self.questions(), []), names)

    def test_a_flush_that_fits_is_one_segment_as_from_a_local_child(self):
        provider = self.session()
        self.capture(provider, "one", "two")
        provider.on_session_end([], interrupted=True)
        text = "User: one\nAssistant: answer\n\nUser: two\nAssistant: answer"
        expected = {
            "session_id": "s", "turn_start": "0", "turn_end": "2", "text": text, "interrupted": True
        }
        self.assertEqual(self.segments(), [expected])

    def test_one_turn_that_is_too_long_is_cut_and_costs_no_other(self):
        provider = self.session()
        self.capture(provider, "one", "big" + "\u0001" * 2_000_000, "two")
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_session_end([])
        self.assertEqual(sum(self.questions(), []), ["one", "big", "two"])
        self.assertIn("too long", "".join(logs.output))
        self.assertIn("bytes and the server reads at most", "".join(logs.output))

    def test_a_turn_a_proxy_finds_too_long_is_given_up_alone(self):
        def reply(conn, request):
            if b"big" in request.raw:
                conn.sendall(http("413 Content Too Large"))
            else:
                send_json({})(conn, request)

        provider = self.session()
        self.capture(provider, "one", "big", "two")
        self.server.on("tools/call", reply)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_session_end([])
        self.assertIn("1 captured turn is given up", "".join(logs.output))
        self.assertIn("413", "".join(logs.output))
        self.assertEqual(self.kept(provider), [])
        arrived = [q for q in self.questions() if "big" not in q]
        self.assertEqual(sum(arrived, []), ["one", "two"])


class FailureTests(_TurnsTestCase):
    def setUp(self) -> None:
        super().setUp()
        limit = patch.object(http_bridge, "MAX_REQUEST_BYTES", 1000)
        limit.start()
        self.addCleanup(limit.stop)

    def fail_after(self, confirmed: int, failure) -> None:
        def reply(conn, request):
            done = len(self.server.calls("tools/call")) <= confirmed
            (send_json({}) if done else failure)(conn, request)

        self.server.on("tools/call", reply)

    def long_session(self):
        provider = self.session()
        self.capture(provider, *(f"q{n:02}" + "x" * 500 for n in range(4)))
        return provider

    def test_an_outage_in_the_middle_keeps_the_rest(self):
        provider = self.long_session()
        self.fail_after(1, AWAY)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_pre_compress([])
        self.assertEqual(self.kept(provider), ["q01", "q02", "q03"])
        self.assertIn("shutting down", "".join(logs.output))
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        provider.on_session_end([])
        self.assertEqual(self.questions(), [["q01"], ["q02"], ["q03"]])

    def test_a_segment_whose_fate_is_unknown_is_not_repeated_and_the_rest_is_kept(self):
        for failure in (lambda _conn, _request: None, send_raw(http("502 Bad Gateway"))):
            with self.subTest(failure=failure):
                self.server.requests.clear()
                self.server.on("tools/call", send_json({}))
                provider = self.long_session()
                self.fail_after(1, failure)
                with self.assertLogs(LOGGER, "WARNING") as logs:
                    provider.on_pre_compress([])
                self.assertEqual(self.questions(), [["q00"], ["q01"]])
                self.assertEqual(self.kept(provider), ["q02", "q03"])
                self.assertIn("may have been carried out", "".join(logs.output))

    def test_a_segment_the_tool_refuses_costs_no_other(self):
        def refuse(conn, request):
            if b"q01" in request.raw:
                conn.sendall(http("200 OK", b'{"id":null,"error":{"message":"not this one"}}'))
            else:
                send_json({})(conn, request)

        provider = self.long_session()
        self.server.on("tools/call", refuse)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_pre_compress([])
        self.assertIn("not this one", "".join(logs.output))
        self.assertEqual(self.questions(), [["q00"], ["q01"], ["q02"], ["q03"]])
        self.assertEqual(self.kept(provider), [])

    def test_turns_wait_while_the_key_is_refused(self):
        provider = self.long_session()
        refused = send_raw(http("401 Unauthorized"))
        self.server.on("tools/call", refused)
        self.server.on("initialize", refused)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_session_end([])
        self.assertEqual(self.kept(provider), ["q00", "q01", "q02", "q03"])
        self.assertIn("HTTP 401", "".join(logs.output))

    def test_no_more_than_the_bound_is_kept_and_the_newest_stay(self):
        provider = self.long_session()
        self.server.on("tools/call", AWAY)
        with (
            patch.object(provider_module, "_KEPT_TURNS_CHARS", 1100),
            self.assertLogs(LOGGER, "WARNING") as logs,
        ):
            provider.on_pre_compress([])
        self.assertEqual(self.kept(provider), ["q02", "q03"])
        self.assertIn("2 captured turns are given up", "".join(logs.output))

    def test_a_refused_call_is_logged_with_its_reason(self):
        provider = self.session()
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_memory_write("add", "memory", "x" * 2000)
        self.assertIn("the server reads at most", logs.output[0])

    def test_turns_left_at_the_end_are_named_with_the_place_that_holds_them(self):
        provider = provider_module.OpenSecondBrainMemoryProvider()
        home = str(self.config.parent)
        provider.initialize("s", hermes_home=home)
        self.capture(provider, "one")
        self.server.on("tools/call", AWAY)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.shutdown()
        transcript = provider._transcript_path()
        self.assertIn(str(transcript), logs.output[-1])
        self.assertIn('"user": "one"', transcript.read_text(encoding="utf-8"))


class ClosingTests(_TurnsTestCase):
    def closing(self, provider) -> float:
        began = time.monotonic()
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
            provider.shutdown()
        return time.monotonic() - began

    def test_a_server_that_hangs_costs_the_closing_one_limit(self):
        os.environ["OPEN_SECOND_BRAIN_MCP_TIMEOUT"] = "30"
        self.server.on("initialize", self.server.hang)
        with patch.object(provider_module, "_CLOSE_SECONDS", 1.0):
            with patch.object(http_bridge.HttpBrainBridge, "start"):
                with patch.object(http_bridge.HttpBrainBridge, "list_tools", return_value=[]):
                    with self.assertLogs(LOGGER, "WARNING"):
                        provider = self.session()
            self.capture(provider, "one")
            self.assertLess(self.closing(provider), PROMPT)
        self.assertEqual(self.kept(provider), ["one"])

    def test_a_server_that_was_found_dead_is_asked_once_by_the_closing(self):
        os.environ["OPEN_SECOND_BRAIN_MCP_TIMEOUT"] = "0.5"
        self.server.on("initialize", self.server.hang)
        with self.assertLogs(LOGGER, "WARNING"):
            provider = self.session()
        provider._bridge._pause_until = 0.0  # long ago
        self.server.requests.clear()
        self.capture(provider, "one")
        self.closing(provider)
        self.assertEqual(len(self.server.calls("initialize")), 1)
        self.assertEqual(self.kept(provider), ["one"])

    def test_the_limit_is_thirty_seconds_and_new_for_a_session_that_goes_on(self):
        provider = self.session()
        self.assertAlmostEqual(provider._close_by() - time.monotonic(), 30.0, delta=2.0)
        first = provider._close_by()
        self.assertEqual(provider._close_by(), first)
        self.capture(provider, "one")
        self.assertGreater(provider._close_by(), first)


class OtherServerTests(_TurnsTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.other = StandIn()
        self.addCleanup(self.other.close)

    def unsent(self, shut_down: bool):
        provider = self.session()
        self.capture(provider, "one")
        self.server.on("tools/call", AWAY)
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
            if shut_down:
                provider.shutdown()
        self.assertEqual(self.kept(provider), ["one"])
        return provider

    def test_unsent_turns_do_not_follow_to_another_server_or_key(self):
        for shut_down in (False, True):
            for url, key in ((self.other.url, "key-one"), (self.server.url, "key-two")):
                with self.subTest(shut_down=shut_down, key=key):
                    os.environ[URL], os.environ[KEY] = self.server.url, "key-one"
                    provider = self.unsent(shut_down)
                    os.environ[URL], os.environ[KEY] = url, key
                    with self.assertLogs(LOGGER, "WARNING") as logs:
                        provider.initialize("t")
                    self.assertIn("1 turn was captured for another", "".join(logs.output))
                    self.assertEqual(self.kept(provider), [])
                    self.server.requests.clear()
                    self.server.on("tools/call", send_json({}))
                    provider.on_session_end([])
                    self.assertEqual(self.segments(), [])
                    self.assertEqual(self.segments(self.other), [])

    def test_unsent_turns_do_not_follow_to_a_local_child(self):
        provider = self.unsent(False)
        del os.environ[URL]
        os.environ["VAULT_DIR"] = "v"
        with (
            patch.object(McpBrainBridge, "start"),
            patch.object(McpBrainBridge, "call_tool") as call,
            self.assertLogs(LOGGER, "WARNING"),
        ):
            provider.initialize("t")
            provider.on_session_end([])
        call.assert_not_called()

    def test_unsent_turns_stay_for_a_new_session_on_the_same_server(self):
        provider = self.unsent(True)
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        provider.initialize("t")
        provider.on_session_end([])
        self.assertEqual(self.questions(), [["one"]])


if __name__ == "__main__":
    unittest.main()
