import { useState } from 'react';
import { LABEL_FONT } from '../lib/fonts';
import { glossyPill, glossyShine, glossyHover } from '../lib/glossy';

// Fonts used only on the landing page, loaded the first time this file is imported.
const LANDING_FONT_URL =
  'https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;1,400&family=Archivo+Black&display=swap';

if (typeof document !== 'undefined' && !document.getElementById('landing-font-link')) {
  const link = document.createElement('link');
  link.id = 'landing-font-link';
  link.rel = 'stylesheet';
  link.href = LANDING_FONT_URL;
  document.head.appendChild(link);
}

const SANS = "'Inter', system-ui, sans-serif";
const HEAVY = "'Archivo Black', 'Inter', system-ui, sans-serif";

export default function LandingPage({ onGetStarted }) {
  const [hover, setHover] = useState(false);

  return (
    <section style={styles.wrap}>
      <p style={styles.question}>Struggle with sharing stems with your band?</p>
      <p style={styles.accent}>
        Hassle with emailing, Dropbox etc? BandSynergize is the solution for you.
      </p>
      <p style={styles.accent}>
        A real-time collaborative Digital Audio Workstation for your band to share stems,
        record and practice your songs.
      </p>
      <p style={styles.tagline}>Always free, no ads, no signup, no BS.</p>

      <button
        type="button"
        onClick={onGetStarted}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{ ...styles.button, ...(hover ? glossyHover : null) }}
      >
        <span aria-hidden="true" style={glossyShine} />
        <span style={styles.buttonLabel}>Get started/Open your projects</span>
      </button>
    </section>
  );
}

const styles = {
  wrap: {
    minHeight: 'calc(100vh - 10rem)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    gap: '0.6rem',
    maxWidth: 960,
    margin: '0 auto',
    padding: '0 1rem',
  },
  question: {
    fontFamily: SANS,
    fontWeight: 500,
    fontSize: '1.5rem',
    color: '#ffffff',
    letterSpacing: 0,
  },
  accent: {
    fontFamily: HEAVY,
    fontSize: '1.5rem',
    lineHeight: 1.35,
    color: '#00b0ff',
    letterSpacing: '0.01em',
  },
  tagline: {
    fontFamily: SANS,
    fontStyle: 'italic',
    fontSize: '1.5rem',
    color: '#ffffff',
    letterSpacing: 0,
  },
  // The same glossy blue pill as the buttons in the editor, a size up.
  button: {
    ...glossyPill,
    marginTop: '2.2rem',
    height: 58,
    padding: '0 2.2rem',
    fontFamily: LABEL_FONT,
    fontSize: '1.05rem',
    fontWeight: 400,
    fontSynthesis: 'none',
    cursor: 'pointer',
  },
  buttonLabel: { position: 'relative', fontFamily: 'inherit' }, // above the shine
};
