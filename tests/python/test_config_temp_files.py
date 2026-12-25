"""The temporary files the Hermes plugin's config writer leaves when it is killed.

A write that is killed cannot clean up after itself, so the next one removes
what an earlier one left: a regular file with the writer's own name pattern,
in the config's folder, that is older than an hour. Everything else stays.
"""

import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from plugins.hermes import config as cfg  # noqa: E402

HOUR = 3600
LEFT_BEHIND = ".config.yaml.0123456789abcdef.tmp"


def aged(path: Path, seconds: int) -> Path:
    when = time.time() - seconds
    os.utime(path, (when, when), follow_symlinks=False)
    return path


@unittest.skipIf(os.name == "nt", "the writer makes no temporary file on Windows")
class AbandonedTemporaryFileTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.config = self.folder / "config.yaml"

    def left(self, name: str, seconds: int) -> Path:
        path = self.folder / name
        path.write_text("agent_name: half\n", encoding="utf-8")
        return aged(path, seconds)

    def write(self) -> None:
        cfg.set_config_values({"agent_name": "new"}, self.config)
        self.assertIn('agent_name: "new"', self.config.read_text(encoding="utf-8"))

    def test_only_a_file_older_than_an_hour_goes(self):
        for seconds, stays in ((2 * HOUR, False), (HOUR + 60, False), (HOUR - 60, True), (60, True)):
            with self.subTest(seconds=seconds):
                path = self.left(LEFT_BEHIND, seconds)
                self.write()
                self.assertEqual(path.exists(), stays)

    def test_every_other_old_entry_stays(self):
        others = [
            self.left(name, 2 * HOUR)
            for name in (
                ".config.yaml.0123456789abcde.tmp",
                ".config.yaml.0123456789abcdef0.tmp",
                ".config.yaml.0123456789ABCDEF.tmp",
                ".config.yaml.0123456789abcdef.tmp.bak",
                ".config.yaml.0123456789abcdef.tmp\n",
                ".config-yaml.0123456789abcdef.tmp",
                ".other.yaml.0123456789abcdef.tmp",
                "config.yaml.0123456789abcdef.tmp",
            )
        ]
        kept = self.left("kept", 2 * HOUR)
        link = self.folder / ".config.yaml.1111111111111111.tmp"
        link.symlink_to(kept)
        aged(link, 2 * HOUR)
        folder = self.folder / ".config.yaml.2222222222222222.tmp"
        folder.mkdir()
        aged(folder, 2 * HOUR)

        self.write()

        for path in (*others, kept, folder):
            self.assertTrue(path.exists(), path.name)
        self.assertTrue(link.is_symlink())

    def test_the_folder_of_a_linked_config_is_the_one_that_is_cleaned(self):
        dotfiles = self.folder / "dotfiles"
        dotfiles.mkdir()
        target = dotfiles / "config.yaml"
        target.write_text("agent_name: old\n", encoding="utf-8")
        self.config.symlink_to(target)
        beside_target = self.left(f"dotfiles/{LEFT_BEHIND}", 2 * HOUR)
        beside_link = self.left(LEFT_BEHIND, 2 * HOUR)

        self.write()

        self.assertFalse(beside_target.exists())
        self.assertTrue(beside_link.exists())

    def test_a_removal_or_a_listing_that_fails_does_not_stop_the_write(self):
        path = self.left(LEFT_BEHIND, 2 * HOUR)
        for call in ("unlink", "scandir"):
            with self.subTest(call=call):
                refused = PermissionError("refused")
                with patch(f"plugins.hermes.config.os.{call}", side_effect=refused):
                    self.write()
                self.assertTrue(path.exists())


if __name__ == "__main__":
    unittest.main()
