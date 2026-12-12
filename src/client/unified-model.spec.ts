/**
 * The optional picker's one promise: a profile that does not serve it reads as
 * absent, never as a broken bundle. The module table's `require` is injected into
 * the built factory and does not exist in this test environment, which is the same
 * shape as a profile without the package.
 */
import { expect, it } from 'vitest'
import { loadSharedPicker } from './unified-model.ts'

it('reads as absent when the module table does not serve the shared picker', async () => {
  await expect(loadSharedPicker()).resolves.toBeUndefined()
})

it('keeps reading as absent on the next attempt', async () => {
  await expect(loadSharedPicker()).resolves.toBeUndefined()
  await expect(loadSharedPicker()).resolves.toBeUndefined()
})
