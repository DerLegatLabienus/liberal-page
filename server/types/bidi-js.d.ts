// bidi-js ships no type declarations. Only the calls server/services/bidi.ts makes are typed.
declare module 'bidi-js' {
  interface EmbeddingLevels {
    levels: Uint8Array
    paragraphs: { start: number; end: number; level: number }[]
  }
  interface Bidi {
    getEmbeddingLevels(text: string, baseDirection?: 'ltr' | 'rtl' | 'auto'): EmbeddingLevels
    getReorderedString(text: string, embeddingLevels: EmbeddingLevels, start?: number, end?: number): string
  }
  export default function bidiFactory(): Bidi
}
