"""Control Dusty (Lubluelu SL60D) through Tuya's cloud.

Usage: hoover.py status | json | rooms | clean <room name or id>... | start | dock | pause | suction gentle|normal|strong | --self-check
Keys live in hoover/.env (gitignored). Protocol notes: vault/Features/hoover.md
"""
import base64, json, os, sys, tempfile
import tinytuya

HERE = os.path.dirname(os.path.abspath(__file__))


def frame(body: bytes) -> str:
    """Tuya sweeper frame: AA, 2-byte length, body, checksum (sum of body)."""
    return base64.b64encode(b"\xaa" + len(body).to_bytes(2, "big") + body + bytes([sum(body) & 0xFF])).decode()


def unframe(value: str) -> bytes:
    raw = base64.b64decode(value) if value else b""
    if len(raw) < 5 or raw[0] != 0xAA:
        return b""
    n = int.from_bytes(raw[1:3], "big")
    body = raw[3:3 + n]
    return body if len(raw) >= n + 4 and sum(body) & 0xFF == raw[3 + n] else b""


def parse_rooms(body: bytes) -> dict[int, str]:
    """0x25 room-name report: count, then per room id, name length, name, zero padding."""
    rooms, i = {}, 2
    for _ in range(body[1]):
        rid, ln = body[i], body[i + 1]
        rooms[rid] = body[i + 2:i + 2 + ln].decode("utf-8", "replace")
        i += 2 + ln
        while i < len(body) and body[i] == 0:  # shortcut: assumes no room id 0, true on this map
            i += 1
    return rooms


def active_rooms(body: bytes) -> list[int]:
    """0x15 body `15 01 n id1..idn` (for example 15010102 = room 2): the rooms being cleaned."""
    return list(body[3:3 + body[2]]) if body[:1] == b"\x15" and len(body) >= 3 else []


def cloud():
    env = dict(l.strip().split("=", 1) for l in open(os.path.join(HERE, ".env")) if "=" in l)
    c = tinytuya.Cloud(apiRegion=env["TUYA_API_REGION"], apiKey=env["TUYA_API_KEY"], apiSecret=env["TUYA_API_SECRET"])
    return c, env["TUYA_DEVICE_ID"]


def fail_if_not_ok(r):
    """Exit on a failed Tuya reply. The expired IoT Core trial gets its own line so the hub can say so.
    Matched on Tuya's text only: tinytuya's Err 913 is its catch-all for any cloud error (offline, rate limit, ...)."""
    if r.get("success"):
        return
    text = (str(r.get("msg") or "") + str(r.get("Payload") or "")).lower()
    if "subscription has expired" in text or str(r.get("code")) == "28841002":  # 28841002 = Tuya's own "cloud service expired" code
        sys.exit("tuya trial expired")
    sys.exit(f"tuya error: {r.get('msg') or r.get('Payload')}")


def status(c, d):
    r = c.getstatus(d)
    fail_if_not_ok(r)
    return {s["code"]: s["value"] for s in r["result"]}


def send(c, d, code, value):
    r = c.sendcommand(d, {"commands": [{"code": code, "value": value}]})
    fail_if_not_ok(r)


ROOMS = os.path.join(HERE, "rooms.json")


def rooms(c, d) -> dict[int, str]:
    """Room names from the robot's latest 0x25 report, else the last ones saved.
    The robot only re-sends names when they change (e.g. renamed in Smart Life)."""
    body = unframe(status(c, d).get("command_trans", ""))
    if body[:1] == b"\x25":
        json.dump(parse_rooms(body), open(ROOMS, "w"))
    if not os.path.exists(ROOMS):
        sys.exit("no room names yet: rename any room in Smart Life, then run again")
    return {int(k): v for k, v in json.load(open(ROOMS)).items()}


def main(argv):
    cmd, args = (argv[0] if argv else "status"), argv[1:]
    c, d = cloud()
    if cmd == "status":
        s = status(c, d)
        print(f"{s['status']} · battery {s['electricity_left']}% · suction {s['suction']}")
    elif cmd == "json":
        s = status(c, d)
        active = active_rooms(unframe(s.get("command_trans", ""))) if s["status"] == "select_room" else []
        print(json.dumps({"status": s["status"], "battery": s["electricity_left"], "suction": s["suction"], "active": active,
                          "rooms": [{"id": i, "name": n} for i, n in sorted(rooms(c, d).items())]}))
    elif cmd == "rooms":
        for rid, name in sorted(rooms(c, d).items()):
            print(rid, name)
    elif cmd == "clean":
        known = rooms(c, d)
        by_name = {n.lower(): i for i, n in known.items()}
        ids = []
        for a in args:
            rid = int(a) if a.isdigit() else by_name.get(a.lower())
            if rid not in known:
                sys.exit(f"unknown room {a!r}; rooms: {', '.join(known.values())}")
            ids.append(rid)
        if not ids:
            sys.exit("name at least one room")
        send(c, d, "command_trans", frame(bytes([0x14, 1, len(ids), *ids])))
        print("cleaning", ", ".join(known[i] for i in ids))
    elif cmd == "start":
        send(c, d, "power_go", True); print("cleaning whole house")
    elif cmd == "dock":
        send(c, d, "switch_charge", True); print("going home")
    elif cmd == "pause":
        send(c, d, "pause", True); print("paused")
    elif cmd == "suction" and args and args[0] in ("gentle", "normal", "strong"):
        send(c, d, "suction", args[0]); print("suction", args[0])
    else:
        sys.exit(__doc__)


def _selfcheck():
    assert frame(bytes([0x14, 1, 1, 2])) == "qgAEFAEBAhg="
    seen = bytes.fromhex("250403074b69746368656e000000000000000000000405537475647900000000000000000000020448616c6c0000000000000000000001064c6f756e676500000000000000000000")
    assert parse_rooms(seen) == {3: "Kitchen", 4: "Study", 2: "Hall", 1: "Lounge"}
    assert active_rooms(bytes.fromhex("15010102")) == [2] and active_rooms(b"") == [] and active_rooms(seen) == []
    assert unframe(frame(seen)) == seen and unframe("qgAEFAEBAhk=") == b""  # bad checksum rejected
    # no robot report and no rooms.json: a clear message, not a crash
    global ROOMS, status
    saved = ROOMS, status
    with tempfile.TemporaryDirectory() as tmp:  # removed on the way out, pass or fail
        ROOMS, status = os.path.join(tmp, "rooms.json"), lambda c, d: {}
        try:
            rooms(None, None)
            raise AssertionError("expected a clear exit")
        except SystemExit as e:
            assert "no room names yet" in str(e)
        finally:
            ROOMS, status = saved


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-check"]:  # only on request: a normal command makes no scratch folder
        _selfcheck()
        print("hoover self-check ok")
    else:
        main(sys.argv[1:])
