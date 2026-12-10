/** A drawn "x": unlike the ✕ character, it sits dead center in a round button. */
export function CloseIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M1 1l8 8M9 1L1 9" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
