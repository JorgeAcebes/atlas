import { timingSafeEqual } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { deleteExpiredStagingObjects, deleteR2Objects } from "@/lib/r2-storage";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const supabase = url && key ? createClient(url, key) : null;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("Authorization") || "";

  if (!secret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const expected = `Bearer ${secret}`;
  const authBuf = Buffer.from(auth);
  const expectedBuf = Buffer.from(expected);
  if (authBuf.length !== expectedBuf.length || !timingSafeEqual(authBuf, expectedBuf)) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (!supabase) {
    return Response.json({ ok: false, error: "Supabase not configured" }, { status: 500 });
  }

  const { error } = await supabase.from("ascents").select("id").limit(1);

  if (error) {
    console.error("Keepalive check failed:", error);
    return Response.json({ ok: false, error: "Keepalive check failed" }, { status: 500 });
  }

  // Best-effort cleanup of expired upload_intents, orphaned R2 staging/* objects (BUG-06),
  // and expired rate_limit_hits rows older than 1 hour (BUG-07)
  let expiredIntentsCleaned = 0;
  let stagingObjectsCleaned = 0;
  let rateLimitCleaned = false;
  try {
    const expiredCutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { data: expiredIntents } = await supabase
      .from("upload_intents")
      .select("id, staging_path")
      .in("status", ["pending", "confirming", "expired"])
      .lt("expires_at", expiredCutoff)
      .limit(200);

    if (Array.isArray(expiredIntents) && expiredIntents.length > 0) {
      const stagingPaths = expiredIntents
        .map((row: any) => row.staging_path)
        .filter((p: unknown): p is string => typeof p === "string" && p.startsWith("staging/"));
      if (stagingPaths.length > 0) {
        await deleteR2Objects(stagingPaths).catch(() => {});
      }
      const intentIds = expiredIntents.map((row: any) => row.id).filter(Boolean);
      if (intentIds.length > 0) {
        const { error: delErr } = await supabase
          .from("upload_intents")
          .delete()
          .in("id", intentIds);
        if (!delErr) {
          expiredIntentsCleaned = intentIds.length;
        }
      }
    }

    const stagingCleanup = await deleteExpiredStagingObjects(60 * 60 * 1000);
    stagingObjectsCleaned = stagingCleanup.deletedCount;

    const rateLimitCutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { error: rlErr } = await supabase
      .from("rate_limit_hits")
      .delete()
      .lt("hit_at", rateLimitCutoff);
    rateLimitCleaned = !rlErr;
    if (rlErr) {
      console.warn("Keepalive rate_limit_hits cleanup warning:", rlErr.message);
    }
  } catch (cleanupErr) {
    console.warn("Keepalive cleanup warning:", cleanupErr);
  }

  return Response.json({
    ok: true,
    timestamp: new Date().toISOString(),
    expiredIntentsCleaned,
    stagingObjectsCleaned,
    rateLimitCleaned,
  });
}
