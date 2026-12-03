/** User-facing application name and Electron userData owner. */
export const DESKTOP_PRODUCT_NAME: 'MAIKO'

/** Reverse-DNS identifier used by the disposable development bundle. */
export const DESKTOP_DEVELOPMENT_APP_ID: 'com.bmwu.maiko.dev'

/** Operating-system deep-link scheme owned by MAIKO Desktop. */
export const DESKTOP_PROTOCOL_SCHEME: 'maiko'

/** Stable prefix for installers, update payloads, and retained build artifacts. */
export const DESKTOP_ARTIFACT_PREFIX: 'maiko'

/** Canonical URL that focuses or recreates the primary MAIKO window. */
export function desktopOpenUrl(): 'maiko://open'
