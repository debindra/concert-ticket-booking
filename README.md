# Concert Ticket Booking

A small app for booking concert tickets. You pick a concert, choose how many tickets you want, and the app holds them for 5 minutes while you pay.

The main goal is simple: **the same ticket is never sold to two people**, even when hundreds of people click at the same moment.

![Booking flow: the list of upcoming concerts, choosing tickets, the payment page and the confirmed booking](docs/images/booking-flow.gif)

**Built with:** React, TypeScript, Node.js (Fastify) and Postgres.

| Tier | Price | Tickets per concert |
|---|---|---|
| VIP | $100 | 20 |
| Front Row | $50 | 50 |
| General Admission (GA) | $10 | 500 |

## Run it

You need Docker.

```bash
git clone https://github.com/debindra/concert-ticket-booking.git
cd concert-ticket-booking
docker compose up --build
```

Open **http://localhost:8080**. The tables and sample concerts are created for you.

If a port is already in use, choose other ones:

```bash
POSTGRES_PORT=5533 BACKEND_PORT=3100 FRONTEND_PORT=8180 docker compose up --build
```

To stop, run `docker compose down`. Add `-v` to delete the data too.

### Things to try

- **Two buyers:** open two windows and pick Asha in one and Ben in the other (top of the page). Then book the same concert.
- **Failed payment:** on the payment screen, choose the failed result. Your tickets stay held and you can try again.
- **Sold out:** some sample concerts are already sold out or nearly full.

### Run without Docker for the app

You need Node.js 22 or newer. Only the database runs in Docker here.

```bash
docker compose up -d postgres

# Terminal 1
cd backend
npm ci
npm run dev

# Terminal 2
cd frontend
npm ci
npm run dev
```

Open **http://localhost:5173**.

### Run the tests

The backend tests need the database from the step above. They use their own separate test database.

```bash
cd backend && npm test
cd frontend && npm test
```

## How double-booking is prevented

Every ticket is one row in the database. A ticket is `available`, `held` or `sold`, and it can belong to only one booking.

When you book, the backend runs this query inside a transaction:

```sql
SELECT ... FROM tickets
WHERE ... AND status = 'available'
LIMIT 2
FOR UPDATE SKIP LOCKED
```

- `FOR UPDATE` locks the tickets I picked. Nobody else can take them until I finish.
- `SKIP LOCKED` tells other buyers to skip my locked tickets and take different ones. They don't wait in a line behind me.
- Postgres checks that a ticket is still `available` after locking it.

If any part of the order can't be filled, the whole order is undone. You never get half an order.

Other cases that could go wrong:

| What could happen | What stops it |
|---|---|
| Two people want the last ticket | Only one can lock it. The other is told it is sold out, or to try again. |
| The same request is sent twice (double click, bad network) | Each request has an `Idempotency-Key`. A repeat returns the first booking. |
| One user opens two tabs and books in both | A unique index allows one active hold per user per concert. |
| Pay is clicked twice | The booking is locked and only one payment can run at a time. |
| Payment finishes just as the hold ends | Both must lock the booking first, so only one wins. If the hold ended first, the money is refunded. |
| The server stops in the middle of a payment | A background job finds the payment and finishes it, without charging twice. |

The code is in [`allocate.ts`](backend/src/modules/booking/allocate.ts), [`hold.ts`](backend/src/modules/booking/hold.ts) and [`pay.ts`](backend/src/modules/payment/pay.ts), with comments explaining each step.

### See it yourself

With the app running, this sends 500 buyers at once to fight for 50 Front Row tickets:

```bash
docker compose exec backend npm run race-demo
```

Result from my laptop (Apple M2 Pro, 16 GB):

```
Buyers at the same moment   500
Front Row tickets on sale   50
Tickets held                50
Told "sold out" or "busy"   450
Unexpected errors           0
Tickets given out twice     0
```

I ran it three times and no ticket was given out twice. 95% of the answers came back within 1028 ms on the first run, right after the app started, then 364 ms and 474 ms. This is a hard test: all 500 requests hit one server at the same instant.

## How a booking works

1. You choose quantities. The backend holds the tickets for 5 minutes.
2. You see your seats before you pay. If your group can't sit together, the page tells you.
3. You pay. If it works, the tickets are yours.
4. If payment fails, you can try again until the 5 minutes end. Trying again does not add more time.
5. If you cancel or run out of time, the tickets go back on sale.

## Decisions and trade-offs

| I chose | Why | The downside |
|---|---|---|
| One row per ticket, not a counter | It is always clear who owns which ticket | More rows in the database |
| Row locks in Postgres, not Redis locks | One place decides who owns a ticket, so nothing can get out of sync | The database does more work |
| Hold first, then pay | Nobody pays for a ticket they can't get | Held tickets can't be sold for up to 5 minutes |
| The app picks the seats | Simple to use, and it tries to keep groups together | You can't choose an exact seat |
| Plain SQL, not an ORM | The locking is easy to see and review | More SQL to write by hand |
| One backend split into modules, not microservices | Booking and payment results are saved in one transaction. Also easier to run. | All parts are deployed together |
| Refresh ticket counts every 5 seconds, not WebSockets | Much simpler and easy to cache | Counts can be a few seconds old. This is safe, because booking always checks the database. |

### Assumptions

- An order can have up to 8 tickets.
- A user can have one unpaid hold per concert.
- A paid booking can't be cancelled.
- GA is standing, so a GA number is only a ticket number.
- All prices are in USD. Payments and refunds are simulated.
- There is no login. The backend trusts the `X-User-Id` header, which a real app must not do.

## Scaling up

This project runs as one server and one database. Below is how I would grow it. **The numbers in this section are estimates, not test results.**

### 1 million daily users, 50,000 at once

- **Viewing tickets** is most of the traffic. 50,000 people refreshing every 5 seconds is about 10,000 requests per second. A CDN can answer nearly all of them, because the ticket counts can be cached for 1 second. The backend already sends the right cache headers and has its own 1-second cache.
- **Booking** is much smaller. If all 50,000 people book within one minute, that is about 830 bookings per second. I would run many copies of the backend, since it keeps no important data in memory, and put a connection pooler such as PgBouncer in front of Postgres.
- **Very popular concerts** need a waiting room, so people enter in small groups. I would also add rate limits.
- **If one database is not enough,** I would split the data by concert. Bookings for different concerts don't depend on each other.

### Users around the world

- The website and ticket counts are served from a CDN close to the user.
- Each concert has one home region where all its bookings are saved. This keeps one source of truth. People far away wait a little longer when they book.
- Times are stored in UTC. A concert page shows the venue's time, and also your local time when it is different.

### 99.99% availability

That allows about 52 minutes of downtime per year. I would:

- Run the backend in at least three zones behind a load balancer. The `/health` endpoint shows which servers are working.
- Keep a second copy of the database in another zone, updated at the same time as the main one, and switch to it automatically if the main one fails.
- Release new versions slowly, a few servers at a time, with database changes that also work with the old version.
- Set alerts for errors, slow requests and stuck payments, and test the backups regularly.
- Copy bookings to a second region before confirming them, at least for concerts on sale. This makes booking slower, but if a whole region fails we don't lose bookings and sell those seats again.

If the payment provider is down, people can still see and hold tickets, and try to pay again while their hold lasts.

### Booking in under 500 ms (p95)

- Transactions are short and use indexes.
- Buyers skip locked tickets, so they don't wait for each other.
- Payment happens after the hold, and no locks are kept while waiting for the payment provider.
- For someone far away, I expect about 250 ms for the network and 50 ms for the server and database. That leaves about 200 ms to spare.

A sudden rush can go over 500 ms, as the first race demo run shows. More servers and the waiting room are there to handle that. I would run a proper load test before trusting these numbers.

## API

Booking requests need an `X-User-Id` header. Creating a booking and paying also need an `Idempotency-Key` header.

| Request | What it does |
|---|---|
| `GET /api/events` | List concerts |
| `GET /api/events/:id/availability` | Price and tickets left in each tier |
| `GET /api/events/:id/tickets?tier=VIP` | List available tickets in a tier |
| `POST /api/bookings` | Hold tickets |
| `GET /api/bookings` | List my bookings |
| `GET /api/bookings/:id` | Show one booking and its payment |
| `POST /api/bookings/:id/payment` | Pay, or try again |
| `POST /api/bookings/:id/cancel` | Cancel a hold |
| `POST /api/bookings/clear-history` | Hide my cancelled and expired bookings |
| `GET /health` | Check that the server and database work |

Example:

```bash
curl -X POST http://localhost:3000/api/bookings \
  -H "Content-Type: application/json" \
  -H "X-User-Id: asha" \
  -H "Idempotency-Key: my-first-order" \
  -d '{"eventId":"5b0c1f5e-7c1b-4d43-9a53-0d6f3f0c2a11","items":[{"tier":"VIP","quantity":2}]}'
```

## Folders

```
backend/src/modules/catalog   concerts, prices and tickets left
backend/src/modules/booking   holding, cancelling and expiring tickets
backend/src/modules/payment   paying, trying again and recovery
backend/src/shared            database, settings and errors
backend/test                  backend tests, run on a real Postgres
frontend/src                  the website
```

## How I used AI tools

I built this with Claude Code as an assistant. I did not accept its output without checking it.

- **I wrote the design first.** The approved design is in [`docs/superpowers/specs`](docs/superpowers/specs/2026-12-25-ticket-booking-design.md). The assistant wrote code from that document, one step at a time.
- **The important decisions are mine.** One row per ticket, `FOR UPDATE SKIP LOCKED`, hold first and then pay, and plain SQL so the locking is easy to review.
- **Tests decide if the code is correct, not the assistant.** The backend tests run on a real Postgres. [`concurrency.test.ts`](backend/test/concurrency.test.ts) sends 500 buyers at 50 tickets, and the race demo above repeats this against the running app.
- **I read every change before committing it.**
- **The assistant works under written rules.** [`CLAUDE.md`](CLAUDE.md) lists the rules it must not break, [`.claude/settings.json`](.claude/settings.json) limits which commands it can run without asking, and [`.claude/skills`](.claude/skills) holds a short guideline for keeping changes small and verified.

## What I would do next

- Add real login and a real payment provider
- Limit how many tickets one person can buy across several orders
- Let people choose their exact seats on a map
- Run load tests and add monitoring
