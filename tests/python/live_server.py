"""The real ``o2b mcp`` child behind the Hermes provider, on a machine of its own.

A test on it skips with a visible reason when the CLI is not on ``PATH``, like
the anti-drift test.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from plugins.hermes.bridge import McpBrainBridge


class LiveServerCase(unittest.TestCase):
    """One machine of its own, with a store and a server per project folder."""

    def setUp(self) -> None:
        self.o2b = shutil.which("o2b")
        if self.o2b is None:
            self.skipTest("o2b CLI not on PATH; this file needs the live server")
        work = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        # Nothing of the machine that runs the suite. A vault folder without
        # memory of its own leaves the brain in the store, where notes live.
        home = root / "home"
        self.vault = root / "vault"
        for folder in (home, self.vault):
            folder.mkdir()
        self.env = {
            name: value
            for name, value in os.environ.items()
            if not name.startswith(("OPEN_SECOND_BRAIN_", "O2B_", "VAULT_", "XDG_"))
        }
        self.env.update(
            HOME=str(home),
            USERPROFILE=str(home),
            LOCALAPPDATA=str(home / "local"),
            APPDATA=str(home / "roaming"),
            OPEN_SECOND_BRAIN_CONFIG=str(home / "config.yaml"),
            OPEN_SECOND_BRAIN_STORE_ROOT=str(root / "store"),
            VAULT_AGENT_NAME="hermes-agent",
        )
        self.root = root
        made = subprocess.run(  # noqa: S603 - fixed argv, test-only
            [self.o2b, "store", "init"],
            env=self.env,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=60,
        )
        self.assertEqual(made.returncode, 0, made.stderr)

    def project(self, name: str) -> str:
        folder = self.root / "work" / name
        (folder / ".git").mkdir(parents=True)
        return str(folder)

    def bridge(self, folder: str) -> McpBrainBridge:
        bridge = McpBrainBridge(
            vault=str(self.vault),
            command=(str(self.o2b), "mcp"),
            cwd=folder,
            env=self.env,
            timeout=60,
        )
        self.addCleanup(bridge.stop)
        bridge.start()
        return bridge
