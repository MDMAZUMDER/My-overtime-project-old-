import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  auth,
  onAuthStateChanged,
  User,
  loginAnonymously,
  db,
  doc,
  getDoc,
  setDoc,
  signInWithPopup,
  GoogleAuthProvider,
  signOut as firebaseSignOut,
} from '../firebase';
import { UserProfile, SyncState } from '../types/app';
import { StorageService } from '../services/storage';

export interface SignInResult {
  ok: boolean;
  errorCode?: string;
  domain?: string;
  message?: string;
}

interface FirebaseContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  syncState: SyncState;
  signIn: () => Promise<SignInResult>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextType>({
  user: null,
  profile: null,
  loading: true,
  syncState: StorageService.getSyncState(),
  signIn: async () => ({ ok: false }),
  signOut: async () => {},
  syncNow: async () => {},
});

export const useFirebase = () => useContext(FirebaseContext);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(StorageService.getProfile());
  const [loading, setLoading] = useState(true);
  const [syncState, setSyncState] = useState<SyncState>(StorageService.getSyncState());

  const syncNow = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    await StorageService.syncEntriesFromFirestore(activeUser.uid);
  }, []);

  const signIn = async (): Promise<SignInResult> => {
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      return { ok: true };
    } catch (error: any) {
      const code = error?.code as string | undefined;
      const domain = typeof window !== 'undefined' ? window.location.hostname : '';
      if (code === 'auth/unauthorized-domain') {
        console.warn(`Google Sign-In requires authorizing domain "${domain}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`);
        return {
          ok: false,
          errorCode: code,
          domain,
          message: `Authorize "${domain}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`,
        };
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return { ok: false, errorCode: code, message: 'Sign-in cancelled.' };
      }
      if (code === 'auth/popup-blocked') {
        return {
          ok: false,
          errorCode: code,
          message: 'Sign-in popup was blocked. Please allow popups for this site.',
        };
      }
      console.warn('Google sign-in did not complete:', error?.message || error);
      return {
        ok: false,
        errorCode: code,
        message: error?.message || 'Google sign-in could not be completed.',
      };
    }
  };

  const signOut = async () => {
    try {
      await firebaseSignOut(auth);
      setUser(null);
    } catch (error) {
      console.warn('Sign out failed:', error);
    }
  };

  useEffect(() => {
    const handleSyncStateChange = () => {
      setSyncState(StorageService.getSyncState());
    };
    const handleProfileChange = () => {
      setProfile(StorageService.getProfile());
    };

    window.addEventListener('syncStateChanged', handleSyncStateChange);
    window.addEventListener('profileChanged', handleProfileChange);

    return () => {
      window.removeEventListener('syncStateChanged', handleSyncStateChange);
      window.removeEventListener('profileChanged', handleProfileChange);
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      StorageService.setOfflineStatus(true);
      if (auth.currentUser) {
        StorageService.syncEntriesFromFirestore(auth.currentUser.uid);
      }
    };
    const handleOffline = () => {
      StorageService.setOfflineStatus(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      try {
        if (currentUser) {
          setUser(currentUser);
          const localProfile = StorageService.getProfile();

          try {
            const userDoc = await getDoc(doc(db, 'users', currentUser.uid));
            if (userDoc.exists()) {
              const firestoreProfile = userDoc.data() as UserProfile;
              const mergedProfile: UserProfile = {
                ...localProfile,
                ...firestoreProfile,
                fullName:
                  firestoreProfile.fullName && firestoreProfile.fullName !== 'User'
                    ? firestoreProfile.fullName
                    : localProfile?.fullName || currentUser.displayName || 'User',
              };
              setProfile(mergedProfile);
              localStorage.setItem('ot_tracker_profile', JSON.stringify(mergedProfile));
              window.dispatchEvent(new Event('profileChanged'));
            } else {
              const initialProfile: UserProfile = localProfile?.fullName
                ? localProfile
                : { fullName: currentUser.displayName || 'User' };
              await setDoc(doc(db, 'users', currentUser.uid), {
                fullName: initialProfile.fullName,
              });
              setProfile(initialProfile);
              localStorage.setItem('ot_tracker_profile', JSON.stringify(initialProfile));
              window.dispatchEvent(new Event('profileChanged'));
            }

            await StorageService.syncEntriesFromFirestore(currentUser.uid);
          } catch (error) {
            console.warn('Firestore sync unavailable, preserving local storage:', error);
          }
        } else {
          try {
            await loginAnonymously();
          } catch (error: any) {
            if (error.code === 'auth/admin-restricted-operation') {
              console.warn('Anonymous login is disabled in Firebase Console. Using local storage only.');
            } else {
              console.error('Anonymous login failed:', error);
            }
          }
        }
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  return (
    <FirebaseContext.Provider value={{ user, profile, loading, syncState, signIn, signOut, syncNow }}>
      {children}
    </FirebaseContext.Provider>
  );
};
