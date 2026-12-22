import { Suspense, lazy } from 'react';
import { LoginFormView } from './LoginFormView';

interface LoginViewProps {
  onLoginSuccess: () => void;
}

/** Aktifkan `VITE_DEMO_MODE=true` untuk pemilih 50 akun demo; default: formulir produksi. */
const IS_DEMO_MODE = (import.meta.env.VITE_DEMO_MODE ?? '').trim().toLowerCase() === 'true';

const LazyDemoAccountLoginView = lazy(() => import('./DemoAccountLoginView'));

/**
 * Login satu pintu untuk produksi. Mode demo dimuat secara lazy hanya bila
 * `VITE_DEMO_MODE=true`, sehingga data akun demo tidak ikut masuk ke bundle
 * awal aplikasi produksi.
 */
export function LoginView(props: LoginViewProps) {
  if (!IS_DEMO_MODE) {
    return <LoginFormView {...props} />;
  }
  return (
    <Suspense fallback={<LoginFormView {...props} />}>
      <LazyDemoAccountLoginView {...props} />
    </Suspense>
  );
}
