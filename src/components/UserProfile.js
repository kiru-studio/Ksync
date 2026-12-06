import React from 'react';
import { Radio } from 'lucide-react';
import { getPlatformMeta } from '../utils/platforms';

function UserProfile({ platform, appName }) {
  const meta = getPlatformMeta(platform, appName);

  return (
    <div className="user-profile">
      <Radio size={13} style={{ color: meta.color }} />
      <span className="user-name">{appName || meta.shortName || 'SMTC Ready'}</span>
    </div>
  );
}

export default UserProfile;
