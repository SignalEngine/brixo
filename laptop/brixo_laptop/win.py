"""The only code that touches Windows. Import it on the one worker thread that will use it (COM)."""
import base64
import ctypes
import io
import os
import subprocess
from pathlib import Path

ctypes.windll.shcore.SetProcessDpiAwareness(2)  # per monitor: rects and screenshots use the same pixels

import mss
import win32api
import win32com.client
import win32con
import win32gui
import win32process
from PIL import Image
from pywinauto.controls.uiawrapper import UIAWrapper
from pywinauto.keyboard import send_keys
from pywinauto import uia_defines as uia_defs
from pywinauto.uia_defines import IUIA, NoPatternInterfaceError
from pywinauto.uia_element_info import UIAElementInfo

from . import policy

BROWSER_CLASS = "Chrome_WidgetWin_1"  # Chrome and Edge (and some other apps)
ADDRESS_BAR = "Address and search bar"  # English name; any other language reads as "address unread"
KEYSTROKES = {"enter": "{ENTER}", "tab": "{TAB}", "esc": "{ESC}", "up": "{UP}", "down": "{DOWN}",
              "left": "{LEFT}", "right": "{RIGHT}", "ctrl+a": "^a", "ctrl+c": "^c", "ctrl+v": "^v",
              "ctrl+x": "^x", "ctrl+z": "^z", "ctrl+enter": "^{ENTER}", "alt+tab": "%{TAB}"}
# UI Automation ScrollAmount: 0 page back, 2 none, 3 page forward. Order is (horizontal, vertical).
SCROLL = {"up": (2, 0), "down": (2, 3), "left": (0, 2), "right": (3, 2)}
DIALOG_CLASS = "#32770"  # Save As, Open, Run, message boxes
DESKTOP_CLASSES = ("Progman", "WorkerW", "Shell_TrayWnd")  # the desktop and taskbar are never moved


def _wrap(hwnd):
    return UIAWrapper(UIAElementInfo(hwnd))


def _virtual_screen():
    return tuple(win32api.GetSystemMetrics(i) for i in (76, 77, 78, 79))  # x, y, width, height of all screens


class _MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", ctypes.c_long), ("dy", ctypes.c_long), ("mouseData", ctypes.c_ulong),
                ("dwFlags", ctypes.c_ulong), ("time", ctypes.c_ulong), ("dwExtraInfo", ctypes.c_size_t)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", ctypes.c_ulong), ("mi", _MOUSEINPUT)]  # MOUSEINPUT is the union's largest member


def _send_click(point, back, metrics):
    """One SendInput: move to point, left down, left up, move back. True when Windows took all four."""
    vx, vy, vw, vh = metrics
    absolute = 0x8000 | 0x4000  # MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK

    def at(p, flags):
        return _INPUT(0, _MOUSEINPUT((p[0] - vx) * 65535 // max(vw - 1, 1), (p[1] - vy) * 65535 // max(vh - 1, 1), 0, flags, 0, 0))
    events = (_INPUT * 4)(at(point, 0x0001 | absolute), at(point, 0x0002 | absolute), at(point, 0x0004 | absolute), at(back, 0x0001 | absolute))
    return ctypes.windll.user32.SendInput(4, events, ctypes.sizeof(_INPUT)) == 4


def _cloaked(hwnd):
    """True when Windows hides it (another virtual desktop, a suspended app). On any error: False, so it is checked."""
    try:
        value = ctypes.c_int(0)
        error = ctypes.windll.dwmapi.DwmGetWindowAttribute(
            ctypes.c_void_p(hwnd), 14, ctypes.byref(value), ctypes.sizeof(value))  # 14 = DWMWA_CLOAKED
        return not error and value.value != 0
    except Exception:
        return False


def _on_screen(hwnd):
    try:
        return policy.on_screen(bool(win32gui.IsIconic(hwnd)), _cloaked(hwnd), win32gui.GetWindowRect(hwnd))
    except Exception:
        return True  # cannot tell: check it


def _top_windows(on_screen_only=False):
    found = []

    def each(hwnd, _):
        if (win32gui.IsWindowVisible(hwnd) and (not on_screen_only or _on_screen(hwnd))
                and win32process.GetWindowThreadProcessId(hwnd)[1] != os.getpid()):  # not our own frame and banner
            found.append((hwnd, win32gui.GetWindowText(hwnd)))
        return True

    win32gui.EnumWindows(each, None)
    return found


def _process(hwnd):
    """The window's program file name, or "" when Windows will not say."""
    kernel32 = ctypes.windll.kernel32
    kernel32.OpenProcess.restype = ctypes.c_void_p
    handle = kernel32.OpenProcess(0x1000, False, win32process.GetWindowThreadProcessId(hwnd)[1])  # query limited information
    if not handle:
        return ""
    try:
        path, size = ctypes.create_unicode_buffer(1024), ctypes.c_ulong(1024)
        ok = kernel32.QueryFullProcessImageNameW(ctypes.c_void_p(handle), 0, path, ctypes.byref(size))
        return path.value.rsplit("\\", 1)[-1] if ok else ""
    finally:
        kernel32.CloseHandle(ctypes.c_void_p(handle))


def _is_dialog(hwnd):
    try:
        return win32gui.GetClassName(hwnd) == DIALOG_CLASS
    except Exception:
        return True  # cannot tell: ask as for a dialog


def _dialog_of(element):
    """The control's top-level window when that is a dialog, or None. A tab page has the class too, so only the
    top one counts. A failed walk raises."""
    node = element
    while node is not None and not node.handle:
        node = node.parent
    if node is None:
        return None
    top = win32gui.GetAncestor(node.handle, win32con.GA_ROOT)
    return top if win32gui.GetClassName(top) == DIALOG_CLASS else None


def _is_password(element):
    try:
        return bool(element.element_info.element.CurrentIsPassword)
    except Exception:
        return True  # cannot tell: treat it as a password box


def _address(hwnd):
    uia = IUIA()
    condition = uia.build_condition(title=ADDRESS_BAR, control_type="Edit")
    bar = UIAElementInfo(hwnd).element.FindFirst(uia.tree_scope["descendants"], condition)
    if not bar:
        return None
    return UIAWrapper(UIAElementInfo(bar)).iface_value.CurrentValue


def _front(hwnd):
    if win32gui.IsIconic(hwnd):
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
    _wrap(hwnd).set_focus()
    if win32gui.GetForegroundWindow() != hwnd:
        raise RuntimeError("Windows did not bring it to the front")


class Win:
    def __init__(self, draw=lambda item: None):
        self.draw = draw  # (tuple) -> None: the overlay thread draws it

    def windows(self):
        out = []
        # Every visible window, minimized too: nothing refuses a whole command now, and a click can land in a
        # minimized window, whose address must still be checked (review r3).
        for hwnd, title in _top_windows():
            url = ""
            chrome_style = win32gui.GetClassName(hwnd) == BROWSER_CLASS
            process = _process(hwnd)
            # Every Chrome-style browser window (apps and popups have no title suffix); a known non-browser app
            # (VS Code, Slack) is skipped: its tree is big and url_unread allows it anyway.
            if chrome_style and (not process or policy.is_browser(process)):
                try:
                    url = _address(hwnd) or ""
                except Exception:
                    url = ""
            unread = policy.url_unread(chrome_style, title, process, url)
            if title or url or unread:
                out.append({"title": title, "url": url, "url_unread": unread, "process": process, "hwnd": hwnd})
        return out

    def foreground(self):
        return win32gui.GetWindowText(win32gui.GetForegroundWindow())

    def foreground_hwnd(self):
        return win32gui.GetForegroundWindow()

    def dialog(self, hwnd):
        return _is_dialog(hwnd)

    def owner(self, hwnd):
        """(title, handle) of the window that owns a dialog, or None. A failed read raises."""
        owner = win32gui.GetWindow(hwnd, win32con.GW_OWNER)
        return (win32gui.GetWindowText(owner), owner) if owner else None

    def is_address_bar(self, handle, process):
        """Is this control the browser's address bar? A control that cannot be read counts as one."""
        return policy.is_address_bar(handle.element_info, ADDRESS_BAR, process, unsure=True)

    def file_name(self, hwnd):
        """What the dialog's "File name" box holds, or "" when there is none to read."""
        try:
            for element in _wrap(hwnd).descendants(control_type="Edit"):
                if "file name" in (element.element_info.name or "").lower():
                    return element.iface_value.CurrentValue or ""
        except Exception:
            pass
        return ""

    def process(self, hwnd):
        return _process(hwnd)

    def english(self):
        """Is the Windows display language English? The checks before Send, Delete and Pay read English words."""
        return policy.is_english(ctypes.windll.kernel32.GetUserDefaultUILanguage())

    def _visible(self):
        for element in _wrap(win32gui.GetForegroundWindow()).descendants():
            try:
                if element.is_visible():
                    yield element
            except Exception:
                continue  # it closed while we were reading

    def snapshot(self, limit):
        """Names, types and places only. A value is never read."""
        title, items = self.foreground(), []
        for element in self._visible():
            if len(items) >= limit:
                break
            try:
                info, r = element.element_info, element.rectangle()
                items.append({"name": info.name or "", "type": info.control_type or "",
                              "password": _is_password(element),
                              "rect": [r.left, r.top, r.right, r.bottom], "handle": element})
            except Exception:
                continue
        return title, items

    def names(self):
        """Every visible name, uncapped: a Send button past the snapshot limit still counts."""
        return [e.element_info.name or "" for e in self._visible()]

    def info(self, handle):
        try:
            info = handle.element_info
            dialog = _dialog_of(info)
            if dialog:
                window, hwnd = win32gui.GetWindowText(dialog), dialog
            else:
                top = handle.top_level_parent().element_info  # once, so the name and the handle are the same window
                window, hwnd = top.name or "", top.handle
            return {"name": info.name or "", "type": info.control_type or "", "password": _is_password(handle),
                    "window": window, "hwnd": hwnd, "dialog": bool(dialog)}
        except Exception:
            return None  # gone

    def screenshot(self, monitor=None):
        with mss.mss() as grabber:
            shot = grabber.grab(grabber.monitors[monitor or 0])  # 0 is every monitor stitched together
        image = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
        image.thumbnail((1600, 1600))
        out = io.BytesIO()
        image.save(out, "JPEG", quality=70)
        return base64.b64encode(out.getvalue()).decode("ascii")

    def state(self, handle):
        """The state a second press would undo, from every pattern a press may use: "toggle:N" (0 off, 1 on, 2 mixed)
        and/or "expand:N" (0 closed, 1 open, 2 part open), joined with "+". None = neither. "unknown" = one will not say:
        the Hub never saves that click."""
        elem = handle.element_info.element
        parts = []
        for pattern in ("ExpandCollapse", "Toggle"):
            try:
                iface = uia_defs.get_elem_interface(elem, pattern)
                if pattern == "Toggle":
                    parts.append(f"toggle:{int(iface.CurrentToggleState)}")
                else:
                    st = int(iface.CurrentExpandCollapseState)
                    if st != 3:  # 3 = a leaf: nothing to expand
                        parts.append(f"expand:{st}")
            except NoPatternInterfaceError:
                continue
            except Exception:
                parts.append("toggle:unknown" if pattern == "Toggle" else "expand:unknown")  # one pattern will not say: the Hub never saves it, the other still guides the press
        return "+".join(parts) or None

    def invoke(self, handle, go=lambda: None, mouse=True, expanded=None):
        """Press it the way it offers; returns how ("" = could not). Never a mouse click: that lands on whatever is on top.
        Chrome tabs only select, tab groups only expand, some Teams buttons only take the default action
        (laptop log, 17 Dec: Invoke alone failed every click). Only a way the element does NOT offer moves on to the next:
        a press that raised may have happened, so nothing is pressed twice. Every read happens before go()
        (the stop key check), and the press follows it at once."""
        elem = handle.element_info.element
        passive = handle.element_info.control_type in ("Text", "Image")  # a label inside a button: its default action may press the button, which the guard never checked
        for via, pattern in (("invoke", "Invoke"), ("select", "SelectionItem"), ("expand", "ExpandCollapse"),
                             ("toggle", "Toggle"), ("default", "LegacyIAccessible")):
            try:
                iface = uia_defs.get_elem_interface(elem, pattern)  # takes the raw COM element, as UIAWrapper.iface_invoke does
                if pattern == "ExpandCollapse":
                    try:
                        state = iface.CurrentExpandCollapseState
                    except Exception:
                        return ""  # it offers this way but will not say its state: fail, never try a different press
                    if state == 3:  # a leaf: nothing to expand
                        continue
                    if expanded is None:
                        return "menu_not_pressed"  # the guard did not approve this readable menu state: no press or fallback happened
                if pattern == "LegacyIAccessible" and (passive or not iface.CurrentDefaultAction):
                    continue  # most elements offer this with no action at all
            except NoPatternInterfaceError:
                continue  # it does not offer this way
            except Exception:
                return ""  # a read failed: that is not proof the way is missing, so no other press (and no mouse)
            go()
            try:
                if pattern == "Invoke":
                    iface.Invoke()
                elif pattern == "SelectionItem":
                    iface.Select()
                elif pattern == "ExpandCollapse":
                    iface.Collapse() if expanded else iface.Expand()  # the state the guard approved, never a separate read
                elif pattern == "Toggle":
                    iface.Toggle()
                else:
                    iface.DoDefaultAction()
                return via
            except Exception:
                return ""  # the outcome is unknown: report failed, never press again
        return self._mouse(handle, go) if mouse and not passive else ""  # a label's click lands on its button, which the guard never checked

    def _mouse(self, handle, go):
        """The last way, when the element offers no press at all (the owner 17 Dec, as other agents do): a real click at
        its centre, only when Windows says the point is this element, and only when Windows says that very element is on top at that point (checked last). Never on a money page or for a label.
        Move, down, up and move-back go in ONE SendInput, so a hand on the mouse cannot redirect the click."""
        try:
            target = handle.element_info
            r = handle.rectangle()
            x, y = (r.left + r.right) // 2, (r.top + r.bottom) // 2
            back = win32api.GetCursorPos()
            metrics = _virtual_screen()
        except Exception:
            return ""
        go()  # raises to stop
        try:
            if UIAElementInfo.from_point(x, y) != target:  # last, right before the click: this very element is on top there
                return ""
        except Exception:
            return ""
        return "mouse" if _send_click((x, y), back, metrics) else ""

    def set_text(self, handle, text):
        try:
            handle.iface_value.SetValue(text)
            return True
        except Exception:
            return False

    def focus(self, handle):
        try:
            handle.element_info.element.SetFocus()
            return self.has_focus(handle)
        except Exception:
            return False

    def focused_is_password(self):
        try:
            return bool(IUIA().get_focused_element().CurrentIsPassword)
        except Exception:
            return True  # cannot tell: treat it as a password box

    def focused_element(self):
        """The control with the keyboard: name, control type and Windows' runtime id. None = cannot tell."""
        try:
            info = UIAElementInfo(IUIA().get_focused_element())
            rid = info.runtime_id  # 0 when Windows will not give one
            return {"name": info.name or "", "type": info.control_type or "", "id": tuple(rid)} if rid else None
        except Exception:
            return None

    def focused_address(self):
        """The text in the browser address bar if that has the keyboard focus, else None."""
        try:
            info = UIAElementInfo(IUIA().get_focused_element())
            if not policy.is_address_bar(info, ADDRESS_BAR, _process(win32gui.GetForegroundWindow())):
                return None
            return UIAWrapper(info).iface_value.CurrentValue
        except Exception:
            return None  # cannot tell: it is not the address bar

    def has_focus(self, handle):
        try:
            return bool(handle.element_info.element.CurrentHasKeyboardFocus)
        except Exception:
            return False

    def send_chars(self, text):
        send_keys(policy.escape_keys(text), with_spaces=True, pause=0.01)

    def press(self, keys):
        send_keys(KEYSTROKES[keys])

    def scroll(self, handle, direction):
        handle.iface_scroll.Scroll(*SCROLL[direction])

    def focus_app(self, name):
        wanted = name.lower()
        for hwnd, title in _top_windows():
            if wanted in title.lower():
                _front(hwnd)
                return True
        return False

    def find_app(self, name):
        """(name found, how to bring it up, already open?) or None. It only looks: nothing starts until that is called.
        An open window first, else the Start menu, else the app list."""
        tops = [(hwnd, title, _process(hwnd)) for hwnd, title in _top_windows()]  # EnumWindows lists top first
        hit = policy.match_window(tops, name, policy.APP_EXE.get(name.lower(), ()))
        if hit:
            return hit[1], lambda: _front(hit[0]), True
        links = [link for root in ("ProgramData", "APPDATA") if os.environ.get(root)
                 for link in Path(os.environ[root], "Microsoft", "Windows", "Start Menu", "Programs").rglob("*.lnk")]
        apps = []
        def app_names():
            apps.extend(win32com.client.Dispatch("Shell.Application").NameSpace("shell:AppsFolder").Items())
            return [app.Name for app in apps]
        hit = policy.pick_app([link.stem for link in links], app_names, name)
        if not hit:
            return None
        source, i = hit
        if source == 0:
            return links[i].stem, lambda: os.startfile(links[i]), False
        return apps[i].Name, lambda: subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + apps[i].Path]), False

    def window(self, action):
        hwnd = win32gui.GetForegroundWindow()
        if not hwnd or win32gui.GetClassName(hwnd) in DESKTOP_CLASSES:
            return False
        show = {"maximise": win32con.SW_MAXIMIZE, "minimise": win32con.SW_MINIMIZE, "restore": win32con.SW_RESTORE}
        if action in show:
            win32gui.ShowWindow(hwnd, show[action])
            return True
        win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)  # a maximised window cannot be placed
        work = win32api.GetMonitorInfo(win32api.MonitorFromWindow(hwnd, win32con.MONITOR_DEFAULTTONEAREST))["Work"]
        win32gui.SetWindowPos(hwnd, 0, *policy.snap_rect(work, action), win32con.SWP_NOZORDER | win32con.SWP_NOACTIVATE)
        return True

    def rect(self, handle):
        try:
            r = handle.rectangle()
            return [r.left, r.top, r.right, r.bottom]
        except Exception:
            return None  # gone

    def point(self, rect, label):
        if not policy.on_primary(rect, win32api.GetSystemMetrics(0), win32api.GetSystemMetrics(1)):
            return False
        self.draw(("point", rect, label))
        return True

    def clear(self):
        self.draw(("clear",))
