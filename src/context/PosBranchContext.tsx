import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchAdminBranches } from '../api/admin/branches';
import type { AdminBranch } from '../types';

// Persisted across sessions so the admin's chosen sales branch survives restarts
// and the panel ⇄ modo-venta switch.
const LAST_BRANCH_KEY = 'pos:lastBranchId';

// The branch an admin registers sales against. Chosen in Perfil (or at checkout),
// shared so both screens stay in sync. Only mounted in the admin trees — a seller
// never sees it (their branch is fixed).
type PosBranchValue = {
  branches: AdminBranch[];
  branchId: number | null;
  branchName: string | null;
  setBranchId: (id: number) => void;
  loading: boolean;
};

const PosBranchContext = createContext<PosBranchValue>({
  branches: [],
  branchId: null,
  branchName: null,
  setBranchId: () => {},
  loading: false,
});

export function PosBranchProvider({ children }: { children: ReactNode }) {
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [branchId, setBranchIdState] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [all, saved] = await Promise.all([
          fetchAdminBranches(),
          AsyncStorage.getItem(LAST_BRANCH_KEY),
        ]);
        if (!alive) return;
        const active = all.filter((b) => b.active);
        setBranches(active);
        const savedId = saved ? Number(saved) : null;
        if (savedId && active.some((b) => b.id === savedId)) {
          setBranchIdState(savedId);
        } else if (active.length === 1) {
          // Only one branch → auto-select and remember it.
          setBranchIdState(active[0].id);
          AsyncStorage.setItem(LAST_BRANCH_KEY, String(active[0].id)).catch(() => {});
        }
      } catch {
        // Leave empty; checkout still guards (and the server 422s without branch_id).
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  function setBranchId(id: number) {
    setBranchIdState(id);
    AsyncStorage.setItem(LAST_BRANCH_KEY, String(id)).catch(() => {});
  }

  const branchName = branchId == null ? null : branches.find((b) => b.id === branchId)?.name ?? null;

  return (
    <PosBranchContext.Provider value={{ branches, branchId, branchName, setBranchId, loading }}>
      {children}
    </PosBranchContext.Provider>
  );
}

export function usePosBranch(): PosBranchValue {
  return useContext(PosBranchContext);
}
