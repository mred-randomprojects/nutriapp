import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/**
 * Cancel a page that can be opened from anywhere: go back to where it was
 * opened (the day being looked at, the Trend…), never to a fixed page.
 * `fallback` is only for a page opened directly by its URL, with nothing in
 * the app behind it (React Router gives that entry the key "default").
 */
export function useLeavePage(fallback: string): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return useCallback(() => {
    if (key === "default") navigate(fallback, { replace: true });
    else navigate(-1);
  }, [fallback, key, navigate]);
}
