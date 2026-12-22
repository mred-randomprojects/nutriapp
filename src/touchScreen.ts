import { useEffect, useState } from "react";

const COARSE_POINTER_QUERY = "(hover: none) and (pointer: coarse)";

/**
 * True on a touch screen (phone, tablet). There a tap on a row edits it, and
 * selects it only in passing: it does not say where the next entry goes.
 */
export function isTouchScreen(): boolean {
  return typeof window !== "undefined" && window.matchMedia(COARSE_POINTER_QUERY).matches;
}

export function useIsTouchScreen(): boolean {
  const [isTouch, setIsTouch] = useState(isTouchScreen);
  useEffect(() => {
    const query = window.matchMedia(COARSE_POINTER_QUERY);
    const onChange = () => setIsTouch(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return isTouch;
}
