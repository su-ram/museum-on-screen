import sharp from "sharp";
import { bigEnough, cropPixels, targetOf, type Box } from "./crop.ts";
import { JPEG_QUALITY, type DeviceType } from "./devices.ts";

const MAX_PIXELS = 400_000_000; // same cap as render.ts

export class CropError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/**
 * Cuts `box` (fractions of the upright image) out of an original and returns a JPEG.
 * A device crop is saved at the device's size, a free crop at the original's pixels.
 * EXIF rotation is applied first, so the box always refers to the picture as the visitor sees it.
 */
export async function cropImage(input: Buffer, box: Box, device: DeviceType | null): Promise<Buffer> {
  const meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata().catch(() => {
    throw new CropError(422, "원본 이미지를 읽을 수 없어요.");
  });
  const swap = (meta.orientation ?? 1) >= 5;
  const src = { width: (swap ? meta.height : meta.width) ?? 0, height: (swap ? meta.width : meta.height) ?? 0 };
  if (!src.width || !src.height) throw new CropError(422, "원본 이미지 크기를 알 수 없어요.");

  const rect = cropPixels(box, src);
  const target = targetOf(device);
  if (!bigEnough(rect, target)) throw new CropError(422, "고른 부분이 이 기기 크기보다 작아요. 더 크게 골라 주세요.");

  // rotate() before extract() makes sharp orient the image first, then cut.
  let img = sharp(input, { limitInputPixels: MAX_PIXELS }).rotate().extract(rect).toColourspace("srgb");
  if (target) img = img.resize(target.width, target.height, { fit: "cover" });
  return img.jpeg({ quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: false }).toBuffer();
}
