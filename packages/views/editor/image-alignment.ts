export const IMAGE_ALIGNMENTS = ["left", "center", "right"] as const;

export type ImageAlignment = (typeof IMAGE_ALIGNMENTS)[number];

export const DEFAULT_IMAGE_ALIGNMENT: ImageAlignment = "center";

export function isImageAlignment(value: unknown): value is ImageAlignment {
  return typeof value === "string" && IMAGE_ALIGNMENTS.includes(value as ImageAlignment);
}
