import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/fredoka';
import '@fontsource-variable/lexend';
import '@fontsource-variable/cinzel';
import './styles/app.css';

// /snap is the phone camera page opened by the QR code on "Add a chapter": it loads on its own,
// without sign-in or the rest of the app.
const snap = window.location.pathname === '/snap';

async function start() {
  await import('./lib/appUpdate');
  const Root: ComponentType = snap ? (await import('./screens/SnapPage')).default : (await import('./App')).default;
  createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>);
}
void start();
