// Source adapter contract. New providers implement the adapter interface and register.

export class SourceError extends Error {
  constructor(message, retryable = false) {
    super(message);
    this.name = "SourceError";
    this.retryable = retryable;
  }
}

export const REGISTRY = new Map();

export function register(adapter) {
  REGISTRY.set(adapter.name, adapter);
}
