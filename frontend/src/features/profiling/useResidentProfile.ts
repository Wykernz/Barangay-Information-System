import { useEffect, useState } from "react";
import { isAxiosError } from "axios";
import type { RecordRow } from "../../demo/catalog";
import { loadResidentById, residentError } from "./residentApi";

type ProfileState = {
  key: string;
  record: RecordRow | null;
  loading: boolean;
  error: string;
};

export function useResidentProfile(
  enabled: boolean,
  residentId: string | undefined,
  revision: number,
) {
  const active = enabled && !!residentId;
  const key = JSON.stringify([residentId, revision]);

  const [state, setState] = useState<ProfileState>({
    key: "",
    record: null,
    loading: false,
    error: "",
  });

  useEffect(() => {
    if (!active || !residentId) {
      setState({
        key: "",
        record: null,
        loading: false,
        error: "",
      });
      return;
    }

    const controller = new AbortController();

    setState({
      key,
      record: null,
      loading: true,
      error: "",
    });

    void loadResidentById(residentId, controller.signal)
      .then((record) => {
        if (controller.signal.aborted) return;

        setState({
          key,
          record,
          loading: false,
          error: "",
        });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;

        setState({
          key,
          record: null,
          loading: false,
          error:
            isAxiosError(caught) && caught.response?.status === 404
              ? ""
              : residentError(caught),
        });
      });

    return () => controller.abort();
  }, [active, residentId, key]);

  const current = active && state.key === key;

  return {
    record: current ? state.record : null,
    loading: active && (!current || state.loading),
    error: current ? state.error : "",
  };
}
