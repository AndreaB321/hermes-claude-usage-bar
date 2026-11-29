# hermes-claude-usage-bar

> **An add-on for the [quota plugin](https://github.com/rarf/hermes-quota-plugin).**
> It does not fetch anything on its own: it displays the Claude data that quota
> already collects. Install and configure quota first.

A [Hermes Agent](https://hermes-agent.nousresearch.com/docs) Desktop plugin that shows your Claude subscription usage in the status bar, one window next to the other:

```
5h 42% · 7d 18% · Opus 9% · $1.20
```

- **One value per usage window** that Anthropic reports for your Claude login (5-hour session, weekly all models, any model-specific weekly limit). Nothing is hard-coded: new windows appear automatically.
- **Colour scale:** a continuous green → yellow → red blend (green up to 50 %, yellow at 70 %, red from 90 %), built from the theme's own colours.
- **Hover** for the plan, each window's reset time and countdown, a pace projection ("on pace: ~92% by the reset"), extra-usage spend and the age of the data. Values in the popup use the same colour scale.
- **Extra-usage spend** appears in the bar once anything has been spent this month.
- **Notifications** when a window passes 90 % and when it resets.
- **Click** opens quota's detail page.
- **Stale data fades** when it is older than 15 minutes.

## Requirements

- Hermes Agent `>= 0.23.0`, Desktop app or web app (both load Desktop plugins).
- The **quota** plugin `>= 3.0.0` with a working Anthropic (Claude) account. `plugin.yaml` declares it in `requires_plugins`; without it the chip shows `Claude –` and the reason on hover.

> Extra-usage amounts are correct from the quota version that includes
> [rarf/hermes-quota-plugin#120](https://github.com/rarf/hermes-quota-plugin/pull/120).
> Older versions show them 100× too high (cents read as dollars).

## Install

```bash
hermes plugins install quota                       # if not installed yet
hermes plugins install AndreaB321/hermes-claude-usage-bar
```

Then reload Desktop plugins (command palette → **Reload desktop plugins**).

If quota's own status-bar chip also shows Claude, hide Anthropic in quota's provider picker to avoid seeing it twice.

## What it does on your machine

- Runs `hermes quota status --json --cached` through the Desktop SDK (`cli.exec`) every 60 seconds.
- When quota's cache is older than 5 minutes, runs `hermes quota refresh`. Quota shares one Anthropic payload per login, so this adds no extra requests to Anthropic.
- Stores notification state in the renderer's `localStorage` under `claude-usage-bar:notified`.
- Makes **no network calls**, reads **no credentials** and **no files**, and starts no background processes. Everything goes through quota.

## Licence

[MIT](LICENSE)
