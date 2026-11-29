# hermes-claude-usage-bar

A [Hermes Agent](https://hermes-agent.nousresearch.com/docs) desktop plugin that shows your Claude subscription usage in the status bar, one window next to the other:

```
5h 42% · 7d 18% · Opus 9% · $1.20
```

- **One value per usage window** that Anthropic reports for your Claude login (5-hour session, weekly all models, any model-specific weekly limit). Nothing is hard-coded: new windows appear automatically.
- **Colours:** green up to 60 %, yellow above 60 % up to 80 %, red above 80 %.
- **Hover** for the plan, each window's reset time and countdown, a pace projection ("at this pace full in ~6h, before the reset"), extra-usage spend and the age of the data.
- **Extra-usage spend** appears in the bar once anything has been spent this month.
- **Notifications** when a window passes 80 % and when it resets.
- **Click** opens the quota plugin's detail page.
- **Stale data fades** when it is older than 15 minutes.

## Requirements

- Hermes desktop app (or the web app, which loads the same desktop plugins).
- The [quota plugin](https://github.com/rarf/hermes-quota-plugin) with a working Anthropic (Claude) account. This plugin only reads quota's cache through `hermes quota status --json --cached`; it never calls Anthropic itself and never reads credentials.

> Extra-usage amounts are correct from the quota version that includes
> [rarf/hermes-quota-plugin#120](https://github.com/rarf/hermes-quota-plugin/pull/120).
> Older versions show them 100× too high (cents read as dollars).

## Install

```bash
git clone https://github.com/AndreaB321/hermes-claude-usage-bar \
  ~/.hermes/desktop-plugins/claude-usage-bar
```

Then reload desktop plugins in Hermes (command palette → **Reload desktop plugins**).

If quota's own status-bar chip also shows Claude, hide Anthropic in quota's provider picker to avoid seeing it twice.

## How it works

Every 60 seconds the chip reads quota's cached status. If the cache is older than 5 minutes it asks quota to refresh; quota shares one Anthropic payload per login, so this adds no extra requests. Notification state is kept in `localStorage` under `claude-usage-bar:notified`.

## Licence

[MIT](LICENSE)
