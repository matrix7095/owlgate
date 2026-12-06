export function assertNever(value: never, context = "unexpected value"): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}
