import { getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import productionFirebaseConfig from '../../firebase-applet-config.json';
import { resolveFirebaseConfig, type FirebaseEnvInput } from './firebaseConfig';

const viteEnv: FirebaseEnvInput =
  typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env as unknown as FirebaseEnvInput)
    : {};

const resolvedFirebase = resolveFirebaseConfig(viteEnv, productionFirebaseConfig);

export const firebaseEnvironment = resolvedFirebase.env;
export const firebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(resolvedFirebase.config);

export const db = getFirestore(firebaseApp, resolvedFirebase.firestoreDatabaseId);
export const auth = getAuth(firebaseApp);

export { handleFirestoreError, OperationType } from '../utils/firestoreDiagnostics';
