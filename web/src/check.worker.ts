import { check, type CheckInput } from './audit'

self.onmessage = ({ data }: MessageEvent<CheckInput>) => {
  try {
    self.postMessage({ report: check(data) })
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message.slice(0, 240) : 'Could not read file.',
    })
  }
}
