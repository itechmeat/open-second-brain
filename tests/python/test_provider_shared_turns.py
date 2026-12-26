"""Captured turns on a shared server: what is sent, kept and given up.

A turn the server confirmed is never sent again, one that certainly did not
arrive stays in order, and one whose fate is unknown is not repeated. Closing a
session has one limit for all its calls. A clock of this file moves by hand
where a limit is what is tested: the one of a runner may stand still for 16 ms.
"""

from __future__ import annotations

import json
import os
import re
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
for entry in (str(ROOT), str(Path(__file__).resolve().parent)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from http_standin import Clock, StandIn, http, send_json, send_raw  # noqa: E402
from test_provider_shared_server import KEY, LOGGER, URL, _SharedServerTestCase  # noqa: E402

from plugins.hermes import http_bridge  # noqa: E402
from plugins.hermes import provider as provider_module  # noqa: E402
from plugins.hermes.bridge import BridgeError, BridgeUnavailableError, McpBrainBridge  # noqa: E402
from plugins.hermes.http_bridge import DRAIN_MARKER, HttpBrainBridge  # noqa: E402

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
        return [turn[0][:3] for turn in provider._buffer]

    def clock(self) -> Clock:
        clock = Clock()
        for module in (provider_module, http_bridge):
            patched = patch.object(module, "time", clock)
            patched.start()
            self.addCleanup(patched.stop)
        return clock


class BatchTests(_TurnsTestCase):
    def test_turns_piled_up_in_an_outage_arrive_once_and_in_order(self):
        provider = self.session()
        self.server.on("tools/call", AWAY)
        names = [f"q{n:02}" for n in range(12)]
        with self.assertLogs(LOGGER, "WARNING"):
            for name in names:
                self.capture(provider, name + "x" * 30_000)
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

    def test_the_longest_batch_fits_a_request_in_any_script(self):
        provider = self.session()
        self.capture(provider, "one", "big" + "\u0001" * 2_000_000, "two")
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
        self.assertEqual(self.questions(), [["one"], ["big"], ["two"]])
        for call in self.server.calls("tools/call"):
            self.assertLess(len(call.raw), http_bridge.MAX_REQUEST_BYTES / 2)

    def test_a_batch_a_proxy_finds_too_long_is_given_up_alone(self):
        def reply(conn, request):
            if b"big" in request.raw:
                conn.sendall(http("413 Content Too Large"))
            else:
                send_json({})(conn, request)

        provider = self.session()
        self.capture(provider, "one", "big" + "x" * 50_000, "two")
        self.server.on("tools/call", reply)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_session_end([])
        self.assertEqual(len(logs.output), 1)
        self.assertIn("1 captured turn is given up", logs.output[0])
        self.assertIn("413", logs.output[0])
        self.assertEqual(self.kept(provider), [])
        self.assertEqual(self.questions(), [["one"], ["big"], ["two"]])


class CoreLimitTests(_TurnsTestCase):
    """The core reads the first 40,000 UTF-16 units of a capture and says nothing
    about the rest."""

    def setUp(self) -> None:
        super().setUp()
        self.read: list[str] = []

        def core(conn, request):
            args = request.body["params"]["arguments"]
            units = args["text"].encode("utf-16-le")[: 2 * 40_000]
            text = units.decode("utf-16-le", errors="replace")
            self.read += re.findall(r"^Decision: (\w+)", text, re.MULTILINE)
            send_json({})(conn, request)

        self.server.on("tools/call", core)

    def test_the_limit_is_the_one_of_the_core(self):
        source = ROOT / "src" / "core" / "delivery" / "pre-compact-extract.ts"
        self.assertIn("const DEFAULT_MAX_CHARS = 40_000;", source.read_text(encoding="utf-8"))
        self.assertEqual(provider_module._CAPTURE_UNITS, 40_000)

    def test_every_one_of_many_turns_is_read(self):
        names = [f"d{n}" for n in range(200)]
        for filling in ("word " * 200, "\U0001f600" * 500):
            with self.subTest(filling=ascii(filling[0])):
                self.read.clear()
                provider = self.session()
                for name in names:
                    provider._append_turn((filling, f"yes\nDecision: {name}", "s"), "s")
                with self.assertNoLogs(LOGGER, "WARNING"):
                    provider.on_session_end([])
                self.assertEqual(self.read, names)

    def test_what_stands_between_the_turns_counts_too(self):
        around = len("User: \nAssistant: answer\n\nUser: \nAssistant: answer")
        for more, segments in ((0, 1), (1, 2)):
            with self.subTest(more=more):
                self.server.requests.clear()
                provider = self.session()
                self.capture(provider, "a" * 20_000, "b" * (20_000 - around + more))
                provider.on_session_end([])
                sent = [len(segment["text"]) for segment in self.segments()]
                self.assertEqual(len(sent), segments)
                self.assertLessEqual(max(sent), 40_000)

    def test_a_turn_beyond_the_limit_is_cut_there_and_the_log_says_how_much(self):
        around = len("User: \nAssistant: answer")
        for question, sent in (
            ("x" * 50_000, "User: " + "x" * 39_994),
            # Never half of a character that counts twice.
            ("x" + "\U0001f600" * 25_000, "User: x" + "\U0001f600" * 19_996),
        ):
            with self.subTest(question=ascii(question[-1])):
                self.server.requests.clear()
                provider = self.session()
                self.capture(provider, question, "two")
                with self.assertLogs(LOGGER, "WARNING") as logs:
                    provider.on_session_end([])
                texts = [segment["text"] for segment in self.segments()]
                self.assertEqual(texts, [sent, "User: two\nAssistant: answer"])
                self.assertNotIn("max_chars", self.segments()[0])
                self.assertEqual(len(logs.output), 1)
                length = len(question.encode("utf-16-le")) // 2 + around
                self.assertIn(f"the other {length - 40_000} left out", logs.output[0])


class FailureTests(_TurnsTestCase):
    def setUp(self) -> None:
        super().setUp()
        limit = patch.object(provider_module, "_CAPTURE_UNITS", 600)  # one turn a segment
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

    def test_a_failure_after_a_turn_was_kept_loses_no_kept_turn(self):
        frozen = {"message": "frozen", "data": {"code": "vault_frozen"}}
        for name, failure, kept in (
            ("away", "503 Service Unavailable", ["q01", "q02", "q03"]),
            ("fate unknown", "502 Bad Gateway", ["q01", "q03"]),
            ("key refused", "401 Unauthorized", ["q01", "q02", "q03"]),
        ):
            with self.subTest(name):
                answer = send_raw(http(failure, DRAIN_MARKER.encode()))

                def reply(conn, request, answer=answer):
                    if b"q00" in request.raw:
                        send_json({})(conn, request)
                    elif b"q01" in request.raw:
                        said = {"id": request.body["id"], "error": frozen}
                        conn.sendall(http("200 OK", json.dumps(said).encode()))
                    else:
                        answer(conn, request)

                self.server.on("tools/call", send_json({}))
                provider = self.long_session()
                self.server.on("tools/call", reply)
                if name == "key refused":
                    self.server.on("initialize", answer)
                with self.assertLogs(LOGGER, "WARNING"):
                    provider.on_pre_compress([])
                self.assertEqual(self.kept(provider), kept)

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

    def answer_to_q01(self, answer: dict) -> None:
        """``answer`` is what the core says to the segment with that turn."""

        def reply(conn, request):
            said = {"result": {}, **(answer if b"q01" in request.raw else {})}
            if "error" in said:
                del said["result"]
            conn.sendall(http("200 OK", json.dumps({"id": request.body["id"], **said}).encode()))

        self.server.on("tools/call", reply)

    def flush_twice(self, answer: dict) -> tuple[list[str], str]:
        """What is kept after ``answer`` to one of four segments, and the log.
        The next flush, which the core takes, has to send what was kept."""
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        provider = self.long_session()
        self.answer_to_q01(answer)
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_pre_compress([])
        self.assertEqual(self.questions(), [["q00"], ["q01"], ["q02"], ["q03"]])
        kept = self.kept(provider)
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        provider.on_session_end([])
        self.assertEqual(sum(self.questions(), []), kept)
        return kept, "".join(logs.output)

    @staticmethod
    def tool_error(code: object) -> dict:
        said = [{"type": "text", "text": "the tool\nsays why"}]
        meta = {"open-second-brain/error": {"code": code}}
        return {"result": {"isError": True, "content": said, "_meta": meta}}

    def test_a_capture_of_which_nothing_was_stored_is_kept(self):
        errors = {"count": 0, "records": [], "errors": ["the tool says why"]}
        frozen = {"message": "the tool says why", "data": {"code": "vault_frozen"}}
        for name, answer in {
            "errors and no record": {"result": {"structuredContent": errors, "isError": False}},
            "a frozen brain": {"error": frozen},
            "no configuration": self.tool_error("config_unreadable"),
        }.items():
            with self.subTest(name):
                kept, log = self.flush_twice(answer)
                self.assertEqual(kept, ["q01"])
                self.assertIn("1 captured turn is kept for the next flush: the tool says why", log)

    def test_a_capture_that_may_be_stored_in_part_is_given_up_with_the_reason(self):
        part = {"count": 1, "records": [{}], "errors": ["the tool says why"]}
        for name, answer, reason in (
            ("a part", {"result": {"structuredContent": part}}, "only a part of their records"),
            ("unknown", self.tool_error("internal_error"), "given up: the tool says why"),
            ("odd code", self.tool_error(["vault_frozen"]), "given up: the tool says why"),
            ("no code", {"result": {"isError": True}}, "given up: the tool reports an error"),
        ):
            with self.subTest(name):
                kept, log = self.flush_twice(answer)
                self.assertEqual(kept, [])
                self.assertIn("1 captured turn is given up", log)
                self.assertIn(reason, log)

    def test_the_codes_are_those_of_the_server(self):
        source = "".join(
            (ROOT / "src" / "mcp" / name).read_text(encoding="utf-8")
            for name in ("frozen-refusal.ts", "stale-server.ts", "tool-error-codes.ts")
        )
        for code in (*provider_module._PASSING_REFUSALS, "open-second-brain/error"):
            self.assertIn(f'"{code}"', source)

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

    def test_the_bound_leaves_no_gap_before_a_newer_turn(self):
        provider = self.session()
        self.capture(provider, "old", "big" + "x" * 2000, "new")
        self.server.on("tools/call", AWAY)
        with (
            patch.object(provider_module, "_KEPT_TURNS_CHARS", 1100),
            self.assertLogs(LOGGER, "WARNING") as logs,
        ):
            provider.on_pre_compress([])
        self.assertEqual(self.kept(provider), ["new"])
        self.assertIn("2 captured turns are given up", "".join(logs.output))

    def test_a_refused_call_is_logged_with_its_reason(self):
        provider = self.session()
        with self.assertLogs(LOGGER, "WARNING") as logs:
            provider.on_memory_write("add", "memory", "x" * http_bridge.MAX_REQUEST_BYTES)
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
    @staticmethod
    def short_limit():
        return patch.multiple(provider_module, _FLUSH_SECONDS=1.0, _BATCH_SECONDS=0.5)

    def closing(self, provider) -> float:
        began = time.monotonic()
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
            provider.shutdown()
        return time.monotonic() - began

    def test_a_server_that_hangs_costs_the_closing_one_limit(self):
        os.environ["OPEN_SECOND_BRAIN_MCP_TIMEOUT"] = "30"
        self.server.on("initialize", self.server.hang)
        with self.short_limit():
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

    def test_the_steps_of_a_closing_have_thirty_seconds_together(self):
        clock = self.clock()
        provider = self.session()
        self.capture(provider, "one")
        cost = 0.0
        limits: list[float] = []

        def away(_bridge, _name, _args, *, until):
            limits.append(until - clock.now)
            clock.now += cost
            raise BridgeUnavailableError("away")

        def step(run, seconds: float) -> float | None:
            """The seconds ``run`` had, of which it takes ``seconds``; ``None`` when
            too few were left to send anything."""
            nonlocal cost
            limits.clear()
            cost = seconds / 2  # the end of a session tries twice
            with self.assertLogs(LOGGER, "WARNING"):
                run()
            return limits[0] if limits else None

        def end() -> None:
            provider.on_session_end([])

        with patch.object(HttpBrainBridge, "call_tool", away):
            self.assertEqual(step(end, 10), 30)
            clock.now += 25  # not a time the closing took
            self.assertEqual(step(end, 20), 20)
            self.assertIsNone(step(end, 0))  # used up
            clock.now += 31
            self.assertEqual(step(end, 30), 30)  # another closing
            self.capture(provider, "two")
            self.assertEqual(step(end, 30), 30)  # the session went on
            self.assertIsNone(step(lambda: provider.initialize("t"), 0))
            self.assertEqual(step(end, 10), 30)
            self.assertEqual(step(lambda: provider.initialize("u"), 0), 20)

    def test_a_server_that_is_back_before_the_shutdown_gets_the_turns(self):
        clock = self.clock()
        provider = self.session()
        self.capture(provider, "one")
        self.server.on("tools/call", AWAY)
        with self.assertLogs(LOGGER, "WARNING"):
            provider.on_session_end([])
        self.server.requests.clear()
        self.server.on("tools/call", send_json({}))
        clock.now += 40
        provider.shutdown()
        self.assertEqual(self.questions(), [["one"]])
        self.assertEqual(self.kept(provider), [])

    def test_turns_the_limit_leaves_no_time_for_are_kept(self):
        clock = self.clock()
        names = [f"q{n:02}" for n in range(12)]
        call_tool = HttpBrainBridge.call_tool

        def slow(*args, **kwargs):
            clock.now += 4
            if "q00" in args[2]["text"]:
                raise BridgeError("frozen", code="vault_frozen")
            return call_tool(*args, **kwargs)

        for hook in ("on_session_end", "on_pre_compress"):
            with self.subTest(hook):
                self.server.requests.clear()
                provider = self.session()
                self.capture(provider, *(name + "x" * 30_000 for name in names))
                with (
                    patch.object(HttpBrainBridge, "call_tool", slow),
                    self.assertLogs(LOGGER, "WARNING") as logs,
                ):
                    getattr(provider, hook)([])
                # The seventh starts with six seconds left, an eighth would with two.
                self.assertEqual(sum(self.questions(), []), names[1:7])
                self.assertEqual(self.kept(provider), names[:1] + names[7:])
                self.assertIn("6 captured turns are kept for the next flush", logs.output[0])
                self.assertIn("too little time is left", logs.output[0])

    def test_every_compaction_has_a_limit_of_its_own(self):
        clock = self.clock()
        provider = self.session()
        limits: list[float] = []

        def hang(_bridge, _name, _args, *, until):
            limits.append(until - clock.now)
            clock.now = until
            raise BridgeUnavailableError("away")

        self.capture(provider, "one")
        with (
            patch.object(HttpBrainBridge, "call_tool", hang),
            self.assertLogs(LOGGER, "WARNING"),
        ):
            provider.on_pre_compress([])
            provider.on_pre_compress([])
            provider.on_session_end([])
        self.assertEqual(limits[:3], [30, 30, 30])
        self.assertEqual(self.kept(provider), ["one"])

    def test_the_flush_before_a_new_session_has_the_limit_too(self):
        os.environ["OPEN_SECOND_BRAIN_MCP_TIMEOUT"] = "30"
        provider = self.session()
        self.capture(provider, "one")
        self.server.on("tools/call", self.server.hang)
        began = time.monotonic()
        with self.short_limit(), self.assertLogs(LOGGER, "WARNING"):
            provider.initialize("t")
        self.assertLess(time.monotonic() - began, PROMPT)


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

    def test_unsent_turns_do_not_follow_to_another_profile_with_the_same_key(self):
        homes = [str(self.config.parent / name) for name in ("home-a", "home-b")]
        for agent, home in (("beta", homes[0]), ("alpha", homes[1])):
            with self.subTest(agent=agent, home=home):
                os.environ["VAULT_AGENT_NAME"] = "alpha"
                self.server.on("tools/call", send_json({}))
                provider = provider_module.OpenSecondBrainMemoryProvider()
                provider.initialize("s", hermes_home=homes[0])
                self.capture(provider, "one")
                self.server.on("tools/call", AWAY)
                os.environ["VAULT_AGENT_NAME"] = agent
                with self.assertLogs(LOGGER, "WARNING") as logs:
                    provider.initialize("t", hermes_home=home)
                self.assertIn("1 turn was captured for another", "".join(logs.output))
                self.server.requests.clear()
                self.server.on("tools/call", send_json({}))
                provider.on_session_end([])
                self.assertEqual(self.segments(), [])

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
        self.capture(provider, "two")
        provider.on_session_end([])
        self.assertEqual(self.questions(), [["one"], ["two"]])
        # Each under the session it was captured in.
        self.assertEqual([s["session_id"] for s in self.segments()], ["s", "t"])


if __name__ == "__main__":
    unittest.main()
