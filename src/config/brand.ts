/**
 * Public brand defaults mirrored from the client config.
 * Admin Site Content in MongoDB becomes the runtime source of truth;
 * this file only provides safe fallbacks and server-side email wording.
 */
export const brandConfig = {
  name: "Nibash Estates",
  legalName: "Nibash Estates Ltd.",
  descriptor: "Real Estate",
  tagline: "Homes shaped by light, land and lasting craft.",
  assistantName: "Nibash Assistant",
  email: "hello@nibash-estates.example",
  phoneDisplay: "+880 1700-000000",
} as const;
