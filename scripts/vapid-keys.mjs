// Prints a fresh VAPID key pair for Web Push. Run it once, keep the private key out of git.
import webpush from 'web-push';

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:you@example.org`);
console.error('\nPut these in your shell or a git-ignored .env file for local runs, or pass them as the VapidPublicKey,\nVapidPrivateKey and VapidSubject parameters when deploying. Never commit the private key.');
