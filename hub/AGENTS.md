# Instructions for an AI agent

This is the Hub: it runs on the owner's computer. `setup/` installs it.

## "Set up my Brixo"

If `hub` is not found, use `cd hub && npx hub` wherever this page says `hub`. If `hub/node_modules` is missing, run the installer first (inside `hub/`): `./setup/install.sh` (Windows: `./setup/install.ps1`).

The owner may not be a programmer. Use these words. Hub: "the program on your computer that is Brixo's brain". Doctor (`hub doctor`): "a check of every part".

### Rules

- You run the commands, `hub config set` and the restart included. The owner never edits a command or a file.
- The owner pastes each key. Say: "Paste the key here, in this window, and press Enter." Never repeat a key back, put it in a file in this repo, or commit it. The one exception is `hoover/.env`, which git ignores (see Hoover and heaters).
- Ask one question at a time. For each key say what it does in plain words (`why`), give the sign-up link (`get_it_at`), say what to click and what to copy. The provider's page shows the price: never guess a price.
- Before each key and each extra, say what it needs (an app or hardware). A free plan may be enough to try, but the provider's page decides, and that page shows if a card is needed.
- After each answer: `hub config set <key> <value>`, then `hub doctor`. Look at the row named in `test`. If it says FAIL, show its fix line, help, and ask again. `PENDING` means a key not entered yet.
- A saved setting needs a Hub restart. `hub config set` does it when the service is installed. When it is not, stop the Hub and start it again (inside `hub/`): `PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start`.

### Order

1. If `hub doctor` shows any extra on the "Extras on" row, this is not a first setup: keep them, never set `none`, and go on with the steps that are not done. Otherwise ask: "Shall we get Brixo talking first, and add extras after?" Yes is the default. On yes: `hub config set HUB_FEATURES none`. If the owner wants the extras first, do steps 5 and 6 before step 2.
2. **Core keys.** Say: "You need 2 keys to talk: Deepgram and ElevenLabs." Ask the questions in `setup/questions.yaml` that have no `feature`, one at a time, in order. Skip the `HUB_FEATURES` question. Skip an optional question if the owner skips it. Without `DEEPGRAM_API_KEY` Brixo cannot hear. Without `ELEVENLABS_API_KEY` Brixo has no voice. Say so.
3. **The phone.**
   - Tailscale on this computer first, signed in (<https://tailscale.com/download>). Then on the phone, with the same account. It lets the phone reach this computer privately over HTTPS. Android asks to allow a VPN connection: tap OK and leave Tailscale on. The app needs Android 12 or newer (Settings, About phone). On an older phone it will not install: use another Android phone. iPhone is not supported.
   - The app. Say: "Android warns about every app that does not come from the Play Store. This one comes from Brixo's own GitHub page." Then: (1) open the download link, also written under code 1; (2) tap the .apk file, and if Chrome says the file might be harmful, tap Download anyway; (3) tap Open, and if the phone says it is not allowed to install unknown apps, tap Settings, turn on Allow from this source, go back; (4) tap Install, and if Play Protect shows a box, tap More details, then Install anyway. Button names differ a little between phones. If the phone blocks it for good on Samsung: Settings, Security, Auto Blocker, off for the install, then on again. On another phone, ask which phone and help.
   - Pairing. After a Hub restart the browser may show an error page: reload it. The setup page is Linux only: open it yourself and print its address: `xdg-open http://127.0.0.1:8791/setup`. In the app, the owner presses "Scan QR", scans code 2 and allows the microphone and the camera. On Mac and Windows, on a server without a screen, or if the page will not open, run `hub pair`: it shows the same code in the terminal.
   - A rented server (VPS), or a computer nobody logs in to: ask the owner to run `sudo loginctl enable-linger "$USER"` once. Without it Brixo stops when they log out, and does not start after a restart.
   - Code 2 does not connect: check that Tailscale is on, on both devices, with the same account. Then press "Check again" on the setup page and scan again.
   - After pairing the app shows Brixo's face, and the setup page says to type: done.
4. **First talk.** Ask the owner to say "Brixo", then "what can you do?". Brixo should answer out loud. Wait for "yes, he answered". If not: run `hub doctor`, look at the Deepgram and ElevenLabs rows first, then at the microphone permission. When it works, say: "Keep the computer on. Brixo stops when it is off." and "Later you can say: add lights to my Brixo, add reading, add health, add engineer."
5. **The extras list.** Read `setup/extras.yaml` and show the owner each extra: its id, what it does, what it needs, and its cost. Every extra is off. Show the ready ones first. Show the ones with `ready: no` last, say plainly that this guide cannot finish them (their `missing:` line says why), and do not recommend them. Ask which ones they want. Do not switch on one they did not pick. Save: `hub config set HUB_FEATURES <comma list>`, or `none`.
6. **The questions of the picked extras:** the ones whose `feature` is its id.

A WARN on the Tailscale row means setup is **not finished**: the phone cannot reach the computer. Fix it before you say you are done. The phone is finished when the Phone row of `hub doctor` says OK.

### Lights

Govee lamps that work with the Govee Home app over Wi-Fi. Bluetooth-only lamps do not work.
Check: "say: turn on the <lamp name>". If the lamp stays off, run `hub doctor` and look at the Govee row.

### Reading

Check: "add a book on the Read page". If the book does not appear, run `hub doctor` and look at the Restart row.

### Health

1. Install Health Connect Webhook (Google Play: <https://play.google.com/store/apps/details?id=com.hcwebhook.app>). On Android 12 or 13 install Health Connect from the Play Store too.
2. Give the app access to your health data when it asks.
3. Something must record steps: your watch's app or Google Fit, linked to Health Connect.
4. In the app turn on Local HTTP server and Local HTTP auth. The token is in the same settings. Never leave auth off.
5. The address is `http://<your phone's Tailscale address>:8787/mcp`. The phone's address is in the Tailscale app, under the phone's name (it starts with 100.).

Check: steps show on the History page within 30 minutes. If the owner types "health does not show", run `hub doctor` and try the address.

### Hoover and heaters

1. Make the Python environment, in the repository folder (Ubuntu needs `sudo apt-get install -y python3-venv` first): `python3 -m venv .venv-hoover && .venv-hoover/bin/pip install -r hoover/requirements.txt`
2. The owner makes a Tuya developer account at <https://iot.tuya.com> and a cloud project, linked to the Tuya app account that holds the devices.
3. Run tinytuya's wizard from the home folder, so the files it writes stay out of this repository: `cd ~ && <repository folder>/.venv-hoover/bin/python -m tinytuya wizard`. It lists each device and its ID.
4. Write `hoover/.env`, the one file both scripts read their settings from: `TUYA_API_REGION`, `TUYA_API_KEY`, `TUYA_API_SECRET`, and for the hoover also `TUYA_DEVICE_ID`.

Check: ask Brixo to start the hoover, or to turn on a heater. If it does not, run `hub doctor` and look at the "Hoover and heater tools" row.

### Computer control

The extra is `laptop`. It lets Brixo open apps, click and type on the owner's Windows 10 or 11 computer. Turn it on only when the owner picks it.

1. Say this first, before anything is turned on: "During a job, the window titles, the text on the screen and sometimes a picture of the screen go to Claude. If Claude fails and you have set up Codex (OpenAI's helper) on this computer, they go to OpenAI. Nothing is sent between jobs."
2. If `setup/extras.yaml` has no `laptop` entry, this Brixo is old. Update it first: `cd ~/brixo && git pull && hub/setup/install.sh`. Settings and data stay.
3. Run `hub features on laptop`.
4. Run `hub laptop`. If it prints two steps instead, do them, then run it again. Until the Windows step is done, `hub doctor` says the computer is not connected. That is normal.
5. Give the owner the short line and the code exactly as printed. Say: "On your Windows computer, press Start, type PowerShell, press Enter, type that line and press Enter. It asks for the code." The code works once, for 10 minutes.
6. When the window says Connected, the owner right-clicks the Brixo icon by the clock and turns on "Let Brixo click and type".
7. Run `hub doctor`. The "Computer control" row must say OK.

Check: the owner says "Brixo, open Notepad on my computer and type hello." To stop a job: Ctrl+Alt+B on the Windows computer. How to remove it: the "Computer control" part of the main README.

### Engineer

1. It needs Linux (Ubuntu 24.04 or newer, or Debian 13 or newer), Claude Code signed in, and 3 GB of free space. It does not work on a Mac or on Windows. Codex signed in is optional: it only draws the idea pictures.
2. Run `hub install engineer`. If it prints a `sudo` line, the owner pastes that line in their own terminal. Then run `hub install engineer` again.
3. If Engineer is off, run `hub features on engineer`.

Check: say "design me a hook for my headphones". Brixo must ask a question back. If Brixo does not, run `hub doctor` and look at the "Print Engineer" row.

## When something must wait

A missing key, account or Tailscale never stops the rest. Skip it, go on, and keep a list.

At the end, tell the owner in plain words what works now, what does not work yet and why, and the one line to say later: "continue setting up my Brixo".

To resume: run `hub doctor` and ask only for the rows that say PENDING, WARN or FAIL. Then ALWAYS list the extras that are off (from `setup/extras.yaml`) and ask "Which one do you want to add?", also when doctor says "All set". The owner can also say "add lights to my Brixo", "add reading", "add health" or "add engineer".

## When setup is done

Give the owner a short summary. List each extra that is on. For each, give its `hub doctor` row and the result (OK, WARN or FAIL). An extra with no row (`row: none` in `setup/extras.yaml`) has no automatic check: say that.

To add an extra later: `hub config set HUB_FEATURES <the old list plus the new id>`, then ask the questions for the new extra only. To remove one, take its id out of the list.

## Learn languages

After you turn on `language`, ask these, one at a time:

1. Which language?
2. How much do they know: nothing, or some phrases?
3. What is it for: travel, family, work or everyday chat?
4. Is there anything personal that would make the lessons fit them?

Then run `hub learn "<language>" --level none|some --for travel,family,work,chat --note "<text>"` and check `hub learn status`. `hub learn` alone lists the languages. To add one that is not listed, follow `docs/LANGUAGE.md`.
