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

With the app running, this sends 500 buyers at once to fight for the Front Row tickets that are left (50 on a new database):

```bash
docker compose exec backend npm run race-demo
```

Result from my laptop (Apple M2 Pro, 16 GB). Two Front Row tickets were already sold when I ran it:

```
Buyers at the same moment   500
Front Row tickets on sale   48
Tickets held                48
Told "sold out" or "busy"   452
Unexpected errors           0
Tickets given out twice     0
95% of answers within       739 ms

PASSED: no ticket was double-booked.
```

I ran it three times right after a fresh build and no ticket was given out twice. 95% of the answers came back within 739 ms on the first run, then 340 ms and 324 ms. This is a hard test: all 500 requests hit one server at the same instant. [Where the time goes](#where-the-time-goes-in-a-rush) explains these numbers.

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

This project runs as one server and one database. Below is how I would grow it. **The numbers in this section are estimates, not test results, unless I say they were measured.**

What runs today:

```mermaid
flowchart LR
  B[Browser] --> N[nginx<br/>serves the website]
  N --> A[Backend<br/>one Node.js process]
  A --> P[(Postgres)]
  A -.-> Pay[Payment provider<br/>simulated]
```

What I would run for 50,000 people at once:

```mermaid
flowchart LR
  U[Buyers worldwide] --> CDN[CDN<br/>website and ticket counts,<br/>cached for 1 second]
  CDN --> WR[Waiting room<br/>and rate limits]
  WR --> LB[Load balancer]
  subgraph Region["Home region of the concert"]
    LB --> A1[Backend, zone A]
    LB --> A2[Backend, zone B]
    LB --> A3[Backend, zone C]
    A1 & A2 & A3 --> PB[PgBouncer]
    PB --> PG[(Postgres, main)]
    PG == every commit ==> SB[(Standby, other zone)]
  end
  PG -. copy .-> DR[(Copy in a second region)]
  A1 & A2 & A3 -.-> Pay[Payment provider]
```

The design does not change, only the number of copies. Postgres stays the one place that decides who owns a ticket.

### 1 million daily users, 50,000 at once

- **Viewing tickets** is most of the traffic. 50,000 people refreshing every 5 seconds is about 10,000 requests per second. A CDN can answer nearly all of them, because the ticket counts can be cached for 1 second. The backend already sends the right cache headers and has its own 1-second cache, so each backend copy asks the database about once per second per concert.
- **Booking** is much smaller. If all 50,000 people book within one minute, that is about 830 bookings per second.
  - A booking with no waiting took about 25 ms on my laptop (measured, see below). If it uses a database connection for about 30 ms, 830 bookings per second keep about 25 connections busy. Buyers who lose cost more than buyers who win, so I would plan for about 100 connections.
  - Each backend copy has a pool of 20 connections. I would run 5 to 10 copies, since the backend keeps no important data in memory, and put a connection pooler such as PgBouncer in front of Postgres so that adding copies does not add database connections without limit.
- **The background jobs run in every backend copy.** That is safe today. The job that ends old holds uses `SKIP LOCKED`, so each hold is ended by one copy. The job that finishes interrupted payments repeats the charge with the same payment ID, so the buyer is charged once. With many copies this is repeated work, so I would move both jobs to one small worker with a spare.
- **One very popular tier is the hard case.** With `SKIP LOCKED`, each buyer has to pass over the tickets that other buyers have locked at that moment. With a few hundred buyers on one tier this is cheap. With tens of thousands it is not, and almost all of them would lose anyway. So very popular concerts need a waiting room that lets people in a few hundred at a time. I would also add rate limits per user and per address.
- **If one database is not enough,** I would split the data by concert. Bookings for different concerts don't depend on each other, so no transaction would cross two databases.

### Where the time goes in a rush

I measured this on my laptop by sending different numbers of buyers at the same moment for the same 48 Front Row tickets. Each cell is the range of two runs. The first version of the code was too slow for buyers who lose, so I changed it. The table shows both.

| Buyers at once | 95% of answers within, before | After the change |
|---|---|---|
| 20 | 33 to 97 ms | 25 to 26 ms |
| 100 | 141 to 218 ms | 123 to 148 ms |
| 250 | 244 to 337 ms | 194 to 237 ms |
| 500 | 399 to 459 ms | 301 to 311 ms |

What the first measurement showed:

- **The work for one booking is small.** With 20 buyers nobody waits, because there are 20 database connections.
- **The rest was waiting for a database connection.** To check this, I added timers to the booking code for a short time and sent 500 buyers four times. A buyer who lost spent 336 to 359 ms in the booking code on average. Of that, 183 to 270 ms was waiting for one of the 20 connections before a transaction could start. With 20 buyers that wait was 0 ms.
- **Buyers who lose waited longest.** A winner needs a connection twice. A loser needed one four times: to read the prices, to try the booking, to release any holds that have run out, and to count again. The last two make sure it does not say "sold out" while tickets are about to come back. Each time, the loser waited in line again. Those two steps took 146 to 170 ms per loser, and in a rush most buyers lose, so they decide the 95% number.
- **The retry pauses played no part.** The backend pauses 20 to 50 ms and tries again only when tickets exist but other buyers have them locked. In these runs that never happened: every request got its answer on the first try.

What I changed:

- **Buyers who fail at the same moment now share one release and one count** ([`shared-run.ts`](backend/src/shared/shared-run.ts)). Before, 452 losers ran the same two queries 452 times. A buyer never uses a result that is older than its own failed attempt, so it gets the same answer as before. Only the reading and the tidying up are shared. Holding a ticket still locks rows in the buyer's own transaction, so this has no effect on who gets a ticket.
- With 500 buyers, the 452 losers now have their answer within 302 to 312 ms, and the 48 winners within 174 ms.
- **The backend opens all 20 database connections before it takes requests, and keeps them open.** Before, the pool closed a connection after 10 quiet seconds, so the first buyers after any quiet moment had to wait for new ones. This helped the first rush after a start less than I hoped: see below.

What is still slow:

- **The first rush after a start.** Over four fresh starts, the first race demo run took 557 to 739 ms. Later runs took 297 to 340 ms. Before the connections were opened at start-up, the first run took 757 to 830 ms, so opening connections was only a small part of it. My guess for the rest is code and database connections that have not done this work before, but I have not measured it.
- **The line itself.** The time still grows with the crowd, because 500 requests share one Node.js process and 20 database connections.

What I would change next, in this order:

1. Run more backend copies behind PgBouncer. This shortens the line directly.
2. Add the waiting room, so that one server never gets 500 requests in the same instant.
3. Find out what makes the first rush slow, and if it is cold code, send a few practice bookings before a new copy takes traffic.
4. Answer "sold out" at once when the 1-second ticket count already says zero. The downside: a buyer could be told "sold out" up to a second before a released ticket comes back.

### Users around the world

- The website and ticket counts are served from a CDN close to the user.
- Each concert has one home region where all its bookings are saved. This keeps one source of truth. People far away wait a little longer when they book.
- Times are stored in UTC. A concert page shows the venue's time, and also your local time when it is different.

### 99.99% availability

That allows about 52 minutes of downtime per year, or about 4 minutes per month.

A booking needs the CDN, the load balancer, a backend and the database to all work at once, so the whole is less available than its weakest part. The backend is easy: it keeps no data, so I run several copies. The database is the hard part, because there is only one main copy. Switching to the standby usually takes one to two minutes, so the whole year's allowance covers only a few dozen switches. Most of the plan below is about making those switches rare and short.

I would:

- Run the backend in at least three zones behind a load balancer. The `/health` endpoint shows which servers are working.
- Keep a standby database in another zone that receives every commit before the buyer gets an answer, and switch to it automatically if the main one fails. No confirmed booking is lost in the switch.
- Release new versions slowly, a few servers at a time, with database changes that also work with the old version. The backend already finishes its open requests before it stops.
- Set alerts for errors, slow requests and stuck payments, and test the backups and the switch to the standby regularly.
- Copy bookings to a second region before confirming them, at least for concerts on sale. This makes booking slower, but if a whole region fails we don't lose bookings and sell those seats again. Moving to the second region would be a decision made by a person, and I would aim to finish it within 15 minutes.

What happens when a part fails:

| What fails | What buyers notice | How it recovers |
|---|---|---|
| One backend copy | Nothing. Requests in flight are sent again with the same `Idempotency-Key`. | The load balancer stops using it within seconds. |
| A whole zone | Nothing, or a short slowdown. | The other two zones carry the load. Each must have room for half of it. |
| The main database | Viewing still works from the CDN. Booking fails for one to two minutes with "please try again". | Automatic switch to the standby. Holds that ran out in the meantime are released by the background job. |
| The payment provider | People can still see and hold tickets, and try to pay again while their hold lasts. | A payment with an unknown result stays "processing", and the recovery job finishes it without charging twice. |
| A whole region | Booking for concerts in that region stops. | Manual move to the second region, which already has every confirmed booking. |
| A bad release | A few buyers see errors. | The slow release is stopped and rolled back before it reaches most servers. |

The one thing I would never trade for availability is the single owner per ticket. If the database cannot be reached, booking stops. It does not continue from a copy that might be out of date.

### Booking in under 500 ms (p95)

- Transactions are short and use indexes.
- Buyers skip locked tickets, so they don't wait for each other.
- Payment happens after the hold, and no locks are kept while waiting for the payment provider.
- For someone far away, I expect about 250 ms for the network and 50 ms for the server and database. That leaves about 200 ms to spare.

A sudden rush on one server can go over 500 ms, as the first race demo run after a start shows. The cause is waiting in line, not slow queries: see [Where the time goes](#where-the-time-goes-in-a-rush). More servers and the waiting room are there to handle that. I would run a proper load test before trusting these numbers.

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
