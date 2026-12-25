const STEPS = ['Choose tickets', 'Pay', 'Confirmed'];

/** Shows where the buyer is in the booking. `current` counts from 1. */
export function Steps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="steps" aria-label="Booking steps">
      {STEPS.map((label, index) => (
        <li
          key={label}
          className={index + 1 < current ? 'step-done' : undefined}
          aria-current={index + 1 === current ? 'step' : undefined}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}
