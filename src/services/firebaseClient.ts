import { getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const firebaseApp =
  getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

const configuredDbId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-metarotinadiscip-bbaea33a-e937-4f37-9eae-9b81397f1c43';

export const db = getFirestore(firebaseApp, configuredDbId);
export const auth = getAuth(firebaseApp);

export { handleFirestoreError, OperationType } from '../utils/firestoreDiagnostics';
