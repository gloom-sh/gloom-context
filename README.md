# Context for Gloom

A [Gloom](https://gloom.sh) plugin for [Context](https://www.tradeincontext.com), a trading platform that builds,
tests and runs rule-based strategies and reports every result straight, losing ones included.

- **CTX** and **CXR** read Context's public data. They need no account.
- **CXA** and **CIR** read your own Context account through a read-only token that you connect once and can revoke.

## Install

```
gloom install tradeincontext/gloom-context
```

Restart Gloom after installing. Requires Gloom 0.20.0 or newer.

## What it adds

### Open in Context

Opens a symbol on Context's chart in your browser, at `https://www.tradeincontext.com/charts?symbol=<SYMBOL>`.
There are four ways, fastest first:

- Type `CX NVDA` in the command bar and press Enter. Any symbol works, and nothing needs to be selected.
- Press **Ctrl+Shift+X** to open the focused pane's ticker. You can change the key in Help > Shortcuts. In the quote
  monitor the pane's ticker is its first symbol, so there the key opens the command bar on `CX ` for you to type one.
- Select a ticker, then pick **Open in Context** under Actions in the command bar.
- Right-click a ticker in a watchlist or portfolio.

The action is hidden for anything Context can't chart: indexes (`^VIX`), futures (`ES=F`), FX, crypto and non-USD
listings.

### CTX: Context Forward Tests

Context's four house strategies, each traded forward from the date it was published. Every row shows:

- the start date;
- the trade count so far;
- a one-line result.

A record below its floor is marked **THIN SAMPLE** and shows no win rate. `o` opens Context's strategies page.

### CXR: Context Market Read

Two tiles, refreshed each minute:

- **Market regime.** RISK ON, DEFENSIVE or NEUTRAL, from the top three sectors by 15-minute strength against SPY, with
  the sectors flowing in and out. Reads taken after the close are marked "after hours, thin trading".
- **SPY tape.** The last 2-minute move as a multiple of a normal move for that minute of the day, with Context's verdict:
  normal, unusual (12x), extreme (20x) or stale. While the pane is open, Gloom notifies you once per bar when Context
  calls a fresh bar unusual or extreme. The tile says that SPY moved, never why.

### CXA: Context: My Desks

Your own Context account: armed strategies, forward records and open positions. Needs a Context account.

- **Connect.** Press `c`. The pane shows a code. Press `o` to open tradeincontext.com/connect, sign in and allow Gloom.
- **What the token can do.** The plugin then holds a read-only token (scope `read:account`). It cannot arm a strategy,
  place a trade or change a setting.
- **Where the token is kept.** In the plugin's state in Gloom's local database on this machine. That store is not
  synced to Gloom Cloud, and it is not encrypted.
- **Ending it.** `x` forgets the token on this machine. To end it on Context too, revoke it under Connected apps.
  Context also ends it when you sign out everywhere or change your password, and the pane then asks you to connect
  again.
- **Desktop app and terminal only.** In Gloom's browser version a plugin's requests pass through Gloom Cloud's proxy,
  so the pane refuses to connect there.
- **Forward records.** A rate shows only once Context says that version has reached its floor. Below it, the pane shows
  THIN SAMPLE.
- **Refresh.** Once a minute. Broker positions are read only if Context has already loaded your broker, and at most
  once every 15 seconds.
- **Privacy.** What the pane shows (your email, desks and positions) is ordinary pane text. Anything that can read
  Gloom's panes, such as Gloom's remote and assistant tools, can read it too. The token itself is never shown.

### CIR: Context: Circuit

Your armed intraday strategy, drawn live by Context's Circuit, with today's replay. Desktop app only.

- It uses the token you connected in CXA. Without one, the Circuit shows its signed-out state.
- The frame is Context's data-free `/embed/circuit` page. The pane reads your engine room with the token and posts the
  result to the frame, addressed to tradeincontext.com only. The token never enters the frame.
- Refreshes every 5 seconds, and backs off when Context asks it to.

## Honesty rules this plugin keeps

- Every figure is copied from Context. The plugin computes no win rate, average or total of its own.
- A floor counts as met only when Context says so.
- A card that fails to load is left out and counted in the footer, never drawn as zero.

## Network access

Every request goes to `www.tradeincontext.com` and nowhere else.

## Develop

```
bun install
bun test
bun x tsc --noEmit
```

The tests run against copies of Context's live responses in `fixtures/`. If a response changes shape, its reader in
`client.ts`, `market.ts` or `account.ts` has to follow.

`gloom plugin link .` fails on Windows without symlink rights. Copy the source files into
`%USERPROFILE%\.gloomberb\plugins\gloom-context\` instead, run `gloom plugin doctor context`, and restart Gloom.

## Not included

Placing orders through Context from Gloom.

## License

MIT. See [LICENSE](LICENSE).
