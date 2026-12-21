import { AsyncLocalStorage } from "node:async_hooks";

const museumRequestSignal = new AsyncLocalStorage<AbortSignal>();

/**
 * Runs `load` with every `fetchMuseum` call inside it bound to an abort signal that fires after
 * `timeoutMs`, or as soon as `parentSignal` aborts (e.g. a deck request that already has enough cards).
 */
export async function withMuseumDeadline<T>(
  timeoutMs: number,
  load: () => Promise<T>,
  parentSignal?: AbortSignal,
): Promise<T> {
  parentSignal?.throwIfAborted();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onParentAbort: (() => void) | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("Museum request timed out", "TimeoutError");
      controller.abort(error);
      reject(error);
    }, timeoutMs);
    if (parentSignal) {
      onParentAbort = () => {
        controller.abort(parentSignal.reason);
        reject(parentSignal.reason);
      };
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  });

  try {
    return await Promise.race([museumRequestSignal.run(controller.signal, load), deadline]);
  } finally {
    clearTimeout(timer);
    if (onParentAbort) parentSignal?.removeEventListener("abort", onParentAbort);
    controller.abort();
  }
}

const poolCollection = new AsyncLocalStorage<{ failure?: string }>();

/** A collector can skip individual failed requests, but a replacement must not use those partial results. */
export async function collectPoolForReplacement<T>(load: () => Promise<T>): Promise<T> {
  const collection: { failure?: string } = {};
  const result = await poolCollection.run(collection, load);
  if (collection.failure) {
    throw new Error(`Museum requests failed (${collection.failure}). The existing pool was preserved.`);
  }
  return result;
}

export async function fetchMuseum(
  input: string | URL,
  init?: Omit<RequestInit, "signal">,
): Promise<Response> {
  const deadline = museumRequestSignal.getStore();
  const collection = poolCollection.getStore();
  deadline?.throwIfAborted();
  const requestInit = deadline ? { ...init, signal: deadline } : init;
  if (!collection) return fetch(input, requestInit);

  try {
    const response = await fetch(input, requestInit);
    if (response.status === 401 || response.status === 403 ||
        response.status === 408 || response.status === 429 || response.status >= 500) {
      collection.failure ??= `HTTP ${response.status} from ${new URL(input).hostname}`;
    }
    return response;
  } catch (error) {
    collection.failure ??= `network error from ${new URL(input).hostname}`;
    throw error;
  }
}
