import { useEffect, useState } from "react";

// Value debounce: returns `value` once it has stopped changing for `delay` ms
// (default 400 — the FileModal search cadence). The first render returns
// `value` immediately (no warm-up lag), a changed value restarts the timer,
// changing `delay` re-arms it, and the timer is cleared on unmount — so a
// component that unmounts mid-typing never sets state afterwards.
export function useDebounce(value, delay = 400) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}
