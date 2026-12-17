import { signedIn } from "../../../lib/auth";
import { listMedia, uploadMedia } from "../../../lib/media";
import { pilotMode } from "../../../lib/pilot";

export async function GET(req: Request) {
  if (pilotMode() !== "owner") return new Response(null, { status: 404 });
  if (!(await signedIn())) return new Response("Sign in again.", { status: 401 });
  return listMedia(req);
}

export async function POST(req: Request) {
  if (pilotMode() !== "owner") return new Response(null, { status: 404 });
  if (!(await signedIn())) return new Response("Sign in again.", { status: 401 });
  if (req.headers.get("origin") !== process.env.APP_URL)
    return new Response("Upload from the configured site.", { status: 403 });
  return uploadMedia(req);
}
