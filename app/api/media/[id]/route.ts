import { serveMedia } from "../../../../lib/media";

// Providers fetch the unguessable URL without an owner session.
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  return serveMedia(req, (await context.params).id);
}

export const HEAD = GET;
