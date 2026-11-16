const productRepository = 'https://github.com/maddevsio/i247';

/** Official product documentation; target-project documents remain in configured context. */
export function productDocumentationUrl(path: string) {
  return `${productRepository}/blob/main/${path}`;
}
