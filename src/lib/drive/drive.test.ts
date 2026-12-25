import { describe, expect, it } from 'vitest'

import { canMoveFolder, fileSize, folderPath, shareState, subtreeIds, type DriveFolder } from './drive'

const folders: DriveFolder[] = [
  { id: 'a', parent_id: null, name: 'Clients' },
  { id: 'b', parent_id: 'a', name: 'Sharma' },
  { id: 'c', parent_id: 'b', name: '2026' },
  { id: 'd', parent_id: null, name: 'Price lists' },
]

describe('folders', () => {
  it('takes in every subfolder', () => {
    expect([...subtreeIds(folders, 'a')].sort()).toEqual(['a', 'b', 'c'])
  })

  it('never moves a folder into itself or below itself', () => {
    expect(canMoveFolder(folders, 'a', 'a')).toBe(false)
    expect(canMoveFolder(folders, 'a', 'c')).toBe(false)
    expect(canMoveFolder(folders, 'a', 'nope')).toBe(false)
    expect(canMoveFolder(folders, 'c', 'd')).toBe(true)
    expect(canMoveFolder(folders, 'b', null)).toBe(true)
  })

  it('names the whole path', () => {
    expect(folderPath(folders, 'c')).toBe('Clients / Sharma / 2026')
    expect(folderPath(folders, null)).toBe('')
  })
})

describe('sharing links', () => {
  const now = new Date('2026-12-25T10:00:00Z')

  it('works until the end date and can be switched off', () => {
    expect(shareState({ expires_at: '2026-12-26T00:00:00Z', revoked_at: null }, now)).toBe('active')
    expect(shareState({ expires_at: '2026-12-25T10:00:00Z', revoked_at: null }, now)).toBe('expired')
    expect(shareState({ expires_at: '2026-12-26T00:00:00Z', revoked_at: '2026-12-25T09:00:00Z' }, now)).toBe('off')
  })
})

describe('file size', () => {
  it('reads in KB or MB', () => {
    expect(fileSize(10)).toBe('1 KB')
    expect(fileSize(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})
