"""The prompt of the Hermes provider holds the pinned note of the project, once.

The provider reads ``content`` of ``brain_context`` alone, so this runs it
against the real ``o2b mcp`` child, started in a project folder.
"""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path[:0] = [str(Path(__file__).resolve().parents[2]), str(Path(__file__).parent)]

from plugins.hermes.bridge import McpBrainBridge  # noqa: E402
from plugins.hermes.provider import OpenSecondBrainMemoryProvider  # noqa: E402
from live_server import LiveServerCase  # noqa: E402

NOTE = "Step three of the move is next."


class PromptPinnedNoteTests(LiveServerCase):
    def prompt(self, bridge: McpBrainBridge) -> str:
        with patch.dict(os.environ, self.env, clear=True):
            provider = OpenSecondBrainMemoryProvider(bridge=bridge)
            provider.initialize("sess-1", hermes_home=str(self.root / "hermes"))
            return provider.system_prompt_block()

    def test_the_prompt_of_a_project_with_a_note_holds_it_once(self) -> None:
        alpha = self.bridge(self.project("alpha"))
        written = alpha.call_tool("brain_pinned_context", {"operation": "write", "content": NOTE})
        self.assertFalse(written.get("isError"), written)
        self.assertEqual(self.prompt(alpha).count(NOTE), 1)
        beta = self.bridge(self.project("beta"))
        # A failed call leaves the note out of the prompt too.
        answer = beta.call_tool("brain_context", {})
        self.assertFalse(answer.get("isError"), answer)
        self.assertNotIn(NOTE, self.prompt(beta))


if __name__ == "__main__":
    unittest.main()
