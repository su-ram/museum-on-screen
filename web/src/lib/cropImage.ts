import sharp from "sharp";
import { toPixels, type Rect, type Size } from "./crop.ts";
import { JPEG_QUALITY } from "./devices.ts";

export const MAX_PIXELS = 400_000_000;
export const JPEG = { quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: false } as const;

/** Size as a viewer shows it, i.e. after the EXIF rotation. */
export async function orientedSize(input: Buffer): Promise<Size> {
  const { width = 0, height = 0, orientation = 1 } = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata();
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** Cuts the chosen area out of the original: at full size, or scaled down to exactly `target`. */
export async function cropJpeg(input: Buffer, size: Size, rect: Rect, target: Size | null): Promise<Buffer> {
  // Rotated first, so the area is counted from the corner the visitor sees.
  let image = sharp(input, { limitInputPixels: MAX_PIXELS }).rotate().extract(toPixels(rect, size)).toColourspace("srgb");
  if (target) image = image.resize(target.width, target.height, { fit: "cover", position: "centre" });
  return image.jpeg(JPEG).toBuffer();
}
