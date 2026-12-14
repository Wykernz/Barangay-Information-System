import { useEffect, useRef, useState, type RefObject } from "react";
import type { Position } from "../features/gis/api";

/** Shared one-shot draft controller. Never saves or verifies a location. */
export function useFieldLocationDraft(
  sessionIsCurrent: () => boolean,
  submissionInProgress: RefObject<boolean>,
) {
  const [latitude, setLatitude] = useState("");

  const [longitude, setLongitude] = useState("");

  const [source, setSource] = useState("");

  const [accuracy, setAccuracy] = useState("");

  const [gpsStatus, setGpsStatus] = useState("");

  const [collectionMethod, setCollectionMethod] = useState(
    "Offline staff coordinate entry",
  );

  const positionRequest = useRef(0);

  useEffect(() => {
    const visibility = () => {
      if (document.hidden) {
        positionRequest.current++;
      }
    };

    document.addEventListener("visibilitychange", visibility);

    return () => {
      positionRequest.current++;

      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  function editCoordinate(value: string, change: (value: string) => void) {
    if (submissionInProgress.current || !sessionIsCurrent()) {
      return;
    }

    positionRequest.current++;

    change(value);

    if (collectionMethod === "Offline browser device position") {
      setCollectionMethod("Offline staff coordinate entry");

      setAccuracy("");

      if (source === "Browser device position") {
        setSource("");
      }

      setGpsStatus(
        "Coordinates changed manually. Enter their source before queuing.",
      );
    }
  }

  function selectMapPosition(position: Position) {
    // Reject map callbacks from a locked,
    // expired or currently submitting session.
    if (submissionInProgress.current || !sessionIsCurrent()) {
      return;
    }

    const { latitude: lat, longitude: lon } = position;

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      return;
    }

    // Invalidate any outstanding device
    // geolocation request.
    positionRequest.current++;

    setLatitude(lat.toFixed(6));

    setLongitude(lon.toFixed(6));

    // A manually selected position must not
    // inherit another location's accuracy.
    setAccuracy("");

    setSource("");

    setCollectionMethod("Offline staff coordinate entry");

    setGpsStatus(
      "Location selected on the geographic map. Enter its source and review the coordinates before queuing.",
    );
  }

  function proposeDevicePosition() {
    if (submissionInProgress.current || !sessionIsCurrent()) {
      return;
    }

    if (!window.isSecureContext || !navigator.geolocation) {
      setGpsStatus(
        "Device location needs a trusted HTTPS connection and browser geolocation support.",
      );

      return;
    }

    const request = ++positionRequest.current;

    setGpsStatus("Requesting one device position...");

    try {
      navigator.geolocation.getCurrentPosition(
        (value) => {
          if (request !== positionRequest.current || !sessionIsCurrent()) {
            return;
          }

          const {
            latitude: lat,
            longitude: lon,
            accuracy: metres,
          } = value.coords;

          if (
            ![lat, lon, metres].every(Number.isFinite) ||
            Math.abs(lat) > 90 ||
            Math.abs(lon) > 180 ||
            metres < 0 ||
            metres > 999999.99
          ) {
            setGpsStatus(
              "Device position was invalid. No coordinates were changed.",
            );

            return;
          }

          setLatitude(lat.toFixed(6));

          setLongitude(lon.toFixed(6));

          setAccuracy(metres.toFixed(2));

          setSource("Browser device position");

          setCollectionMethod("Offline browser device position");

          setGpsStatus(
            `Device estimate proposed with browser-reported accuracy ±${Math.round(
              metres,
            )} m. Review the exact house and queue explicitly.`,
          );
        },

        (failure) => {
          if (request !== positionRequest.current || !sessionIsCurrent()) {
            return;
          }

          setGpsStatus(
            failure.code === 1
              ? "Location permission was denied. Enter known coordinates manually."
              : "Device position timed out or failed. Retry or enter known coordinates manually.",
          );
        },

        {
          enableHighAccuracy: true,

          timeout: 10000,

          maximumAge: 0,
        },
      );
    } catch {
      if (request === positionRequest.current && sessionIsCurrent()) {
        setGpsStatus(
          "Device location could not start. Enter known coordinates manually.",
        );
      }
    }
  }

  function reset() {
    positionRequest.current++;
    setLatitude("");
    setLongitude("");
    setAccuracy("");
    setSource("");
    setGpsStatus("");
    setCollectionMethod("Offline staff coordinate entry");
  }
  return {
    latitude,
    longitude,
    source,
    accuracy,
    gpsStatus,
    collectionMethod,
    positionRequest,
    setLatitude,
    setLongitude,
    setSource,
    setAccuracy,
    editCoordinate,
    selectMapPosition,
    proposeDevicePosition,
    reset,
  };
}
