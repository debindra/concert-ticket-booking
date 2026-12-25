import { useSyncExternalStore } from 'react';

export type Route = { page: 'home' } | { page: 'concert'; eventId: string } | { page: 'bookings' };

export const HOME_PATH = '#/';
export const BOOKINGS_PATH = '#/bookings';
export const concertPath = (eventId: string) => `#/concerts/${eventId}`;

export function parseRoute(hash: string): Route {
  const [, page, id] = hash.split('/');
  if (page === 'concerts' && id) return { page: 'concert', eventId: decodeURIComponent(id) };
  if (page === 'bookings') return { page: 'bookings' };
  return { page: 'home' };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/**
 * The page comes from the address after "#", so the back button and a refresh both work, and the
 * built site needs no server-side routing.
 */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}
