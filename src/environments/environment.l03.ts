// Dedicated test profile. Does not use or replace any acceptance demo configuration.
if(window.location.hostname!=='127.0.0.1'||!['4217','4225'].includes(window.location.port))throw Error('Sólo ensayo L03 aislado en loopback.');
export const environment={mode:'local' as 'local'|'production',production:false,retirementOperatorLocal:true,
  demoAccounts:[{uid:'sistemas-ficticio',email:'sistemas.l03@example.invalid',name:'Sistemas L03 DEMO',role:'Administración de Sistemas',programs:['*']},
    {uid:'auxiliar-ficticio',email:'auxiliar.l03@example.invalid',name:'Sistemas 2 L03 DEMO',role:'Sistemas',programs:['*']}],
  emulators:{projectId:'demo-spai-r04-c05-plan-source',host:'127.0.0.1',auth:25099,firestore:24080,functions:21001,storage:25199},
  firebase:{apiKey:'demo-local-not-a-real-key',authDomain:'127.0.0.1',projectId:'demo-spai-r04-c05-plan-source',
    storageBucket:'demo-spai-r04-c05-plan-source.appspot.com',messagingSenderId:'000000000000',appId:'1:000000000000:web:local-l03'}};
