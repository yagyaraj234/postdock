import { z } from "zod";
import { requireAccount } from "@/lib/accounts";
import { signedIn } from "@/lib/auth";
import { db } from "@/lib/db";
import { listAssets, previewAsset, uploadAsset } from "@/lib/flow-rich";
import { pilotMode } from "@/lib/pilot";

async function media(req: Request) {
  if (pilotMode() !== "owner") return new Response(null, { status: 404 });
  if (!(await signedIn())) return new Response("Sign in again.", { status: 401 });
  if (req.method === "POST" && req.headers.get("origin") !== process.env.APP_URL)
    return new Response("Upload from the configured site.", { status: 403 });
  const { data: accountId } = z.uuid().safeParse(new URL(req.url).searchParams.get("accountId"));
  if (!accountId) return new Response("Choose an Instagram profile.", { status: 400 });
  try {
    await requireAccount(accountId, "instagram", db);
    if (req.method === "POST") return await uploadAsset(req, accountId);
    const asset = req.headers.get("x-postdock-asset");
    return asset ? await previewAsset(accountId, asset) : await listAssets(accountId);
  } catch {
    return new Response("Upload failed. Check the profile and storage.", { status: 400 });
  }
}

export { media as GET, media as POST };
