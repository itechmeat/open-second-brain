"""Tests for a shared bridge whose child hangs or answers slowly.

One ``o2b mcp`` child serves every session of a Hermes gateway through one
lock. These tests run a real child process (``mcp_standin_child.py``, no Bun)
that never answers or answers late, and pin what the callers queued behind it
see:

1. a hung call costs one request deadline and one child, not a retry ladder;
2. a session that starts while a call holds the running child does not wait
   for that call; with no child running, ``start`` and ``list_tools`` wait at
   most the lock wait;
3. a caller behind a held bridge fails with ``BridgeBusyError`` at the lock
   wait, and its request never reaches a child;
4. a caller behind a slow but healthy call is not failed before that call's
   own deadline: the derived lock wait outlasts the request deadline;
5. the last flushes of a session keep their captured turns while the bridge
   is busy.

Every test arms a hard timeout (``faulthandler``), joins its threads and
reaps every child it spawned.
"""

from __future__ import annotations

import faulthandler
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from plugins.hermes import bridge as bridge_module  # noqa: E402
from plugins.hermes.bridge import (  # noqa: E402
    DEFAULT_REQUEST_TIMEOUT_SECONDS,
    LOCK_WAIT_ENV,
    REQUEST_TIMEOUT_ENV,
    BridgeBusyError,
    BridgeTimeoutError,
    FakeBrainBridge,
    McpBrainBridge,
    resolve_lock_wait,
)
from plugins.hermes.provider import OpenSecondBrainMemoryProvider  # noqa: E402

STANDIN = Path(__file__).with_name("mcp_standin_child.py")
# Hard ceiling per test: a regression that blocks forever fails the run with
# every thread's traceback instead of stalling CI until the job times out.
TEST_TIMEOUT_SECONDS = 60
# Request deadline of the tests with a hung child. Long enough for a cold
# Python child to answer its handshake on a loaded runner, short enough to
# keep the file fast.
HUNG_DEADLINE = 3.0
# How long a test waits for the stand-in to record that a call reached it.
OBSERVE_SECONDS = 15.0
# A lock wait well under HUNG_DEADLINE, so a caller times out at it while the
# hung call still holds the bridge.
SHORT_LOCK_WAIT = 0.5

# Hermes modules the default spawn looks for. Set to None for every test, so
# the child is a plain Popen even on a machine with Hermes installed.
_HOST_MODULES = ("hermes_cli", "hermes_cli.process_identity", "tools", "tools.mcp_stdio_watchdog")


class _RecordingBridge(McpBrainBridge):
    """The production bridge and its default spawn, keeping every child it starts."""

    def __init__(self, **kwargs):
        self.children = []
        super().__init__(**kwargs)

    def _default_spawn(self, argv):
        process = super()._default_spawn(argv)
        self.children.append(process)
        return process


class _TimedTestCase(unittest.TestCase):
    def setUp(self) -> None:
        faulthandler.dump_traceback_later(TEST_TIMEOUT_SECONDS, exit=True)
        self.addCleanup(faulthandler.cancel_dump_traceback_later)


class _ChildTestCase(_TimedTestCase):
    def setUp(self) -> None:
        super().setUp()
        saved_modules = {name: sys.modules.get(name) for name in _HOST_MODULES}
        for name in _HOST_MODULES:
            sys.modules[name] = None
        self.addCleanup(self._restore_modules, saved_modules)
        quiet = mock.patch.object(McpBrainBridge, "_watchdog_absent_warned", True)
        quiet.start()
        self.addCleanup(quiet.stop)
        environment = mock.patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        os.environ.pop(LOCK_WAIT_ENV, None)
        os.environ.pop(REQUEST_TIMEOUT_ENV, None)
        workdir = tempfile.TemporaryDirectory()
        self.addCleanup(workdir.cleanup)
        self.log = Path(workdir.name) / "child.log"
        self.bridges: list[_RecordingBridge] = []
        self.threads: list[threading.Thread] = []
        # Registered last, so it runs first: threads and children are gone
        # before the log directory and the environment are restored.
        self.addCleanup(self._reap)

    @staticmethod
    def _restore_modules(saved) -> None:
        for name, module in saved.items():
            if module is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = module

    def _reap(self) -> None:
        for thread in self.threads:
            thread.join(HUNG_DEADLINE + 20)
            self.assertFalse(thread.is_alive(), "a worker thread outlived its test")
        for bridge in self.bridges:
            bridge.stop()
            for child in bridge.children:
                if child.poll() is None:
                    child.kill()
                child.wait(timeout=10)
                self.assertIsNotNone(child.poll(), "a stand-in child outlived its test")

    def _bridge(self, *, deadline: float, hang_initialize: bool = False) -> _RecordingBridge:
        command: tuple[str, ...] = (sys.executable, str(STANDIN), "--log", str(self.log))
        if hang_initialize:
            command += ("--hang-initialize",)
        bridge = _RecordingBridge(vault=None, command=command, timeout=deadline)
        self.bridges.append(bridge)
        return bridge

    def _in_thread(self, work):
        """Run ``work`` on a worker thread; the dict fills with its outcome."""
        outcome: dict = {}

        def run() -> None:
            started = time.monotonic()
            try:
                outcome["result"] = work()
            except BaseException as exc:  # noqa: BLE001 - the test inspects it
                outcome["error"] = exc
            outcome["elapsed"] = time.monotonic() - started

        thread = threading.Thread(target=run, daemon=True)
        self.threads.append(thread)
        thread.start()
        return thread, outcome

    def _log_lines(self) -> list[str]:
        try:
            return self.log.read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return []

    def _spawns(self) -> list[str]:
        return [line for line in self._log_lines() if line.startswith("spawn ")]

    def _calls(self) -> list[tuple[str, dict]]:
        calls = []
        for line in self._log_lines():
            if line.startswith("call "):
                _, name, arguments = line.split(" ", 2)
                calls.append((name, json.loads(arguments)))
        return calls

    def _wait_until(self, predicate, what: str) -> None:
        deadline = time.monotonic() + OBSERVE_SECONDS
        while time.monotonic() < deadline:
            if predicate():
                return
            time.sleep(0.02)
        self.fail(f"the stand-in child never reported {what}")

    def _wait_for_call(self, name: str) -> None:
        self._wait_until(lambda: any(n == name for n, _ in self._calls()), f"a {name} call")

    def _timed(self, work):
        started = time.monotonic()
        result = work()
        return result, time.monotonic() - started


class HungCallTests(_ChildTestCase):
    def test_a_hung_call_costs_one_deadline_and_one_child(self):
        bridge = self._bridge(deadline=HUNG_DEADLINE)
        bridge.start()
        started = time.monotonic()
        with self.assertRaises(BridgeTimeoutError):
            bridge.call_tool("hang", {})
        elapsed = time.monotonic() - started

        # The retry ladder used to start a child per attempt and wait out each
        # one's deadline: three children and three deadlines per hung call.
        self.assertEqual(len(self._spawns()), 1)
        self.assertLess(elapsed, 2 * HUNG_DEADLINE)
        # Torn down and reaped, not left holding the stream.
        self.assertIsNotNone(bridge.children[0].poll())
        # The next call runs on a fresh child.
        result = bridge.call_tool("brain_query", {"q": "after"})
        self.assertEqual(result["structuredContent"]["tool"], "brain_query")
        self.assertEqual(len(self._spawns()), 2)


class SessionStartTests(_ChildTestCase):
    def test_a_new_session_does_not_wait_behind_a_hung_call(self):
        bridge = self._bridge(deadline=HUNG_DEADLINE)
        bridge.start()
        hung, outcome = self._in_thread(lambda: bridge.call_tool("hang", {}))
        self._wait_for_call("hang")

        # What Hermes runs for every new session: initialize starts the
        # bridge, and the tool table reads its tool list.
        _, start_elapsed = self._timed(bridge.start)
        tools, list_elapsed = self._timed(bridge.list_tools)

        self.assertLess(start_elapsed, SHORT_LOCK_WAIT)
        self.assertLess(list_elapsed, SHORT_LOCK_WAIT)
        self.assertEqual([tool["name"] for tool in tools], ["brain_query"])
        hung.join(HUNG_DEADLINE + 20)
        self.assertIsInstance(outcome.get("error"), BridgeTimeoutError)

    def test_start_and_list_tools_fail_busy_at_the_bound_while_a_child_starts(self):
        os.environ[LOCK_WAIT_ENV] = str(SHORT_LOCK_WAIT)
        bridge = self._bridge(deadline=HUNG_DEADLINE, hang_initialize=True)
        holder, held = self._in_thread(lambda: bridge.call_tool("brain_query", {}))
        # The holder is inside the handshake of a child that never answers it.
        self._wait_until(lambda: len(self._spawns()) == 1, "a spawn")

        for operation in (bridge.start, bridge.list_tools):
            started = time.monotonic()
            with self.assertRaises(BridgeBusyError):
                operation()
            elapsed = time.monotonic() - started
            self.assertGreaterEqual(elapsed, SHORT_LOCK_WAIT * 0.9)
            self.assertLess(elapsed, HUNG_DEADLINE / 2)

        holder.join(HUNG_DEADLINE + 20)
        self.assertIsInstance(held.get("error"), BridgeTimeoutError)
        # Neither busy caller started a child of its own.
        self.assertEqual(len(self._spawns()), 1)


class BusyCallTests(_ChildTestCase):
    def test_call_tool_fails_busy_at_the_bound_and_sends_nothing(self):
        os.environ[LOCK_WAIT_ENV] = str(SHORT_LOCK_WAIT)
        bridge = self._bridge(deadline=HUNG_DEADLINE)
        bridge.start()
        hung, _ = self._in_thread(lambda: bridge.call_tool("hang", {}))
        self._wait_for_call("hang")

        started = time.monotonic()
        with self.assertRaises(BridgeBusyError):
            bridge.call_tool("brain_query", {"q": "queued"})
        elapsed = time.monotonic() - started

        self.assertGreaterEqual(elapsed, SHORT_LOCK_WAIT * 0.9)
        self.assertLess(elapsed, HUNG_DEADLINE / 2)
        hung.join(HUNG_DEADLINE + 20)
        # The queued request never reached a child, so retrying it later
        # cannot run it twice.
        self.assertEqual([name for name, _ in self._calls()], ["hang"])


class SlowHealthyCallTests(_ChildTestCase):
    def test_a_caller_behind_a_slow_healthy_call_is_not_failed_early(self):
        bridge = self._bridge(deadline=5.0)
        bridge.start()
        slow, slow_outcome = self._in_thread(
            lambda: bridge.call_tool("slow", {"seconds": 1.5})
        )
        self._wait_for_call("slow")

        result, elapsed = self._timed(lambda: bridge.call_tool("brain_query", {"q": "behind"}))

        self.assertEqual(result["structuredContent"]["tool"], "brain_query")
        self.assertGreaterEqual(elapsed, 1.0)  # it waited for the slow call
        slow.join(10)
        self.assertEqual(slow_outcome["result"]["structuredContent"]["tool"], "slow")
        self.assertEqual(len(self._spawns()), 1)

    def test_the_lock_wait_outlasts_the_request_deadline(self):
        for deadline in (0.5, 15.0, DEFAULT_REQUEST_TIMEOUT_SECONDS):
            with self.subTest(deadline=deadline):
                self.assertGreater(resolve_lock_wait(deadline), deadline)
        # No request deadline, nothing bounds a legitimate call: no bound here
        # either.
        self.assertIsNone(resolve_lock_wait(None))

    def test_the_lock_wait_setting_replaces_the_derived_wait(self):
        derived = resolve_lock_wait(DEFAULT_REQUEST_TIMEOUT_SECONDS)
        cases = {"15": 15.0, "0.25": 0.25, "0": None, "-1": None, "inf": None, "": derived}
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                os.environ[LOCK_WAIT_ENV] = raw
                self.assertEqual(resolve_lock_wait(DEFAULT_REQUEST_TIMEOUT_SECONDS), expected)
        # A malformed value keeps the derived wait, never no bound, and says
        # so once per process, naming the variable and not the value.
        with mock.patch.object(bridge_module, "_lock_wait_malformed_warned", False):
            os.environ[LOCK_WAIT_ENV] = "soon"
            with self.assertLogs("plugins.hermes.bridge", level="WARNING") as logs:
                self.assertEqual(resolve_lock_wait(DEFAULT_REQUEST_TIMEOUT_SECONDS), derived)
            self.assertEqual(len(logs.output), 1)
            self.assertIn(LOCK_WAIT_ENV, logs.output[0])
            self.assertNotIn("soon", logs.output[0])
            os.environ[LOCK_WAIT_ENV] = "nan"
            with self.assertNoLogs("plugins.hermes.bridge", level="WARNING"):
                self.assertEqual(resolve_lock_wait(DEFAULT_REQUEST_TIMEOUT_SECONDS), derived)


class CaptureTests(_ChildTestCase):
    def test_the_session_end_keeps_its_turns_while_the_bridge_is_busy(self):
        os.environ[LOCK_WAIT_ENV] = str(SHORT_LOCK_WAIT)
        bridge = self._bridge(deadline=HUNG_DEADLINE)
        provider = OpenSecondBrainMemoryProvider(bridge=bridge)
        provider.initialize("session-a")
        provider.sync_turn("first question", "first answer")
        provider.sync_turn("second question", "second answer")
        hung, _ = self._in_thread(lambda: bridge.call_tool("hang", {}))
        self._wait_for_call("hang")

        with self.assertLogs("plugins.hermes.provider", level="WARNING") as logs:
            _, elapsed = self._timed(lambda: provider.on_session_end([]))

        # One retry after the bound, then the turns are kept, not dropped.
        self.assertGreaterEqual(elapsed, 2 * SHORT_LOCK_WAIT * 0.9)
        self.assertLess(elapsed, HUNG_DEADLINE)
        self.assertTrue(any("2 captured turns" in line for line in logs.output), logs.output)
        hung.join(HUNG_DEADLINE + 20)

        # The next flush, once the bridge is free, delivers them.
        provider.shutdown()
        extracts = [args for name, args in self._calls() if name == "brain_pre_compact_extract"]
        self.assertEqual(len(extracts), 1)
        self.assertEqual(extracts[0]["session_id"], "session-a")
        self.assertEqual(extracts[0]["turn_end"], "2")
        for text in ("first question", "first answer", "second question", "second answer"):
            self.assertIn(text, extracts[0]["text"])


class _BusyBridge(FakeBrainBridge):
    """A fake bridge that is busy for its first ``busy`` capture flushes."""

    def __init__(self, busy: int) -> None:
        super().__init__()
        self.busy = busy

    def call_tool(self, name, args):
        if name == "brain_pre_compact_extract" and self.busy > 0:
            self.busy -= 1
            raise BridgeBusyError("busy")
        return super().call_tool(name, args)


class CaptureRetryTests(_TimedTestCase):
    def _provider(self, bridge) -> OpenSecondBrainMemoryProvider:
        provider = OpenSecondBrainMemoryProvider(bridge=bridge)
        provider.initialize("session-b")
        provider.sync_turn("a question", "an answer")
        return provider

    @staticmethod
    def _extracts(bridge) -> list[dict]:
        return [args for name, args in bridge.calls if name == "brain_pre_compact_extract"]

    def test_the_session_end_retries_once_when_the_bridge_is_busy(self):
        bridge = _BusyBridge(busy=1)
        provider = self._provider(bridge)
        provider.on_session_end([], interrupted=True)
        extracts = self._extracts(bridge)
        self.assertEqual(len(extracts), 1)
        self.assertIn("a question", extracts[0]["text"])
        self.assertTrue(extracts[0]["interrupted"])

    def test_a_busy_compaction_flush_keeps_its_turns_for_the_next_flush(self):
        bridge = _BusyBridge(busy=1)
        provider = self._provider(bridge)
        with self.assertLogs("plugins.hermes.provider", level="WARNING"):
            provider.on_pre_compress([])
        # Compaction is on the turn's path: one attempt, no retry.
        self.assertEqual(self._extracts(bridge), [])
        provider.sync_turn("a later question", "a later answer")
        provider.on_session_end([])
        extracts = self._extracts(bridge)
        self.assertEqual(len(extracts), 1)
        self.assertEqual(extracts[0]["turn_end"], "2")
        self.assertLess(
            extracts[0]["text"].index("a question"), extracts[0]["text"].index("a later question")
        )

    def test_kept_turns_go_out_under_their_own_session_when_the_next_one_starts(self):
        bridge = _BusyBridge(busy=2)
        provider = self._provider(bridge)
        with self.assertLogs("plugins.hermes.provider", level="WARNING"):
            provider.on_session_end([], interrupted=True)
        provider.initialize("session-c")
        extracts = self._extracts(bridge)
        self.assertEqual(len(extracts), 1)
        self.assertEqual(extracts[0]["session_id"], "session-b")
        self.assertTrue(extracts[0]["interrupted"])

    def test_a_busy_bridge_at_session_start_is_not_a_start_failure(self):
        class _BusyAtStart(FakeBrainBridge):
            def start(self) -> None:
                raise BridgeBusyError("busy")

        bridge = _BusyAtStart(results={"brain_query": {"structuredContent": {"items": []}}})
        provider = OpenSecondBrainMemoryProvider(bridge=bridge)
        with self.assertLogs("plugins.hermes.provider", level="WARNING"):
            provider.initialize("session-d")
        # A recorded start failure would refuse every memory tool call of the
        # session; the first call starts the child instead.
        self.assertIn("items", provider.handle_tool_call("brain_query", {}))
        self.assertEqual(bridge.calls, [("brain_query", {})])


if __name__ == "__main__":
    unittest.main()
