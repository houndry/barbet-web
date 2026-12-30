// Shared WebAssembly.Memory shim for the workers that create ORT runtimes.
//
// ORT (onnxruntime-web) asks for a shared WebAssembly.Memory with a 4 GiB maximum; WebKit/iOS only
// allows three "fast" wasm memories (each reserving 4 GiB + 8 MiB) per process, and Prodigal + Pfam
// + TIGRFAM already take those slots, so the ORT request is refused with RangeError and ORT reports
// "no available backend found ... [wasm] RangeError: Out of memory". Try the original request first;
// if it is refused, step the maximum down to 1 GiB, then 512 MiB. (Larger maxima above ~2 GiB let
// the classifier grow its wasm heap on iOS and Safari then reloads the whole page — keep the cap.)
(() => {
  const Native = WebAssembly.Memory;
  WebAssembly.Memory = new Proxy(Native, {
    construct(T, args, nt) {
      try {
        return Reflect.construct(T, args, nt);
      } catch (e) {
        const d = args[0];
        if (!(e instanceof RangeError) || !d || !d.shared || !(d.maximum > 16384)) throw e;
        for (const maximum of [16384, 8192]) {
          try {
            return Reflect.construct(T, [{ ...d, maximum }], nt);
          } catch (e2) {
            if (!(e2 instanceof RangeError)) throw e2;
          }
        }
        throw e;
      }
    },
  });
})();
