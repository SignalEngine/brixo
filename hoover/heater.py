"""Control Tuya panel heaters (category qn) through Tuya's cloud.

Usage: heater.py status | set <name|all> [--on|--off] [--temp N] [--mode High|Low] | selftest
Keys live in hoover/.env (same Tuya project). Spec: vault/Plans/hub-heaters-2026-11-14.md
"""
import json, os, sys, time
import tinytuya

HERE = os.path.dirname(os.path.abspath(__file__))
TEMP_MIN, TEMP_MAX = 5, 40
SAFETY_TIMER_MIN = 180  # device-side Timer set on every switch-on (spec: minutes, step 60)


def cloud():
    env = dict(l.strip().split("=", 1) for l in open(os.path.join(HERE, ".env")) if "=" in l)
    return tinytuya.Cloud(apiRegion=env["TUYA_API_REGION"], apiKey=env["TUYA_API_KEY"], apiSecret=env["TUYA_API_SECRET"])


ALIASES: dict[str, str] = {}  # e.g. {"bedroom": "main bedroom"}: a word that alone means one named heater


def match(names: list[str], word: str) -> list[str]:
    """Exact name (case-insensitive) wins, then the alias table, else every name containing the word."""
    w = word.strip().lower()
    alias = [n for n in names if n.lower() == ALIASES.get(w)]
    if alias:
        return alias
    exact = [n for n in names if n.lower() == w]
    return exact or [n for n in names if w and w in n.lower()]


def check_temp(t: int) -> None:
    if not TEMP_MIN <= t <= TEMP_MAX:
        raise ValueError(f"temperature must be {TEMP_MIN} to {TEMP_MAX}")


def devices(c) -> dict[str, str]:
    r = c.getdevices()
    if not isinstance(r, list):
        raise RuntimeError(f"tuya error: {r.get('msg') if isinstance(r, dict) else r}")
    return {d["name"]: d["id"] for d in r if d.get("category") == "qn"}


def read(c, did: str) -> dict:
    r = c.getstatus(did)
    if not r.get("success"):
        raise RuntimeError(f"tuya error: {r.get('msg')}")
    return {s["code"]: s["value"] for s in r["result"]}


def view(name: str, s: dict) -> dict:
    return {"name": name, "on": bool(s.get("Switch")), "set": s.get("Temp_set"), "room": s.get("Temp_current"),
            "mode": s.get("Mode"), "fault": s.get("FAULT", 0)}


def send(c, did: str, cmds: list[tuple[str, object]]) -> None:
    r = c.sendcommand(did, {"commands": [{"code": k, "value": v} for k, v in cmds]})
    if not r.get("success"):
        raise RuntimeError(f"tuya error: {r.get('msg')}")


def set_one(c, name: str, did: str, on, temp, mode) -> dict:
    s = read(c, did)
    was_on = bool(s.get("Switch"))
    if (on is True or temp is not None or mode) and s.get("FAULT", "unknown") != 0:  # a missing FAULT reading is not "no fault"
        return {"ok": False, "name": name, "reason": f"heater fault {s.get('FAULT', 'unknown')}, not switching on"}
    turning_on = on is True or temp is not None or mode is not None
    if on is False and temp is None and mode is None:
        send(c, did, [("Switch", False)])
    else:
        if turning_on and not s.get("Switch"):
            # zero the countdown first and read 0 back, so the >= check below can only pass on a fresh arm, never a leftover countdown
            send(c, did, [("Timer", 0)])
            time.sleep(3)
            z = read(c, did)
            if z.get("Timer") != 0:  # only an explicit 0 proves the reset; a missing reading proves nothing
                out = view(name, z)
                return {"ok": False, "name": name, "reason": f"safety timer could not be reset (read {z.get('Timer', 'nothing')}), not switching on", **{k: out[k] for k in ("on", "set", "room", "mode")}}
            send(c, did, [("Switch", True), ("Timer", SAFETY_TIMER_MIN)])
            time.sleep(1)
        rest = ([("Temp_set", temp)] if temp is not None else []) + ([("Mode", mode)] if mode else [])
        if rest:
            send(c, did, rest)
    want = {}
    if on is False and temp is None and mode is None: want["Switch"] = False
    elif turning_on: want["Switch"] = True
    if temp is not None: want["Temp_set"] = temp
    if mode: want["Mode"] = mode
    need_timer = turning_on and not was_on  # Timer was read back as 0 just before the arm; it counts down a minute at a time (live: wrote 180, read 179 within 9 s)
    for _ in range(3):
        time.sleep(3)
        s = read(c, did)
        bad = {k: v for k, v in want.items() if s.get(k) != v}
        timer_bad = need_timer and not (s.get("Timer") or 0) >= SAFETY_TIMER_MIN - 2
        if not bad and not timer_bad:
            break
    if timer_bad:  # fail safe: a heater with no fresh device timer is switched back off
        send(c, did, [("Switch", False)])
        time.sleep(3)
        s = read(c, did)
    out = view(name, s)
    if bad or timer_bad:
        why = ["did not stick: " + ", ".join(f"{k} wanted {want[k]} got {s.get(k)}" for k in bad)] if bad else []
        if timer_bad: why.append("safety timer did not stick")
        return {"ok": False, "name": name, "reason": "; ".join(why), **{k: out[k] for k in ("on", "set", "room", "mode")}}
    return {"ok": True, **out}


def all_off(c, devs: dict[str, str]) -> dict:
    """Switch every heater off. Each send is isolated (one failure never skips the rest), then one shared readback."""
    if not devs:
        return {"ok": False, "reason": "no heaters found"}
    err: dict[str, str] = {}
    for n, d in sorted(devs.items()):
        try: send(c, d, [("Switch", False)])
        except Exception as e: err[n] = str(e)
    live = {n: d for n, d in sorted(devs.items()) if n not in err}
    state: dict[str, dict] = {}
    for _ in range(3):
        time.sleep(3)
        for n, d in live.items():
            try: state[n] = view(n, read(c, d)); err.pop(n, None)
            except Exception as e: err[n] = str(e)
        if all(n in state and not state[n]["on"] for n in live):
            break
    res = []
    for n in sorted(devs):
        if n in state and not state[n]["on"] and n not in err:
            res.append({"ok": True, **state[n]})
        else:
            res.append({"ok": False, "name": n, "reason": err.get(n) or "still on after the off command", **({k: state[n][k] for k in ("on", "set", "room", "mode")} if n in state else {})})
    return {"ok": all(r["ok"] for r in res), "all": res}


def parse(args: list[str]):
    on = None; temp = None; mode = None; target = None; i = 0
    while i < len(args):
        a = args[i]
        if a == "--on": on = True
        elif a == "--off": on = False
        elif a == "--temp": i += 1; temp = int(args[i])
        elif a == "--mode":
            i += 1; mode = args[i]
            if mode not in ("High", "Low"): raise ValueError("mode must be High or Low")
        elif target is None: target = a
        else: raise ValueError(f"unexpected {a!r}")
        i += 1
    if not target: raise ValueError("name a heater, or all")
    if on is False and (temp is not None or mode):
        raise ValueError("can't set temperature or mode while switching off")
    if temp is not None: check_temp(temp)
    if target.lower() == "all" and (on is not False or temp is not None or mode):
        raise ValueError("all only works with --off")
    return target, on, temp, mode


def main(argv) -> int:
    cmd, args = (argv[0] if argv else "status"), argv[1:]
    if cmd == "selftest":
        _selftest(); print("ok"); return 0
    try:
        parsed = parse(args) if cmd == "set" else None  # validate before any network call
        c = cloud()
        devs = devices(c)
        if cmd == "status":
            print(json.dumps([view(n, read(c, d)) for n, d in sorted(devs.items())])); return 0
        if cmd != "set":
            sys.exit(__doc__)
        target, on, temp, mode = parsed
        if target.lower() == "all":
            print(json.dumps(all_off(c, devs))); return 0
        hits = match(list(devs), target)
        if not hits: raise ValueError(f"no heater {target!r}; heaters: {', '.join(devs)}")
        if len(hits) > 1: raise ValueError(f"{target!r} matches {', '.join(hits)}; be specific")
        print(json.dumps(set_one(c, hits[0], devs[hits[0]], on, temp, mode))); return 0
    except (ValueError, RuntimeError) as e:
        print(json.dumps({"ok": False, "reason": str(e)})); return 1


def _selftest():
    names = ["Panel Heater 5", "main bedroom", "living room", "bedroom 2"]
    assert match(names, "MAIN") == ["main bedroom"] and match(names, "living") == ["living room"]
    assert match(names, "bedroom 2") == ["bedroom 2"] and match(names, "panel") == ["Panel Heater 5"]
    assert match(names, "bedroom") == ["main bedroom", "bedroom 2"]  # no alias: a word in two names matches both
    assert match(names, "bedroom 2") == ["bedroom 2"] and match(names, "kitchen") == [] and match(names, "") == []
    assert match(names, "Bedroom 2") == ["bedroom 2"]  # exact wins over substring
    for bad in (4, 41):
        try: check_temp(bad); raise SystemExit("range not enforced")
        except ValueError: pass
    check_temp(5); check_temp(40)
    assert parse(["bedroom 2", "--temp", "21"]) == ("bedroom 2", None, 21, None)
    assert parse(["all", "--off"]) == ("all", False, None, None)
    for bad in (["all", "--on"], ["x", "--temp", "99"], ["x", "--mode", "Mid"], [], ["x", "--off", "--temp", "21"], ["x", "--off", "--mode", "High"], ["all", "--off", "--temp", "21"]):
        try: parse(bad); raise SystemExit(f"accepted {bad}")  # fix 2: off never turns on
        except ValueError: pass
    try: parse(["x", "--off", "--temp", "21"])
    except ValueError as e: assert "while switching off" in str(e)
    _fake_cloud_tests()


class FakeCloud:
    """Stands in for tinytuya.Cloud: per-device state, optional failures, optionally ignores Timer."""
    def __init__(self, names, fail_send=(), ignore_timer=False, ignore_switch=(), omit=()):
        self.state = {f"id{i}": {"Switch": True, "Temp_set": 20, "Temp_current": 18, "Mode": "High", "Timer": 0, "FAULT": 0} for i, _ in enumerate(names)}
        self.names = {f"id{i}": n for i, n in enumerate(names)}
        self.fail_send, self.ignore_timer, self.ignore_switch, self.omit, self.sent = set(fail_send), ignore_timer, set(ignore_switch), set(omit), []
    def getdevices(self):
        return [{"name": n, "id": i, "category": "qn"} for i, n in self.names.items()]
    def getstatus(self, did):
        return {"success": True, "result": [{"code": k, "value": v} for k, v in self.state[did].items() if k not in self.omit]}
    def sendcommand(self, did, body):
        self.sent.append((did, [(c["code"], c["value"]) for c in body["commands"]]))
        if did in self.fail_send:
            return {"success": False, "msg": "boom"}
        for c in body["commands"]:
            if c["code"] == "Timer" and self.ignore_timer: continue
            if c["code"] == "Switch" and did in self.ignore_switch: continue
            self.state[did][c["code"]] = c["value"]
        return {"success": True}


def _fake_cloud_tests():
    time.sleep = lambda s: None
    names = ["a", "b", "c", "d"]
    # fix 3: device 1 raises, the other three still get Switch=false, ok=false names device 1
    f = FakeCloud(names, fail_send={"id1"})
    r = all_off(f, devices(f))
    assert [d for d, cmds in f.sent if cmds == [("Switch", False)]] == ["id0", "id1", "id2", "id3"]
    assert r["ok"] is False and [x["name"] for x in r["all"] if not x["ok"]] == ["b"]
    assert [f.state[i]["Switch"] for i in ("id0", "id2", "id3")] == [False, False, False]
    f = FakeCloud(names, ignore_switch={"id2"})  # command accepted, state never changes: the readback catches it
    r = all_off(f, devices(f))
    assert r["ok"] is False and [x["name"] for x in r["all"] if not x["ok"]] == ["c"]
    f = FakeCloud(names)
    assert all_off(f, devices(f))["ok"] is True
    f = FakeCloud([])
    r = all_off(f, devices(f))
    assert r["ok"] is False and r["reason"] == "no heaters found"
    # fix 4: switching on needs a Timer that counts down; a cloud that ignores Timer fails the set
    f = FakeCloud(["a"], ignore_timer=True); f.state["id0"]["Switch"] = False
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is False and "safety timer did not stick" in r["reason"]
    assert f.state["id0"]["Switch"] is False and r["on"] is False  # fail safe: no timer → switched back off
    f = FakeCloud(["a"], ignore_timer=True); f.state["id0"].update(Switch=False, Timer=60)  # stale short timer left over
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is False and "safety timer" in r["reason"] and f.state["id0"]["Switch"] is False
    f = FakeCloud(["a"], ignore_timer=True); f.state["id0"].update(Switch=False, Timer=175)  # stale near-full timer left over (review round 3)
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is False and "safety timer" in r["reason"] and f.state["id0"]["Switch"] is False
    for stale in (178, 179, 180):  # review round 4: any leftover countdown, even a full one, is not proof of a fresh arm
        f = FakeCloud(["a"], ignore_timer=True); f.state["id0"].update(Switch=False, Timer=stale)
        r = set_one(f, "a", "id0", True, 21, None)
        assert r["ok"] is False and "safety timer" in r["reason"] and f.state["id0"]["Switch"] is False, (stale, r)
    # review round 5: a status reply that leaves out a safety field is not proof that the field is safe
    f = FakeCloud(["a"], ignore_timer=True, omit={"Timer"}); f.state["id0"].update(Switch=False, Timer=180)
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is False and "safety timer" in r["reason"] and f.state["id0"]["Switch"] is False, r
    f = FakeCloud(["a"], omit={"FAULT"}); f.state["id0"]["Switch"] = False
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is False and "fault" in r["reason"] and f.state["id0"]["Switch"] is False, r
    f = FakeCloud(["a"]); f.state["id0"].update(Switch=False, Timer=179)  # working cloud with a leftover countdown: zeroed, then armed fresh
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is True and ("id0", [("Timer", 0)]) in f.sent and f.state["id0"]["Timer"] == SAFETY_TIMER_MIN
    f = FakeCloud(["a"]); f.state["id0"]["Switch"] = False
    r = set_one(f, "a", "id0", True, 21, None)
    assert r["ok"] is True and f.state["id0"]["Timer"] > 0 and f.state["id0"]["Switch"] is True and f.state["id0"]["Temp_set"] == 21
    f = FakeCloud(["a"], ignore_timer=True)  # already on, only the setpoint changes: no timer demanded
    assert set_one(f, "a", "id0", None, 22, None)["ok"] is True


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
