export const environment = {
  mode: 'production' as 'local' | 'production',
  production: true,
  protectedOperations: true,
  r04FirebasePrepared: true,
  demoAccounts: [] as { uid: string; email: string; name: string }[],
  firebase: {
    apiKey: 'AIzaSyDEwZ9KmHu4G5EimzZunaFg-NDp-TSBUno',
    authDomain: 'spai-6ef68.firebaseapp.com',
    projectId: 'spai-6ef68',
    storageBucket: 'spai-6ef68.firebasestorage.app',
    messagingSenderId: '498841496215',
    appId: '1:498841496215:web:967538b2fb4db115fb57d2',
  },
};
