# Fan Offer Engine

A rules engine and review screen that turns abandoned ticket carts into win back offers, before marketing has a CRM. It reads the daily cart export, decides per fan and match whether to send something (a code, a reminder, a merch add on, a perk, or a salesperson call), and puts every proposal in front of a marketer who approves, edits or rejects it. Money decisions are deterministic rules. The LLM only writes the message text, and that text is checked before anyone sees it.

![Review screen: today's carts as tickets on the left; on the right, who the fan is and why this offer, the email exactly as the fan will get it, and approve, edit or reject](docs/images/review-screen.png)

## Run it

```
npm install
npm run dev        # http://localhost:3000
npm test           # 224 tests
npm run typecheck
```

Node 20 or newer. AI copy is optional: copy `.env.example` to `.env.local` and set `OPENAI_API_KEY`. Without a key every message uses the template copy, labeled as such.

The demo opens on the challenge sample (8 carts). The More menu switches datasets: a 58 cart test set, the same carts with every fan given or denied a season pass, and a one week timeline with daily pulls. Run engine processes today's export; Next day advances the timeline. Reset demo starts over.

## Where things live

| Path | What it does |
|---|---|
| `src/engine/ingest` | Normalizes the export, matches identities, merges carts for one fan and match |
| `src/engine/triggers` | Stale cart trigger: turns the export into candidates |
| `src/engine/gates` | Who gets nothing, and why (team off, missing data, timing, bought, consent, cap) |
| `src/engine/offers` | Offer rules in priority order, discount bands, channel choice |
| `src/engine/guardrails` | Hard limits and copy checks, applied to the engine and to marketer edits |
| `src/engine/config/teams` | Per team thresholds, bands and limits, validated with zod |
| `src/engine/run.ts`, `review.ts`, `rebase.ts` | A run, marketer actions, moving an offer to another merged cart |
| `src/adapters` | Copy writers (OpenAI, template) and delivery (stubbed outbox) |
| `src/app` | Review UI, rules matrix page, API routes |
| `tests` | Vitest: dataset expectations, golden table, invariants, races, copy checks |

---

## Section A: Written analysis

**How a decision is made**

```
 Abandoned cart (daily export)
        |
        v
 Merge: one fan + one match = one candidate (web, app, guest checkout)
        |
        v
 Should we contact them at all?  --- no --->  Nothing sent, reason recorded
   team sends on, key data present, fan has not bought,
   fan opted in to a channel, not contacted in 7 days,
   match 24+ hrs away, cart under 7 days old
   (under 2 hrs old: wait for the next run)
        | yes
        v
 First rule that fits wins
   1. VIP with a $300+ cart ............... Salesperson call
   2. 12 to 19 tickets, no pass ........... Call about a ticket plan
   3. Section 85%+ sold ................... Reminder + merch add on
   4. New or lapsed fan, section under 60% sold
        30+ days out ...................... Reminder
        14 to 29 days out ................. 5% code
        7 to 13 days out .................. 10% code
        under 7 days ...................... Reminder
   5. Regular fan, slow section ........... Loyalty perk
   6. Everyone else ....................... Reminder
        |
        v
 Hard limits: code max 15% and $40 per order, single use, 72 hrs
        |
        v
 Channel: push for app carts, email for web, else whichever they opted into
        |
        v
 Marketer approves, edits or rejects
```

![Rules matrix: every combination of fan type, section speed and timing, run through the real engine](docs/images/rules-matrix.png)

*The rules matrix page in the app runs every combination of fan type, section sold %, days to the match, cart value and shop spend through the real engine (1,260 in all), so the whole policy can be checked at a glance. Shown here for carts under $300 from fans who spent $50 or more in the shop.*

**Why this order.** The order is the team's policy written down. VIPs get a person, never a code, so loyal fans are not trained to wait for discounts. A seat in a fast section sells anyway, so it gets a merch add on instead of a price cut. Discounts go only where a seat is likely to stay empty, and they grow as the match nears: a month out there is still time to sell at full price, and the final week gets nothing so fans do not learn to hold out. When data is missing the engine picks the safer option: no consent means no message, no cart value means no code. The rules never go above 10% on their own; 15% is the most a marketer can raise a code by hand.

**What I deliberately did not build.** Seat upgrades: a fan in a sold out section could be offered a better seat, but the export says nothing about which seats are open. Ticket plan pricing: the plan call hands the fan to a salesperson because the engine does not know plan prices. Sales pace: "40% sold a month out is normal" is a judgment call until we have history on how each section usually sells.

**What I would ship next.** First, sales pace. Today the rules look at how much of a section is sold right now. With history on how each section usually sells, the engine could tell a section that will sell out on its own from one that is falling behind, and give a better discount there, or none at all. Second, seat upgrades, once we know which seats are open in the other sections: a fan in a slow section could get a better seat instead of a discount. Third, keeping merch and discounts at about the same cost to the team, so the choice between them comes down to what the fan values more. After that, fans with carts for more than one match: today the engine sends one offer for the nearest match and holds the other back so the fan is not spammed, but the marketer never sees that this fan wants two matches. Messages already use what we know about the fan; next is A/B testing the wording so we keep what converts. Longer term, a v2 engine that runs every rule and picks the offer that has actually performed best, using the measurement from B1.

**A second trigger.** Abandoned carts are just the first reason a fan gets considered; a shop buyer who never bought a ticket would be a new module that hands those fans to the same pipeline. The consent checks, limits, review and delivery stay as they are, and only a new offer rule for fans with no cart is added.

---

## Section B: Production plan

### B1. Knowing the offers are good, and catching bad ones

**Is it working, not just running.** The config already has a holdout group (off in the demo so the sample stays readable, around 10% in production). Fans in the holdout get nothing, so the real measure is conversion in the treatment group minus conversion in the holdout, per offer type. A code that converts at 30% is a waste if those fans buy at 28% anyway. I would track discount spend per extra sale, not just redemptions. The second signal is the marketers: every rejection records a reason, so a rule with a high reject rate, or one whose discount keeps getting edited down, is a rule to fix. Two signals the engine already produces round this out: how many offers expire before anyone reviews them, and how often the overnight recheck finds that the rules would now decide differently. Both say whether the queue is being worked fast enough for the offers to still be right.

**What could send something bad without anyone noticing.**
- **A broken export.** If the sold % column shifts or comes through as 0, every section looks slow and everyone qualifies for a code. Run guards halt a run above 200 proposals and warn when more than half carry a discount.
- **Lagging data.** A fan buys, but the purchase has not synced, so they get an offer for a match they already have. The send time recheck looks at purchases, consent, the frequency cap and expiry again at the moment of approval, not just at run time.
- **The LLM inventing a deal.** Copy checks reject any percentage that does not match the offer, dollar amounts off, "half price", deal words on a non discount offer, and fake urgency like "we saved your seats". Failed copy falls back to the template.
- **A bad config change.** Team configs are validated on load (for example, the plan call threshold must stay below the VIP threshold), and every decision records the ruleset version that made it.

**Catching it before a fan does.** In v1 a human approves every message, and each proposal shows its full decision trace: which gate or rule fired and which fields drove it. Codes only exist after approval. Invariant tests run randomized carts through the engine and assert the laws hold: no code above 15% or $40, no message without consent, never two proposals for one fan and match. Before auto send, I would add a daily report of proposal volume, discount share and reject rate by rule, with an alert when any of them jumps.

### B2. Required reasoning question

Honestly, the worst wrong answer is one that passes all its tests. That happened to me while building. I said early bird fans should get a bigger discount, and the AI turned it into a clean table: 10% if the match is 2+ weeks out, 5% if it's 1 to 2 weeks out. All the tests passed and it looked right.

But it was backwards. A section that's 40% sold a month out will probably fill anyway. A week out is when it's actually at risk. We were giving more money to fans who didn't need it. The tests missed it because they were built from the same idea.

I caught it by keeping everything the same and changing just one thing: same 40% sold, 7 days out vs 30 days out. Which one is more at risk, and which one gets the bigger discount? They didn't match, so we flipped the table.

What worries me more is this happening in production. Nothing crashes. The engine just quietly gives away money and nobody notices. That's why I'd keep a small group of fans who get no offer, so we can see if the discounts actually bring sales or just give money to people who would buy anyway. I'd also watch why marketers reject offers. If they keep rejecting the same kind, the rule is probably wrong. And any new version runs next to the old one first, so we compare before we switch.

---

## Section C: AI usage log

Four key interactions below. The full history of the build, with every change and why, is in [`docs/AI_CHANGELOG.md`](docs/AI_CHANGELOG.md).

**1. Missing data blocked too much.** At first any missing field stopped the cart. I pushed back: one missing Section Sold % and we can't decide anything? The AI agreed and redesigned it. Now only team, match date and abandoned time block a cart; any other gap only limits the offer (no sold % means no discount, no cart value means no code or VIP call), so most carts with gaps still get a safe reminder.

**2. Merge rules: ground rules first.** I asked what happens when one fan has several different carts. The AI gave eight cases with a rule for each. A couple were imaginary, cases that would never actually happen, so I had them dropped. For carts that disagree on consent, its rule was "most restrictive wins". I said that should never happen in the first place, since consent belongs to the fan, not to each cart; if it does, our data is broken, so the engine holds and flags it instead of sending. Then I stopped deciding case by case and asked for ground rules first, like a fan should never learn that leaving tickets in a cart earns a code, and every case was checked against them. On which cart to build the offer on, it argued against my "costliest cart" idea (price is often why the fan left), and I kept its reasoning: slowest selling section first, then value.

**3. Tests caught a bad rule.** I asked for a salesperson call for fans who should be on a ticket plan. The AI's rule applied at any timing, and the golden test failed: challenge cart F-204, 4 days from kickoff, turned from a merch add on into a sales call. I kept the rule and added a 7 day minimum.

**4. Agent task: building the engine.** I had the AI propose a design first (rules as small modules in an ordered list, numbers in a validated team config, hard limits in their own layer), approved it, then had it build phases 2 to 6 in one run and stop to ask about any issue. Guardrails: a golden table of expected outcomes for the 8 challenge carts, invariant tests on 1,500 random carts (never above 15%, never an opted out channel, never two offers per fan and match), only the OpenAI package for message copy (the API key I had), nothing committed. It returned 92 passing tests and six open questions. On review I rejected the cluttered card UI and its "Show route" view, removed a demo time button it recommended keeping, and added a missing rule (nearest match wins).

---

## Known limits

- No login on any route; anyone who can reach the server can approve or reset.
- The JSON store is safe for a single server process only.
- The demo clock uses the server's local time.
- API routes and UI have no automated tests; the engine does.
- Data the engine would need for better decisions: sales pace history, seat inventory (for upgrades), plan pricing, and phone consent for salesperson calls.
