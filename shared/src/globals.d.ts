// The few runtime globals shared code may use: present in browsers and in React Native (Hermes). No DOM types on purpose,
// so a `document`/`window`/`localStorage` call here fails to compile; those go through `platform.ts`.
declare function setTimeout(callback: (...args: never[]) => void, ms?: number): number
declare function clearTimeout(id: number | undefined): void
declare function setInterval(callback: () => void, ms?: number): number
declare function clearInterval(id: number | undefined): void
declare const console: { log(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void }
declare class TextDecoder {
  constructor(label?: string)
  decode(input?: ArrayBuffer | ArrayBufferView): string
}
declare class TextEncoder {
  encode(input?: string): Uint8Array
}
interface Response {
  readonly ok: boolean
  readonly status: number
  json(): Promise<unknown>
}
interface AbortSignal {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void): void
  removeEventListener(type: 'abort', listener: () => void): void
}
declare class AbortController {
  readonly signal: AbortSignal
  abort(): void
}
declare function fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response>
