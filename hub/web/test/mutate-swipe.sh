#!/usr/bin/env bash
# Mutation proof: delete the swipe's click suppression and "a swipe does not mute the microphone" must go red. The source file is always restored.
cd "$(dirname "$0")/.." || exit 2
f=src/desk/DeskScreen.tsx
keep=$(mktemp); cp "$f" "$keep"; trap 'cp "$keep" "$f"; rm -f "$keep"' EXIT; trap 'exit 130' INT TERM HUP # shortcut: SIGKILL still skips the restore; mutate a copy if this ever runs under a hard kill
[ "$(grep -c 'swipe-click-suppress' "$f")" = 1 ] || { echo 'the suppression line is not there'; exit 1; }
sed -i '/swipe-click-suppress/d' "$f"
out=$(run-limited npx vitest run test/desk-screen.test.ts -t 'a swipe does not mute the microphone' 2>&1)
rc=$?
echo "$out" | grep -E '×|✓|AssertionError|Expected|Received|number of calls|Tests ' 
[ "$rc" != 0 ] && echo "$out" | grep -q 'a swipe does not mute the microphone' && echo 'MUTANT KILLED (red as it must be)' && exit 0
echo 'MUTANT SURVIVED'; exit 1
