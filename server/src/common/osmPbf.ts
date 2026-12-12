import zlib from "node:zlib";

// A minimal OpenStreetMap PBF reader (https://wiki.openstreetmap.org/wiki/PBF_Format): node positions, the tags of nodes
// that have any (only when asked for) and ways with tags, enough for the walking graph (common/walks.ts). No relations, no
// metadata. Ids pass 2^32, so numbers are read as doubles (exact below 2^53), never with 32-bit bit operations.

class Reader {
  buf: Uint8Array;
  pos: number;
  end: number;
  constructor(buf: Uint8Array, start = 0, end = buf.length) {
    this.buf = buf;
    this.pos = start;
    this.end = end;
  }
  more() {
    return this.pos < this.end;
  }
  varint(): number {
    let result = 0, mul = 1, b: number;
    do {
      b = this.buf[this.pos++];
      result += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return result;
  }
  svarint(): number {
    const v = this.varint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  }
  /** a length-delimited field: [start, end) */
  bytes(): [number, number] {
    const n = this.varint();
    const start = this.pos;
    this.pos += n;
    return [start, this.pos];
  }
  skip(wire: number) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) {
      const n = this.varint(); // (not `this.pos += this.varint()`: that adds to the position before the length was read)
      this.pos += n;
    }
    else if (wire === 5) this.pos += 4;
    else throw new Error(`osm pbf: wire type ${wire}`);
  }
}

function packed(buf: Uint8Array, [s, e]: [number, number], signed: boolean, delta: boolean): number[] {
  const r = new Reader(buf, s, e), out: number[] = [];
  let last = 0;
  while (r.more()) {
    const v = signed ? r.svarint() : r.varint();
    last = delta ? last + v : v;
    out.push(last);
  }
  return out;
}

export type OsmVisitor = {
  /** a node: id, latitude and longitude in 1e-7 degrees */
  node(id: number, lat7: number, lon7: number): void;
  /** a node that has tags, after its `node` call (leave it out and node tags are never decoded) */
  taggedNode?(id: number, lat7: number, lon7: number, tag: (key: string) => string | undefined): void;
  /** a way: id, tag lookup, node refs */
  way(id: number, tag: (key: string) => string | undefined, refs: number[]): void;
};

/** Calls the visitor for every node and way of the file, in file order */
export function readOsmPbf(file: Uint8Array, v: OsmVisitor) {
  const dec = new TextDecoder();
  let pos = 0;
  while (pos < file.length) {
    const headerLen = ((file[pos] << 24) >>> 0) + (file[pos + 1] << 16) + (file[pos + 2] << 8) + file[pos + 3];
    pos += 4;
    const h = new Reader(file, pos, pos + headerLen);
    let type = "", dataSize = 0;
    while (h.more()) {
      const key = h.varint(), f = key >> 3;
      if (f === 1) {
        const [s, e] = h.bytes();
        type = dec.decode(file.subarray(s, e));
      } else if (f === 3) dataSize = h.varint();
      else h.skip(key & 7);
    }
    pos += headerLen;
    const blobEnd = pos + dataSize;
    if (type === "OSMData") {
      const b = new Reader(file, pos, blobEnd);
      let data: Uint8Array | null = null;
      while (b.more()) {
        const key = b.varint(), f = key >> 3;
        if (f === 1) data = file.subarray(...b.bytes());
        else if (f === 3) data = zlib.inflateSync(file.subarray(...b.bytes()));
        else b.skip(key & 7);
      }
      if (!data) throw new Error("osm pbf: unsupported blob compression");
      block(data, v, dec);
    }
    pos = blobEnd;
  }
}

function block(buf: Uint8Array, v: OsmVisitor, dec: { decode(b: Uint8Array): string }) {
  const r = new Reader(buf);
  const strings: string[] = [];
  const groups: [number, number][] = [];
  let gran = 100, latOff = 0, lonOff = 0;
  while (r.more()) {
    const key = r.varint(), f = key >> 3;
    if (f === 1) {
      const st = new Reader(buf, ...r.bytes());
      while (st.more()) {
        const k = st.varint();
        if (k >> 3 === 1) strings.push(dec.decode(buf.subarray(...st.bytes())));
        else st.skip(k & 7);
      }
    } else if (f === 2) groups.push(r.bytes());
    else if (f === 17) gran = r.varint();
    else if (f === 19) latOff = r.varint();
    else if (f === 20) lonOff = r.varint();
    else r.skip(key & 7);
  }
  // 1e-9 degrees * (offset + granularity * value), kept as 1e-7 degrees
  const deg7 = (off: number, x: number) => Math.round((off + gran * x) / 100);
  for (const [gs, ge] of groups) {
    const g = new Reader(buf, gs, ge);
    while (g.more()) {
      const key = g.varint(), f = key >> 3;
      if (f === 2) {
        // dense nodes
        const d = new Reader(buf, ...g.bytes());
        let ids: number[] = [], lats: number[] = [], lons: number[] = [], kv: number[] = [];
        while (d.more()) {
          const k = d.varint(), ff = k >> 3;
          if (ff === 1) ids = packed(buf, d.bytes(), true, true);
          else if (ff === 8) lats = packed(buf, d.bytes(), true, true);
          else if (ff === 9) lons = packed(buf, d.bytes(), true, true);
          else if (ff === 10 && v.taggedNode) kv = packed(buf, d.bytes(), false, false);
          else d.skip(k & 7);
        }
        // keys_vals: per node its (key, value) string numbers, then a 0; empty when no node of the group has a tag
        let at = 0;
        for (let i = 0; i < ids.length; i++) {
          const la = deg7(latOff, lats[i]), lo = deg7(lonOff, lons[i]);
          v.node(ids[i], la, lo);
          if (at >= kv.length) continue;
          const from = at;
          while (at < kv.length && kv[at] !== 0) at += 2;
          const to = at++;
          if (to > from)
            v.taggedNode!(ids[i], la, lo, (name) => {
              for (let k = from; k < to; k += 2) if (strings[kv[k]] === name) return strings[kv[k + 1]];
              return undefined;
            });
        }
      } else if (f === 1) {
        const n = new Reader(buf, ...g.bytes());
        let id = 0, lat = 0, lon = 0, keys: number[] = [], vals: number[] = [];
        while (n.more()) {
          const k = n.varint(), ff = k >> 3;
          if (ff === 1) id = n.svarint();
          else if (ff === 2 && v.taggedNode) keys = packed(buf, n.bytes(), false, false);
          else if (ff === 3 && v.taggedNode) vals = packed(buf, n.bytes(), false, false);
          else if (ff === 8) lat = n.svarint();
          else if (ff === 9) lon = n.svarint();
          else n.skip(k & 7);
        }
        v.node(id, deg7(latOff, lat), deg7(lonOff, lon));
        if (keys.length)
          v.taggedNode!(id, deg7(latOff, lat), deg7(lonOff, lon), (name) => {
            for (let i = 0; i < keys.length; i++) if (strings[keys[i]] === name) return strings[vals[i]];
            return undefined;
          });
      } else if (f === 3) {
        const w = new Reader(buf, ...g.bytes());
        let id = 0, keys: number[] = [], vals: number[] = [], refs: number[] = [];
        while (w.more()) {
          const k = w.varint(), ff = k >> 3;
          if (ff === 1) id = w.varint();
          else if (ff === 2) keys = packed(buf, w.bytes(), false, false);
          else if (ff === 3) vals = packed(buf, w.bytes(), false, false);
          else if (ff === 8) refs = packed(buf, w.bytes(), true, true);
          else w.skip(k & 7);
        }
        v.way(id, (name) => {
          for (let i = 0; i < keys.length; i++) if (strings[keys[i]] === name) return strings[vals[i]];
          return undefined;
        }, refs);
      } else g.skip(key & 7);
    }
  }
}
