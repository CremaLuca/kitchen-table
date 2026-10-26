// Runs once per server start: migrations (under an advisory lock) and the admin bootstrap.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { getRuntime } = await import('@kitchen-table/server');
    await getRuntime();
  }
}
