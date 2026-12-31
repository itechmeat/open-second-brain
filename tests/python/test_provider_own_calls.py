"""What the Hermes provider calls by itself works on every server that lists fewer tools.

A session declared a child and a machine under the profile ``working`` list a
part of the tools. The provider degrades to a log line when a call fails, so
this runs it against the real ``o2b mcp`` child and looks for what it stored.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path[:0] = [str(Path(__file__).resolve().parents[2]), str(Path(__file__).parent)]

from plugins.hermes.bridge import BridgeError, McpBrainBridge  # noqa: E402
from plugins.hermes.provider import OpenSecondBrainMemoryProvider  # noqa: E402
from live_server import LiveServerCase  # noqa: E402

TURN = "we decided that the zebra pier opens at nine"
MEMORY = "The heron gate closes at noon."
LOOKING_UP = {
    "brain_artifact_get",
    "brain_context",
    "brain_query",
    "brain_read_note",
    "brain_search",
    "second_brain_capabilities",
}


class ProviderOwnCallsTests(LiveServerCase):
    def session(self, bridge: McpBrainBridge) -> None:
        """One turn of a session: recall, a memory write, the capture at its end."""
        with (
            patch.dict(os.environ, self.env, clear=True),
            self.assertNoLogs("plugins.hermes", "WARNING"),
        ):
            provider = OpenSecondBrainMemoryProvider(bridge=bridge)
            provider.initialize("sess-1", hermes_home=str(self.root / "hermes"))
            provider.prefetch("what did we decide about the zebra pier", session_id="sess-1")
            provider.on_memory_write("add", "memory", MEMORY, {"session_id": "sess-1"})
            provider.sync_turn(f"Remember: {TURN}.", "Noted.", session_id="sess-1")
            provider.on_session_end([])

    def stored(self, text: str) -> bool:
        files = (path for path in (self.root / "store").rglob("*") if path.is_file())
        return any(text.encode() in path.read_bytes() for path in files)

    def assert_session_is_kept(self, bridge: McpBrainBridge) -> None:
        self.session(bridge)
        self.assertTrue(self.stored(TURN), "the captured turn is not in the store")
        self.assertTrue(self.stored(MEMORY), "the memory write is not in the store")

    def test_a_main_session(self) -> None:
        self.assert_session_is_kept(self.bridge(self.project("alpha")))

    def test_a_declared_child(self) -> None:
        self.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] = "child"
        bridge = self.bridge(self.project("alpha"))
        self.assertEqual({tool["name"] for tool in bridge.list_tools()}, LOOKING_UP)
        self.assert_session_is_kept(bridge)
        with self.assertRaisesRegex(BridgeError, "unknown tool: brain_pulse"):
            bridge.call_tool("brain_pulse", {"op": "write", "changes": []})

    def test_the_profile_working(self) -> None:
        config = Path(self.env["OPEN_SECOND_BRAIN_CONFIG"])
        with config.open("a", encoding="utf-8") as file:
            file.write("mcp_tool_profile: working\n")
        self.assert_session_is_kept(self.bridge(self.project("alpha")))


if __name__ == "__main__":
    unittest.main()
