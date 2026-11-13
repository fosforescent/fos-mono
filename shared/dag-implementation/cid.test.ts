import { FOS_DATA_VERSION, UnsupportedDataVersionError, assertCurrentCid, cidVersion, formatCid, hashContent, isCid, isCurrentCid, parseCid, shortCid, verifyCid } from './cid'
import type { FosNodeContent } from '../types'
import * as LIBRARY from '../sync/library.generated.json'

/** The empty node, and a node of one row. */
const leaf: FosNodeContent = { children: [] }
const other: FosNodeContent = { children: [[hashContent(leaf), hashContent(leaf)]] }

describe('versioned content ids', () => {
  it('writes cids in the current data version and parses them back', () => {
    const cid = hashContent(leaf)
    expect(FOS_DATA_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
    expect(cid.startsWith(`v${FOS_DATA_VERSION}-`)).toBe(true)
    expect(cid).toMatch(/^v\d+\.\d+\.\d+-[0-9a-f]{64}$/)
    const parsed = parseCid(cid)!
    expect(parsed.version).toBe(FOS_DATA_VERSION)
    expect(formatCid(parsed.digest)).toBe(cid)
    expect(isCurrentCid(cid)).toBe(true)
    expect(verifyCid(cid, leaf)).toBe(true)
    expect(shortCid(cid)).toBe(`v${FOS_DATA_VERSION}-${parsed.digest.slice(0, 8)}`)
  })

  it('tells cids of other data versions apart, and never verifies them', () => {
    const digest = parseCid(hashContent(leaf))!.digest
    for (const version of ['5', '0.0.1', '0.0.3', '1.0.0', '0.0.10']) {
      const other = formatCid(digest, version)
      expect(isCid(other)).toBe(true)
      expect(cidVersion(other)).toBe(version)
      expect(isCurrentCid(other)).toBe(false)
      expect(verifyCid(other, leaf)).toBe(false)
      expect(() => assertCurrentCid(other)).toThrow(UnsupportedDataVersionError)
    }
    // a prefix that merely starts like the current one is another version
    expect(isCurrentCid(formatCid(digest, `${FOS_DATA_VERSION}.1`))).toBe(false)
    expect(isCurrentCid(formatCid(digest, `1${FOS_DATA_VERSION}`))).toBe(false)
    // bare digests (written before cids had a version) are recognised as unversioned
    expect(cidVersion(digest)).toBe('unversioned')
    expect(isCid(digest)).toBe(false)
    expect(() => assertCurrentCid(digest)).toThrow(/Unsupported data version \(unversioned\)/)
  })

  it('rejects wrong content and malformed cids', () => {
    expect(verifyCid(hashContent(leaf), other)).toBe(false)
    expect(parseCid('not a cid')).toBeNull()
    expect(parseCid(`v${FOS_DATA_VERSION}-xyz`)).toBeNull()
    expect(parseCid(`v0..1-${'0'.repeat(64)}`)).toBeNull()
    expect(parseCid(`v-${'0'.repeat(64)}`)).toBeNull()
    expect(cidVersion('not a cid')).toBeNull()
    expect(isCurrentCid(`v${FOS_DATA_VERSION}-${'0'.repeat(63)}`)).toBe(false)
  })

  it("takes a node's rows as a set: the order they are listed in means nothing, a row's direction does", () => {
    const a = hashContent(leaf), b = hashContent(other)
    expect(hashContent({ children: [[a, a], [b, b]] })).toBe(hashContent({ children: [[b, b], [a, a]] }))
    expect(hashContent({ children: [[a, b]] })).not.toBe(hashContent({ children: [[b, a]] }))
  })

  it('the standard library is in the current data version', () => {
    expect(LIBRARY.version).toBe(FOS_DATA_VERSION)
    expect(Object.keys(LIBRARY.nodes).every(isCurrentCid)).toBe(true)
  })
})
