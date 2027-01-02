import sharp from "sharp";
import { boxToPixels, tooSmallForDevice, deviceSize, type Box } from "./crop.ts";
import { JPEG_QUALITY, type DeviceType } from "./devices.ts";

export class CropError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/**
 * Cuts the chosen part out of an original (EXIF rotation applied first, then cropped), saved as JPEG.
 * With a device the result is exactly that device's size; without, the original pixels are kept.
 */
export async function cropImage(input: Buffer, box: Box, device: DeviceType | null, limitInputPixels: number | false = false): Promise<Buffer> {
  const meta = await sharp(input, { limitInputPixels }).metadata().catch(() => {
    throw new CropError(422, "원본 이미지를 읽을 수 없어요.");
  });
  const swap = (meta.orientation ?? 1) >= 5;
  const src = { width: swap ? meta.height! : meta.width!, height: swap ? meta.width! : meta.height! };
  if (!src.width || !src.height) throw new CropError(422, "원본 이미지 크기를 알 수 없어요.");
  const rect = boxToPixels(box, src);
  if (device && tooSmallForDevice(rect, device)) throw new CropError(422, "고른 부분이 이 기기 크기보다 작아요. 더 크게 골라 주세요.");

  // sharp applies the EXIF rotation before extract, so the box refers to the picture as seen.
  let img = sharp(input, { limitInputPixels }).rotate().toColourspace("srgb").extract(rect);
  if (device) {
    const { width, height } = deviceSize(device);
    img = img.resize(width, height, { fit: "cover", position: "centre" });
  }
  return await img.jpeg({ quality: JPEG_QUALITY, chromaSubsampling: "4:4:4", mozjpeg: false }).toBuffer();
}
