"""The Hermes plugin's config writer beside a list of declared words.

The owner may write the list below the key ``secret_patterns`` by hand. A write
of another key keeps every line of it.
"""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from plugins.hermes import config as cfg  # noqa: E402

LISTS = {
    "items": 'secret_patterns:\n  - "acme"\n  - pattern: north\n    except:\n      - north-docs\n',
    "json": 'secret_patterns: [\n  {\n    "pattern": "acme"\n  }\n]\n',
    "json below": 'secret_patterns:\n  [{"pattern":"acme"},\n   {"pattern":"north"}]\n',
}
WRITES = {
    "a changed key": ({"timezone": "UTC"}, 'timezone: "CET"\n', 'timezone: "UTC"\n'),
    "an unset key": ({"timezone": None}, 'timezone: "CET"\n', ""),
}


class DeclaredListTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.config = Path(folder.name) / "config.yaml"

    def written(self, text: str, values: dict) -> str:
        self.config.write_text(text, encoding="utf-8")
        for _ in range(2):
            cfg.set_config_values(values, self.config)
        return self.config.read_text(encoding="utf-8")

    def test_only_the_written_key_changes(self):
        for form, block in LISTS.items():
            for last in ("", 'last: "2"\n'):
                text = '# mine\ntimezone: "CET"\n' + block + last
                for name, (values, before, after) in WRITES.items():
                    with self.subTest(form=form, last=last, write=name):
                        self.assertEqual(self.written(text, values), text.replace(before, after))
                with self.subTest(form=form, last=last, write="a new key"):
                    self.assertEqual(
                        self.written(text, {"agent_name": "tester"}),
                        text + 'agent_name: "tester"\n',
                    )


if __name__ == "__main__":
    unittest.main()
