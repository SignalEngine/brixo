"""Windows only, run by .github/workflows/laptop-windows.yml: the real win.py and dispatch.py on a real desktop.

Notepad: open, snapshot, type, read back, Enter is free. A WinForms window made here: a password box is refused, "Send" and Enter need a yes.
Any failed check raises, so the run goes red. Nothing is skipped.
"""
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import win32gui

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from brixo_laptop.dispatch import Dispatcher  # noqa: E402
from brixo_laptop.win import Win  # noqa: E402

FORM = r"""
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form -Property @{ Text = 'Brixo smoke'; Width = 400; Height = 200; TopMost = $true; StartPosition = 'CenterScreen' }
$t = New-Object Windows.Forms.TextBox -Property @{ UseSystemPasswordChar = $true; Left = 20; Top = 20; Width = 300 }
$b = New-Object Windows.Forms.Button -Property @{ Text = 'Send'; Left = 20; Top = 70 }
$b.Add_Click({ Set-Content -Path $env:BRIXO_SENT -Value 'sent' })
$f.Controls.AddRange(@($t, $b))
$f.Add_Shown({ $f.Activate() })
[void]$f.ShowDialog()
"""

d = Dispatcher(Win(), lambda: {"actions_on": True}, lambda entry: print("log", entry), lambda on: None)
sent = 0


def command(cmd, token=None, **args):
    global sent
    sent += 1
    reply = d.handle({"id": sent, "cmd": cmd, "args": args, "deadline": time.time() * 1000 + 60_000,
                      **({"token": token} if token else {})})
    print(cmd, args, "->", reply["ok"], reply.get("error", ""))
    return reply


def ok(cmd, **args):
    reply = command(cmd, **args)
    assert reply["ok"], reply
    return reply["result"]


def until(what, read, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        found = read()
        if found:
            return found
        time.sleep(1)
    raise AssertionError(f"not seen in {seconds} s: {what}")


def in_front(title_part, find):
    """Bring the window forward, then return the element `find` picks from its snapshot."""
    def read():
        command("focus_app", name=title_part)
        snap = ok("snapshot")
        if title_part.lower() not in snap["window"].lower():
            print("in front:", repr(snap["window"]), "windows:", snap["windows"])
            return None
        return next((e for e in snap["elements"] if find(e)), None)
    return until(f"{title_part} in front", read)


def text_of(handle):
    for read in (lambda: handle.iface_value.CurrentValue, lambda: handle.iface_text.DocumentRange.GetText(-1), handle.window_text):
        try:
            value = read()
        except Exception:
            continue
        if value and "hello" in value:
            return value
    return ""


def save_as():
    """Notepad's Save As, opened through its menu: a dialog is an unknown program, and nothing is saved without a yes."""
    def stuck():
        print("watchdog: the Save As check did not return in 90 s", flush=True)
        os._exit(3)
    dog = threading.Timer(90, stuck)
    dog.start()
    ok("click", el=in_front("Notepad", lambda e: e["name"] == "File" and e["type"] == "MenuItem")["el"])
    item = until("Save As in the menu",
                 lambda: next((e for e in ok("snapshot")["elements"] if e["name"].lower().startswith("save as")), None), 10)
    ok("click", el=item["el"])
    until("the Save As dialog in front", lambda: d.win.foreground() == "Save As", 10)

    def find(name, kind):
        return next(e["el"] for e in ok("snapshot")["elements"] if e["name"] == name and e["type"] == kind)

    def refused(error, cmd, token=None, **args):
        reply = command(cmd, token, **args)
        assert not reply["ok"] and reply["error"] == error, reply
        return reply

    front = d.win.foreground_hwnd()
    assert d.win.dialog(front), "Save As is not classed as a dialog"
    owner = d.win.owner(front)
    print("Save As owner", owner)
    assert owner and owner[1] != front, owner
    box = find("File name:", "Edit")
    info = d.win.info(d.elements[box - 1])
    assert info["dialog"] and info["hwnd"] == front, info
    print("dialog class", repr(win32gui.GetClassName(front)), "title", repr(info["window"]),
          "box", repr(info["name"]), info["type"])
    refused("not_speakable", "type", el=box, text="x.bat")
    ask = refused("needs_confirm", "type", el=box, text="notes one")
    save = refused("needs_confirm", "click", el=find("Save", "Button"))
    assert save["dialog"] and save["window"] == "Save As", save
    print("Save question before typing:", save.get("file"))
    refused("not_speakable", "key", keys="ctrl+v")
    yes = {"nonce": "smoke", "element": ask["element"], "window": ask["window"]}
    ok("type", token=yes, el=find("File name:", "Edit"), text="notes one")
    save = refused("needs_confirm", "click", el=find("Save", "Button"))
    assert save["file"] == "notes one", save
    enter = refused("needs_confirm", "key", keys="enter")
    print("Enter question:", enter.get("element"), enter.get("control"), enter.get("file"))
    assert d.win.foreground_hwnd() == front, "the dialog closed"
    assert not list((Path.home() / "Documents").glob("notes one*")), "a file was saved without a yes"
    ok("click", el=find("Cancel", "Button"))  # backing out needs no yes
    until("the dialog gone", lambda: d.win.foreground() != "Save As", 10)
    dog.cancel()
    print("PASS Save As: no dot typed, Save and Enter need a yes, paste refused, no file")


def main():
    ok("job_start", job="smoke")

    # Notepad: open, snapshot, type, read back.
    print("launch:", ok("launch", name="notepad"))
    box = in_front("Notepad", lambda e: e["type"] in ("Document", "Edit"))
    ok("type", el=box["el"], text="hello from brixo")
    handle = d.elements[box["el"] - 1]
    assert "hello from brixo" in until("the typed text", lambda: text_of(handle), 10)
    print("PASS notepad: typed and read back")
    ok("key", keys="enter")  # real focus read: a text box, so no question
    print("PASS notepad: Enter with no question")

    save_as()

    marker = Path(tempfile.mkdtemp()) / "sent.txt"
    script = marker.with_name("form.ps1")
    script.write_text(FORM, encoding="utf-8")
    form = subprocess.Popen(["powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", str(script)],
                            env={**os.environ, "BRIXO_SENT": str(marker)})
    try:
        password = in_front("Brixo smoke", lambda e: e["password"])
        reply = command("type", el=password["el"], text="secret")
        assert not reply["ok"] and reply["error"] == "password_field", reply
        print("PASS password box refused")

        send = in_front("Brixo smoke", lambda e: e["name"] == "Send" and e["type"] == "Button")
        reply = command("click", el=send["el"])
        assert not reply["ok"] and reply["error"] == "needs_confirm", reply
        time.sleep(2)
        assert not marker.exists(), "Send was pressed without a yes"
        print("PASS Send needs a yes, and was not pressed")

        reply = command("key", keys="enter")
        assert not reply["ok"] and reply["error"] == "needs_confirm", reply
        print("PASS Enter in the WinForms window asks")
    finally:
        form.kill()  # the window this script started

    ok("job_end")
    print("SMOKE PASS")


if __name__ == "__main__":
    main()
