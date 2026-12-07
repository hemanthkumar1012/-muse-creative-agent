import { getFal } from "@/lib/server/fal";
import { guard, jsonError } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Vercel functions accept request bodies up to about 4.5 MB. The browser shrinks
// large photos before upload; bigger videos should be shared as a link.
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED = /^(image|video|audio)\//;

/**
 * POST /api/upload  (multipart form, field "file")
 * Stores the file on fal storage and returns a public URL the agent can read.
 * The fal key never leaves the server.
 */
export async function POST(req: Request) {
  const blocked = guard(req, { limit: 40 });
  if (blocked) return blocked;
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof Blob)) {
      return Response.json({ error: { message: "No file received." }, retryable: false }, { status: 400 });
    }
    if (!ALLOWED.test(file.type)) {
      return Response.json(
        { error: { message: "Only images, videos and audio files can be attached." }, retryable: false },
        { status: 415 },
      );
    }
    if (file.size > MAX_BYTES) {
      return Response.json(
        { error: { message: "That file is over 4 MB. Paste a link to it instead." }, retryable: false },
        { status: 413 },
      );
    }
    const fal = getFal();
    const url = await fal.storage.upload(file);
    return Response.json({ url });
  } catch (err) {
    return jsonError(err);
  }
}
