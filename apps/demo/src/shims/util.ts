export function promisify<T>(fn: (...args: any[]) => void) { // eslint-disable-line @typescript-eslint/no-explicit-any
  return (...args: unknown[]) => new Promise<T>((resolve, reject) => fn(...args, (e: unknown, v: T) => (e ? reject(e) : resolve(v))));
}
export default { promisify };
