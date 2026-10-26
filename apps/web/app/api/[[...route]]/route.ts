// The only server route: everything under /api (REST API and /api/auth) is the Hono app.
import { getRuntime } from '@kitchen-table/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handler = async (request: Request) => (await getRuntime()).app.fetch(request);

export {
  handler as DELETE,
  handler as GET,
  handler as HEAD,
  handler as OPTIONS,
  handler as PATCH,
  handler as POST,
  handler as PUT,
};
