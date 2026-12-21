import { mkdir, readFile, writeFile } from 'node:fs/promises'
import samples from './sample-data.mjs'

const out = new URL('../public/data/', import.meta.url)
const missing = []
await mkdir(out, { recursive: true })
for (const [name, sample] of Object.entries(samples)) {
  const file = name + '.json'
  const src = new URL('../../data/' + file, import.meta.url)
  let json
  try {
    const text = await readFile(src, 'utf8')
    const data = JSON.parse(text)
    if (
      !data.generated_at ||
      !Object.keys(sample).every(
        (key) => data[key] != null && Array.isArray(data[key]) === Array.isArray(sample[key]),
      )
    )
      throw new Error(file + ' does not match SCHEMA.md')
    // Keep schema keys but never publish absolute workstation paths in CLI evidence.
    json =
      name === 'scanner-audit' &&
      /\/(?:Users|home)\/|"(?:local_patch_path|pr_draft_path)"\s*:\s*"\//.test(text)
        ? JSON.stringify(
            data,
            (key, val) =>
              /^(local_patch_path|pr_draft_path)$/.test(key) &&
              typeof val === 'string' &&
              val.startsWith('/')
                ? ''
                : typeof val === 'string'
                  ? val.replace(/\/(Users|home)\/[^/\s]+\//g, '~/')
                  : val,
            2,
          )
        : text
    console.log(file + ': project data')
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err
    // A writer may be between open and close during a concurrent build.
    json = JSON.stringify(sample, null, 2)
    missing.push(name)
    console.log(
      file + ': labeled sample (' + (err.code === 'ENOENT' ? 'missing' : 'incomplete JSON') + ')',
    )
  }
  await writeFile(new URL(file, out), json)
}
// Sample provenance is compiled separately, keeping all three public schemas exact.
await writeFile(new URL('.sample-feeds.json', import.meta.url), JSON.stringify(missing))
