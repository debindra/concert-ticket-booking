import { useEffect, useState } from 'react';
import { api } from './api/client';
import type { ConcertEvent } from './api/types';
import { BookingPage } from './components/BookingPage';
import { ConcertList } from './components/ConcertList';
import { EventHeader } from './components/EventHeader';
import { MyBookings } from './components/MyBookings';
import { Notice } from './components/Notice';
import { USERS, UserSwitcher } from './components/UserSwitcher';
import { BOOKINGS_PATH, HOME_PATH, useRoute, type Route } from './route';
import { SITE_NAME } from './site';

/** Kept per window, so two windows can be two different buyers. */
const USER_KEY = 'ticket-booking-user';

export function App() {
  const route = useRoute();
  const [events, setEvents] = useState<ConcertEvent[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [userId, setUserId] = useState(() => sessionStorage.getItem(USER_KEY) ?? USERS[0]!.id);

  useEffect(() => {
    let isCurrent = true;
    api.events().then(
      (result) => {
        if (!isCurrent) return;
        setEvents(result.events);
        setHasError(false);
      },
      () => isCurrent && setHasError(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [attempt]);

  const event =
    route.page === 'concert' ? events?.find((item) => item.id === route.eventId) : undefined;

  useEffect(() => {
    document.title = pageTitle(route, event);
  }, [route.page, event]); // eslint-disable-line react-hooks/exhaustive-deps

  function switchUser(id: string): void {
    sessionStorage.setItem(USER_KEY, id);
    setUserId(id);
  }

  return (
    <>
      <header className="site-header">
        <div className="page-width">
          <a className="brand" href={HOME_PATH}>
            {SITE_NAME}
          </a>
          <nav aria-label="Main">
            <a href={HOME_PATH} aria-current={route.page === 'bookings' ? undefined : 'page'}>
              Concerts
            </a>
            <a href={BOOKINGS_PATH} aria-current={route.page === 'bookings' ? 'page' : undefined}>
              My bookings
            </a>
          </nav>
          <UserSwitcher userId={userId} onChange={switchUser} />
        </div>
      </header>

      {!events ? (
        <main className="page-width">
          {hasError ? (
            <Notice action={{ label: 'Try again', onClick: () => setAttempt((n) => n + 1) }}>
              We couldn't load the concerts.
            </Notice>
          ) : (
            <p className="muted">Loading concerts…</p>
          )}
        </main>
      ) : route.page === 'bookings' ? (
        <MyBookings key={userId} userId={userId} events={events} />
      ) : route.page === 'home' ? (
        <ConcertList userId={userId} events={events} />
      ) : event ? (
        <>
          <EventHeader event={event} />
          {/* The key gives each user and concert a fresh page, so bookings are never mixed up. */}
          <BookingPage key={`${userId}:${event.id}`} userId={userId} event={event} />
        </>
      ) : (
        <main className="page-width not-found">
          <h1>Concert not found</h1>
          <p>We couldn't find that concert.</p>
          <a className="button-link" href={HOME_PATH}>
            See all concerts
          </a>
        </main>
      )}

      <footer className="page-width site-footer">
        Prices are in US dollars and include all fees.
      </footer>
    </>
  );
}

function pageTitle(route: Route, event: ConcertEvent | undefined): string {
  if (route.page === 'bookings') return `My bookings · ${SITE_NAME}`;
  if (event) return `${event.name} · ${SITE_NAME}`;
  return `${SITE_NAME} · Concert tickets`;
}
