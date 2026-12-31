import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { predefinedCategories } from "@/data/experiences";
import { countriesById, peaksById } from "@/lib/progress-utils";
import {
  isR2Configured,
  checkStorageLimit,
  uploadR2Object,
  deleteR2Objects,
} from "@/lib/r2-storage";
import {
  sanitizeUploadFileName,
  validateAndOptimizeImageBuffer,
  ImageValidationError,
} from "@/lib/server-image";
import {
  checkDistributedRateLimit,
  getClientIp,
  getRateLimitAdminClient,
  uploadRateLimiter,
} from "@/lib/rate-limit";

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_BATCH_FILES = 4;
const MAX_PHOTOS_PER_RECORD = 4;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function isDisallowedRecordFolder(folderName: string): boolean {
  const lower = folderName.toLowerCase();
  return lower === "avatar" || lower.startsWith("avatar-") || lower.startsWith("avatar.");
}

const predefinedExperienceSubItems = new Map<string, Set<string>>();
for (const cat of predefinedCategories) {
  for (const exp of cat.experiences) {
    predefinedExperienceSubItems.set(
      exp.id,
      new Set((exp.subItems || []).map((s) => s.id))
    );
  }
}

async function resolveAndValidateExpectedSummitId(
  supabaseAdmin: any,
  userId: string,
  expectedSummitId: string
): Promise<{ ok: true; baseId: string; subItemId: string | null } | { ok: false; error: string }> {
  const [baseId, subItemIdRaw] = expectedSummitId.split("::");
  const subItemId = subItemIdRaw?.trim() || null;
  if (!baseId) {
    return { ok: false, error: "expectedSummitId inválido." };
  }

  if (peaksById.has(baseId) || countriesById.has(baseId)) {
    return { ok: true, baseId, subItemId };
  }

  if (predefinedExperienceSubItems.has(baseId)) {
    if (subItemId) {
      const allowedSubs = predefinedExperienceSubItems.get(baseId)!;
      if (allowedSubs.size > 0 && !allowedSubs.has(subItemId)) {
        return { ok: false, error: "sub_item_id no válido para la experiencia indicada." };
      }
    }
    return { ok: true, baseId, subItemId };
  }

  const { data: customRow, error } = await supabaseAdmin
    .from("custom_experiences")
    .select("id")
    .eq("id", baseId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!error && customRow) {
    return { ok: true, baseId, subItemId };
  }

  return { ok: false, error: "El identificador del registro no existe o no pertenece al usuario." };
}

async function countExistingPhotosForRecord(
  supabaseAdmin: any,
  userId: string,
  expectedSummitId: string,
  baseId: string,
  subItemId: string | null,
  takenOn: string
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const { data, error } = await supabaseAdmin
    .from("summit_photos")
    .select("id, summit_id")
    .eq("user_id", userId)
    .eq("taken_on", takenOn);

  if (error || !Array.isArray(data)) {
    return { ok: false, error: "No se pudo verificar el límite de fotos del registro." };
  }

  const count = data.filter((p: any) =>
    subItemId
      ? p.summit_id === expectedSummitId
      : p.summit_id === expectedSummitId || p.summit_id === baseId
  ).length;
  return { ok: true, count };
}

async function uploadWithRetry(options: {
  key: string;
  buffer: Buffer;
  contentType: string;
}) {
  let lastError: any = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await uploadR2Object(options);
    } catch (r2Err: any) {
      lastError = r2Err;
      const statusCode = r2Err?.$metadata?.httpStatusCode;
      if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500 && statusCode !== 429) {
        throw r2Err;
      }
      console.warn(`Intento ${attempt} de subida a R2 falló:`, r2Err?.message || r2Err);
      if (attempt < 3) {
        await new Promise((res) => setTimeout(res, 500 * attempt));
      }
    }
  }
  throw lastError || new Error("Error al subir la imagen a Cloudflare R2.");
}

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rateCheck = await checkDistributedRateLimit(
      uploadRateLimiter,
      `upload:${ip}`,
      60,
      30,
      getRateLimitAdminClient()
    );
    if (!rateCheck.success) {
      return NextResponse.json(
        { error: "Demasiadas subidas en poco tiempo. Espera unos segundos." },
        {
          status: 429,
          headers: {
            "Retry-After": Math.max(1, Math.ceil(rateCheck.resetMs / 1000)).toString(),
          },
        }
      );
    }

    const authHeader = request.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    const token = authHeader.replace("Bearer ", "");

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: "Configuración del servidor incompleta" },
        { status: 500 }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const {
      data: { user },
      error: userError,
    } = await supabaseAdmin.auth.getUser(token);

    if (userError || !user) {
      return NextResponse.json({ error: "Token inválido o expirado" }, { status: 401 });
    }

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Formulario inválido" }, { status: 400 });
    }

    const rawSummitId = formData.get("summitId");
    const summitId = typeof rawSummitId === "string" && rawSummitId.trim() ? rawSummitId.trim() : "general";
    const folder = sanitizeUploadFileName(summitId || "general");

    const shouldCommit = formData.get("commit") === "true";
    const expectedSummitId =
      typeof formData.get("expectedSummitId") === "string"
        ? (formData.get("expectedSummitId") as string).trim()
        : "";
    const takenOn =
      typeof formData.get("takenOn") === "string"
        ? (formData.get("takenOn") as string).trim()
        : "";
    const replacePhotoId =
      typeof formData.get("replacePhotoId") === "string"
        ? (formData.get("replacePhotoId") as string).trim()
        : "";
    let shotAts: string[] = [];
    const rawShotAts = formData.get("shotAts");
    if (typeof rawShotAts === "string" && rawShotAts.trim()) {
      try {
        const parsed = JSON.parse(rawShotAts);
        if (Array.isArray(parsed)) {
          shotAts = parsed.map((v) => {
            const s = typeof v === "string" ? v.trim() : "";
            return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : "";
          });
        }
      } catch {
        shotAts = [];
      }
    }

    const rawBatchFiles = formData
      .getAll("files")
      .filter(
        (v): v is File => Boolean(v && typeof v !== "string" && typeof v.arrayBuffer === "function")
      );
    const rawBatchNames = formData.getAll("fileNames");

    const isAvatarUpload = rawBatchFiles.length === 0 && !shouldCommit && !replacePhotoId && summitId === "avatar";
    const isReplaceUpload = rawBatchFiles.length === 0 && !shouldCommit && Boolean(replacePhotoId);

    if (!shouldCommit && !isAvatarUpload && !isReplaceUpload) {
      return NextResponse.json(
        { error: "Debe confirmarse en un registro (commit=true) o corresponder a avatar/reemplazo." },
        { status: 400 }
      );
    }

    if (shouldCommit) {
      if (folder.toLowerCase() === "avatar") {
        return NextResponse.json(
          { error: "No se pueden guardar fotos de registro bajo la carpeta 'avatar'." },
          { status: 400 }
        );
      }
      if (isDisallowedRecordFolder(folder)) {
        return NextResponse.json(
          { error: "Nombre de carpeta reservado para avatares." },
          { status: 400 }
        );
      }
      if (!expectedSummitId || !isValidCalendarDate(takenOn)) {
        return NextResponse.json(
          { error: "expectedSummitId y takenOn (YYYY-MM-DD válido) son obligatorios cuando commit=true." },
          { status: 400 }
        );
      }
      const targetCheck = await resolveAndValidateExpectedSummitId(
        supabaseAdmin,
        user.id,
        expectedSummitId
      );
      if (!targetCheck.ok) {
        return NextResponse.json({ error: targetCheck.error }, { status: 400 });
      }
      const incomingCount = rawBatchFiles.length > 0 ? rawBatchFiles.length : 1;
      const existingCheck = await countExistingPhotosForRecord(
        supabaseAdmin,
        user.id,
        expectedSummitId,
        targetCheck.baseId,
        targetCheck.subItemId,
        takenOn
      );
      if (!existingCheck.ok) {
        return NextResponse.json({ error: existingCheck.error }, { status: 500 });
      }
      if (existingCheck.count + incomingCount > MAX_PHOTOS_PER_RECORD) {
        return NextResponse.json(
          { error: `Límite máximo de ${MAX_PHOTOS_PER_RECORD} fotos por registro alcanzado.` },
          { status: 409 }
        );
      }
    }

    if (isReplaceUpload) {
      if (isDisallowedRecordFolder(folder)) {
        return NextResponse.json(
          { error: "No se pueden reemplazar fotos bajo carpetas reservadas para avatares." },
          { status: 400 }
        );
      }
      if (!UUID_REGEX.test(replacePhotoId)) {
        return NextResponse.json({ error: "replacePhotoId inválido." }, { status: 400 });
      }
      const { data: existingPhotoRow, error: photoErr } = await supabaseAdmin
        .from("summit_photos")
        .select("id, user_id")
        .eq("id", replacePhotoId)
        .maybeSingle();
      if (photoErr) {
        return NextResponse.json({ error: "No se pudo verificar la foto a reemplazar." }, { status: 500 });
      }
      if (!existingPhotoRow) {
        return NextResponse.json({ error: "Foto no encontrada." }, { status: 404 });
      }
      if (existingPhotoRow.user_id !== user.id) {
        return NextResponse.json({ error: "No tienes permiso para reemplazar esta foto." }, { status: 403 });
      }
    }

    if (rawBatchFiles.length > 0) {
      if (rawBatchFiles.length > MAX_BATCH_FILES) {
        return NextResponse.json(
          { error: `Máximo ${MAX_BATCH_FILES} fotos por lote.` },
          { status: 400 }
        );
      }

      const prepared: Array<{
        buffer: Buffer;
        contentType: string;
        fileSize: number;
        cleanFileName: string;
        rawFileName: string;
      }> = [];

      let totalBytes = 0;
      for (let i = 0; i < rawBatchFiles.length; i++) {
        const batchFile = rawBatchFiles[i];
        const nameEntry = rawBatchNames[i];
        const rawFileName: string =
          (typeof nameEntry === "string" && nameEntry) ||
          batchFile.name ||
          `photo-${i + 1}.webp`;

        if (batchFile.size <= 0) {
          return NextResponse.json({ error: "Archivo vacío" }, { status: 400 });
        }
        if (batchFile.size > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            { error: "La imagen supera el tamaño máximo permitido (15 MB)." },
            { status: 413 }
          );
        }

        const buffer = Buffer.from(await batchFile.arrayBuffer());
        const optimized = await validateAndOptimizeImageBuffer(buffer, rawFileName);

        totalBytes += optimized.fileSize;
        prepared.push({
          buffer: optimized.buffer,
          contentType: optimized.contentType,
          fileSize: optimized.fileSize,
          cleanFileName: sanitizeUploadFileName(optimized.cleanFileName),
          rawFileName,
        });
      }

      const storageCheck = await checkStorageLimit(totalBytes, serviceRoleKey ? supabaseAdmin : null);
      if (!storageCheck.allowed) {
        return NextResponse.json(
          {
            error:
              "Límite de almacenamiento alcanzado (9,5 GB). Se han bloqueado nuevas subidas para evitar costes.",
            code: "STORAGE_LIMIT_EXCEEDED",
            currentBytes: storageCheck.currentBytes,
            maxBytes: storageCheck.maxBytes,
            remainingBytes: 0,
          },
          { status: 507 }
        );
      }

      if (!isR2Configured()) {
        return NextResponse.json(
          { error: "El almacenamiento Cloudflare R2 no está configurado en las variables de entorno." },
          { status: 500 }
        );
      }

      const uploadResults = await Promise.allSettled(
        prepared.map(async (item) => {
          const storagePath = `${user.id}/${folder}/${crypto.randomUUID()}-${item.cleanFileName}`;
          const r2Result = await uploadWithRetry({
            key: storagePath,
            buffer: item.buffer,
            contentType: item.contentType,
          });
          return {
            publicUrl: r2Result.publicUrl,
            storagePath: r2Result.storagePath,
            fileSize: item.fileSize,
            fileName: item.rawFileName,
          };
        })
      );

      const rejectedUpload = uploadResults.find(
        (res): res is PromiseRejectedResult => res.status === "rejected"
      );
      if (rejectedUpload) {
        const uploadedPaths = uploadResults
          .filter(
            (
              res
            ): res is PromiseFulfilledResult<{
              publicUrl: string;
              storagePath: string;
              fileSize: number;
              fileName: string;
            }> => res.status === "fulfilled"
          )
          .map((res) => res.value.storagePath);
        if (uploadedPaths.length > 0) {
          await deleteR2Objects(uploadedPaths).catch(() => {});
        }
        throw rejectedUpload.reason;
      }

      const uploads = uploadResults.map(
        (res) =>
          (
            res as PromiseFulfilledResult<{
              publicUrl: string;
              storagePath: string;
              fileSize: number;
              fileName: string;
            }>
          ).value
      );

      let insertedPhotos: any[] | null = null;
      if (shouldCommit) {
        const rows = uploads.map((u, idx) => ({
          user_id: user.id,
          summit_id: expectedSummitId,
          storage_path: u.storagePath,
          public_url: u.publicUrl,
          file_size: u.fileSize,
          taken_on: takenOn,
          shot_at: shotAts[idx] || new Date().toISOString(),
        }));
        const { data: dbRows, error: dbErr } = await supabaseAdmin
          .from("summit_photos")
          .insert(rows)
          .select();
        if (dbErr || !dbRows) {
          await deleteR2Objects(uploads.map((u) => u.storagePath)).catch(() => {});
          if (
            dbErr?.code === "P0001" &&
            String(dbErr?.message || "").includes("Maximum of 4 photos")
          ) {
            return NextResponse.json(
              { error: `Límite máximo de ${MAX_PHOTOS_PER_RECORD} fotos por registro alcanzado.` },
              { status: 409 }
            );
          }
          console.error("Error inserting committed batch photos:", dbErr?.message);
          return NextResponse.json(
            { error: "No se pudieron guardar las fotos en la base de datos." },
            { status: 500 }
          );
        }
        insertedPhotos = dbRows;
      }

      return NextResponse.json({
        provider: "r2",
        uploads,
        ...(insertedPhotos ? { insertedPhotos } : {}),
      });
    }

    // Legacy single-file flow
    const rawSingleFile = formData.get("file");
    const file =
      rawSingleFile && typeof rawSingleFile !== "string" && typeof rawSingleFile.arrayBuffer === "function"
        ? (rawSingleFile as File | Blob)
        : null;
    const rawFileNameEntry = formData.get("fileName");
    const rawFileName =
      typeof rawFileNameEntry === "string" && rawFileNameEntry.trim()
        ? rawFileNameEntry.trim()
        : "photo.webp";

    if (!file) {
      return NextResponse.json({ error: "Archivo requerido" }, { status: 400 });
    }

    const fileSize = file.size;
    if (fileSize <= 0) {
      return NextResponse.json({ error: "Archivo vacío" }, { status: 400 });
    }
    if (fileSize > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "La imagen supera el tamaño máximo permitido (15 MB)." },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const optimized = await validateAndOptimizeImageBuffer(Buffer.from(arrayBuffer), rawFileName);

    // Strict 9.5 GB cap verification
    const storageCheck = await checkStorageLimit(optimized.fileSize, serviceRoleKey ? supabaseAdmin : null);

    if (!storageCheck.allowed) {
      return NextResponse.json(
        {
          error:
            "Límite de almacenamiento alcanzado (9,5 GB). Se han bloqueado nuevas subidas para evitar costes.",
          code: "STORAGE_LIMIT_EXCEEDED",
          currentBytes: storageCheck.currentBytes,
          maxBytes: storageCheck.maxBytes,
          remainingBytes: 0,
        },
        { status: 507 }
      );
    }

    if (!isR2Configured()) {
      return NextResponse.json(
        { error: "El almacenamiento Cloudflare R2 no está configurado en las variables de entorno." },
        { status: 500 }
      );
    }

    const cleanFileName = sanitizeUploadFileName(optimized.cleanFileName);
    const uniqueId = crypto.randomUUID();
    const storagePath = `${user.id}/${folder}/${uniqueId}-${cleanFileName}`;

    let previousReplaceStoragePath: string | null = null;
    if (isReplaceUpload) {
      const { data: existingReplace, error: existingReplaceErr } = await supabaseAdmin
        .from("summit_photos")
        .select("id, storage_path")
        .eq("id", replacePhotoId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (existingReplaceErr) {
        return NextResponse.json(
          { error: "No se pudo verificar la foto a reemplazar." },
          { status: 500 }
        );
      }
      if (!existingReplace) {
        return NextResponse.json(
          { error: "La foto a reemplazar no existe o no te pertenece." },
          { status: 404 }
        );
      }
      previousReplaceStoragePath = existingReplace.storage_path || null;
    }

    let r2Result = null;
    try {
      r2Result = await uploadWithRetry({
        key: storagePath,
        buffer: optimized.buffer,
        contentType: optimized.contentType,
      });
    } catch (lastError) {
      console.error("Error al subir imagen a Cloudflare R2 tras 3 intentos:", lastError);
      return NextResponse.json(
        { error: "Error al subir la imagen a Cloudflare R2." },
        { status: 500 }
      );
    }

    let insertedPhoto: any = null;
    let updatedPhoto: any = null;
    if (shouldCommit) {
      const { data: dbRow, error: dbErr } = await supabaseAdmin
        .from("summit_photos")
        .insert({
          user_id: user.id,
          summit_id: expectedSummitId,
          storage_path: r2Result.storagePath,
          public_url: r2Result.publicUrl,
          file_size: optimized.fileSize,
          taken_on: takenOn,
          shot_at: shotAts[0] || new Date().toISOString(),
        })
        .select()
        .single();
      if (dbErr || !dbRow) {
        await deleteR2Objects([r2Result.storagePath]).catch(() => {});
        if (
          dbErr?.code === "P0001" &&
          String(dbErr?.message || "").includes("Maximum of 4 photos")
        ) {
          return NextResponse.json(
            { error: `Límite máximo de ${MAX_PHOTOS_PER_RECORD} fotos por registro alcanzado.` },
            { status: 409 }
          );
        }
        console.error("Error inserting committed photo:", dbErr?.message);
        return NextResponse.json(
          { error: "No se pudo guardar la foto en la base de datos." },
          { status: 500 }
        );
      }
      insertedPhoto = dbRow;
    } else if (isReplaceUpload) {
      const { data: dbRow, error: dbErr } = await supabaseAdmin
        .from("summit_photos")
        .update({
          storage_path: r2Result.storagePath,
          public_url: r2Result.publicUrl,
          file_size: optimized.fileSize,
        })
        .eq("id", replacePhotoId)
        .eq("user_id", user.id)
        .select()
        .single();
      if (dbErr || !dbRow) {
        await deleteR2Objects([r2Result.storagePath]).catch(() => {});
        console.error("Error updating replaced photo:", dbErr?.message);
        return NextResponse.json(
          { error: "No se pudo actualizar la foto en la base de datos." },
          { status: 500 }
        );
      }
      updatedPhoto = dbRow;
      if (previousReplaceStoragePath && previousReplaceStoragePath !== r2Result.storagePath) {
        await deleteR2Objects([previousReplaceStoragePath]).catch(() => {});
      }
    }

    return NextResponse.json({
      provider: "r2",
      publicUrl: r2Result.publicUrl,
      storagePath: r2Result.storagePath,
      fileSize: optimized.fileSize,
      ...(insertedPhoto ? { insertedPhoto } : {}),
      ...(updatedPhoto ? { updatedPhoto } : {}),
    });
  } catch (err: any) {
    if (err instanceof ImageValidationError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error("Error en upload photos API:", err);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
