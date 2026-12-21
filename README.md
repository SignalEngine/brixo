# Brixo

Brixo is a desk robot you build yourself. An old Android phone is its face, ears and mouth. A computer you own is its brain. Say "Brixo" and talk to it.

This repository holds the brain (`hub/`), the Android app (`desk-app/`) and the hoover and heater scripts (`hoover/`). It is free for non-commercial use ([LICENSE](LICENSE)).

## You need

- A computer that stays on. Linux is the tested system. Mac is untested. See "Known limits".
- Node 24 or newer. The installer tries to install it if it is missing.
- An Android phone, Android 12 or newer.
- A free [Tailscale](https://tailscale.com) account. It gives your phone a private, encrypted link to your computer.
- Keys for the AI services you choose. These services bill you for what you use. See [PRIVACY.md](PRIVACY.md) for who gets what.
- An AI coding agent, such as Claude Code. It walks you through setup.
- About 20 minutes.

## Set up

1. Clone this repository, then run `hub/setup/install.sh`. Add `--dry-run` to see every step first.
2. Open the repository in your AI coding agent and say **set up my Brixo**. The agent follows [hub/AGENTS.md](hub/AGENTS.md). It shows the extras, asks which ones you want, and then asks for your keys one at a time. It checks each key with `hub doctor`.
3. Install Tailscale on the phone and sign in with the same account as your computer.
4. Install the Android app. The setup page on your computer shows how.
5. Pair the phone with the QR code on the setup page.

Code 2 on the setup page is the key to your Brixo. Share it with no one.

Run `hub doctor` at any time. It checks each part and prints a fix for each problem.

## Extras

Every extra starts off. You pick the ones you want in step 2. The full list, with what each one needs and costs, is [hub/setup/extras.yaml](hub/setup/extras.yaml).

| Extra | What it does |
|---|---|
| lights | Switch, dim and colour Govee lamps. |
| hoover | Show and control a Tuya robot hoover. |
| heaters | Switch Tuya heaters and set their temperature. |
| mail | Sort and label Gmail, and write draft replies. It never sends a draft. |
| health | Show steps and sleep from the phone's Health Connect. |
| gym | Show workouts from a gym app project you run yourself. |
| language | Practice Russian by voice. |
| reading | Keep your books, your place in each, and your reading time. |
| takeaway | Look up food to order. It never pays. |
| work | Work-session tools that need Claude Code. |
| music | Play music through Spotify. It needs Spotify Premium. |

To add or remove an extra later, ask your agent. It follows the last part of [hub/AGENTS.md](hub/AGENTS.md).

## Another language

Only Russian has lesson data. [hub/docs/LANGUAGE.md](hub/docs/LANGUAGE.md) tells an AI agent how to add another language.

## Known limits

- Linux is the tested system. The Windows installer exists, but the `hub` command does not work on Windows yet.
- The Hub uses London time for its day.
- Setup needs an AI coding agent. There is no setup wizard.
- The phone app is Android only.
- Some extras need accounts or tools this repository does not set up for you: a gym app project (gym), Claude Code (work) and a Spotify developer app (music).

## Your data

Your database stays on your computer. [PRIVACY.md](PRIVACY.md) lists what leaves it.

## Security

[SECURITY.md](SECURITY.md) says how to report a security bug.

## Licences of bundled files

[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) lists the sounds, fonts and word lists that came from other people.
