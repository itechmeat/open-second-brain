/**
 * The text of `package-files.txt`: the packed paths, the optional ones and
 * the size ceilings. It stands apart from the command that packs, so a
 * reader of the list, such as the boundary measurement, reaches no code
 * that starts npm.
 */

export interface PackSizes {
  packedSize: number;
  unpackedSize: number;
}

export interface PackManifest {
  paths: string[];
  /**
   * Paths the package carries when they were built and lacks otherwise
   * (`? <path>` lines): the stdio forwarder's binaries, which only CI builds
   * for every platform. A missing one is never an error; an unlisted one is.
   */
  optional: string[];
  ceilings: PackSizes;
}

export function normalize(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//, "");
}

export function parseManifest(text: string): PackManifest {
  let packedSize: number | undefined;
  let unpackedSize: number | undefined;
  const paths: string[] = [];
  const optional: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const packed = line.match(/^# Maximum packed size: (\d+) bytes$/);
    const unpacked = line.match(/^# Maximum unpacked size: (\d+) bytes$/);
    if (packed) packedSize = Number(packed[1]);
    else if (unpacked) unpackedSize = Number(unpacked[1]);
    else if (line.startsWith("? ")) optional.push(normalize(line.slice(2)));
    else if (line && !line.startsWith("#")) paths.push(normalize(line));
  }
  if (packedSize === undefined || unpackedSize === undefined)
    throw new Error("package-files.txt must declare both size ceilings");
  return { paths, optional, ceilings: { packedSize, unpackedSize } };
}
