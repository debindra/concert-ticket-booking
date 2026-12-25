import { useEffect, useState, type ReactNode } from 'react';
import { api } from './api/client';
import type { ConcertEvent } from './api/types';
import { BookingPage } from './components/BookingPage';
import { ConcertHeader } from './components/ConcertHeader';
import { ConcertList } from './components/ConcertList';
import { MyBookings } from './components/MyBookings';
import { Notice } from './components/Notice';
import { USERS, UserSwitcher } from './components/UserSwitcher';
import { useLoad } from './hooks/useLoad';
import { BOOKINGS_PATH, HOME_PATH, useRoute, type Route } from './route';
import { SITE_NAME } from './site';

/** Kept per window, so two windows can be two different buyers. */
const USER_KEY = 'ticket-booking-user';

export function App() {
  const route = useRoute();
  const { data, hasError, reload } = useLoad(api.events);
  const [userId, setUserId] = useState(() => sessionStorage.getItem(USER_KEY) ?? USERS[0]!.id);

  const events = data?.events;
  const event =
    route.page === 'concert' ? events?.find((item) => item.id === route.eventId) : undefined;

  useEffect(() => {
    document.title = pageTitle(route.page, event);
  }, [route.page, event]);

  function switchUser(id: string): void {
    sessionStorage.setItem(USER_KEY, id);
    setUserId(id);
  }

  function renderPage(): ReactNode {
    if (!events) {
      return (
        <main className="page-width">
          {hasError ? (
            <Notice action={{ label: 'Try again', onClick: reload }}>
              We couldn't load the concerts.
            </Notice>
          ) : (
            <p className="muted">Loading concerts…</p>
          )}
        </main>
      );
    }
    if (route.page === 'bookings') {
      return <MyBookings key={userId} userId={userId} events={events} />;
    }
    if (route.page === 'home') return <ConcertList userId={userId} events={events} />;
    if (!event) return <ConcertNotFound />;
    return (
      <>
        <ConcertHeader event={event} />
        {/* The key gives each user and concert a fresh page, so bookings are never mixed up. */}
        <BookingPage key={`${userId}:${event.id}`} userId={userId} event={event} />
      </>
    );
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

      {renderPage()}

      <footer className="page-width site-footer">
        Prices are in US dollars and include all fees.
      </footer>
    </>
  );
}

function ConcertNotFound() {
  return (
    <main className="page-width not-found">
      <h1>Concert not found</h1>
      <p>We couldn't find that concert.</p>
      <a className="button-link" href={HOME_PATH}>
        See all concerts
      </a>
    </main>
  );
}

function pageTitle(page: Route['page'], event: ConcertEvent | undefined): string {
  if (page === 'bookings') return `My bookings · ${SITE_NAME}`;
  if (event) return `${event.name} · ${SITE_NAME}`;
  return `${SITE_NAME} · Concert tickets`;
}
