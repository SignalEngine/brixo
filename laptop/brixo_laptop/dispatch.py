"""One command in, one reply out. Every rule is checked here; `win` is passed in, so this runs anywhere."""
import time

from . import policy

SNAPSHOT_CAP = 300
TYPE_CONTROLS = ("Edit", "Document", "ComboBox")
CHUNK = 20  # keystroke fallback: a stop is honoured between chunks
SCROLL_DIRS = ("up", "down", "left", "right")


def _expanded(state):
    """Open (True) or closed (False) from a state string; None = no readable menu, so no menu is pressed."""
    part = next((p for p in (state or "").split("+") if p.startswith("expand:")), None)
    return None if part in (None, "expand:unknown") else part == "expand:1"


class Refused(Exception):
    def __init__(self, code, **extra):
        super().__init__(code)
        self.code = code
        self.extra = extra


def _number(value):
    return isinstance(value, int) and not isinstance(value, bool)


class Dispatcher:
    def __init__(self, win, config, log, on_job, clock=time.monotonic):
        self.win = win
        self.config = config  # () -> {"actions_on": bool}
        self.log = log  # (dict) -> None
        self.on_job = on_job  # (bool) -> None: banner on or off
        self.tokens = policy.Tokens(clock)
        self.stopped = True  # only a job_start allows anything
        self.job = None  # the Hub's id for the running job; confirm tokens belong to it
        self.elements = []  # handles from the last snapshot; element n is elements[n - 1]
        self.hosted = {}  # (element, window) asked about a command host -> the (hwnd, process) it was asked about
        self.keyed = {}  # (element, window) asked about Enter -> the control that had the keyboard

    def stop(self):
        self.stopped = True

    def link_lost(self):
        """No job_end can arrive any more, so the job ends here."""
        self.stop()
        self.job = None

    def handle(self, msg):
        started = time.monotonic()
        ident, cmd, args = msg.get("id"), msg.get("cmd"), msg.get("args")
        args = {} if args is None else args
        self.tokens.receive(msg.get("token"), self.job)
        entry = {"cmd": cmd if isinstance(cmd, str) else "?"}
        try:
            result = self._run(cmd, args, msg.get("token"), msg.get("deadline"), entry)
            reply = {"id": ident, "ok": True, "result": result}
        except Refused as r:
            reply = {"id": ident, "ok": False, "error": r.code, **r.extra}
        except Exception as e:  # anything unexpected, including a failed block check, does nothing more
            entry["exception"] = type(e).__name__
            reply = {"id": ident, "ok": False, "error": "failed"}
        if "money" in entry:
            reply["money"] = entry["money"]  # the Hub ignores this list; our own log below keeps it
        entry["code"] = "ok" if reply["ok"] else reply["error"]
        entry["ms"] = int((time.monotonic() - started) * 1000)
        self.log(entry)
        return reply

    def _run(self, cmd, args, token, deadline, entry):
        if not isinstance(cmd, str) or not isinstance(args, dict):
            raise Refused("bad_request")
        # The Hub has given up on a command past its deadline (ms epoch). job_end is exempt: it only stops things.
        if cmd != "job_end" and not (isinstance(deadline, (int, float)) and not isinstance(deadline, bool)
                                     and time.time() * 1000 <= deadline):
            raise Refused("late")
        self._deadline = deadline
        if cmd in ("job_start", "job_end"):
            if cmd == "job_start":
                if self.job:
                    raise Refused("busy")
                job = args.get("job")
                if not isinstance(job, str) or not job:
                    raise Refused("bad_request")
                self.job, self.stopped = job, False
            else:
                self.job, self.stopped = None, True
            self.elements, self.hosted, self.keyed = [], {}, {}
            if cmd == "job_start":  # the last job's drawing stays until the next job, so he can still see it after the answer
                self.win.clear()
            self.on_job(cmd == "job_start")
            return {"guards": ["state"]} if cmd == "job_start" else {}  # this program checks a click's want: the Hub replays recipes only then
        error = policy.allowed(cmd, bool(self.config().get("actions_on")), self.stopped)
        if error:
            raise Refused(error)
        if cmd not in ("snapshot", "screenshot", "point") and not self.win.english():
            raise Refused("not_english")  # only looking works
        windows = self.win.windows()
        if any(w.get("url_unread") for w in windows):
            entry["url_unread"] = True
        money = policy.money_windows(windows)
        if money:
            entry["money"] = money
        return getattr(self, "_" + cmd)(args, token, entry, windows)

    def _go(self):
        """Last check before touching the screen: the stop key may have been pressed while we were reading."""
        if self.stopped:
            raise Refused("stopped")

    def _confirm(self, token, element, window, hwnd=None, **extra):
        """The yes is bound to the window it was asked in: same text in another window (same title) asks again."""
        asked = getattr(self, "_asked", {})
        if (element, window) in asked and asked[(element, window)] != hwnd:
            self._asked = {**asked, (element, window): hwnd}  # asked again, now about this window
            raise Refused("needs_confirm", element=element, window=window, **extra)
        if not self.tokens.consume(token, element, window, self.job):
            self._asked = {**asked, (element, window): hwnd}
            raise Refused("needs_confirm", element=element, window=window, **extra)
        asked.pop((element, window), None)

    def _ask(self, token, windows, element, window, hwnd, word=None, **extra):
        """A final step: refused outright on a money page (the token is not even read), else it needs a yes.
        word is set ONLY for a click on a control whose own name holds the final word: a key or typing never carries one."""
        page = self._money(windows, window, hwnd)
        if page:
            raise Refused("money_final", **page)
        # process + word + browser let the Hub match a saved "allow" rule. Process is the program file name; "" when Windows will not say.
        process = next((w.get("process") or "" for w in windows if hwnd and w.get("hwnd") == hwnd), "")
        self._confirm(token, element, window, hwnd, process=process, word=word, browser=policy.unreadable_browser(window, process), **extra)

    @staticmethod
    def _where(windows, window, hwnd):
        """Where an action ran, read at the moment it ran: the Hub records this, not an earlier look (R10-1). process "" when Windows will not say."""
        return {"process": next((w.get("process") or "" for w in windows if hwnd and w.get("hwnd") == hwnd), ""), "window": window or ""}

    def _host_yes(self, token):
        """Is this command the resend of one we asked about for a command host? Then the front must not have changed."""
        return isinstance(token, dict) and (token.get("element"), token.get("window")) in self.hosted

    def _ask_host(self, token, windows, element, window, hwnd, **extra):
        """The yes is bound to the window handle and program it was asked about: a change in either asks again."""
        where = self._where(windows, window, hwnd)
        state, key = (hwnd, where["process"]), (element, where["window"])
        if self.hosted.get(key) != state or not self.tokens.consume(token, *key, self.job):
            self.hosted[key] = state
            raise Refused("needs_confirm", element=element, window=where["window"], process=where["process"],
                          word=None, browser=False, host=True, **extra)  # word None: never an "allow" rule
        del self.hosted[key]

    def _guard(self, token, info, windows, click=False, process=""):
        """A final-looking control, or a generic one in a window that names something final, needs a yes.
        Only a click on a control whose OWN name holds the final word sends that word (typing into "Send message" does not)."""
        name = info["name"]
        # click_ask_word's extra words (Cancel, Clear...) are for ordinary windows only: on a money page the origin rule stays (Cancel is not refused there)
        money = click and self._money(windows, info["window"], info.get("hwnd"))
        backs_out = bool(info.get("dialog")) and policy.norm(name).lower() in policy.DIALOG_LEAVES
        if click:
            word = policy.button_word(name, policy.is_browser(process), not (money or backs_out), bool(money)) \
                or policy.com_file(name, info["type"], process)
        else:
            word = policy.final_word(name)
        if word or policy.generic_asks(name, self.win.names):
            self._ask(token, windows, name, info["window"], info.get("hwnd"), word=word if click else None)

    def _element(self, args, entry):
        """The element as it is NOW: a button may have been renamed since the snapshot."""
        n = args.get("el")
        if not _number(n):
            raise Refused("bad_request")
        if not 1 <= n <= len(self.elements):
            raise Refused("not_found")
        handle = self.elements[n - 1]
        info = self.win.info(handle)
        if not info:
            raise Refused("stale")
        entry["element"] = info["name"]
        return handle, info

    def _snapshot(self, args, token, entry, windows):
        title, items = self.win.snapshot(SNAPSHOT_CAP)
        self._go()
        items = items[:SNAPSHOT_CAP]
        self.elements = [i["handle"] for i in items]
        hwnd = self.win.foreground_hwnd()  # the program in front: the Hub binds a saved routine's rule to it ("" when Windows will not say)
        return {
            "window": title,
            "process": next((w.get("process") or "" for w in windows if hwnd and w.get("hwnd") == hwnd), ""),
            "windows": [w.get("title") or "" for w in windows],
            "elements": [
                {"el": n, "name": i["name"], "type": i["type"], "rect": i["rect"], "password": i["password"]}
                for n, i in enumerate(items, 1)
            ],
        }

    def _screenshot(self, args, token, entry, windows):
        monitor = args.get("monitor")
        if monitor is not None and not (_number(monitor) and monitor >= 1):
            raise Refused("bad_request")
        image = self.win.screenshot(monitor)
        self._go()
        return {"image": image, "mime": "image/jpeg"}

    def _money(self, windows, title, hwnd):
        """money_final for this window and, for a dialog, for the window that owns it."""
        for _ in range(8):  # a dialog can belong to another dialog: go up to the window under them all
            page = policy.money_final(windows, title, hwnd)
            if page or not (hwnd and self.win.dialog(hwnd)):
                return page
            owner = self.win.owner(hwnd)
            if not owner:
                break
            title, hwnd = owner
        return next(iter(policy.money_windows(windows)), None)  # nobody owns it: any money page open counts

    def _dialog_marks(self, dialog, hwnd, name):
        """For a question in a dialog: the Hub keeps the dialog's title, and a Save or Open says the file name."""
        if not dialog:
            return {}
        file = self.win.file_name(hwnd) if policy.speaks_file(name) else ""
        return {"dialog": True, **({"file": file} if file else {})}

    def _paste_check(self, kind):
        """A paste, by key or by a Paste button: nobody hears what it carries."""
        if self.win.focused_is_password():
            raise Refused("password_field")
        if kind:
            raise Refused("not_speakable")

    def _click(self, args, token, entry, windows):
        handle, info = self._element(args, entry)
        page = self._money(windows, info["window"], info.get("hwnd"))
        if page and policy.money_word(info["name"]):
            raise Refused("money_final", **page)
        hwnd = info.get("hwnd")
        process = self._where(windows, info["window"], hwnd)["process"]
        dialog = bool(info.get("dialog"))
        kind = policy.host_kind(process, info["window"], dialog=dialog)
        unnamed = info["type"] not in policy.TEXT_BOXES and policy.unreadable(info["name"])
        marks = {"unnamed": True} if unnamed else {}
        if policy.norm(info["name"]).lower().startswith("paste"):
            self._paste_check(kind)
        if self._host_yes(token) or policy.host_click_asks(kind, info["window"], info["type"], process, dialog, info["name"]):
            if page:
                raise Refused("money_final", **page)
            marks.update(self._dialog_marks(dialog, hwnd, info["name"]))
            self._ask_host(token, windows, info["name"], info["window"], hwnd, **marks)
        elif unnamed or policy.folder_item(process, info["type"], dialog):  # word None: never an "allow" rule
            self._ask(token, windows, info["name"], info["window"], hwnd, **(marks or {"folder": True}))
        else:
            self._guard(token, info, windows, click=True, process=process)
        self._go()
        where = self._where(windows, info["window"], info.get("hwnd"))
        checked = (info["name"], info["window"], info.get("hwnd"))

        def go():
            """Right before the press: still the button and window the guard checked, then (after that read) not stopped and not late."""
            now_state = self.win.state(handle)  # read again before the press (and before the name check, so no read follows that check)
            if now_state != state:
                raise Refused("state_changed", state=now_state)
            now = self.win.info(handle) or {}
            if (now.get("name"), now.get("window"), now.get("hwnd")) != checked:
                raise Refused("stale")
            self._go()
            if not (isinstance(self._deadline, (int, float)) and time.time() * 1000 <= self._deadline):
                raise Refused("late")
        state = self.win.state(handle)  # a switch or expander: a second press undoes the first
        if "want" in args and args["want"] != state:  # null = it was a plain button when saved: still must be one
            raise Refused("state_changed", state=state)  # a recipe replays a press only from the state it was saved in; nothing pressed
        where["flips"] = state is not None
        where["state"] = state
        via = self.win.invoke(handle, go, mouse=not page, expanded=_expanded(state))  # never the real mouse on a money page; open or close from the state go() approved
        if via == "menu_not_pressed":
            raise Refused("menu_not_pressed")
        if not via:
            raise Refused("failed")
        entry["via"] = via if isinstance(via, str) else "invoke"  # which way pressed it: our log only
        if entry["via"] in ("default", "mouse"):
            where["flips"] = True  # an app-defined action or a mouse click: it may toggle with no state to show, so never a recipe
        return where

    def _type(self, args, token, entry, windows):
        text = args.get("text")
        if not isinstance(text, str):
            raise Refused("bad_request")
        entry["text_len"] = len(text)
        handle, info = self._element(args, entry)
        if info["password"]:
            raise Refused("password_field")
        if info["type"] not in TYPE_CONTROLS:
            raise Refused("bad_request")
        hwnd = info.get("hwnd")
        process = self._where(windows, info["window"], hwnd)["process"]
        if (policy.is_browser(process) or policy.unreadable_browser(info["window"], process)) and policy.is_script(text) \
                and self._could_be_address_bar(handle, info, windows, process):
            raise Refused("not_speakable")
        kind = policy.host_kind(process, info["window"], info["name"], bool(info.get("dialog")))
        if kind and not policy.speakable(text):
            raise Refused("not_speakable")
        if kind or self._host_yes(token):
            self._ask_host(token, windows, info["name"], info["window"], hwnd, **self._dialog_marks(info.get("dialog"), hwnd, ""))
        elif not self._money(windows, info["window"], hwnd):  # filling in a money page is fine: no final step is typed
            self._guard(token, info, windows)
        self._go()
        where = self._where(windows, info["window"], info.get("hwnd"))
        if self.win.set_text(handle, text):
            return where
        if any(c in text for c in "\r\n\t"):  # as keystrokes these press Enter or move to another control
            raise Refused("bad_request")
        if not self.win.focus(handle):
            raise Refused("failed")
        for i in range(0, len(text), CHUNK):
            self._go()
            if not self.win.has_focus(handle):
                raise Refused("failed")
            self.win.send_chars(text[i:i + CHUNK])
        return where

    def _could_be_address_bar(self, handle, info, windows, process):
        """Only the address bar runs a script. Where this window's address was read, ask which control that is."""
        if any(w.get("url") for w in windows if w.get("hwnd") == info.get("hwnd")):
            return self.win.is_address_bar(handle, process)
        return policy.could_be_address_bar(info["type"], info["name"])

    def _key(self, args, token, entry, windows):
        keys = args.get("keys")
        if keys not in policy.KEYS:
            raise Refused("bad_request")
        hwnd = self.win.foreground_hwnd()
        program = self.win.process(hwnd)
        front = self._where(windows, self.win.foreground(), hwnd)
        enters = keys in ("enter", "ctrl+enter")
        loads = False
        if enters:
            page = self._money(windows, self.win.foreground(), hwnd)
            # plain Enter in the address bar only loads a site (the owner, 1 Dec): opening a money site is fine
            loads = bool(page) and keys == "enter" and policy.opens_site(self.win.focused_address())
            if page and not loads:  # Enter can submit any form, whatever is on show
                raise Refused("money_final", **page)
            if (policy.is_browser(front["process"]) or policy.unreadable_browser(front["window"], front["process"])) \
                    and policy.is_script(self.win.focused_address() or ""):
                raise Refused("not_speakable")
        focus = self.win.focused_element()
        ident = focus and focus["id"]
        dialog = self.win.dialog(hwnd)
        kind = policy.host_kind(front["process"], front["window"], (focus or {}).get("name", ""), dialog)
        if keys == "ctrl+v":
            self._paste_check(kind)
        host = self._host_yes(token) or policy.host_key_asks(kind, keys)
        marks = policy.enter_marks(front["process"], keys, focus, dialog, self.win.focused_address() is not None) if enters else None
        asked = host or marks is not None
        element = (focus["name"] if focus else "") if enters else keys  # only what has the keyboard is ever named
        window = self.win.foreground() or ""
        # the yes was for one control: it never presses another
        said = isinstance(token, dict) and (token.get("element"), token.get("window"))
        if said in self.keyed and self.keyed.pop(said) != ident:
            raise Refused("stale")
        if asked:
            if enters:
                entry["element"] = element
            extra = dict(marks or {})
            if enters and focus:
                extra["control"] = focus["type"]
            if host:
                extra.update(self._dialog_marks(dialog, hwnd, element if enters else ""))
            try:
                (self._ask_host if host else self._ask)(token, windows, element, window, hwnd, **extra)
            except Refused as e:
                if e.code == "needs_confirm":
                    self.keyed[(element, window)] = ident
                raise
        self._go()
        where = self._where(windows, self.win.foreground(), hwnd)
        self._same_front(hwnd, program)  # the last look before the press
        now = self.win.focused_element()
        if (asked or enters or keys == "ctrl+v") and (now or {}).get("id") != ident:  # it would land on another control
            raise Refused("stale")
        self.win.press(keys)
        return where

    def _same_front(self, hwnd, program):
        if self.win.foreground_hwnd() != hwnd or self.win.process(hwnd) != program:
            raise Refused("stale")

    def _scroll(self, args, token, entry, windows):
        if args.get("dir") not in SCROLL_DIRS:
            raise Refused("bad_request")
        handle, info = self._element(args, entry)
        self._go()
        where = self._where(windows, info["window"], info.get("hwnd"))
        self.win.scroll(handle, args["dir"])
        return where

    def _focus_app(self, args, token, entry, windows):
        name = args.get("name")
        if not isinstance(name, str) or not name.strip():
            raise Refused("bad_request")
        self._go()
        if not self.win.focus_app(name.strip()):
            raise Refused("not_found")
        return {}

    def _launch(self, args, token, entry, windows):
        name = args.get("name")
        if not isinstance(name, str) or not policy.APP_NAME.fullmatch(name) or not name.strip():
            raise Refused("bad_request")
        name = name.strip()
        hit = self.win.find_app(name)
        if not hit:
            raise Refused("not_found")
        found, start, running = hit
        if not running and not policy.is_listed(name, found):  # only the listed apps start without a yes
            self._confirm(token, found, "Start menu")
        self._go()  # after the lookup: the stop key may have been pressed while it ran
        start()
        return {"focused" if running else "opened": found}

    def _window(self, args, token, entry, windows):
        action = args.get("action")
        if action not in policy.WINDOW_ACTIONS:
            raise Refused("bad_request")
        self._go()
        where = self._where(windows, self.win.foreground(), self.win.foreground_hwnd())  # the window it moves (the one in front): the Hub records this, not an earlier look
        if not self.win.window(action):
            raise Refused("not_found")
        return where

    def _point(self, args, token, entry, windows):
        label = args.get("label")
        if not isinstance(label, str) or len(label) > policy.LABEL_MAX or not label.isprintable():
            raise Refused("bad_request")
        handle, _ = self._element(args, entry)
        rect = self.win.rect(handle)
        if not rect:
            raise Refused("stale")
        self._go()
        return {"drawn": bool(self.win.point(rect, label))}

    def _clear(self, args, token, entry, windows):
        self.win.clear()
        return {}
