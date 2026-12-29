import test from 'node:test'
import assert from 'node:assert/strict'
import { cameraUrl, streamFormat, updateLinks } from './camera.js'

test('camera links preserve stream paths and reject embedded passwords and unsafe schemes', () => {
  const link = 'https://example.org/live/feed.mjpg?resolution=360'
  assert.equal(cameraUrl(link), link)
  for (const bad of ['data:video/mp4,1234', 'javascript:alert(1)', 'file:///camera', 'rtsp://cam',
    'https://user:password@example.org/live', 'http://camera.local/stream', '/live']) {
    assert.throws(() => cameraUrl(bad))
  }
  assert.equal(cameraUrl('http://camera.local/video', false), 'http://camera.local/video')
})

test('recognize MJPEG paths and leave query strings and ordinary streams alone', () => {
  assert.equal(streamFormat('https://example.org/live.MJPG?res=360'), 'mjpeg')
  assert.equal(streamFormat('https://example.org/live.mjpeg#feed'), 'mjpeg')
  assert.equal(streamFormat('https://example.org/demo.mp4?filename=still.mjpeg'), 'video')
})

test('edits preserve other cameras and reject stale changes to the same camera', () => {
  const first = { id: '1', name: 'Desk' }, second = { id: '2', name: 'Room' }
  const edited = { ...first, name: 'Office' }
  const links = updateLinks([first], null, second)
  assert.deepEqual(updateLinks(links, first, edited), [edited, second])
  assert.deepEqual(updateLinks(links, first, null), [second])
  assert.throws(() => updateLinks([second], first, edited))
  assert.throws(() => updateLinks([edited, second], first, null))
})
