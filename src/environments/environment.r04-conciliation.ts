import config from './local-emulators.json';
import accounts from './local-accounts.json';
if (window.location.hostname !== '127.0.0.1' || !['4218', '4219', '4220'].includes(window.location.port)) throw Error('Sólo candidata R04-14 local.');
const reviewPorts = window.location.port === '4220'
  ? { auth: 29099, firestore: 28080, functions: 25001, storage: 29199 }
  : { auth: 26099, firestore: 25080, functions: 22001, storage: 26199 };
export const environment = {
  mode: 'local' as 'local' | 'production', production: false, demoAccounts: accounts,
  emulators: { ...config, host: '127.0.0.1', ...reviewPorts },
  firebase: { apiKey: 'demo-spai-tup-not-a-real-key', authDomain: '127.0.0.1', projectId: 'demo-spai-tup',
    storageBucket: 'demo-spai-tup.appspot.com', messagingSenderId: '000000000000', appId: '1:000000000000:web:demo-spai-tup' },
};
