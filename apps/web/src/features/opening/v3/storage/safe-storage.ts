export type StorageTier = "local" | "memory";

type TierListener = (tier: StorageTier) => void;

const memoryStore = new Map<string, string>();
const listeners = new Set<TierListener>();
let currentTier: StorageTier = "local";

function setTier(next: StorageTier) {
  if (currentTier === next) return;
  currentTier = next;
  for (const listener of listeners) listener(next);
}

export function getStorageTier(): StorageTier {
  return currentTier;
}

export function subscribeStorageTier(listener: TierListener): () => void {
  listeners.add(listener);
  listener(currentTier);
  return () => {
    listeners.delete(listener);
  };
}

function getBrowserStorage(kind: "local" | "session"): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    setTier("memory");
    return null;
  }
}

/**
 * 3-tier resilient storage adapter (localStorage/sessionStorage -> in-memory Map).
 * Never crashes in Safari Private Mode or QuotaExceededError; notifies SingleSystemStrip honestly.
 */
export const safeStorage = {
  getItem(key: string, kind: "local" | "session" = "local"): string | null {
    const storage = getBrowserStorage(kind);
    if (storage) {
      try {
        const value = storage.getItem(key);
        if (value !== null) return value;
      } catch {
        setTier("memory");
      }
    }
    return memoryStore.get(`${kind}:${key}`) ?? null;
  },

  setItem(key: string, value: string, kind: "local" | "session" = "local"): boolean {
    const storage = getBrowserStorage(kind);
    if (storage) {
      try {
        storage.setItem(key, value);
        memoryStore.delete(`${kind}:${key}`);
        return true;
      } catch {
        setTier("memory");
      }
    }
    memoryStore.set(`${kind}:${key}`, value);
    return false;
  },

  removeItem(key: string, kind: "local" | "session" = "local"): void {
    const storage = getBrowserStorage(kind);
    if (storage) {
      try {
        storage.removeItem(key);
      } catch {
        setTier("memory");
      }
    }
    memoryStore.delete(`${kind}:${key}`);
  },
};

export const MAX_RAW_HANDWRITING_BYTES = 20 * 1024 * 1024;
const TARGET_MAX_EDGE_PX = 2048;
const TARGET_MAX_BYTES = 1.5 * 1024 * 1024;

export type PreparedHandwritingImage =
  | { ok: true; file: File; compressed: boolean }
  | { ok: false; message: string };

/**
 * Client-side handwriting image pre-flight & downscaling pipeline (v4.6 §5.1 / §6.1):
 * - Rejects raw images > 20MB with adult-friendly copy.
 * - Downscales long edge to <= 2048px with EXIF orientation respected and explicit bitmap.close()
 *   to prevent iOS Safari Jetsam crashes on repeated photo captures.
 */
export async function prepareHandwritingImage(
  file: File,
): Promise<PreparedHandwritingImage> {
  if (!file.type.startsWith("image/")) {
    return { ok: true, file, compressed: false };
  }
  if (file.size > MAX_RAW_HANDWRITING_BYTES) {
    return {
      ok: false,
      message: "图片体积超过 20MB，请重新拍摄或裁剪后上传。",
    };
  }
  if (
    file.size <= TARGET_MAX_BYTES ||
    typeof document === "undefined"
  ) {
    return { ok: true, file, compressed: false };
  }

  let bitmap: ImageBitmap | HTMLImageElement | null = null;
  let imageUrl: string | undefined;
  const canvas = document.createElement("canvas");
  try {
    if (typeof createImageBitmap === "function") {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } else {
      bitmap = new Image();
      imageUrl = URL.createObjectURL(file);
      bitmap.src = imageUrl;
      await bitmap.decode();
    }
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest > TARGET_MAX_EDGE_PX ? TARGET_MAX_EDGE_PX / longest : 1;
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { ok: true, file, compressed: false };
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const encode = (quality: number) =>
      new Promise<Blob | null>(resolve =>
        canvas.toBlob(blob => resolve(blob), "image/jpeg", quality),
      );

    let blob = await encode(0.82);
    if (blob && blob.size > 2 * 1024 * 1024) {
      blob = await encode(0.68);
    }
    if (!blob || blob.size >= file.size) {
      return { ok: true, file, compressed: false };
    }
    const baseName = file.name.replace(/\.[^.]+$/, "") || "handwriting";
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
    return { ok: true, file: compressedFile, compressed: true };
  } catch {
    return { ok: true, file, compressed: false };
  } finally {
    if (bitmap && "close" in bitmap) bitmap.close();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}
