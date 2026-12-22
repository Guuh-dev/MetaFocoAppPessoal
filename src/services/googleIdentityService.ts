/**
 * META 3.0 (P1) — Official Google Identity Services (GIS) Client
 *
 * Loads Google's official OIDC Sign-In script (`https://accounts.google.com/gsi/client`)
 * on demand and renders the Sign In with Google button to obtain a signed JWT `id_token`
 * (`response.credential`) for backend HttpOnly session exchange via `POST /api/auth/session`.
 */

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GIS_SCRIPT_ID = 'meta-google-identity-services';

export interface GisCredentialResponse {
  credential?: string;
  select_by?: string;
  client_id?: string;
}

interface GoogleAccountsIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: GisCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    ux_mode?: 'popup' | 'redirect';
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      locale?: string;
      width?: number;
    },
  ): void;
  disableAutoSelect?: () => void;
}

interface WindowWithGoogleGis extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsIdApi;
    };
  };
}

let gisLoadPromise: Promise<GoogleAccountsIdApi> | null = null;

function getGoogleIdApi(): GoogleAccountsIdApi | null {
  if (typeof window === 'undefined') return null;
  return (window as WindowWithGoogleGis).google?.accounts?.id ?? null;
}

export function loadGoogleIdentityServices(): Promise<GoogleAccountsIdApi> {
  const existing = getGoogleIdApi();
  if (existing) {
    return Promise.resolve(existing);
  }
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Google Identity Services requer ambiente de navegador.'));
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<GoogleAccountsIdApi>((resolve, reject) => {
    const finishIfReady = () => {
      const api = getGoogleIdApi();
      if (api) {
        resolve(api);
        return true;
      }
      return false;
    };

    const existingScript = document.getElementById(GIS_SCRIPT_ID) as HTMLScriptElement | null;
    if (existingScript) {
      if (finishIfReady()) return;
      existingScript.addEventListener('load', () => {
        if (!finishIfReady()) {
          gisLoadPromise = null;
          reject(new Error('Google Identity Services carregou sem inicializar accounts.id.'));
        }
      });
      existingScript.addEventListener('error', () => {
        gisLoadPromise = null;
        reject(new Error('Falha ao carregar Google Identity Services.'));
      });
      return;
    }

    const script = document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (!finishIfReady()) {
        gisLoadPromise = null;
        reject(new Error('Google Identity Services indisponível neste navegador.'));
      }
    };
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Não foi possível carregar o script oficial do Google Sign-In.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function renderOfficialGoogleSignInButton(params: {
  container: HTMLElement;
  clientId: string;
  isDarkTheme?: boolean;
  onCredential: (idToken: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  const trimmedClientId = params.clientId.trim();
  if (!trimmedClientId) {
    params.onError?.('Client ID Google não configurado para sessão segura.');
    return;
  }

  const api = await loadGoogleIdentityServices();
  params.container.innerHTML = '';

  api.initialize({
    client_id: trimmedClientId,
    auto_select: false,
    cancel_on_tap_outside: true,
    ux_mode: 'popup',
    callback: (response: GisCredentialResponse) => {
      const credential = typeof response?.credential === 'string' ? response.credential.trim() : '';
      if (!credential) {
        params.onError?.('Google não retornou uma credencial OIDC válida.');
        return;
      }
      params.onCredential(credential);
    },
  });

  api.renderButton(params.container, {
    type: 'standard',
    theme: params.isDarkTheme ? 'filled_black' : 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'pill',
    locale: 'pt-BR',
    width: Math.min(340, Math.max(220, params.container.clientWidth || 300)),
  });
}

export function disableGoogleAutoSelect(): void {
  try {
    getGoogleIdApi()?.disableAutoSelect?.();
  } catch {
    // Ignore GIS teardown errors
  }
}
