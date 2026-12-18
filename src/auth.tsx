import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  GoogleAuthProvider,
  type User,
} from "firebase/auth";
import { auth } from "./firebase";
import { readRememberedUid, rememberUid, uidToShow } from "./rememberedUid";

interface AuthContextValue {
  user: User | null;
  /**
   * The account to draw: Auth's user, or while Auth is still checking the
   * stored session with Google, the account last confirmed on this browser.
   */
  uid: string | null;
  loading: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const googleProvider = new GoogleAuthProvider();

/**
 * Dev server only (`npm run dev`; the check compiles away in builds): a uid
 * set under this key draws that account's local copy with no sign-in, so a
 * session can try the UI on fake data without a Google account. The cloud
 * refuses it (no Firebase session), which the sync pill shows; nothing is
 * written anywhere but this browser's localStorage.
 */
const DEV_UID_KEY = "nutriapp-dev-uid";
const devUid: string | null = import.meta.env.DEV ? localStorage.getItem(DEV_UID_KEY) : null;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [remembered] = useState(() => readRememberedUid());

  useEffect(() => {
    if (devUid != null) return;
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      rememberUid(firebaseUser?.uid ?? null);
      setUser(firebaseUser);
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  const signIn = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
  }, []);

  return (
    <AuthContext.Provider value={{ user, uid: devUid ?? uidToShow(loading, user?.uid ?? null, remembered), loading: devUid != null ? false : loading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx == null) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
