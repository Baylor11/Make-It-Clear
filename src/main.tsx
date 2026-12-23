import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import MicOpening from './mic-opening/MicOpening';
import { setSkipWelcome } from './mic-opening/mountOpening';
import { enterHome } from './utils/enterHome';

function getInitialOpeningFlags(): { force: boolean; mode: 'intro' | 'welcome' } {
  if (typeof window === 'undefined') return { force: false, mode: 'intro' };
  try {
    const params = new URLSearchParams(window.location.search);
    const force =
      params.get('intro') === '1' ||
      params.get('replay') === '1' ||
      params.get('opening') === '1';
    const mode = params.get('mode') === 'welcome' ? 'welcome' : 'intro';
    return { force, mode };
  } catch {
    return { force: false, mode: 'intro' };
  }
}

function Entry() {
  const initial = getInitialOpeningFlags();
  const [openingRun, setOpeningRun] = useState<{
    key: number;
    force: boolean;
    mode: 'intro' | 'welcome';
  }>(() => ({
    key: 1,
    force: initial.force,
    mode: initial.mode,
  }));

  useEffect(() => {
    const onReplayRequest = () => {
      setSkipWelcome(false);
      setOpeningRun((prev) => ({
        key: prev.key + 1,
        force: true,
        mode: 'intro',
      }));
    };
    window.addEventListener('mic:replay-opening', onReplayRequest);
    return () => {
      window.removeEventListener('mic:replay-opening', onReplayRequest);
    };
  }, []);

  const handleStart = useCallback(
    (stage: { host: HTMLDivElement; dismiss: () => void }) => enterHome(stage),
    []
  );

  return (
    <>
      <App />
      <MicOpening
        key={openingRun.key}
        force={openingRun.force}
        mode={openingRun.mode}
        onStart={handleStart}
        onBypass={() => {
          // User opted into skipping welcome; Home is already mounted and ready.
        }}
        onError={(error) => {
          console.warn('MIC opening error:', error);
        }}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Entry />
  </StrictMode>
);
