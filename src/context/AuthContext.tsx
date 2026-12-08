import { createContext, useContext, useState, type ReactNode } from 'react';
import type { AdminUser, CitizenProfile } from '../types/complaint';

interface AuthContextValue {
  token: string | null;
  admin: AdminUser | null;
  citizenToken: string | null;
  citizenProfile: CitizenProfile | null;
  trackedComplaintId: string | null;
  setSession: (token: string, admin: AdminUser) => void;
  clearSession: () => void;
  setCitizenSession: (token: string, profile: CitizenProfile) => void;
  clearCitizenSession: () => void;
  setTrackedComplaintId: (complaintId: string | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [citizenToken, setCitizenToken] = useState<string | null>(null);
  const [citizenProfile, setCitizenProfile] = useState<CitizenProfile | null>(null);
  const [trackedComplaintId, setTrackedComplaintId] = useState<string | null>(null);

  const setSession = (nextToken: string, nextAdmin: AdminUser) => {
    setToken(nextToken);
    setAdmin(nextAdmin);
  };

  const clearSession = () => {
    setToken(null);
    setAdmin(null);
  };

  const setCitizenSession = (nextToken: string, nextProfile: CitizenProfile) => {
    setCitizenToken(nextToken);
    setCitizenProfile(nextProfile);
  };

  const clearCitizenSession = () => {
    setCitizenToken(null);
    setCitizenProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        admin,
        citizenToken,
        citizenProfile,
        trackedComplaintId,
        setSession,
        clearSession,
        setCitizenSession,
        clearCitizenSession,
        setTrackedComplaintId,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAdminAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAdminAuth must be used inside AuthProvider');
  }
  return ctx;
}
