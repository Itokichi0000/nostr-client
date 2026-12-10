// gifenc（MIT）には型がないので、使うところだけ書く。ESM の版を直に読む（Node のテストが CJS の名前つきの export を読めないため）
declare module "gifenc/dist/gifenc.esm.js" {
  export type Palette = number[][];
  export type GifFrameOptions = {
    palette?: Palette;
    delay?: number;
    repeat?: number;
    transparent?: boolean;
    transparentIndex?: number;
    dispose?: number;
    first?: boolean;
  };
  export type GifStream = {
    writeFrame(index: Uint8Array, width: number, height: number, opts?: GifFrameOptions): void;
    finish(): void;
    bytes(): Uint8Array;
  };
  export function GIFEncoder(opts?: { auto?: boolean; initialCapacity?: number }): GifStream;
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number, options?: Record<string, unknown>): Palette;
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: Palette, format?: string): Uint8Array;
  export function nearestColorIndex(palette: Palette, pixel: number[]): number;
}
