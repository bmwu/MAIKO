/** Verify the deployed local dictation bundle, independently of DSH's defaults. */
import { readFileSync } from 'node:fs'
import { load, FAILSAFE_SCHEMA, Type } from 'js-yaml'
import { expect, it } from 'vitest'

it('keeps brief pauses around spoken file types and preserves the first quiet second locally', () => {
  const source = readFileSync(new URL('../local-client/cordis.patch.yml', import.meta.url), 'utf8')
  const schema = FAILSAFE_SCHEMA.extend([new Type('tag:yaml.org,2002:js', { kind: 'scalar' })])
  const profile = load(source, { schema })
  expect(profile).toMatchObject([{ insert: [
    { id: 'speech-to-text', config: { defaultProvider: 'sensevoice-local', autoOrder: ['sensevoice-local'] } },
    { id: 'speech-to-text-sensevoice', config: { minSilenceSeconds: '1.25', vadOnsetPaddingSeconds: '1' } },
    { id: 'api-speech-to-text' },
    { id: 'maiko-voice' },
  ] }])
})
