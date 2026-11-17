import emulators from './local-emulators.json';
import accounts from './local-accounts.json';
const host=window.location.hostname,port=Number(window.location.port);
if(host!=='127.0.0.1'||window.location.protocol!=='http:'||![4215,4216].includes(port))throw Error('Sólo instancia R03-15 local.');
export const environment={
  mode:'local' as 'local'|'production',production:false,demoTunnel:true,demoAccounts:accounts,
  emulators:{...emulators,host,auth:port,firestore:port,functions:port,storage:port},
  firebase:{apiKey:'demo-spai-tup-not-a-real-key',authDomain:host,projectId:emulators.projectId,storageBucket:emulators.projectId+'.appspot.com',messagingSenderId:'000000000000',appId:'1:000000000000:web:demo-spai-tup'},
};
