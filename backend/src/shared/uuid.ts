const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Postgres raises an error for a malformed uuid, so check before using one in a query. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
