import pytest

from brixo_laptop import policy


class Clock:
    t = 100.0

    def __call__(self):
        return self.t


def tok(nonce="n1", element="Send", window="Outlook"):
    return {"nonce": nonce, "element": element, "window": window}


# 2: tokens (A5 interface: the Hub makes them, the laptop receives and consumes)
def test_token_good_once_only():
    t = policy.Tokens(Clock())
    t.receive(tok(), "job-A")
    assert t.consume(tok(), "Send", "Outlook", "job-A")
    t.receive(tok(), "job-A")
    assert not t.consume(tok(), "Send", "Outlook", "job-A")


def test_token_bound_to_element_and_window():
    t = policy.Tokens(Clock())
    t.receive(tok(window="Gmail"), "job-A")
    assert not t.consume(tok(window="Gmail"), "Send", "Outlook", "job-A")
    t.receive(tok("n2"), "job-A")
    assert not t.consume(tok("n2"), "Delete", "Outlook", "job-A")


def test_token_expires_30s_after_first_receipt():
    clock = Clock()
    t = policy.Tokens(clock)
    t.receive(tok(), "job-A")
    clock.t += 31
    t.receive(tok(), "job-A")  # a second receipt must not restart the 30 s
    assert not t.consume(tok(), "Send", "Outlook", "job-A")


def test_token_missing_or_malformed():
    t = policy.Tokens(Clock())
    for bad in (None, "x", {}, {"nonce": 5, "element": "Send", "window": "Outlook"}, tok("never-received")):
        assert not t.consume(bad, "Send", "Outlook", "job-A")


def test_token_bound_to_job_and_no_job_means_no():
    t = policy.Tokens(Clock())
    t.receive(tok(), "job-A")
    assert not t.consume(tok(), "Send", "Outlook", "job-B")
    t.receive(tok("n2"), None)
    assert not t.consume(tok("n2"), "Send", "Outlook", None)


# 3: whole word
def test_final_word_whole_word_only():
    assert policy.final_word("Sender details") is None
    assert policy.final_word("Send (Ctrl+Enter)") == "send"
    assert policy.final_word("DELETE") == "delete"
    assert policy.final_word("Resend") is None
    assert policy.final_word("") is None


def test_block_matches_title_or_url():
    assert policy.is_blocked([{"title": "NatWest Online Banking", "url": None}]) in ("bank", "natwest")
    assert policy.is_blocked([{"title": "Home", "url": "https://dashboard.stripe.com/x"}]) == "stripe"
    assert policy.is_blocked([{"title": "Inbox - Outlook", "url": None}]) is None


@pytest.mark.parametrize("title", ["Riptide - Home", "pinstripe shirts"])
def test_r5_a_block_word_in_the_middle_of_a_word_is_not_money(title):
    assert policy.is_blocked([{"title": title, "url": None}]) is None


@pytest.mark.parametrize("title,url,word", [
    ("Tide - Invoices", None, "tide"), ("Checkout", "https://www.paypal.com/checkout", "paypal"),
    ("Checkout", "paypal.com/checkout", "paypal"), ("Home", "https://wise.com/home", "wise.com"),
    # round 3: a block word at the START of a word counts, whatever follows it
    ("Home", "https://www.lloydsbank.com", "lloyds"), ("Home", "https://www.hsbcbank.co.uk", "hsbc"),
    ("Home", "https://tidebank.example", "tide"), ("MonzoBank", None, "monzo"), ("Online Banking", None, "bank"),
    ("Santander1 - Log in", None, "santander"), ("tide_invoices.pdf", None, "tide"),
    ("Home", "https://www.paypalobjects.com", "paypal"), ("Home", "https://transferwise.com/home", "transferwise"),
    # accepted: these fail closed
    ("Banksy prints - Google Chrome", None, "bank"), ("Bank holiday - Calendar", None, "bank"),
])
def test_r5_a_block_word_starting_a_word_in_a_title_or_url_is_money(title, url, word):
    assert policy.is_blocked([{"title": title, "url": url}]) == word


@pytest.mark.parametrize("url", ["https://internetbanking.tsb.co.uk/home", "https://www.metrobankonline.co.uk/",
                                 "https://personal.co-operativebank.co.uk/"])
def test_review_r3_bank_inside_a_web_address_is_money(url):
    """Review r3 P2: 'bank' inside a host name (no block word in the title) was the only cover for these banks."""
    assert policy.is_blocked([{"title": "Accounts overview", "url": url}]) == "bank"


def test_allowed():
    assert policy.allowed("click", False, False) == "actions_off"
    assert policy.allowed("screenshot", False, False) is None
    assert policy.allowed("screenshot", True, True) == "stopped"
    assert policy.allowed("powershell", True, False) == "unknown_command"
    for c in ("launch", "window"):
        assert policy.allowed(c, False, False) == "actions_off"
    assert policy.allowed("point", False, False) is None and policy.allowed("clear", False, False) is None
    for c in ("type", "key", "scroll", "focus_app"):
        assert policy.allowed(c, False, False) == "actions_off"


def test_escape_keys_leaves_no_live_modifier_or_enter():
    # pywinauto send_keys reads ~ as Enter and + ^ % as modifiers: typed text must never press them
    assert policy.escape_keys("a~b+c^d%e{f}(g)") == "a{~}b{+}c{^}d{%}e{{}f{}}{(}g{)}"


def test_url_unread_fails_closed_for_chrome_style_windows():
    u = policy.url_unread
    assert u(True, "Account overview", "", "")              # process unreadable: unknown
    assert u(True, "Account overview", "chrome.exe", "")    # Chrome app / popup
    assert u(True, "Home - Google Chrome", "chrome.exe", "")  # tab, address unread
    assert u(False, "x", "firefox.exe", "")                 # other browser
    assert not u(True, "Home - Google Chrome", "chrome.exe", "https://example.com")
    assert not u(True, "main.py - Visual Studio Code", "Code.exe", "")  # Electron app, no address bar
    assert not u(False, "Inbox - Outlook", "", "")          # not Chrome-style, process unreadable


def test_is_browser():
    assert policy.is_browser("chrome.exe") and policy.is_browser("MSEDGE.EXE") and policy.is_browser("firefox")
    assert not policy.is_browser("Code.exe") and not policy.is_browser("slack.exe") and not policy.is_browser("")


def test_on_screen_skips_only_windows_he_cannot_see():
    on = policy.on_screen
    assert not on(True, False, (0, 0, 800, 600))      # minimized
    assert not on(False, True, (0, 0, 800, 600))      # cloaked: another virtual desktop, suspended app
    assert not on(False, False, (10, 10, 10, 600))    # zero width
    assert not on(False, False, (10, 10, 800, 10))    # zero height
    assert on(False, False, (0, 0, 800, 600))
    assert on(False, False, (-32, -32, -2, -2))       # real size anywhere counts: no title is needed


def test_money_windows_names_each_one_and_why():
    assert policy.money_windows([
        {"title": "Notes", "url": "", "process": "notepad.exe"},
        {"title": "", "url": "", "url_unread": True},
        {"title": "Home", "url": "https://paypal.com", "url_unread": False, "process": "chrome.exe", "hwnd": 3},
    ]) == [{"window": "(no title)", "process": "", "word": "unknown page"},
           {"window": "Home", "process": "chrome.exe", "word": "paypal"}]


def test_money_final_matches_the_target_window_only():
    money = policy.money_windows([{"title": "Home", "url": "https://paypal.com", "process": "chrome.exe", "hwnd": 3}])
    assert policy.money_final([{"title": "Home", "url": "https://paypal.com", "process": "chrome.exe", "hwnd": 3}], "Home", None)["word"] == "paypal"
    assert policy.money_final([{"title": "Home", "url": "https://paypal.com", "hwnd": 3}], "Renamed", 3)["word"] == "paypal"
    assert policy.money_final([{"title": "Home", "url": "https://paypal.com", "hwnd": 3}], "Untitled - Notepad", 4) is None
    assert policy.money_final([], "Tide - Payments", None) == {"window": "Tide - Payments", "process": "", "word": "tide"}  # not in the list: its own title counts
    assert money



def test_the_frame_covers_the_outer_24_px_once_in_three_falling_bands():
    w, h = 120, 90
    painted = {}
    for x, y, rw, rh, alpha in policy.frame_rects(w, h):
        for px in range(x, x + rw):
            for py in range(y, y + rh):
                assert (px, py) not in painted, "bands overlap"
                painted[(px, py)] = alpha
    for px in range(w):
        for py in range(h):
            depth = min(px, py, w - 1 - px, h - 1 - py)
            want = 1.0 if depth < 6 else 0.55 if depth < 14 else 0.25 if depth < 24 else None
            assert painted.get((px, py)) == want, (px, py)
    assert all(0 <= px < w and 0 <= py < h for px, py in painted)
    assert len(policy.frame_rects(w, h)) == 12


def test_r2_more_click_words_so_more_asks():
    for word in ("Share", "Clear history", "Empty", "Erase", "Discard", "Trash", "Cancel", "Disable account", "Deactivate"):
        assert policy.click_ask_word(word) is not None, word


def test_r4_click_only_words_do_not_feed_keys_generic_or_money():
    new = ("share", "clear", "erase", "cancel", "deactivate", "disable")  # added in rounds 2-3; discard/trash/empty were final already
    for word in new:
        assert word in policy.CLICK_ASK_WORDS and word not in policy.FINAL_WORDS
        assert policy.final_word(word.title()) is None
    assert policy.money_word("Cancel") is False  # Cancel on a money page is not refused outright, as on master


def test_the_log_is_capped_and_keeps_one_older_file(tmp_path):
    log = tmp_path / "log.jsonl"
    for n in range(7):
        policy.append_capped(log, f"line{n}\n", cap=13)
    assert log.read_text() == "line6\n"
    assert (tmp_path / "log.jsonl.1").read_text() == "line4\nline5\n"
    assert sorted(p.name for p in tmp_path.iterdir()) == ["log.jsonl", "log.jsonl.1"]


def test_a_log_problem_is_swallowed_and_writers_take_turns(tmp_path):
    policy.append_capped(tmp_path, "a line\n")  # a folder cannot be opened
    policy.append_capped(tmp_path / "no" / "log", "a line\n")
    assert policy.LOG_LOCK.acquire(blocking=False)
    policy.LOG_LOCK.release()
