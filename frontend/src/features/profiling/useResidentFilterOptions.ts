import { useEffect, useState } from "react";
import {
  loadResidentFilterOptions,
  residentError,
  type ResidentFilterOptions,
} from "./residentApi";

type FilterOptionsState = {
  key: string;
  options: ResidentFilterOptions | null;
  loading: boolean;
  error: string;
};

export function useResidentFilterOptions(
  enabled: boolean,
  revision: number,
) {
  const [retryVersion, setRetryVersion] = useState(0);
  const key = JSON.stringify([revision, retryVersion]);

  const [state, setState] = useState<FilterOptionsState>({
    key: "",
    options: null,
    loading: false,
    error: "",
  });

  useEffect(() => {
    if (!enabled) {
      setState({
        key: "",
        options: null,
        loading: false,
        error: "",
      });
      return;
    }

    const controller = new AbortController();

    setState({
      key,
      options: null,
      loading: true,
      error: "",
    });

    void loadResidentFilterOptions(controller.signal)
      .then((options) => {
        if (controller.signal.aborted) return;

        setState({
          key,
          options,
          loading: false,
          error: "",
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;

        setState({
          key,
          options: null,
          loading: false,
          error: residentError(caught),
        });
      });

    return () => controller.abort();
  }, [enabled, key]);

  const current = enabled && state.key === key;

  return {
    options: current ? state.options : null,
    loading: enabled && (!current || state.loading),
    error: current ? state.error : "",
    retry: () => setRetryVersion((value) => value + 1),
  };
}
