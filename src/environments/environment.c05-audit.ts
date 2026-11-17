import config from './local-emulators.json';
import accounts from './local-accounts.json';
if (window.location.hostname !== '127.0.0.1' || window.location.port !== '4222') throw Error('Sólo candidata C05 de auditoría local aislada.');
export const environment = {
  mode:'local' as 'local'|'production',production:false,demoAccounts:accounts,
  emulators:{...config,host:'127.0.0.1',auth:59099,firestore:58080,functions:55001,storage:59199},
  firebase:{apiKey:'demo-spai-tup-not-a-real-key',authDomain:'127.0.0.1',projectId:'demo-spai-tup',
    storageBucket:'demo-spai-tup.appspot.com',messagingSenderId:'000000000000',appId:'1:000000000000:web:demo-spai-tup'},
};
