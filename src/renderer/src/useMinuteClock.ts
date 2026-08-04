import { useEffect, useState } from "react";
import { getMillisecondsUntilNextLocalMinute } from "./dateReview";

export function useMinuteClock(): Date {
  const [currentTime, setCurrentTime] = useState(() => new Date());

  useEffect(() => {
    let timerId: number | null = null;
    const updateClock = () => setCurrentTime(new Date());
    const scheduleNextMinute = () => {
      timerId = window.setTimeout(() => {
        updateClock();
        scheduleNextMinute();
      }, getMillisecondsUntilNextLocalMinute());
    };
    const refreshVisibleWindow = () => {
      if (document.visibilityState === "hidden") return;
      if (timerId !== null) window.clearTimeout(timerId);
      updateClock();
      scheduleNextMinute();
    };

    scheduleNextMinute();
    document.addEventListener("visibilitychange", refreshVisibleWindow);
    window.addEventListener("focus", refreshVisibleWindow);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener("visibilitychange", refreshVisibleWindow);
      window.removeEventListener("focus", refreshVisibleWindow);
    };
  }, []);

  return currentTime;
}
