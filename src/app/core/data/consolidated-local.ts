import { environment } from '../../../environments/environment';

/** Build-time opt-in, local address AND fixed review port. Never production. */
export function consolidatedLocal(): boolean {
  return environment.mode === 'local' &&
    (environment as {consolidatedLocal?: boolean}).consolidatedLocal === true &&
    window.location.hostname === '127.0.0.1' && window.location.port === '4225';
}
