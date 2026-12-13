export class ProviderError extends Error {
  constructor(code, message, provider) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.provider = provider;
  }
}
