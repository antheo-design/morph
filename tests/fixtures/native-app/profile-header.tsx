import { useState, type CSSProperties } from 'react';

const cover: CSSProperties = {
  height: 140,
  background: 'linear-gradient(120deg, #6366f1 0%, #ec4899 100%)',
  borderRadius: '16px 16px 0 0',
};

const avatar: CSSProperties = {
  width: 88,
  height: 88,
  borderRadius: '50%',
  border: '4px solid white',
  marginTop: -44,
  objectFit: 'cover',
};

export interface ProfileHeaderProps {
  name?: string;
  handle?: string;
  bio?: string;
  avatarUrl?: string;
  stats?: { label: string; value: number }[];
}

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(n));

export function ProfileHeader({
  name = 'Jordan Lee',
  handle = 'jordan',
  bio = 'Product designer. Writes about type, colour and small tools.',
  avatarUrl = 'https://example.com/jordan.jpg',
  stats = [
    { label: 'Posts', value: 128 },
    { label: 'Followers', value: 12400 },
    { label: 'Following', value: 310 },
  ],
}: ProfileHeaderProps) {
  const [following, setFollowing] = useState(false);
  return (
    <header style={{ background: '#fff', borderRadius: 16, boxShadow: '0 1px 2px rgba(0,0,0,.08)' }}>
      <div style={cover} />
      <div style={{ padding: '0 24px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <img src={avatarUrl} alt={name} style={avatar} />
          <button
            type="button"
            aria-pressed={following}
            onClick={() => setFollowing((f) => !f)}
            style={{
              padding: '8px 18px',
              borderRadius: 999,
              fontWeight: 600,
              cursor: 'pointer',
              border: following ? '1px solid #d4d4d8' : '1px solid transparent',
              background: following ? 'white' : '#18181b',
              color: following ? '#18181b' : 'white',
            }}
          >
            {following ? 'Following' : 'Follow'}
          </button>
        </div>
        <h1 style={{ margin: '12px 0 0', fontSize: 22, letterSpacing: '-0.01em' }}>{name}</h1>
        <div style={{ color: '#71717a', fontSize: 14 }}>@{handle}</div>
        <p style={{ margin: '12px 0', lineHeight: 1.5, fontSize: 15 }}>{bio}</p>
        <div style={{ display: 'flex', gap: 24, fontSize: 14 }}>
          {stats.map(({ label, value }) => (
            <span key={label}>
              <b>{compact(label === 'Followers' && following ? value + 100 : value)}</b> <span style={{ color: '#71717a' }}>{label}</span>
            </span>
          ))}
        </div>
      </div>
    </header>
  );
}
