// Placeholder for a service whose module is still being built: every method
// rejects with a readable error, so the app compiles and fails visibly.
export function notBuilt<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get: (_target, prop) =>
      prop === 'then' ? undefined : () => Promise.reject(new Error(`${name}.${String(prop)} is not built yet`)),
  });
}
