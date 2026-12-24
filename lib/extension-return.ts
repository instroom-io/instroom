// Where signup may send someone who came from the Chrome extension. A fixed
// list, because the value arrives in the URL.
const EXTENSION_RETURN_PATHS = ["/extension/connect", "/extension/pro"]

export function extensionReturnPath(value: string | null | undefined): string | null {
  return value && EXTENSION_RETURN_PATHS.includes(value) ? value : null
}
