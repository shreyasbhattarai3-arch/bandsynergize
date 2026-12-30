import { useCallback, useEffect, useState } from 'react';

// Browsers can only route output to a chosen device from Chrome / Edge.
export const CAN_PICK_OUTPUT =
  typeof window !== 'undefined' &&
  !!window.AudioContext &&
  'setSinkId' in window.AudioContext.prototype;

// Music, not calls: turn off the voice-oriented processing.
export function audioConstraints(deviceId, sampleRate = 0) {
  return {
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      ...(sampleRate ? { sampleRate: { ideal: sampleRate } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  };
}

// Opens the mic for a moment to read how much delay it adds before the sound
// reaches the page. Chrome / Edge report this; other browsers may not.
// Resolves with seconds, or null if the browser doesn't say.
export async function measureInputLatency(deviceId, sampleRate) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia(audioConstraints(deviceId, sampleRate));
    const settings = stream.getAudioTracks()[0]?.getSettings?.() || {};
    stream.getTracks().forEach((t) => t.stop());
    return typeof settings.latency === 'number' ? settings.latency : null;
  } catch {
    return null;
  }
}

export function describeError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
      return 'Microphone access was blocked. Allow it in your browser’s site settings and try again.';
    case 'NotFoundError':
      return 'No microphone found. Plug one in and try again.';
    case 'NotReadableError':
      return 'The microphone is in use by another app.';
    case 'OverconstrainedError':
      return 'The selected input isn’t available. Pick another under Audio.';
    default:
      return 'Could not start recording.';
  }
}

// Lists audio inputs / outputs and keeps them up to date when devices are
// plugged in or removed. Device names only appear once mic access was granted.
export function useAudioDevices() {
  const [state, setState] = useState({ inputs: [], outputs: [], hasLabels: false });

  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      setState({
        inputs: all.filter((d) => d.kind === 'audioinput'),
        outputs: all.filter((d) => d.kind === 'audiooutput'),
        hasLabels: all.some((d) => d.label),
      });
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    refresh();
    const md = navigator.mediaDevices;
    md?.addEventListener?.('devicechange', refresh);
    return () => md?.removeEventListener?.('devicechange', refresh);
  }, [refresh]);

  // Asks for mic permission once so the browser reveals device names.
  const requestAccess = useCallback(async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {
      return false;
    }
    await refresh();
    return true;
  }, [refresh]);

  return { ...state, refresh, requestAccess };
}
