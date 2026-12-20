# Security notes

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
  of it. A lost link is a lost gift. A guarded link is the one exception to
  both sentences: its posted link takes gifts only through the guard, and what
  must not be lost is the giver's rescue line (see "Guarded links").
- The site is static, with one exception: a guarded link is handed out by a
  small server on the page's own domain (see "Guarded links"). The fragment never reaches a server. No key exists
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
  Guarded links add three entries, `gift.seat`, `gift.guard` and
  `gift.big`, described under "Guarded links".
- A paid wrapper is shown only when the chain holds its stamp (before a
  guarded link's gift is handed out, see "Guarded links"): a funding
  transaction with a marker `EGIF 00 10` (one gift), `EGIF 00 11` (two to
  nine gifts named) or `EGIF 00 12` (every gift the transaction funds with
  at least 10 XEC, in a transaction of at most 103 outputs, when it is the
  gift's oldest coin, or its first payment in its history), which pays the
  wrapper's price to its maker. These readings are forever: a page to come
  never reads a stamp already sent more loosely. A higher cap, or any other
  meaning, gets a new action byte.
- A voluntary donation, from "Support eGift" on the home page, goes to
  `ecash:qpx5prg4egjlzyke989u3n8vj46996y59cavnw7vzp` only: never the
  address that receives wrapper prices and fees. A donation unlocks nothing,
  and the page sends the amount to no server of its own and keeps no record
  of it.
- The chain is read through the public Chronik nodes listed in
  `src/core/chain/chronik.ts`; the Content-Security-Policy allows the page's
  own origin, `https://api.egift.cash` (the guard's own host under the same
  domain; a guarded link's guard answers on one of the two, see "Guarded
  links"), those nodes and one host for token icons, nothing else.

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
  and its place among gifts made together ("3/9", "12/45"); for the gifts of
  a guarded link, also the giver's rule and the day the guard forgets the
  link (see "Guarded links"). Anyone who uses the same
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
  and take another part, as the page tells the giver. A guarded link is such
  a link with a server between: there the posted link is given a gift at a
  time, by the giver's rule (see "Guarded links").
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
- A guarded link is handed out by a server, the guard. It learns when a
  browser asks for a gift and from which network (kept as a keyed hash
  only), and it knows which gift it handed to that network; the record of
  such a gift made also holds its rule. What the
  guard holds, sees and keeps is under "Guarded links"; by itself it opens no
  gift.

None of this gives access to a gift.

## Guarded links

A guarded link is offered by the create step since December 2026
(`GUARDED_LINKS` in `src/core/gate.ts`). It was written after the review
described above and was not part of it. The guard runs on the site's host: a
function under `/api/guard/` and a database there, with a switch of its own
by which the operator can stop it.

What it is:

- One posted link for 2 to 100 gifts (the guard takes up to 1000; a link of
  more than 100 has no draw and no board), handed out one at a time by a small
  server on the page's own domain, the guard. The gifts are the ordinary gifts
  of one shared link (never with a riddle or a lock time): their keys come
  from a 16-byte root secret, and they are funded like any gifts made
  together.
- The root link is never posted. The giver keeps it as the rescue line:
  `egift-rescue:` and then the root link's part after `#`. Put after the `#`
  in the address bar, or pasted into the recovery file, it is the root link
  again and opens every gift, with no server. **Whoever has the rescue line
  can take every gift, past the guard: keep it safe, and show it to nobody.**
  The page shows it as text to copy or download, never as a link, a QR code
  or something to share.
- The posted link carries a second 16-byte secret, made fresh at every press
  of "Create". It is the key of no gift. Each gift's private key is sealed
  (AES-256-GCM) under a key that comes from that secret, and from the
  password when the giver set one. A seal is tied to its link, the gift's
  number and the gift's address. The sealed keys are left with the guard
  only after the gifts are paid: before paying, the page only asks the guard
  whether it would take such a link now, and for what fee. Then the page
  sends the sealed keys with the transactions that paid the gifts, and the
  guard reads those transactions on the chain; it takes the link only when
  they pay every gift and the network has made them final. One payment funds
  one guarded link.
- The guard may ask a fee for a new link, paid to the project's address in
  the same payment as the gifts (with a paid wrapper, in its price's output).
  It is asked when the giver's network made many guarded links in the last
  hour, or when the guard's room for links is nearly full. The fee is no part
  of any gift. If the tab closes, or the guard is down, after the payment and
  before the guard took the link, the gifts come back with the rescue line and
  the fee does not; the funding screen says so.
- The page talks to the guard by POST to `/api/guard/…`, on its own origin
  or on the guard's own host under the same domain, `api.egift.cash`; that
  host hears the request, and no other site may read its answers. Either way
  there is no cookie and no referrer. The part after `#` is still never
  sent.
  What is sent comes from it: the link's name at the guard (16 bytes), a
  proof of having the link, a proof of having the password, and the seat (see
  below).
- The recovery file never talks to the guard. It reads the rescue line and
  refuses a posted link.

What the guard holds, and what protects the gifts:

- For each link: the sealed keys, the hash of each gift's public key (its
  place on the chain), the giver's rule, and the SHA-256 of three proofs (of
  the posted link, of the password, of being the giver). It is never sent the
  posted secret, the root secret, the password or a key, and the hashes it
  holds cannot make a proof. By itself it opens nothing.
- **The gifts are protected by two things kept apart: the guard's data and
  the posted link.** Neither opens a gift alone. A posted link is put where
  many can read it, so the guard's data is the part that is kept.
- A password is a third thing: the sealing key then comes from the posted
  secret and the password together, through the riddle's slow hash. Choose a
  long password; a short one is weak. The guard counts wrong passwords for
  each network at each link, and a network that used its tries up waits a
  while, right or wrong alike: ten minutes, or six hours once it has used up
  a larger allowance. A browser that already holds a gift at that link (one
  it was handed, or one a draw keeps for it) does not wait the ten minutes
  when it sends the right password; the six hours hold it as they hold
  everyone, and its wrong passwords are counted too.
- A password is one password for everybody: whoever was told it can pass it
  on, and it does not tell one person from another. It is counted after the
  same folding a riddle's answer gets (case, accents and extra blanks are
  dropped). It does nothing against the rescue line.
- The guard and the page are served by the same operator, from the same
  domain: the guard adds data kept on a server to what that operator is
  trusted with, not a second party. The server is trusted to hand the gifts
  out fairly, by the giver's rule; it can never take a gift by itself.
- When the transactions that paid a link carry a paid wrapper's stamp for
  every gift, the guard keeps that wrapper's name with the link and tells it
  with the link's counts. The screen before a gift is handed out then shows
  the paid wrapper on the guard's word; the gift's own screen still reads its
  stamp on the chain.

What the guard sees and keeps:

- The network address of whoever asks. The guard's code is given it by the
  host and keeps only a keyed hash of it, under a secret of the server, never
  the address. In a link's record that hash is made from the link's name and
  the address together, so one network has another name at every link. The
  host in front of the guard sees the address itself, as any web host does.
- The seat: a browser's name at one link, 16 bytes made from random bytes the
  browser keeps and the link's name. It differs from link to link, so the
  guard cannot tie two links to one browser by it.
- In a link's record, beside what is listed above: for each gift, when it was
  first handed out and to which seat (two at most); for each seat that was
  handed a gift, the hash of its network, and where each round is counted for
  itself, the round of its last gift (and, where a browser may have several,
  how many it had in that round); gifts promised by a draw, with seat
  and network hash, until the promise ends; the transactions the giver's
  page named as the ones that paid for the gifts; the secret order the
  gifts go out in; and, where the payment was stamped for it, the paid
  wrapper's name. A seat that was handed nothing is not in the record. Those
  who wait in a draw are listed, seat and network hash, until the draw is
  made. While many ask at once, those who wait for their turn are listed the
  same way; that list is erased by the next sweeps.
- Short counts, each under a network's hash: wrong proofs of a link, new
  links, and wrong passwords. A count is no longer counted when its time is
  over, and is erased by the next sweep.
- Which gift went to whom. No request to the guard names a wallet address,
  and the guard is not told where a gift is taken home to. But its record
  says which gift each seat, and so each network, was handed, and the chain
  shows anyone where that gift then went. So the guard can put a network
  address and a wallet together, and the receiver's screen says so: the
  server sees your network address and which gift it handed you, and where a
  gift goes is public on the chain.
- The guard's code writes no log.
- How long. A link's record is forgotten 400 days after the link was made,
  whatever it still holds; the giver's page says the day. After that the
  posted link opens nothing, and what is left opens with the rescue line
  only. Sooner: 7 days and one hold after the end the giver set, where there
  is one (below); 3 days after the last gift is known gone; at once when the
  giver took every gift back before anyone was handed one (seen when the
  guard next reads the link: an hour, a day and a week after it was made, or
  when someone asks); and, while the guard's room for
  links is more than 80% full, 7 days after a link's start when nobody
  opened it: no gift it handed out was taken home (its posted link then
  opens nothing; the gifts stay with the rescue line). A link made before
  the guard took only paid links, and never seen paid, is forgotten 2 hours
  after it was made. In these sooner cases a tombstone stays: the link's
  name and the time it was made, nothing else. A tombstone stays until the
  400 days are over, or until the guard's room for records is full and it
  is among the oldest. A record whose time is over is no longer answered. It is
  erased when someone asks about it, or by a sweep that runs after some of
  the guard's answers: while nobody visits at all, erasing waits for the
  next visitor.
- Where. The records are rows of one database at the site's host, reached
  only by the guard. The guard keeps a limit on how many links it holds; at
  the limit it takes a new link only with its fee, a little past the limit,
  and then none, and the links it has go on working. Beside each link it
  keeps the ids of the transactions that paid it.
- The guard reads the chain through Chronik nodes, the same list the page
  asks: the gifts' addresses, and the transactions that paid for them. Those
  nodes see what it asks. When one node does not answer the next is asked;
  what the node that answers says of an address is believed, as the page
  believes it.

The giver's rule, and what each part is for. The rule is kept at the guard,
not in the link. Anyone with the posted link can read it there, except the
password itself.

- When: from the moment the gifts are paid; from a set time; or in rounds
  from a set time, 1 to 1000 gifts every round, a round every minute to every
  24 hours. The set time (the first round, with rounds) is at most 60 days
  after the link is made; a plain timed link has no such limit. Rounds are
  what stops all gifts going at once, and they leave
  some for people who come late. A set time is not a lock on the chain: only
  the guard waits, and the giver can take the gifts back with the rescue line
  at any time.
- The draw: off, or 10 to 600 seconds, only with a set time or rounds, and
  shorter than a round. Everyone who asks within that time after a release
  is put in an order made by chance, so the fastest finger or network does
  not win. A network gets no more seats in a draw than the gifts it may
  still be handed. A winner is promised a gift and has, from the draw's end,
  the time the giver chose (below) to come for it; the page asks by itself
  while it is on the screen.
- The most gifts for one network: 1 to 100. It is a limit for each network,
  not for each person. People who share a network (an office, a school, a
  mobile carrier) share its limit, and some of them may be turned away. It
  does not stop someone who uses many networks. Where each person must get
  exactly one gift, a link for each person does that.
- One gift for a browser, or no limit for a browser. With one (the usual
  choice), a browser is handed one gift at the link. With no limit, which may
  be chosen only where a network may have more than one, a browser may have
  one gift after another, and the number for its network is the only limit:
  all the browsers on that network share it. Either way a browser holds one
  gift at a time. A browser is not a person: one person may use several.
- With rounds, two choices more. The number for one network, and the one gift
  for a browser, hold for the whole link, or are counted anew in each round.
  And what is left one gap after the last round began either stays under
  those limits, or may be had by whoever comes, one gift at a time and with
  no number for a network, or is handed to nobody new ("stop"): from then on
  the guard hands out only what it already owes (a draw's promise, a gift in
  the stead of one it handed to two), and what is left stays for the giver
  to take back with the rescue line. A gift handed just before the stop is
  still kept for its receiver for the time the giver chose; the giver's page
  says to wait that long before taking everything back. Links made without
  these choices keep the limits for the whole link.
- Without rounds, an end: a moment from which nobody new is handed a gift,
  at least an hour and at most 60 days after the hand-out starts. A new link
  starts with an end 3 days after its start; the giver may pick another
  length (1 or 3 hours, 1, 3 or 7 days), a date and time, or no end. From
  the end on, the guard hands out only what it already owes, as after
  "stop", and what is left stays for the giver to take back with the rescue
  line. A gift handed just before the end is still kept for its receiver;
  the giver's pages say to take everything back only two holds after the
  end, and ask once before then. The end is not a lock on the chain: the
  giver can take the gifts back before it. It is part of the rule, so a server that does not know it
  refuses the rule before anything is paid.
- How long a gift is kept for the person it was handed to: 1, 3, 15 or 30
  minutes, 15 unless the giver chooses another. A draw's winner has the same
  time to come for the gift.
- The password: see above.
- What receivers may see of the gifts: the address of every gift, each
  marked handed out or not, unless the giver chooses less; or only the
  addresses of the gifts handed out; or only how many there are and how many
  are left. A link of more than 100 gifts shows only the counts. With an address anyone can read
  on the chain what that gift holds, whether it was taken, and where it went.
  **This is shown to anyone who has the posted link, password or not.** The
  list names no seat, no network and no time. Whatever the giver chose, a
  receiver who is handed a gift is told the address of every gift of the
  link, so that the page never sends a gift to another gift of the same
  link.

Fairness:

- Every link hands its gifts out in an order of its own, made by chance when
  the link is made and never shown. So chance decides who gets a large gift,
  not the gifts' numbers. No request can name the gift it wants.
- The same seat asking again is given the same gift. A gift is held for the
  seat it was first handed to for the time the giver chose: take it home
  within that time.
- After that, and only when no other gift is free, a later comer may be
  handed the same gift as well. Someone who comes while every gift is handed
  out and one is still kept is told when to ask again; that promises nothing.
- A holder whose gift went to the other holder may be given another, once,
  where a gift nobody holds is left.
- Where the giver chose that a round, or the time after the rounds, brings a
  seat another gift, or that a browser may have several: the seat is handed
  one only once the gift it had is read on the chain as gone, and only one
  that nobody was ever handed. Those who come for their first gift may also
  be handed a gift whose time ran out; one who comes for another is not.

What the browser keeps:

- A receiver's browser: `gift.seat`, 16 random bytes, made the first time a
  guarded link asks for a gift. It is no key and opens nothing, and it says
  nothing of which gifts were opened or when. Where the browser keeps nothing,
  it lasts as long as the page, and a page loaded again is a newcomer to the
  guard.
- A giver's browser: `gift.guard`, the choices last made, so that the next
  link starts the same way: the kind of "when", the draw's length, the number
  for one network, a round's size and gap, whether a password is wanted, how
  long a handed gift is kept for its receiver, what receivers may see, and a
  version number. Never the two choices about rounds, the end, the
  password or a time. The record of a
  gift made (see "What others can see") also holds the rule, with its set
  time and whether a password is asked, and the day the guard forgets the
  link, once the guard took the link.
- A giver's browser, for a guarded link of more than 100 gifts: `gift.big`,
  one record for the whole link in place of a record for each gift: how many
  gifts, what they come to, the smallest and the largest, the wrapper, the
  rule, when it was made and the day the guard forgets it. It is written
  once the gifts are seen paid, and again with the rule and the day when the
  guard took the link, unless records are switched off.
- Never a key, the posted link, the rescue line, the password or a proof.
  These live in the page's memory and are gone when the tab closes.

When something does not work:

- The guard is down or out of reach. Receivers are told so and can try
  again; nothing is lost, the gifts stay where they are. The giver's rescue
  line still opens every gift without the guard. A giver who lost the rescue
  line depends on the guard for every gift not yet taken, and after the guard
  forgets the link those gifts cannot be opened by anyone. With an end, or
  "stop" after the rounds, nobody new is handed a gift from then on, so
  without the rescue line what is left then cannot be opened by anyone.
- What the page checks for itself. A sealed key opens only as that gift of
  that link at that address, and the page then checks that the key it got is
  the key of that address; anything else is refused and nothing is signed
  with it. What a gift holds and whether it was taken are read from the chain
  by the page, never taken from the guard. How many gifts are left is the
  guard's word.
- A Chronik node is down. The guard is made to ask the same list of nodes as
  the page, and to move on from one that does not answer. When no node
  answers, the guard says "try again"; it never reads silence as "the gift is
  gone".

## Reporting

If you find a way to take or lose someone's gift, please report it privately
first: open a security advisory on the GitHub repository.
