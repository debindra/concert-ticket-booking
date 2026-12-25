# Concert Ticket Booking: Design

Date: 2026-12-25
Status: approved 2026-12-25
Source: `Take Home Assignment 1.pdf`

## 1. Intent

Build an end-to-end concert ticket booking app as a take-home assignment. Reviewers grade code
clarity, correctness, trade-off thinking, reliability reasoning, user experience and documentation.
The only section marked "Critical" is preventing double-booking under race conditions, so that is
where the design spends its complexity. Everything else stays simple.

### Goals

- A ticket never has two owners, however many requests arrive at once.
- A retried request never creates a second booking or a second charge.
- A failed payment can be retried while the hold lasts; tickets return to sale when it ends.
- Every failure tells the buyer what happened and what to do next.
- Buyers of several numbered seats sit together when possible, and are told before paying when not.
- A reviewer can start everything with one command and see the concurrency proof pass.

### Non-goals

Auth, user management, real payments, multiple currencies, seat maps, choosing an exact seat, an
admin UI, and an actual multi-region deployment (the README discusses it).

### Anti-goals

- Infrastructure that is not needed to run the assignment (Redis, Kafka, microservices).
- Locking hidden behind an ORM where a reviewer cannot see it.

## 2. Constraints

- React + TypeScript frontend; Node.js + TypeScript backend; Postgres.
- VIP $100, Front Row $50, GA $10, displayed in USD. Money is stored as integer cents.
- Times are stored in UTC and shown in the browser's local time zone. A printed ticket shows the
  venue's time instead, because that is where it is used.
- The README covers run steps, trade-offs, 99.99% availability, 1M DAU / 50k concurrent users, and
  booking p95 < 500 ms.
- Code comments explain the race-condition handling.

## 3. Approaches

### Preventing double-booking

| Approach | For | Against |
|---|---|---|
| **One row per ticket, `FOR UPDATE SKIP LOCKED` (chosen)** | The database guarantees one owner per ticket; buyers do not queue behind each other | More rows; can briefly look sold out while rows are locked (section 6.3) |
| Counter per tier, conditional decrement | Fewest rows, very simple | Cannot say which ticket was sold; every buyer in a tier contends on one row |
| Optimistic version column | No explicit locks | Many failed attempts and retries during a rush, exactly when load is highest |

### Selection by the buyer

**Quantity per tier (chosen by the project owner)**: matches "1+ quantity per tier" and needs no
seat map. The cost is that buyers cannot choose a particular seat.

### Seat-number gaps

| Approach | For | Against |
|---|---|---|
| Lowest available numbers | Simplest | Splits groups even when seats together exist |
| **Prefer seats together, otherwise split and say so (chosen)** | Good for groups; still sells every seat | One extra query and a fallback |
| Only sell seats together | Never splits a group | Refuses sales while seats remain |

## 4. Data model

Tickets are created once, when the event is seeded. Booking never generates a ticket number, so a
failed or expired booking cannot use up a number and leave a permanent hole.

**events**: `id`, `name`, `venue`, `starts_at`, `time_zone` (the venue's, such as `Asia/Tokyo`)

**tiers**: `event_id`, `code` (`VIP` | `FRONT_ROW` | `GA`), `price_cents`, `is_numbered`

**tickets**
- `id`, `event_id`, `tier_code`
- `row_label`, `seat_no`: GA uses the single row label `GA`
- `status`: `available` | `held` | `sold`
- `booking_id`: null when available
- `UNIQUE (event_id, tier_code, row_label, seat_no)`: a seat exists once
- `CHECK ((status = 'available') = (booking_id IS NULL))`: an owned ticket always has an owner
- Partial index on `(event_id, tier_code, row_label, seat_no) WHERE status = 'available'`
- Index on `booking_id`

**bookings**
- `id` (UUID), `user_id`, `event_id`, `total_cents`, `created_at`, `expires_at`
- `status`: `held` | `confirmed` | `expired` | `cancelled`
- Partial unique index on `(user_id, event_id) WHERE status = 'held'`: one active hold per user per
  concert, even if two tabs submit together
- `idempotency_key`, `request_hash`, `UNIQUE (user_id, idempotency_key)`

**booking_items**: `booking_id`, `tier_code`, `quantity`, `unit_price_cents`. This keeps the order
history after an expired booking's tickets are released.

**payments**
- `id` (UUID, also the idempotency key sent to the provider), `booking_id`, `amount_cents`
- `idempotency_key` from the browser, `UNIQUE (booking_id, idempotency_key)`: one row per attempt
- `simulated_outcome`: `success` | `failure`
- `status`: `processing` | `succeeded` | `failed` | `refunded`
- Partial unique index on `booking_id` where status is `processing` or `succeeded`: a booking has at
  most one live payment. Failed attempts are kept, so a booking can have several.

Seed data: one event; VIP rows A-B with 10 seats each; Front Row rows C-D with 25 seats each; 500 GA.

## 5. Booking states

```
             payment succeeds
   held ───────────────────────────▶ confirmed
    │  ▲
    │  └── payment fails: stays held, same timer, buyer may retry
    ├── 5 minutes pass ────────────▶ expired    ┐ tickets become
    └── buyer cancels ─────────────▶ cancelled  ┘ available again
```

All states except `held` are final. Payment failure is recorded on the payment attempt, not the
booking.

## 6. Core flows

All transactions use `READ COMMITTED`. After a booking exists, every transaction that changes it
**locks the booking row before touching its tickets**. That one rule puts confirm, expire and cancel
in a line, so exactly one of them wins.

### 6.1 Hold

Validate first: each quantity is at least 1 and the order total is at most 8, otherwise `422`. Then,
in one transaction with no network calls inside it:

1. Insert the booking with `ON CONFLICT DO NOTHING`. This covers both unique rules, and a concurrent
   duplicate waits here until the first request commits or rolls back. If nothing was inserted:
   - same idempotency key and same body: return that booking
   - same key with a different body: return `422`
   - another active hold: return `409 ACTIVE_HOLD` with its booking ID. If that hold is already past
     `expires_at`, release it (6.5) and try again instead.
   - neither row is found because it has just changed: try again
2. For each requested tier, in a fixed order, allocate tickets (6.2) and mark them `held`.
3. If any tier cannot be filled, roll back everything. An order for 2 VIP + 3 GA is all or nothing.
4. Commit and return the seats, the total and `expires_at`.

### 6.2 Allocating seats and handling gaps

**GA:** a GA number is only a ticket ID, not a place to sit, so gaps have no effect on the buyer.
Take any available tickets, lowest number first, with `FOR UPDATE SKIP LOCKED`.

**VIP and Front Row:**

1. Without locking, find runs of neighbouring available seats. Within a row, `seat_no` minus its
   `ROW_NUMBER()` is the same for every seat in an unbroken run. Rows are handled separately, so
   A-10 and B-1 are never treated as neighbours.
2. Choose the **shortest run that fits**. With A-3 to A-4 and B-1 to B-8 free, an order for 2 takes
   A-3 and A-4, which fills the small gap and keeps the long run for a larger group. Break ties
   between equally short runs at random, so simultaneous buyers spread out.
3. Set a savepoint and lock exactly those seats with `FOR UPDATE SKIP LOCKED`, checking again that
   they are `available`. Step 1 was only a hint; this check is what makes it safe.
4. If any seat was lost to another buyer, roll back to the savepoint, which releases the partial
   locks, and try again. Make at most 3 attempts.
5. If no run fits or the attempts run out, take any available seats in row and seat order and return
   `seatedTogether: false`.

`seatedTogether` is per tier and worked out from the assigned seats, not stored. It is `true` for one
seat and `null` for GA.

The buyer sees the assigned seats on the hold screen **before paying**. If they are split, the screen
says so, for example "A-4, A-5 and B-1: these seats are not all together". The buyer can pay or
cancel, and cancelling releases the seats immediately.

Holes left by cancelled or expired bookings need no special repair. The seats become
available, and shortest-run-first tends to fill them next.

Accepted trade-off: single seats can still be left over late in a sale. They stay on sale, and orders
for one seat take them first.

### 6.3 Avoiding a false "sold out"

`SKIP LOCKED` ignores rows that another request has locked, even if that request later rolls back.
When allocation falls short:

1. Roll back, then release expired holds (6.5) in a separate transaction.
2. Count committed `available` tickets. If there are too few, return `409 SOLD_OUT` with the
   remaining quantity per tier.
3. Otherwise wait 20-50 ms (random) and retry the hold, at most 3 times. If it still falls short,
   return `503 BUSY` with `Retry-After`, because saying "sold out" would be untrue.

### 6.4 Payment and retry

1. **Start** (transaction): lock the booking.
   - A known idempotency key returns that attempt's current state and does not charge again.
   - Otherwise require `held` and not past `expires_at`, then insert a `processing` payment.
   - If another payment is live, return `409 PAYMENT_IN_PROGRESS`.
2. **Charge** (no transaction or locks): call the simulated provider with the payment ID as its
   idempotency key. It waits briefly and returns the requested outcome.
3. **Settle** (transaction): lock the booking, then:
   - success and still `held`: booking `confirmed`, tickets `sold`, payment `succeeded`
   - success but no longer `held`: payment `refunded`; the buyer is told the hold ended
   - failure: payment `failed`. The booking and `expires_at` do not change, so the buyer can start a
     new attempt with a new key until the hold ends.

A retry never extends the timer; otherwise repeated failures could keep tickets off sale forever.

Settle does nothing if the payment is no longer `processing`, so running it twice is safe.

At settlement the booking's **status** decides, not the clock. If a payment that started in time
finishes just after `expires_at` and nothing has released the hold, the booking is confirmed.

If the connection drops, the browser repeats the request with the **same** key, because the first
payment may have succeeded. It creates a new key only after a definite failure.

If the server dies between steps 1 and 3, the payment stays `processing`. The background job calls
the provider again with the same payment ID for payments older than 30 seconds, then settles them.

### 6.5 Expiry

A background job runs every 5 seconds. In one transaction it locks `held` bookings past `expires_at`
with `FOR UPDATE SKIP LOCKED`, marks them `expired` and releases their tickets. Several server
instances can run it safely. The hold flow also calls it when stock looks short, so sales do not
depend on the timer.

### 6.6 Cancel

Lock the booking. If it is `held` with no `processing` payment, mark it `cancelled` and release the
tickets. Cancelling again returns the same result. Any other state returns `409`.

### 6.7 Clear history

"Clear cancelled and expired" on My bookings sets `cleared_at` on the user's ended bookings, which
hides them from the list. The records are kept. Confirmed and held bookings always stay listed, and
so does an ended booking whose payment is still `processing`.

## 7. API

The mocked user is sent as `X-User-Id`. A booking belonging to someone else returns `404`.

| Method and path | Purpose |
|---|---|
| `GET /api/events` | List events |
| `GET /api/events/:id/availability` | Price, total, available and held count per tier |
| `GET /api/events/:id/tickets?tier=VIP` | List the available tickets in a tier |
| `POST /api/bookings` | Create a hold; requires `Idempotency-Key` |
| `GET /api/bookings` / `GET /api/bookings/:id` | The user's bookings / one booking |
| `POST /api/bookings/:id/payment` | Pay or retry; requires `Idempotency-Key`; body `{ "simulate": "success" or "failure" }` |
| `POST /api/bookings/:id/cancel` | Release a hold |
| `POST /api/bookings/clear-history` | Hide the user's cancelled and expired bookings from their list |
| `GET /health` | Health check, including the database |

Hold request: `{ "eventId": "…", "items": [{ "tier": "VIP", "quantity": 2 }] }`. Each quantity
is at least 1, each tier appears at most once, and the order total is at most 8. The server calculates prices and ignores any sent by the
client.

`GET /api/bookings/:id` includes the latest payment state. A new hold returns `201`; a replay returns `200` with the booking's current state. Errors use
`{ "error": { "code", "message", "details" } }`.

## 8. User interface

```
┌ Concert name · venue · local date ─────── User: Asha ▾ ┐
│ VIP         $100   12 of 20 left   [-] 2 [+]  View all │
│ Front Row    $50   31 of 50 left   [-] 0 [+]  View all │
│ GA           $10  480 of 500 left  [-] 3 [+]  View all │
│ Up to 8 tickets per order                              │
│                          Total $230   [ Hold tickets ] │
└────────────────────────────────────────────────────────┘
┌ Your tickets are held for 4:52 ────────────────────────┐
│ VIP A-4, A-5 · GA 21, 22, 23                    $230   │
│ VIP seats are together                                 │
│ Demo: (•) payment succeeds  ( ) payment fails          │
│ [ Pay $230 ]  [ Cancel ]                               │
└────────────────────────────────────────────────────────┘
```

- "View all" expands the list of available tickets in that tier.
- Availability refreshes every 5 seconds and immediately after any booking action.
- The user switcher makes it easy to try two buyers in two windows.
- The browser creates one idempotency key per booking attempt and keeps it for retries. Changing the
  order or starting again creates a new key.
- One page: the hold and payment open in a side panel, or full screen on a phone.
- At 8 tickets every **+** is disabled with the reason. A tier also stops at its remaining stock.
- A page refresh restores the active hold. The timer follows the server's `expires_at`.
- "Booked" appears only after the server confirms it.
- Everything works by keyboard, does not rely on colour alone, and announces timer warnings and errors
  to screen readers.

| Situation | What the buyer sees |
|---|---|
| Not enough tickets | "Only 1 VIP ticket is left." with **Change to 1** |
| Busy (`503`) | "Lots of people are booking. Trying again…" |
| Already has a hold | Time left, with **Continue to payment** and **Cancel hold** |
| Seats are split | "These seats are not all together", before payment |
| Payment running | "Processing payment…", buttons disabled |
| Payment failed | "You weren't charged. Your seats are held for 3:40." with **Try again** |
| Connection dropped | "Checking your payment. Please don't pay again." |
| Hold ended | "Your tickets were released." with **Choose tickets again** |
| Paid too late | "Your hold had ended, so we refunded you." |

## 9. Structure: a modular monolith

One backend app and one database, divided into modules.

```
backend/src/
  modules/catalog/   events, tiers, tickets for sale, availability and its 1-second cache
  modules/booking/   hold, seat allocation, confirm, cancel, expiry
  modules/payment/   payment attempts, simulated provider, recovery
  shared/            database, config, errors, logging
  app.ts             connects the modules
frontend/src/        api, components, hooks
docker-compose.yml   Postgres, backend, frontend
README.md
```

- Each module exposes a public `index.ts`; other modules import only from it. A lint rule checks this.
- Dependencies go one way: `payment -> booking -> catalog`.
- Catalog owns `events` and `tiers`; booking owns `tickets`, `bookings` and `booking_items`; payment owns
  `payments`. A module writes only to its own tables. Catalog may read `tickets` to count availability.
- Settling a payment changes all three areas in one transaction: payment passes its transaction to
  booking's `confirm`. This is a main reason for not using microservices.

Stack: Fastify, `pg` with plain SQL, React + Vite, Vitest. Fastify keeps a small API easy to read;
NestJS would suit a larger team or codebase.

### Availability cache

- Availability and ticket lists are cached in memory for 1 second. Simultaneous misses share one query.
- Responses send `Cache-Control: public, max-age=0, s-maxage=1`, ready for a CDN.
- Holds, bookings and payments are never cached. An old count can only lead to a clear "sold out"
  message, never a double-booking.

### Safety and operation

- Validate all input, use parameterized SQL, restrict CORS, and never return internal errors.
- If the payment provider is unavailable, return `503 PAYMENT_UNAVAILABLE`, keep the hold until its
  timer ends, and let the buyer retry.
- On shutdown, stop accepting requests, finish running ones, stop the background job, close the pool.

## 10. Testing

Tests run against real Postgres, because the guarantees come from its locking.

1. 500 simultaneous one-ticket requests from 500 different users for 50 tickets: exactly 50 held, no ticket shared.
2. Simultaneous multi-ticket and multi-tier orders: every order is complete or absent.
3. 20 simultaneous requests with the same idempotency key: one booking.
4. Simultaneous payment requests: one charge. A failed payment can be retried, and `expires_at` stays
   the same.
5. Payment racing expiry: confirmed with its tickets, or refunded without them; never a mix.
6. Cancellation and expiry each return the tickets to sale; a failed payment does not.
7. Seat gaps: shortest fitting run is used; rows are not joined; a split order reports it; freed
   seats are sold again.
8. Two simultaneous holds by one user: one succeeds. An order for 9 tickets is refused.

A `race-demo` command runs the first scenario against the running app and prints the result.
The README steps are checked from a fresh clone.

## 11. README: availability, scale and performance

Figures here are design estimates and will be labelled that way, not presented as measurements.

- **Load:** 50k users refreshing every 5 seconds is about 10k reads/s. A CDN cache of 1-2 seconds
  absorbs nearly all of it. Slightly old counts are safe because the hold always checks the database.
  If all 50k try to book within a minute, that is about 830 holds/s.
- **p95 < 500 ms:** short transactions, indexed lookups, pooled connections, and no payment call
  while holding locks. The hold request is the target; real provider time is measured separately.
- **Time budget for a distant buyer:** about 250 ms network plus 50 ms server and database, leaving
  about 200 ms spare.
- **Redis, at scale:** a shared availability cache, a waiting room and rate limiting. It never decides
  who owns a ticket, because a failover can lose recent writes. If it fails, availability falls back to
  the CDN's last copy or limited database queries.
- **Global users:** static files and availability are served near the user. Each event has one home
  region for writes, so there is one source of truth; distant buyers pay a network round trip.
- **99.99%** (about 52 minutes of downtime a year): stateless servers across at least three zones, a
  synchronous standby database with automatic failover, health checks, gradual deploys, and
  backward-compatible migrations.
- **Operating it:** metrics and alerts on errors, latency and stuck payments; backups with tested
  restores; and a plan for payment provider outages.
- **Losing a region:** an asynchronous copy may lack the last few bookings, so promoting it blindly
  could resell sold seats. Either replicate synchronously to a second region and accept slower
  writes, or pause sales and reconcile with payment records first. The README will recommend the
  former for on-sale events.
- **Next steps when needed:** a waiting room for very large sales, partitioning by event, and moving
  payment to a queue.

## 12. Left to the builder

Visual styling, validation and test libraries, migration tooling, log format, and file names within
the structure above.

## 13. Assumptions (also listed in the README)

1. An order has at most 8 tickets in total. The brief sets no maximum.
2. A user has at most one active hold per concert.
3. A hold lasts 5 minutes. Failed payments may be retried in that time without extending it.
4. An order is all or nothing.
5. A confirmed booking is final; only a hold can be cancelled.
6. There is one concert with 20 VIP, 50 Front Row (two rows) and 500 GA tickets.
7. Buyers choose quantities; the system assigns tickets and keeps groups together when it can.
8. GA is standing, so its number is only a ticket ID.
9. Prices are final, in USD, with no taxes or fees. Payments and refunds are simulated.
10. Users are mocked and the server trusts the supplied user ID, which is unsafe in production. For the
    same reason there is no limit per person across several orders.
11. Displayed availability can be a few seconds old; the database decides when tickets are held.
12. A production system would also limit payment attempts to deter stolen-card testing.
