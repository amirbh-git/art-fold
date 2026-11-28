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

export async function fetchMuseum(
  input: string | URL,
  init?: Omit<RequestInit, "signal">,
): Promise<Response> {
  const deadline = museumRequestSignal.getStore();
  if (!deadline) return fetch(input, init);

  deadline.throwIfAborted();
  return fetch(input, { ...init, signal: deadline });
}
