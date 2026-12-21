// One signal for two reasons to stop: the caller's own, such as the visitor's Stop, and one the SDK sets, such as a
// provider that went silent. `AbortSignal.any` joins them, but Safari has it only since 17.4, and a visitor on an
// older browser still has to get an answer, so a controller that follows both takes its place there.
//
// With `AbortSignal.any`, the joined signal is held weakly from the callers ([DOM](https://dom.spec.whatwg.org/#abortsignal-dependent-signals)),
// so a long lived page signal keeps nothing once the work that read the join ends. The fallback below has to
// `addEventListener` on that page signal, and those listeners stay until one of the two aborts. A headless page that
// passes one signal to every question would keep one listener per question. `release` removes them once that join's
// work ended, whether or not either signal aborted.

/** A joined stop signal and the call that drops the fallback's listeners once that join's work ended. */
export interface JoinedSignal {
  signal: AbortSignal;
  /** No-op when `AbortSignal.any` joined the two. Otherwise removes the fallback listeners from both. */
  release: () => void;
}

const noop = (): void => undefined;

/** A signal that aborts with the first of the two, with its reason, or `own` itself when the caller gave none. */
export function eitherSignal(callers: AbortSignal | undefined, own: AbortSignal): JoinedSignal {
  if (!callers) {
    return { signal: own, release: noop };
  }
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([callers, own]), release: noop };
  }
  const joined = new AbortController();
  let released = false;
  const onAbort = (event: Event): void => {
    const signal = event.currentTarget as AbortSignal;
    release();
    joined.abort(signal.reason);
  };
  const release = (): void => {
    if (released) {
      return;
    }
    released = true;
    for (const signal of [callers, own]) {
      signal.removeEventListener('abort', onAbort);
    }
  };
  for (const signal of [callers, own]) {
    // A signal aborted before this one fires no further `abort` event.
    if (signal.aborted) {
      release();
      joined.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', onAbort);
  }
  return { signal: joined.signal, release };
}
