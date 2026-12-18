export default function getSystem() {
  // Both desktop packages can share a frontend built on another OS.
  const ua = navigator.userAgent
  if (/Windows NT|win64|win32/i.test(ua)) return 'windows'
  if (ua.includes('Mac OS X')) return 'macos'
  if (/linux/i.test(ua)) return 'linux'

  if (OS_PLATFORM === 'darwin') return 'macos'
  if (OS_PLATFORM === 'win32') return 'windows'
  return 'unknown'
}
