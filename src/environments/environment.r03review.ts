import emulators from './local-emulators.json';
import accounts from './local-accounts.json';
import reviewAccounts from './r03-review-accounts.json';
const host=window.location.hostname,port=Number(window.location.port||'443');
if(!['127.0.0.1','localhost'].includes(host)||window.location.protocol!=='http:'||port!==4212)throw new Error('Esta candidata sólo se sirve localmente en el puerto 4212.');
export const environment={
  mode:'local' as 'local'|'production',production:false,demoTunnel:true,
  demoAccounts:[...accounts,...reviewAccounts],
  emulators:{...emulators,host,auth:port,firestore:port,functions:port,storage:port},
  firebase:{apiKey:'demo-spai-tup-not-a-real-key',authDomain:host,projectId:emulators.projectId,storageBucket:emulators.projectId+'.appspot.com',messagingSenderId:'000000000000',appId:'1:000000000000:web:demo-spai-tup'},
};
