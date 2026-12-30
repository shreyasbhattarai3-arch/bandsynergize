import { useState, useRef, useCallback, useEffect } from 'react';
import { audioConstraints, describeError } from '../lib/audioDevices';

// Chrome/Firefox record webm/opus, Safari records mp4. Pick whatever works.
function pickMimeType() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
}

// Two steps so a count-in can happen in between:
//   arm()   -> ask for the mic and get ready (no audio captured yet)
//   begin() -> start capturing; resolves once capture has actually started
//   stop()  -> resolves with the recorded Blob
//   cancel()-> throw away an armed or running recording
export function useRecorder({ deviceId = '', sampleRate = 0 } = {}) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(null);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const resolveRef = useRef(null);
  const deviceIdRef = useRef(deviceId);
  deviceIdRef.current = deviceId;
  const sampleRateRef = useRef(sampleRate);
  sampleRateRef.current = sampleRate;
  const inputLatencyRef = useRef(0); // seconds the mic adds, read when it's opened

  const release = useCallback(() => {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    setRecording(false);
  }, []);

  const arm = useCallback(async () => {
    setError(null);
    if (recorderRef.current) return true;

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setError('Recording is not supported in this browser.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        audioConstraints(deviceIdRef.current, sampleRateRef.current)
      );
      streamRef.current = stream;
      const settings = stream.getAudioTracks()[0]?.getSettings?.() || {};
      inputLatencyRef.current = typeof settings.latency === 'number' ? settings.latency : 0;

      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });
        release();
        resolveRef.current?.(blob);
        resolveRef.current = null;
      };

      recorderRef.current = recorder;
      return true;
    } catch (err) {
      release();
      setError(describeError(err));
      return false;
    }
  }, [release]);

  const begin = useCallback(
    () =>
      new Promise((resolve) => {
        const recorder = recorderRef.current;
        if (!recorder || recorder.state !== 'inactive') {
          resolve(false);
          return;
        }
        recorder.onstart = () => {
          const startedAt = Date.now();
          setElapsed(0);
          timerRef.current = setInterval(
            () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
            250
          );
          setRecording(true);
          resolve(true);
        };
        recorder.start();
      }),
    []
  );

  const stop = useCallback(
    () =>
      new Promise((resolve) => {
        const recorder = recorderRef.current;
        if (!recorder || recorder.state === 'inactive') {
          resolve(null);
          return;
        }
        resolveRef.current = resolve;
        recorder.stop();
      }),
    []
  );

  const cancel = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    release();
  }, [release]);

  // If the component unmounts mid-recording, drop the take and free the mic.
  useEffect(() => cancel, [cancel]);

  // How much delay the mic adds (seconds), used to line recordings up.
  const inputLatency = useCallback(() => inputLatencyRef.current, []);

  return { recording, elapsed, error, arm, begin, stop, cancel, inputLatency };
}
