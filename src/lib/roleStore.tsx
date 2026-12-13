import { createContext, useContext, useMemo, type ReactNode } from "react";
import { usePersistentState } from "./layout";
import type { Role } from "./roles";

/** The project's own roles (kept per project folder), and what the user does to them. */
export interface RoleStore {
  /** The project's own roles; the built-in ones are in roles.ts. */
  roles(folder: string | null): Role[];
  /** Adds a role, or replaces the one with the same id. */
  saveRole(folder: string, role: Role): void;
  deleteRole(folder: string, id: string): void;
  /** A folder moved: what its migration wrote (see relocate.ts), taken into the state kept here, which would otherwise be written back as it was. */
  carry(changed: Record<string, unknown>): void;
}

const NONE: Role[] = [];

/** What a place with no store (a test) gets: no own roles, and nothing is kept. */
export const NO_STORE: RoleStore = {
  roles: () => NONE,
  saveRole: () => {},
  deleteRole: () => {},
  carry: () => {},
};

export const RoleStoreContext = createContext<RoleStore>(NO_STORE);

export const useRoleStore = () => useContext(RoleStoreContext);

const withOne = <T extends { id: string }>(list: T[], item: T): T[] => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);

/** The store the app provides: roles in localStorage, keyed by the project's folder (see relocate.ts). */
export function useRoleStoreState(): RoleStore {
  const [rolesBy, setRolesBy] = usePersistentState<Record<string, Role[]>>("settings.rolesByFolder", {});
  return useMemo<RoleStore>(
    () => ({
      roles: (folder) => (folder && rolesBy[folder]) || NONE,
      saveRole: (folder, role) => setRolesBy({ ...rolesBy, [folder]: withOne(rolesBy[folder] ?? [], role) }),
      deleteRole: (folder, id) => setRolesBy({ ...rolesBy, [folder]: (rolesBy[folder] ?? []).filter((r) => r.id !== id) }),
      carry: (changed) => {
        if (changed["settings.rolesByFolder"]) setRolesBy(changed["settings.rolesByFolder"] as Record<string, Role[]>);
      },
    }),
    [rolesBy],
  );
}

export function RoleStoreProvider({ store, children }: { store: RoleStore; children: ReactNode }) {
  return <RoleStoreContext.Provider value={store}>{children}</RoleStoreContext.Provider>;
}
