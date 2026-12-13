import { signedIn } from "../../../lib/auth";
import { listMedia, uploadMedia } from "../../../lib/media";

export async function GET(req: Request) {
  if (!(await signedIn())) return new Response("Sign in again.", { status: 401 });
  return listMedia(req);
}

export async function POST(req: Request) {
  if (!(await signedIn())) return new Response("Sign in again.", { status: 401 });
  if (req.headers.get("origin") !== process.env.APP_URL)
    return new Response("Upload from the configured site.", { status: 403 });
  return uploadMedia(req);
}
