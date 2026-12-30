import { CAN_PICK_OUTPUT } from '../lib/audioDevices';
import { PANEL } from '../lib/glossy';

const SAMPLE_RATES = [44100, 48000, 88200, 96000];
const kHz = (r) => `${(r / 1000).toFixed(r % 1000 ? 1 : 0)} kHz`;
const ms = (sec) => `${(sec * 1000).toFixed(1)} ms`;

export default function AudioSettings({
  inputs,
  outputs,
  hasLabels,
  inputId,
  outputId,
  canPickOutput,
  onInput,
  onOutput,
  onDetect,
  sampleRate, // 0 = the device's own rate
  actualRate, // the rate the audio is really running at
  onSampleRate,
  latency, // { input: seconds | null, output: seconds } or null while measuring
}) {
  const options = (list, kind) =>
    list.map((d, i) => (
      <option key={d.deviceId || i} value={d.deviceId}>
        {d.label || `${kind} ${i + 1}`}
      </option>
    ));

  // If a saved device is unplugged, fall back to the system default.
  const inputValue = inputs.some((d) => d.deviceId === inputId) ? inputId : '';
  const outputValue = outputs.some((d) => d.deviceId === outputId) ? outputId : '';

  return (
    <div style={styles.panel}>
      <label style={styles.row}>
        <span style={styles.label}>Input</span>
        <select value={inputValue} onChange={(e) => onInput(e.target.value)} style={styles.select}>
          <option value="">System default</option>
          {options(inputs, 'Input')}
        </select>
      </label>

      <label style={styles.row}>
        <span style={styles.label}>Output</span>
        <select
          value={outputValue}
          onChange={(e) => onOutput(e.target.value)}
          style={{ ...styles.select, ...(canPickOutput ? {} : styles.disabled) }}
          disabled={!canPickOutput}
        >
          <option value="">System default</option>
          {options(outputs, 'Output')}
        </select>
      </label>

      <label style={styles.row}>
        <span style={styles.label}>Sample rate</span>
        <select
          value={sampleRate}
          onChange={(e) => onSampleRate(Number(e.target.value))}
          style={styles.select}
        >
          <option value={0}>Device default{actualRate ? ` (${kHz(actualRate)})` : ''}</option>
          {SAMPLE_RATES.map((r) => (
            <option key={r} value={r}>
              {kHz(r)}
            </option>
          ))}
        </select>
      </label>

      <div style={styles.row}>
        <span style={styles.label}>Latency</span>
        <span style={styles.latency}>
          {latency ? `≈ ${ms((latency.input ?? 0) + latency.output)} round trip` : 'Measuring…'}
        </span>
      </div>
      {latency && (
        <div style={styles.note}>
          Input {latency.input == null ? 'not reported by this browser' : ms(latency.input)} · Output{' '}
          {ms(latency.output)}
        </div>
      )}

      {!hasLabels && (
        <div style={styles.note}>
          Device names are hidden until you allow microphone access.{' '}
          <button type="button" style={styles.link} onClick={onDetect}>
            Detect devices
          </button>
        </div>
      )}
      {!CAN_PICK_OUTPUT && (
        <div style={styles.note}>
          This browser can’t switch the output from a web page. Change it in your system sound
          settings, or use Chrome / Edge.
        </div>
      )}
    </div>
  );
}

const styles = {
  panel: {
    ...PANEL, // same soft dark panel as the rest of the editor
    borderRadius: 10,
    padding: '0.9rem 1.1rem',
    marginBottom: '1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.6rem',
  },
  row: { display: 'flex', alignItems: 'center', gap: '0.8rem' },
  label: { width: 96, flexShrink: 0, color: '#a8a8a8', fontSize: '0.9rem' },
  latency: { color: '#ffffff', fontSize: '0.95rem', fontVariantNumeric: 'tabular-nums' },
  select: {
    flex: 1,
    maxWidth: 420,
    background: '#0d0d0d',
    color: '#ffffff',
    border: '1px solid #5a5a5a',
    borderRadius: 4,
    padding: '0.4rem 0.6rem',
  },
  disabled: { opacity: 0.45, cursor: 'not-allowed' },
  note: { color: '#8c8c8c', fontSize: '0.8rem', lineHeight: 1.4 },
  link: {
    background: 'none',
    border: 'none',
    color: '#00b0ff',
    cursor: 'pointer',
    padding: 0,
    textDecoration: 'underline',
    font: 'inherit',
  },
};
