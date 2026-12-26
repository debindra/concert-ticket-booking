# Concert Ticket Booking

React + TypeScript frontend, Node.js (Fastify) + TypeScript backend, Postgres. Plain SQL, no ORM.
`README.md` explains the design. `docs/superpowers/specs/` has the approved design document.

## Commands

Run these inside `backend/` or `frontend/`:

- `npm test` runs the tests once (Vitest).
- `npm run lint` runs ESLint and the type check.
- `npm run dev` starts the dev server.

The backend tests use a real Postgres. Start it first from the repo root:
`docker compose up -d postgres`. The tests create their own separate test database.

With the full stack running, `docker compose exec backend npm run race-demo` sends 500 buyers
at 50 tickets and reports any ticket given out twice.

## Rules that must not break

The one critical requirement is that a ticket never has two owners.

- Tickets are picked with `FOR UPDATE SKIP LOCKED` inside a transaction
  (`backend/src/modules/booking/allocate.ts`). Do not replace this with counters, application
  locks or an ORM.
- An order is filled completely or not at all.
- A user has one active hold per concert. A unique index enforces it.
- Creating a booking and paying both need an `Idempotency-Key`. A repeat returns the first result.
- No lock is held while waiting for the payment provider.
- Money is stored as integer cents. Times are stored in UTC.

After any change to `backend/src/modules/booking/`, `backend/src/modules/payment/` or a
migration, run `backend/test/concurrency.test.ts` and the race demo, and report both results.

## Working rules

- Tests and lint must pass in the package you changed before you say the work is done.
- A bug fix starts with a test that fails because of the bug.
- Ask before adding a dependency or new infrastructure (Redis, queues, an ORM).
- Migrations are append-only. Add a new numbered file in `backend/src/shared/migrations/`;
  never edit one that exists.
- Change only what the task needs. Mention unrelated problems; do not fix them unasked.
- Do not commit or push unless asked.

## Commits

Conventional style, as in the history: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`,
with an optional scope such as `feat(backend):`. No AI attribution lines.
