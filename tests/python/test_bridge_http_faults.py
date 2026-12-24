"""``HttpBrainBridge`` against servers that misbehave, and what it keeps private."""

from __future__ import annotations

import faulthandler
import json
import logging
import os
import re
import socket
import ssl
import sys
import threading
import time
import traceback
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
for entry in (str(ROOT), str(Path(__file__).resolve().parent)):
    if entry not in sys.path:
        sys.path.insert(0, entry)

from http_standin import (  # noqa: E402
    Clock,
    StandIn,
    http,
    result,
    send_json,
    send_raw,
    send_sse,
)

from plugins.hermes import http_bridge  # noqa: E402
from plugins.hermes.bridge import (  # noqa: E402
    BridgeBusyError,
    BridgeError,
    BridgeRefusedError,
    BridgeTimeoutError,
    BridgeTransportError,
)
from plugins.hermes.http_bridge import (  # noqa: E402
    BridgeUnavailableError,
    HttpBrainBridge,
    describe_url,
)

KEY = "sample-credential-0123456789"
LOGGER = "plugins.hermes.http_bridge"
TEST_TIMEOUT_SECONDS = 60
#: The request deadline of the tests with a server that hangs, and how long
#: such a call may take at most on a loaded runner.
DEADLINE = 1.0
PROMPT = 8.0


class _HttpTestCase(unittest.TestCase):
    def setUp(self) -> None:
        faulthandler.dump_traceback_later(TEST_TIMEOUT_SECONDS, exit=True)
        self.addCleanup(faulthandler.cancel_dump_traceback_later)
        environment = mock.patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        for name in ("OPEN_SECOND_BRAIN_MCP_TIMEOUT", "OPEN_SECOND_BRAIN_MCP_LOCK_WAIT"):
            os.environ.pop(name, None)
        self.server = StandIn()
        self.addCleanup(self.server.close)

    def bridge(self, *, timeout: float | None = 20.0, key: str | None = KEY) -> HttpBrainBridge:
        return HttpBrainBridge(url=self.server.url, api_key=key, timeout=timeout)

    def text_of(self, exc: BaseException) -> str:
        """Everything a log with a traceback would show of ``exc``."""
        return "".join(traceback.format_exception(exc))


class DeadlineTests(_HttpTestCase):
    def test_a_server_that_never_answers_costs_one_deadline_and_one_request(self):
        self.server.on("tools/call", self.server.hang)
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        began = time.monotonic()
        with self.assertRaises(BridgeTimeoutError) as caught:
            bridge.call_tool("brain_note", {"text": "x"})
        self.assertLess(time.monotonic() - began, PROMPT)
        self.assertIn("may have been carried out", str(caught.exception))
        self.assertEqual(len(self.server.calls("tools/call")), 1)

    def test_a_server_that_sends_a_byte_now_and_then_is_left_at_the_deadline(self):
        def drip(conn, _request):
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n")
            while not self.server.closing.wait(0.1):
                conn.sendall(b" ")

        self.server.on("tools/call", drip)
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        began = time.monotonic()
        with self.assertRaises(BridgeTimeoutError):
            bridge.call_tool("brain_note", {"text": "x"})
        self.assertLess(time.monotonic() - began, PROMPT)

    def test_headers_that_drip_are_left_at_the_deadline_and_the_worker_ends(self):
        def drip(conn, _request):
            conn.sendall(b"HTTP/1.1 200 OK\r\nX-Slow: ")
            while not self.server.closing.wait(0.1):
                conn.sendall(b"a")

        self.server.on("tools/call", drip)
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        with self.assertRaises(BridgeTimeoutError):
            bridge.call_tool("brain_note", {"text": "x"})
        until = time.monotonic() + PROMPT
        while time.monotonic() < until:
            if not [t for t in threading.enumerate() if t.name == "o2b-mcp-http"]:
                return
            time.sleep(0.05)
        self.fail("the worker of an abandoned request still reads")

    def test_a_call_given_up_while_it_connects_is_never_sent(self):
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        connect = http_bridge.http.client.HTTPConnection.connect
        given_up = threading.Event()

        def slow(conn):
            given_up.wait(PROMPT)
            connect(conn)

        with mock.patch.object(http_bridge.http.client.HTTPConnection, "connect", slow):
            with self.assertRaises(BridgeTimeoutError):
                bridge.call_tool("brain_note", {"text": "x"})
            given_up.set()
            for thread in threading.enumerate():
                if thread.name == "o2b-mcp-http":
                    thread.join(PROMPT)
        self.assertEqual(self.server.calls("tools/call"), [])

    def test_a_deadline_of_zero_waits_without_a_limit(self):
        # What a multiplexed gateway passes for a disabled timeout.
        bridge = self.bridge(timeout=0.0)
        self.assertEqual(bridge.call_tool("brain_note", {})["content"][0]["text"], "ok")

    def test_a_hung_call_holds_up_no_other_session(self):
        hung = threading.Event()

        def reply(conn, request):
            if request.body["params"]["name"] == "brain_search":
                hung.set()
                self.server.hang(conn, request)
            else:
                send_json({"content": []})(conn, request)

        self.server.on("tools/call", reply)
        bridge = self.bridge(timeout=20.0)
        bridge.start()

        def stuck():
            try:
                bridge.call_tool("brain_search", {})
            except BridgeError:
                pass

        thread = threading.Thread(target=stuck, daemon=True)
        thread.start()
        self.assertTrue(hung.wait(PROMPT))
        began = time.monotonic()
        bridge.call_tool("brain_note", {})
        bridge.stop()
        self.assertLess(time.monotonic() - began, PROMPT)
        self.server.close()
        thread.join(PROMPT)
        self.assertFalse(thread.is_alive())

    def test_sessions_queued_behind_a_dead_handshake_leave_together(self):
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=DEADLINE)
        errors: list[BaseException] = []

        def open_session():
            try:
                bridge.start()
            except BridgeError as exc:
                errors.append(exc)

        threads = [threading.Thread(target=open_session, daemon=True) for _ in range(8)]
        began = time.monotonic()
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        self.assertLess(time.monotonic() - began, 5 * DEADLINE)
        self.assertEqual(len(errors), 8)
        for exc in errors:
            self.assertIsInstance(exc, BridgeUnavailableError)

    def test_a_session_waits_for_a_handshake_no_longer_than_the_lock_wait(self):
        os.environ["OPEN_SECOND_BRAIN_MCP_LOCK_WAIT"] = "0.3"
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=6.0)
        first = threading.Thread(
            target=lambda: self.assertRaises(BridgeError, bridge.start), daemon=True
        )
        first.start()
        until = time.monotonic() + PROMPT
        while not self.server.calls("initialize") and time.monotonic() < until:
            time.sleep(0.02)
        with self.assertRaises(BridgeBusyError) as caught:
            bridge.start()
        self.assertIn("0.3s", str(caught.exception))
        self.server.close()
        first.join(PROMPT)


class AwayTests(_HttpTestCase):
    """What a server that does not answer costs the calls after the first."""

    def connections_of(self, bridge: HttpBrainBridge) -> list[float]:
        """The connect limit of every connection ``bridge`` tries; none is made."""
        limits: list[float] = []

        def connect(conn):
            limits.append(conn.timeout)
            raise TimeoutError("timed out")

        patched = mock.patch.object(http_bridge.http.client.HTTPConnection, "connect", connect)
        patched.start()
        self.addCleanup(patched.stop)
        return limits

    def clock(self) -> Clock:
        clock = Clock()
        patched = mock.patch.object(http_bridge, "time", clock)
        patched.start()
        self.addCleanup(patched.stop)
        return clock

    def failing_connection(self, seconds: float, error: OSError):
        """Every connection fails with ``error`` after ``seconds`` of the clock."""
        clock = self.clock()

        def connect(_conn):
            clock.now += seconds
            raise error

        return mock.patch.object(http_bridge.http.client.HTTPConnection, "connect", connect)

    def test_a_connection_is_given_ten_seconds_whatever_the_deadline(self):
        for timeout, limit in ((120.0, 10.0), (0.0, 10.0), (4.0, 4.0)):
            with self.subTest(timeout=timeout):
                bridge = self.bridge(timeout=timeout)
                limits = self.connections_of(bridge)
                self.assertRaises(BridgeUnavailableError, bridge.start)
                self.assertEqual(len(limits), 1)
                self.assertAlmostEqual(limits[0], limit, delta=0.5)

    def test_a_handshake_that_hung_is_not_repeated_until_the_pause_is_over(self):
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=DEADLINE)
        self.assertRaises(BridgeUnavailableError, bridge.start)
        began = time.monotonic()
        for _ in range(5):
            with self.assertRaisesRegex(BridgeUnavailableError, "not sent"):
                bridge.call_tool("brain_note", {"text": "x"})
        self.assertLess(time.monotonic() - began, DEADLINE)
        self.assertEqual(len(self.server.calls("initialize")), 1)
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        bridge._pause_until = time.monotonic()  # the pause is over
        self.assertIn("content", bridge.call_tool("brain_note", {"text": "x"}))

    def test_the_pause_is_short(self):
        clock = self.clock()
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=DEADLINE)
        self.assertRaises(BridgeUnavailableError, bridge.start)
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        clock.now += 29
        with self.assertRaisesRegex(BridgeUnavailableError, "not asked again for 1s"):
            bridge.start()
        clock.now += 1
        bridge.start()

    def test_a_slow_failure_is_remembered_and_a_refused_connection_never(self):
        # Windows tries a refused loopback connection for two seconds.
        for error, remembered in (
            (socket.gaierror("no such name"), True),
            (ConnectionRefusedError(10061, "actively refused"), False),
        ):
            for connected in (False, True):
                with self.subTest(error=type(error).__name__, connected=connected):
                    bridge = self.bridge()
                    if connected:
                        bridge.start()
                    with self.failing_connection(2.05, error):
                        with self.assertRaises(BridgeUnavailableError):
                            bridge.call_tool("brain_note", {})
                    if remembered:
                        with self.assertRaisesRegex(BridgeUnavailableError, "not asked again"):
                            bridge.call_tool("brain_note", {})
                    else:
                        self.assertIn("content", bridge.call_tool("brain_note", {}))

    def test_a_restart_that_is_met_by_a_refused_connection_is_not_remembered(self):
        clock = self.clock()
        self.server.on("initialize", send_json({"protocolVersion": "x"}, {"Mcp-Session-Id": "one"}))
        bridge = self.bridge()
        bridge.start()
        connect = http_bridge.http.client.HTTPConnection.connect
        self.server.on("tools/call", send_raw(http("404 Not Found")))

        def gone(conn):
            if self.server.calls("tools/call"):
                clock.now += 2.05
                raise ConnectionRefusedError(10061, "actively refused")
            connect(conn)

        with mock.patch.object(http_bridge.http.client.HTTPConnection, "connect", gone):
            with self.assertRaises(BridgeUnavailableError):
                bridge.call_tool("brain_note", {})
        self.server.on("tools/call", send_json({"n": 1}))
        self.assertEqual(bridge.call_tool("brain_note", {}), {"n": 1})

    def test_a_call_that_hung_beside_answered_ones_shuts_nobody_out(self):
        hung = threading.Event()

        def reply(conn, request):
            if request.body["params"]["name"] == "brain_search":
                hung.set()
                self.server.hang(conn, request)
            else:
                send_json({"n": 1})(conn, request)

        self.server.on("tools/call", reply)
        bridge = self.bridge(timeout=2 * DEADLINE)
        bridge.start()
        slow = threading.Thread(
            target=lambda: self.assertRaises(BridgeError, bridge.call_tool, "brain_search", {}),
            daemon=True,
        )
        slow.start()
        self.assertTrue(hung.wait(PROMPT))
        bridge.call_tool("brain_note", {})
        slow.join(PROMPT)
        self.assertFalse(slow.is_alive())
        self.assertEqual(bridge.call_tool("brain_note", {}), {"n": 1})

    def test_a_call_that_hung_is_not_followed_by_another_wait(self):
        self.server.on("tools/call", self.server.hang)
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        self.assertRaises(BridgeTimeoutError, bridge.call_tool, "brain_note", {"text": "x"})
        self.server.on("initialize", self.server.hang)
        began = time.monotonic()
        with self.assertRaises(BridgeUnavailableError) as caught:
            bridge.call_tool("brain_note", {"text": "y"})
        self.assertLess(time.monotonic() - began, DEADLINE)
        self.assertNotIn("may have been carried out", str(caught.exception))
        self.assertEqual(len(self.server.calls("tools/call")), 1)

    def test_a_failure_that_cost_no_time_is_not_remembered(self):
        self.server.on("initialize", send_raw(http("503 Service Unavailable")))
        bridge = self.bridge()
        self.assertRaises(BridgeUnavailableError, bridge.start)
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        bridge.start()

    def test_the_limit_of_one_caller_ends_its_call_and_no_other(self):
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=30.0)
        began = time.monotonic()
        with self.assertRaises(BridgeUnavailableError):
            bridge.call_tool("brain_note", {}, until=began + 0.3)
        self.assertLess(time.monotonic() - began, PROMPT)
        self.server.on("initialize", send_json({"protocolVersion": "2025-06-18"}))
        bridge.start()

    def test_the_limit_of_a_caller_is_told_from_one_of_the_bridge_without_the_clock(self):
        # A coarse clock may show a time before the limit when the wait is over.
        self.clock()
        self.server.on("initialize", self.server.hang)
        for timeout, until, remembered in ((30.0, 1000.3, False), (0.3, 1030.0, True)):
            with self.subTest(timeout=timeout, until=until):
                bridge = self.bridge(timeout=timeout)
                with self.assertRaises(BridgeUnavailableError):
                    bridge.call_tool("brain_note", {}, until=until)
                self.assertEqual(bridge._pause_until > 1000.0, remembered)

    def test_a_connection_the_caller_had_no_more_time_for_is_not_remembered(self):
        for seconds, limit, remembered in ((5.0, 5.0, False), (10.0, 60.0, True)):
            with self.subTest(limit=limit):
                bridge = self.bridge(timeout=120.0)
                with self.failing_connection(seconds, TimeoutError("timed out")):
                    with self.assertRaises(BridgeUnavailableError):
                        bridge.start(until=1000.0 + limit)
                self.assertEqual(bridge._pause_until > 1000.0, remembered)

    def test_the_limit_of_a_caller_holds_while_another_shakes_hands(self):
        self.server.on("initialize", self.server.hang)
        bridge = self.bridge(timeout=30.0)
        first = threading.Thread(
            target=lambda: self.assertRaises(BridgeError, bridge.start), daemon=True
        )
        first.start()
        until = time.monotonic() + PROMPT
        while not self.server.calls("initialize") and time.monotonic() < until:
            time.sleep(0.02)
        began = time.monotonic()
        with self.assertRaises(BridgeBusyError):
            bridge.call_tool("brain_note", {}, until=began + 0.3)
        self.assertLess(time.monotonic() - began, PROMPT)
        self.server.close()
        first.join(PROMPT)

    def test_a_call_that_ran_out_of_time_unsent_says_so(self):
        bridge = self.bridge()
        bridge.start()
        with self.assertRaises(BridgeUnavailableError) as caught:
            bridge.call_tool("brain_note", {"text": "x"}, until=time.monotonic() - 1)
        self.assertIn("nothing was sent", str(caught.exception))
        self.assertEqual(self.server.calls("tools/call"), [])


class AnswerTests(_HttpTestCase):
    def test_a_json_rpc_error_to_the_handshake_is_a_server_that_is_away(self):
        def refuse(conn, request):
            body = {"id": request.body["id"], "error": {"message": "store is busy"}}
            conn.sendall(http("200 OK", json.dumps(body).encode()))

        for method in ("initialize", "tools/list"):
            with self.subTest(method=method):
                server = StandIn()
                self.addCleanup(server.close)
                server.on(method, refuse)
                bridge = HttpBrainBridge(url=server.url, timeout=20)
                with self.assertRaisesRegex(BridgeUnavailableError, "store is busy"):
                    bridge.start()

    def test_a_tool_without_a_usable_name_is_left_out(self):
        odd = [{"name": ["x"]}, {"name": None}, {}, "brain_note", {"name": "brain_note"}]
        self.server.on("tools/list", send_json({"tools": odd}))
        self.assertEqual(self.bridge().list_tools(), [{"name": "brain_note"}])

    def test_the_text_of_a_json_rpc_error_is_cut(self):
        def refuse(conn, request):
            body = {"id": request.body["id"], "error": {"message": "start " + "x" * 1_000_000}}
            conn.sendall(http("200 OK", json.dumps(body).encode()))

        self.server.on("tools/call", refuse)
        with self.assertRaisesRegex(BridgeError, "^start x+") as caught:
            self.bridge().call_tool("brain_note", {})
        self.assertLess(len(str(caught.exception)), 2100)

    def test_no_more_than_eight_megabytes_of_an_answer_are_read(self):
        self.assertEqual(http_bridge.MAX_RESPONSE_BYTES, 8 * 1024 * 1024)

    def test_a_request_that_is_too_long_keeps_the_handshake(self):
        bridge = self.bridge()
        for reply in (None, send_raw(http("413 Content Too Large"))):
            size = 10
            if reply is None:
                size = http_bridge.MAX_REQUEST_BYTES
            else:
                self.server.on("tools/call", reply)
            with self.subTest(size=size), self.assertRaises(http_bridge._TooLargeError):
                bridge.call_tool("brain_note", {"text": "x" * size})
        self.assertEqual(len(self.server.calls("initialize")), 1)

    def test_an_answer_past_the_limit_is_not_read_to_its_end(self):
        self.server.on("tools/call", send_json({"text": "x" * 200_000}))
        bridge = self.bridge()
        bridge.start()
        with mock.patch.object(http_bridge, "MAX_RESPONSE_BYTES", 100_000):
            with self.assertRaisesRegex(BridgeTransportError, "more than 100000 bytes"):
                bridge.call_tool("brain_search", {})

    def test_an_answer_may_come_after_other_events_and_the_stream_may_stay_open(self):
        def reply(conn, request):
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\n\r\n")
            conn.sendall(b": hello\n\nevent: message\ndata: {\"method\":\"notifications/x\"}\n\n")
            conn.sendall(b"data: {\"id\":%d,\"method\":\"ping\"}\n\n" % request.body["id"])
            conn.sendall(b"data: " + result(request, {"n": 1}) + b"\n\n")
            self.server.hang(conn, request)

        self.server.on("tools/call", reply)
        began = time.monotonic()
        self.assertEqual(self.bridge(timeout=30.0).call_tool("brain_search", {}), {"n": 1})
        self.assertLess(time.monotonic() - began, PROMPT)

    def test_every_line_end_and_any_split_of_the_bytes_gives_the_same_answer(self):
        value = {"text": "caf\u00e9 \u2028 \u0085 \u000b end"}
        raw = json.dumps({"id": 1, "result": value}, ensure_ascii=False)
        cut = raw.index(",") + 1
        for end in ("\n", "\r\n", "\r"):
            body = f"event: message{end}data: {raw[:cut]}{end}data:{raw[cut:]}{end}{end}"
            data = body.encode("utf-8")
            for size in (1, 2, 7, len(data)):
                with self.subTest(end=end, size=size):
                    pieces = (data[i : i + size] for i in range(0, len(data), size))
                    events = list(http_bridge._sse_data(pieces))
                    self.assertEqual(len(events), 1)
                    self.assertEqual(json.loads(events[0])["result"], value)

    def test_a_unicode_line_separator_in_an_answer_does_not_cut_it(self):
        # JSON.stringify leaves U+2028 and U+0085 as they are.
        value = {"text": "one\u2028two\u0085three"}
        self.server.on(
            "tools/call",
            send_sse(
                lambda r: b"event: message\ndata: "
                + json.dumps({"id": r.body["id"], "result": value}, ensure_ascii=False).encode()
                + b"\n\n"
            ),
        )
        self.assertEqual(self.bridge().call_tool("brain_search", {}), value)

    def test_an_answer_to_another_request_is_not_taken(self):
        self.server.on("tools/call", send_raw(http("200 OK", b'{"id":999,"result":{"n":1}}')))
        with self.assertRaisesRegex(BridgeTransportError, "no usable answer"):
            self.bridge().call_tool("brain_search", {})

    def test_an_error_without_an_id_is_reported_in_the_words_of_the_server(self):
        # What the server says to a request it could not read.
        body = b'data: {"id":null,"error":{"code":-32600,"message":"request body too large"}}\n\n'
        self.server.on("tools/call", send_sse(lambda _r: body))
        with self.assertRaisesRegex(BridgeError, "request body too large") as caught:
            self.bridge().call_tool("brain_search", {})
        self.assertNotIsInstance(caught.exception, BridgeTransportError)

    def test_a_json_rpc_error_keeps_its_code(self):
        body = b'{"id":%d,"error":{"message":"bad","data":{"code":"unknown_argument"}}}'
        self.server.on(
            "tools/call",
            lambda conn, r: conn.sendall(http("200 OK", body % r.body["id"])),
        )
        with self.assertRaises(BridgeError) as caught:
            self.bridge().call_tool("brain_search", {})
        self.assertEqual(caught.exception.code, "unknown_argument")

    def test_a_request_the_server_would_not_read_is_not_sent(self):
        bridge = self.bridge()
        bridge.start()
        with self.assertRaisesRegex(BridgeTransportError, "nothing was sent"):
            bridge.call_tool("brain_note", {"text": "x" * http_bridge.MAX_REQUEST_BYTES})
        self.assertEqual(self.server.calls("tools/call"), [])

    def test_text_travels_as_utf8_and_a_lone_surrogate_does_not_stop_it(self):
        bridge = self.bridge()
        bridge.call_tool("brain_note", {"text": "d\u00e9j\u00e0 vu"})
        self.assertIn("d\u00e9j\u00e0 vu".encode(), self.server.requests[-1].raw)
        bridge.call_tool("brain_note", {"text": "\udc80"})
        self.assertEqual(self.server.requests[-1].body["params"]["arguments"]["text"], "\udc80")

    def test_the_limits_match_the_server(self):
        source = (ROOT / "src" / "core" / "serving" / "http.ts").read_text(encoding="utf-8")
        self.assertIn("const MAX_BODY_BYTES = 1024 * 1024;", source)
        self.assertEqual(http_bridge.MAX_REQUEST_BYTES, 1024 * 1024)
        self.assertIn(f"Service Unavailable: {http_bridge.DRAIN_MARKER}", source)


class SentOnceTests(_HttpTestCase):
    def test_a_connection_lost_after_the_request_is_not_tried_again(self):
        self.server.on("tools/call", lambda _conn, _request: None)
        bridge = self.bridge()
        with self.assertRaisesRegex(BridgeTransportError, "may have been carried out") as caught:
            bridge.call_tool("brain_note", {"text": "x"})
        self.assertNotIsInstance(caught.exception, BridgeBusyError)
        self.assertEqual(len(self.server.calls("tools/call")), 1)

    def test_a_server_error_is_not_tried_again(self):
        for status in ("500 Internal Server Error", "502 Bad Gateway", "503 Service Unavailable"):
            with self.subTest(status=status):
                self.server.requests.clear()
                self.server.on("tools/call", send_raw(http(status, b"upstream")))
                with self.assertRaises(BridgeTransportError) as caught:
                    self.bridge().call_tool("brain_note", {"text": "x"})
                self.assertNotIsInstance(caught.exception, BridgeBusyError)
                self.assertNotIsInstance(caught.exception, BridgeRefusedError)
                self.assertIn("may have been carried out", str(caught.exception))
                self.assertEqual(len(self.server.calls("tools/call")), 1)

    def test_a_server_that_shuts_down_says_that_nothing_was_done(self):
        body = f"Service Unavailable: {http_bridge.DRAIN_MARKER}\n".encode()
        self.server.on("tools/call", send_raw(http("503 Service Unavailable", body)))
        with self.assertRaises(BridgeUnavailableError):
            self.bridge().call_tool("brain_note", {"text": "x"})

    def test_a_server_that_comes_back_is_used_again_with_a_new_handshake(self):
        bridge = self.bridge()
        bridge.call_tool("brain_note", {})
        self.server.on("tools/call", lambda _conn, _request: None)
        with self.assertRaises(BridgeTransportError):
            bridge.call_tool("brain_note", {})
        self.server.on("tools/call", send_json({"n": 2}))
        self.server.on("tools/list", send_json({"tools": [{"name": "brain_board"}]}))
        self.assertEqual(bridge.call_tool("brain_note", {}), {"n": 2})
        self.assertEqual([t["name"] for t in bridge.list_tools()], ["brain_board"])


class SessionTests(_HttpTestCase):
    def setUp(self) -> None:
        super().setUp()
        self.known = "first"
        self.server.on(
            "initialize",
            lambda conn, r: send_json({"protocolVersion": "2025-06-18"}, {"Mcp-Session-Id": self.known})(
                conn, r
            ),
        )

        def call(conn, request):
            if request.headers.get("mcp-session-id") != self.known:
                conn.sendall(http("404 Not Found", b"unknown session"))
            else:
                send_json({"n": 1})(conn, request)

        self.server.on("tools/call", call)

    def test_a_forgotten_session_is_opened_again_and_the_call_answered(self):
        bridge = self.bridge()
        bridge.start()
        self.known = "second"  # the server restarted
        self.assertEqual(bridge.call_tool("brain_note", {}), {"n": 1})
        self.assertEqual(len(self.server.calls("initialize")), 2)
        self.assertNotIn("mcp-session-id", self.server.calls("initialize")[1].headers)
        sent = [r.headers["mcp-session-id"] for r in self.server.calls("tools/call")]
        self.assertEqual(sent, ["first", "second"])

    def test_a_call_that_hangs_after_the_new_handshake_is_remembered(self):
        bridge = self.bridge(timeout=DEADLINE)
        bridge.start()
        self.known = "second"

        def call(conn, request):
            if request.headers.get("mcp-session-id") == self.known:
                self.server.hang(conn, request)
            else:
                conn.sendall(http("404 Not Found", b"unknown session"))

        self.server.on("tools/call", call)
        self.assertRaises(BridgeTimeoutError, bridge.call_tool, "brain_note", {})
        with self.assertRaisesRegex(BridgeUnavailableError, "not asked again"):
            bridge.call_tool("brain_note", {})

    def test_a_server_that_forgets_every_session_ends_the_call(self):
        self.server.on("tools/call", send_raw(http("404 Not Found")))
        with self.assertRaises(BridgeTransportError):
            self.bridge().call_tool("brain_note", {})
        self.assertEqual(len(self.server.calls("tools/call")), 2)

    def test_the_negotiated_protocol_version_is_named_after_the_handshake(self):
        self.bridge().start()
        versions = [r.headers.get("mcp-protocol-version") for r in self.server.requests]
        self.assertEqual(versions, [None, "2025-06-18", "2025-06-18"])

    def test_a_404_without_a_session_is_a_wrong_address(self):
        self.server.on("initialize", send_raw(http("404 Not Found")))
        with self.assertRaisesRegex(BridgeTransportError, "HTTP 404"):
            self.bridge().start()
        self.assertEqual(self.server.connections, 1)


class PrivacyTests(_HttpTestCase):
    def test_a_redirect_is_not_followed_and_the_key_stays_here(self):
        other = StandIn()
        self.addCleanup(other.close)
        for status in ("301 Moved", "302 Found", "307 Temporary Redirect", "308 Permanent Redirect"):
            with self.subTest(status=status):
                self.server.on("initialize", send_raw(http(status, headers={"Location": other.url})))
                with self.assertRaisesRegex(BridgeTransportError, "redirect") as caught:
                    self.bridge().start()
                self.assertNotIn(str(other.port), str(caught.exception))
        self.assertEqual(other.connections, 0)

    def test_a_proxy_of_the_environment_gets_nothing(self):
        proxy = StandIn()
        self.addCleanup(proxy.close)
        for name in ("http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"):
            os.environ[name] = f"http://127.0.0.1:{proxy.port}"
        for name in ("no_proxy", "NO_PROXY"):
            os.environ.pop(name, None)
        self.bridge().start()
        self.assertEqual(proxy.connections, 0)
        self.assertEqual(len(self.server.requests), 3)

    def test_no_message_repeats_the_key(self):
        echo = b"you sent Authorization: Bearer " + KEY.encode()
        answers = {
            "401": send_raw(http("401 Unauthorized", echo)),
            "500": send_raw(http("500 Oops", echo)),
            "json": lambda conn, r: conn.sendall(
                http(
                    "200 OK",
                    json.dumps({"id": r.body["id"], "error": {"message": echo.decode()}}).encode(),
                )
            ),
        }
        for name, answer in answers.items():
            with self.subTest(answer=name):
                self.server.on("tools/call", answer)
                bridge = self.bridge()
                with self.assertRaises(BridgeError) as caught:
                    bridge.call_tool("brain_note", {})
                self.assertIn("you sent", str(caught.exception))
                self.assertNotIn(KEY, self.text_of(caught.exception))
                self.assertNotIn(KEY, repr(bridge))

    def test_no_message_repeats_what_the_address_holds_beyond_the_host(self):
        address = "/hidden-path?token=hidden-token&note=hidden%20note"
        for echo in (
            address,
            address.partition("?")[2],
            address.replace("&", "&amp;"),
            address.replace("%20", " "),
            "token hidden-token",
        ):
            said = f"cannot serve {echo} here"
            for name, answer in {
                "500": send_raw(http("500 Oops", said.encode())),
                "json": send_raw(
                    http("200 OK", json.dumps({"id": None, "error": {"message": said}}).encode())
                ),
            }.items():
                with self.subTest(echo=echo, answer=name):
                    self.server.on("tools/call", answer)
                    url = f"http://127.0.0.1:{self.server.port}{address}"
                    with self.assertRaises(BridgeError) as caught:
                        HttpBrainBridge(url=url, timeout=20).call_tool("brain_note", {})
                    self.assertIn("cannot serve", str(caught.exception))
                    self.assertNotIn("hidden", self.text_of(caught.exception))

    def test_a_short_value_in_the_address_leaves_the_words_of_a_message(self):
        self.server.on(
            "tools/call",
            send_raw(http("500 Oops", b"strict must be true in brain; got /mcp?vault=brain&strict=true")),
        )
        url = f"http://127.0.0.1:{self.server.port}/mcp?vault=brain&strict=true"
        with self.assertRaises(BridgeError) as caught:
            HttpBrainBridge(url=url, timeout=20).call_tool("brain_note", {})
        self.assertIn("strict must be true in brain; got [address]", str(caught.exception))

    def test_the_whole_query_is_hidden_however_short(self):
        for echo in ("/mcp?k=v", "k=v"):
            with self.subTest(echo=echo):
                self.server.on("tools/call", send_raw(http("500 Oops", f"no {echo} here".encode())))
                url = f"http://127.0.0.1:{self.server.port}/mcp?k=v"
                with self.assertRaisesRegex(BridgeError, r"no \[address\] here"):
                    HttpBrainBridge(url=url, timeout=20).call_tool("brain_note", {})

    def test_the_usual_path_stays_in_a_message(self):
        self.server.on("tools/call", send_raw(http("500 Oops", b"cannot serve /mcp")))
        with self.assertRaisesRegex(BridgeError, "cannot serve /mcp"):
            self.bridge().call_tool("brain_note", {})

    def test_a_key_that_no_header_can_carry_is_refused_without_naming_it(self):
        for key in (f"{KEY}\nX-Other: 1", f"{KEY}\r", f"{KEY}\u20ac", f"{KEY}\udc80"):
            with self.subTest(key=ascii(key)):
                bridge = HttpBrainBridge(url=self.server.url, api_key=key, timeout=5)
                with self.assertLogs(level="DEBUG") as logs, self.assertRaises(BridgeError) as caught:
                    logging.getLogger("test").debug("at least one line")
                    bridge.start()
                self.assertNotIn(KEY, self.text_of(caught.exception))
                self.assertNotIn(KEY, "".join(logs.output))
        self.assertEqual(self.server.connections, 0)

    def test_an_address_that_cannot_be_used_is_refused_without_quoting_it(self):
        unusable = (
            "file:///etc/hostname",
            "ftp://host/private-part",
            "data:text/plain,private-part",
            "host:8765/private-part",
            "http://",
            "http:///private-part",
            "http://host:private-part/mcp",
            "http://host:99999/private-part",
            "http://[::1/private-part",
            "http://host/private-part\nx",
            "http://user:private-part@host/mcp",
            "https://private-part@host/mcp",
        )
        for url in unusable:
            with self.subTest(url=url):
                bridge = HttpBrainBridge(url=url, api_key=KEY, timeout=5)
                with self.assertRaisesRegex(BridgeError, "OPEN_SECOND_BRAIN_MCP_URL") as caught:
                    bridge.start()
                self.assertNotIn("private-part", self.text_of(caught.exception))
                self.assertNotIn("private-part", describe_url(url))

    def test_plain_http_to_another_machine_is_refused_without_consent(self):
        # 192.0.2.0/24 is reserved for documentation; nothing is sent there.
        with mock.patch.object(http_bridge.http.client.HTTPConnection, "connect") as connect:
            bridge = HttpBrainBridge(url="http://192.0.2.1:8765/mcp", api_key=KEY, timeout=5)
            with self.assertRaisesRegex(BridgeError, "MCP_ALLOW_INSECURE_HTTP"):
                bridge.start()
        connect.assert_not_called()

    def test_plain_http_with_consent_is_warned_about_once(self):
        bridge = HttpBrainBridge(
            url="http://192.0.2.1:8765/mcp?q=private",
            api_key=KEY,
            allow_insecure_http=True,
            timeout=5,
        )
        with (
            mock.patch.object(http_bridge.http.client.HTTPConnection, "connect", side_effect=OSError),
            self.assertLogs(LOGGER, "WARNING") as logs,
        ):
            for _ in range(2):
                self.assertRaises(BridgeUnavailableError, bridge.start)
        self.assertEqual(len(logs.output), 1)
        self.assertIn("http://192.0.2.1:8765 is plain http", logs.output[0])
        self.assertNotIn(KEY, logs.output[0])
        self.assertNotIn("private", logs.output[0])

    def test_loopback_and_https_need_no_consent(self):
        for url in (
            "http://127.0.0.1:1/",
            "http://localhost:1/",
            "http://[::1]:1/",
            "http://127.9.9.9:1/",
            "https://192.0.2.1/",
        ):
            with (
                self.subTest(url=url),
                mock.patch.object(
                    http_bridge.http.client.HTTPConnection, "connect", side_effect=OSError
                ),
                self.assertNoLogs(LOGGER, "WARNING"),
            ):
                bridge = HttpBrainBridge(url=url, api_key=KEY, timeout=5)
                self.assertRaises(BridgeUnavailableError, bridge.start)

    def test_a_certificate_is_verified_also_where_the_host_turned_that_off(self):
        contexts = []

        def connect(conn):
            contexts.append(conn._context)
            raise OSError

        with (
            mock.patch.object(ssl, "_create_default_https_context", ssl._create_unverified_context),
            mock.patch.object(http_bridge.http.client.HTTPSConnection, "connect", connect),
        ):
            bridge = HttpBrainBridge(url="https://192.0.2.1/mcp", api_key=KEY, timeout=5)
            self.assertRaises(BridgeUnavailableError, bridge.start)
        self.assertEqual(contexts[0].verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(contexts[0].check_hostname)

    def test_an_unreachable_server_is_named_and_nothing_was_sent(self):
        with socket.create_server(("127.0.0.1", 0)) as unused:
            port = unused.getsockname()[1]
        bridge = HttpBrainBridge(url=f"http://127.0.0.1:{port}/private", api_key=KEY, timeout=10)
        with self.assertRaises(BridgeUnavailableError) as caught:
            bridge.call_tool("brain_note", {})
        self.assertRegex(str(caught.exception), re.escape(f"127.0.0.1:{port} cannot be reached"))
        self.assertIn("nothing was sent", str(caught.exception))
        self.assertNotIn("private", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
