import { isDesign } from './storage';
import type { Design } from './types';

/**
 * Share links carry the whole design in the URL fragment, so nothing is sent
 * to or stored on the server. The JSON is deflate-compressed and base64url
 * encoded: `#d=<payload>`. Browsers without CompressionStream fall back to
 * plain base64url JSON: `#j=<payload>`.
 */

const COMPRESSED = 'd';
const PLAIN = 'j';

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Rounds positions so the link stays short; the canvas snaps anyway. */
function compact(design: Design): Design {
  return {
    ...design,
    nodes: design.nodes.map((node) => ({
      ...node,
      position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      ...(node.width !== undefined ? { width: Math.round(node.width) } : {}),
      ...(node.height !== undefined ? { height: Math.round(node.height) } : {}),
    })),
  };
}

/** Returns the fragment (without `#`) that encodes the design. */
export async function encodeShareFragment(design: Design): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(compact(design)));
  if (typeof CompressionStream === 'function') {
    try {
      return `${COMPRESSED}=${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`;
    } catch {
      // fall through to the uncompressed form
    }
  }
  return `${PLAIN}=${toBase64Url(json)}`;
}

/** Decodes a fragment produced by `encodeShareFragment`. Returns null if it isn't a valid design. */
export async function decodeShareFragment(fragment: string): Promise<Design | null> {
  const params = new URLSearchParams(fragment.replace(/^#/, ''));
  try {
    let bytes: Uint8Array;
    const compressed = params.get(COMPRESSED);
    const plain = params.get(PLAIN);
    if (compressed) {
      if (typeof DecompressionStream !== 'function') return null;
      bytes = await pipe(fromBase64Url(compressed), new DecompressionStream('deflate-raw'));
    } else if (plain) {
      bytes = fromBase64Url(plain);
    } else {
      return null;
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isDesign(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function hasShareFragment(hash: string): boolean {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  return params.has(COMPRESSED) || params.has(PLAIN);
}
