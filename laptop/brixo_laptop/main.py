"""Brixo on this laptop: dials out to the Hub, shows a tray icon and, during a job, a stop banner.

Opens no port. Threads: the tray (main), the link, the banner, the stop key, and one worker that alone touches Windows.
"""
import asyncio
import ctypes
import json
import os
import queue
import threading
import time
import tkinter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pystray
import websockets
from PIL import Image, ImageDraw
from pynput import keyboard

from . import policy
from .dispatch import Dispatcher

HOME = Path(os.environ["LOCALAPPDATA"]) / "BrixoLaptop"
CONFIG = HOME / "config.json"
LOG = HOME / "log.jsonl"
BANNER_TEXT = "Brixo is working — Ctrl+Alt+B to stop"
ACTIONS_LABEL = "Let Brixo click and type"
TEAL = "#64b3b1"  # sampled from the robot's printed bezel
CLEAR = "#010203"  # the colour key of the drawing window: these pixels are see-through
POINT_MS = 10_000
# Windows extended window styles
NO_ACTIVATE, TOOL_WINDOW, LAYERED, CLICK_THROUGH = 0x08000000, 0x00000080, 0x00080000, 0x00000020


def load_config():
    return json.loads(CONFIG.read_text(encoding="utf-8-sig"))


def save_config(config):
    CONFIG.write_text(json.dumps(config), encoding="utf-8")


def write_log(entry):
    line = {"at": time.strftime("%Y-%m-%dT%H:%M:%S"), **entry}
    policy.append_capped(LOG, json.dumps(line) + "\n")


def _overlay(window, styles):
    """Make a Tk window borderless, on top, with these extra window styles. Returns its handle, hidden."""
    window.overrideredirect(True)
    window.attributes("-topmost", True)
    window.attributes("-alpha", 0.0)  # Tk maps it (so it paints its teal) but nothing shows before the styles are set (review fix2)
    window.update_idletasks()
    user32 = ctypes.windll.user32
    hwnd = user32.GetParent(window.winfo_id())
    user32.SetWindowLongW(hwnd, -20, user32.GetWindowLongW(hwnd, -20) | styles)  # -20: GWL_EXSTYLE
    user32.ShowWindow(hwnd, 0)  # SW_HIDE
    return hwnd


def _pointer(root, user32):
    """The "show me where" drawing: one click-through window over the primary screen. Returns draw(what, ...)."""
    w, h = root.winfo_screenwidth(), root.winfo_screenheight()
    layer = tkinter.Toplevel(root)
    layer.geometry(f"{w}x{h}+0+0")
    canvas = tkinter.Canvas(layer, bg=CLEAR, highlightthickness=0)
    canvas.pack(fill="both", expand=True)
    hwnd = _overlay(layer, NO_ACTIVATE | TOOL_WINDOW | LAYERED | CLICK_THROUGH)
    # 1: LWA_COLORKEY, so every CLEAR pixel is not there. COLORREF is 0x00BBGGRR.
    user32.SetLayeredWindowAttributes(hwnd, int(CLEAR[5:] + CLEAR[3:5] + CLEAR[1:3], 16), 0, 1)
    timer = [None]

    def draw(what, rect=None, label=""):
        if timer[0]:
            root.after_cancel(timer[0])
            timer[0] = None
        canvas.delete("all")
        if what == "clear":
            user32.ShowWindow(hwnd, 0)
            return
        left, top, right, bottom = rect
        pad, r = 6, 14
        x1, y1, x2, y2 = left - pad, top - pad, right + pad, bottom + pad
        canvas.create_polygon(x1 + r, y1, x1 + r, y1, x2 - r, y1, x2 - r, y1, x2, y1, x2, y1 + r, x2, y1 + r,
                              x2, y2 - r, x2, y2 - r, x2, y2, x2 - r, y2, x2 - r, y2, x1 + r, y2, x1 + r, y2,
                              x1, y2, x1, y2 - r, x1, y2 - r, x1, y1 + r, x1, y1 + r, x1, y1,
                              smooth=True, outline=TEAL, width=6, fill="")
        tail, head = policy.arrow(rect, w, h)
        canvas.create_line(*tail, *head, fill=TEAL, width=6, arrow="last", arrowshape=(22, 26, 9))
        if label:
            text = canvas.create_text(*tail, text=label, fill="#ffffff", font=("Segoe UI", 13, "bold"))
            a, b, c, d = canvas.bbox(text)
            shift = max(16 - a, 0) + min(w - 16 - c, 0)  # keep the pill on the screen
            canvas.move(text, shift, 0)
            pill = canvas.create_line(a + shift, (b + d) // 2, c + shift, (b + d) // 2, width=d - b + 10,
                                      capstyle="round", fill="#14171f")
            canvas.tag_lower(pill, text)
        user32.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE
        timer[0] = root.after(POINT_MS, lambda: draw("clear"))

    return draw


def banner_thread(wanted):
    """A glowing frame round the screen and the stop text, none of which may take the keyboard: the window in
    front must stay the one in front. Shown and hidden with ShowWindow, because Tk's deiconify gives focus."""
    user32 = ctypes.windll.user32
    root = tkinter.Tk()
    root.attributes("-alpha", 0.0)  # invisible until _overlay has made it a no-focus overlay
    root.title("Brixo")
    tkinter.Label(root, text=BANNER_TEXT, bg=TEAL, fg="#0b2b2a", font=("Segoe UI", 13, "bold"),
                  padx=18, pady=8).pack()
    root.update_idletasks()
    root.geometry(f"+{(root.winfo_screenwidth() - root.winfo_reqwidth()) // 2}+8")
    banner = _overlay(root, NO_ACTIVATE | TOOL_WINDOW)
    root.attributes("-alpha", 1.0)  # still hidden by SW_HIDE; opaque when shown
    shown = []
    # shortcut: primary screen only, extend to all monitors if the owner uses a second screen
    for x, y, w, h, alpha in policy.frame_rects(root.winfo_screenwidth(), root.winfo_screenheight()):
        edge = tkinter.Toplevel(root, bg=TEAL)
        edge.geometry(f"{w}x{h}+{x}+{y}")
        hwnd = _overlay(edge, NO_ACTIVATE | TOOL_WINDOW | LAYERED | CLICK_THROUGH)
        # after the styles: a layered window draws nothing until its alpha is set (2: LWA_ALPHA)
        user32.SetLayeredWindowAttributes(hwnd, 0, round(alpha * 255), 2)
        shown.append(hwnd)
    shown.append(banner)  # last, and raised, so the frame never covers the text
    # HWND_TOPMOST; flags: keep size, keep place, do not activate
    user32.SetWindowPos(banner, ctypes.c_void_p(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)

    draw = _pointer(root, user32)

    def poll():
        try:
            while True:
                item = wanted.get_nowait()
                if isinstance(item, tuple):  # ("point", rect, label) or ("clear",)
                    draw(*item)
                    continue
                how = 4 if item else 0  # SW_SHOWNOACTIVATE / SW_HIDE
                for hwnd in shown:
                    user32.ShowWindow(hwnd, how)
        except queue.Empty:
            pass
        root.after(100, poll)

    poll()
    root.mainloop()


class App:
    def __init__(self):
        self.config = load_config()
        self.banner = queue.Queue()
        self.connected = False
        self.socket = None
        self.loop = asyncio.new_event_loop()
        self.worker = ThreadPoolExecutor(max_workers=1)
        self.dispatcher = self.worker.submit(self._make_dispatcher).result()
        self.icon = pystray.Icon("brixo", self._picture(), "Brixo", pystray.Menu(
            pystray.MenuItem(lambda _: "Connected" if self.connected else "Not connected", None, enabled=False),
            pystray.MenuItem(ACTIONS_LABEL, self._toggle, checked=lambda _: bool(self.config.get("actions_on"))),
        ))

    def _make_dispatcher(self):
        from .win import Win  # here, so Windows UI Automation is set up on the worker thread

        return Dispatcher(Win(self.banner.put), lambda: self.config, write_log, self.banner.put)

    @staticmethod
    def _picture():
        image = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle((4, 4, 60, 60), radius=14, fill=(32, 36, 48, 255))
        draw.ellipse((17, 24, 27, 38), fill=(120, 220, 255, 255))
        draw.ellipse((37, 24, 47, 38), fill=(120, 220, 255, 255))
        return image

    def _toggle(self, icon, item):
        self.config["actions_on"] = not self.config.get("actions_on")
        save_config(self.config)
        icon.update_menu()

    def _show(self, connected):
        self.connected = connected
        self.icon.title = "Brixo: connected" if connected else "Brixo: not connected"
        self.icon.update_menu()

    def stop_pressed(self):
        self.dispatcher.stop()  # first, and on this thread: it must not wait behind the command in progress
        if self.socket:
            asyncio.run_coroutine_threadsafe(self.socket.send(json.dumps({"event": "stopped"})), self.loop)

    async def _answer(self, socket, message):
        reply = await self.loop.run_in_executor(self.worker, self.dispatcher.handle, message)
        try:
            await socket.send(json.dumps(reply))
        except websockets.ConnectionClosed:
            pass

    async def link(self):
        delay, running = 1, set()
        url = self.config["hub"]
        headers = {"Authorization": f"Bearer {self.config['key']}"}
        while True:
            try:
                async with websockets.connect(url, additional_headers=headers) as socket:
                    self.socket, delay = socket, 1
                    self._show(True)
                    async for raw in socket:
                        message = json.loads(raw)
                        if isinstance(message, dict):
                            task = asyncio.create_task(self._answer(socket, message))
                            running.add(task)
                            task.add_done_callback(running.discard)
            except Exception as e:
                write_log({"cmd": "link", "code": type(e).__name__})
            if self.socket:  # the link dropped: whatever was running stops, and the banner goes
                self.socket = None
                self.dispatcher.link_lost()
                self.banner.put(False)
                self._show(False)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    def run(self):
        threading.Thread(target=banner_thread, args=(self.banner,), daemon=True).start()
        hotkey = keyboard.GlobalHotKeys({"<ctrl>+<alt>+b": self.stop_pressed})
        hotkey.daemon = True
        hotkey.start()
        threading.Thread(target=lambda: self.loop.run_until_complete(self.link()), daemon=True).start()
        self.icon.run()


if __name__ == "__main__":
    ctypes.windll.shcore.SetProcessDpiAwareness(2)  # before Tk starts: the drawing uses the same pixels as the rects
    App().run()
