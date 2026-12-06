import React from 'react';
import { Disc3 } from 'lucide-react';
import kLogo from '../../assets/k-logo-white.png';

function LoginScreen({ onOpenSettings }) {
  return (
    <div className="login-bar-compact">
      <div className="login-brand">
        <div className="brand-icon">
          <img src={kLogo} alt="ksync" className="brand-k-logo" />
        </div>
        <div className="brand-info">
          <span className="brand-title">ksync</span>
          <span className="brand-desc">Zero-API Multi-Platform Dock</span>
        </div>
      </div>

      <div className="login-message">
        <span>Play music on Spotify, YouTube Music, Apple Music, TIDAL, Deezer, or any local player</span>
      </div>

      {onOpenSettings && (
        <button type="button" className="login-action-btn" onClick={onOpenSettings}>
          <Disc3 size={15} />
          <span>Audio &amp; Platforms</span>
        </button>
      )}
    </div>
  );
}

export default LoginScreen;
