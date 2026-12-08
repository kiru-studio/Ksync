import React from 'react';
import AudioPlayer from './ui/audio-player';
import { getPlatformMeta } from '../utils/platforms';

export default function SquareDynamicIsland({
  currentTrack,
  isPlaying,
  progress = 0,
  duration = 0,
  volume = 50,
  systemVolume = 50,
  systemMuted = false,
  islandShape = 'square',
  shuffleState,
  repeatState,
  lyrics = [],
  currentLyricIndex = -1,
  queue = [],
  bridgeStatus = null,
  onPlayPause,
  onSkip,
  onSeek,
  onShuffle,
  onRepeat,
  onPlayTrack,
  onVolumeChange,
  onSystemVolumeChange,
  onSystemMuteToggle,
  onOpenSettings,
  onSetupBridge,
}) {
  const albumArt = currentTrack?.albumArt || undefined;
  const queueItems = Array.isArray(queue) ? queue : queue?.items || [];
  const platformMeta = getPlatformMeta(currentTrack?.platform, currentTrack?.appName);

  const handleToggleRepeat = () => {
    if (!onRepeat) return;
    if (repeatState === 'off') onRepeat('context');
    else if (repeatState === 'context') onRepeat('track');
    else onRepeat('off');
  };

  return (
    <div className="square-dynamic-island-root relative w-full h-full max-h-[220px] flex items-center justify-center select-none">
      <AudioPlayer
        artworkUrl={albumArt}
        title={currentTrack?.title || 'No Track Playing'}
        subtitle={currentTrack?.artist || (currentTrack?.album ? `${currentTrack.album}` : `${platformMeta.displayName} / SMTC`)}
        currentTime={progress || 0}
        duration={duration || 0}
        isPlaying={isPlaying}
        volume={volume}
        systemVolume={systemVolume}
        systemMuted={systemMuted}
        islandShape={islandShape}
        shuffleState={shuffleState}
        repeatState={repeatState}
        canShuffle={!!currentTrack?.canShuffle}
        canRepeat={!!currentTrack?.canRepeat}
        canSeek={currentTrack?.canSeek !== false}
        appName={platformMeta.displayName}
        lyrics={lyrics}
        currentLyricIndex={currentLyricIndex}
        queue={queueItems}
        currentTrack={currentTrack}
        bridgeStatus={bridgeStatus}
        onChange={(sec) => onSeek && onSeek(sec)}
        onToggle={onPlayPause}
        onPrevious={() => onSkip && onSkip('previous')}
        onNext={() => onSkip && onSkip('next')}
        onShuffle={() => onShuffle && onShuffle(!shuffleState)}
        onRepeat={handleToggleRepeat}
        onPlayTrack={onPlayTrack}
        onSetupBridge={onSetupBridge}
        onVolumeChange={onVolumeChange}
        onSystemVolumeChange={onSystemVolumeChange}
        onSystemMuteToggle={onSystemMuteToggle}
        onOutput={onOpenSettings}
        className="w-full h-full"
      />
    </div>
  );
}
