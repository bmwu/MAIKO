import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  DESKTOP_ARTIFACT_PREFIX,
  DESKTOP_DEVELOPMENT_APP_ID,
  DESKTOP_PRODUCT_NAME,
  DESKTOP_PROTOCOL_SCHEME,
  desktopOpenUrl,
} from '../product-identity.mjs'
import { resolveDesktopLocale } from '../src/locale.ts'
import {
  DESKTOP_PRODUCT_NAME as RUNTIME_PRODUCT_NAME,
  DESKTOP_PROTOCOL_SCHEME as RUNTIME_PROTOCOL_SCHEME,
  desktopOpenUrl as runtimeOpenUrl,
} from '../src/product-identity.ts'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'

describe('MAIKO Desktop product-identity scenarios', () => {
  it('owns one stable name, development application id, artifact prefix, and deep-link scheme', () => {
    expect({
      name: DESKTOP_PRODUCT_NAME,
      developmentAppId: DESKTOP_DEVELOPMENT_APP_ID,
      artifactPrefix: DESKTOP_ARTIFACT_PREFIX,
      scheme: DESKTOP_PROTOCOL_SCHEME,
      openUrl: desktopOpenUrl(),
    }).toEqual({
      name: 'MAIKO',
      developmentAppId: 'com.bmwu.maiko.dev',
      artifactPrefix: 'maiko',
      scheme: 'maiko',
      openUrl: 'maiko://open',
    })
  })

  it('keeps the packaged-script and bundled-runtime identities identical', () => {
    expect({
      name: RUNTIME_PRODUCT_NAME,
      scheme: RUNTIME_PROTOCOL_SCHEME,
      openUrl: runtimeOpenUrl(),
    }).toEqual({
      name: DESKTOP_PRODUCT_NAME,
      scheme: DESKTOP_PROTOCOL_SCHEME,
      openUrl: desktopOpenUrl(),
    })
  })

  it('removes only the MAIKO deep-link registration during a Windows uninstall', () => {
    const source = readFileSync(new URL('../installer/uninstall.nsh', import.meta.url), 'utf8')

    expect(source).toContain('Software\\Classes\\maiko')
    expect(source).not.toContain('Software\\Classes\\dsh"')
  })

  it('packages an unsigned MAIKO application without retaining the DSH product name or protocol', () => {
    const config = createElectronBuilderConfig({
      DSH_DESKTOP_APP_ID: 'com.bmwu.maiko',
      DSH_DESKTOP_TARGET_PLATFORM: 'darwin',
      DSH_DESKTOP_TARGET_ARCH: 'arm64',
      DSH_DESKTOP_UNSIGNED: '1',
    }, 'darwin', 'arm64')

    expect(config).toMatchObject({
      appId: 'com.bmwu.maiko',
      productName: 'MAIKO',
      artifactName: 'maiko-${version}-${os}-${arch}-unsigned.${ext}',
      protocols: [{ name: 'MAIKO', schemes: ['maiko'] }],
    })
    expect(config.mac.extendInfo.NSMicrophoneUsageDescription).toContain('MAIKO')
  })

  it.each(['en', 'zh-CN', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])(
    'shows MAIKO in every shipped locale without the previous product name (%s)', (locale) => {
      const messages = resolveDesktopLocale(locale).messages

      expect(messages.aboutProduct).toBe('MAIKO')
      expect(messages.welcomeTitle).toBe('MAIKO')
      expect(Object.values(messages).join('\n')).not.toContain('DeepSeek Harness')
    })
})
