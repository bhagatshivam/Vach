// A screen that throws while rendering when the test says so (hardening-chromium.mjs, "guard"): inside the real AppErrorBoundary it must become a plain message with a way back.
import { useEffect, useState } from 'react';

export default function Bomb() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const on = () => setArmed(true);
    window.addEventListener('vach-test-crash', on);
    return () => window.removeEventListener('vach-test-crash', on);
  }, []);
  if (armed) throw new Error('render exploded');
  return <p id="bomb-ok">the library is showing</p>;
}
