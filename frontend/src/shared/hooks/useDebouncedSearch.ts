import { useEffect, useState } from "react";

/** Show typed text immediately, but wait for a pause before searching remotely. */
export function useDebouncedSearch(value: string) {
  const [term, setTerm] = useState(value);
  useEffect(() => {
    if (value === term) return;
    const timer = setTimeout(() => setTerm(value), value ? 250 : 0);
    return () => clearTimeout(timer);
  }, [value, term]);
  return value ? term : "";
}
