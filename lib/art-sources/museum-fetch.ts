import { AsyncLocalStorage } from "node:async_hooks";

const museumRequestSignal = new AsyncLocalStorage<AbortSignal>();

export async function withMuseumDeadline<T>(
  timeoutMs: number,
  load: () => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("Museum request timed out", "TimeoutError");
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([museumRequestSignal.run(controller.signal, load), deadline]);
  } finally {
    clearTimeout(timer);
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
