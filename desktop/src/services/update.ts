import type { CheckOptions, Update } from '@tauri-apps/plugin-updater'

// Keep the upstream JS update path disabled. Native code handles signed clashfast releases.
export const checkForUpdate = async (
  _options?: CheckOptions,
): Promise<Update | null> => {
  throw new Error('clashfast 已停用原版更新')
}
