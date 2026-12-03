# Security notes

eGift is beta software: use small amounts.

## The model

- A gift is an ordinary eCash address whose key is derived, in the browser,
  from a 16-byte random secret carried after the `#` of the link (and, for a
  riddle gift, from the answer as well: PBKDF2-SHA256, 600,000 rounds, salted
  with the secret).
- A gift that waits for a time is held by a small script instead of a plain
  key: `<lock time> OP_CHECKLOCKTIMEVERIFY OP_DROP <key> OP_CHECKSIG`, paid
  to as a P2SH address. The network refuses any spend before the lock time,
  so nobody can take the gift earlier, the giver included. The lock time is
  written in the link, and a link with another time names another address.
  The network compares the lock time with the median time of the last eleven
  blocks, so a gift opens a while after its lock: about fifty minutes as a
  rule, measured on the chain in November 2026. The page sets the lock that
  much before the time the giver chose, and calls the opening time
  approximate.
- An ordinary wallet cannot take such a gift home, because it needs the
  script. The site does it, and so does the recovery file
  `egift-recover.html`, built from this repository and offered for download
  on the giver's funding screen. It runs from disk, works for every kind of
  gift, and gives a signed transaction to the address you type, never a key.
  There is no recovery page on the web.
- **Whoever has the link can take the gift.** That includes the giver, any
  chat app or person the link passed through, and anyone who sees a screenshot
  of it. A lost link is a lost gift.
- The site is static. The fragment never reaches a server. No key exists
  before "Create" is pressed, and no key, link or secret is written to
  storage, a request, a title or a log; a wallet address is never put in a
  title or a log. Browser storage holds the chosen
  language, a list of favourite wrappers, the looks you saved, and
  short records of gifts taken home or funded (never a link). A record is written once the gift is home,
  or once it is seen funded; the screen says so, with a button that removes
  it and a switch that stops records being written at all. Storage also
  holds the wallet address a gift was last taken home to, written once that
  gift has arrived. The page never fills it in: the take-home screen shows
  it shortened, with a button to use it, a button to forget it and a switch
  that stops it being kept. Three more words may be stored: that the giver
  switched off paying the recipient's network fee, that several gifts
  made together should get a link each rather than one link for all, and
  that the giver chose to show a gift's amount before it is opened.
- A paid wrapper is shown only when the chain holds its stamp: a funding
  transaction with a marker `EGIF 00 10` (one gift), `EGIF 00 11` (two to
  nine gifts named) or `EGIF 00 12` (every gift the transaction funds with
  at least 10 XEC, in a transaction of at most 103 outputs, when it is the
  gift's oldest coin, or its first payment in its history), which pays the
  wrapper's price to its maker. These readings are forever: a page to come
  never reads a stamp already sent more loosely. A higher cap, or any other
  meaning, gets a new action byte.
- The chain is read through the public Chronik nodes listed in
  `src/core/chain/chronik.ts`; the Content-Security-Policy allows those hosts
  and one host for token icons, nothing else.

## How it was checked

The code was reviewed internally in three passes (the money core; the network
layer and the build; the interface) and exercised end to end, in November
2026. It has not been audited by an outside firm. The test suite pins the
properties above, among them: no key before "Create", nothing secret in
storage, text from a link or the chain shown as text only, and a link that
was sent keeps naming the same address.

## What others can see

- The chain is public: anyone can see that an address received and sent XEC.
  A gift in a paid wrapper is funded by a transaction that also carries a
  small marker naming the wrapper, so such an address can be recognised as an
  eGift gift.
- A gift link's path names its wrapper (`/snowbox/`), so the host and a chat
  app that draws a preview learn which wrapper a link uses. They never see
  the part after `#`.
- A record kept in your browser holds the amount, the time, the wrapper and
  how it was dressed, the wish, and the gift's address (only part of it for a
  gift you received), never the link. For a gift you received it also holds
  the network fee and, if the gift held a token, which token and how much.
  For a gift you made it also holds the name you gave it, if you gave one,
  and its place among gifts made together ("3/9", "12/45"). Anyone who uses the same
  browser can read these. The browser keeps up to 400 records of gifts made;
  a tab of an older page still open keeps only 200 when it next writes the
  list, and drops a place it cannot have made (past its own maximum): what it
  drops is gone from this browser for good.
- While a gift's page is open, its link is in the address bar. The browser's
  history keeps it like any other address, and a history that is synced
  between devices carries it there too. Open a gift on a device you trust,
  and take it home before you leave the page.
- On the screen where a gift is opened and in the list of gifts sent, a
  package's short reference opens explorer.e.cash in a new tab; so do a
  token's id and the "see the transaction" button. That site then sees which
  address or transaction you asked about, as any site you visit would. It is
  told nothing about this page, and a gift's link is never part of what is
  opened. On the giver's own "created" screens the reference copies the
  package's address instead.
- Several gifts made together, up to the page's maximum (100 today), are funded by one transaction, so
  anyone can see on the chain that they belong together. With a paid wrapper
  the wrapper is paid once in it: for two to nine gifts its marker also lists
  the address of each gift (`EGIF 00 11`, as before); for ten or more it
  names only the wrapper (`EGIF 00 12`) and counts for every gift the
  transaction funds first. A page from before this release does not read
  `EGIF 00 12`: a tab of such a page still open shows such gifts in the
  default wrapper (the money is not affected).
- The funding screen asks the giver to pay again only for a gift that the
  funding transaction itself, read whole, does not pay: a node that answers
  late or wrongly that an address is empty never leads to a second payment.
  If that transaction cannot be read, nothing more is asked for.
- One link for more than nine gifts (up to the page's maximum, 100 today, never
  with a riddle) says how
  many gifts it holds. A page from before that release refuses such a link
  as made by a newer page rather than show only nine of them. In the same
  way a page or recovery file from when the maximum was 45 refuses a link of
  46 to 100 gifts as made by a newer page, rather than show only part of it:
  keep the recovery file that the funding screen offers with each package. Whoever opens
  it is given one of the gifts still there by chance, not the first, so
  opening the link again (a reload) may land on another gift.
- A wallet that refuses so long a request: for more than nine gifts, with
  nothing funded yet, the giver may split the payment, for good, into
  payments of up to nine (each with its own `EGIF 00 11` marker and price).
  It is offered only 90 seconds after the wallet was last opened with the
  long request and once a full read begun after that found nothing; the giver
  is told to close the wallet tab that holds the long request first, since
  both being sent funds the gifts twice. Should the long payment land after
  all, every block is locked. Each payment is sent from the giver's own tab:
  one not sent before that tab closes or reloads cannot be sent from the page
  later; gifts already funded stay in the links that were saved.
- The list of links you download for several gifts is plain text. Whoever
  reads the file can take every gift in it.
- With one link shared by several people, each person's answer is the only
  thing between the others and their part. One link for several gifts
  without a riddle has no such thing: whoever has the link can open it again
  and take another part, as the page tells the giver.
- Once a gift that waits for a time is taken, its script is on the chain, and
  with it the lock time: such a gift can be recognised for what it is.
- A gift that waits for a time shows a real balance that cannot be taken
  yet. It is not a guaranteed payment: the giver still holds the link and can
  take the gift the moment it opens. The page says so wherever it shows one.
- The link of a riddle gift names the gift's address, so that the page can
  say whether the gift is still there before anyone answers. Whoever has the
  link can therefore look that address up on the chain: what it holds, and
  when it was funded or taken. Nobody signs a link, so what a link says about
  a gift's status is only as good as the hands it passed through. The giver
  can leave the address out ("Hide the gift's status") when making the gift.
  One link that holds several gifts names the address of each of them in the
  same way, unless the giver hides it: whoever has the link can see how many
  gifts there are, what each holds, and which were taken.
- A giver can also choose "Show the amount before opening" (off unless
  switched on, for a link that has a riddle, a time or several gifts). The link
  then carries one more mark, and the first screen says what the gift holds
  before anyone has answered or the time has come: the amount (for a link of
  several gifts, what the gifts still there hold together, kept up to date as
  transactions arrive at their addresses), and, when the gift holds a token the
  giver put in, that token's amount and name. Everyone who sees the link sees
  this, which is why it is a choice and not the default. It changes no key and
  no address. A link made without it shows none of it. Nothing about a token is
  shown until the page has checked that the token came from the giver's own
  transactions; a token that did not, and a name that passes itself off as
  money, are never named. The picture beside a token is fetched from the
  one outside icon host, and only for a token shown by name: that host then
  learns which token the page is showing, before the gift is opened, and, as
  any site does, the viewer's IP address and browser. The page sends no
  referrer, so the host is not told the link. A link with the mark is
  refused as one made by a newer page by a recovery file or a page older than
  this feature: the recovery file opens the links made up to its own date, and
  the funding screen always offers the current one.

None of this gives access to a gift.

## Reporting

If you find a way to take or lose someone's gift, please report it privately
first: open a security advisory on the GitHub repository.
