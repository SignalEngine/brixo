"""The rules the laptop enforces. Pure: no Windows or network imports."""
import re
import threading
import time
import unicodedata

BLOCK_WORDS = ("bank", "barclays", "hsbc", "lloyds", "natwest", "santander", "monzo", "starling", "revolut",
               "nationwide", "halifax", "tide", "paypal", "stripe", "wise.com", "transferwise", "coinbase")
FINAL_WORDS = ("send", "submit", "pay", "buy", "purchase", "order", "delete", "remove", "confirm", "post",
               "publish", "transfer", "bin", "trash", "discard", "empty", "checkout", "book", "reply", "accept",
               "unsubscribe")
# More controls that ask, but ONLY for a click on a control whose own name has one. They do not feed the generic-name
# check or MONEY_WORDS, so Cancel on a money page behaves as before. Not "forward": a browser button, a mail draft.
CLICK_ASK_WORDS = ("share", "clear", "empty", "erase", "discard", "trash", "cancel", "deactivate", "disable",
                   "subscribe", "donate", "upgrade", "place bid", "bid", "renew", "uninstall", "wipe", "reset",
                   "post", "repost", "comment", "tweet", "publish", "book", "call")
GENERIC_NAMES = ("yes", "ok", "continue", "proceed")  # a dialog button: the rest of the window says what it does
OTHER_BROWSER_ENDS = ("Mozilla Firefox", "Brave", "Opera", "Vivaldi")  # their address bars are never read
BROWSERS = ("firefox", "brave", "opera", "vivaldi", "chrome", "msedge", "arc")  # any window of these whose address bar was not read
KEYS = ("enter", "tab", "esc", "up", "down", "left", "right", "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z",
        "ctrl+enter", "alt+tab")
READ_COMMANDS = ("snapshot", "screenshot", "point", "clear")
ACTION_COMMANDS = ("click", "type", "key", "scroll", "focus_app", "launch", "window")
WINDOW_ACTIONS = ("snap_left", "snap_right", "maximise", "minimise", "restore")  # no close
# Program names of the apps Brixo can ask for by name (the Hub's LAPTOP_APPS). Only these start without a yes. Store apps under
# ApplicationFrameHost (Calculator, Settings, Photos) are found by their window title instead.
APP_EXE = {"chrome": ("chrome",), "edge": ("msedge",), "word": ("winword",), "excel": ("excel",),
           "powerpoint": ("powerpnt",), "outlook": ("outlook", "olk"), "teams": ("ms-teams", "teams"),
           "file explorer": ("explorer",), "notepad": ("notepad",), "calculator": ("calculatorapp",),
           "settings": ("systemsettings",), "spotify": ("spotify",), "photos": ("photos",)}
# The Start menu name, where it is not the key itself
APP_ALIASES = {"chrome": ("google chrome",), "edge": ("microsoft edge",), "word": ("microsoft word",),
               "excel": ("microsoft excel",), "powerpoint": ("microsoft powerpoint",), "outlook": ("microsoft outlook", "outlook (classic)", "new outlook"),
               "teams": ("microsoft teams",), "photos": ("microsoft photos",)}
APP_NAME = re.compile(r"[A-Za-z0-9 .\-]{1,40}")  # a name to look up: never a path, URL or argument
LABEL_MAX = 40
# Command hosts: words or Enter sent here can run a program, so they take a yes first.
TERMINALS = ("powershell", "powershell_ise", "pwsh", "cmd", "windowsterminal", "openconsole", "conhost", "wsl", "wslhost",
             "bash", "mintty", "python", "py", "regedit", "mmc")
SEARCHES = ("searchhost", "searchapp", "startmenuexperiencehost")
SHELL = ("explorer",) + SEARCHES  # Start menu, Run box, folder windows
# The only programs typed into freely: exact program names. Anything else may be a terminal nobody listed, so it counts like SHELL.
SAFE = ("chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc", "notepad", "wordpad", "winword", "excel", "powerpnt",
        "onenote", "outlook", "olk", "hxoutlook", "soffice", "soffice.bin", "swriter", "scalc", "thunderbird", "slack", "ms-teams",
        "teams", "discord", "whatsapp", "whatsapp.root", "telegram", "signal", "zoom", "spotify", "calculatorapp", "calc", "mspaint",
        "photos", "stickynotes", "microsoft.notes", "acrobat", "acrord32",
        "applicationframehost")  # the frame of a Store app: the program inside it is not read
DIALOG_LEAVES = ("cancel", "close", "no")  # dialog buttons that only back out
FILE_BUTTONS = ("save", "open")
ITEM_TYPES = ("ListItem", "DataItem", "TreeItem", "")  # File Explorer items
TEXT_BOXES = ("Edit", "Document")  # typed into, not pressed: may have no name
# The only programs where Enter is a new line or the next cell, so it needs no question.
EDITORS = ("notepad", "wordpad", "winword", "excel", "powerpnt", "onenote", "soffice", "soffice.bin", "swriter", "scalc")
MAIL = ("outlook", "olk", "hxoutlook")
# Where Enter in a search box is free. No chat programs: a stranger can name a channel or a person "search".
SEARCHERS = BROWSERS + EDITORS + MAIL + ("spotify",)
HOST_TEXT_MAX = 80  # longer, or more than one line, cannot be checked by ear
ARROW = 140  # px from the element's corner to the arrow's tail, each way
TOKEN_SECONDS = 30

_FINAL = re.compile(r"\b(%s)\b" % "|".join(FINAL_WORDS), re.IGNORECASE)
_CLICK_ASK = re.compile(r"\b(%s)\b" % "|".join(FINAL_WORDS + CLICK_ASK_WORDS), re.IGNORECASE)
_SPEAKABLE = re.compile(r"(?:[A-Za-z0-9]| (?! ))*")  # no IGNORECASE: it would let in the Kelvin sign
# A page could lead him to start a download: these clicks always ask.
_STARTS = re.compile(r"\b(run|install|open file|keep|allow|enable content|enable editing)\b"
                     r"|\.(exe|msi|bat|cmd|ps1|vbs|js|lnk|scr|hta|reg|jar|msix|appx|msixbundle|docm|xlsm|pptm|iso|img|vhd|vhdx"
                     r"|pif|cpl|jse|wsf|url|msc|py|pyw|xll|xlam|chm|appinstaller|application|appref-ms|settingcontent-ms"
                     r"|vbe|jnlp|wsh|psm1|inf|sct|gadget|dll|msp|dotm|xltm|diagcab|rdp|library-ms|search-ms|ppam|potm|xla|accde|mde|vsto|oxt|crx)(?![^\W\d_])",
                     re.IGNORECASE)  # anywhere in the name: "setup.exe Done"
_COM = re.compile(r"\.com(?![^\W\d_])", re.IGNORECASE)  # also a web address, so a link in a browser or Outlook is free
_BROWSER_ADDS = re.compile(r"\b(add to chrome|add to firefox|add extension|load unpacked)\b|^get$", re.IGNORECASE)
_SEARCH_BOX = re.compile(r"(?!.*\baddress\b)(search|find)\b", re.IGNORECASE)  # used with match: the name starts with it
_BAR_NAME = re.compile(r"\b(address|url|search)\b", re.IGNORECASE)
_BROWSER_STARTS = re.compile(r"\b(launch|open)\b", re.IGNORECASE)  # in a browser only: elsewhere every "Open" would ask
# The start of a word only: "tide" is in "tidebank", not in "Riptide". "Banksy" counts too: that fails closed.
_BLOCK = tuple((word, re.compile(r"\b%s" % re.escape(word))) for word in BLOCK_WORDS)
# A click on a money page fails closed on these as well: giving up early on "Continue" is fine, pressing the real button is not.
MONEY_WORDS = FINAL_WORDS + ("payment", "payer", "authorise", "authorize", "approve", "withdraw", "move money", "continue", "proceed",
                             "next", "review", "place order", "complete", "finish", "done",
                             # generic yes-buttons: their effect comes from the dialog around them (review P1)
                             "yes", "ok", "okay", "sure", "allow", "agree", "verify")
_MONEY = re.compile(r"\b(%s)\b" % "|".join(map(re.escape, MONEY_WORDS)), re.IGNORECASE)
FRAME_BANDS = ((6, 1.0), (8, 0.55), (10, 0.25))  # (px, alpha), from the screen edge inward: the glow while a job runs


def frame_rects(w, h):
    """(x, y, width, height, alpha) for the four edge strips of each band. No two overlap."""
    rects, d = [], 0
    for t, alpha in FRAME_BANDS:
        side = h - 2 * (d + t)  # the sides sit between this band's top and bottom
        rects += [(d, d, w - 2 * d, t, alpha), (d, h - d - t, w - 2 * d, t, alpha),
                  (d, d + t, t, side, alpha), (w - d - t, d + t, t, side, alpha)]
        d += t
    return rects


def on_screen(iconic, cloaked, rect):
    """False for a window he cannot see: minimized, cloaked by Windows, or with no size."""
    left, top, right, bottom = rect
    return not iconic and not cloaked and right != left and bottom != top


def is_blocked(windows):
    """The first block word found in any window title or browser URL."""
    for w in windows:
        url = norm(w.get("url") or "").lower()
        text = f"{norm(w.get('title') or '')} {url}".lower()
        for word, whole in _BLOCK:
            if whole.search(text):
                return word
        if "bank" in url:  # host names glue words: internetbanking.tsb, metrobankonline (review r3)
            return "bank"
    return None


def money_windows(windows):
    """Every money page on screen and why. A page that could not be identified counts too: fail closed."""
    found = []
    for w in windows:
        word = is_blocked([w]) or ("unknown page" if w.get("url_unread") else None)
        if word:
            found.append({"window": w.get("title") or "(no title)", "process": w.get("process") or "", "word": word})
    return found


def money_final(windows, title, hwnd):
    """The money page an action would land on, or None. A final step there is refused: no yes unlocks it."""
    target = [w for w in windows if (hwnd and w.get("hwnd") == hwnd) or (w.get("title") or "") == title]
    found = money_windows(target + [{"title": title}])  # its own title counts even when it is not in the list
    return found[0] if found else None


def unreadable_browser(title, process):
    """A browser window whose address was not read (other browsers, Chrome/Edge apps and popups), so the page is unknown."""
    return title.endswith(OTHER_BROWSER_ENDS) or process.lower().removesuffix(".exe") in BROWSERS


def is_browser(process):
    return process.lower().removesuffix(".exe") in BROWSERS


def is_address_bar(el, bar_name, process, unsure=False):
    """The browser's own address bar: an Edit with its name, in a browser, with no Document above it (web content
    lives under a Document, so a page field with the same name does not count). A failed read is `unsure`."""
    try:
        if el.control_type != "Edit" or el.name != bar_name or not is_browser(process):
            return False
        node = el.parent
        while node is not None:
            if node.control_type == "Document":
                return False
            node = node.parent
        return True
    except Exception:
        return unsure


def could_be_address_bar(control_type, name):
    """For a browser whose address bar was not read: could this box be it?"""
    return control_type == "Edit" and (not norm(name) or _find(_BAR_NAME, name) is not None)


def opens_site(text):
    """Enter on this address-bar text, with a money page in front, only opens a site or searches (review fix2 P1).
    An allow list of two plain shapes, judged on the raw text: a bare host ("tide.co", "https://www.paypal.com/")
    or plain words (a search). Anything else is refused: any other scheme or colon trick, a path, query, %-escape,
    backslash, tab or newline. Fails closed: empty or unreadable text is False."""
    t = (text or "").strip().lower()
    return bool(re.fullmatch(r"[a-z0-9 ]+|(?:https?://)?[a-z0-9.-]+/?", t))


def url_unread(chrome_style, title, process, url):
    """True when a window may be a browser page we could not identify. Fails closed: a Chrome-style window
    (Chrome, Edge, or an Electron app) with no address read counts as unknown unless its process is a known
    non-browser; a window whose process can't be read counts as unknown when it is Chrome-style."""
    if url:
        return False
    if unreadable_browser(title, process):
        return True
    return chrome_style and (title.endswith(("Google Chrome", "Edge")) or not process)


def norm(name):
    """A control's name as it reads: look-alike forms folded, invisible characters gone, one space between words."""
    text = unicodedata.normalize("NFKC", name or "")
    return " ".join("".join(c for c in text if unicodedata.category(c) != "Cf").split())


def unreadable(name):
    """No name, or a letter outside the Latin script: nobody can tell by ear what the control says."""
    name = norm(name)
    return not any(c.isalnum() for c in name) or any(c.isalpha() and not unicodedata.name(c, "").startswith("LATIN") for c in name)


def folder_item(process, control_type, dialog=False):
    """A file or folder in a File Explorer window, where one click can open it. A program or a type Windows will not
    name counts too. So does a file in a dialog: a press can open or upload it without the Open button."""
    if dialog and control_type in ("ListItem", "DataItem"):
        return True
    return (process or "").lower().removesuffix(".exe") in ("explorer", "") and control_type in ITEM_TYPES


def _find(regex, name):
    """A word list matched on the name as it is and with its accents removed: "Sénd" reads as "Send"."""
    n = norm(name)
    plain = "".join(c for c in unicodedata.normalize("NFKD", n) if unicodedata.category(c) != "Mn")
    return regex.search(n) or regex.search(plain)


def final_word(name):
    m = _find(_FINAL, name)
    return m.group(1).lower() if m else None


def click_ask_word(name):
    """The word that makes a CLICK on this control ask: a final word or a click-only one."""
    m = _find(_CLICK_ASK, name)
    return m.group(1).lower() if m else None


def money_word(name):
    """A click a money page refuses: a money/yes word, or no name at all (an icon could be Send)."""
    return not any(c.isalnum() for c in norm(name)) or bool(_find(_MONEY, name))


def host_kind(process, window="", control="", dialog=False):
    """"terminal", "shell" or None. None only for a program on SAFE: every other one, named or not, is treated like the shell,
    and so is a developer tools (window or console box) or Visual Basic (Office macro editor) window."""
    name = (process or "").lower().removesuffix(".exe")
    if name in TERMINALS:
        return "terminal"
    if name not in TERMINALS and (dialog or "file name" in norm(control).lower()):
        return "shell"  # a path or an ending typed there names a program
    tools = norm(window).startswith(("DevTools", "Developer Tools", "Browser Console", "Microsoft Visual Basic")) or norm(control).lower() == "console prompt"
    return None if name in SAFE and not tools else "shell"


def host_key_asks(kind, keys):
    return kind == "terminal" or (kind == "shell" and keys in ("enter", "ctrl+enter"))


def speaks_file(name):
    """A question about this control in a dialog says the file name: it saves or opens that file."""
    name = norm(name).lower()
    return name in FILE_BUTTONS or "file name" in name


def host_click_asks(kind, window, control_type, process="", dialog=False, name=""):
    if dialog and control_type in ("Button", "SplitButton") and norm(name).lower() not in DIALOG_LEAVES:
        return True
    if (process or "").lower().removesuffix(".exe") in SEARCHES and control_type in ITEM_TYPES + ("Button",):
        return True
    return kind == "terminal" or (kind == "shell" and window == "Run" and control_type in ("Button", "SplitButton"))


def speakable(text):
    """A voice can read it out exactly: letters, digits and single spaces, and not too long to listen to."""
    return len(text) <= HOST_TEXT_MAX and _SPEAKABLE.fullmatch(text) is not None


def starts_word(name, browser=False, money=False):
    """The part of a control's name that says a click on it could start a program. browser: the click is in a browser.
    money: on a money page "open" and "launch" do not count, so they do not stop the job there."""
    m = _find(_STARTS, name) or (browser and (_find(_BROWSER_ADDS, name) or (not money and _find(_BROWSER_STARTS, name))))
    return m.group().strip().lower() if m else None


def com_file(name, control_type, process):
    """".com" in a name asks, unless a browser or Outlook shows it as a link."""
    program = (process or "").lower().removesuffix(".exe")
    if control_type == "Hyperlink" and program in BROWSERS + MAIL:
        return None
    return ".com" if _find(_COM, name) else None


def is_english(langid):
    return langid & 0x3FF == 0x09  # the primary language of a Windows language id


def is_script(text):
    """Does this run as code if a browser's address bar gets it? Spaces and control characters do not hide it."""
    bare = "".join(c for c in norm(text) if unicodedata.category(c)[0] not in "CZ")
    return bare.casefold().startswith(("javascript:", "data:", "vbscript:"))


def button_word(name, browser=False, click_words=True, money=False):
    """The word in a control's own name that makes pressing it ask."""
    return starts_word(name, browser, money) or (click_ask_word(name) if click_words else final_word(name))


def generic_asks(name, names):
    """A Yes or OK button asks when the window names something final. names() is only read for such a button."""
    return norm(name).lower() in GENERIC_NAMES and any(final_word(n) or starts_word(n) for n in names())


def enter_marks(process, keys, focus, dialog, address_bar):
    """Enter asks unless it is known to be harmless: the reply marks of the question, or None for no question.
    Free: plain Enter in the address bar, in a search box of a listed program, in an editor's text. Never ctrl+enter.
    focus None = Windows will not say what has the keyboard."""
    program = (process or "").lower().removesuffix(".exe")
    if keys == "enter":
        if address_bar:
            return None
        if focus and not dialog:
            kind = focus["type"]
            if kind in ("Edit", "ComboBox") and program in SEARCHERS and _SEARCH_BOX.match(norm(focus["name"])):
                return None
            if kind in TEXT_BOXES and program in EDITORS and "macro" not in norm(focus["name"]).lower():
                return None
    if focus is None:
        return {"unnamed": True}
    if focus["type"] in TEXT_BOXES + ("Pane",) or (focus["type"] == "ComboBox" and not norm(focus["name"])):
        return {}
    if unreadable(focus["name"]):
        return {"unnamed": True}
    if folder_item(process, focus["type"]):
        return {"folder": True}
    return {}


def allowed(cmd, actions_on, stopped):
    if cmd not in READ_COMMANDS + ACTION_COMMANDS:
        return "unknown_command"
    if stopped:
        return "stopped"
    if cmd in ACTION_COMMANDS and not actions_on:
        return "actions_off"
    return None


def best_name(names, wanted):
    """Index of the app called `wanted`: the exact name, else the shortest one containing it."""
    wanted = wanted.lower()
    hits = [(n.lower() != wanted, len(n), i) for i, n in enumerate(names) if wanted in n.lower()]
    return min(hits)[2] if hits else None


def exact_name(names, wanted):
    """Index of the name that is `wanted` or one of its aliases, ignoring case. No partial matches."""
    lower = [n.lower() for n in names]
    return next((lower.index(n) for n in (wanted.lower(), *APP_ALIASES.get(wanted.lower(), ())) if n in lower), None)


def is_listed(wanted, found):
    """A listed app, found under its own name: it starts with no yes. WordPad for Word does not."""
    return wanted.lower() in APP_EXE and exact_name([found], wanted) is not None


def pick_app(links, apps, wanted):
    """(0 = Start menu shortcut or 1 = app list, index) or None. Exact names in both come before any partial one.
    apps() is only read when no shortcut has the exact name."""
    i = exact_name(links, wanted)
    if i is not None:
        return 0, i
    names = apps()
    i = exact_name(names, wanted)
    if i is not None:
        return 1, i
    return next(((source, i) for source, found in enumerate((links, names))
                 if (i := best_name(found, wanted)) is not None), None)


def match_window(tops, name, exes):
    """The open window for an app: by program name, else by title. `tops` is (handle, title, process), top first."""
    tops = [t for t in tops if t[1] and t[1] != "Program Manager"]  # Program Manager is the desktop, not File Explorer
    hit = next((t for t in tops if t[2].lower().removesuffix(".exe") in exes), None) or next(
        (t for t in tops if name.lower() in t[1].lower()), None)
    return hit and hit[:2]


def snap_rect(work, action):
    """(x, y, width, height): the left or right half of a monitor's work area (left, top, right, bottom)."""
    left, top, right, bottom = work
    half = (right - left) // 2
    return (left if action == "snap_left" else right - half, top, half, bottom - top)


def on_primary(rect, w, h):
    return 0 <= (rect[0] + rect[2]) / 2 < w and 0 <= (rect[1] + rect[3]) / 2 < h


def arrow(rect, w, h):
    """(tail, head): up-left of the element's top-left corner, flipped on any side that would leave the screen."""
    x, y = min(max(rect[0], 0), w), min(max(rect[1], 0), h)
    return (x - ARROW if x >= ARROW else x + ARROW, y - ARROW if y >= ARROW else y + ARROW), (x, y)


def escape_keys(text):
    """Make text literal for pywinauto send_keys, where ~ is Enter and + ^ % are modifiers."""
    return re.sub(r"([+^%~(){}\[\]])", r"{\1}", text)


class Tokens:
    """Confirm tokens the Hub made: bound to one job, element and window, one use, 30 s from first receipt."""

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._seen = {}  # nonce -> [element, window, job, received_at, used]

    def receive(self, token, job):
        if isinstance(token, dict) and all(isinstance(token.get(k), str) for k in ("nonce", "element", "window")):
            self._seen.setdefault(token["nonce"], [token["element"], token["window"], job, self._clock(), False])

    def consume(self, token, element, window, job):
        nonce = token.get("nonce") if isinstance(token, dict) else None
        entry = self._seen.get(nonce) if isinstance(nonce, str) else None
        if not job or not entry or entry[4] or entry[:3] != [element, window, job] or self._clock() - entry[3] > TOKEN_SECONDS:
            return False
        entry[4] = True
        return True


LOG_LOCK = threading.Lock()  # the link thread and the replies both write


def append_capped(path, line, cap=1024 * 1024):
    """Add a line to a log. At the cap the file becomes <name>.1, replacing the older one."""
    try:
        with LOG_LOCK:
            if path.exists() and path.stat().st_size + len(line) > cap:
                path.replace(path.with_name(path.name + ".1"))
            with path.open("a", encoding="utf-8") as f:
                f.write(line)
    except OSError:
        pass  # a log problem never stops a reply or the link
