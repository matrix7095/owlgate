declare module "picomatch" {
  interface PicomatchOptions {
    dot?: boolean;
    posixSlashes?: boolean;
    nocase?: boolean;
  }
  type Matcher = (input: string) => boolean;
  function picomatch(glob: string | readonly string[], options?: PicomatchOptions): Matcher;
  export default picomatch;
}
