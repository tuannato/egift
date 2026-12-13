# eGift

**eCash, wrapped into a link.** Pick a wrapper, put XEC inside (and, if you like, one token or NFT), send the link. Whoever opens it takes the money home to their own wallet.

Site: <https://egift.cash> · Licence: MIT, except the pictures of eChan, the eCash community's mascot (`public/wrappers/echan/photo-*.webp`): they are not this project's work, and this licence does not cover them

## How it works

- **The link is the gift.** A gift link carries a 16-byte secret after the `#`. The browser turns it into a key and an eCash address; the giver funds that address from their own wallet (Cashtab). Whoever holds the link can sweep the address to a wallet of theirs.
- **No server, no account.** Guarded links, an advanced kind (one link that hands out many gifts by rules the giver sets, with a rescue line for the giver), are the one exception: a small server on the site's own domain hands their gifts out, and what it holds is in [`docs/security.md`](docs/security.md) under "Guarded links". The site is static files. The part of a link after `#` never reaches any server. Your browser keeps the language you chose, the wrappers you marked as favourites, the looks you saved, a short record of each gift you took home or funded (never its link: the amount, the time, the wrapper and how it was dressed, the wish, and the gift's address, only part of it for a gift you received; for a gift you received, also the network fee and, if it held a token, which token and how much; for a gift you made, also the name you gave it, if any; you can remove a record or switch this off on the same screen), the wallet address you last took a gift home to (shown for you to use or forget; it can be switched off too), whether you pay the recipient's network fee, and whether several gifts made together get a link each (only the word `each`, nothing about any gift), and whether you chose to show a gift's amount before it is opened (only the word `on`); for guarded links, three more entries listed in `docs/security.md`; nothing else is stored by the site. While a gift's page is open its link is in the address bar, so the browser's own history keeps it like any other address, and so does a history that is synced between devices.
- **The chain is read through public Chronik nodes** listed in `src/core/chain/chronik.ts`. The site's Content-Security-Policy allows those hosts, one host for token icons, and nothing else.
- **Wrappers** are data: layered pictures, a timeline, a theme and a short tune, checked by a validator. Some wrappers have a price; it is paid to the project inside the transaction that funds the gift, and a gift whose wrapper was not paid for opens in the default wrapper. The money in a gift is never held back.
- **Donations** are voluntary, from "Support eGift" on the home page, and go to `ecash:qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp` only. A donation unlocks nothing.

## What you should know before using it

- **Anyone with the link can take the gift**, including a chat app or a person the link was forwarded to. A lost link is a lost gift: nobody can recover it. (A guarded link is the exception: there, what must not be lost is the giver's rescue line; see `docs/security.md`.)
- **A gift link is not a wallet.** Take the gift home soon.
- A gift can be locked with a riddle: the answer is needed, together with the link, to open it.
- A gift can wait for a time. Nobody can take it home before its lock, the giver included: the network refuses it. It opens around the time the giver chose, not to the minute (the page says the usual range). It is not a guaranteed payment: the giver still holds the link and can take the gift the moment it opens.
- **An ordinary wallet cannot open a gift that waits for a time**: it is held by a small script, not a plain key. This site opens it, and so does the recovery file (`egift-recover.html`, offered for download on the giver's funding screen and built from this repository), which runs from your own disk when the site cannot be reached. There is no recovery page on the web, and eGift never asks anyone to paste a gift link anywhere.
- **A giver can show the amount before the gift is opened** (a switch on the create step, off by default and remembered once switched, for a link with a riddle, a time or several gifts). Everyone who sees that link then sees the amount, the total still there for a link of several gifts (kept current as transactions arrive), and the name of a token the giver put in, once the page has checked the token is the giver's. The picture beside a token comes from one outside icon host, which then learns that token's id before the gift is opened. A link made without the switch shows none of this. The recovery file opens the links made up to its own date; the funding screen offers the current one.
- How it is built to keep a gift safe, and what others can see, is in [`docs/security.md`](docs/security.md).

## Run it

Node 22.22 and pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

The dev server is at `http://localhost:5183`. Add `?demo` to the address to try everything with pretend money and no network.

```bash
pnpm test
```

```bash
pnpm build
```

`pnpm build` runs the tests, checks every wrapper picture, type-checks, bundles into `dist/`, and writes one page per wrapper so that a shared link shows that wrapper's card.

## Layout

| Path | What |
|---|---|
| `src/core/` | Keys, links, transactions, the chain client. No DOM. |
| `src/stage/` | The wrapper format, its validator and the player. |
| `src/wrappers/` | The wrappers that ship, their prices, their tunes. |
| `src/ui/`, `src/styles/` | Screens, sound, the capsule, and their styles. |
| `src/i18n/` | Thirteen languages. Vietnamese and English are the source; the others are machine translations. |
| `public/wrappers/` | Wrapper art (generated by `scripts/art/*.gen.mjs`). |
| `public/og/`, `public/thumbs/` | Share cards and small stills of each wrapper (drawn by `scripts/og-cards.mjs`). |
| `scripts/`, `dev/` | Art generators, build checks, and dev-only preview pages. |
| `docs/` | Security notes. |
| `vendor/` | Pinned copies of the eCash libraries the app is built with. |

## Promises the tests keep

- A link that was sent keeps opening: a shipped wrapper id is never removed or renamed, and the same link always names the same address (`src/wrappers/forever.test.ts`).
- No key exists before "Create" is pressed; the key never goes to storage, a request, a title or a log.
- Text from a link or from the chain reaches the page as text only.

## Contributing

Issues and pull requests are welcome. If you find a way to lose or take someone's gift, please report it privately first (open a GitHub security advisory on this repository).

