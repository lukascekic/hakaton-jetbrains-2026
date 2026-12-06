// Vite turns these imports into the address of the file.
declare module '*.svg?url' {
  const url: string;
  export default url;
}
declare module '*.woff2?url' {
  const url: string;
  export default url;
}
