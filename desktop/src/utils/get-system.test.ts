import { afterEach, expect, it, vi } from 'vitest'

import getSystem from './get-system'

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', 'windows'],
  [
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    'macos',
  ],
  ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15', 'linux'],
])(
  'detects the running WebView instead of the build machine: %s',
  (userAgent, expected) => {
    vi.stubGlobal('navigator', { userAgent })
    expect(getSystem()).toBe(expected)
  },
)
