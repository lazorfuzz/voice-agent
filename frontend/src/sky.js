// Use the viewer's clock. The layers are stacked night, gold, daylight.
// Each ramp fades just one layer so the night view never bleeds into noon.
export function skyAt(date) {
  const h = date.getHours() + date.getMinutes() / 60
  const ramp = (a, b) => Math.max(0, Math.min(1, (h - a) / (b - a)))
  return {
    greeting: h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : 'evening',
    gold: ramp(5, 6.5) * ramp(20, 18.5),
    day: ramp(6.5, 8.5) * ramp(18.5, 16.5),
  }
}
