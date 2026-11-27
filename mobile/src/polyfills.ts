// What the shared code expects from the runtime that Hermes may lack: a UTF-8 TextDecoder (the schedule's JSON files)

if (typeof globalThis.TextDecoder === 'undefined') {
  class Utf8Decoder {
    decode(input?: ArrayBuffer | ArrayBufferView): string {
      if (!input) return ''
      const b = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      let out = ''
      const CHUNK = 0x8000
      const codes: number[] = []
      for (let i = 0; i < b.length; ) {
        const c = b[i++]
        let cp: number
        if (c < 0x80) cp = c
        else if (c < 0xe0) cp = ((c & 0x1f) << 6) | (b[i++] & 0x3f)
        else if (c < 0xf0) cp = ((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f)
        else cp = ((c & 0x07) << 18) | ((b[i++] & 0x3f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f)
        if (cp > 0xffff) {
          cp -= 0x10000
          codes.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
        } else codes.push(cp)
        if (codes.length >= CHUNK) out += String.fromCharCode(...codes.splice(0))
      }
      return out + String.fromCharCode(...codes)
    }
  }
  ;(globalThis as { TextDecoder?: unknown }).TextDecoder = Utf8Decoder
}
