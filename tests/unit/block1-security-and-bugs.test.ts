import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, it, expect } from "vitest";
import { countries } from "@/data/countries";
import { peaks } from "@/data/peaks";
import { parseRequestedScopes } from "@/lib/api-auth";
import { datesOverlap } from "@/lib/companions";
import { filterFeedItems } from "@/lib/feed-filter";
import { detectSafeImageMime } from "@/lib/photo-security";
import { checkStorageLimit } from "@/lib/r2-storage";
import { getClientIp } from "@/lib/rate-limit";
import { ImageValidationError, validateAndOptimizeImageBuffer } from "@/lib/server-image";

const rootDir = process.cwd();

describe("Bloque 1 — Seguridad, Privacidad, Media, Geodata y Regresiones", () => {
  it("migration 037 enforces default enable_experiences=false, profile visibility, IDOR/is_test, file_size immutability & 10 indexes", () => {
    const sql = fs.readFileSync(
      path.join(rootDir, "supabase/migrations/037_security_privacy_and_indexes.sql"),
      "utf8"
    );

    expect(sql).toContain("ADD COLUMN IF NOT EXISTS enable_experiences boolean NOT NULL DEFAULT false;");
    expect(sql).toContain("(select auth.uid()) = id");
    expect(sql).toContain("(is_test IS NOT TRUE)");
    expect(sql).toContain("v_effective_follower uuid := (select auth.uid());");
    expect(sql).toContain("and a.summit_id not like 'exp-%'");
    expect(sql).toContain("and a.summit_id not like 'custom-%'");
    expect(sql).toContain("NEW.file_size := OLD.file_size;");

    const indexMatches = sql.match(/CREATE INDEX IF NOT EXISTS\s+/g) || [];
    expect(indexMatches.length).toBe(10);
  });

  it("checkStorageLimit fails closed when supabaseAdmin is null and R2 client disables eager CRC32 checksums", async () => {
    const res = await checkStorageLimit(1024, null);
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe("STORAGE_LIMIT_EXCEEDED");
    expect(res.remainingBytes).toBe(0);

    const r2Src = fs.readFileSync(path.join(rootDir, "lib/r2-storage.ts"), "utf8");
    expect(r2Src).toContain('requestChecksumCalculation: "WHEN_REQUIRED"');
    expect(r2Src).toContain('responseChecksumValidation: "WHEN_REQUIRED"');
  });

  it("parseRequestedScopes rejects invalid or empty arrays while defaulting omitted scopes", () => {
    expect(parseRequestedScopes(undefined)).toEqual(["read", "photos:write", "records:write"]);
    expect(parseRequestedScopes(null)).toEqual(["read", "photos:write", "records:write"]);
    expect(parseRequestedScopes([])).toBeNull();
    expect(parseRequestedScopes(["read", "admin"])).toBeNull();
    expect(parseRequestedScopes("read")).toBeNull();
    expect(parseRequestedScopes(["read", "photos:write"])).toEqual(["read", "photos:write"]);
  });

  it("detectSafeImageMime recognizes mif1+avif compatible brand and rejects mif1+heic", () => {
    const makeFtyp = (major: string, compat: string) => {
      const buf = new Uint8Array(24);
      buf[0] = 0;
      buf[1] = 0;
      buf[2] = 0;
      buf[3] = 24;
      buf.set(Buffer.from("ftyp" + major, "ascii"), 4);
      buf.set([0, 0, 0, 0], 12);
      buf.set(Buffer.from(compat + "iso8", "ascii"), 16);
      return buf;
    };

    expect(detectSafeImageMime(makeFtyp("mif1", "avif"))).toBe("image/avif");
    expect(detectSafeImageMime(makeFtyp("msf1", "avis"))).toBe("image/avif");
    expect(detectSafeImageMime(makeFtyp("mif1", "heic"))).toBeNull();
  });

  it("validateAndOptimizeImageBuffer strips EXIF metadata even when keeping original format and rejects corrupt streams", async () => {
    const jpegWithExif = await sharp({
      create: { width: 24, height: 24, channels: 3, background: { r: 220, g: 80, b: 40 } },
    })
      .jpeg({ quality: 75 })
      .withMetadata({ exif: { IFD0: { Make: "AtlasTestCamera", Model: "ModelX" } } })
      .toBuffer();

    const metaBefore = await sharp(jpegWithExif).metadata();
    expect(metaBefore.exif).toBeDefined();

    const validated = await validateAndOptimizeImageBuffer(jpegWithExif, "summit.jpg");
    const metaAfter = await sharp(validated.buffer).metadata();
    expect(metaAfter.exif).toBeUndefined();

    const corruptPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await expect(validateAndOptimizeImageBuffer(corruptPngHeader, "bad.png")).rejects.toBeInstanceOf(
      ImageValidationError
    );
  });

  it("getClientIp prioritizes x-vercel-forwarded-for over spoofable x-forwarded-for", () => {
    const req = new Request("https://atlas-log.vercel.app/api/test", {
      headers: {
        "x-forwarded-for": "1.2.3.4",
        "x-vercel-forwarded-for": "198.51.100.42",
      },
    });
    expect(getClientIp(req)).toBe("198.51.100.42");
  });

  it("lib/record-metadata.ts does not select nonexistent experience_records.end_date", () => {
    const src = fs.readFileSync(path.join(rootDir, "lib/record-metadata.ts"), "utf8");
    expect(src).toContain('.select("achieved_on, notes")');
    expect(src).not.toContain("expRec.end_date");
  });

  it("geodata keeps 196 valid countries, 52 provincial peaks / 47 unique peaks, and corrected Antigua/Granada/San Marino coords", () => {
    expect(countries).toHaveLength(196);
    for (const c of countries) {
      expect(Array.isArray(c.coordinates)).toBe(true);
      const [lat, lng] = c.coordinates!;
      expect(Number.isFinite(lat)).toBe(true);
      expect(Number.isFinite(lng)).toBe(true);
      expect(lat).toBeGreaterThanOrEqual(-90);
      expect(lat).toBeLessThanOrEqual(90);
      expect(lng).toBeGreaterThanOrEqual(-180);
      expect(lng).toBeLessThanOrEqual(180);
    }

    const ag = countries.find((c) => c.id === "country-ag")!;
    const gd = countries.find((c) => c.id === "country-gd")!;
    const sm = countries.find((c) => c.id === "country-sm")!;
    expect(ag.coordinates![0]).toBeGreaterThan(16);
    expect(ag.coordinates![0]).toBeLessThan(18);
    expect(gd.coordinates![0]).toBeGreaterThan(11.5);
    expect(gd.coordinates![0]).toBeLessThan(13);
    expect(sm.coordinates![1]).toBeGreaterThan(12.2);
    expect(sm.coordinates![1]).toBeLessThan(12.6);

    expect(peaks).toHaveLength(52);
    expect(new Set(peaks.map((p) => p.name)).size).toBe(47);
  });

  it("filterFeedItems performs accent-insensitive search across peaks, provinces, and countries", () => {
    const feedItems = [
      { id: "1", type: "ascent", summit_id: "penalara", user_id: "u1", profiles: { username: "ana" } },
      { id: "2", type: "ascent", summit_id: "cerredo", user_id: "u1", profiles: { username: "ana" } },
      { id: "3", type: "ascent", summit_id: "country-es", user_id: "u1", profiles: { username: "ana" } },
    ];

    const baseOpts = {
      feedItems,
      enablePeaks: true,
      enableCountries: true,
      enableExperiences: true,
      experiencesMode: false,
      followingOnly: false,
      followingUserIdsSet: new Set<string>(),
    };

    const resPeak = filterFeedItems({ ...baseOpts, mode: "peaks", searchQuery: "penalara" });
    expect(resPeak.map((r) => r.id)).toEqual(["1"]);

    const resProv = filterFeedItems({ ...baseOpts, mode: "peaks", searchQuery: "leon" });
    expect(resProv.map((r) => r.id)).toEqual(["2"]);

    const resCountry = filterFeedItems({ ...baseOpts, mode: "countries", searchQuery: "espana" });
    expect(resCountry.map((r) => r.id)).toEqual(["3"]);
  });

  it("datesOverlap normalizes ISO timestamps and handles inverted end dates", () => {
    expect(datesOverlap("2024-06-01T15:30:00Z", null, "2024-06-01", "2024-06-01")).toBe(true);
    expect(datesOverlap("2024-06-10", "2024-06-05", "2024-06-10", null)).toBe(true);
    expect(datesOverlap("2024-06-01", "2024-06-03", "2024-06-04", "2024-06-06")).toBe(false);
  });
});
