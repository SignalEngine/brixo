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
- **Gestures.** Wave or salute and it does the same back. Cross your forearms for about a second to open the brain training games: Connect 4, Join the Dots, Edge Spot, Countdown, and rock, paper, scissors.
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
| language | Teaches you a language by voice. Your AI makes the lessons. See [Another language](#another-language). |
| reading | Keep your books, your place in each, and your reading time. Its whole-book research needs herdr. |
| takeaway | Look up food to order. It never pays. |
| work | Work-session tools that need Claude Code and herdr. |
| engineer | Design things to 3D print with Brixo and get the print file. Linux only. |
| music | Play music through Spotify. It needs Spotify Premium. |
| laptop | Open apps, click and type on your Windows computer when you ask out loud. See [Computer control](#computer-control). |

To add or remove an extra later, ask your agent. It follows the last part of [hub/AGENTS.md](hub/AGENTS.md).

## Computer control

You need: your Hub's computer switched on, and your Windows 10 or 11 laptop with Tailscale on. English Windows and English apps only. Leave 10 minutes. Stop it at any time: Ctrl+Alt+B on the laptop, or `hub features off laptop` on the Hub's computer.

Tried on one Windows laptop. Expect rough edges.

### What it can see

During a job, the window titles, the text on the screen and sometimes a picture of the screen go to Claude. If Claude fails and you have set up Codex (OpenAI's helper) on the Hub's computer, they go to OpenAI. Nothing is sent between jobs.

### What it does and never does

- Once the switch is on and you ask for a job, he opens common apps, clicks ordinary buttons and types without asking at each step. He asks before he opens a less common app.
- He never types in password boxes.
- He never presses the last button on a money page. He knows a money page by the bank or payment name in the window title or address. He can miss one.
- He asks before he presses Enter, except in an address bar, a search box, and the text of Notepad, WordPad, Office and LibreOffice.
- He asks before buttons whose names he knows, such as Send, Delete, Buy and Subscribe, and before files which can run as programs. These are lists of English words and file types. They can miss one, for example a button in another language or an unusual word. Watch him, and stop him with Ctrl+Alt+B.
- If a script file is already open in Notepad, he can change and save it: do not leave one open.
- He also asks before he starts or installs a downloaded program, opens a file in a folder window, or presses a button with no readable name.
- A web page, mail or document on the screen can try to give him orders. He is told to ignore them. He types freely only in common apps such as browsers, Office, Notepad, mail and chat. In a terminal, the Run box, the Start menu, a folder window or any app he does not know, he asks before he types or presses Enter, and refuses to paste. In a terminal he also asks before each click. A page could also try to make him open a web address that carries words from your screen. He does not ask before he opens an address, so watch him. He also asks before the buttons and files in a save or open dialog, except Cancel, Close and No, and he cannot type a file name with a dot there. Button names written in look-alike letters, such as small capitals or a D with a stroke, can get past these checks. So can what a Microsoft Store app does, because Brixo counts the shared Store app frame as a common app. No such guard is perfect. Watch him while he works, and do not leave him alone with pages you do not trust.
- "Allow from now on" rules are listed in the Computer tile, card "Computer permissions". You can delete them there. A rule, or the switch "Allow everything" on that card, lets a saved routine press its button without asking. Delete buttons and money pages he knows still ask or stop.

### Turn it on

No copying between computers.

1. On the Hub's computer, open Claude the way you did when you set Brixo up: `cd ~/brixo && claude`.
2. Type: "add computer control to my Brixo". If your Brixo is older, it updates it first. It tells you what the extra can see, turns it on, and shows you a short line and a code. The code works for 10 minutes. Leave that screen open where you can read it, or write both down. If Claude does not know computer control, use "By hand" below.
3. On the Windows computer: press Start, type PowerShell, press Enter.
4. Type the short line from the Hub's screen and press Enter. It looks like `irm https://<your Hub's address>/laptop | iex`.
5. It says what it will install and asks for the code. Type the code, press Enter. Wait for "Connected". The window shows its steps. It takes a few minutes the first time.
6. Right-click the Brixo icon by the clock (it may be behind the small arrow) and turn on "Let Brixo click and type". It stays on after a restart until you turn it off.
7. Say to your Brixo phone: "Brixo, open Notepad on my computer and type hello." If he asks you something first, say "yes" or "no". A teal frame shows on the screen while he works, and he tells you when it is done. A first job can take a minute.

**By hand, without Claude,** instead of steps 1 and 2, in a terminal on the Hub's computer:

```
cd ~/brixo && git pull && hub/setup/install.sh
hub features on laptop
hub laptop
```

The first line updates Brixo. Your settings and data stay. It ends with the word Installed and a short list of what is left.

Before it asks for the code, the Windows computer says: "This installs Brixo's computer control: a small program in BrixoLaptop inside your Windows user folder, and uv, a free tool that sets it up. It starts when you sign in to Windows and adds an icon by the clock. It works with English Windows and English apps only: the checks before Send, Delete and Pay look for English words. Close this window now if you do not want it."

### Nothing happened?

- **Red text right after the short line:** "Check the spelling of the line. Check that Tailscale is on, on this computer, with the same account. Then type the line again. Still red? On the Hub's computer, ask Claude: hub doctor."
- **Wrong, used or old code:** "That code is wrong, used or too old. For a new one, run hub laptop on the Hub's computer." It asks again, up to 3 times. After the third wrong try: "Stopped. Nothing was installed. Get a new code, then type the short line again." The window stays open.
- **Any other answer:** "Your Hub answered with an error (<number>). On the Hub's computer, ask Claude: hub doctor."
- **No https address:** `hub laptop` prints two steps: run `hub serve`, then run `hub laptop`. If `hub serve` prints a `Fix:` line, do that first.
- **He stays quiet after step 7:** is the Brixo icon there? Is "Let Brixo click and type" on? Does `hub doctor` show "Computer control" OK? A first job can take a minute.
- **The Hub is not running:** `systemctl --user restart brixo` (Mac: the line `hub doctor` prints).

**Where the rules are.** Open the Hub page on your phone (to see its address, run `hub serve` on the Hub's computer again), press "Work" in the corner, tile "Computer". With the work extra on: tile "Hours", card "Computer permissions". With no rules the card says: "Nothing is allowed in advance. Brixo asks each time. To add a rule, answer: yes, allow this from now on." Rules are added only by a spoken yes, on purpose. Deleting works from the page.

### Stop

Ctrl+Alt+B stops the job at once, and the banner says so. The next request starts a new job. There is nothing to resume. Turn "Let Brixo click and type" off to stop all clicking and typing. He can still look at the screen when you ask. `hub features off laptop`, typed in a terminal on the Hub's computer, disconnects the laptop completely, also from a distance. Back on: `hub features on laptop`.

### Remove

1. In a terminal on the Hub's computer: `hub features off laptop`.
2. On the Windows computer, press Start, type PowerShell, press Enter. Paste these lines and press Enter:

```powershell
Stop-ScheduledTask -TaskName BrixoLaptop -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName BrixoLaptop -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name LIKE 'python%'" | Where-Object { $_.CommandLine -like '*brixo_laptop.main*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'BrixoLaptop') -ErrorAction SilentlyContinue
if (-not (Test-Path (Join-Path $env:LOCALAPPDATA 'BrixoLaptop'))) { Write-Host 'Brixo is removed from this computer.' }
```

If you don't see that line, restart the computer and paste the lines again.

The icon by the clock is gone. The free tool uv stays, because other programs may use it. The setup log stays in your temp folder.

## Another language

Open **Learn languages** in the Hub app and pick one. Your AI makes the lessons: the language you pick, your answers and your note go to Claude. One language has a ready-made set. [hub/docs/LANGUAGE.md](hub/docs/LANGUAGE.md) tells an AI agent how to add a language that is not in the list.

## Known limits

- Linux is the tested system. The Windows installer exists, but the `hub` command does not work on Windows yet.
- The Hub uses London time for its day.
- Computer control works with Windows only. Mac and Linux are untested: see [the porting page](laptop/PORTING.md).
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
