import config from './local-emulators.json';
import accounts from './local-accounts.json';
if(window.location.hostname!=='127.0.0.1'||window.location.port!=='4217')throw Error('Sólo candidata R04 local 4217.');
export const environment={mode:'local' as 'local'|'production',production:false,demoAccounts:[...accounts,{uid:'demo-recuperacion',email:'demo.recuperacion@tecplayacar.edu.mx',name:'Auxiliar Recuperación DEMO',role:'Auxiliar de Sistemas',programs:['ADM']}],
  emulators:{...config,host:'127.0.0.1',auth:25099,firestore:24080,functions:21001,storage:25199},
  firebase:{apiKey:'demo-spai-tup-not-a-real-key',authDomain:'127.0.0.1',projectId:'demo-spai-tup',storageBucket:'demo-spai-tup.appspot.com',messagingSenderId:'000000000000',appId:'1:000000000000:web:demo-spai-tup'}};
