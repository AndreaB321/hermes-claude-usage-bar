# hermes-claude-usage-bar

> **An add-on for the [quota plugin](https://github.com/rarf/hermes-quota-plugin).**
> It does not fetch anything on its own: it displays the Claude data that quota
> already collects. Install and configure quota first.

A [Hermes Agent](https://hermes-agent.nousresearch.com/docs) Desktop plugin that shows your Claude subscription usage in the status bar, one window next to the other.

![Claude Usage Bar: status-bar chip with the hover popup open](docs/images/statusbar.png)

<sub>Illustration with sample data, rendered from the plugin's own colour code on a dark theme. Not a screenshot of a real account.</sub>

- **One value per usage window** that Anthropic reports for your Claude login (5-hour session, weekly all models, any model-specific weekly limit). Nothing is hard-coded: new windows appear automatically.
- **Colour scale:** each value (`5h 76%`) is coloured on a continuous green → yellow → red blend: green up to 50 %, yellow at 70 %, red from 90 %. The colours come from the theme's own palette, and on dark themes they are lifted slightly so they stay bright.
- **Hover popup** with the plan, each window's reset time and countdown, a pace projection ("on pace: ~81% by the reset", or a red "⚠ at this pace full in ~35m, before the reset"), extra-usage spend and the age of the data. The percentages and the spend in the popup use the same colour scale. On dark themes the popup stays dark (it uses the theme's popover colours instead of Hermes's inverted tooltip); light themes keep the standard tooltip.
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
- While Desktop is open, runs `hermes quota refresh` whenever quota's cache is older than 5 minutes. This re-checks **every provider the quota plugin is set up for**, not only Claude; see [quota's README](https://github.com/rarf/hermes-quota-plugin#readme) for what each check sends. Anthropic usage is shared per login, so this adds no extra requests to Anthropic.
- Stores notification state in the renderer's `localStorage` under `claude-usage-bar:notified`.
- Makes **no network calls of its own**, reads **no credentials** and **no files**, and starts no background processes. Everything goes through quota.

## Licence

[MIT](LICENSE)
