"""PORTING.md names every method dispatch.py calls on its window object, read from the source."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_porting_names_every_window_method():
    used = set(re.findall(r"self\.win\.(\w+)", (ROOT / "brixo_laptop" / "dispatch.py").read_text(encoding="utf-8")))
    guide = (ROOT / "PORTING.md").read_text(encoding="utf-8")
    named = set(re.findall(r"^\| `(\w+)\(", guide, re.M))
    assert len(used) > 15  # the reader above still finds the calls
    assert used - named == set()
    assert named - used == set()
