"""win.state() on Linux: the Windows modules are stubbed, only the pattern logic runs."""
import ctypes
import importlib
from unittest import mock
import sys
import types


class NoPattern(Exception):
    pass


def load_win(monkeypatch, patterns):
    """patterns: name -> object with Current* attributes, or an Exception to raise on read."""
    monkeypatch.setattr(ctypes, "windll", mock.MagicMock(), raising=False)
    for name in ["mss", "win32api", "win32com", "win32com.client", "win32con", "win32gui", "win32process",
                 "pywinauto", "pywinauto.controls", "pywinauto.controls.uiawrapper", "pywinauto.keyboard",
                 "pywinauto.uia_defines", "pywinauto.uia_element_info", "PIL", "PIL.Image"]:
        monkeypatch.setitem(sys.modules, name, types.ModuleType(name))
    sys.modules["PIL"].Image = types.SimpleNamespace()
    sys.modules["pywinauto.controls.uiawrapper"].UIAWrapper = object
    sys.modules["pywinauto.keyboard"].send_keys = lambda *a, **k: None
    sys.modules["pywinauto.uia_element_info"].UIAElementInfo = object

    def get(elem, pattern):
        if pattern not in patterns:
            raise NoPattern()
        p = patterns[pattern]
        if isinstance(p, Exception):
            raise p
        return p
    defs = sys.modules["pywinauto.uia_defines"]
    defs.get_elem_interface, defs.IUIA, defs.NoPatternInterfaceError = get, object, NoPattern
    sys.modules["pywinauto"].uia_defines = defs
    monkeypatch.delitem(sys.modules, "brixo_laptop.win", raising=False)
    win = importlib.import_module("brixo_laptop.win")
    handle = types.SimpleNamespace(element_info=types.SimpleNamespace(element=object()))
    return win.Win.state(None, handle)


def test_plain_button_has_no_state(monkeypatch):
    assert load_win(monkeypatch, {}) is None


def test_leaf_expander_has_no_state(monkeypatch):
    assert load_win(monkeypatch, {"ExpandCollapse": types.SimpleNamespace(CurrentExpandCollapseState=3)}) is None


def test_menu_and_switch_each_report(monkeypatch):
    assert load_win(monkeypatch, {"ExpandCollapse": types.SimpleNamespace(CurrentExpandCollapseState=0)}) == "expand:0"
    assert load_win(monkeypatch, {"Toggle": types.SimpleNamespace(CurrentToggleState=1)}) == "toggle:1"


def test_both_patterns_are_in_the_state(monkeypatch):
    # a press may use either: an open menu with the same toggle must not match a closed one
    closed = load_win(monkeypatch, {"Toggle": types.SimpleNamespace(CurrentToggleState=0), "ExpandCollapse": types.SimpleNamespace(CurrentExpandCollapseState=0)})
    opened = load_win(monkeypatch, {"Toggle": types.SimpleNamespace(CurrentToggleState=0), "ExpandCollapse": types.SimpleNamespace(CurrentExpandCollapseState=1)})
    assert closed == "expand:0+toggle:0" and opened == "expand:1+toggle:0"


def test_a_read_that_fails_is_unknown(monkeypatch):
    assert load_win(monkeypatch, {"Toggle": RuntimeError("COM")}) == "toggle:unknown"


def test_expand_or_collapse_follows_the_approved_state(monkeypatch):
    # the guard approved "closed": expand, even if a later read would say open (no read after the guard)
    ec = types.SimpleNamespace(CurrentExpandCollapseState=0, did=[])
    ec.Expand, ec.Collapse = (lambda: ec.did.append("expand")), (lambda: ec.did.append("collapse"))
    load_win(monkeypatch, {"ExpandCollapse": ec})
    win = sys.modules["brixo_laptop.win"]
    handle = types.SimpleNamespace(element_info=types.SimpleNamespace(element=object(), control_type="MenuItem"))
    assert win.Win.invoke(None, handle, lambda: setattr(ec, "CurrentExpandCollapseState", 1), mouse=False, expanded=False) == "expand"
    assert ec.did == ["expand"]


def test_a_menu_the_guard_never_saw_is_never_pressed(monkeypatch):
    ec = types.SimpleNamespace(CurrentExpandCollapseState=1, did=[])
    ec.Expand, ec.Collapse = (lambda: ec.did.append("expand")), (lambda: ec.did.append("collapse"))
    load_win(monkeypatch, {"ExpandCollapse": ec})
    win = sys.modules["brixo_laptop.win"]
    handle = types.SimpleNamespace(element_info=types.SimpleNamespace(element=object(), control_type="MenuItem"))
    pressed = []
    assert win.Win.invoke(None, handle, lambda: pressed.append("go"), mouse=False) == "menu_not_pressed"
    assert ec.did == []
    assert pressed == []


def test_a_menu_press_that_raises_remains_ambiguous(monkeypatch):
    ec = types.SimpleNamespace(CurrentExpandCollapseState=0, did=[])
    ec.Expand = lambda: (ec.did.append("expand"), (_ for _ in ()).throw(RuntimeError("COM")))
    load_win(monkeypatch, {"ExpandCollapse": ec})
    win = sys.modules["brixo_laptop.win"]
    handle = types.SimpleNamespace(element_info=types.SimpleNamespace(element=object(), control_type="MenuItem"))
    pressed = []
    assert win.Win.invoke(None, handle, lambda: pressed.append("go"), mouse=False, expanded=False) == ""
    assert ec.did == ["expand"]
    assert pressed == ["go"]
