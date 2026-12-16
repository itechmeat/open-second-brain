"""Tests for the HTTP transport of the Hermes memory-provider bridge.

``HttpBrainBridge`` speaks MCP to a shared ``o2b mcp --transport http``
server instead of spawning a local child. These tests pin, against a real
loopback HTTP server (no Bun, no network):

1. the handshake order: initialize, notifications/initialized, tools/list,
   with the session id the server hands out on initialize carried on every
   later request;
2. the auth and content headers: Bearer api key, the MCP Accept pair, and
   JSON bodies in the MCP JSON-RPC shape;
3. both response body shapes the server may use: a bare JSON document and a
   ``text/event-stream`` whose ``data:`` lines carry the message;
4. failure mapping: an HTTP error status is a ``BridgeTransportError`` that
   names the status, an unreachable endpoint is a ``BridgeTimeoutError``;
5. the provider factory routes to ``HttpBrainBridge`` only when the URL
   environment is set, and to the local ``McpBrainBridge`` otherwise.
"""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from plugins.hermes import bridge as bridge_module  # noqa: E402,F401
from plugins.hermes.bridge import (  # noqa: E402
    BridgeTimeoutError,
    BridgeTransportError,
    HttpBrainBridge,
)
from plugins.hermes.provider import _get_shared_bridge  # noqa: E402

SESSION_ID = "test-session-0123456789abcdef"


class _McpHttpHandler(BaseHTTPRequestHandler):
    """A minimal Streamable-HTTP MCP server: enough for the handshake path."""

    server_version = "o2b-http-mock/1"

    def log_message(self, *args, **kwargs):  # silence the per-request log
        pass

    def _reply(self, status, body, headers=None):
        self.send_response(status)
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _json(self, payload, headers=None):
        self._reply(200, json.dumps(payload).encode("utf-8"), headers)

    def do_POST(self):  # noqa: N802 - http.server API
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length).decode("utf-8"))
        self.server.requests.append(
            {
                "method": payload.get("method"),
                "headers": {k.lower(): v for k, v in self.headers.items()},
            }
        )
        if self.headers.get("Authorization", "") != "Bearer test-key":
            self._reply(401, b'{"error":"unauthorized"}')
            return
        accept = self.headers.get("Accept", "")
        if "text/event-stream" not in accept or "application/json" not in accept:
            self._reply(406, b'{"error":"bad accept"}')
            return
        if "id" not in payload:
            # A notification: accepted with no body.
            self._reply(202, b"")
            return
        method = payload.get("method")
        if method == "initialize":
            self._json(
                {
                    "jsonrpc": "2.0",
                    "id": payload["id"],
                    "result": {
                        "protocolVersion": payload["params"]["protocolVersion"],
                        "capabilities": {"tools": {}},
                        "serverInfo": {"name": "o2b-http-mock", "version": "0"},
                    },
                },
                headers={"mcp-session-id": SESSION_ID},
            )
        elif method == "tools/list":
            # The SSE shape: one event, the message in a data line.
            message = json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": payload["id"],
                    "result": {
                        "tools": [
                            {"name": "second_brain_status", "inputSchema": {}},
                            {"name": "brain_note", "inputSchema": {}},
                        ]
                    },
                }
            )
            body = "event: message\ndata: " + message + "\n\n"
            self._reply(200, body.encode("utf-8"), {"Content-Type": "text/event-stream"})
        elif method == "tools/call":
            self._json(
                {
                    "jsonrpc": "2.0",
                    "id": payload["id"],
                    "result": {"content": [{"type": "text", "text": "ok"}]},
                }
            )
        else:
            self._reply(400, b'{"error":"unknown method"}')


class _HttpServer:
    def __init__(self):
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), _McpHttpHandler)
        self.httpd.requests = []
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    @property
    def url(self):
        return "http://127.0.0.1:%d/mcp" % self.httpd.server_port

    @property
    def requests(self):
        return self.httpd.requests

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


class HttpBrainBridgeTest(unittest.TestCase):
    def setUp(self):
        self.server = _HttpServer()
        self.addCleanup(self.server.close)
        self.bridge = HttpBrainBridge(url=self.server.url, api_key="test-key", timeout=10)
        self.addCleanup(self.bridge.stop)

    def test_handshake_order_and_session_header(self):
        self.bridge.start()
        methods = [r["method"] for r in self.server.requests]
        self.assertEqual(
            methods,
            ["initialize", "notifications/initialized", "tools/list"],
            "handshake must be initialize, notifications/initialized, tools/list",
        )
        # The session id from the initialize reply rides every later request.
        self.assertNotIn("mcp-session-id", self.server.requests[0]["headers"])
        self.assertEqual(
            self.server.requests[1]["headers"].get("mcp-session-id"), SESSION_ID
        )
        self.assertEqual(
            self.server.requests[2]["headers"].get("mcp-session-id"), SESSION_ID
        )

    def test_tools_and_call_round_trip(self):
        self.bridge.start()
        names = [t["name"] for t in self.bridge.list_tools()]
        self.assertEqual(names, ["second_brain_status", "brain_note"])
        result = self.bridge.call_tool("second_brain_status", {})
        self.assertEqual(result["content"][0]["text"], "ok")
        call = self.server.requests[-1]
        self.assertEqual(call["method"], "tools/call")
        self.assertEqual(call["headers"].get("mcp-session-id"), SESSION_ID)

    def test_http_error_maps_to_transport_error(self):
        bridge = HttpBrainBridge(url=self.server.url, api_key="wrong-key", timeout=10)
        try:
            with self.assertRaises(BridgeTransportError) as ctx:
                bridge.start()
            self.assertIn("401", str(ctx.exception))
        finally:
            bridge.stop()

    def test_unreachable_endpoint_maps_to_timeout_error(self):
        # Port 1 is a privileged, closed port: the connection is refused.
        bridge = HttpBrainBridge(url="http://127.0.0.1:1/mcp", timeout=3)
        try:
            with self.assertRaises(BridgeTimeoutError):
                bridge.start()
        finally:
            bridge.stop()

    def test_factory_routes_by_environment(self):
        argv_probe = ("o2b", "mcp")
        env = dict(os.environ)
        env["OPEN_SECOND_BRAIN_MCP_URL"] = self.server.url
        env["O2B_MCP_KEY"] = "test-key"
        with mock.patch.dict("os.environ", env, clear=False):
            bridge = _get_shared_bridge(vault=None, repo_root=None, command=argv_probe)
            self.assertIsInstance(bridge, HttpBrainBridge)
        stripped = dict(os.environ)
        stripped.pop("OPEN_SECOND_BRAIN_MCP_URL", None)
        with mock.patch.dict("os.environ", stripped, clear=True):
            bridge = _get_shared_bridge(vault=None, repo_root=None, command=argv_probe)
            self.assertNotIsInstance(bridge, HttpBrainBridge)


if __name__ == "__main__":
    unittest.main()
