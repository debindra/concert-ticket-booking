import { AppError } from '../../shared/errors.js';
import type { BookingStatus } from './types.js';

/** Refusals that more than one booking or payment action can give. */

export const bookingNotFound = () =>
  new AppError(404, 'BOOKING_NOT_FOUND', 'This booking does not exist.');

export const bookingNotHeld = (status: BookingStatus) =>
  new AppError(409, 'BOOKING_NOT_HELD', `This booking is already ${status}.`);

export const paymentInProgress = () =>
  new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment for this booking is running.');
