/**
 * Signatures: one row shape for every use (a message, a relay hop, an approval, a key certified by another key, a
 * grant signed by its issuer). A signature is a row on the node it signs: its left the signer's key, its right the
 * signature (a text leaf) over the node's content without its signature rows, together with the signature rows
 * before it, so each signature also covers the ones it follows.
 *
 * A key is content: a node tagged `key` and its algorithm (`ed25519`), holding the public key; the same key is the
 * same node everywhere. Private keys never enter the graph: signing is a device's primitive, passed in here as
 * `sign`; checking a chain is this module, which every peer has, with the signature check passed in as `verify`
 * (WebCrypto in the app, node:crypto on a server, so it runs anywhere).
 *
 * A chain checks when every signature verifies and its first signer is trusted: a key the checker's scope trusts, or
 * a key certified by one (a key node carrying a chain that checks). Relay authentication never authorizes; only
 * these rows do.
 */
import { hashContent } from '../dag-implementation/cid'
import type { FosStore } from '../dag-implementation/store'
import type { FosNodeContent, FosPathElem } from '../types'
import { content, libraryNode, put } from './graph'
import { leafText, textValue } from './fields'
import { tagName, tagNode } from './structural'

export const ED25519 = 'ed25519'

/** `verify(payload, signature, publicKey)`: whether `signature` (base64) is `publicKey`'s (raw, base64) over `payload`. */
export type SignatureCheck = (payload: string, signature: string, publicKey: string) => boolean
/** A device's signing key: its key node, and its primitive that signs a payload (the private key stays with it). */
export type Signer = { key: string; sign(payload: string): string | Promise<string> }

/** The key node for `publicKey` (raw, base64) of `algorithm`: content, the same node wherever it is used. */
export function keyNode(store: FosStore, publicKey: string, algorithm = ED25519): string {
  const field = libraryNode(store, 'publicKey')
  if (!field) throw new Error('The library in this scope has no publicKey field.')
  const unit = put(store, { data: {}, children: [] })
  return put(store, { data: {}, children: [[tagNode(store, 'key'), unit], [tagNode(store, algorithm), unit], [field, textValue(store, publicKey)]] })
}
/** The public key and algorithm a key node holds, or null when `cid` is no key. */
export function keyOf(store: FosStore, cid: string): { publicKey: string; algorithm: string } | null {
  const node = store.table.get(cid), field = libraryNode(store, 'publicKey')
  if (!node || !field || !node.children.some(([left]) => tagName(store, left) === 'key')) return null
  const algorithm = node.children.map(([left]) => tagName(store, left)).find(name => name && name !== 'key')
  const held = node.children.find(([left]) => left === field)
  const publicKey = held ? leafText(store, held[1]) ?? store.table.get(held[1])?.data.scalar?.value : null
  return algorithm && typeof publicKey === 'string' ? { publicKey, algorithm } : null
}

/** The key itself, without the certificates (signature rows) a key node may carry: what a scope trusts. */
export function keyIdentity(store: FosStore, key: string): string {
  const node = content(store, key)
  return put(store, { ...node, children: node.children.filter(edge => !isSignatureRow(store, edge)) })
}

/** Whether `edge` is a signature row: its left a key, its right the signature text. */
export function isSignatureRow(store: FosStore, edge: FosPathElem): boolean {
  return keyOf(store, edge[0]) !== null && typeof store.table.get(edge[1])?.data.scalar?.value === 'string'
}

/** What the signature at `index` signs: the node without its signature rows, with the signature rows before it. */
export function signedPayload(store: FosStore, node: FosNodeContent, index: number): string {
  const rows = node.children.filter(edge => !isSignatureRow(store, edge))
  const signatures = node.children.filter(edge => isSignatureRow(store, edge))
  return hashContent({ data: node.data, children: [...rows, ...signatures.slice(0, index)] })
}

/** The node's signatures, in the order they were made. */
export function signaturesOf(store: FosStore, cid: string): Array<{ key: string; signature: string; payload: string }> {
  const node = content(store, cid)
  return node.children.filter(edge => isSignatureRow(store, edge))
    .map((edge, index) => ({ key: edge[0], signature: String(store.table.get(edge[1])!.data.scalar!.value), payload: signedPayload(store, node, index) }))
}

/** The node with `signer`'s signature added after the ones it has. */
export async function signNode(store: FosStore, cid: string, signer: Signer): Promise<string> {
  const node = content(store, cid)
  const index = node.children.filter(edge => isSignatureRow(store, edge)).length
  const signature = await signer.sign(signedPayload(store, node, index))
  return put(store, { ...node, children: [...node.children, [signer.key, textValue(store, signature)]] })
}

export type ChainCheck = { valid: true; signers: string[] } | { valid: false; signers: string[]; problem: string }

/**
 * Check the signatures on `cid`: each verifies over what it signs, and the first signer is trusted (`trusted`, asked
 * about the key itself, or certified by a trusted key: its key node carries a chain that checks). `signers` lists
 * the signing key nodes in order.
 */
export function checkChain(store: FosStore, cid: string, trusted: (key: string) => boolean, verify: SignatureCheck, depth = 0): ChainCheck {
  const signatures = signaturesOf(store, cid), signers = signatures.map(s => s.key)
  if (depth > 16) return { valid: false, signers, problem: 'The key certificates nest too deeply.' }
  if (!signatures.length) return { valid: false, signers, problem: 'The node is not signed.' }
  for (const { key, signature, payload } of signatures) {
    const held = keyOf(store, key)
    if (!held) return { valid: false, signers, problem: 'A signature names no key.' }
    if (held.algorithm !== ED25519) return { valid: false, signers, problem: `No check for ${held.algorithm} signatures here.` }
    let ok = false
    try { ok = verify(payload, signature, held.publicKey) } catch { ok = false }
    if (!ok) return { valid: false, signers, problem: 'A signature does not match what it signs.' }
  }
  const first = signers[0]!
  if (trusted(keyIdentity(store, first))) return { valid: true, signers }
  // a key certified by a trusted one: the key node carries its own chain
  const certified = checkChain(store, first, trusted, verify, depth + 1)
  return certified.valid ? { valid: true, signers } : { valid: false, signers, problem: 'The first signer is not trusted here.' }
}
