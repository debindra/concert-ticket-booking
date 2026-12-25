import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCountdown } from '../src/hooks/useCountdown';

describe('useCountdown', () => {
  it('is right even when the browser clock is 10 minutes wrong', () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T12:10:00Z') });
    const { result } = renderHook(() =>
      useCountdown('2027-01-01T12:05:00Z', '2027-01-01T12:00:00Z'),
    );
    expect(result.current).toBe(300);
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toBe(240);
  });

  it('stops at zero', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useCountdown('2027-01-01T12:00:02Z', '2027-01-01T12:00:00Z'),
    );
    act(() => vi.advanceTimersByTime(10_000));
    expect(result.current).toBe(0);
  });
});
