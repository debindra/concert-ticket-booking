const server = process.env.TEST_DATABASE_SERVER ?? 'postgres://postgres:postgres@localhost:5433';

export const ADMIN_DATABASE_URL = `${server}/postgres`;
export const TEST_DATABASE_URL = `${server}/concert_ticket_booking_test`;
