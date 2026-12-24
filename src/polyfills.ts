// Small polyfills for older Android WebViews. pdf.js 6 bundles most of what it needs,
// but calls these directly; a phone that hasn't updated its WebView may lack them.
/* eslint-disable @typescript-eslint/no-explicit-any */
const P = Promise as any;
if (typeof P.withResolvers !== "function") {
  P.withResolvers = function withResolvers<T>() {
    let resolve!: (v: T | PromiseLike<T>) => void;
    let reject!: (e?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

const AB = ArrayBuffer.prototype as any;
function copyBuffer(this: ArrayBuffer, length?: number): ArrayBuffer {
  const n = length === undefined ? this.byteLength : Math.max(0, Math.floor(Number(length)) || 0);
  const out = new ArrayBuffer(n);
  new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(n, this.byteLength)));
  return out;
}
if (typeof AB.transferToFixedLength !== "function") AB.transferToFixedLength = copyBuffer;
if (typeof AB.transfer !== "function") AB.transfer = copyBuffer;

const AS = (globalThis as any).AbortSignal;
if (AS && typeof AS.any !== "function") {
  AS.any = function any(signals: AbortSignal[]) {
    const ac = new AbortController();
    for (const s of signals) {
      if (s.aborted) {
        ac.abort((s as any).reason);
        return ac.signal;
      }
    }
    for (const s of signals) s.addEventListener("abort", () => ac.abort((s as any).reason), { once: true });
    return ac.signal;
  };
}

function define(proto: any, name: string, fn: (...a: any[]) => any) {
  if (typeof proto[name] !== "function") {
    Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true });
  }
}
const A = Array.prototype as any;
define(A, "at", function (this: any[], i: number) {
  const n = Math.trunc(i) || 0;
  return this[n < 0 ? this.length + n : n];
});
define(A, "findLast", function (this: any[], f: (v: any, i: number, a: any[]) => unknown, t?: unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return this[i];
  return undefined;
});
define(A, "findLastIndex", function (this: any[], f: (v: any, i: number, a: any[]) => unknown, t?: unknown) {
  for (let i = this.length - 1; i >= 0; i--) if (f.call(t, this[i], i, this)) return i;
  return -1;
});
define(A, "toSpliced", function (this: any[], ...args: any[]) {
  const c = Array.from(this);
  (c.splice as any)(...args);
  return c;
});
define(A, "toSorted", function (this: any[], cmp?: (a: any, b: any) => number) {
  return Array.from(this).sort(cmp);
});
define(A, "toReversed", function (this: any[]) {
  return Array.from(this).reverse();
});
define(A, "with", function (this: any[], i: number, v: any) {
  const c = Array.from(this);
  c[i < 0 ? c.length + i : i] = v;
  return c;
});
define(String.prototype, "at", function (this: string, i: number) {
  const n = Math.trunc(i) || 0;
  return this.charAt(n < 0 ? this.length + n : n) || undefined;
});
define(String.prototype, "replaceAll", function (this: string, s: any, r: any) {
  if (s instanceof RegExp) return this.replace(s, r);
  return this.split(String(s)).join(typeof r === "function" ? r(s) : String(r));
});
const O = Object as any;
if (typeof O.hasOwn !== "function") O.hasOwn = (o: object, k: PropertyKey) => Object.prototype.hasOwnProperty.call(o, k);

export {};
