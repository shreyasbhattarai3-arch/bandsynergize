import { useState } from 'react';
import { LABEL_FONT } from '../lib/fonts';
import { glossyPill, glossyShine } from '../lib/glossy';
import bubbleImg from '../assets/bubble.png';

function initials(name) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

// Each avatar is the bubble picture (src/assets/bubble.png), recolored to the
// member's color: a layer of their color sits on top with mixBlendMode 'color',
// which keeps the picture's light and shadow (shine, clouds, sparkles) but swaps
// its blue for their color.
function Avatar({ member, isMe, onClick }) {
  const status = member.online ? 'here now' : 'not here right now';
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${member.name}${isMe ? ' (you, click to rename)' : ''} · ${status}`}
      style={{
        ...styles.avatar,
        // Status ring outside the bubble: green = here now, grey = not here.
        boxShadow: member.online
          ? '0 0 0 2px #000, 0 0 0 4px #6dcc3f'
          : '0 0 0 2px #000, 0 0 0 4px #3a3a3a',
        opacity: member.online ? 1 : 0.45,
        cursor: isMe ? 'pointer' : 'default',
      }}
    >
      <span aria-hidden="true" style={{ ...styles.tint, background: member.color }} />
      <span style={styles.initials}>{initials(member.name)}</span>
    </button>
  );
}

// Header bar for a project: everyone who has entered it, a green ring on those
// who are in it right now, and a Share button that copies the join link.
export default function PresenceBar({ members, me, onRename, shareUrl }) {
  const [copied, setCopied] = useState(false);
  const [hover, setHover] = useState(false);
  const MAX = 6;
  const shown = members.slice(0, MAX);
  const extra = members.length - shown.length;
  const onlineCount = members.filter((m) => m.online).length;

  const share = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link and send it to your band:', shareUrl);
    }
  };

  const rename = () => {
    const name = window.prompt('Your name, as your band will see it:', me.name);
    if (name) onRename(name);
  };

  return (
    <div style={styles.wrap}>
      {members.length > 0 && (
        <span style={styles.count}>{onlineCount} here now</span>
      )}
      <div style={styles.avatars}>
        {shown.map((m) => (
          <Avatar key={m.id} member={m} isMe={m.id === me.id} onClick={m.id === me.id ? rename : undefined} />
        ))}
        {extra > 0 && (
          <span style={styles.more} title={members.slice(MAX).map((m) => m.name).join(', ')}>
            +{extra}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={share}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        style={{ ...styles.share, ...(hover ? styles.shareHover : {}) }}
      >
        <span aria-hidden="true" style={glossyShine} />
        <span style={styles.shareLabel}>{copied ? 'Link copied' : 'Share'}</span>
      </button>
    </div>
  );
}

const styles = {
  wrap: { display: 'flex', alignItems: 'center', gap: '1rem' },
  count: { color: '#d0d0d0', fontSize: '0.95rem' }, // light enough to read on the grey bar
  avatars: { display: 'flex', alignItems: 'center', gap: '0.7rem' },
  avatar: {
    width: 42, // same height as the Share button
    height: 42,
    borderRadius: '50%',
    border: 'none',
    color: '#000',
    fontWeight: 700,
    fontSize: '1rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    position: 'relative',
    overflow: 'hidden',
    isolation: 'isolate', // the color layer blends only with this bubble, not the page behind
    background: `url(${bubbleImg}) center / cover no-repeat`,
  },
  tint: {
    position: 'absolute',
    inset: 0,
    borderRadius: '50%',
    mixBlendMode: 'color',
    pointerEvents: 'none',
  },
  initials: {
    position: 'relative', // above the color layer
    fontFamily: 'inherit',
    textShadow: '0 0 3px rgba(255,255,255,0.8)', // keeps the initials readable on the picture
  },
  more: { color: '#bdbdbd', fontSize: '0.9rem' },
  // A glossy blue pill, like the buttons in the editor.
  share: {
    ...glossyPill,
    height: 42,
    padding: '0 1.4rem',
    minWidth: 130,
    fontFamily: LABEL_FONT,
    fontSize: '0.85rem',
    fontWeight: 400,
    fontSynthesis: 'none',
    cursor: 'pointer',
    transition: 'transform 0.15s ease, box-shadow 0.15s ease, filter 0.15s ease',
  },
  shareHover: {
    filter: 'brightness(1.1)',
    boxShadow: '0 0 14px rgba(79,173,250,0.55), 0 1px 3px rgba(0,0,0,0.6)',
    transform: 'translateY(-2px)',
  },
  shareLabel: { position: 'relative', fontFamily: 'inherit' }, // above the shine
};
