let audioCtx = null

function getCtx() {
  if (typeof window === 'undefined') return null
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  if (!audioCtx) audioCtx = new Ctx()
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
  return audioCtx
}

function playTone(ctx, startOffset, freq, duration, type = 'sine', peak = 0.16) {
  const now = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(peak, now + 0.015)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration + 0.02)
}

/**
 * Distinct kiosk feedback tones via Web Audio API (no external audio assets):
 * - green: bright ascending chime (clear entry)
 * - amber: mid dual alert chime (expiring within 5 days or unpaid dues)
 * - red: low dual buzzer (expired, frozen, no plan, or wrong branch)
 */
export function playCheckInSound(tone) {
  try {
    const ctx = getCtx()
    if (!ctx) return
    if (tone === 'green') {
      playTone(ctx, 0, 587.33, 0.14, 'triangle', 0.16)
      playTone(ctx, 0.11, 880, 0.22, 'triangle', 0.18)
    } else if (tone === 'amber') {
      playTone(ctx, 0, 523.25, 0.14, 'triangle', 0.16)
      playTone(ctx, 0.16, 440, 0.22, 'triangle', 0.16)
    } else {
      playTone(ctx, 0, 185, 0.18, 'sawtooth', 0.14)
      playTone(ctx, 0.21, 145, 0.26, 'sawtooth', 0.16)
    }
  } catch {
    // Audio playback unavailable or blocked by browser autoplay policy
  }
}
