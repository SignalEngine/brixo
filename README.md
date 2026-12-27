# Brixo

Brixo is a desk robot you build yourself. An old Android phone is its face, ears and mouth. A computer you own is its brain. Say "Brixo" and talk to it.

See everything it does on [the Brixo website](https://signalengine.github.io/brixo/). Its parts designer is a project of its own: [Print Engineer](https://github.com/SignalEngine/print-engineer).

This repository holds the brain (`hub/`), the Android app (`desk-app/`) and the hoover and heater scripts (`hoover/`). It is free for non-commercial use ([LICENSE](LICENSE)).

## You need

- A computer that stays on: one at home, or a rented Linux server (a VPS). See "Which computer?". Linux is the tested system. Mac is untested. See "Known limits".
- Node 24 or newer. The installer tries to install it if it is missing.
- An Android phone, Android 12 or newer. Check the phone: Settings, About phone, Android version.
- A free [Tailscale](https://tailscale.com) account. It gives your phone a private, encrypted link to your computer.
- To talk, three accounts: Claude (a paid plan or an API key), [Deepgram](https://console.deepgram.com) (hearing) and [ElevenLabs](https://elevenlabs.io) (voice). Each site shows its price. Some ask for a card. See [PRIVACY.md](PRIVACY.md) for who gets what.
- An AI coding agent, such as Claude Code. It walks you through setup.
- About 20 minutes.

## Which computer?

Brixo works only while its computer is on. Both of these work:

- **A Linux computer at home** that you leave on. It costs nothing extra.
- **A rented Linux server (a VPS).** You do not need one. It suits you if no computer at home stays on. You pay a monthly rent. The author's own Brixo runs on an Ubuntu VPS. Your data is then on that rented server.

On a VPS, choose Ubuntu 24.04 or newer, or Debian 13 or newer. For the engineer extra it also needs an Intel or AMD processor, not ARM, and 3 GB of free space. Then follow the steps below, with these changes:

1. Log in over SSH as a normal user that can use `sudo`, not as root.
2. After step 2, run this once. Without it Brixo stops when you log out, and does not start again after a restart. Then log out and log in again.

   ```
   sudo loginctl enable-linger "$USER"
   ```

3. In step 4 there is no setup page, because a server has no screen. Get the app on the phone from the [releases page](https://github.com/SignalEngine/brixo/releases/latest). Then run `cd ~/brixo/hub && npx hub pair` on the server. It shows code 2 in the terminal: scan it with the app. If it prints a `Fix:` line instead, do that, run `npx hub serve`, then run `npx hub pair` again. `npx hub doctor` shows OK on the Phone row when the phone is connected.
4. Do not open any port to the internet. The phone uses Tailscale.

You do not need [herdr](https://herdr.dev) to run Brixo. Talking and short web questions work without it. Two things need it, because they start longer Claude Code jobs on that computer: the **work** extra, and the "Research whole book" button in **reading**.

## Set up

The computer steps below are for Ubuntu or another Linux with `apt`. On a Mac, install git first. To see every step of the installer before it runs, add `--dry-run` to it.

### 1. Tailscale

Tailscale is a free private link between your phone and your computer. Brixo needs it so your phone can reach your computer.

On the computer, open the Terminal app. Paste each line and press Enter. It asks for your computer password. Your password does not show while you type it.

```
sudo apt-get update && sudo apt-get install -y curl git
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

It prints a link. Open it and sign in. Other systems: <https://tailscale.com/download>.

On the phone, install Tailscale from the Play Store and sign in with the **same** account. Android asks to allow a VPN connection. That is how Tailscale works. Tap OK, and leave Tailscale on.

It worked when both devices show in the Tailscale app. On the computer, `tailscale status` lists your computer, and later your phone.

### 2. Install Brixo

On the computer, paste this into the Terminal:

```
[ -d ~/brixo ] || git clone https://github.com/SignalEngine/brixo.git ~/brixo; ~/brixo/hub/setup/install.sh
```

It takes a few minutes. It ends with the word Installed and a short list of what is left.

### 3. Let Claude set it up

Paste `cd ~/brixo && claude`. The first time, Claude asks you to sign in: follow it. Claude may ask if you trust this folder: choose Yes. It asks before it runs a command. Allow commands that start with `hub`, and the one that opens the setup page. For any other command choose No and ask Claude what it does.

Then type: **set up my Brixo**. Claude asks one question at a time, tells you where to get each key and what it costs, saves it and restarts Brixo for you.

### 4. The phone

Claude opens the setup page. Scan code 1 with the phone camera to download the app, allow the install, open it. Press Scan QR, scan code 2. Allow the microphone and the camera when asked. The camera scans the code and sees your gestures. The microphone lets Brixo hear you. If you turn on Phone alerts, the app also asks to send notifications and to run in the background. Notifications show the alerts. Running in the background helps them arrive on time with the screen off. While alerts are on, a quiet notification shows that the app is keeping its connection to your Hub open.

Code 2 is the key to your Brixo. Share it with no one.

Android warns about every app that does not come from the Play Store. This one comes from Brixo's own GitHub page.

1. Open the download link (the link is also written under the code).
2. Tap the .apk file. If Chrome says the file might be harmful, tap Download anyway.
3. Tap Open. If the phone says it is not allowed to install unknown apps, tap Settings, turn on Allow from this source, go back.
4. Tap Install. If Play Protect shows a box, tap More details, then Install anyway.

Button names differ a little between phones. If the phone blocks it for good: on Samsung, open Settings, Security, Auto Blocker, turn it off for the install, then on again. On another phone, ask Claude: my phone blocks the app, and name the phone.

If code 2 does not connect: check that Tailscale is on, on both devices, with the same account. Then press "Check again" on the setup page and scan again.

On a phone older than Android 12 the app will not install. Use another Android phone. iPhone is not supported.

### 5. Say hello

Say: **Brixo**. Then: **what can you do?** He should answer out loud. No answer: type to Claude "Brixo does not answer".

Keep the computer on. Brixo stops when it is off. If your computer cannot start Brixo at login, keep the Hub terminal running while you use Brixo.

Something failed? Copy the last lines, run `claude` in the brixo folder, and paste them.

To add keys or extras another day, open Claude the same way (step 3) and type: **continue setting up my Brixo**. You can also say "add lights to my Brixo", "add reading", "add health" or "add engineer". The setup page is at <http://127.0.0.1:8791/setup> on the computer.

Run `hub doctor` at any time. It checks each part and prints a fix for each problem.

Any other coding agent also works. With an Anthropic API key instead of a Claude plan, Claude Code asks for that key at sign-in. The key also goes in `ANTHROPIC_API_KEY`.

## What the phone does

- **Wake word.** Say "Brixo" to start a talk. While it is replying, say "Jarvis" or "Hey Jarvis" to interrupt.
- **Gestures.** Wave or salute and it does the same back. Cross your forearms for about a second to open the games menu.
- **Learn a face.** In the app, open Settings (the gear), tap This phone, then Learn a face, and type a name. It then greets that person by name.
- **Teach the wake word.** On the same This phone page, tap Teach the wake word to record yourself saying it. Your Hub keeps the clips. This does not change the wake word files in the app.
- **Test my mic and Face style.** Both are on the This phone page. The mic test finds the mic that hears you best.

## Extras

Every extra starts off. You pick the ones you want in step 3. The full list, with what each one needs and costs, is [hub/setup/extras.yaml](hub/setup/extras.yaml).

| Extra | What it does |
|---|---|
| lights | Switch, dim and colour Govee lamps. |
| hoover | Show and control a Tuya robot hoover. |
| heaters | Switch Tuya heaters and set their temperature. |
| mail | Sort and label Gmail, and write draft replies. It never sends a draft. |
| health | Show steps and sleep from the phone's Health Connect. |
| gym | Show workouts from a gym app project you run yourself. |
| language | Practice Russian by voice. |
| reading | Keep your books, your place in each, and your reading time. Its whole-book research needs herdr. |
| takeaway | Look up food to order. It never pays. |
| work | Work-session tools that need Claude Code and herdr. |
| engineer | Design things to 3D print with Brixo and get the print file. Linux only. |
| music | Play music through Spotify. It needs Spotify Premium. |

To add or remove an extra later, ask your agent. It follows the last part of [hub/AGENTS.md](hub/AGENTS.md).

## Another language

Only Russian has lesson data. [hub/docs/LANGUAGE.md](hub/docs/LANGUAGE.md) tells an AI agent how to add another language.

## Known limits

- Linux is the tested system. The Windows installer exists, but the `hub` command does not work on Windows yet.
- The Hub uses London time for its day.
- Setup needs an AI coding agent. There is no setup wizard.
- The phone app is Android only.
- The wake word is tuned on one person's voice. It may miss other people.
- The app's wake word files include some that do not allow commercial use. To use Brixo commercially you need other files.
- Some extras need accounts or tools this repository does not set up for you: a gym app project (gym), Claude Code and herdr (work) and a Spotify developer app (music).

## Your data

Your database stays on your computer. [PRIVACY.md](PRIVACY.md) lists what leaves it.

## Security

[SECURITY.md](SECURITY.md) says how to report a security bug.

## Licences of bundled files

[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists the recognition files, sounds, fonts and word lists that came from other people.
