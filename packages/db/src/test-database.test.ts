import { afterEach, describe, expect, it, vi } from 'vitest'

// A developer's own .env.local names a test database; these tests are about
// what happens when nothing does.
vi.mock('./scripts/load-env', () => ({ loadEnvFiles: () => undefined }))

const { requireTestDatabase, testDatabaseUrl } = await import('./test-database')

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('testDatabaseUrl', () => {
  it('returns the address when one is set, on CI or off it', () => {
    vi.stubEnv('TEST_DATABASE_URL', ' postgresql://somewhere/test ')
    vi.stubEnv('CI', 'true')
    expect(testDatabaseUrl()).toBe('postgresql://somewhere/test')
    vi.stubEnv('CI', '')
    expect(testDatabaseUrl()).toBe('postgresql://somewhere/test')
  })

  it('refuses on CI when it is missing, where a skipped suite would read as a pass', () => {
    vi.stubEnv('TEST_DATABASE_URL', '')
    vi.stubEnv('CI', 'true')
    expect(() => testDatabaseUrl()).toThrow(/TEST_DATABASE_URL did not reach the tests/)
    expect(() => requireTestDatabase()).toThrow(/TEST_DATABASE_URL did not reach the tests/)
  })

  it('still lets a developer without a test database skip those suites', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubEnv('TEST_DATABASE_URL', '')
    vi.stubEnv('CI', '')
    expect(testDatabaseUrl()).toBeUndefined()
    expect(requireTestDatabase()).toBeUndefined()
  })
})
