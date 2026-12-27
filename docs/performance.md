# Where the time goes in a rush

This is the full version of the short section in the [README](../README.md#where-the-time-goes-in-a-rush).

I measured this on my laptop (Apple M2 Pro, 16 GB) by sending different numbers of buyers at the same moment for the same 48 Front Row tickets. Each cell is the range of two runs. The first version of the code was too slow for buyers who lose, so I changed it. The table shows both.

| Buyers at once | 95% of answers within, before | After the change |
|---|---|---|
| 20 | 33 to 97 ms | 25 to 26 ms |
| 100 | 141 to 218 ms | 123 to 148 ms |
| 250 | 244 to 337 ms | 194 to 237 ms |
| 500 | 399 to 459 ms | 301 to 311 ms |

## What the first measurement showed

- **The work for one booking is small.** With 20 buyers nobody waits, because there are 20 database connections.
- **The rest was waiting for a database connection.** To check this, I added timers to the booking code for a short time and sent 500 buyers four times. A buyer who lost spent 336 to 359 ms in the booking code on average. Of that, 183 to 270 ms was waiting for one of the 20 connections before a transaction could start. With 20 buyers that wait was 0 ms.
- **Buyers who lose waited longest.** A winner needs a connection twice. A loser needed one four times: to read the prices, to try the booking, to release any holds that have run out, and to count again. The last two make sure it does not say "sold out" while tickets are about to come back. Each time, the loser waited in line again. Those two steps took 146 to 170 ms per loser, and in a rush most buyers lose, so they decide the 95% number.
- **The retry pauses played no part.** The backend pauses 20 to 50 ms and tries again only when tickets exist but other buyers have them locked. In these runs that never happened: every request got its answer on the first try.

## What I changed

- **Buyers who fail at the same moment now share one release and one count** ([`shared-run.ts`](../backend/src/shared/shared-run.ts)). Before, 452 losers ran the same two queries 452 times. A buyer never uses a result that is older than its own failed attempt, so it gets the same answer as before. Only the reading and the tidying up are shared. Holding a ticket still locks rows in the buyer's own transaction, so this has no effect on who gets a ticket.
- With 500 buyers, the 452 losers now have their answer within 302 to 312 ms, and the 48 winners within 174 ms.
- **The backend opens all 20 database connections before it takes requests, and keeps them open.** Before, the pool closed a connection after 10 quiet seconds, so the first buyers after any quiet moment had to wait for new ones. This helped the first rush after a start less than I hoped: see below.

## What is still slow

- **The first rush after a start or a long quiet time.** Over four fresh starts, the first race demo run took 557 to 739 ms. Later runs took 297 to 340 ms. Before the connections were opened at start-up, the first run took 757 to 830 ms, so opening connections was only a small part of it. The same happens after the server has been idle: four runs in a row after about 35 quiet minutes took 511, 592, 316 and 311 ms. My guess for the rest is code and database connections that have not done this work recently, but I have not measured it.
- **The line itself.** The time still grows with the crowd, because 500 requests share one Node.js process and 20 database connections.

## What I would change next, in this order

1. Run more backend copies behind PgBouncer. This shortens the line directly.
2. Add the waiting room, so that one server never gets 500 requests in the same instant.
3. Find out what makes the first rush slow, and if it is cold code, send a few practice bookings before a new copy takes traffic.
4. Answer "sold out" at once when the 1-second ticket count already says zero. The downside: a buyer could be told "sold out" up to a second before a released ticket comes back.
