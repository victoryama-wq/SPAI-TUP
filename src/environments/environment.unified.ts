import config from './local-emulators.json';
import accounts from './local-accounts.json';

if (window.location.hostname !== '127.0.0.1' || window.location.port !== '4225') {
  throw Error('La candidata consolidada sólo se sirve en 127.0.0.1:4225.');
}
export const environment = {
  mode: 'local' as 'local' | 'production', production: false,
  consolidatedLocal: true,
  retirementOperatorLocal: true,
  // Preserve account identities; the approved role conversion is a server operation.
  demoAccounts: accounts.map(a => a.uid === 'demo-auxiliar'
    ? {...a, name:'Sistemas 2 DEMO', role:'Sistemas'} : a),
  // Existing local services: no startup, seed, import or change of database.
  emulators: {...config, host:'127.0.0.1', auth:61099, firestore:60080, functions:57001, storage:61199},
  firebase: {apiKey:'demo-spai-tup-not-a-real-key', authDomain:'127.0.0.1', projectId:'demo-spai-tup',
    storageBucket:'demo-spai-tup.appspot.com', messagingSenderId:'000000000000', appId:'1:000000000000:web:demo-spai-tup'},
};
