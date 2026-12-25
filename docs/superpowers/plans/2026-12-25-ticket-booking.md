# Ticket Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a concert ticket booking app that cannot double-book, with clear UX for every failure.

**Architecture:** A modular monolith: one Fastify app with catalog, booking and payment modules over one Postgres database. Tickets are rows claimed with `FOR UPDATE SKIP LOCKED`; buyers hold, pay outside any transaction, then confirm. React shows the hold and payment in a side panel.

**Tech Stack:** Node 22, TypeScript (strict), Fastify, `pg`, Postgres 17, Vitest, React, Vite, Testing Library, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-25-ticket-booking-design.md`

## Global Constraints

- Prices in integer cents: VIP 10000, Front Row 5000, GA 1000. Display in USD.
- Stock: VIP rows A-B x 10, Front Row rows C-D x 25, GA x 500.
- At most 8 tickets per order in total; one active hold per user per event; holds last 5 minutes.
- A failed payment keeps the hold and never changes `expires_at`.
- No network call inside a database transaction. Lock the booking row before its tickets.
- Module dependencies: `payment -> booking -> catalog`, imported only through each `index.ts`.
- Parameterized SQL only. Internal errors are never returned to clients.
- Comments at each locking step explain which race it prevents.
- Postgres uses host port 5433, because Homebrew Postgres may already use 5432.
- Tests use a separate `concert_ticket_booking_test` database and run test files one at a time.
- No Redis, Kafka, ORM or auth.

## Review Focus

1. Page refreshed while payment is processing: the panel returns and shows the real result (Task 9).
2. Buyer's computer clock is wrong: the countdown is still right, using `serverTime` (Task 9).
3. Malformed booking or event ID: `404`, not `500` (Tasks 2 and 5).
4. Missing or blank `X-User-Id`: `400` (Task 3).
5. User switched while a panel is open: the previous user's hold is not shown (Task 9).

## Schedule

Assumes the assignment arrived on 24 December, so it is due on 29 December.

| Day | Date | Tasks | Result at the end of the day |
|---|---|---|---|
| 1 | 25 Dec | 1-3 | App runs; tickets can be viewed and held |
| 2 | 26 Dec | 4-7 | Backend finished; race tests pass |
| 3 | 27 Dec | 8-9 | Full booking journey works in the browser |
| 4 | 28 Dec | 10-11 | One-command start and README finished; ready to submit |
| 5 | 29 Dec | Submission checklist | Final check and submission only |

If time runs short, cut polish in Task 9 first. Never cut Tasks 3, 6, 7 or 11. Commits are made when the
work is done and are never backdated.

## File Map

```
backend/src/shared/     config.ts db.ts errors.ts migrate.ts seed.ts migrations/001_init.sql
backend/src/modules/catalog/   index.ts routes.ts queries.ts cache.ts
backend/src/modules/booking/   index.ts routes.ts hold.ts allocate.ts lifecycle.ts expiry.ts types.ts
backend/src/modules/payment/   index.ts routes.ts pay.ts provider.ts recovery.ts
backend/src/app.ts  backend/src/server.ts  backend/scripts/race-demo.ts  backend/test/
frontend/src/api/client.ts  frontend/src/hooks/  frontend/src/components/  frontend/src/App.tsx
docker-compose.yml  README.md  .gitignore  .env.example
```

---

### Task 1: Project, database and health check

**Files:** Create `.gitignore`, `.env.example`, `docker-compose.yml` (Postgres only), `backend/` config, all of `backend/src/shared/`, `app.ts`, `server.ts`. Test: `backend/test/schema.test.ts`, `backend/test/helpers.ts`.

**Produces:**
- `withTransaction<T>(pool: Pool, fn: (tx: PoolClient) => Promise<T>): Promise<T>`
- `class AppError extends Error { constructor(status: number, code: string, message: string, details?: unknown) }`
- `buildApp(deps: { pool: Pool; config: Config }): FastifyInstance`; `migrate(pool)`, `seed(pool)`
- Test helpers `resetDb()` (empties and reseeds) and `testPool`
- `type TierCode = 'VIP' | 'FRONT_ROW' | 'GA'`

- [ ] **Step 1:** Run `git init -b main` and commit the design, plan and `.gitignore`. Ignore `*.pdf`, because the brief contains a contact address and need not be republished. Message: `docs: add design and implementation plan`
- [ ] **Step 2:** Scaffold the backend with scripts `dev`, `build`, `test`, `lint`, `migrate`, `seed`. ESLint `no-restricted-imports` rejects paths inside another module.
- [ ] **Step 3:** Write failing schema tests:
  - `seed creates 20 VIP, 50 FRONT_ROW and 500 GA`; running `seed` twice gives the same counts
  - `rejects a held ticket without a booking` (check violation `23514`)
  - `rejects a second held booking for the same user and event` (unique violation `23505`)
  - `rejects a second processing payment for one booking` (`23505`)
- [ ] **Step 4:** Write `001_init.sql` with every table, constraint and index in spec section 4. Implement `migrate` and `seed`.
- [ ] **Step 5:** Add `GET /health`: `200 {status:'ok'}`, or `503` when `SELECT 1` fails. Add the error handler: `AppError` uses the spec's error shape; anything else is logged and returned as `500 INTERNAL`.
- [ ] **Step 6:** Run `npm test && npm run lint` in `backend`. Expected: all pass.
- [ ] **Step 7:** Commit `chore: scaffold Fastify backend` and `feat(db): add schema, constraints and seed data`.

### Task 2: Catalog and availability cache

**Files:** Create `modules/catalog/*`. Test: `backend/test/catalog.test.ts`, `backend/test/cache.test.ts`.

**Produces:**
- `createTtlCache<T>(ttlMs: number, now?: () => number): { get(key: string, load: () => Promise<T>): Promise<T> }`
- `getTiers(db, eventId): Promise<Array<{ code: TierCode; priceCents: number; isNumbered: boolean }>>`
- `GET /api/events`, `GET /api/events/:id/availability`, `GET /api/events/:id/tickets?tier=`

- [ ] **Step 1:** Write failing tests:
  - cache: 10 simultaneous `get` calls run `load` once; after 1000 ms it loads again; a rejected `load` is not cached
  - availability returns `available: 20, total: 20, priceCents: 10000` for VIP
  - the ticket list excludes held and sold tickets
  - an unknown or malformed event ID returns `404 EVENT_NOT_FOUND`; an unknown tier returns `400`
  - responses have `Cache-Control: public, max-age=0, s-maxage=1`
- [ ] **Step 2:** Run the tests; expect failures. Implement, then rerun; expect all to pass.
- [ ] **Step 3:** Commit `feat(catalog): list events, tiers and available tickets` and `feat(catalog): cache availability for one second`.

### Task 3: Holding tickets

**Files:** Create `modules/booking/{index,routes,hold,allocate,types}.ts`. Test: `backend/test/hold.test.ts`.

**Consumes:** `getTiers`, `withTransaction`, `AppError`.

**Produces:**
- `type HoldInput = { userId: string; eventId: string; idempotencyKey: string; items: { tier: TierCode; quantity: number }[] }`
- `type BookingView = { id; status; totalCents; expiresAt; serverTime; items: { tier; quantity; unitPriceCents; seatedTogether: boolean | null; tickets: { id; rowLabel; seatNo }[] }[] }`
- `createHold(pool: Pool, input: HoldInput): Promise<{ booking: BookingView; replayed: boolean }>`
- `allocateAny(tx, eventId, tier, quantity): Promise<Ticket[] | null>`, where `null` means it fell short
- `POST /api/bookings`

- [ ] **Step 1:** Write failing tests:
  - 2 VIP + 3 GA returns `201`, `totalCents: 23000`, 5 held tickets, and an expiry 5 minutes ahead
  - a total of 9, quantity 0, quantity 1.5, a repeated tier and empty items each return `422`
  - a missing or blank `X-User-Id`, or a missing `Idempotency-Key`, returns `400`
  - the same key and body returns `200` with the same booking ID; a different body returns `422 IDEMPOTENCY_KEY_REUSED`
  - 20 simultaneous requests with one key create 1 booking
  - 2 simultaneous holds by one user with different keys: one `201`, one `409 ACTIVE_HOLD` with `details.bookingId`
  - with 1 VIP left, 2 VIP + 1 GA returns `409 SOLD_OUT`, `details.remaining.VIP === 1`, and holds no GA
- [ ] **Step 2:** Implement the steps in spec 6.1. `allocateAny` uses this query:

```sql
SELECT id, row_label, seat_no FROM tickets
WHERE event_id = $1 AND tier_code = $2 AND status = 'available'
ORDER BY row_label, seat_no LIMIT $3
FOR UPDATE SKIP LOCKED
```

- [ ] **Step 3:** Run the tests; expect all to pass.
- [ ] **Step 4:** Commit `feat(booking): hold tickets with row locks` and `feat(booking): make holds idempotent and limit one per user`.

### Task 4: Seating groups together

**Files:** Modify `allocate.ts`, `hold.ts`. Test: `backend/test/allocate.test.ts`.

**Produces:** `allocateTogether(tx, eventId, tier, quantity): Promise<Ticket[] | null>`; `isTogether(tickets: Ticket[]): boolean`

- [ ] **Step 1:** Write failing tests:
  - A-3 to A-4 and B-1 to B-8 free, order 2: gets A-3 and A-4
  - only A-10 and B-1 free, order 2: gets both, with `seatedTogether: false`
  - A-4, A-5 and B-1 free, order 3: gets all three, with `seatedTogether: false`
  - one seat gives `true`; GA gives `null`
  - another transaction has locked the best run: a different run is returned without waiting
- [ ] **Step 2:** Implement spec 6.2: a savepoint for each attempt, 3 attempts, then `allocateAny`. Find runs with:

```sql
WITH free AS (
  SELECT row_label, seat_no,
         seat_no - ROW_NUMBER() OVER (PARTITION BY row_label ORDER BY seat_no) AS run
  FROM tickets WHERE event_id = $1 AND tier_code = $2 AND status = 'available'
)
SELECT row_label, MIN(seat_no) AS first_seat FROM free
GROUP BY row_label, run HAVING COUNT(*) >= $3
ORDER BY COUNT(*), random() LIMIT 1
```

- [ ] **Step 3:** Run the tests; expect all to pass. Commit `feat(booking): seat groups together and report split seats`.

### Task 5: Viewing, cancelling, expiry and false "sold out"

**Files:** Create `lifecycle.ts`, `expiry.ts`; modify `hold.ts`, `routes.ts`, `server.ts`. Test: `backend/test/lifecycle.test.ts`.

**Produces:**
- `lockBooking(tx, bookingId): Promise<BookingRow | null>`; `confirmBooking(tx, bookingId): Promise<void>`
- `releaseExpired(pool): Promise<number>`; `cancelBooking(pool, userId, bookingId): Promise<BookingView>`
- `interface PaymentPort { isProcessing(tx, bookingId): Promise<boolean>; latest(db, bookingId): Promise<PaymentView | null> }`, passed in by `app.ts` so booking never imports payment
- `type PaymentView = { id: string; status: 'processing' | 'succeeded' | 'failed' | 'refunded' }`
- `GET /api/bookings`, `GET /api/bookings/:id` (adds `payment: PaymentView | null`), `POST /api/bookings/:id/cancel`

- [ ] **Step 1:** Write failing tests:
  - cancelling frees the tickets; repeating it returns `200`; cancelling a confirmed booking or one with a processing payment returns `409`
  - `releaseExpired` frees only expired holds; two simultaneous calls release each booking once
  - a new hold succeeds when the user's old hold is past its expiry but not yet released
  - another user's booking, an unknown ID and a malformed ID each return `404`
  - another transaction locks the last VIP for 30 ms and rolls back: the hold succeeds
  - the lock lasts through every retry: `503 BUSY` with `Retry-After: 1`, not `SOLD_OUT`
- [ ] **Step 2:** Implement spec 6.3, 6.5 and 6.6. The server runs `releaseExpired` every 5 seconds without overlapping runs.
- [ ] **Step 3:** On `SIGTERM`, stop the timer, call `app.close()`, then `pool.end()`.
- [ ] **Step 4:** Run the tests; expect all to pass. Commit `feat(booking): cancel and expire holds` and `fix(booking): retry briefly before reporting sold out`.

### Task 6: Payment and retry

**Files:** Create `modules/payment/*`; modify `app.ts`, `server.ts`. Test: `backend/test/payment.test.ts`.

**Consumes:** `lockBooking`, `confirmBooking`, `PaymentPort`, `PaymentView`.

**Produces:**
- `interface PaymentProvider { charge(input: { paymentId: string; amountCents: number; outcome: 'success' | 'failure' }): Promise<'success' | 'failure'> }`; the simulated one waits 200 ms
- `payBooking(deps, { userId, bookingId, idempotencyKey, simulate }): Promise<{ booking: BookingView; payment: PaymentView }>`
- `recoverPayments(deps): Promise<number>` for payments `processing` for over 30 seconds
- `buildApp` also accepts `provider?: PaymentProvider`

- [ ] **Step 1:** Write failing tests:
  - success: booking `confirmed`, tickets `sold`
  - failure: `200` with payment `failed`, booking still `held`, `expiresAt` unchanged; a new key then succeeds
  - repeating a key calls the provider once and returns the same payment ID
  - 10 simultaneous payments with different keys: one provider call, the rest `409 PAYMENT_IN_PROGRESS`
  - the hold is released during the charge: payment `refunded`, tickets still available
  - paying after expiry returns `409 HOLD_EXPIRED`
  - the provider throws: `503 PAYMENT_UNAVAILABLE`, payment `failed`, hold kept
  - `recoverPayments` settles an abandoned payment; running it twice changes nothing more
- [ ] **Step 2:** Implement spec 6.4 as three separate steps: start, charge, settle. The simulated provider throws only before charging, so marking that attempt `failed` is safe; comment that a real timeout must stay `processing` for recovery.
- [ ] **Step 3:** Run the tests; expect all to pass. Commit `feat(payment): simulate payment with retry on the same hold` and `feat(payment): recover interrupted payments`.

### Task 7: Proof under load

**Files:** Create `backend/test/concurrency.test.ts`, `backend/scripts/race-demo.ts`.

- [ ] **Step 1:** Write the tests:
  - 500 different users each request 1 Front Row ticket at once: exactly 50 succeed; 50 distinct ticket IDs; every other response is `SOLD_OUT` or `BUSY`
  - 100 users request mixed orders at once: each booking's ticket count equals its ordered quantity
  - payment and expiry race 50 times: always `confirmed` with sold tickets, or `refunded` with none
- [ ] **Step 2:** Run them 5 times in a row; expect every run to pass. To show the test can fail, temporarily remove `FOR UPDATE SKIP LOCKED` and the `status` recheck, see it fail, then restore them.
- [ ] **Step 3:** Write `npm run race-demo`. It targets a running server, sends 500 users for the Front Row tickets available, and prints buyers, stock, held, duplicates and p95 hold time. It then cancels its own holds. It exits with 1 on any duplicate.
- [ ] **Step 4:** Commit `test: prove no double-booking under 500 concurrent buyers` and `feat: add race demo command`.

### Task 8: Choosing tickets in the browser

**Files:** Create the `frontend/` scaffold, `api/client.ts`, `hooks/useAvailability.ts`, `components/{EventHeader,TierRow,TicketList,OrderSummary,UserSwitcher}.tsx`, `App.tsx`. Test: `frontend/src/components/TierRow.test.tsx`, `frontend/src/App.test.tsx`.

**Produces:** `api` functions matching the spec section 7 routes; `class ApiError { status; code; details }`; `useAvailability(eventId): { data, error, refresh }`, refreshing every 5 seconds.

- [ ] **Step 1:** Write failing tests:
  - three tiers show prices and remaining counts; 2 VIP + 3 GA shows `$230`
  - at 8 tickets every **+** is disabled and "You've reached the 8-ticket limit" appears
  - a tier with 3 left stops at 3 and shows "Only 3 left"
  - "View all" lists that tier's available tickets
  - a failed load shows a message and a **Try again** button
- [ ] **Step 2:** Implement the first screen in spec section 8. Users are Asha and Ben, chosen by the switcher and kept in `sessionStorage` so two windows can differ. Vite sends `/api` to the backend.
- [ ] **Step 3:** Run `npm test && npm run build` in `frontend`; expect success. Commit `feat(ui): show tiers and available tickets` and `feat(ui): choose quantities with order limits`.

### Task 9: Hold, payment and every failure message

**Files:** Create `hooks/{useActiveBooking,useCountdown}.ts`, `components/{BookingPanel,Confirmation,MyBookings,Notice}.tsx`, `messages.ts`; modify `App.tsx`. Test: `frontend/src/components/BookingPanel.test.tsx`, `frontend/src/hooks/useCountdown.test.ts`.

**Produces:** `useCountdown(expiresAt: string, serverTime: string): number` in seconds; `messageFor(error: ApiError): { text: string; action?: string }`

- [ ] **Step 1:** Write failing tests:
  - the panel shows the seats, the total and "Together" or "These seats are not all together" before payment
  - payment fails: "You weren't charged", the time left and **Try again**, which sends a new key
  - a network error during payment: "Checking your payment. Please don't pay again.", resending the same key
  - the countdown is right when the browser clock is 10 minutes wrong
  - refreshing during `processing` restores the panel and checks every second until the result is known
  - switching user clears the panel before loading the other user's booking
  - each row in the spec's message table has its text and action
- [ ] **Step 2:** Implement. The panel is full screen below 768 px, moves focus to itself when opened, and announces errors and the one-minute warning with `aria-live`.
- [ ] **Step 3:** Run the tests and build. In a browser, check two windows, a phone width, and keyboard-only use.
- [ ] **Step 4:** Commit `feat(ui): hold tickets with countdown`, `feat(ui): pay, retry and confirm` and `feat(ui): explain every booking failure`.

### Task 10: One-command start

**Files:** Create `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`; modify `docker-compose.yml`.

- [ ] **Step 1:** `docker compose up --build` starts Postgres, waits until it is healthy, runs migrations and the seed, then starts the backend on 3000 and the frontend on 8080. Restarting keeps existing bookings.
- [ ] **Step 2:** Clone the repository into an empty folder and run that command. Complete a booking at `http://localhost:8080`, then run the race demo with `docker compose exec backend npm run race-demo`. Expected: 50 held, 0 duplicates.
- [ ] **Step 3:** Commit `chore: run the full stack with Docker Compose`.

### Task 11: README

**Files:** Create `README.md`.

- [ ] **Step 1:** Write, in this order: what it is and a screenshot; quick start, tests and race demo; how double-booking is prevented, with a table of races and protections; assumptions (spec 13); decisions and trade-offs, including Fastify and the modular monolith; 99.99%, scale and p95 (spec 11); API summary; what I'd do next.
- [ ] **Step 2:** Label estimates as estimates. Report race-demo timings as local measurements with the machine named.
- [ ] **Step 3:** Follow the README from a fresh clone and fix anything that does not work.
- [ ] **Step 4:** Commit `docs: add run steps and booking guarantees` and `docs: explain availability, scale and trade-offs`.

## Submission checklist (29 December)

- [ ] Backend and frontend tests, lint and builds pass
- [ ] A fresh clone starts with one command; a booking and the race demo work
- [ ] `git log --oneline` reads clearly, and the repository contains no secrets or PDF
- [ ] The owner has read the code and README and can explain the locking, retry and scaling choices
- [ ] With the owner's approval, push to their GitHub repository and check it opens for reviewers
- [ ] Submit early in the day, not at the deadline
