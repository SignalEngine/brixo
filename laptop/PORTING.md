# Porting computer control to Mac or Linux

Nobody has built or tested this yet. Only Windows 10 and 11 work today.

## What stays the same

- `brixo_laptop/policy.py`: the rules (password boxes, money pages, buttons that need a yes).
- `brixo_laptop/dispatch.py`: one command in, one reply out. It gets the window object passed in.
- All Hub code.

**Never weaken a rule in `policy.py` to make a port pass.** `policy.py` knows programs by their Windows names (`APP_EXE`). A port may add names for its system. It must not remove a check.

## The link

- The program dials out. It opens no port.
- Address: `wss://<hub address>/laptop/link` (`ws://` for an `http` Hub on the same computer).
- Header: `Authorization: Bearer <key>`. The key is `LAPTOP_KEY` on the Hub.
- Every message is one JSON object. Reconnect after a drop, and call `dispatcher.link_lost()`.

A command from the Hub. `deadline` is in milliseconds since 1970. `token` is there only after the owner said yes:

```json
{"id": 7, "cmd": "click", "args": {"el": 3}, "deadline": 1767000000000, "token": {"nonce": "5b0c", "element": "Send", "window": "Mail"}}
```

A reply that worked, and one that did not:

```json
{"id": 7, "ok": true, "result": {"process": "notepad.exe", "window": "Untitled - Notepad", "flips": false, "state": null}}
{"id": 7, "ok": false, "error": "needs_confirm", "element": "Send", "window": "Mail", "process": "olk.exe", "word": "send", "browser": false}
```

(A reply may also carry `"money": [...]`, which the Hub ignores.)

One event goes to the Hub unasked, when the stop key is pressed:

```json
{"event": "stopped"}
```

### Commands

| cmd | args, one example | result when it works |
|---|---|---|
| `job_start` | `{"job": "a1"}` | `{"guards": ["state"]}` |
| `job_end` | `{}` | `{}` |
| `snapshot` | `{}` | `{"window": "Mail", "process": "olk.exe", "windows": ["Mail"], "elements": [{"el": 1, "name": "Send", "type": "Button", "rect": [0, 0, 80, 30], "password": false}]}` |
| `screenshot` | `{"monitor": 1}` or `{}` | `{"image": "<base64>", "mime": "image/jpeg"}` |
| `click` | `{"el": 1}`, a saved routine adds `"want": null` | `{"process": "olk.exe", "window": "Mail", "flips": false, "state": null}` |
| `type` | `{"el": 2, "text": "hello"}` | `{"process": "notepad.exe", "window": "Untitled - Notepad"}` |
| `key` | `{"keys": "enter"}` | `{"process": "notepad.exe", "window": "Untitled - Notepad"}` |
| `scroll` | `{"el": 1, "dir": "down"}` | `{"process": "msedge.exe", "window": "News"}` |
| `focus_app` | `{"name": "notepad"}` | `{}` |
| `launch` | `{"name": "notepad"}` | `{"opened": "Notepad"}` or `{"focused": "Untitled - Notepad"}` |
| `window` | `{"action": "snap_left"}` | `{"process": "notepad.exe", "window": "Untitled - Notepad"}` |
| `point` | `{"el": 1, "label": "here"}` | `{"drawn": true}` |
| `clear` | `{}` | `{}` |

The keys, window actions and scroll directions allowed are the lists in `policy.py` and `dispatch.py`.

### Errors

`bad_request`, `late`, `busy`, `stopped`, `actions_off`, `unknown_command`, `not_found`, `stale`, `failed`, `password_field`, `menu_not_pressed`, `not_english`, `not_speakable` (text for a terminal, Run box, Start menu, folder window or program not on `SAFE` that is not letters, digits and single spaces, or is over 80 characters; also a paste into one of those), `state_changed` (adds `state`), `money_final` (adds `window`, `process`, `word`), `needs_confirm` (adds `element`, `window`, and `process`, `word`, `browser` for a final button; `host: true` when the program in front can run what is typed or is not on the `SAFE` list in `policy.py`; `folder: true` for a click, or Enter, on a file or folder item in a File Explorer window; `unnamed: true` for a click, or Enter, on a control with no name or with letters outside the Latin script, and for Enter when the focused control cannot be read; `control`: the type of the control that has the keyboard, for Enter; `dialog: true`: the question is about a Windows dialog, so the Hub keeps its title; `file`: what the dialog's File name box holds, for Save and Open).

`dispatch.py` makes all of these. A port does not build them.

## The class to replace: `brixo_laptop/win.py`

Write a class with the same methods. A "handle" is whatever your system uses for one control. `hwnd` is a number that names one window.

If a method raises, `dispatch.py` replies `failed` and does nothing more. So raise when you cannot tell, unless the table says otherwise.

| Method | Returns | When it cannot |
|---|---|---|
| `windows()` | list of `{"title", "url", "url_unread", "process", "hwnd"}` for every visible window, minimised ones too. `url_unread` is true for a browser page whose address you could not read | raise |
| `foreground()` | the title of the window in front | raise |
| `foreground_hwnd()` | its `hwnd` | raise |
| `english()` | true when the display language is English; if not, only `snapshot`, `screenshot` and `point` run | raise |
| `snapshot(limit)` | `(title, items)`; each item is `{"name", "type", "rect": [l, t, r, b], "password", "handle"}`. Never read a value. Types used by the rules: `Edit`, `Document`, `ComboBox` take text | raise |
| `names()` | every visible control name in the front window, with no limit | raise |
| `info(handle)` | `{"name", "type", "password", "window", "hwnd"}` as the control is now | `None` |
| `screenshot(monitor)` | a JPEG as base64 text; `monitor` is 1, 2, ... or `None` for all | raise |
| `state(handle)` | `"toggle:N"` and/or `"expand:N"` joined with `+`; `None` for a plain button | `"toggle:unknown"` or `"expand:unknown"` |
| `invoke(handle, go, mouse=, expanded=)` | how it pressed, as text. Call `go()` right before the press; it raises to stop. Never press twice. `mouse=False` means no real mouse click | `""`, or `"menu_not_pressed"` for a menu when `expanded` is `None` |
| `set_text(handle, text)` | `True` when the text was set without keystrokes | `False` |
| `focus(handle)` | `True` when the control has the keyboard | `False` |
| `has_focus(handle)` | `True` or `False` | `False` |
| `send_chars(text)` | types the text as plain characters; no character may act as a key | raise |
| `press(keys)` | presses one of `policy.KEYS` | raise |
| `focused_is_password()` | `True` or `False` | `True` |
| `dialog(hwnd)` | `True` when the window is a Windows dialog (class `#32770`); `info` also returns `dialog`, and the dialog's own title and handle | `True` |
| `owner(hwnd)` | `(title, hwnd)` of the window that owns a dialog; `None` when no window owns it | raise |
| `is_address_bar(handle, process)` | `True` when the control is the browser's address bar | `True` |
| `file_name(hwnd)` | the text of the dialog's "File name" box | `""` |
| `process(hwnd)` | the window's program file name | `""` |
| `focused_element()` | `{"name", "type", "id"}` of the control that has the keyboard; `id` is the same for the same control and differs between controls | `None` |
| `focused_address()` | the text of the browser address bar, only if it has the keyboard | `None` |
| `scroll(handle, direction)` | `up`, `down`, `left` or `right`, one page | raise |
| `focus_app(name)` | `True` when a window with that name is now in front | `False` |
| `find_app(name)` | `(name found, start function, already open)`. Looking starts nothing | `None` |
| `window(action)` | `True` when the front window was moved. Never the desktop or the task bar | `False` |
| `rect(handle)` | `[left, top, right, bottom]` | `None` |
| `point(rect, label)` | `True` when the arrow was drawn | `False` |
| `clear()` | removes the drawing | raise |

## Windows-only parts of `brixo_laptop/main.py`

- The tray icon with the switch "Let Brixo click and type". It is off on a first run and it is kept in `config.json` as `actions_on`.
- The banner and the frame around the screen while a job runs, and the arrow for `point`.
- The stop key, Ctrl+Alt+B. It must call `dispatcher.stop()` on its own thread, then send the `stopped` event.
- The home folder (`%LOCALAPPDATA%`), and the setup script `setup.ps1`.

## Where to start

- Mac: [macOS-MCP](https://github.com/CursorTouch/MacOS-MCP)
- Linux: [dogtail](https://github.com/vhumpa/dogtail)
- The idea, on Windows: [FlaUI-MCP](https://github.com/shanselman/FlaUI-MCP)

None of these was tried with Brixo.

## Done means

1. `tests/test_policy.py` and `tests/test_dispatch.py` pass unchanged.
2. By hand, on the new system:
   - the stop key stops a running job;
   - typing into a password box is refused;
   - the last button on a money page is refused;
   - Send asks, and only a spoken yes presses it.
   - typing into a terminal asks first, and so does Enter.
