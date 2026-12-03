/** Product-owned identifiers used by the bundled Electron runtime. */

/** User-facing application name and Electron userData owner. */
export const DESKTOP_PRODUCT_NAME = 'MAIKO'

/** Operating-system deep-link scheme owned by MAIKO Desktop. */
export const DESKTOP_PROTOCOL_SCHEME = 'maiko'

/** Build the only product deep link currently accepted by Desktop. */
export function desktopOpenUrl(): string {
  return `${DESKTOP_PROTOCOL_SCHEME}://open`
}
