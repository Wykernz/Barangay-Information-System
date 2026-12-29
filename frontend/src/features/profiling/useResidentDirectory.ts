import { useEffect, useState } from "react";
import {
  loadResidentPage,
  residentError,
  type ResidentPageQuery,
  type ResidentPageResult,
} from "./residentApi";

type DirectoryState = {
  key: string;
  result: ResidentPageResult | null;
  loading: boolean;
  error: string;
};

/**
 * Dedicated server-driven directory requests.
 *
 * Does not replace the shared resident collection used by
 * household relationships and other existing workflows.
 */
export function useResidentDirectory(
  enabled: boolean,
  query: ResidentPageQuery,
  revision: number,
) {
  const queryKey = JSON.stringify(query);
  const requestKey = JSON.stringify([queryKey, revision]);

  const [state, setState] = useState<DirectoryState>({
    key: "",
    result: null,
    loading: false,
    error: "",
  });

  const [retryVersion, setRetryVersion] = useState(0);

  const activeKey = JSON.stringify([requestKey, retryVersion]);

  useEffect(() => {
    if (!enabled) {
      setState({
        key: "",
        result: null,
        loading: false,
        error: "",
      });
      return;
    }

    const controller = new AbortController();
    const request = JSON.parse(queryKey) as ResidentPageQuery;

    setState({
      key: activeKey,
      result: null,
      loading: true,
      error: "",
    });

    const timer = window.setTimeout(() => {
      void loadResidentPage(request, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;

          setState({
            key: activeKey,
            result,
            loading: false,
            error: "",
          });
        })
        .catch((caught: unknown) => {
          if (controller.signal.aborted) return;

          setState({
            key: activeKey,
            result: null,
            loading: false,
            error: residentError(caught),
          });
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, queryKey, activeKey]);

  const current = enabled && state.key === activeKey;

  return {
    result: current ? state.result : null,
    loading: enabled && (!current || state.loading),
    error: current ? state.error : "",
    retry: () => setRetryVersion((value) => value + 1),
  };
}
