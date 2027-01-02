import sharp from "sharp";
import { limitsFor, MuseumFetchError, openMuseumFile, readLimited } from "./museumFetch";
import { cropImage, CropError } from "./cropImage.ts";
import type { Box } from "./crop.ts";
import { DEVICES, FIT_BACKGROUND, JPEG_QUALITY, requiredScale, type DeviceType, type FitMode } from "./devices";

const MAX_PIXELS = 400_000_000;
const CONCURRENCY = 2; // each render holds the whole original in memory; the Fly VM is small
let active = 0;
const waiting: (() => void)[] = [];
async function acquire() {
  if (active < CONCURRENCY) { active++; return; }
  if (waiting.length >= 8) throw new RenderError(503, "지금 요청이 많아요. 잠시 후 다시 시도해 주세요.");
  await new Promise<void>((r) => waiting.push(r));
}
function release() { const next = waiting.shift(); if (next) next(); else active--; }

export class RenderError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function download(url: string, museum?: string): Promise<Buffer> {
  const UA = "museum-on-screen/0.1";
  const limits = limitsFor(museum);
  try {
    const file = await openMuseumFile(url, { headers: { "User-Agent": UA, "AIC-User-Agent": UA } }, limits);
    const { status, ok } = file.res;
    if (!ok) file.cancel();
    if (status === 403) throw new RenderError(502, "이 미술관 서버가 월페이퍼 생성을 위한 서버 요청을 막고 있어요. '원본' 다운로드를 이용해 주세요.");
    if (!ok) throw new RenderError(502, `미술관 서버에서 원본을 가져오지 못했어요 (HTTP ${status}). 잠시 후 다시 시도해 주세요.`);
    return await readLimited(file, limits);
  } catch (e) {
    if (!(e instanceof MuseumFetchError)) throw e;
    if (e.kind === "too_large") throw new RenderError(413, "원본 파일이 너무 커서 월페이퍼를 만들 수 없어요. '원본' 다운로드를 이용해 주세요.");
    throw new RenderError(e.kind === "timeout" ? 504 : 502, e.message);
  }
}

/** Renders one Fit/Fill wallpaper JPEG from the museum's original image (never upscales). */
export async function renderWallpaper(originalUrl: string, device: DeviceType, mode: FitMode, museum?: string): Promise<Buffer> {
  const { width, height } = DEVICES.find((d) => d.type === device)!;
  await acquire();
  try {
    const input = await download(originalUrl, museum);
    const meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata().catch(() => {
      throw new RenderError(422, "원본 이미지를 읽을 수 없어요.");
    });
    const swap = (meta.orientation ?? 1) >= 5;
    const src = { width: swap ? meta.height! : meta.width!, height: swap ? meta.width! : meta.height! };
    if (!src.width || !src.height) throw new RenderError(422, "원본 이미지 크기를 알 수 없어요.");
    if (requiredScale(src, device, mode) > 1) throw new RenderError(422, "원본 해상도가 부족해서 이 기기용 월페이퍼는 만들 수 없어요.");

    const base = sharp(input, { limitInputPixels: MAX_PIXELS }).rotate().toColourspace("srgb");
    const jpeg = { quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: false } as const;
    if (mode === "fit") {
      return await base.resize(width, height, { fit: "contain", background: FIT_BACKGROUND }).jpeg(jpeg).toBuffer();
    }
    return await base.resize(width, height, { fit: "cover", position: "centre" }).jpeg(jpeg).toBuffer();
  } finally {
    release();
  }
}

/** Cuts a chosen part of the museum's original (never upscales; device crops come out at the device size). */
export async function renderCrop(originalUrl: string, box: Box, device: DeviceType | null, museum?: string): Promise<Buffer> {
  await acquire();
  try {
    const input = await download(originalUrl, museum);
    try {
      return await cropImage(input, box, device, MAX_PIXELS);
    } catch (e) {
      if (e instanceof CropError) throw new RenderError(e.status, e.message);
      throw e;
    }
  } finally {
    release();
  }
}
