/** A startup failure that the CLI renders as a diagnostic instead of a stack. */
export class StartupError extends Error {
  override readonly name: string = 'StartupError'
}
