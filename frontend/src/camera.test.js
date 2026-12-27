import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraUrl } from './camera.js'

test('camera links preserve stream paths and reject embedded passwords and unsafe schemes', () => {
  const link = 'https://example.org/live/feed.mjpg?resolution=360'
  assert.equal(cameraUrl(link), link)
  for (const bad of ['data:video/mp4,1234', 'javascript:alert(1)', 'file:///camera', 'rtsp://cam',
    'https://user:password@example.org/live', 'http://camera.local/stream', '/live']) {
    assert.throws(() => cameraUrl(bad))
  }
  assert.equal(cameraUrl('http://camera.local/video', false), 'http://camera.local/video')
})
