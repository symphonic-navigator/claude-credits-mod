# credits

A Claude Code mod that keeps your remaining **Higgsfield** credits and **ElevenLabs** characters in view while you work.

## What it shows

- A **Credits** pane: Higgsfield credits, plan and free generations; ElevenLabs characters left (with a bar), tier, reset date and any overage.
- A status line entry, e.g. `HF 1,185 cr · 11L 224k chars`.

## How it updates

- On session start, then every 10 minutes.
- Right after any Higgsfield or ElevenLabs tool call that spends credits (generations, upscales, voice design, …).
- On demand: the pane's **Refresh** button (hotkey `r`) or the `/credits` command.

## Setup

No API keys. It reads the balances through the Higgsfield and ElevenLabs connectors the session already has (`balance` and `account_get_usage`), with their own sign-in. If a connector is missing or signed out, the pane says so and keeps the last known value.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install credits --marketplace symphonic-navigator/claude-credits-mod
```

From a shell:

```
claude plugin install credits --marketplace symphonic-navigator/claude-credits-mod
```

In the desktop app: click **+** next to the prompt box → **Plugins** → **Add marketplace** with `symphonic-navigator/claude-credits-mod` → **Add plugin**.

The repository is private, so the machine needs a git credential for github.com (an SSH key, or `gh auth login` followed by `gh auth setup-git`); the install does not prompt for one.

## Development

```
claude plugin validate .
claude plugin test .
```

## License

GPL-3.0-or-later
