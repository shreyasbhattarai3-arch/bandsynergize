import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import HomePage from './components/HomePage';
import LandingPage from './components/LandingPage';
import PlaylistView from './components/PlaylistView';
import PresenceBar from './components/PresenceBar';
import { useSongs } from './hooks/useSongs';
import { usePresence } from './hooks/usePresence';
import { PANEL } from './lib/glossy';

// Pages live in the URL hash so links can be shared and Back works:
//   ''                 -> landing page
//   '#/projects'       -> project list
//   '#/project/<id>'   -> one project (this is the Share link)
function readRoute() {
  const h = window.location.hash;
  const m = h.match(/^#\/project\/(.+)$/);
  if (m) return { page: 'project', songId: decodeURIComponent(m[1]) };
  if (h === '#/projects') return { page: 'projects', songId: null };
  return { page: 'landing', songId: null };
}

const canViewTransition = () =>
  typeof document !== 'undefined' &&
  'startViewTransition' in document &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const currentSongId = route.page === 'project' ? route.songId : null;
  // The open song's changes from bandmates arrive live (with collaboration set up).
  const {
    songs, addSong, updateBpm, updateTimeSig, addTrack, deleteTrack,
    renameTrack, setTrackAudio, setTake, setTempoChange, removeTempoChange, getSong,
    updateTrack, addTrackLayer, removeTrackLayer, joinSong, cloudError,
  } = useSongs(currentSongId);

  // Crossfade between pages where the browser supports it.
  const changeRoute = (next) => {
    if (canViewTransition()) {
      document.startViewTransition(() => {
        flushSync(() => setRoute(next));
        window.scrollTo(0, 0);
      });
    } else {
      setRoute(next);
      window.scrollTo(0, 0);
    }
  };

  useEffect(() => {
    const onHash = () => changeRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const goToProjects = () => { window.location.hash = '/projects'; };
  const openSong = (id) => { window.location.hash = `/project/${encodeURIComponent(id)}`; };
  const goToLanding = () => {
    history.pushState(null, '', window.location.pathname + window.location.search);
    changeRoute(readRoute());
  };

  const currentSong = currentSongId ? getSong(currentSongId) : null;

  const presence = usePresence(currentSongId);

  // Opened a share link for a project this browser doesn't have yet: add it to the list.
  useEffect(() => {
    if (currentSongId && !currentSong) joinSong(currentSongId);
  }, [currentSongId, currentSong, joinSong]);

  const shareUrl = currentSongId
    ? `${window.location.origin}${window.location.pathname}#/project/${encodeURIComponent(currentSongId)}`
    : '';

  return (
    // In the editor the page fits the window exactly (only the stems list scrolls
    // inside it); every other page scrolls normally.
    <div style={currentSong ? styles.appFixed : styles.app}>
      <header style={styles.header}>
        <div style={styles.logo} onClick={goToLanding} role="link" title="Home">
          Band<span style={styles.logoSpan}>Synergize</span>
        </div>
        {cloudError && <span style={styles.cloudError}>{cloudError}</span>}
        {currentSongId && (
          <div style={styles.headerRight}>
            <PresenceBar
              members={presence.members}
              me={presence.me}
              onRename={presence.rename}
              shareUrl={shareUrl}
            />
            {/* The editor puts its Export button in here (it needs the editor's audio). */}
            <div id="header-export-slot" style={styles.exportSlot} />
          </div>
        )}
      </header>

      <main style={currentSong ? { ...styles.main, ...styles.mainFixed } : styles.main}>
        {/* Re-keyed per page so the fade-in fallback replays on every switch. */}
        <div
          key={route.page + (route.songId || '')}
          className={canViewTransition() ? undefined : 'page-enter'}
          style={currentSong ? styles.fill : undefined}
        >
        {currentSong ? (
          <PlaylistView
            song={currentSong}
            onBack={goToProjects}
            onBpmChange={(bpm) => updateBpm(currentSong.id, bpm)}
            onTimeSigChange={(sig) => updateTimeSig(currentSong.id, sig)}
            onSetTempoChange={(bar, bpm, sig) => setTempoChange(currentSong.id, bar, bpm, sig)}
            onRemoveTempoChange={(bar) => removeTempoChange(currentSong.id, bar)}
            onAddTrack={(name, type, file, offset, take) =>
              addTrack(currentSong.id, name, type, file, offset, take)
            }
            onSetTake={(trackId, active) => setTake(currentSong.id, trackId, active)}
            onRenameTrack={(trackId, name) => renameTrack(currentSong.id, trackId, name)}
            onSetTrackAudio={(trackId, file, meta) =>
              setTrackAudio(currentSong.id, trackId, file, meta)
            }
            onDeleteTrack={(trackId) => deleteTrack(currentSong.id, trackId)}
            onUpdateTrack={(trackId, patch) => updateTrack(currentSong.id, trackId, patch)}
            onAddLayer={(trackId, blob) => addTrackLayer(currentSong.id, trackId, blob)}
            onRemoveLayer={(trackId, layerId) => removeTrackLayer(currentSong.id, trackId, layerId)}
          />
        ) : currentSongId ? (
          <div style={styles.joining}>Joining project…</div>
        ) : route.page === 'landing' ? (
          <LandingPage onGetStarted={goToProjects} />
        ) : (
          <HomePage
            songs={songs}
            onSelectSong={openSong}
            onCreateSong={(title, bpm, sig) => openSong(addSong(title, bpm, sig))}
          />
        )}
        </div>
      </main>
    </div>
  );
}

const styles = {
  headerRight: { display: 'flex', alignItems: 'center', gap: '1rem' },
  // Shown when the server can't be reached (changes are kept and retried).
  cloudError: { flex: 1, margin: '0 1.5rem', color: '#ffb3b3', fontSize: '0.85rem' },
  exportSlot: { display: 'flex', alignItems: 'center' },
  app: { display: 'flex', flexDirection: 'column', minHeight: '100vh' },
  appFixed: { display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' },
  // minHeight: 0 lets these shrink to fit the window, so the stems list can scroll inside.
  mainFixed: { minHeight: 0, display: 'flex', flexDirection: 'column' },
  fill: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
  joining: {
    color: '#bdbdbd',
    textAlign: 'center',
    padding: '6rem 1rem',
    fontSize: '1.2rem',
  },
  header: {
    // Own transition layer, so the header stays put while the page fades.
    viewTransitionName: 'site-header',
    ...PANEL, // same soft dark panel as the editor, as a full-width bar
    border: 'none',
    borderBottom: '1px solid rgba(255,255,255,0.1)',
    padding: '1rem 2rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottom: '1px solid #2a2a2a',
  },
  // Logo font: Frutiger (registered in index.css), shown all lowercase.
  // "band" is bold, "synergize" is regular.
  logo: {
    fontFamily: "'Frutiger', system-ui, sans-serif",
    fontSize: '1.8rem',
    fontWeight: 700,
    textTransform: 'lowercase',
    letterSpacing: '-0.5px',
    color: '#00b0ff',
    cursor: 'pointer',
  },
  logoSpan: {
    fontFamily: 'inherit', // index.css's `*` rule would otherwise give this part the system font
    fontWeight: 400,
    color: '#d9e3ef',
  },
  badge: {
    background: '#1a1a1a',
    padding: '0.4rem 1rem',
    borderRadius: 30,
    fontSize: '0.9rem',
    border: '1px solid #5a5a5a',
    color: '#f0f0f0',
  },
  main: {
    flex: 1,
    maxWidth: 1400,
    width: '100%',
    margin: '0 auto',
    padding: '2rem',
  },
};