export type MobileAccess = "trusted-https" | "development" | "untrusted";

/** Browser trust is necessary for a phone PWA, but does not prove LAN isolation. */
export function mobileAccess(
  protocol: string,
  hostname: string,
  secure: boolean,
): MobileAccess {
  if (protocol === "https:" && secure) return "trusted-https";
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  )
    return "development";
  return "untrusted";
}

export function offlinePreparationAvailable(
  secure: boolean,
  encryption: boolean,
): boolean {
  return secure && encryption;
}
