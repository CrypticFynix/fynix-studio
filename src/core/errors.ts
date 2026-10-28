export class CommandError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CommandError'
  }
}

export function fail(message: string): never {
  throw new CommandError(message)
}
